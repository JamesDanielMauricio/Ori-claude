import { sendPickReminderInputSchema, toSendPickReminderRpcArgs } from "@ori/domain/grower";
import { toSaveGrowerRpcArgs } from "@ori/domain/reference-data";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { formatPickupTime } from "@/components/arrangement/board-data";
import { GrowerPickDialog } from "@/components/arrangement/grower-pick-dialog";
import { PickUploadDialog, type PickUploadTarget } from "@/components/arrangement/pick-upload-dialog";
import { ExpandableEntityRow } from "@/components/reference-data/expandable-entity-row";
import {
  FamilyGroupedLines,
  type FamilyGroupedRow,
} from "@/components/reference-data/family-grouped-lines";
import { PickReminderConfirmDialog } from "@/components/reference-data/order-reminder-confirm-dialog";
import { OversightToolbar } from "@/components/reference-data/oversight-toolbar";
import { ProductFamilyPicker } from "@/components/reference-data/product-family-picker";
import { TwoColumnRowList } from "@/components/reference-data/two-column-row-list";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/error-message";
import { groupLinesByFamily } from "@/lib/family-grouping";
import { growerProductsSaveInput } from "@/lib/grower-products-save-input";
import { mergeOnError, optimisticUpdate } from "@/lib/optimistic-mutation";
import { nudgeWhatsAppDispatch } from "@/lib/nudge-whatsapp-dispatch";
import {
  GROWER_FILTER_OPTIONS,
  growerPickState,
  matchesFilter,
  progressCount,
  type GrowerPickState,
  type StatusFilter,
} from "@/lib/oversight-status";
import {
  growerOversightKeys,
  oversightQueries,
  type DailyPickForDay,
  type OversightGrower,
  type PickLineRow,
} from "@/lib/queries/oversight";
import { referenceDataQueries } from "@/lib/queries/reference-data";
import { createClient } from "@/lib/supabase/client";
import { useTradingDayView } from "@/lib/trading-day-view";
import { useCatalogOptions } from "@/lib/use-catalog-options";

// A pick line's supply, as an expanded row shows it (groupLinesByFamily).
// Picked + leftover, not picked alone: carried-forward leftover is real,
// arrangeable stock on equal footing with a fresh pick (migration 0050), and
// every other supply view — the arrangement board, the matrix, the grower's
// own confirmation total — already shows the combined figure.
function pickLineSupply(line: PickLineRow): number {
  return (Number(line.pallets_picked) || 0) + (Number(line.leftover_pallets) || 0);
}

// A grower with no pick on the day: one stable empty list, so its memoized
// FamilyGroupedLines skips re-rendering like every other row's.
const NO_FAMILIES: FamilyGroupedRow[] = [];

