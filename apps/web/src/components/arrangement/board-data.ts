// Pure derivation for the arrangement board — no React, no Supabase.
//
// The reference design reframes this screen around a PRODUCT: pick one
// variety and the four figures at the top (נקטף / הוזמן / חולק / נותר) and
// the emphasis in both columns all follow it. That is a different shape from
// the old two-lists-plus-a-table view, but it is the *same* data: one pass
// over the day's picks, orders and arrangement records produces all three
// projections below, so the screen still costs exactly one query.
//
// Kept out of the route component and free of dependencies so the arithmetic
// — which is what a distributor is trusting when they decide whether a
// customer's order is covered — can be read and tested on its own.
import type { Json } from "@ori/db/supabase-types";
import { roundPallets } from "@ori/shared/pallets";
import { parsePriceType } from "@ori/shared/price-type";

import { effectivePickupTime } from "@/lib/pickup-time";
import { formatVarietyName } from "@/lib/variety-label";

/** A variety as it arrives embedded on a pick or order line. */
export interface BoardVarietyRow {
  id: string;
  name: string;
  /** Free-text size descriptor (product_varieties.sizes), shown beside the
   * name wherever a variety is displayed — see formatVarietyName. Optional so
   * existing test fixtures that predate this field still type-check. */
  sizes?: string | null;
  family_id: string;
  product_families: { name: string; image_url: string | null } | null;
  /** The variety's overbooking allowance (product_varieties.no_overbooking):
   * how many pallets may be ordered beyond stock — the strip's "הזמנת יתר
   * מותרת". Optional so the matrix's rows, which don't read it, still fit. */
  no_overbooking?: number;
}

export interface BoardPickLine {
  id: string;
  daily_pick_id: string;
  product_variety_id: string;
  pallets_picked: number;
  /** Carried forward from the grower's most recent prior line for this
   * variety (bootstrap_grower_pick / sync_grower_picks, migration 0050) —
   * counts as real supply alongside pallets_picked, not a separate pool. */
  leftover_pallets: number;
  comment: string | null;
  product_varieties: BoardVarietyRow | null;
}

export interface BoardPick {
  id: string;
  grower_company_id: string;
  status: string;
  /**
   * The grower's collection time for the day, snapshotted onto the pick
   * itself (by submit_pick, or close_arrangement for a no-show) rather than
   * a per-product field — pickup time is a per-grower setting. Null while
   * the pick is still in draft; buildBoard falls back to the company's live
   * default in that case.
   */
  pickup_time: string | null;
  /**
   * When the pick was sent (submit_pick), null while it never has been. The
   * truck icon closes a pick without touching this, which is how reopening it
   * knows what to go back to: a pick with a `submitted_at` was Submitted, one
   * without was a Draft (see set_pick_closed, migration 0062).
   *
   * Optional because only the arrangement board's query selects it — the
   * matrix screen builds the same picks and has no use for it.
   */
  submitted_at?: string | null;
  daily_pick_products: BoardPickLine[];
}

export interface BoardOrderLine {
  id: string;
  daily_order_id: string;
  product_variety_id: string;
  pallets_ordered: number;
  comment: string | null;
  /** When the line was written — the order's time for the arrangement engine
   * when the order itself was never submitted. Read by the arrangement matrix
   * only, hence optional. */
  created_at?: string;
  product_varieties: BoardVarietyRow | null;
}

/**
 * When one `submit_order` call happened — all the arrangement grid reads of a
 * submission (the engine ranks an order by its first one). The board reads
 * the whole cart as well: BoardSubmissionLog.
 */
export interface BoardSubmissionTime {
  id: string;
  created_at: string;
}

/** One `submit_order` call's full cart snapshot — see order_submission_logs. */
export interface BoardSubmissionLog extends BoardSubmissionTime {
  /**
   * A `jsonb` column, so the database can't describe its shape — it is
   * whatever submit_order wrote (migration 0017): a SubmissionSnapshot. Read
   * through `previousSnapshot` in buildBoard, the one place that asserts it.
   */
  snapshot: Json;
}

/** The cart submit_order records in order_submission_logs.snapshot. */
type SubmissionSnapshot = Array<{
  productVarietyId: string;
  palletsOrdered: number;
  comment: string | null;
}>;

