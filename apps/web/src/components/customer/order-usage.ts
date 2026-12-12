// What this customer orders most: their average pallets a day per product
// over the 30 days before the order's day. The order screens use it to put
// those products at the top of the list (catalog-grouping.ts's
// groupCatalogForBrowsing), so a customer who orders the same few products
// every day doesn't scroll through the whole shop to find them.
//
// Read straight from the tables under the user's own session. Who may read
// what is decided by the database's row rules, not here: a customer's login
// reads only its own company's orders and their lines
// (daily_orders_select_own, daily_order_products_select_own), and the office
// reads every customer's (the *_select_backoffice rules) — so the office
// filters to the customer it is ordering for, and a customer's own session
// needs no filter.
import type { createClient } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/fetch-all-rows";

/** How far back the ranking looks, and what the total is divided by. */
export const USAGE_DAYS = 30;

/**
 * How long the order list waits for the history once the catalog is in.
 * Past this it shows in the plain order, and a late answer is ignored.
 */
export const USAGE_WAIT_MS = 2000;

/** The one history answer the order list goes by, or null while it waits. */
export type SettledUsage = { usage: ReadonlyMap<string, number> | undefined } | null;

// The order list takes ONE answer for the screen's life: the history when it
// arrives, nothing when the read fails, nothing when it has waited
// USAGE_WAIT_MS. After that it never changes. A later re-read (a return to
// the tab re-reads every query, lib/refresh-on-return.ts) must not bring the
// skeleton back or move rows under someone in the middle of an order.
export function settleUsage(
  settled: SettledUsage,
  query: { data: ReadonlyMap<string, number> | undefined; status: "pending" | "success" | "error" },
  waitedLongEnough: boolean,
): SettledUsage {
  if (settled) return settled;
  if (query.data !== undefined) return { usage: query.data };
  if (query.status === "error" || waitedLongEnough) return { usage: undefined };
  return null;
}

type Client = ReturnType<typeof createClient>;

interface UsageLine {
  product_variety_id: string;
  pallets_ordered: number;
}

/** Variety id → total pallets ordered on the lines ÷ USAGE_DAYS. */
export function averageDailyPallets(lines: readonly UsageLine[]): Map<string, number> {
  const usage = new Map<string, number>();
  for (const line of lines) {
    usage.set(
      line.product_variety_id,
      (usage.get(line.product_variety_id) ?? 0) + line.pallets_ordered / USAGE_DAYS,
    );
  }
  return usage;
}

export async function readOrderUsage(
  supabase: Client,
  {
    tradingDayId,
    tradeDate,
    customerCompanyId,
  }: { tradingDayId: string; tradeDate?: string | undefined; customerCompanyId?: string | undefined },
): Promise<Map<string, number>> {
  // The customer's own screen passes the day's date; the office's screens
  // don't have it, so it is read by the day's id.
  let day = tradeDate;
  if (!day) {
    const dayRead = await supabase
      .from("trading_days")
      .select("trade_date")
      .eq("id", tradingDayId)
      .single();
    if (dayRead.error) throw dayRead.error;
    day = dayRead.data.trade_date;
  }

  // The 30 calendar days before the order's day, the day itself left out.
  const from = new Date(Date.parse(day) - USAGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const daysRead = await supabase
    .from("trading_days")
    .select("id")
    .gte("trade_date", from)
    .lt("trade_date", day);
  if (daysRead.error) throw daysRead.error;
  const dayIds = (daysRead.data ?? []).map((row) => row.id);
  if (dayIds.length === 0) return new Map();

  // Every line above 0 pallets on those days — the office's own entries on
  // the customer's behalf included. Paged and ordered by id: a busy
  // customer's month can pass the database's 1000-rows-per-request cap,
  // which cuts a read short without an error (lib/fetch-all-rows.ts).
  const lines = await fetchAllRows<UsageLine>((start, end) => {
    let query = supabase
      .from("daily_order_products")
      .select("id, product_variety_id, pallets_ordered, daily_orders!inner(trading_day_id, customer_company_id)")
      .in("daily_orders.trading_day_id", dayIds)
      .gt("pallets_ordered", 0);
    if (customerCompanyId) query = query.eq("daily_orders.customer_company_id", customerCompanyId);
    return query.order("id").range(start, end);
  });
  return averageDailyPallets(lines);
}
