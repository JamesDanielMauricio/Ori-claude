import { describe, expect, it } from "vitest";

import { blankForm } from "./catalog-form";
import { buildVarietyColumns, type VarietyColumnsContext } from "./variety-columns";

// Client, 2026-12-16: the products table (מוצרים and מוצרים שנקטפו share it)
// drops משפחה, גודל and סוג אריזה, removed outright (his choice "B", over
// hiding them by default), and בעונה. A product keeps whatever values it has
// for them; they are just not shown or edited here any more.
describe("the products table's columns", () => {
  const keys = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
  }).map((column) => column.key);

  it("has no משפחה, גודל, סוג אריזה or בעונה column", () => {
    for (const gone of ["family", "sizes", "packType", "seasonal"]) expect(keys).not.toContain(gone);
  });

  it("keeps the rest, in order", () => {
    expect(keys).toEqual(["name", "priceType", "price", "overbooking", "orderCap", "highlight", "created", "code"]);
  });
});

// 2026-12-18: מוצרים שנקטפו wants its גודל column back, after the stock,
// where it sat before. מוצרים stays without it (above).
describe("the picked list's columns", () => {
  const keys = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
    stockByVariety: new Map(),
    showSizes: true,
  }).map((column) => column.key);

  it("has the stock, then גודל, then the rest", () => {
    expect(keys).toEqual([
      "name",
      "stock",
      "sizes",
      "priceType",
      "price",
      "overbooking",
      "orderCap",
      "highlight",
      "created",
      "code",
    ]);
  });
});