// `Log` is what each of the order's submissions carries: the board reads the
// full cart (the default), the arrangement grid only when each happened. Code
// that reads no more than the times takes BoardOrder<BoardSubmissionTime>,
// which either shape satisfies.
export interface BoardOrder<Log extends BoardSubmissionTime = BoardSubmissionLog> {
  id: string;
  customer_company_id: string;
  status: string;
  /** When the customer submitted it; null for an order never submitted.
   * Read by the arrangement matrix only (an earlier order wins a tie in the
   * engine's ranking), hence optional. */
  submitted_at?: string | null;
  daily_order_products: BoardOrderLine[];
  /**
   * Newest first is NOT assumed — `buildBoard` sorts these itself — because
   * PostgREST doesn't order embedded rows for us and trusting the wire order
   * would silently break the moment that stopped being true.
   *
   * Optional because not every query selects it. The board's carries every
   * submission's cart; the matrix screen's carries only when each was made
   * (Log = BoardSubmissionTime), for the arrangement engine's ranking.
   */
  order_submission_logs?: Log[];
}

export interface BoardRecord {
  id: string;
  daily_pick_product_id: string;
  daily_order_product_id: string;
  customer_company_id: string;
  quantity_pallets: number;
  price: number | null;
  price_type: string | null;
}

/**
 * The id an optimistic ✓ gives a record the server has not returned yet. Not
 * a uuid, so it must never reach an RPC — see settleOptimisticRecord.
 */
export const OPTIMISTIC_RECORD_PREFIX = "optimistic-";

/**
 * Gives the placeholder record an optimistic write added its real id, from
 * the row arrange_to_customer returned, before the refetch lands. Until then
 * the placeholder is what a × or an edit would send, and the server refuses
 * its id. Matched on (pick line, order line), the key the RPC upserts on.
 *
 * Only the id changes: a later edit typed over the same cell may already sit
 * on the placeholder, and the saved row would put the older figure back. The
 * same day object comes back when there is nothing to settle, so a screen
 * memoised on it does not re-derive.
 */
export function settleOptimisticRecord<
  Day extends { daily_arrangements: { arrangement_records: BoardRecord[] } | null },
>(
  day: Day,
  saved: Pick<BoardRecord, "id" | "daily_pick_product_id" | "daily_order_product_id">,
): Day {
  const arrangement = day.daily_arrangements;
  if (!arrangement) return day;
  const placeholder = arrangement.arrangement_records.find(
    (record) =>
      record.id.startsWith(OPTIMISTIC_RECORD_PREFIX) &&
      record.daily_pick_product_id === saved.daily_pick_product_id &&
      record.daily_order_product_id === saved.daily_order_product_id,
  );
  if (!placeholder) return day;
  return {
    ...day,
    daily_arrangements: {
      ...arrangement,
      arrangement_records: arrangement.arrangement_records.map((record) =>
        record === placeholder ? { ...record, id: saved.id } : record,
      ),
    },
  };
}

export interface BoardCompany {
  id: string;
  name: string;
  default_pickup_time: string | null;
}

/** One selectable product — the unit the top strip and both columns key off. */
export interface BoardProduct {
  varietyId: string;
  varietyName: string;
  familyName: string;
  imageUrl: string | null;
  /** נקטף — total pallets picked across every grower. */
  picked: number;
  /** Total leftover pallets carried into today across every grower — see
   * BoardPickLine.leftover_pallets. Kept separate from `picked` (not summed
   * away) so the board can show which is which; it counts as available
   * supply the same as picked does. */
  leftover: number;
  /** הוזמן — total pallets ordered across every customer. */
  ordered: number;
  /** חולק — total pallets already committed by arrangement records. */
  allocated: number;
  /** נותר — (picked + leftover) minus allocated: what is still free to arrange. */
  remaining: number;
  /** הזמנת יתר מותרת — the variety's overbooking allowance (no_overbooking):
   * pallets customers may order beyond stock. 0 when it has none. */
  overbookingAllowed: number;
  /**
   * The PRD's OOS flag: demand exceeds supply for this variety, where supply
   * is `picked + leftover` — leftover is carried-forward stock, not a
   * separate pool, so it counts the same as a fresh pick (matches
   * `remaining` above and the DB's shop_variety_orderability, which decides
   * this the same way for the customer-facing catalog). Compares against raw
   * supply, not `remaining` (supply minus allocated) — a variety whose whole
   * supply is already allocated is fully committed, not oversold.
   */
  outOfStock: boolean;
}

export interface GrowerPickLine {
  pickLineId: string;
  varietyId: string;
  varietyName: string;
  picked: number;
  /** Leftover carried into today on this line — see BoardPickLine.leftover_pallets. */
  leftover: number;
  allocated: number;
  /** What this grower still has free on this line: (picked + leftover) - allocated. */
  remaining: number;
  comment: string | null;
}

