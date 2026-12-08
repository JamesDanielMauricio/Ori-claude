import {
  ARRANGEMENT_ERROR_CODES,
  arrangeToCustomerInputSchema,
  toArrangeToCustomerRpcArgs,
  toDeleteArrangementRecordRpcArgs,
  toUpdateArrangementRecordRpcArgs,
  updateArrangementRecordInputSchema,
} from "@ori/domain/arrangement";
import {
  LIFECYCLE_ERROR_CODES,
  setPickClosedInputSchema,
  toSetPickClosedRpcArgs,
} from "@ori/domain/lifecycle-engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  buildBoard,
  findPickLine,
  flattenRecords,
  markSelected,
  OPTIMISTIC_RECORD_PREFIX,
  settleOptimisticRecord,
  type BoardRecord,
  type GrowerSupply,
  type PickSelection,
} from "@/components/arrangement/board-data";
import {
  CustomerDemandBoard,
  type AllocationPatch,
  type ArrangeRequest,
} from "@/components/arrangement/customer-demand-board";
import { CustomerOrdersDialog } from "@/components/arrangement/customer-orders-dialog";
import { GrowerPickDialog } from "@/components/arrangement/grower-pick-dialog";
import { GrowerSupplyColumn } from "@/components/arrangement/grower-supply-column";
import { PriceEditDialog } from "@/components/arrangement/price-edit-dialog";
import { ProductStrip } from "@/components/arrangement/product-strip";
import { ArrangementRecordsSection } from "@/components/arrangement/records-table";
import { TruckConfirmDialog } from "@/components/arrangement/truck-confirm-dialog";
import { OrderReminderConfirmDialog } from "@/components/reference-data/order-reminder-confirm-dialog";
import { StatusPill } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/error-message";
import { mergeOnError, optimisticUpdate } from "@/lib/optimistic-mutation";
import {
  arrangementKeys,
  arrangementQueries,
  type ArrangementDay,
} from "@/lib/queries/arrangement";
import { createClient } from "@/lib/supabase/client";
import { useTradingDayView } from "@/lib/trading-day-view";
import { useSendOrderReminder } from "@/lib/use-send-order-reminder";

