import { queryOptions } from "@tanstack/react-query";

import {
  type ArrangedPallets,
  computeOrderStats,
  STATS_WINDOW_DAYS,
  type OrderStats,
} from "@/lib/order-stats";
import { createClient } from "@/lib/supabase/client";

// Server reads behind the Shop screen and the sidebar's business-day panel,
// each defined once (key + fetch together — see lib/queries/trading-day.ts
// for why the keys matter). BusinessDayPanel refreshes both prefixes below
// whenever the day changes phase.

export const shopPanelKeys = {
  all: ["shop-panel"] as const,
  metrics: (dayId: string | undefined) => ["shop-panel", "metrics", dayId] as const,
  notificationSettings: ["shop-panel", "notification-settings"] as const,
  orderStats: (beforeDate: string | null) => ["shop-panel", "order-stats", beforeDate] as const,
};

// PostgREST answers at most this many rows per request (Supabase's max_rows),
// so longer reads go page by page.
const PAGE_SIZE = 1000;

export const businessDayPanelKeys = {
  all: ["business-day-panel"] as const,
  shop: (dayId: string | undefined) => ["business-day-panel", "shop", dayId] as const,
};

export interface NotificationSettingsRow {
  whatsapp_enabled: boolean;
  notify_growers_on_business_day_open: boolean;
  shop_open_whatsapp_enabled: boolean;
  close_arrangement_customer_whatsapp_enabled: boolean;
  close_arrangement_grower_whatsapp_enabled: boolean;
}

export const shopQueries = {
  // How many picks and orders the day has, and how many are in.
  metrics(dayId: string | undefined) {
    return queryOptions({
      queryKey: shopPanelKeys.metrics(dayId),
      enabled: !!dayId,
      queryFn: async () => {
        const supabase = createClient();
        const [picks, orders] = await Promise.all([
          supabase.from("daily_picks").select("status").eq("trading_day_id", dayId!),
          supabase.from("daily_orders").select("status").eq("trading_day_id", dayId!),
        ]);
        if (picks.error) throw picks.error;
        if (orders.error) throw orders.error;
        return {
          picksTotal: picks.data.length,
          picksSubmitted: picks.data.filter((row) => row.status !== "draft").length,
          ordersTotal: orders.data.length,
          ordersSubmitted: orders.data.filter((row) => row.status === "submitted").length,
        };
      },
    });
  },

  // The WhatsApp switches. ONE definition for both readers — the settings
  // dialog (SettingsTogglesButton), which shows and flips all five, and the
  // Shop screen's read-only cards, which show two — so a switch flipped in the
  // dialog is reflected on the cards too.
  //
  // Both used to declare this key with their own fetch, and the Shop screen's
  // selected only its two columns. TanStack Query keeps one cache entry per
  // key and refetches it with whichever component's fetch rendered last, so a
  // refetch triggered while the Shop screen was open (closing the shop, a live
  // update) could replace the entry with the two-column answer — and the
  // dialog then showed its other three switches as off, whatever the
  // database said. Both readers now always get all five columns.
  //
  // notification_settings' RLS (migration 0023) scopes select and update to
  // the backoffice role; callers outside it pass `enabled: false`.
  notificationSettings() {
    return queryOptions({
      queryKey: shopPanelKeys.notificationSettings,
      queryFn: async (): Promise<NotificationSettingsRow> => {
        const { data, error } = await createClient()
          .from("notification_settings")
          .select(
            "whatsapp_enabled, notify_growers_on_business_day_open, shop_open_whatsapp_enabled, close_arrangement_customer_whatsapp_enabled, close_arrangement_grower_whatsapp_enabled",
          )
          .single();
        if (error) throw error;
        return data;
      },
    });
  },

  // The open shop's "customers see prices" flag, shown read-only in the
  // business-day panel. The caller decides when it may run (only while the
  // shop is open — see BusinessDayPanel).
  businessDayShop(dayId: string | undefined) {
    return queryOptions({
      queryKey: businessDayPanelKeys.shop(dayId),
      queryFn: async () => {
        const { data, error } = await createClient()
          .from("daily_shops")
          .select("can_see_prices")
          .eq("trading_day_id", dayId!)
          .single();
        if (error) throw error;
        return data;
      },
    });
  },
  // The 30-business-day order statistics (lib/order-stats.ts): the last 30
  // closed trading days before `beforeDate` (the day the screen shows; null
  // with no day = the latest 30), and every order line of more than 0
  // pallets on them with what was arranged against it, plus every
  // arrangement record on them (for the arranged-pallets average, which
  // counts extras on 0-pallet lines too).
  //
  // Closed days never change, so this opts out of the live refresh that
  // re-reads every query on every change anywhere (lib/live-updates.ts): it
  // would download the whole window again each time a customer typed an
  // order. The key moves with the shown day, so a day closing, or a date
  // picked in the sidebar, still reads afresh.
  orderStats(beforeDate: string | null, enabled = true) {
    return queryOptions({
      queryKey: shopPanelKeys.orderStats(beforeDate),
      enabled,
      staleTime: 10 * 60 * 1000,
      meta: { liveRefresh: false },
      queryFn: async (): Promise<OrderStats> => {
        const supabase = createClient();
        let daysQuery = supabase
          .from("trading_days")
          .select("id, trade_date")
          .eq("phase", "closed")
          .order("trade_date", { ascending: false })
          .limit(STATS_WINDOW_DAYS);
        if (beforeDate) daysQuery = daysQuery.lt("trade_date", beforeDate);
        const { data: days, error: daysError } = await daysQuery;
        if (daysError) throw daysError;
        if (days.length === 0) return computeOrderStats([], []);

        const dayIds = days.map((day) => day.id);
        const lines: Parameters<typeof computeOrderStats>[1][number][] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabase
            .from("daily_order_products")
            .select(
              "id, pallets_ordered, daily_orders!inner(trading_day_id, customer_company_id, companies(name)), arrangement_records(quantity_pallets)",
            )
            .in("daily_orders.trading_day_id", dayIds)
            .gt("pallets_ordered", 0)
            // A stable order, or rows can repeat or go missing between pages.
            .order("id")
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw error;
          for (const row of data) {
            const order = row.daily_orders;
            lines.push({
              dayId: order.trading_day_id,
              customerId: order.customer_company_id,
              customerName: order.companies?.name ?? "—",
              ordered: Number(row.pallets_ordered),
              received: row.arrangement_records.reduce(
                (sum, record) => sum + Number(record.quantity_pallets),
                0,
              ),
            });
          }
          if (data.length < PAGE_SIZE) break;
        }

        const arranged: ArrangedPallets[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabase
            .from("arrangement_records")
            .select("id, quantity_pallets, daily_arrangements!inner(trading_day_id)")
            .in("daily_arrangements.trading_day_id", dayIds)
            .order("id")
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw error;
          for (const row of data) {
            arranged.push({
              dayId: row.daily_arrangements.trading_day_id,
              pallets: Number(row.quantity_pallets),
            });
          }
          if (data.length < PAGE_SIZE) break;
        }
        return computeOrderStats(days, lines, arranged);
      },
    });
  },
};