export interface GrowerFamilyGroup {
  familyId: string;
  familyName: string;
  imageUrl: string | null;
  lines: GrowerPickLine[];
}

export interface GrowerSupply {
  growerId: string;
  growerName: string;
  /**
   * The `daily_picks` row id, carried so the board's pencil can open that
   * pick's line editor in place. `growerId` is a company and cannot address
   * one day's submission.
   */
  pickId: string;
  status: string;
  /**
   * True when the grower (or the office on their behalf) has sent today's
   * pick: status 'submitted', or 'closed' by the truck after being sent. The
   * truck leaves submitted_at alone and reopening goes back to Submitted
   * exactly when there is one (migration 0062), so a closed pick with a
   * submitted_at was a sent one. Puts the grower in the column's top part and
   * colours their row green (client, 2026-12-16), when they have stock (see
   * growerHasStock).
   */
  submitted: boolean;
  /**
   * The grower's collection time for the day: the pick's own snapshot
   * (`daily_picks.pickup_time`) once one exists, else the company's live
   * default while the pick is still in draft. Null when neither exists, in
   * which case the row shows no time rather than inventing one.
   */
  pickupTime: string | null;
  picked: number;
  /** Total leftover carried into today across this grower's lines. */
  leftover: number;
  allocated: number;
  families: GrowerFamilyGroup[];
  /** True when this grower has supply of the selected variety — see growerCarries. */
  hasSelected: boolean;
}

export interface LineAllocation {
  recordId: string;
  pickLineId: string;
  growerId: string;
  growerName: string;
  quantity: number;
  /**
   * Carried through so an inline quantity edit can send them back unchanged.
   * update_arrangement_record overwrites all three columns unconditionally
   * (migration 0021), so a quantity-only edit that omitted these would blank
   * the price on an already-priced record.
   */
  price: number | null;
  priceType: string | null;
}

export interface CustomerOrderLine {
  orderLineId: string;
  varietyId: string;
  varietyName: string;
  /** The variety's product family — what puts a customer in the board's
   * middle group, "ordered another variety of the same family"
   * (splitCustomersByVariety). Matched by id: two families may share a name. */
  familyId: string;
  familyName: string;
  ordered: number;
  /**
   * What this line was ordered at as of the customer's PREVIOUS submission —
   * i.e. before their latest change — from order_submission_logs. Null when
   * there is no earlier submission to compare against, or when there is one
   * but it named the same quantity: either way there is nothing to flag.
   */
  previousOrdered: number | null;
  allocated: number;
  comment: string | null;
  allocations: LineAllocation[];
}

export interface CustomerDemand {
  /** The customer's order header for the day — what a reminder is sent for. */
  dailyOrderId: string;
  customerId: string;
  customerName: string;
  status: string;
  ordered: number;
  /** Per line, capped at that line's own `ordered` — surplus given on a line
   * the customer didn't order (ordered=0) doesn't count as progress here. */
  allocated: number;
  lines: CustomerOrderLine[];
  hasSelected: boolean;
}

export interface Board {
  products: BoardProduct[];
  growers: GrowerSupply[];
  customers: CustomerDemand[];
}

// PostgREST sends `numeric` columns as bare JSON numbers (the wire types
// above say so), but every pallet count read here still goes through this: a
// missing or unparseable value becomes 0 — on a board whose whole job is
// totalling pallets, a NaN propagating into a column heading is worse than
// treating an absent line as contributing nothing.
export function parsePallets(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Local alias so the many call sites below stay terse. Exported under the
// fuller name because the arrangement matrix (matrix-data.ts) reads the same
// wire rows and must apply the identical coercion — two different rules for
// "what is a missing pallet count" across two views of one day is exactly the
// disagreement this function exists to prevent.
const num = parsePallets;

/**
 * Whether a pick's lots can still be arranged from. A closed pick (the truck
 * icon) cannot: migration 0089 refuses any save that adds, re-sizes or removes
 * an allocation on it. One rule for every view that offers a cell, so they
 * cannot drift apart: the grid shows such a lot read-only (buildMatrix),
 * nothing is proposed off it (dayToPropose) and no proposal lands on it
 * (resolveProposal).
 */
export function canArrangeFrom(pick: Pick<BoardPick, "status">): boolean {
  return pick.status !== "closed";
}

// "12:00:00" -> "12:00". Postgres `time` columns arrive with seconds that
// nobody sets and nobody reads.
export function formatPickupTime(time: string | null): string | null {
  if (!time) return null;
  const match = /^(\d{2}):(\d{2})/.exec(time);
  return match ? `${match[1]}:${match[2]}` : time;
}

const PALLET_FORMAT = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 2 });