// The distributor's matchmaking workspace (PRD: arrangement-view.md), laid
// out the way the source app's own arrangement screen was.
//
// The screen has one subject at a time: a single grower's pick line, chosen
// by clicking a product inside a grower's card in the right-hand column.
// Everything else follows from it. The strip across the top shows that
// product's four figures for the day (נקטף / הוזמן / חולק / נותר) and which
// grower's pallets are being handed out; the customer list on the left
// splits at a dashed rule into the people who ordered that product and the
// people who did not, and each customer above the rule gets a quantity box
// and a ✓ that commits pallets off the selected line. The + below the rule
// moves a customer up and offers them the surplus.
//
// That is the PRD's "supply and demand side by side so the distributor can
// visually match" requirement with the matching made direct — an allocation
// is written on the order line it satisfies, against a named grower's lot,
// rather than assembled in a wizard and audited afterwards in a flat table
// of every record on the day. The table is still here, collapsed at the
// bottom, for the whole-day read and for price edits; /backoffice/new-
// arrangement presents the same day the other way round, as a product ×
// customer grid, for when the question is "where did everything go?" rather
// than "who gets this lot?" — reachable from BackofficeNav rather than from
// a button on this page. Closing the arrangement is likewise not a control
// here — it's the
// same close_arrangement RPC the sidebar's BusinessDayPanel already exposes
// on every backoffice screen as "סגירת יום עסקים", so this page doesn't
// duplicate it.
//
// The one write this screen makes that no other screen can is
// `arrange_to_customer` (migration 0040): it creates the order line, at zero
// pallets, for a customer who never ordered the product being pushed to
// them. See that migration for why the demand-side ceiling had to learn
// about zero-pallet lines.
export default function ArrangementPage() {
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  // The bell on a customer card asks "send a reminder to <customer>?"; "שלח"
  // runs this mutation. This follows Bubble's board: no choosing people — the
  // server sends to the customer's WhatsApp group, or to every person when
  // there is no group (a send with no list). A failure shows as a toast. No
  // cache key: the board does not display reminder state, so there is nothing
  // to patch.
  const [reminderTarget, setReminderTarget] = useState<{
    dailyOrderId: string;
    customerName: string;
  } | null>(null);
  const reminderMutation = useSendOrderReminder();

  // The grower pick line being allocated from. Everything the customer list
  // does — which half of the dashed rule a card falls on, which row gets a
  // quantity box, what a ✓ writes against — reads off this one value.
  const [selection, setSelection] = useState<PickSelection | null>(null);
  const [expandedGrowerId, setExpandedGrowerId] = useState<string | null>(null);
  // Set by clicking a product on a customer's order card — a "who has this?"
  // lookup, kept apart from `selection` above because it names a variety, not
  // a specific grower's pick line, and must not disturb an allocation already
  // in progress. Choosing a product doesn't clear it either (onSelect below).
  // See GrowerSupplyColumn's `filterVariety` prop.
  const [growerFilterVarietyId, setGrowerFilterVarietyId] = useState<string | null>(null);
  // The customers board's חיפוש לקוח… text, under its "לא הזמינו את המוצר
  // הנבחר" rule (James, 2026-12-06). Held here, so it stays as typed when
  // another product is selected; × or Esc clears it. (The growers column's
  // חיפוש מגדל… dropdown keeps its own text: see GrowerFinder.)
  const [customerSearch, setCustomerSearch] = useState("");
  const [priceEditVarietyId, setPriceEditVarietyId] = useState<string | null>(null);
  const [ordersCustomerId, setOrdersCustomerId] = useState<string | null>(null);
  // Held as the whole row rather than an id: the dialog needs the pick's id,
  // its status and the grower's name, and the row is about to be replaced by
  // a refetch the moment the editor saves — reading them back out of the
  // board afterwards would race that.
  const [pickDialogGrower, setPickDialogGrower] = useState<GrowerSupply | null>(null);
  // The grower whose truck was pressed, waiting on TruckConfirmDialog
  // (null = no question open). The truck itself never writes.
  const [truckConfirmGrower, setTruckConfirmGrower] = useState<GrowerSupply | null>(null);

  // Customers the distributor has moved above the dashed rule with +, who
  // have no order line for the selected product yet.
  //
  // Purely client-side, and that is the requirement rather than an
  // optimisation: pressing + must not write anything. A customer promoted
  // and then thought better of is a customer nothing happened to — no empty
  // order line left behind for the shop screens and the demand totals to
  // trip over. The first write is ✓.
  const [promoted, setPromoted] = useState<ReadonlySet<string>>(() => new Set());

  // The day this board shows: the live open day by default, or — once the
  // sidebar's picker has pinned one (lib/trading-day-view.tsx) — that
  // specific date's day instead, whatever its phase. Resolved separately
  // from the board data below because it is also what every OTHER
  // date-aware backoffice screen resolves through the same shared query
  // key, so a lifecycle transition anywhere refetches this once rather
  // than each screen re-deriving "is there an open day" on its own.
  const dayView = useTradingDayView();
  const day = dayView.day;

  // Everything else in ONE request, once the day above is known — see
  // arrangementQueries.boardData for why it is one nested read. `companies`
  // stays separate: it has no dependency on the day, so it starts
  // immediately and resolves in parallel rather than adding a hop.
  const boardDataQueryKey = arrangementQueries.boardData(day?.id ?? null).queryKey;

  const boardDataQuery = useQuery(arrangementQueries.boardData(day?.id ?? null));

  const companiesQuery = useQuery(arrangementQueries.companies());

  const boardDay = boardDataQuery.data ?? null;
  const arrangement = boardDay?.daily_arrangements ?? null;

  // One derivation for the whole screen, memoized on the query results only
  // — so selecting a different product (below) doesn't re-total the day.
  const board = useMemo(
    () =>
      buildBoard({
        picks: boardDay?.daily_picks ?? [],
        orders: boardDay?.daily_orders ?? [],
        records: arrangement?.arrangement_records ?? [],
        companies: companiesQuery.data ?? [],
      }),
    [boardDay, arrangement, companiesQuery.data],
  );

  // Resolved against the live board rather than synced in an effect: if the
  // selected pick line is gone — the grower's line deleted, the day moved on
  // — this comes back null and the screen falls back to "nothing selected"
  // in the same render, instead of painting a stale strip and correcting it
  // a frame later.
  //
  // There is deliberately no default selection. The whole board is an action
  // against one grower's pallets, and auto-picking a lot on load would put a
  // ✓ next to somebody's name that nobody chose.
  const selectedPickLine = useMemo(
    () => findPickLine(board, selection?.pickLineId ?? null),
    [board, selection],
  );
  const effectiveSelection = selectedPickLine ? selection : null;
  const effectiveVarietyId = effectiveSelection?.varietyId ?? null;

  const view = useMemo(() => markSelected(board, effectiveVarietyId), [board, effectiveVarietyId]);

  const selectedProduct = useMemo(
    () => view.products.find((product) => product.varietyId === effectiveVarietyId) ?? null,
    [view.products, effectiveVarietyId],
  );

  // Named rather than a bare id, so the growers column's cleared-list empty
  // state can say which product nobody brought.
  const growerFilterVariety = useMemo(() => {
    if (!growerFilterVarietyId) return null;
    const product = view.products.find((p) => p.varietyId === growerFilterVarietyId);
    return product ? { varietyId: product.varietyId, varietyName: product.varietyName } : null;
  }, [view.products, growerFilterVarietyId]);

  const flatRecords = useMemo(() => flattenRecords(view.customers), [view.customers]);

  const ordersCustomerName =
    view.customers.find((customer) => customer.customerId === ordersCustomerId)?.customerName ?? "";

  // The whole board is one cached object (boardDataQuery above); every
  // mutation below that touches an arrangement record reaches into the same
  // `daily_arrangements.arrangement_records` array and replaces it, rather
  // than hand-patching the derived totals — `buildBoard`'s useMemo recomputes
  // every total (חולק/נותר/OOS, per-grower and per-customer sums) from this
  // array automatically, so nothing here needs to know how to total pallets.
  function recordsOptimistic<TVariables>(
    updater: (records: BoardRecord[], variables: TVariables, current: ArrangementDay) => BoardRecord[],
  ) {
    return optimisticUpdate<ArrangementDay | null, TVariables>(
      queryClient,
      boardDataQueryKey,
      (current, variables) =>
        current?.daily_arrangements
          ? {
              ...current,
              daily_arrangements: {
                ...current.daily_arrangements,
                arrangement_records: updater(
                  current.daily_arrangements.arrangement_records,
                  variables,
                  current,
                ),
              },
            }
          : current,
    );
  }

  const deleteOptimistic = recordsOptimistic<string>((records, recordId) =>
    records.filter((record) => record.id !== recordId),
  );

  const deleteMutation = useMutation({
    mutationFn: async (recordId: string) => {
      const { error } = await supabase.rpc(
        "delete_arrangement_record",
        toDeleteArrangementRecordRpcArgs({ id: recordId }),
      );
      if (error) throw error;
    },
    onMutate: deleteOptimistic.onMutate,
    onSuccess: () => {
      showToast("השיוך נמחק.", "success");
      // Records are nested inside the board query's single response now,
      // so refetching the board is what picks up the change.
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    },
    onError: mergeOnError(deleteOptimistic.onError, (error: RpcError) => {
      showToast(`המחיקה נכשלה: ${describeRpcError(error)}`, "error");
      // Re-read on failure, as the update below does: the rollback restores
      // a copy that a NOT_FOUND or INVALID_STATE refusal says is behind.
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    }),
  });

  const updateOptimistic = recordsOptimistic<AllocationPatch>((records, patch) =>
    records.map((record) =>
      record.id === patch.id
        ? {
            ...record,
            quantity_pallets: patch.quantityPallets,
            price: patch.price,
            price_type: patch.priceType,
          }
        : record,
    ),
  );

  const updateMutation = useMutation({
    mutationFn: async (input: AllocationPatch) => {
      const parsed = updateArrangementRecordInputSchema.parse(input);
      const { error } = await supabase.rpc(
        "update_arrangement_record",
        toUpdateArrangementRecordRpcArgs(parsed),
      );
      if (error) throw error;
    },
    onMutate: updateOptimistic.onMutate,
    onSuccess: () => {
      showToast("השיוך עודכן.", "success");
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    },
    onError: mergeOnError(updateOptimistic.onError, (error: RpcError) => {
      showToast(`העדכון נכשל: ${describeRpcError(error)}`, "error");
      // Refetch on failure too: an INVALID_STATE or OVER_ALLOCATION rejection
      // usually means this screen's copy of the day is behind whatever caused
      // it, so the board should re-read rather than argue with the server.
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    }),
  });

  // Resolves to whether the write actually landed, and never rejects — the
  // toast is already raised by `onError` above, so the boolean is the only
  // thing callers need. The board's inline editor puts its input back when
  // this comes back false; a rejected quantity left sitting in the box beside
  // a "חולק" total that disagrees with it is worse than no edit at all,
  // and the re-seed-from-server guard inside the row cannot catch it because
  // a refused update leaves the stored value untouched.
  const saveAllocation = async (patch: AllocationPatch): Promise<boolean> => {
    try {
      await updateMutation.mutateAsync(patch);
      return true;
    } catch {
      return false;
    }
  };

  const arrangeOptimistic = recordsOptimistic<ArrangeRequest>((records, request, current) => {
    if (!effectiveSelection) return records;
    const pickLineId = effectiveSelection.pickLineId;
    if (request.existing) {
      // Already has a record off THIS pick line — the ✓ is editing its
      // quantity, same shape as updateMutation above.
      const existingRecordId = request.existing.recordId;
      return records.map((record) =>
        record.id === existingRecordId
          ? { ...record, quantity_pallets: request.quantityPallets }
          : record,
      );
    }
    // A brand-new record off this pick line. Only constructible when the
    // customer already has an order line for the selected variety, because
    // a record needs a real `daily_order_product_id` to be valid — for a
    // "promoted" customer with no order line yet, arrange_to_customer
    // creates that line itself (see this mutation's own header comment
    // below), and its id isn't knowable client-side before that happens.
    // That one case falls back to the existing invalidate-on-settle
    // refetch instead of being faked here.
    const orderLineId = current.daily_orders
      .find((order) => order.customer_company_id === request.customerId)
      ?.daily_order_products.find(
        (line) => line.product_variety_id === effectiveSelection.varietyId,
      )?.id;
    if (!orderLineId) return records;
    return [
      ...records,
      {
        id: `${OPTIMISTIC_RECORD_PREFIX}${crypto.randomUUID()}`,
        daily_pick_product_id: pickLineId,
        daily_order_product_id: orderLineId,
        customer_company_id: request.customerId,
        quantity_pallets: request.quantityPallets,
        price: null,
        price_type: null,
      },
    ];
  });

  // The ✓ button on a customer row. One RPC whether or not anything exists
  // yet: arrange_to_customer upserts the arrangement record and, for a
  // customer who never ordered this variety, creates their order line at
  // zero pallets on the way through. Doing that client-side would be two
  // writes with no transaction around them — an order line could be created
  // and the arrangement then rejected, leaving a phantom line behind.
  const arrangeMutation = useMutation({
    mutationFn: async ({ customerId, quantityPallets, existing }: ArrangeRequest) => {
      if (!effectiveSelection) throw new Error("no pick line selected");
      const parsed = arrangeToCustomerInputSchema.parse({
        dailyPickProductId: effectiveSelection.pickLineId,
        customerCompanyId: customerId,
        quantityPallets,
        // Passed through so the RPC has something to COALESCE onto an
        // existing record; null on a fresh one leaves pricing to
        // close_arrangement, exactly as the New Arrangement wizard does.
        price: existing?.price ?? null,
        priceType: existing?.priceType ?? null,
      });
      const { data, error } = await supabase.rpc(
        "arrange_to_customer",
        toArrangeToCustomerRpcArgs(parsed),
      );
      if (error) throw error;
      return data;
    },
    onMutate: arrangeOptimistic.onMutate,
    onSuccess: (saved) => {
      showToast("הסידור נשמר.", "success");
      // Before the refetch: the board is writable again from here, and a ×
      // on the new allocation must not send the placeholder's id.
      queryClient.setQueryData<ArrangementDay | null>(
        boardDataQueryKey,
        (current) => current && settleOptimisticRecord(current, saved),
      );
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    },
    onError: mergeOnError(arrangeOptimistic.onError, (error: RpcError) => {
      showToast(`שמירת הסידור נכשלה: ${describeRpcError(error)}`, "error");
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    }),
  });

  // A promoted customer stays in `promoted` after their ✓: mutateAsync
  // resolves before the refetch that brings their new order line, and
  // dropping them from the set any earlier sends their card below the rule
  // and back. Once the line lands it keeps them above on its own; the set is
  // cleared with the next product selection anyway.
  const arrange = async (request: ArrangeRequest): Promise<boolean> => {
    try {
      await arrangeMutation.mutateAsync(request);
      return true;
    } catch {
      return false;
    }
  };

  // The truck icon: set_pick_closed closes the grower's pick, or reopens it to
  // what it was before. The row's own status decides which — and the call names
  // the state it wants (the opposite of what's showing) instead of "flip it",
  // so a double-click can't cancel itself out on the server.
  //
  // It used to be submit_pick / revert_pick_to_draft, which made the truck a
  // mirror of 'submitted' — so every save that sent a pick lit it (see
  // migration 0062). Now the truck owns 'closed'. A save moves a pick to
  // 'submitted' and can't reach it.
  //
  // Reopening goes back to "Submitted" if the pick had been sent (it still has
  // its `submitted_at`) and to "Draft" if not — the same rule set_pick_closed
  // applies, predicted here so the icon and the row don't wait for the round
  // trip. The refetch after the call is what the screen finally trusts.
  //
  // FORBIDDEN/INVALID_STATE get their own messages here rather than reusing
  // describeRpcError above: that one's copy ("הסידור כבר סגור") is written for
  // the arrangement-record functions and would mislead for this pick action.
  const toggleTruckOptimistic = optimisticUpdate<ArrangementDay | null, GrowerSupply>(
    queryClient,
    boardDataQueryKey,
    (current, grower) =>
      current
        ? {
            ...current,
            daily_picks: current.daily_picks.map((pick) =>
              pick.id === grower.pickId
                ? {
                    ...pick,
                    status:
                      grower.status !== "closed"
                        ? "closed"
                        : pick.submitted_at
                          ? "submitted"
                          : "draft",
                  }
                : pick,
            ),
          }
        : current,
  );

  const toggleTruckMutation = useMutation({
    mutationFn: async (grower: GrowerSupply) => {
      const input = setPickClosedInputSchema.parse({
        dailyPickId: grower.pickId,
        closed: grower.status !== "closed",
      });
      const { data, error } = await supabase.rpc("set_pick_closed", toSetPickClosedRpcArgs(input));
      if (error) throw error;
      return data;
    },
    onMutate: toggleTruckOptimistic.onMutate,
    onSuccess: (pick, grower) => {
      // Closing a pick sends the grower's and transporter's messages when
      // something has been arranged from it (0081 stamps completion_messaged_at).
      showToast(
        grower.status === "closed"
          ? "הליקוט הוחזר למצב הקודם."
          : pick?.completion_messaged_at
            ? "הליקוט נסגר והודעת הסידור נשלחה."
            : "הליקוט נסגר.",
        "success",
      );
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    },
    onError: mergeOnError(toggleTruckOptimistic.onError, (error: RpcError) => {
      const message =
        error.code === LIFECYCLE_ERROR_CODES.INVALID_STATE
          ? "סטטוס הליקוט כבר השתנה בינתיים. רענן את הדף."
          : error.code === LIFECYCLE_ERROR_CODES.FORBIDDEN
            ? "אין הרשאה לבצע פעולה זו."
            : errorMessage(error);
      showToast(`העדכון נכשל: ${message}`, "error");
      void queryClient.invalidateQueries({ queryKey: boardDataQueryKey });
    }),
  });

  // Loading has two stages now: which day (dayView), then that day's board
  // (boardDataQuery, which only starts once a day id is known — see its
  // `enabled` above). Showing the skeleton through both keeps the screen
  // from flashing an empty-state between them on a slow connection.
  if (dayView.isLoading || (!!day && boardDataQuery.isLoading)) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  // The board is the entire screen. A failed load previously rendered as
  // "there is no open trading day" plus an invitation to open one — which, on
  // a day that is in fact open, invites the distributor to try an action the
  // single-open-day index will then reject for reasons the screen just
  // contradicted. Only when nothing was ever loaded: a failed background
  // re-read keeps the board, and any dialog open on it, on screen.
  if (dayView.isLoadError || (boardDataQuery.isError && boardDataQuery.data === undefined)) {
    return (
      <QueryError
        what="לוח הסידור"
        onRetry={() => {
          void dayView.refetch();
          // Not with no day: refetch() ignores `enabled`, and a read for a null
          // id fails on its own, keeping this screen up even when the day
          // comes back as "none open". A day that arrives starts it anyway.
          if (day) void boardDataQuery.refetch();
        }}
        retrying={dayView.isFetching || boardDataQuery.isFetching}
      />
    );
  }

  if (!boardDay || !arrangement) {
    return (
      <div className="max-w-xl rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70">
        <EmptyState
          icon="clock"
          title={dayView.isLive ? "אין יום מסחר פתוח" : "לא נמצא יום מסחר בתאריך זה"}
          hint={
            dayView.isLive
              ? "פתח יום עסקים בסרגל הצד כדי לראות את היצע וביקוש היום ולסדר ביניהם."
              : "בחר תאריך אחר בסרגל הצד, או חזור ליום הפעיל."
          }
        />
      </div>
    );
  }

  const editable = dayView.isLive && arrangement.status === "open";
  // Any write in flight disables every other one. These all mutate the same
  // few pallets and the server's ceilings are checked per call, so letting
  // two overlap means the second is validated against a total the first has
  // already changed.
  const busy = arrangeMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <div className="flex flex-col gap-6">
      {/* No header actions here any more. Both buttons that used to sit here
          duplicated controls that already live elsewhere: "+ סידור חדש"
          linked to /backoffice/new-arrangement, which is still reachable
          from the main backoffice nav (BackofficeNav's own "סידור לפי
          מוצרים" item); "סגור סידור" called the exact same close_arrangement RPC
          the sidebar's BusinessDayPanel already exposes as "סגירת יום
          עסקים" on every backoffice screen, this one included. Removing
          them here loses no capability — it removes a second button for an
          action that already has one. */}
      <PageHeader
        title="סידור"
        subtitle={new Intl.DateTimeFormat("he-IL", { dateStyle: "long" }).format(
          new Date(boardDay.trade_date),
        )}
        actions={
          // Only when the sidebar's picker has pinned a date away from the
          // live day — see shop.tsx for the same indicator and why it's
          // needed: nothing else on this screen distinguishes "today" from
          // "a past day that happens to render the same shape."
          !dayView.isLive ? (
            <StatusPill tone="warning">צפייה בעבר — לא ניתן לערוך</StatusPill>
          ) : undefined
        }
      />

      {/* Day phase and arrangement status are the two facts that decide
          whether "סגור סידור" is even available, so they get their own strip
          and their own semantics rather than being a grey run-on sentence
          under the title. */}
      <div className="animate-rise-in flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl bg-surface px-5 py-4 shadow-card ring-1 ring-inset ring-border/70">
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-semibold tracking-[0.08em] text-ink-subtle">
            שלב יום
          </span>
          <StatusPill tone={boardDay.phase === "shop_closed" ? "warning" : "accent"} dot>
            {PHASE_LABEL[boardDay.phase]}
          </StatusPill>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-semibold tracking-[0.08em] text-ink-subtle">
            סטטוס סידור
          </span>
          <StatusPill tone={editable ? "accent" : "neutral"} dot>
            {editable ? "פתוח" : "סגור"}
          </StatusPill>
        </div>
        {!editable && (
          <p className="text-xs text-ink-muted">הסידור נסגר — הרשומות מוצגות לקריאה בלבד.</p>
        )}
      </div>

      <ProductStrip
        product={selectedProduct}
        selected={selectedPickLine}
        onEditPrice={setPriceEditVarietyId}
      />

      {/* Growers first in source order, so in RTL they occupy the narrow
          inline-start column on the right and the customer cards take the
          wide remainder — the reference's own arrangement. Stacks to one
          column below `lg`, growers on top. */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        <GrowerSupplyColumn
          growers={view.growers}
          selection={effectiveSelection}
          expandedId={expandedGrowerId}
          onToggle={(growerId) =>
            setExpandedGrowerId((current) => (current === growerId ? null : growerId))
          }
          onEditPick={setPickDialogGrower}
          onToggleTruck={setTruckConfirmGrower}
          toggleTruckDisabled={!editable || toggleTruckMutation.isPending}
          // Once the day has ended every pick is closed for good, so the
          // truck has nothing to say (see GrowerSupplyColumn).
          showTruck={boardDay.phase !== "closed"}
          filterVariety={growerFilterVariety}
          onClearFilter={() => setGrowerFilterVarietyId(null)}
          onSelect={(next) => {
            setSelection(next);
            // The staging list is per-product: customers offered last
            // product's surplus have nothing to do with this one, and
            // leaving them above the rule would silently mis-file them.
            setPromoted(new Set());
            // The grower filter stays (James, 2026-11-13): having chosen the
            // product off one grower, the distributor goes on to the next one
            // the filter surfaced without filtering again. It stays even when
            // the product chosen is a different one — only "נקה סינון", or
            // clicking the same product on a customer's card again, clears it.
          }}
        />

        <CustomerDemandBoard
          customers={view.customers}
          selection={effectiveSelection}
          selected={selectedPickLine}
          promoted={promoted}
          search={customerSearch}
          onSearchChange={setCustomerSearch}
          editable={editable}
          saving={busy}
          filterVarietyId={growerFilterVarietyId}
          onFilterVariety={(varietyId) =>
            setGrowerFilterVarietyId((current) => (current === varietyId ? null : varietyId))
          }
          onPromote={(customerId) => setPromoted((current) => new Set(current).add(customerId))}
          onEditOrders={setOrdersCustomerId}
          onRemind={(customerId) => {
            const customer = view.customers.find((c) => c.customerId === customerId);
            if (!customer) return;
            setReminderTarget({
              dailyOrderId: customer.dailyOrderId,
              customerName: customer.customerName,
            });
          }}
          remindDisabled={(customer) =>
            !dayView.isLive || customer.status === "submitted" || reminderMutation.isPending
          }
          // From the send itself, not from the window: the window may have
          // been closed while the send is still in flight.
          remindingId={
            reminderMutation.isPending
              ? (view.customers.find(
                  (c) => c.dailyOrderId === reminderMutation.variables?.dailyOrderId,
                )?.customerId ?? null)
              : null
          }
          onArrange={arrange}
          onSave={saveAllocation}
          onDelete={(recordId) => deleteMutation.mutate(recordId)}
        />
      </div>

      <ArrangementRecordsSection
        records={flatRecords}
        editable={editable}
        saving={busy}
        onSave={saveAllocation}
        onDelete={(recordId) => deleteMutation.mutate(recordId)}
      />

      <PriceEditDialog varietyId={priceEditVarietyId} onClose={() => setPriceEditVarietyId(null)} />

      <TruckConfirmDialog
        grower={truckConfirmGrower}
        pending={toggleTruckMutation.isPending}
        onClose={() => setTruckConfirmGrower(null)}
        onConfirm={(grower) => {
          setTruckConfirmGrower(null);
          toggleTruckMutation.mutate(grower);
        }}
      />

      <GrowerPickDialog
        pickId={pickDialogGrower?.pickId ?? null}
        pickStatus={pickDialogGrower?.status ?? "closed"}
        growerName={pickDialogGrower?.growerName ?? ""}
        onClose={() => setPickDialogGrower(null)}
        onSaved={() => {
          // Pallets picked is the supply half of every figure on this board
          // and the ceiling each ✓ is checked against, so the board has to
          // re-read before it starts validating against a stale number.
          void queryClient.invalidateQueries({ queryKey: arrangementKeys.boardDataAll });
          setPickDialogGrower(null);
        }}
        // See PickLinesEditor's own `readOnly` comment for why this can't be
        // left to pickStatus alone.
        readOnly={!dayView.isLive}
      />

      {/* The bell's spinner shows the send, and the result arrives as a toast. */}
      <OrderReminderConfirmDialog
        target={reminderTarget}
        onClose={() => setReminderTarget(null)}
        onConfirm={(dailyOrderId) => reminderMutation.mutate({ dailyOrderId })}
      />

      <CustomerOrdersDialog
        tradingDayId={boardDay.id}
        customerId={ordersCustomerId}
        customerName={ordersCustomerName}
        onClose={() => setOrdersCustomerId(null)}
        onSubmitted={() => {
          // The order that was just saved is one of the two sides every
          // figure on this board is computed from, so the board has to
          // re-read before the popup's numbers and its own disagree.
          void queryClient.invalidateQueries({ queryKey: arrangementKeys.boardDataAll });
          setOrdersCustomerId(null);
        }}
        // No status of its own to fall back on the way a pick has — see
        // OrderLinesEditor's `readOnly` comment.
        readOnly={!dayView.isLive}
      />
    </div>
  );
}

