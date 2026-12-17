import {
  EmailInUseError,
  OwnPasswordError,
  PasswordSetNotFinishedError,
  RecoveryLinkSendFailedError,
  RecoveryLinkUndeliverableError,
  UserNotFoundError,
  WeakPasswordError,
  type RecoveryLinkUndeliverableReason,
} from "@ori/domain/auth";
import { TRPCError } from "@trpc/server";

// What the admin reads when a reset is refused. Every one of these is
// raised before anything is changed, so each says so implicitly: nothing
// happened, fix this and try again.
const UNDELIVERABLE_MESSAGE: Record<RecoveryLinkUndeliverableReason, string> = {
  self_reset:
    "לא ניתן לאפס כאן את הסיסמה של החשבון שלך. לשינוי הסיסמה שלך השתמש במסך קביעת הסיסמה.",
  no_phone: "למשתמש אין מספר טלפון בפרופיל, ולכן אי אפשר לשלוח לו את הקישור ב-WhatsApp. הוסף מספר במסך המשתמשים ונסה שוב.",
  invalid_phone:
    "מספר הטלפון בפרופיל של המשתמש אינו תקין (מספר ישראלי, או מספר מחו״ל עם קידומת המדינה). תקן אותו במסך המשתמשים ונסה שוב.",
  whatsapp_disabled: "הודעות WhatsApp כבויות בהגדרות המערכת, ולכן הקישור לא נשלח. הפעל אותן ונסה שוב.",
  whatsapp_not_configured:
    "שליחת WhatsApp לא הוגדרה בשרת (חסרים פרטי ההתחברות ל-Green API), ולכן הקישור לא נשלח.",
  dev_phone_missing:
    "המערכת במצב פיתוח, ולא הוגדר מספר בדיקה לקבלת הודעות WhatsApp — ההודעה לא תישלח למשתמש האמיתי במצב זה.",
};

// Translates domain errors (which know nothing about HTTP/tRPC) into the
// appropriate TRPCError.
export function toTRPCError(error: unknown): TRPCError {
  if (error instanceof UserNotFoundError) {
    return new TRPCError({ code: "NOT_FOUND", message: "המשתמש לא נמצא.", cause: error });
  }
  if (error instanceof EmailInUseError) {
    return new TRPCError({
      code: "CONFLICT",
      message: "כתובת האימייל כבר רשומה למשתמש אחר.",
      cause: error,
    });
  }
  if (error instanceof RecoveryLinkUndeliverableError) {
    return new TRPCError({
      code: "PRECONDITION_FAILED",
      message: UNDELIVERABLE_MESSAGE[error.reason],
      cause: error,
    });
  }
  if (error instanceof RecoveryLinkSendFailedError) {
    // Raised only after the reset was applied — the admin has to know the
    // user is already signed out and their old password no longer works, so
    // the only way back in is a link, and that sending again is safe (a new
    // link replaces the old one).
    return new TRPCError({
      code: "BAD_GATEWAY",
      message: `שליחת הקישור ב-WhatsApp נכשלה (${error.detail}). המשתמש כבר נותק והסיסמה הקודמת שלו כבר לא פעילה, כך שהכניסה היא רק דרך קישור — אפשר לנסות לשלוח שוב.`,
      cause: error,
    });
  }
  // The three ways the office's "set a password" can fail. The first two are
  // refusals before anything changed; the third comes after the password
  // was already saved, so it says so.
  if (error instanceof OwnPasswordError) {
    return new TRPCError({
      code: "BAD_REQUEST",
      message:
        "לא ניתן לשנות כאן את הסיסמה של החשבון שלך. לשינוי הסיסמה שלך השתמש במסך קביעת הסיסמה.",
      cause: error,
    });
  }
  if (error instanceof WeakPasswordError) {
    return new TRPCError({
      code: "BAD_REQUEST",
      message: error.reasons.includes("pwned")
        ? "הסיסמה הזו מופיעה ברשימות של סיסמאות שדלפו, ולכן לא נשמרה. בחר סיסמה אחרת."
        : "הסיסמה לא עומדת בכללי האבטחה של המערכת, ולכן לא נשמרה. בחר סיסמה ארוכה יותר, עם אותיות ומספרים.",
      cause: error,
    });
  }
  if (error instanceof PasswordSetNotFinishedError) {
    return new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "הסיסמה החדשה נשמרה, אבל ניתוק המשתמש מהמכשירים שלו לא הושלם. אפשר לשמור את אותה סיסמה שוב — זה בטוח ומשלים את הפעולה.",
      cause: error,
    });
  }
  if (error instanceof TRPCError) {
    return error;
  }
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause: error });
}