/** Pallet counts are frequently halves (5.5), so this trims 5.0 back to "5". */
export function formatPallets(value: number): string {
  return PALLET_FORMAT.format(value);
}

export function buildBoard({
  picks,
  orders,
  records,
  companies,
}: {
  picks: BoardPick[];
  orders: BoardOrder[];
  records: BoardRecord[];
  companies: BoardCompany[];
}): Board {
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const nameOf = (id: string) => companyById.get(id)?.name ?? id;

  // ---- indexes over the raw rows --------------------------------------
  const pickLines = picks.flatMap((pick) => pick.daily_pick_products);
  const orderLines = orders.flatMap((order) => order.daily_order_products);

  const pickLineById = new Map(pickLines.map((line) => [line.id, line]));
  const growerIdByPickId = new Map(picks.map((pick) => [pick.id, pick.grower_company_id]));

  // Allocation totals, accumulated in one pass and read by all three
  // projections below.
  const allocatedByPickLine = new Map<string, number>();
  const allocatedByOrderLine = new Map<string, number>();
  const allocatedByVariety = new Map<string, number>();
  const recordsByOrderLine = new Map<string, LineAllocation[]>();

  for (const record of records) {
    const quantity = num(record.quantity_pallets);
    const pickLine = pickLineById.get(record.daily_pick_product_id);

    allocatedByPickLine.set(
      record.daily_pick_product_id,
      roundPallets((allocatedByPickLine.get(record.daily_pick_product_id) ?? 0) + quantity),
    );
    allocatedByOrderLine.set(
      record.daily_order_product_id,
      roundPallets((allocatedByOrderLine.get(record.daily_order_product_id) ?? 0) + quantity),
    );

    // A record whose pick line didn't come back still counts against the
    // order line above — the customer is owed it either way — but there is
    // no variety or grower to attribute it to, so it is skipped here rather
    // than bucketed under a placeholder that would read as a real grower.
    if (!pickLine) continue;

    allocatedByVariety.set(
      pickLine.product_variety_id,
      roundPallets((allocatedByVariety.get(pickLine.product_variety_id) ?? 0) + quantity),
    );

    const growerId = growerIdByPickId.get(pickLine.daily_pick_id);
    const list = recordsByOrderLine.get(record.daily_order_product_id) ?? [];
    list.push({
      recordId: record.id,
      pickLineId: pickLine.id,
      growerId: growerId ?? "",
      growerName: growerId ? nameOf(growerId) : "—",
      quantity,
      price: record.price === null ? null : num(record.price),
      // A code, or Bubble's caption on a record stored before migration
      // 0100 — read as a code either way, as every save sends one.
      priceType: parsePriceType(record.price_type),
    });
    recordsByOrderLine.set(record.daily_order_product_id, list);
  }

  // ---- products (the top strip) ----------------------------------------
  const productAcc = new Map<
    string,
    { variety: BoardVarietyRow; picked: number; leftover: number; ordered: number }
  >();

  const touch = (variety: BoardVarietyRow | null) => {
    if (!variety) return null;
    let entry = productAcc.get(variety.id);
    if (!entry) {
      entry = { variety, picked: 0, leftover: 0, ordered: 0 };
      productAcc.set(variety.id, entry);
    }
    return entry;
  };

  for (const line of pickLines) {
    const entry = touch(line.product_varieties);
    if (entry) {
      entry.picked = roundPallets(entry.picked + num(line.pallets_picked));
      entry.leftover = roundPallets(entry.leftover + num(line.leftover_pallets));
    }
  }
  for (const line of orderLines) {
    const entry = touch(line.product_varieties);
    if (entry) entry.ordered = roundPallets(entry.ordered + num(line.pallets_ordered));
  }

  const products: BoardProduct[] = [...productAcc.values()]
    .map(({ variety, picked, leftover, ordered }) => {
      const allocated = allocatedByVariety.get(variety.id) ?? 0;
      return {
        varietyId: variety.id,
        varietyName: formatVarietyName(variety.name, variety.sizes),
        familyName: variety.product_families?.name ?? "",
        imageUrl: variety.product_families?.image_url ?? null,
        picked,
        leftover,
        ordered,
        allocated,
        remaining: roundPallets(picked + leftover - allocated),
        overbookingAllowed: parsePallets(variety.no_overbooking),
        outOfStock: ordered > roundPallets(picked + leftover),
      };
    })
    // Family first, then variety — so the picker reads as a catalog rather
    // than as an alphabetical jumble of variety names whose families are
    // scattered through it.
    .sort(
      (a, b) =>
        a.familyName.localeCompare(b.familyName, "he") ||
        a.varietyName.localeCompare(b.varietyName, "he"),
    );

  // ---- growers column ---------------------------------------------------
  const growers: GrowerSupply[] = picks
    .map((pick) => {
      const families = new Map<string, GrowerFamilyGroup>();
      let picked = 0;
      let leftover = 0;
      let allocated = 0;

      for (const line of pick.daily_pick_products) {
        const variety = line.product_varieties;
        if (!variety) continue;
        const linePicked = num(line.pallets_picked);
        const lineLeftover = num(line.leftover_pallets);
        const lineAllocated = allocatedByPickLine.get(line.id) ?? 0;
        picked = roundPallets(picked + linePicked);
        leftover = roundPallets(leftover + lineLeftover);
        allocated = roundPallets(allocated + lineAllocated);

        let group = families.get(variety.family_id);
        if (!group) {
          group = {
            familyId: variety.family_id,
            familyName: variety.product_families?.name ?? "",
            imageUrl: variety.product_families?.image_url ?? null,
            lines: [],
          };
          families.set(variety.family_id, group);
        }
        group.lines.push({
          pickLineId: line.id,
          varietyId: variety.id,
          varietyName: formatVarietyName(variety.name, variety.sizes),
          picked: linePicked,
          leftover: lineLeftover,
          allocated: lineAllocated,
          remaining: roundPallets(linePicked + lineLeftover - lineAllocated),
          comment: line.comment,
        });
      }

      for (const group of families.values()) {
        group.lines.sort((a, b) => a.varietyName.localeCompare(b.varietyName, "he"));
      }

      return {
        growerId: pick.grower_company_id,
        growerName: nameOf(pick.grower_company_id),
        pickId: pick.id,
        status: pick.status,
        submitted:
          pick.status === "submitted" || (pick.status === "closed" && pick.submitted_at != null),
        // The same rule the grower's own picking screen shows (lib/pickup-time).
        pickupTime: effectivePickupTime(
          pick.pickup_time,
          companyById.get(pick.grower_company_id)?.default_pickup_time ?? null,
        ),
        picked,
        leftover,
        allocated,
        families: [...families.values()].sort((a, b) =>
          a.familyName.localeCompare(b.familyName, "he"),
        ),
        hasSelected: false,
      };
    })
    // Every grower on the day is listed, those with no stock too (user,
    // 2026-12-18). From 2026-12-16 to then, only growers with stock were.
    // Starting the day gives every grower a pick with a blank line for each
    // in-season product, so this is the whole roll-call.
    //
    // The growers with stock come first (growerHasStock): those who sent their
    // pick, then the rest (client, 2026-12-16). The growers with no stock
    // follow, white on the screen, sent or not. Within each part by name, in
    // Hebrew order (James, 2026-12-06), so a grower is found where the eye
    // looks for them. It used to be collection time; each row still shows its
    // pickup time. Two growers with the same name keep a fixed order (by id),
    // so they don't swap places when the board refreshes.
    .sort(
      (a, b) =>
        Number(growerHasStock(b)) - Number(growerHasStock(a)) ||
        // Both have stock or both have none. Sent first only among those with
        // stock: the rows with none are all white, so a sent-first order there
        // would only look out of order.
        (growerHasStock(a) ? Number(b.submitted) - Number(a.submitted) : 0) ||
        a.growerName.localeCompare(b.growerName, "he") ||
        (a.growerId < b.growerId ? -1 : a.growerId > b.growerId ? 1 : 0),
    );

  // ---- customers column -------------------------------------------------
  const customers: CustomerDemand[] = orders
    .map((order) => {
      let ordered = 0;
      let allocated = 0;
      const lines: CustomerOrderLine[] = [];

      // The submission immediately before the one that produced today's live
      // daily_order_products rows — newest first, so index 1 is "one edit
      // ago." Index 0 (the latest log) is deliberately unused: the live
      // pallets_ordered column above is already that same value, read
      // straight from the table submit_order just wrote instead of assumed
      // to match a log row.
      //
      // The snapshot is jsonb (see BoardSubmissionLog), so its shape is
      // asserted here rather than known: submit_order is its only writer.
      const previousSnapshot = [...(order.order_submission_logs ?? [])].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )[1]?.snapshot as SubmissionSnapshot | undefined;
      const previousOrderedByVariety = new Map(
        (previousSnapshot ?? []).map((line) => [line.productVarietyId, num(line.palletsOrdered)]),
      );

      for (const line of order.daily_order_products) {
        const variety = line.product_varieties;
        if (!variety) continue;
        const lineOrdered = num(line.pallets_ordered);
        const lineAllocated = allocatedByOrderLine.get(line.id) ?? 0;
        ordered = roundPallets(ordered + lineOrdered);
        // Capped at what this line ordered — a promoted line is created with
        // ordered=0 (see the CustomerDemandBoard comment on `+`), so pallets
        // arranged onto surplus a customer never asked for must not count as
        // progress on what they did. Uncapped, this total (and the "חסר"
        // outstanding pill derived from it) would read as more fulfilled than
        // the customer's actual order is.
        allocated = roundPallets(allocated + Math.min(lineAllocated, lineOrdered));
        // Absent from the previous submission reads as 0 pallets — the same
        // "not included means not ordered" rule submit_order itself applies
        // when pruning — rather than as "no history," which is reserved for
        // a customer who has never submitted more than once.
        const previousLineOrdered = previousSnapshot
          ? (previousOrderedByVariety.get(variety.id) ?? 0)
          : null;
        lines.push({
          orderLineId: line.id,
          varietyId: variety.id,
          varietyName: formatVarietyName(variety.name, variety.sizes),
          familyId: variety.family_id,
          familyName: variety.product_families?.name ?? "",
          ordered: lineOrdered,
          previousOrdered:
            previousLineOrdered !== null && previousLineOrdered !== lineOrdered
              ? previousLineOrdered
              : null,
          allocated: lineAllocated,
          comment: line.comment,
          allocations: (recordsByOrderLine.get(line.id) ?? []).sort((a, b) =>
            a.growerName.localeCompare(b.growerName, "he"),
          ),
        });
      }

      lines.sort(
        (a, b) =>
          a.familyName.localeCompare(b.familyName, "he") ||
          a.varietyName.localeCompare(b.varietyName, "he"),
      );

      return {
        dailyOrderId: order.id,
        customerId: order.customer_company_id,
        customerName: nameOf(order.customer_company_id),
        status: order.status,
        ordered,
        allocated,
        lines,
        hasSelected: false,
      };
    })
    // Every customer with an order header for the day is kept, including
    // those who ordered nothing at all. They used to be filtered out as
    // empty noise, which quietly made them unreachable: the board's lower
    // section exists to offer surplus to people who did not order the
    // selected product, and someone who ordered nothing is the clearest case
    // of that. `splitCustomersByVariety` is where they are hidden again while
    // no product is selected.
    //
    // Customers still owed produce come first: they are the ones the
    // distributor still has work to do on. Within each group, by name.
    .sort(
      (a, b) =>
        Number(b.ordered - b.allocated > 0) - Number(a.ordered - a.allocated > 0) ||
        a.customerName.localeCompare(b.customerName, "he"),
    );

  return { products, growers, customers };
}

