import {
  CompanyNotForRoleError,
  EmailInUseError,
  InvalidPhoneNumberError,
  OwnPasswordError,
  RecoveryLinkSendFailedError,
  RecoveryLinkUndeliverableError,
  UserNotFoundError,
  type RecoveryLinkUndeliverableReason,
} from "@ori/domain/auth";
import { INVALID_PHONE_MESSAGE } from "@ori/shared/phone";
import { TRPCError } from "@trpc/server";
import { describe, expect, it } from "vitest";

import { toTRPCError } from "./trpc-errors";

// Pure: builds errors in memory, touches no database.
describe("toTRPCError", () => {
  const reasons: RecoveryLinkUndeliverableReason[] = [
    "self_reset",
    "no_phone",
    "invalid_phone",
    "whatsapp_disabled",
    "whatsapp_not_configured",
    "dev_phone_missing",
  ];

  it.each(reasons)("turns the %s refusal into PRECONDITION_FAILED with a Hebrew message", (reason) => {
    const mapped = toTRPCError(new RecoveryLinkUndeliverableError(reason));
    expect(mapped.code).toBe("PRECONDITION_FAILED");
    expect(mapped.message).toMatch(/[֐-׿]/);
    expect(mapped.message).not.toContain(reason);
  });

  it("tells the admin a failed send happened after the user was signed out, and that retrying is safe", () => {
    const mapped = toTRPCError(new RecoveryLinkSendFailedError("Green API responded 500"));
    expect(mapped.code).toBe("BAD_GATEWAY");
    expect(mapped.message).toContain("Green API responded 500");
    expect(mapped.message).toContain("נותק");
    // The reset also ended the old password, so the link is the only way in.
    expect(mapped.message).toContain("הסיסמה הקודמת שלו כבר לא פעילה");
    expect(mapped.message).toContain("לנסות לשלוח שוב");
  });

  it("refuses the office user's own password as BAD_REQUEST in Hebrew", () => {
    const own = toTRPCError(new OwnPasswordError());
    expect(own.code).toBe("BAD_REQUEST");
    expect(own.message).toContain("החשבון שלך");
  });

  it("refuses a new user's company of another type, or bad phone, as BAD_REQUEST in Hebrew", () => {
    const company = toTRPCError(new CompanyNotForRoleError());
    expect(company.code).toBe("BAD_REQUEST");
    expect(company.message).toBe("יש לבחור חברה שמתאימה לתפקיד.");
    const phone = toTRPCError(new InvalidPhoneNumberError());
    expect(phone.code).toBe("BAD_REQUEST");
    expect(phone.message).toBe(INVALID_PHONE_MESSAGE);
  });

  it("maps an email another account has to CONFLICT in Hebrew", () => {
    const mapped = toTRPCError(new EmailInUseError());
    expect(mapped.code).toBe("CONFLICT");
    expect(mapped.message).toBe("כתובת האימייל כבר רשומה למשתמש אחר.");
  });

  it("maps a missing user to NOT_FOUND in Hebrew", () => {
    const mapped = toTRPCError(new UserNotFoundError());
    expect(mapped.code).toBe("NOT_FOUND");
    expect(mapped.message).toBe("המשתמש לא נמצא.");
  });

  it("passes TRPCErrors through and wraps anything else as INTERNAL_SERVER_ERROR", () => {
    const original = new TRPCError({ code: "FORBIDDEN" });
    expect(toTRPCError(original)).toBe(original);
    expect(toTRPCError(new Error("boom")).code).toBe("INTERNAL_SERVER_ERROR");
  });
});
