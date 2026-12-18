// What the arrangement engine reads, out of what the database returns — no
// React, no Supabase. The queries themselves are the screen's
// (routes/backoffice/new-arrangement.tsx) and arrangement-history-query.ts's;
// this file reshapes their rows into arrangement-engine.ts's terms, and runs
// the engine on the day on screen (proposeForDay), so that both can be tested.
//
// Stock is read the way the app itself counts it: a day's stock is what was
// picked plus what was CARRIED IN from the grower's day before
// (leftover_pallets), and what is free is that less what is arranged — the
// grid's זמין.
//
// That holds for a closed day too, since migration 0070. Before it,
// close_arrangement overwrote leftover_pallets with what was LEFT at the end
// of the day, and this file rebuilt a closed day's starting stock as that
// plus what was arranged off it (left + arranged = picked + carried in). 0070
// keeps the two apart — leftover_pallets is what was carried in on every day,
// and what was left is end_of_day_leftover_pallets — so the starting stock is
// now read straight off the line, the same way for every day, and nothing is
// added back from the allocations. Same figure as before, by a direct read.
//
// Replayed over the owner's October days, reading closed days this way gave
// exactly the proof of concept's results, which counted picked pallets only.
import {
  learnFrom,
  proposeArrangement,
  type CustomerFacts,
  type DayToPropose,
  type HistoryDay,
} from "./arrangement-engine";
import type { ProposalLine } from "./arrangement-proposal";
import {
  canArrangeFrom,
  parsePallets,
  type BoardOrder,
  type BoardPick,
  type BoardRecord,
  type BoardSubmissionTime,
} from "./board-data";

type FamilyRow = { family_id: string } | null;

/** The history query's rows: the window's days, and their lots, order lines and allocations. */
export interface HistoryRows {
  days: ReadonlyArray<{ id: string; trade_date: string }>;
  /** Lots with something on them (picked or leftover above zero). */
  pickLines: ReadonlyArray<{
    product_variety_id: string;
    pallets_picked: string | number;
    leftover_pallets: string | number;
    daily_picks: { trading_day_id: string };
    product_varieties: FamilyRow;
  }>;
  orderLines: ReadonlyArray<{
    product_variety_id: string;
    pallets_ordered: string | number;
    daily_orders: { trading_day_id: string; customer_company_id: string };
    product_varieties: FamilyRow;
  }>;
  records: ReadonlyArray<{
    quantity_pallets: string | number;
    /** A copy of whose it is; the order line's owner is the authoritative one. */
    customer_company_id: string;
    daily_arrangements: { trading_day_id: string };
    daily_pick_products: { product_variety_id: string; product_varieties: FamilyRow } | null;
    daily_order_products: { daily_orders: { customer_company_id: string } | null } | null;
  }>;
}

