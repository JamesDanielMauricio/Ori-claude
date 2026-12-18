import type { StatusTone } from "@/components/ui/card";

// The states a queued WhatsApp message can be in. The rule that decides them
// lives in SQL, once (public.outbox_delivery_status, migrations 0078/0124) —
// the screen only names them.
export type DeliveryStatus = "sent" | "skipped" | "failed" | "expired" | "sending" | "retrying" | "waiting";

export const DELIVERY_STATUS: Record<DeliveryStatus, { label: string; tone: StatusTone; explain: string }> = {
  sent: { label: "נשלחה", tone: "accent", explain: "ההודעה הגיעה לכל הנמענים." },
  sending: { label: "בשליחה", tone: "neutral", explain: "נשלחת ממש עכשיו." },
  waiting: { label: "בתור", tone: "neutral", explain: "תישלח בהרצה הקרובה." },
  retrying: { label: "ניסיון חוזר", tone: "warning", explain: "השליחה נכשלה ותנוסה שוב בזמן המצוין." },
  failed: {
    label: "נכשלה",
    tone: "danger",
    explain: "שלושת הניסיונות נכשלו, או שאין למי לשלוח. אפשר לשלוח שוב אחרי תיקון הבעיה.",
  },
  expired: {
    label: "פג תוקף",
    tone: "danger",
    explain: "לא נשלחה תוך 12 שעות ולכן לא תישלח לבד. אפשר לשלוח שוב אם היא עדיין רלוונטית.",
  },
  skipped: {
    label: "לא נשלחה",
    tone: "neutral",
    explain: "לא נשלחה ולא תישלח: המתג של ההודעה היה כבוי, החברה לא פעילה, או שלא היה למי לשלוח.",
  },
};

// The WhatsApp log's sections, top to bottom (dev brief, 2026-12-17):
//   final   — final failures: three failed tries, nobody to send to, or not
//             sent within 12 hours. Nothing sends these on its own; each has
//             its reason and "send again". The sidebar counts these.
//   pending — still going out on its own: queued, being sent, or waiting to
//             try again.
//   sent    — went out.
//   skipped — never sent, and never sent later: its switch was off, its
//             company is inactive (0088), or it could reach nobody when it
//             was queued (0125). Each row says which (skipReason).
export type DeliverySection = "final" | "pending" | "sent" | "skipped";

export const DELIVERY_SECTION: Record<DeliveryStatus, DeliverySection> = {
  failed: "final",
  expired: "final",
  waiting: "pending",
  sending: "pending",
  retrying: "pending",
  sent: "sent",
  skipped: "skipped",
};

// The statuses of a final failure, for the queries that count and list them.
export const FINAL_FAILURE_STATUSES = (Object.keys(DELIVERY_SECTION) as DeliveryStatus[]).filter(
  (status) => DELIVERY_SECTION[status] === "final",
);

// The id of the log's final-failures section, which the sidebar's count
// links to.
export const FINAL_FAILURES_ANCHOR = "final-failures";

// "Send again" (retry_outbox_row) is offered on final failures only: a
// pending message is still being tried on its own, and a skipped one is never
// resent (migration 0048's rule; the database refuses it too).
export function canSendAgain(status: DeliveryStatus): boolean {
  return DELIVERY_SECTION[status] === "final";
}

// Why a final failure did not go out, for its row in the log: a headline in
// the office's words, and the technical detail under it when there is one.
//   - nobody to send to: the database's own sentence
//     (outbox_no_recipient_reason, migration 0124 — it starts with
//     NO_RECIPIENT_PREFIX), which already says what to fix;
//   - every try failed: how many, then the provider's last error;
//   - not sent within 12 hours (WhatsApp itself was down, say): that, then
//     the last error if any.
export const NO_RECIPIENT_PREFIX = "אין נמען:";

export function failureReason(row: {
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
}): { headline: string; detail: string | null } {
  if (row.status === "expired") return { headline: "לא נשלחה תוך 12 שעות", detail: row.last_error };
  if (row.last_error?.startsWith(NO_RECIPIENT_PREFIX)) return { headline: row.last_error, detail: null };
  const tries = Math.max(row.attempt_count, row.max_attempts);
  return { headline: `${tries} ניסיונות שליחה נכשלו`, detail: row.last_error };
}

// Why a skipped message was not sent, for its row in the log, from the reason
// the database or the dispatcher stored in last_error:
//   - nobody to send to when it was queued (0125): the database's own Hebrew
//     sentence (outbox_no_recipient_reason), which already says what to fix;
//   - an inactive company (0088's trigger): "Skipped: the company is inactive";
//   - its switch was off (the dispatcher: "Skipped: WhatsApp was disabled for
//     template …"), which is also what an older skip with no reason meant.
// Anything else is shown as stored, rather than guessed at.
const SKIPPED_INACTIVE_COMPANY = "Skipped: the company is inactive";
const SKIPPED_SWITCH_OFF_PREFIX = "Skipped: WhatsApp was disabled";

export function skipReason(lastError: string | null): string {
  if (lastError === null || lastError.startsWith(SKIPPED_SWITCH_OFF_PREFIX)) return "המתג של הודעה זו היה כבוי.";
  if (lastError.startsWith(NO_RECIPIENT_PREFIX)) return lastError;
  if (lastError === SKIPPED_INACTIVE_COMPANY) return "החברה לא פעילה.";
  return lastError;
}

// Which message this is, in the office's words. Since 0081 transporters get
// their own template; messages queued before that used the grower's, so the
// recipient type still tells those apart.
const TEMPLATE_LABELS: Record<string, string> = {
  close_arrangement_customer: "סגירת סידור — ללקוח",
  close_arrangement_grower: "סגירת סידור — למגדל",
  close_arrangement_grower_transporter: "סגירת סידור — למוביל",
  order_reminder: "תזכורת להזמנה",
  pick_reminder: "תזכורת לקטיף",
  pick_updated: "מגדל עדכן קטיף",
  order_submitted: "לקוח שלח הזמנה",
  order_submitted_copy: "העתק ללקוח ששלח הזמנה",
  stock_overbooking_reached: "מלאי — כל הנקטף הוזמן",
  stock_fully_exhausted: "מלאי — אזל כולל אוברבוקינג",
  shop_open: "החנות נפתחה",
  business_day_open_grower: "יום מסחר נפתח — למגדלים",
};

export function templateLabel(templateKey: string, recipientType: string): string {
  if (templateKey === "close_arrangement_grower" && recipientType === "transporter") return "סגירת סידור — למוביל";
  return TEMPLATE_LABELS[templateKey] ?? templateKey;
}

export const RECIPIENT_TYPE_LABEL: Record<string, string> = {
  customer: "לקוח",
  grower: "מגדל",
  transporter: "מוביל",
  backoffice: "משרד",
};
