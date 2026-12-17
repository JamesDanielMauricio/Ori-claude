import { describe, expect, it } from "vitest";

import {
  canSendAgain,
  DELIVERY_SECTION,
  DELIVERY_STATUS,
  failureReason,
  FINAL_FAILURE_STATUSES,
  skipReason,
  templateLabel,
  type DeliveryStatus,
} from "./delivery-labels";

describe("delivery labels", () => {
  it("names every state outbox_delivery_status can return", () => {
    const states: DeliveryStatus[] = ["sent", "skipped", "failed", "expired", "sending", "retrying", "waiting"];
    for (const state of states) expect(DELIVERY_STATUS[state].label).toBeTruthy();
  });

  it("sorts every state into the log's sections: final failures, pending (queued, sending, retrying), sent, skipped", () => {
    expect(DELIVERY_SECTION).toEqual({
      failed: "final",
      expired: "final",
      waiting: "pending",
      sending: "pending",
      retrying: "pending",
      sent: "sent",
      skipped: "skipped",
    });
    expect(FINAL_FAILURE_STATUSES).toEqual(["failed", "expired"]);
  });

  it("offers 'send again' only on final failures", () => {
    expect(canSendAgain("failed")).toBe(true);
    expect(canSendAgain("expired")).toBe(true);
    expect(canSendAgain("retrying")).toBe(false);
    expect(canSendAgain("waiting")).toBe(false);
    expect(canSendAgain("sent")).toBe(false);
    expect(canSendAgain("sending")).toBe(false);
    expect(canSendAgain("skipped")).toBe(false);
  });

  it("explains a final failure: the database's no-recipient sentence as is, else the tries and the last error, or the 12 hours", () => {
    const base = { attempt_count: 3, max_attempts: 3 };
    const nobody = "אין נמען: לחברה אין קבוצת WhatsApp, ולאף משתמש שלה אין מספר טלפון תקין.";
    expect(failureReason({ ...base, status: "failed", last_error: nobody })).toEqual({ headline: nobody, detail: null });
    expect(failureReason({ ...base, status: "failed", last_error: "Green API responded 500" })).toEqual({
      headline: "3 ניסיונות שליחה נכשלו",
      detail: "Green API responded 500",
    });
    // A message that used 4 of the old five tries before 0124.
    expect(failureReason({ ...base, attempt_count: 4, status: "failed", last_error: null }).headline).toBe("4 ניסיונות שליחה נכשלו");
    expect(failureReason({ ...base, attempt_count: 0, status: "expired", last_error: "Green API responded 401" })).toEqual({
      headline: "לא נשלחה תוך 12 שעות",
      detail: "Green API responded 401",
    });
  });

  it("says why a skipped message was not sent: nobody to send to as the database words it, an inactive company, or its switch", () => {
    // 0125: queued for a customer with no WhatsApp group and nobody with a phone.
    const nobody = "אין נמען: לאף משתמש של החברה אין מספר טלפון תקין, והודעה מהסוג הזה לא נשלחת לקבוצה.";
    expect(skipReason(nobody)).toBe(nobody);
    // 0088's trigger.
    expect(skipReason("Skipped: the company is inactive")).toBe("החברה לא פעילה.");
    // The dispatcher, when the message's switch is off — and an old skip with no reason.
    expect(skipReason('Skipped: WhatsApp was disabled for template "shop_open" when dispatch ran')).toBe("המתג של הודעה זו היה כבוי.");
    expect(skipReason(null)).toBe("המתג של הודעה זו היה כבוי.");
    // Anything else is shown as stored.
    expect(skipReason("Skipped: something new")).toBe("Skipped: something new");
  });

  it("names the customer's private copy of a new order (0107)", () => {
    expect(templateLabel("order_submitted_copy", "customer")).toBe("העתק ללקוח ששלח הזמנה");
  });

  it("tells the transporter's copy of the grower message apart, and falls back to the key", () => {
    expect(templateLabel("close_arrangement_grower", "grower")).toBe("סגירת סידור — למגדל");
    expect(templateLabel("close_arrangement_grower", "transporter")).toBe("סגירת סידור — למוביל");
    // 0081: the transporter's own template.
    expect(templateLabel("close_arrangement_grower_transporter", "transporter")).toBe("סגירת סידור — למוביל");
    expect(templateLabel("something_new", "customer")).toBe("something_new");
  });
});