/** Past days in the engine's terms, oldest first, with every product's family met on the way. */
export function historyFromRows(rows: HistoryRows): {
  history: HistoryDay[];
  familyOf: Record<string, string>;
} {
  const familyOf: Record<string, string> = {};
  const noteFamily = (varietyId: string, row: FamilyRow) => {
    if (row) familyOf[varietyId] = row.family_id;
  };

  const byId = new Map<string, HistoryDay>();
  for (const day of rows.days) {
    byId.set(day.id, {
      date: day.trade_date,
      supply: {},
      orders: {},
      recorded: {},
    });
  }

  for (const line of rows.pickLines) {
    const day = byId.get(line.daily_picks.trading_day_id);
    if (!day) continue;
    noteFamily(line.product_variety_id, line.product_varieties);
    // Picked plus carried in, on a closed day as on an open one (0070 — see
    // the header). What was arranged is already inside it.
    add(
      day.supply,
      line.product_variety_id,
      parsePallets(line.pallets_picked) + parsePallets(line.leftover_pallets),
    );
  }

  for (const line of rows.orderLines) {
    const day = byId.get(line.daily_orders.trading_day_id);
    const pallets = parsePallets(line.pallets_ordered);
    if (!day || pallets <= 0) continue;
    noteFamily(line.product_variety_id, line.product_varieties);
    add(
      (day.orders[line.product_variety_id] ??= {}),
      line.daily_orders.customer_company_id,
      pallets,
    );
  }

  for (const record of rows.records) {
    const day = byId.get(record.daily_arrangements.trading_day_id);
    const lot = record.daily_pick_products;
    const pallets = parsePallets(record.quantity_pallets);
    if (!day || !lot || pallets <= 0) continue;
    noteFamily(lot.product_variety_id, lot.product_varieties);
    // Off the order line, as buildMatrix reads it; the record's own copy
    // only for a line that did not come back.
    const customerId =
      record.daily_order_products?.daily_orders?.customer_company_id ?? record.customer_company_id;
    add((day.recorded[lot.product_variety_id] ??= {}), customerId, pallets);
  }

  const history = [...byId.values()]
    .map(({ date, supply, orders, recorded }) => ({ date, supply, orders, recorded }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { history, familyOf };
}

/**
 * Every row of a query, page by page. Reads on until a page comes back
 * EMPTY rather than short: the server may cap a page below the size asked
 * for (PostgREST's max_rows), and stopping at the first short page would
 * quietly drop the rest. `readPage` must order its rows stably.
 */
export async function readAllPages<T>(
  readPage: (from: number, to: number) => Promise<T[]>,
  pageSize = 1000,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await readPage(rows.length, rows.length + pageSize - 1);
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

function add(totals: Record<string, number>, key: string, value: number) {
  totals[key] = (totals[key] ?? 0) + value;
}

/**
 * The day on screen, in the engine's terms: what is still free on each lot
 * (picked + carried-in leftover − arranged, the grid's זמין), who ordered what
 * and when, and what is already arranged.
 *
 * A lot whose product did not come back has no row on the grid, so it is not
 * offered — the same rule buildMatrix and resolveProposal apply.
 */
export function dayToPropose({
  tradeDate,
  picks,
  orders,
  records,
}: {
  tradeDate: string;
  picks: readonly BoardPick[];
  orders: readonly BoardOrder<BoardSubmissionTime>[];
  records: readonly BoardRecord[];
}): DayToPropose {
  const lotOf = new Map<string, { growerId: string; varietyId: string }>();
  for (const pick of picks) {
    for (const line of pick.daily_pick_products) {
      if (line.product_varieties) {
        lotOf.set(line.id, {
          growerId: pick.grower_company_id,
          varietyId: line.product_varieties.id,
        });
      }
    }
  }

  const owner = new Map<string, string>();
  for (const order of orders) {
    for (const line of order.daily_order_products) owner.set(line.id, order.customer_company_id);
  }

  const takenOff = new Map<string, number>();
  const arranged: DayToPropose["arranged"] = [];
  for (const record of records) {
    const quantity = parsePallets(record.quantity_pallets);
    takenOff.set(
      record.daily_pick_product_id,
      (takenOff.get(record.daily_pick_product_id) ?? 0) + quantity,
    );
    const lot = lotOf.get(record.daily_pick_product_id);
    // A record of zero pallets is listed too: its cell is taken all the same.
    if (!lot) continue;
    arranged.push({
      ...lot,
      customerId: owner.get(record.daily_order_product_id) ?? record.customer_company_id,
      quantity,
    });
  }

  const lots: DayToPropose["lots"] = [];
  for (const pick of picks) {
    for (const line of pick.daily_pick_products) {
      const lot = lotOf.get(line.id);
      if (!lot) continue;
      const free =
        parsePallets(line.pallets_picked) +
        parsePallets(line.leftover_pallets) -
        (takenOff.get(line.id) ?? 0);
      // A closed pick (the truck icon) is not arranged from any more —
      // migration 0089 refuses it — so nothing is proposed off it.
      lots.push({ ...lot, available: canArrangeFrom(pick) ? Math.max(0, free) : 0 });
    }
  }

  const ordered: DayToPropose["orders"] = [];
  for (const order of orders) {
    for (const line of order.daily_order_products) {
      const quantity = parsePallets(line.pallets_ordered);
      if (quantity <= 0) continue;
      ordered.push({
        customerId: order.customer_company_id,
        varietyId: line.product_varieties?.id ?? line.product_variety_id,
        quantity,
        orderedAt: firstSubmission(order) ?? order.submitted_at ?? line.created_at ?? "",
      });
    }
  }

  return { date: tradeDate, lots, orders: ordered, arranged };
}

/**
 * "הצע סידור" on the day on screen: the engine's proposal, worked out from the
 * day as it stands and what the history taught (arrangement-history-query.ts),
 * for the products the screen's search left (see `varieties` below).
 *
 * The day's own products' families are added to the history's: a product
 * first sold today is in no past day, and without its family it would be
 * judged with no habits at all.
 *
 * `varieties`, when given, are the only products proposed for: the screen
 * passes the ones its search left on screen (user, 2026-12-19). The rest of
 * the day is left out of the engine's day, lots, orders and arranged cells
 * alike. That changes nothing for the products kept: the engine works product
 * by product, and one product's stock never fills another's orders.
 *
 * Every line comes back marked suggested, so that each later read of the day
 * holds it to what the customer still has on order (see resolveProposal).
 */
export function proposeForDay({
  tradeDate,
  picks,
  orders,
  records,
  varieties,
  learnedFrom,
}: {
  tradeDate: string;
  picks: readonly BoardPick[];
  orders: readonly BoardOrder<BoardSubmissionTime>[];
  records: readonly BoardRecord[];
  varieties?: ReadonlySet<string>;
  learnedFrom: {
    history: readonly HistoryDay[];
    familyOf: Readonly<Record<string, string>>;
    customers: Readonly<Record<string, CustomerFacts>>;
  };
}): ProposalLine[] {
  const familyOf: Record<string, string> = { ...learnedFrom.familyOf };
  for (const pick of picks) {
    for (const line of pick.daily_pick_products) {
      if (line.product_varieties)
        familyOf[line.product_varieties.id] = line.product_varieties.family_id;
    }
  }
  const whole = dayToPropose({ tradeDate, picks, orders, records });
  const kept = ({ varietyId }: { varietyId: string }) => !varieties || varieties.has(varietyId);
  return proposeArrangement({
    day: {
      ...whole,
      lots: whole.lots.filter(kept),
      orders: whole.orders.filter(kept),
      arranged: whole.arranged.filter(kept),
    },
    learned: learnFrom(learnedFrom.history, familyOf),
    familyOf,
    customers: learnedFrom.customers,
  }).map((line) => ({ ...line, forOrder: "suggested" as const }));
}

/**
 * When the customer FIRST submitted the order. submitted_at is reset on every
 * submission (submit_order, 0040), so it says who submitted last — and a
 * customer who corrects their order would lose their place to it.
 *
 * Compared as moments, not as text, and only among times that can be read:
 * one that cannot would otherwise stick as "first" whenever it came first,
 * and lose the order every tie. With none readable, the caller falls back.
 */
function firstSubmission(order: BoardOrder<BoardSubmissionTime>): string | undefined {
  let first: { text: string; at: number } | undefined;
  for (const log of order.order_submission_logs ?? []) {
    const at = Date.parse(log.created_at);
    if (Number.isNaN(at)) continue;
    if (first === undefined || at < first.at) first = { text: log.created_at, at };
  }
  return first?.text;
}

/** The day each customer was created, for the engine's ranking. */
export function customerFactsFrom({
  customers,
}: {
  customers: ReadonlyArray<{ id: string; created_at: string }>;
}): Record<string, CustomerFacts> {
  return Object.fromEntries(
    customers.map((customer) => [customer.id, { since: customer.created_at.slice(0, 10) }]),
  );
}
