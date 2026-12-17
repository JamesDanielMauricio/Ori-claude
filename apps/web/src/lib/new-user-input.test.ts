import { INVALID_PHONE_MESSAGE } from "@ori/shared/phone";
import { describe, expect, it } from "vitest";

import { newUserInput, PASSWORD_TOO_SHORT_MESSAGE, type NewUserForm } from "./new-user-input";

function form(values: Partial<NewUserForm> = {}): NewUserForm {
  return {
    displayName: "דני",
    email: "dani@example.test",
    role: "grower",
    companyId: "c1",
    phoneNumber: "",
    blockedProductVarietyIds: new Set(),
    productCategory: "both",
    password: "4821",
    ...values,
  };
}

describe("newUserInput", () => {
  it("sends the row tidied: name trimmed, email lower-case, phone in its stored form", () => {
    expect(
      newUserInput(
        form({
          displayName: "  דני  ",
          email: "  Dani@Example.TEST ",
          phoneNumber: "050-123-4567",
          blockedProductVarietyIds: new Set(["v1", "v2"]),
        }),
      ),
    ).toEqual({
      email: "dani@example.test",
      displayName: "דני",
      role: "grower",
      companyId: "c1",
      phoneNumber: "0501234567",
      password: "4821",
      blockedProductVarietyIds: ["v1", "v2"],
      productCategory: null,
    });
  });

  it("keeps the password exactly as typed, and a blank phone as none", () => {
    const input = newUserInput(form({ password: " 48 21 ", phoneNumber: "  " }));
    expect(input.password).toBe(" 48 21 ");
    expect(input.phoneNumber).toBeNull();
  });

  it("sends a customer's category, and nobody else's", () => {
    expect(newUserInput(form({ role: "customer", productCategory: "fruit" })).productCategory).toBe(
      "fruit",
    );
    expect(
      newUserInput(form({ role: "backoffice", productCategory: "fruit" })).productCategory,
    ).toBeNull();
  });

  it.each([
    ["no name", { displayName: "  " }, "יש להזין שם תצוגה."],
    ["no email", { email: null }, "כתובת האימייל אינה תקינה."],
    ["a broken email", { email: "dani@" }, "כתובת האימייל אינה תקינה."],
    ["a 3-character password", { password: "123" }, PASSWORD_TOO_SHORT_MESSAGE],
    ["a password past bcrypt's 72 bytes", { password: "א".repeat(37) }, "הסיסמה ארוכה מדי."],
    ["no role", { role: "" as const, companyId: "" }, "יש לבחור תפקיד."],
    ["no company", { companyId: "" }, "יש לבחור חברה שמתאימה לתפקיד."],
    ["a phone that isn't one", { phoneNumber: "12" }, INVALID_PHONE_MESSAGE],
  ])("refuses %s with the sentence to fix it", (_what, values, message) => {
    expect(() => newUserInput(form(values))).toThrow(message);
  });

  it("says first what comes first in the row", () => {
    expect(() => newUserInput(form({ displayName: "", email: "", password: "" }))).toThrow(
      "יש להזין שם תצוגה.",
    );
  });
});
