import { describe, expect, it } from "vitest";

import { MAX_PASSWORD_BYTES, passwordFitsBcrypt } from "./password";

describe("passwordFitsBcrypt", () => {
  it("counts bytes, not characters", () => {
    expect(passwordFitsBcrypt("a".repeat(MAX_PASSWORD_BYTES))).toBe(true);
    expect(passwordFitsBcrypt("a".repeat(MAX_PASSWORD_BYTES + 1))).toBe(false);
    // 36 Hebrew letters are 72 bytes; 37 are 74.
    expect(passwordFitsBcrypt("א".repeat(36))).toBe(true);
    expect(passwordFitsBcrypt("א".repeat(37))).toBe(false);
  });

  it("takes a short one", () => {
    expect(passwordFitsBcrypt("1234")).toBe(true);
  });
});
