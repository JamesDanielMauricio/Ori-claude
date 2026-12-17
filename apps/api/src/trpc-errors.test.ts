import {
  OwnPasswordError,
  PasswordSetNotFinishedError,
  RecoveryLinkSendFailedError,
  RecoveryLinkUndeliverableError,
  UserNotFoundError,
  WeakPasswordError,
  type RecoveryLinkUndeliverableReason,
} from "@ori/domain/auth";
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

  it("refuses the office's own password, and a weak one, as BAD_REQUEST in Hebrew", () => {
    const own = toTRPCError(new OwnPasswordError());
    expect(own.code).toBe("BAD_REQUEST");
    expect(own.message).toContain("החשבון שלך");

    const weak = toTRPCError(new WeakPasswordError(["length"]));
    expect(weak.code).toBe("BAD_REQUEST");
    expect(weak.message).toContain("לא נשמרה");
    expect(weak.message).not.toContain("length");

    // A leaked password gets its own reason: "longer" wouldn't help.
    const leaked = toTRPCError(new WeakPasswordError(["pwned"]));
    expect(leaked.message).toContain("דלפו");
  });

  it("tells the office a password was saved even though the sign-out step failed, and that saving again is safe", () => {
    const mapped = toTRPCError(new PasswordSetNotFinishedError(new Error("connection reset")));
    expect(mapped.code).toBe("INTERNAL_SERVER_ERROR");
    expect(mapped.message).toContain("הסיסמה החדשה נשמרה");
    expect(mapped.message).toContain("בטוח");
    expect(mapped.message).not.toContain("connection reset");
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
