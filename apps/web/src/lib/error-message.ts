// The sentence a failed action's toast shows, from whatever the action threw.
//
// Most failures already carry a readable message — a PostgREST error, one of
// the API's Hebrew tRPC errors. The exception is input validation: every save
// runs its form through a zod schema (packages/domain) before calling the
// server, and a ZodError's `message` is a JSON dump of its issues in English —
// which is what saving a blank name used to put in front of the user. It is
// recognised by `name` rather than `instanceof` because apps/web doesn't
// depend on zod directly.

import {
  COMMENT_LENGTH_MESSAGE,
  LEFTOVER_PALLETS_MESSAGE,
  LIMIT_MESSAGES,
  ORDERED_PALLETS_MESSAGE,
  PICKED_PALLETS_MESSAGE,
} from "@ori/shared/limits";
import { PALLET_QUANTITY_MESSAGE } from "@ori/shared/pallets";
import { PRICE_TYPE_MESSAGES } from "@ori/shared/price-type";

interface ValidationIssue {
  code?: unknown;
  type?: unknown;
  expected?: unknown;
  validation?: unknown;
  message?: unknown;
}

function validationMessage(issue: ValidationIssue | undefined): string {
  // A pick or order past the database's limits (migration 0109) — 10,000
  // pallets, a 501-character comment: the schemas' own Hebrew message, which
  // names the limit.
  if (typeof issue?.message === "string" && LIMIT_MESSAGES.includes(issue.message)) return issue.message;
  // A quantity with a second decimal place (workbook Task 35; picks since
  // migration 0117) — the pick, order and arrangement schemas' own Hebrew
  // message.
  if (issue?.code === "custom" && issue.message === PALLET_QUANTITY_MESSAGE) return PALLET_QUANTITY_MESSAGE;
  // A product's price that its price type needs (migration 0100) — the
  // product schema's own Hebrew messages.
  if (issue?.code === "custom" && typeof issue.message === "string" && PRICE_TYPE_MESSAGES.includes(issue.message)) {
    return issue.message;
  }
  if (issue?.code === "too_small" && issue.type === "string") return "יש למלא את כל שדות החובה.";
  if (issue?.code === "invalid_string" && issue.validation === "uuid") return "יש לבחור ערך מהרשימה.";
  if (issue?.code === "invalid_type" && issue.expected === "integer") return "יש להזין מספר שלם.";
  if (issue?.code === "invalid_type" && issue.expected === "number") return "יש להזין מספר.";
  if (issue?.code === "too_small" && issue.type === "number") return "המספר שהוזן קטן מדי.";
  if (issue?.code === "too_big" && issue.type === "number") return "המספר שהוזן גדול מדי.";
  return "הנתונים שהוזנו אינם תקינים — בדוק את השדות ונסה שוב.";
}

// The database's own refusal of a limit (migration 0109) — Postgres's English
// "violates check constraint …", which names the rule. The screens check the
// same limits first, so this is only reached by a value the schema let through;
// it reads the same as the schema's message either way.
const LIMIT_BY_CONSTRAINT: Record<string, string> = {
  // A pick finer than a tenth (0117, which replaced 0109's whole-pallet rule).
  daily_pick_products_pallets_picked_tenths: PALLET_QUANTITY_MESSAGE,
  daily_pick_products_pallets_picked_range: PICKED_PALLETS_MESSAGE,
  // A trigger, not a CHECK, that words its refusal the same way (0109).
  daily_pick_products_leftover_range: LEFTOVER_PALLETS_MESSAGE,
  daily_order_products_pallets_ordered_range: ORDERED_PALLETS_MESSAGE,
  daily_pick_products_comment_length: COMMENT_LENGTH_MESSAGE,
  daily_order_products_comment_length: COMMENT_LENGTH_MESSAGE,
  daily_orders_comment_length: COMMENT_LENGTH_MESSAGE,
};

function limitRefusal(code: unknown, message: string): string | null {
  if (code !== "23514") return null;
  const constraint = /violates check constraint "([^"]+)"/.exec(message)?.[1];
  return (constraint && LIMIT_BY_CONSTRAINT[constraint]) || null;
}

// Deleting a record that other records still point to (a customer with
// orders, a grower with picks, a product that was sold) is refused by the
// database with Postgres's own English text (workbook Task 32). Only the
// delete case is translated: the same code on an insert or update means a
// missing reference, and keeps its own message.
const IN_USE_ON_DELETE = "אי אפשר למחוק — הרשומה כבר בשימוש (בהזמנות, בליקוטים או בסידורים). אפשר להפוך אותה ללא פעילה במקום.";

// save_pick_lines' refusals (migration 0076), which used to reach the toast in
// the function's own English — the pick editor's "שמור" and the "בשם מגדל"
// picking upload both call it. Each is recognised by its message as well as
// its code, because the codes are shared: P0006 is also a proposal cell
// filled while it was being saved (0085), P0007 every forward-only status
// check, P0002 any missing row.
//
// Worded for everyone who saves a pick: the grower on their own screen reads
// these too (the same editor, routes/grower/picks.tsx), so nothing here
// points at a control only the office has, such as the arrangement board's
// truck icon — the upload dialog says that part itself.
//
// The floor's message names the number already arranged but not the line it
// was on, so neither does this (the upload's preview names the row itself
// before saving, lib/picking-import.ts).
const PICK_BELOW_ARRANGED =
  /^CONFLICT: cannot reduce pallets picked(?: \+ leftover)? to \S+ — (\S+) pallets already arranged/;

