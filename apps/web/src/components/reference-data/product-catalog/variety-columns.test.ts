import { describe, expect, it } from "vitest";

import { blankForm, blankRow, orDash } from "./catalog-form";
import { buildVarietyColumns, type VarietyColumnsContext } from "./variety-columns";

// Client, 2026-12-16: the products table (מוצרים and מוצרים שנקטפו share it)
// drops משפחה, גודל and סוג אריזה, removed outright (his choice "B", over
// hiding them by default), and בעונה. A product keeps whatever values it has
// for them; they are just not shown or edited here any more. On 2026-12-18
// גודל came back on both screens, and קוד מוצר went.
describe("the products table's columns", () => {
  const keys = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
  }).map((column) => column.key);

  it("has no משפחה, סוג אריזה, בעונה or קוד מוצר column", () => {
    for (const gone of ["family", "packType", "seasonal", "code"]) expect(keys).not.toContain(gone);
  });

  it("has גודל after the name, then the rest, in order", () => {
    expect(keys).toEqual([
      "name",
      "sizes",
      "priceType",
      "price",
      "overbooking",
      "orderCap",
      "highlight",
      "created",
    ]);
  });
});

// מוצרים שנקטפו adds the day's stock after the name; גודל follows it, where it
// sat before 2026-12-16.
describe("the picked list's columns", () => {
  const keys = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
    stockByVariety: new Map(),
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
    ]);
  });
});

// What the column shows: the variety's own sizes value, or a dash.
describe("the גודל column", () => {
  const sizes = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
  }).find((column) => column.key === "sizes")!;

  it("shows the variety's sizes", () => {
    expect(sizes.label).toBe("גודל");
    expect(sizes.render({ ...blankRow("F"), sizes: "גדול" })).toBe("גדול");
  });

  it("shows a dash when it has none", () => {
    expect(sizes.render({ ...blankRow("F"), sizes: null })).toEqual(orDash(null));
  });
});