/**
 * Whether one of a grower's pick lines is worth listing on the board.
 *
 * Starting the day (initiate_business_day, then sync_grower_picks) gives every
 * grower a blank line for every product in their season, so a card that listed
 * every line was mostly rows reading 0 / 0 — what the grower COULD bring, not
 * what they have. The distributor arranges from what they have: pallets picked
 * plus leftover carried in — "picking", which is what the shop lists a product
 * by and the ceiling check_arrangement_allocation arranges against.
 *
 * A line with something arranged against it is listed whatever its supply.
 * That cannot happen while the day is open (a pick can't be lowered below what
 * is arranged), but days imported from Bubble include lines with more arranged
 * than picked + carried in, and the sidebar's date picker can show them.
 * Hiding such a line would hide real arrangements. (leftover_pallets is what
 * was carried in on every day, closed ones included — migration 0070 moved the
 * end-of-day figure to its own column.)
 *
 * The products screen (matrix-data.ts's buildMatrix) uses the same test to
 * decide which growers a product row chooses between.
 */
export function hasSupply(
  line: Pick<GrowerPickLine, "picked" | "leftover" | "allocated">,
): boolean {
  return line.picked + line.leftover > 0 || line.allocated > 0;
}

/**
 * Whether a grower has stock today: pallets picked or carried in, the
 * "N נקטף + N עודף" on their row. A grower with none is still listed (user,
 * 2026-12-18), but white and after the growers who have some, whether or not
 * they sent their pick. buildBoard's order and the growers column's row colour
 * both go by this, so the white rows are always the ones at the end.
 */