function pickSaveRefusal(code: unknown, message: string): string | null {
  if (code === "P0006") {
    const arranged = PICK_BELOW_ARRANGED.exec(message)?.[1];
    if (arranged !== undefined) {
      return `כבר סודרו ${Number(arranged)} משטחים מאחד המוצרים ללקוחות, ואי אפשר להוריד את מה שנקטף ואת העודף שלו מתחת לזה.`;
    }
  }
  if (code === "P0007" && message.startsWith("INVALID_STATE: this pick is closed")) {
    return "הליקוט סגור, ואי אפשר לשנות אותו.";
  }
  if (code === "P0002" && message.startsWith("NOT_FOUND: pick product line")) {
    return "אחד המוצרים כבר לא בליקוט. רעננו את הדף ונסו שוב.";
  }
  if (code === "42501" && message.startsWith("FORBIDDEN: not this pick's grower")) {
    return "אין הרשאה לשנות את הליקוט הזה.";
  }
  return null;
}

// send_order_reminder's two refusals about the chosen recipients (P0008, the
// code every INVALID_INPUT shares — hence the message check as well).
function reminderRecipientRefusal(code: unknown, message: string): string | null {
  if (code !== "P0008") return null;
  if (message.startsWith("INVALID_INPUT: choose at least one recipient")) {
    return "יש לבחור לפחות אדם אחד.";
  }
  if (message.startsWith("INVALID_INPUT: a recipient is not a user of this customer")) {
    return "אחד המקבלים כבר לא משויך ללקוח הזה. סגרו את החלון ופתחו אותו שוב.";
  }
  return null;
}

// submit_order's refusal of a line over what is left for this customer (P0008
// again — hence the message check). The order screen checks the same limit
// before sending, so this is reached only when the stock changed after it did:
// another customer took the last pallets while the confirmation was open, or
// both pressed send at once (found 2026-11-22: the toast showed the English,
// scrambled by the right-to-left page). The number is what this customer may
// order now, written without a unit: some products are counted in crates.
const ORDER_OVER_LIMIT = /^INVALID_INPUT: \S+ pallets requested exceeds the ([\d.]+) pallet limit available/;

function orderOverLimitRefusal(code: unknown, message: string): string | null {
  if (code !== "P0008") return null;
  const limit = ORDER_OVER_LIMIT.exec(message)?.[1];
  if (limit === undefined) return null;
  const left = Number(limit);
  return left > 0
    ? `המלאי השתנה בינתיים, ומאחד המוצרים אפשר להזמין עכשיו עד ${left}. תקנו את הכמות ושלחו שוב.`
    : "המלאי השתנה בינתיים, ואחד המוצרים אזל. תקנו את הכמות ושלחו שוב.";
}

// submit_order's refusal of a send whose screen missed a change (migration
// 0111, workbook Task 09): someone else changed the order after this screen
// read it. P0006 is shared (the pick floor above, a proposal cell — 0085), hence
// the message check. The order screen reads the order again when it sees this,
// keeping what its person typed — so the sentence says so.
function orderChangedRefusal(code: unknown, message: string): string | null {
  if (code === "P0006" && message.startsWith("CONFLICT: the order changed since this screen read it")) {
    return "מישהו אחר עדכן את ההזמנה בינתיים, ולכן היא לא נשלחה. המסך עודכן, ומה שהקלדתם נשאר בו — בדקו ושלחו שוב.";
  }
  return null;
}

// send_order_reminder when the customer submitted while the window was open
// (P0007). Matched on the message too: other P0007 refusals mean other things
// and keep showing as they are.
function reminderAlreadySubmittedRefusal(code: unknown, message: string): string | null {
  if (
    code === "P0007" &&
    message.startsWith("INVALID_STATE: cannot send a reminder about an order that's already been submitted")
  ) {
    return "הלקוח כבר שלח את ההזמנה, ואין צורך בתזכורת.";
  }
  return null;
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const { name, issues, message, code } = error as { name?: unknown; issues?: unknown; message?: unknown; code?: unknown };
    if (name === "ZodError" && Array.isArray(issues)) {
      return validationMessage(issues[0] as ValidationIssue | undefined);
    }
    if (code === "23503" && typeof message === "string" && message.startsWith("update or delete on table")) {
      return IN_USE_ON_DELETE;
    }
    if (typeof message === "string") {
      const limit = limitRefusal(code, message);
      if (limit) return limit;
      const refusal = pickSaveRefusal(code, message);
      if (refusal) return refusal;
      const recipientRefusal = reminderRecipientRefusal(code, message);
      if (recipientRefusal) return recipientRefusal;
      const submittedRefusal = reminderAlreadySubmittedRefusal(code, message);
      if (submittedRefusal) return submittedRefusal;
      const overLimit = orderOverLimitRefusal(code, message);
      if (overLimit) return overLimit;
      const orderChanged = orderChangedRefusal(code, message);
      if (orderChanged) return orderChanged;
    }
    if (typeof message === "string" && message) return message;
  }
  return "שגיאה לא ידועה";
}
