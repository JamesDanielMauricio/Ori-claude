import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { Icon } from "@/components/ui/icon";
import { FINAL_FAILURES_ANCHOR } from "@/lib/delivery-labels";
import { deliveryQueries } from "@/lib/queries/deliveries";

// The sidebar's WhatsApp alert (dev brief "WhatsApp retries and failure
// alerts", 2026-12-17): in the business-day panel, how many WhatsApp messages
// are final failures — three failed tries, nobody to send to, or not sent
// within 12 hours — shown only while there is at least one. A click opens the
// WhatsApp log at its final-failures section, where each has its reason and
// "send again".
//
// Read when the backoffice opens (the panel is in every backoffice screen's
// sidebar) and again whenever live updates say something changed — which
// the queue now says when a message becomes a final failure, is sent again,
// or goes out after that (migration 0122's trigger). The log's own refresh
// and "send again" re-read it too (every key under "deliveries"). A message
// that only expires (12 hours, no write at all) shows at the next re-read.
export function WhatsAppFailuresAlert() {
  const { data: count } = useQuery(deliveryQueries.failureCount());
  return <WhatsAppFailuresLink count={count ?? 0} />;
}

// The link itself, apart from its query so it can be drawn in a test.
export function WhatsAppFailuresLink({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = count === 1 ? "הודעת WhatsApp אחת נכשלה" : `${count} הודעות WhatsApp נכשלו`;
  return (
    <Link
      to={`/backoffice/notification-deliveries#${FINAL_FAILURES_ANCHOR}`}
      aria-label={`${label} — לפתיחת הכשלונות ביומן ההודעות`}
      className="flex items-center gap-2 rounded-md bg-danger-soft px-2.5 py-2 text-xs font-semibold text-danger ring-1 ring-inset ring-danger/25 transition-colors hover:bg-danger hover:text-danger-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
    >
      <Icon name="alertCircle" className="h-4 w-4 shrink-0" />
      <span className="flex-1">כשלונות WhatsApp</span>
      <span className="min-w-6 rounded-full bg-danger px-1.5 py-0.5 text-center tabular-nums text-danger-ink">
        {count}
      </span>
    </Link>
  );
}