// Distributor-facing "Grower Inventory Status" oversight (PRD:
// backoffice.md's "distributor+grower" tab — "Distributor as Grower View":
// a shared view used when the Distributor needs to act on a grower's
// behalf). One row per active grower — a status-colored name, an expand
// chevron revealing that grower's pick grouped by family (read-only), and
// two actions: a pencil that opens GrowerPickDialog — the exact same
// PickLinesEditor the grower's own screen and the arrangement board's
// pencil already use, since save_pick_lines already accepts "the owning
// grower, or backoffice" — and a bell that resends the pick reminder. The
// pencil's "שמור" also SUBMITS the pick, as on the grower's own screen, which
// is what turns the name green. A third button fills the same pick from a
// spreadsheet instead (PickUploadDialog, workbook Task 38) and saves it the
// same way, sending included.
//
// Replaced a master-detail layout (pick a grower on the left, edit their
// pick on the right) with this flat, always-expandable list: the earlier
// shape made "who hasn't picked yet" a one-at-a-time question, answerable
// only by clicking through every grower in turn. Scanning name color down
// two columns answers it at a glance, and expanding is now a browse action
// separate from editing — editing was folded into a dialog instead of
// owning half the screen, matching the reference design.
export default function DistributorAsGrowerPage() {
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [search, setSearch] = useState("");
  // Not remembered: every visit starts on "all".
  const [filter, setFilter] = useState<StatusFilter<GrowerPickState>>("all");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pickDialogGrower, setPickDialogGrower] = useState<{
    pickId: string;
    status: string;
    growerName: string;
  } | null>(null);
  const [uploadTarget, setUploadTarget] = useState<PickUploadTarget | null>(null);
  // The bell asks "send <grower> a reminder?" before anything goes out — see
  // PickReminderConfirmDialog.
  const [reminderTarget, setReminderTarget] = useState<{
    dailyPickId: string;
    growerName: string;
  } | null>(null);
  const [productsDialogGrower, setProductsDialogGrower] = useState<OversightGrower | null>(null);
  const [productDraft, setProductDraft] = useState<Set<string>>(new Set());
  const [savingProducts, setSavingProducts] = useState(false);

  // The day this oversight screen shows: the live open day by default, or —
  // once the sidebar's picker has pinned one (lib/trading-day-view.tsx) —
  // that specific date's day instead. `isLive` is what gates every write
  // control below; a pinned day is browse-only here regardless of its own
  // pick statuses, the same rule the arrangement board's popup follows.
  const dayView = useTradingDayView();
  const dayId = dayView.day?.id;

  const growersQuery = useQuery(oversightQueries.activeGrowers());

  // Picks AND their lines in one request (see oversightQueries.picksForDay).
  const picksForDayQueryKey = oversightQueries.picksForDay(dayId).queryKey;

  const picksForDayQuery = useQuery(oversightQueries.picksForDay(dayId));

  const pickByGrowerId = useMemo(() => {
    const map = new Map<string, DailyPickForDay>();
    for (const pick of picksForDayQuery.data ?? []) map.set(pick.grower_company_id, pick);
    return map;
  }, [picksForDayQuery.data]);

  // Grouped once per read of the day's picks, not on every render: this
  // page's state also holds the products dialog's ticks and the search box,
  // and every grower's list stays mounted (collapsed) under its row.
  const familiesByGrowerId = useMemo(() => {
    const map = new Map<string, FamilyGroupedRow[]>();
    for (const pick of picksForDayQuery.data ?? []) {
      // Only products with stock: a line at 0 picked and 0 leftover is left
      // out, and a family left with no lines goes with it (owner's request,
      // 2026-12-09). The pencil's editor still lists every product.
      const stocked = pick.daily_pick_products.filter((line) => pickLineSupply(line) > 0);
      map.set(pick.grower_company_id, groupLinesByFamily(stocked, pickLineSupply));
    }
    return map;
  }, [picksForDayQuery.data]);

  // The whole catalog for the products dialog — the Growers screen's own
  // entry, so a variety just added on Products shows in both, grouped by
  // family the same way (ProductFamilyPicker).
  const { families: catalogFamilies } = useCatalogOptions();

  // Which growers have an in-season list at all — separate from
  // `pickByGrowerId` because "no pick yet today" is ambiguous on its own: it
  // covers both "hasn't picked yet" (initiate_business_day already
  // bootstrapped their pick, they just haven't filled it in) and "has no
  // products assigned, so initiate_business_day skipped them entirely" (see
  // migration 0049's `exists (select 1 from grower_products ...)` filter).
  // Only the second case needs a distributor to act somewhere other than the
  // pick editor, so it gets called out on the row instead of looking
  // identical to the first until the pencil is clicked.
  const growersWithProductsQuery = useQuery(oversightQueries.growersWithProducts());

  const growerProductsQuery = useQuery(
    oversightQueries.growerProducts(productsDialogGrower?.id ?? null),
  );

  // Seeded once per opening, from THIS grower's own list — and until that
  // has happened the dialog shows no checkboxes and "שמור" stays disabled.
  // save_grower replaces the grower's whole in-season list with whatever it
  // is sent, and `productDraft` otherwise still holds the previously opened
  // grower's selection while the new one loads (or forever, if the read
  // fails), so saving in that window would have written one grower's
  // products onto another. Seeding once, rather than on every change of the
  // query's data, also stops a background refetch from overwriting ticks the
  // distributor is in the middle of making.
  //
  // Only from a read that has landed: a reopened dialog first holds the
  // cached copy while its re-read runs (staleTime 0, see
  // oversightQueries.growerProducts), and seeding from that would save an
  // old list and an old company row back over newer ones. `draftGrower` is
  // that same read's company row — what the save sends back.
  const [draftGrower, setDraftGrower] = useState<OversightGrower | null>(null);
  useEffect(() => {
    if (!productsDialogGrower) {
      setDraftGrower(null);
      return;
    }
    const loaded = growerProductsQuery.data;
    if (
      !loaded ||
      // Not "idle" covers a re-read paused while offline, not only a running one.
      growerProductsQuery.fetchStatus !== "idle" ||
      growerProductsQuery.isError ||
      draftGrower?.id === productsDialogGrower.id
    ) {
      return;
    }
    setProductDraft(new Set(loaded.productVarietyIds));
    setDraftGrower(loaded.grower);
  }, [
    productsDialogGrower,
    growerProductsQuery.data,
    growerProductsQuery.fetchStatus,
    growerProductsQuery.isError,
    draftGrower,
  ]);
  const productDraftReady =
    productsDialogGrower !== null && draftGrower?.id === productsDialogGrower.id;

  // Alphabetical once, here — both the single-column and two-column layouts
  // (TwoColumnRowList) read off this same order, so a column split never has
  // to re-derive it.
  const sortedGrowers = useMemo(() => {
    const rows = growersQuery.data ?? [];
    const needle = search.trim().toLocaleLowerCase("he");
    // Search AND status filter: a row must pass both.
    const filtered = rows.filter(
      (row) =>
        (!needle || row.name.toLocaleLowerCase("he").includes(needle)) &&
        matchesFilter(growerPickState(pickByGrowerId.get(row.id) ?? null), filter),
    );
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name, "he"));
  }, [growersQuery.data, search, filter, pickByGrowerId]);

  // "X מתוך Y" over EVERY active grower, ignoring the search and the filter,
  // so it stays the day's real progress while the list is narrowed. Hidden
  // with no day, or when no grower has a pick.
  const counter = useMemo(() => {
    if (!dayId) return null;
    const { done, total } = progressCount(
      (growersQuery.data ?? []).map((row) =>
        growerPickState(pickByGrowerId.get(row.id) ?? null),
      ),
      ["submitted", "closed"],
    );
    return total === 0 ? null : { label: "הזינו קטיף", done, total };
  }, [dayId, growersQuery.data, pickByGrowerId]);

  const saveProductsMutation = useMutation({
    mutationFn: async () => {
      const grower = productsDialogGrower;
      if (!grower) throw new Error("no grower selected");
      // Backstop behind the disabled button — see `draftGrower` above.
      if (draftGrower?.id !== grower.id) throw new Error("רשימת המוצרים של המגדל עדיין לא נטענה");
      // The only write. save_grower also syncs the OPEN day's picks in the
      // same transaction (sync_grower_picks, migrations 0037/0088), creating
      // this grower's pick there if it has none — and only the open day's:
      // with a past day pinned, nothing is written into that day.
      const saveInput = growerProductsSaveInput(draftGrower, [...productDraft]);
      const { error: saveError } = await supabase.rpc(
        "save_grower",
        toSaveGrowerRpcArgs(saveInput),
      );
      if (saveError) throw saveError;
    },
    onSuccess: () => {
      showToast("רשימת המוצרים עודכנה.", "success");
      setProductsDialogGrower(null);
      void queryClient.invalidateQueries({ queryKey: growerOversightKeys.growerProductsAll });
      void queryClient.invalidateQueries({
        queryKey: oversightQueries.growersWithProducts().queryKey,
      });
      void queryClient.invalidateQueries({
        queryKey: oversightQueries.picksForDay(dayId).queryKey,
      });
      // The Growers screen seeds its edit form from this, and grower_products
      // broadcasts nothing (0061): left stale, its next save would undo this one.
      void queryClient.invalidateQueries({
        queryKey: referenceDataQueries.growerProducts().queryKey,
      });
    },
    onError: (error: { message?: string }) => {
      showToast(`העדכון נכשל: ${errorMessage(error)}`, "error");
    },
  });

  // One mutation, keyed per call by `dailyPickId` rather than by a single
  // "selected grower" — this screen has no selection any more, every row's
  // bell can fire independently. `variables` (react-query's own record of
  // what a pending call was invoked with) is what lets each row know
  // whether it, specifically, is the one currently sending.
  // `reminder_sent_at` is real, persisted state (not a fire-and-forget with
  // nothing to show for it) — patch it optimistically like any other field,
  // so the bell shows "sent" before the round trip rather than after it.
  const reminderOptimistic = optimisticUpdate<DailyPickForDay[], string>(
    queryClient,
    picksForDayQueryKey,
    (picks, dailyPickId) =>
      picks?.map((pick) =>
        pick.id === dailyPickId ? { ...pick, reminder_sent_at: new Date().toISOString() } : pick,
      ),
  );

  const reminderMutation = useMutation({
    mutationFn: async (dailyPickId: string) => {
      const input = sendPickReminderInputSchema.parse({ dailyPickId });
      const { error } = await supabase.rpc("send_pick_reminder", toSendPickReminderRpcArgs(input));
      if (error) throw error;
    },
    onMutate: reminderOptimistic.onMutate,
    onSuccess: () => {
      showToast("התזכורת נשלחה.", "success");
      void queryClient.invalidateQueries({ queryKey: picksForDayQueryKey });
      // The RPC above already queued the WhatsApp send durably — this just
      // asks the dispatcher to drain it right now instead of waiting for the
      // next scheduled run. See nudge-whatsapp-dispatch.ts for why this is
      // fire-and-forget and can never fail this mutation.
      nudgeWhatsAppDispatch(supabase);
    },
    onError: mergeOnError(reminderOptimistic.onError, (error: { message?: string }) => {
      showToast(`שליחת התזכורת נכשלה: ${errorMessage(error)}`, "error");
    }),
  });

  function toggleExpanded(growerId: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(growerId)) next.add(growerId);
      return next;
    });
  }

  function toggleProduct(id: string) {
    setProductDraft((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleSaveProducts() {
    setSavingProducts(true);
    saveProductsMutation.mutate(undefined, { onSettled: () => setSavingProducts(false) });
  }

  // The day comes first: until it's known, `dayId` is undefined and every
  // grower would briefly render as having no pick at all.
  const isLoading =
    dayView.isLoading ||
    growersQuery.isLoading ||
    (!!dayId && picksForDayQuery.isLoading) ||
    growersWithProductsQuery.isLoading;

  const rows = sortedGrowers.map((grower) => {
    const pick = pickByGrowerId.get(grower.id) ?? null;
    const hasProducts = growersWithProductsQuery.data?.has(grower.id) ?? true;
    // Green ("done") takes priority over everything else: submitted, or
    // closed outright, or the trading day itself already closed (which
    // closes every pick in bulk regardless of whether this grower ever
    // submitted — see migrations 0011/0013/0015/0022/0024's identical
    // `update daily_picks set status = 'closed' where trading_day_id = ...`,
    // and the case where the grower never had a pick at all). Checked
    // against the day's own `phase`, not `dayView.isLive`: a pinned past
    // date is "not live" but its phase could in principle be anything, so
    // phase is the only field that actually means "closed" (per James
    // 2026-09-15).
    //
    // Below that: orange means "carrying leftover stock" — real unsold
    // supply from a prior day (migration 0050's carry-forward) the
    // distributor still needs to account for while there's still time to.
    // No pick at all is neutral, not orange: the caption below already
    // explains that case in words, so it doesn't need the warmest color too.
    const dayClosed = dayView.day?.phase === "closed";
    const isDone = pick?.status === "submitted" || pick?.status === "closed" || dayClosed;
    const totalLeftover = pick
      ? pick.daily_pick_products.reduce((sum, line) => sum + (Number(line.leftover_pallets) || 0), 0)
      : 0;
    const tone = isDone ? "accent" : totalLeftover > 0 ? "warning" : "neutral";
    const statusCaption =
      pick?.status === "submitted" && pick.submitted_at
        ? `נשלח ב-${new Date(pick.submitted_at).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}`
        : pick?.status === "closed"
          ? "סגור"
          : null;
    // Pickup time is per-grower, not per-product: the pick's own snapshot
    // once it has one (taken at submit/close, so it survives a later edit
    // to the company's default), otherwise the company's live default.
    const pickupTime = formatPickupTime(pick?.pickup_time ?? grower.default_pickup_time);
    // A grower with no pick AND no in-season products isn't "waiting to
    // pick" — they were never bootstrapped one, and won't be until someone
    // adds products for them (same action the pencil falls back to below).
    // Called out here so the row explains itself without opening anything.
    const caption =
      !pick && !hasProducts
        ? "אין מוצרים בעונה — יש להוסיף מוצרים"
        : [pickupTime && `איסוף ${pickupTime}`, statusCaption].filter(Boolean).join(" · ") || null;
    const families = familiesByGrowerId.get(grower.id) ?? NO_FAMILIES;
    const reminding = reminderMutation.isPending && reminderMutation.variables === pick?.id;
    // The upload writes only into the pick it is opened for, on the open
    // day, and only while that pick can still be edited — the bell's three
    // conditions, each with its own reason on the button. With no pick it
    // stays off rather than falling back to the products dialog the way the
    // pencil does: creating a grower's pick is the pencil's job, and a file
    // has nothing to fill until there is one.
    const uploadDisabledReason = !dayView.isLive
      ? "צפייה ביום אחר — אפשר להעלות ליקוט רק ליום המסחר הפתוח."
      : !pick
        ? "אין למגדל ליקוט ביום הזה, ולכן אין לאן להעלות קובץ."
        : pick.status === "closed"
          ? "הליקוט סגור (סמל המשאית). פתחו אותו מחדש כדי להעלות קובץ."
          : null;

    return (
      <ExpandableEntityRow
        key={grower.id}
        name={grower.name}
        tone={tone}
        caption={caption}
        expanded={expandedIds.has(grower.id)}
        onToggle={() => toggleExpanded(grower.id)}
        onEdit={() => {
          if (pick) {
            setPickDialogGrower({ pickId: pick.id, status: pick.status, growerName: grower.name });
          } else {
            // No pick exists yet for this grower today — nothing for
            // GrowerPickDialog to open. The products dialog is what
            // creates one (save_grower, whose sync_grower_picks gives an
            // active grower with in-season products a pick on the open
            // day), so the pencil opens that instead.
            setProductsDialogGrower(grower);
          }
        }}
        editLabel={pick ? `ערוך את מלאי ${grower.name}` : `הוסף מוצרים בעונה עבור ${grower.name}`}
        onRemind={() =>
          pick && setReminderTarget({ dailyPickId: pick.id, growerName: grower.name })
        }
        remindLabel={`שלח תזכורת ל${grower.name}`}
        remindDisabled={
          !dayView.isLive || !pick || pick.status === "closed" || reminderMutation.isPending
        }
        reminding={reminding}
        onUpload={() => pick && setUploadTarget({ pickId: pick.id, growerName: grower.name })}
        uploadLabel={`העלאת ליקוט מקובץ — ${grower.name}`}
        uploadDisabledReason={uploadDisabledReason}
      >
        <FamilyGroupedLines
          families={families}
          // A pick whose every line is at 0 has products, just no stock yet.
          emptyLabel={
            pick && pick.daily_pick_products.length > 0
              ? "אין עדיין מלאי עבור מגדל זה."
              : "אין מוצרים בעונה עבור מגדל זה."
          }
        />
      </ExpandableEntityRow>
    );
  });

  return (
    <>
      <PageHeader
        title="בשם מגדל"
        subtitle="צפייה ועריכה של ליקוטי היום בשם כל מגדל, ושליחת תזכורות."
        actions={
          !dayView.isLive ? (
            <StatusPill tone="warning">צפייה בעבר — לא ניתן לערוך</StatusPill>
          ) : undefined
        }
      />

      <OversightToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="חיפוש מגדל"
        searchPlaceholder="חיפוש מגדל…"
        filter={filter}
        onFilterChange={setFilter}
        filterOptions={GROWER_FILTER_OPTIONS}
        counter={counter}
      />

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : dayView.isLoadError ||
        (growersQuery.isError && growersQuery.data === undefined) ||
        (picksForDayQuery.isError && picksForDayQuery.data === undefined) ||
        (growersWithProductsQuery.isError && growersWithProductsQuery.data === undefined) ? (
        <QueryError
          what="מגדלים"
          onRetry={() => {
            void dayView.refetch();
            void growersQuery.refetch();
            void picksForDayQuery.refetch();
            void growersWithProductsQuery.refetch();
          }}
          retrying={
            dayView.isFetching ||
            growersQuery.isFetching ||
            picksForDayQuery.isFetching ||
            growersWithProductsQuery.isFetching
          }
        />
      ) : rows.length === 0 ? (
        filter !== "all" ? (
          <EmptyState
            icon="sprout"
            title="אין מגדלים בסטטוס הזה"
            hint={search ? "נסה מונח חיפוש או סטטוס אחר." : "בחר סטטוס אחר."}
          />
        ) : (
          <EmptyState
            icon="sprout"
            title="אין מגדלים להצגה"
            hint={search ? "נסה מונח חיפוש אחר." : "אין מגדלים פעילים במערכת."}
          />
        )
      ) : (
        <TwoColumnRowList rows={rows} />
      )}

      {/* The bell's spinner shows the send, and the result arrives as a toast. */}
      <PickReminderConfirmDialog
        target={reminderTarget}
        onClose={() => setReminderTarget(null)}
        onConfirm={(dailyPickId) => reminderMutation.mutate(dailyPickId)}
      />

      <GrowerPickDialog
        pickId={pickDialogGrower?.pickId ?? null}
        pickStatus={pickDialogGrower?.status ?? "closed"}
        growerName={pickDialogGrower?.growerName ?? ""}
        onClose={() => setPickDialogGrower(null)}
        onSaved={() => {
          void queryClient.invalidateQueries({
            queryKey: oversightQueries.picksForDay(dayId).queryKey,
          });
          setPickDialogGrower(null);
        }}
        readOnly={!dayView.isLive}
        // Saving here also SENDS the pick, the same as the grower's own
        // screen. This is the distributor's way to send a pick on a grower's
        // behalf — the truck icon on the arrangement board closes a pick and
        // reopens it, which is a different thing — so without this a
        // distributor could fill in a grower's pick but never submit it, and
        // the grower's name above, which turns green once the pick is
        // submitted (`isDone`), would stay un-green. Sending never closes the
        // pick, so it leaves that truck icon as it was.
        submitOnSave
      />

      <PickUploadDialog
        target={uploadTarget}
        // Live, from this screen's own read of the day: a pick closed while
        // the dialog is open switches its confirm off.
        pickClosed={
          uploadTarget !== null &&
          picksForDayQuery.data?.find((pick) => pick.id === uploadTarget.pickId)?.status === "closed"
        }
        onClose={() => setUploadTarget(null)}
        onSaved={(pickId) => {
          void queryClient.invalidateQueries({
            queryKey: oversightQueries.picksForDay(dayId).queryKey,
          });
          setUploadTarget((current) => (current?.pickId === pickId ? null : current));
        }}
      />

      <Dialog
        open={productsDialogGrower !== null}
        onClose={() => setProductsDialogGrower(null)}
        title={
          productsDialogGrower ? `מוצרים בעונה — ${productsDialogGrower.name}` : "מוצרים בעונה"
        }
      >
        <div className="flex flex-col gap-4">
          {/* Before the seed only: once the ticks are on screen, a failed
              background re-read must not replace them. */}
          {growerProductsQuery.isError && !productDraftReady ? (
            <QueryError
              what="המוצרים בעונה"
              onRetry={() => void growerProductsQuery.refetch()}
              retrying={growerProductsQuery.isFetching}
            />
          ) : productDraftReady ? (
            <ProductFamilyPicker
              label="מוצרים בעונה"
              families={catalogFamilies}
              selectedIds={productDraft}
              onToggle={toggleProduct}
              // The dialog's body is what scrolls, so the list is capped to
              // the room the body has left: 85dvh, less the dialog's own
              // chrome (its title bar, the body's padding) and this body's
              // search box, gap and buttons, ~13.2rem in all. Capped, the
              // list is the one thing that scrolls, and "שמור" stays in view
              // below it however many families are open. The 10rem floor is
              // for a phone held sideways, where the body scrolls as well.
              listClassName="max-h-[max(10rem,calc(85dvh-14rem))]"
            />
          ) : (
            <p className="text-sm text-ink-muted">טוען…</p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setProductsDialogGrower(null)}>
              ביטול
            </Button>
            <Button
              type="button"
              onClick={handleSaveProducts}
              disabled={savingProducts || !productDraftReady}
            >
              {savingProducts ? "שומר…" : "שמור"}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