const PHASE_LABEL: Record<ArrangementDay["phase"], string> = {
  initiated: "פתיחת יום",
  shop_open: "חנות פתוחה",
  shop_closed: "חנות סגורה",
  closed: "סגור",
};

interface RpcError {
  code?: string;
  message?: string;
}

// The arrangement functions raise named SQLSTATEs (packages/domain's
// ARRANGEMENT_ERROR_CODES, from migration 0021). Raw Postgres messages were
// tolerable when every edit went through a deliberate "שמור" press on a
// table row; with quantities editable inline they are hit routinely — a
// rebalance that momentarily over-commits a pick line is a normal keystroke,
// not an exception — so the two codes a distributor can actually cause get
// said in the terms they were thinking in.
function describeRpcError(error: RpcError): string {
  switch (error.code) {
    // Only the grower's line limits an arrangement now (migration 0110): a
    // customer may receive more than they ordered, up to the line's stock.
    case ARRANGEMENT_ERROR_CODES.OVER_ALLOCATION:
      return "הכמות חורגת ממה שנקטף בשורת הליקוט (כולל העודף).";
    case ARRANGEMENT_ERROR_CODES.INVALID_STATE:
      return "הסידור כבר סגור.";
    case ARRANGEMENT_ERROR_CODES.NOT_FOUND:
      return "השורה או ההזמנה כבר לא קיימות. רענן את הדף.";
    // PostgREST's "no function matches" code. It is worth naming because
    // migrations here are applied by hand: the ✓ button calls
    // arrange_to_customer, which does not exist until 0040 is run, and the
    // raw message ("Could not find the function public.arrange_to_customer")
    // reads as a bug rather than as a pending migration.
    case "PGRST202":
      return "פעולה זו דורשת מיגרציה שטרם הורצה (0040). הרץ pnpm db:migrate.";
    default:
      return errorMessage(error);
  }
}
