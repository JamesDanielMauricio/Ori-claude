import { describe, expect, it } from "vitest";

import { stockEditCheck } from "./stock-edit";

describe("stockEditCheck", () => {
  it("accepts a total at the arranged floor", () => {
    expect(stockEditCheck({ picked: "8", leftover: "1", arranged: 9 })).toEqual({
      ok: true,
      picked: 8,
      leftover: 1,
    });
  });

  it("refuses below it", () => {
    expect(stockEditCheck({ picked: "8", leftover: "0", arranged: 9 })).toEqual({
      ok: false,
      reason: "below_arranged",
    });
  });

  it("an empty box is missing", () => {
    expect(stockEditCheck({ picked: "", leftover: "0", arranged: 0 })).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(stockEditCheck({ picked: "5", leftover: "", arranged: 0 })).toEqual({
      ok: false,
      reason: "empty",
    });
  });

  // Half pallets since migration 0117. In JavaScript 0.7 + 0.2 is
  // 0.8999999999999999: still not below 0.9 arranged.
  it("takes tenths, and adds them up without JavaScript's rounding noise", () => {
    expect(stockEditCheck({ picked: "2.5", leftover: "0", arranged: 2.5 })).toEqual({
      ok: true,
      picked: 2.5,
      leftover: 0,
    });
    expect(stockEditCheck({ picked: "0.7", leftover: "0.2", arranged: 0.9 })).toEqual({
      ok: true,
      picked: 0.7,
      leftover: 0.2,
    });
    expect(stockEditCheck({ picked: "2.4", leftover: "0", arranged: 2.5 })).toEqual({
      ok: false,
      reason: "below_arranged",
    });
  });

  it("0 and 0 are allowed when nothing is arranged", () => {
    expect(stockEditCheck({ picked: "0", leftover: "0", arranged: 0 })).toEqual({
      ok: true,
      picked: 0,
      leftover: 0,
    });
  });
});
