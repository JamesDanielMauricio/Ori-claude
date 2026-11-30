import { describe, expect, it } from "vitest";

import { blankRow, toFormState, zeroLimitNeedsWarning } from "./catalog-form";

// A stored product with an order limit of 5, opened for editing.
const row = { ...blankRow("f"), id: "v1", name: "קוונדיש", number_of_orders_per_customer: 5, version: 1 };
const withLimit = (text: string) => ({ ...toFormState(row), numberOfOrdersPerCustomer: text });

// Saving a product whose limit goes from a number to 0 or empty deletes its
// orders on the open day (migration 0114), so the screen warns first — and
// only then.
describe("zeroLimitNeedsWarning", () => {
  it("warns when a stored number becomes 0 or empty while a day is open", () => {
    for (const text of ["", "0", "0.0"]) {
      expect(zeroLimitNeedsWarning(row, withLimit(text), true), text).toBe(true);
    }
  });

  it("does not warn with no day open, a number above 0, a limit already 0 or empty, or a new product", () => {
    expect(zeroLimitNeedsWarning(row, withLimit("0"), false)).toBe(false);
    expect(zeroLimitNeedsWarning(row, withLimit("1"), true)).toBe(false);
    expect(zeroLimitNeedsWarning({ ...row, number_of_orders_per_customer: 0 }, withLimit(""), true)).toBe(false);
    expect(zeroLimitNeedsWarning({ ...row, number_of_orders_per_customer: null }, withLimit("0"), true)).toBe(false);
    expect(zeroLimitNeedsWarning(null, withLimit(""), true)).toBe(false);
  });
});