export function growerHasStock(grower: Pick<GrowerSupply, "picked" | "leftover">): boolean {
  return grower.picked + grower.leftover > 0;
}

/**
 * The families an expanded grower card lists: only the lines that have supply
 * (see hasSupply), and no family left with nothing under it. Order is kept.
 *
 * This filters what is SHOWN, nothing else. The grower's totals, the
 * selection (findPickLine) and the pick editor behind the pencil all still see
 * every line — the editor has to, or a blank line could never be given a
 * quantity.
 */
export function listedFamilies(families: GrowerFamilyGroup[]): GrowerFamilyGroup[] {
  const listed: GrowerFamilyGroup[] = [];
  for (const family of families) {
    const lines = family.lines.filter(hasSupply);
    if (lines.length === 0) continue;
    // The same object back when nothing was dropped, so an unchanged family
    // stays an unchanged prop.
    listed.push(lines.length === family.lines.length ? family : { ...family, lines });
  }
  return listed;
}

/**
 * Whether this grower has supply of a variety. A blank line for it does not
 * count. It is the same test the card applies to what it lists, so a grower
 * that is highlighted, or kept in the "who has this?" list, always shows that
 * product when opened.
 */
export function growerCarries(grower: GrowerSupply, varietyId: string): boolean {
  return grower.families.some((family) =>
    family.lines.some((line) => line.varietyId === varietyId && hasSupply(line)),
  );
}

