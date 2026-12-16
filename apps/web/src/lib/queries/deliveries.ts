import { queryOptions } from "@tanstack/react-query";

import { FINAL_FAILURE_STATUSES, type DeliveryStatus } from "@/lib/delivery-labels";
import { createClient } from "@/lib/supabase/client";

// Reads behind the WhatsApp log (routes/backoffice/notification-deliveries.tsx)
// and the sidebar's failure count (components/shell/whatsapp-failures-alert.tsx).
// Both sources come from migration 0078 (0122 added max_attempts) and are
// backoffice-only by row-level security: the view notification_deliveries
// reads through notification_outbox's own policy, and
// notification_dispatch_status has a backoffice-only policy of its own.
//
// Every key starts with "deliveries", so the log's refresh and "send again"
// re-read the sidebar's count too. Live updates (lib/live-updates.ts) re-read
// them all when a message becomes a final failure or is sent again (0122's
// trigger on the queue).

export interface DeliveryRow {
  id: string;
  trade_date: string | null;
  template_key: string;
  recipient_type: string;
  recipient_name: string | null;
  created_at: string;
  sent_at: string | null;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  last_attempted_at: string | null;
  next_attempt_at: string | null;
  retry_requested_at: string | null;
  delivered_count: number;
  status: DeliveryStatus;
}

export interface DispatchStatus {
  last_run_at: string | null;
  channel_problem: string | null;
  channel_problem_since: string | null;
}

const COLUMNS =
  "id, trade_date, template_key, recipient_type, recipient_name, created_at, sent_at, attempt_count, max_attempts, last_error, last_attempted_at, next_attempt_at, retry_requested_at, delivered_count, status";

// A week is enough to see anything still worth acting on. A message counts
// from when it was queued, or from when it was last sent again — so an old
// message that was sent again and failed again is not lost from view.
export const WINDOW_DAYS = 7;
// A guard on the rows someone may have to act on (final failures and
// pending): far more than a week ever holds, so in practice never reached.
export const MAX_UNSETTLED_ROWS = 500;
// The sent (and skipped) messages shown: the newest ones only.
export const MAX_SETTLED_ROWS = 200;

function windowFilter(): string {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  // Quoted: a timestamp's ":" and "." are part of PostgREST's filter syntax.
  return `created_at.gte."${since}",retry_requested_at.gte."${since}"`;
}

export const deliveryQueries = {
  // Final failures and pending messages, newest first. Not cut short (bar
  // the guard): these are the rows someone may have to act on.
  unsettled() {
    return queryOptions({
      queryKey: ["deliveries", "unsettled"],
      queryFn: async (): Promise<DeliveryRow[]> => {
        const { data, error } = await createClient()
          .from("notification_deliveries")
          .select(COLUMNS)
          .or(windowFilter())
          .not("status", "in", "(sent,skipped)")
          .order("created_at", { ascending: false })
          .limit(MAX_UNSETTLED_ROWS);
        if (error) throw error;
        return data as DeliveryRow[];
      },
    });
  },

  // Sent and skipped messages, newest first, the newest MAX_SETTLED_ROWS.
  settled() {
    return queryOptions({
      queryKey: ["deliveries", "settled"],
      queryFn: async (): Promise<DeliveryRow[]> => {
        const { data, error } = await createClient()
          .from("notification_deliveries")
          .select(COLUMNS)
          .or(windowFilter())
          .in("status", ["sent", "skipped"])
          .order("created_at", { ascending: false })
          .limit(MAX_SETTLED_ROWS);
        if (error) throw error;
        return data as DeliveryRow[];
      },
    });
  },

  // How many final failures the log's first section lists: the sidebar's
  // count. Same window and statuses, so the two always agree.
  failureCount() {
    return queryOptions({
      queryKey: ["deliveries", "failure-count"],
      queryFn: async (): Promise<number> => {
        const { count, error } = await createClient()
          .from("notification_deliveries")
          .select("id", { count: "exact", head: true })
          .or(windowFilter())
          .in("status", FINAL_FAILURE_STATUSES);
        if (error) throw error;
        return count ?? 0;
      },
    });
  },

  dispatchStatus() {
    return queryOptions({
      queryKey: ["deliveries", "dispatch-status"],
      queryFn: async (): Promise<DispatchStatus | null> => {
        const { data, error } = await createClient()
          .from("notification_dispatch_status")
          .select("last_run_at, channel_problem, channel_problem_since")
          .maybeSingle();
        if (error) throw error;
        return data;
      },
    });
  },
};
