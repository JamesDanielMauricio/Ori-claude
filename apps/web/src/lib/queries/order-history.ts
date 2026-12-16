import { queryOptions } from "@tanstack/react-query";

import { fetchAllRows } from "@/lib/fetch-all-rows";
import { createClient } from "@/lib/supabase/client";

// Server reads behind the backoffice's "סידור לפי לקוח" screen (route
// /backoffice/order-history): one date → its trading day → every
// arrangement record of that day, with its customer, grower and product,
// and whether the day's shop shows prices. Each defined once — key + fetch
// together; see lib/queries/trading-day.ts for why the keys matter. RLS
// (arrangement_records_select_backoffice and the other backoffice read
// policies) is what scopes these to the backoffice role.

export interface ArrangedVariety {
  name: string;
  sizes: string | null;
  product_families: { name: string } | null;
}

export interface ArrangedRecordRow {
  id: string;
  customer_company_id: string;
  quantity_pallets: number;
  price: number | null;
  price_range_from: number | null;
  price_range_to: number | null;
  price_type: string | null;
  companies: { name: string; can_see_product_prices: boolean | null } | null;
  daily_pick_products: {
    product_varieties: ArrangedVariety | null;
    daily_picks: { companies: { name: string } | null } | null;
  } | null;
}

export const orderHistoryQueries = {
  // The trading day on one date — most recently created, since trade_date
  // carries no unique constraint of its own.
  tradingDay(date: string | null) {
    return queryOptions({
      queryKey: ["order-history", "trading-day", date],
      enabled: date !== null,
      queryFn: async (): Promise<{ id: string; trade_date: string } | null> => {
        const { data, error } = await createClient()
          .from("trading_days")
          .select("id, trade_date")
          .eq("trade_date", date!)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data;
      },
    });
  },

  // Every record of the day with pallets arranged. Read in pages
  // (fetchAllRows), ordered by id: a busy day can pass Supabase's 1,000-row
  // cap, which cuts a response short without an error.
  records(dayId: string | undefined) {
    return queryOptions({
      queryKey: ["order-history", "records", dayId],
      enabled: !!dayId,
      queryFn: async (): Promise<ArrangedRecordRow[]> => {
        const rows = await fetchAllRows((from, to) =>
          createClient()
            .from("arrangement_records")
            .select(
              "id, customer_company_id, quantity_pallets, price, price_range_from, price_range_to, price_type, daily_arrangements!inner(trading_day_id), companies(name, can_see_product_prices), daily_pick_products(product_varieties(name, sizes, product_families(name)), daily_picks(companies(name)))",
            )
            .eq("daily_arrangements.trading_day_id", dayId!)
            .gt("quantity_pallets", 0)
            .order("id")
            .range(from, to),
        );
        return rows.map(({ daily_arrangements: _day, ...row }) => row);
      },
    });
  },

  // Whether the day's shop was opened with prices shown. False when the
  // shop was never opened that day: there was nothing to show prices in.
  shopShowsPrices(dayId: string | undefined) {
    return queryOptions({
      queryKey: ["order-history", "shop-shows-prices", dayId],
      enabled: !!dayId,
      queryFn: async (): Promise<boolean> => {
        const { data, error } = await createClient()
          .from("daily_shops")
          .select("can_see_prices")
          .eq("trading_day_id", dayId!)
          .maybeSingle();
        if (error) throw error;
        return data?.can_see_prices ?? false;
      },
    });
  },
};