/**
 * The rule of every name search on the סידור screen: a name matches when it
 * contains the search anywhere, ignoring letter case and the spaces around it
 * — the rule of the same box on בשם מגדל. An empty or spaces-only search
 * matches everyone.
 */
export function nameMatchesSearch(name: string, search: string): boolean {
  const needle = search.trim().toLocaleLowerCase("he");
  return name.toLocaleLowerCase("he").includes(needle);
}

/** The growers column's חיפוש מגדל… box (James, 2026-12-06). */
export function growerMatchesSearch(grower: Pick<GrowerSupply, "growerName">, search: string): boolean {
  return nameMatchesSearch(grower.growerName, search);
}

/**
 * The customers board's חיפוש לקוח… box, under its first dashed rule (James,
 * 2026-12-06). It narrows only the customers below that rule; see
 * CustomerDemandBoard.
 */
export function customerMatchesSearch(customer: Pick<CustomerDemand, "customerName">, search: string): boolean {
  return nameMatchesSearch(customer.customerName, search);
}

/**
 * Marks which grower/customer cards touch the selected variety.
 *
 * Split out of `buildBoard` on purpose: selecting a different product must
 * not re-derive every total on the board. The expensive pass above depends
 * only on the query result, so it memoizes on that; this cheap pass is the
 * only thing that re-runs when the distributor clicks another product.
 */
export function markSelected(board: Board, varietyId: string | null): Board {
  if (!varietyId) return board;
  return {
    products: board.products,
    growers: board.growers.map((grower) => ({
      ...grower,
      hasSelected: growerCarries(grower, varietyId),
    })),
    customers: board.customers.map((customer) => ({
      ...customer,
      hasSelected: customer.lines.some((line) => line.varietyId === varietyId),
    })),
  };
}

/** One arrangement record, flattened for the records table below the board. */
export interface FlatRecord {
  recordId: string;
  varietyLabel: string;
  growerName: string;
  customerName: string;
  quantity: number;
  price: number | null;
  priceType: string | null;
}

/**
 * The records table's rows, read back off the customer projection rather
 * than re-joined from the raw records.
 *
 * Every field the table shows is already resolved there — the variety it is
 * against, the grower it came from, the customer it is for — so deriving it
 * a second time from `arrangement_records` would be a second chance for the
 * two views of the same record to disagree.
 */
export function flattenRecords(customers: CustomerDemand[]): FlatRecord[] {
  const rows: FlatRecord[] = [];
  for (const customer of customers) {
    for (const line of customer.lines) {
      for (const allocation of line.allocations) {
        rows.push({
          recordId: allocation.recordId,
          varietyLabel: line.familyName
            ? `${line.familyName} — ${line.varietyName}`
            : line.varietyName,
          growerName: allocation.growerName,
          customerName: customer.customerName,
          quantity: allocation.quantity,
          price: allocation.price,
          priceType: allocation.priceType,
        });
      }
    }
  }
  return rows;
}

