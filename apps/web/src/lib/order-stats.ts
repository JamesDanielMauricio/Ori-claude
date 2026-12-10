// The ניהול חנות screen's 30-business-day order statistics (client request,
// 10 December 2026), computed from plain rows so the rules can be tested
// without a database. The rows come from shopQueries.orderStats.
//
// The rules, as asked:
// - A business day is a closed trading day; the window is the last 30 of
//   them before the day the screen is showing.
// - A customer "ordered" on a day when they have at least one order line of
//   more than 0 pallets. Lines of 0 are pallets pushed to a customer who did
//   not order them (an "extra"), so they count for nothing here: not as an
//   order, not as ordered pallets, and not in the fulfilment rate.
// - The pallets card counts pallets ARRANGED (client, 10 December 2026:
//   "משטחים שחולקו"), not ordered: every arrangement record on the window's
//   days, extras pushed to customers who didn't order them included, at the
//   quantity actually arranged (no cap at the order).
// - Fulfilment compares, per order line, what was arranged against what was
//   ordered, capped at the order: getting more of one product does not make
//   up for missing another. 100% = got everything ordered (or more).

/** One order line of more than 0 pallets, with what was arranged against it. */
export interface OrderStatsLine {
  dayId: string;
  customerId: string;
  customerName: string;
  ordered: number;
  received: number;
}

export interface CustomerPallets {
  customerId: string;
  customerName: string;
  pallets: number;
}

export interface CustomerFulfilment {
  customerId: string;
  customerName: string;
  /** Pallets ordered over the window. */
  ordered: number;
  /** Pallets received against those orders, each line capped at its order. */
  received: number;
  /** received / ordered, 0–1. */
  rate: number;
}

export interface OrderStats {
  /** How many business days the window holds: 30, or fewer on a young system. */
  dayCount: number;
  firstDate: string | null;
  lastDate: string | null;
  /** Customers who ordered, per day, on average. Null with no days. */
  avgCustomersPerDay: number | null;
  /** Pallets arranged (distributed), per day, on average. Null with no days. */
  avgArrangedPalletsPerDay: number | null;
  /** Every customer who ordered in the window, most pallets ordered first
   *  (client, 10 December 2026: all of them, no longer only the top 5). */
  customersByOrdered: CustomerPallets[];
  /** Every customer who ordered in the window, highest rate first (client, 10 December 2026). */
  fulfilment: CustomerFulfilment[];
}

export const STATS_WINDOW_DAYS = 30;

/** One arrangement record: pallets handed to a customer on a day. */
export interface ArrangedPallets {
  dayId: string;
  pallets: number;
}

export function computeOrderStats(
  days: ReadonlyArray<{ id: string; trade_date: string }>,
  lines: ReadonlyArray<OrderStatsLine>,
  arranged: ReadonlyArray<ArrangedPallets> = [],
): OrderStats {
  const dayIds = new Set(days.map((day) => day.id));
  const dates = days.map((day) => day.trade_date).sort();
  const dayCount = days.length;

  const orderedDays = new Set<string>();
  const byCustomer = new Map<string, CustomerFulfilment>();
  let totalArranged = 0;
  for (const record of arranged) {
    if (dayIds.has(record.dayId) && record.pallets > 0) totalArranged += record.pallets;
  }

  for (const line of lines) {
    // Defensive: the query already filters both, but a line outside the
    // window or of 0 pallets must never move these figures.
    if (!dayIds.has(line.dayId) || !(line.ordered > 0)) continue;
    orderedDays.add(`${line.dayId}|${line.customerId}`);
    const entry = byCustomer.get(line.customerId) ?? {
      customerId: line.customerId,
      customerName: line.customerName,
      ordered: 0,
      received: 0,
      rate: 0,
    };
    entry.ordered += line.ordered;
    entry.received += Math.min(Math.max(line.received, 0), line.ordered);
    byCustomer.set(line.customerId, entry);
  }

  const customers = [...byCustomer.values()].map((entry) => ({
    ...entry,
    ordered: round2(entry.ordered),
    received: round2(entry.received),
    rate: entry.ordered > 0 ? Math.min(entry.received / entry.ordered, 1) : 0,
  }));
  const byName = (a: { customerName: string }, b: { customerName: string }) =>
    a.customerName.localeCompare(b.customerName, "he");

  return {
    dayCount,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    avgCustomersPerDay: dayCount > 0 ? orderedDays.size / dayCount : null,
    avgArrangedPalletsPerDay: dayCount > 0 ? totalArranged / dayCount : null,
    customersByOrdered: [...customers]
      .sort((a, b) => b.ordered - a.ordered || byName(a, b))
      .map(({ customerId, customerName, ordered }) => ({
        customerId,
        customerName,
        pallets: ordered,
      })),
    fulfilment: [...customers].sort((a, b) => b.rate - a.rate || byName(a, b)),
  };
}

// Pallet quantities are numeric(10,2); sums of them in floating point drift
// (0.1 + 0.2), so totals are rounded back to the column's own precision.
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