/** The grower pick line the distributor is currently allocating from. */
export interface PickSelection {
  pickLineId: string;
  varietyId: string;
  growerId: string;
}

export interface SelectedPickLine {
  grower: GrowerSupply;
  line: GrowerPickLine;
  family: GrowerFamilyGroup;
}

/**
 * Resolves a selection back to the live board.
 *
 * Returns null when the pick line is no longer there — the grower deleted
 * the line, or the day moved on — which is what lets the screen fall back to
 * "nothing selected" instead of holding a reference to a row that has gone.
 */
export function findPickLine(board: Board, pickLineId: string | null): SelectedPickLine | null {
  if (!pickLineId) return null;
  for (const grower of board.growers) {
    for (const family of grower.families) {
      for (const line of family.lines) {
        if (line.pickLineId === pickLineId) return { grower, line, family };
      }
    }
  }
  return null;
}

/** The arrangement record pairing one order line with one grower pick line. */
export function allocationFor(
  line: CustomerOrderLine,
  pickLineId: string | null,
): LineAllocation | null {
  if (!pickLineId) return null;
  return line.allocations.find((a) => a.pickLineId === pickLineId) ?? null;
}

export interface CustomerSplit {
  /** Above the first dashed rule: customers with a line for the selected variety. */
  ordering: CustomerDemand[];
  /** Between the two rules: no line for the selected variety, but a line for
   * another variety of its family. */
  family: CustomerDemand[];
  /** Below the last rule: everyone else trading today. */
  other: CustomerDemand[];
}

// Whether an order line puts its customer in the middle group for `familyId`
// (James, 2026-12-13). A line at 0 pallets exists in two ways — the office
// gave the customer pallets with + and ✓, or the customer removed a product
// that already had pallets arranged (submit_order zeroes such a line rather
// than delete the arrangement with it) — and either way it counts while those
// pallets are still arranged. Once the office clears them the empty line
// stays behind until the customer's next save, and it no longer counts.
function countsForFamily(line: CustomerOrderLine, familyId: string): boolean {
  return line.familyId === familyId && (line.ordered > 0 || line.allocated > 0);
}

/**
 * The board's three-section customer list.
 *
 * The split is the reference design's dashed separator, and it is what makes
 * the screen a working surface rather than a report: with one grower's
 * product selected, the top group is "who asked for this" — the allocations
 * to settle right now — and the rest is "who else is here today", the
 * people surplus can be pushed to.
 *
 * The rest is split once more (client via James, 2026-12-12): first the
 * customers who ordered another variety of the same family — someone who
 * ordered one kiwi is the likeliest taker for another kiwi — then everyone
 * else. `familyId` is the selected variety's family; null leaves the middle
 * group empty, so the board falls back to two groups. A line of that family
 * counts while it asks for pallets or has pallets arranged against it
 * (countsForFamily).
 *
 * `promoted` holds customers the distributor has moved up with the + button
 * but not yet saved an allocation for. They deliberately have no order line
 * in the database yet (nothing is written until ✓), so this set is the only
 * thing that knows about them, and it is why membership of the top group
 * cannot simply be derived from the query result.
 */
export function splitCustomersByVariety(
  customers: CustomerDemand[],
  varietyId: string | null,
  promoted: ReadonlySet<string>,
  familyId: string | null,
): CustomerSplit {
  // With nothing selected there is no second group to be in, and a customer
  // who ordered nothing has nothing to show — so the undivided list is the
  // people who actually placed an order. They come back the moment a product
  // is selected and the lower half acquires a purpose.
  if (!varietyId) {
    return {
      ordering: customers.filter((customer) => customer.lines.length > 0),
      family: [],
      other: [],
    };
  }
  const ordering: CustomerDemand[] = [];
  const family: CustomerDemand[] = [];
  const other: CustomerDemand[] = [];
  for (const customer of customers) {
    const hasLine = customer.lines.some((line) => line.varietyId === varietyId);
    if (hasLine || promoted.has(customer.customerId)) ordering.push(customer);
    else if (familyId && customer.lines.some((line) => countsForFamily(line, familyId))) {
      family.push(customer);
    } else other.push(customer);
  }
  return { ordering, family, other };
}
