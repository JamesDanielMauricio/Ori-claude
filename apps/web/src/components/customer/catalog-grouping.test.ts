import { describe, expect, it } from "vitest";

import type { CatalogRow } from "./catalog-grouping";
import { filterFamiliesByName, groupCatalogForBrowsing } from "./catalog-grouping";

// A catalog row as get_orderable_catalog_for_customer returns it. Ids are
// the names, so the expectations below read as names.
function row(family: string, variety: string, palletsOrdered = 0): CatalogRow {
  return {
    family_id: family,
    family_name: family,
    variety_id: variety,
    variety_name: variety,
    sizes: null,
    pack_type: "pallets",
    price: null,
    price_range_from: null,
    price_range_to: null,
    price_type: null,
    is_orderable: true,
    pallets_ordered: palletsOrdered,
    comment: null,
    image_url: null,
    variety_image_url: null,
    max_orderable_for_customer: 10,
  };
}

const familyOrder = (rows: CatalogRow[], usage?: ReadonlyMap<string, number>) =>
  groupCatalogForBrowsing(rows, usage).map((group) => group.familyId);

describe("groupCatalogForBrowsing", () => {
  // The RPC returns rows by family name, then variety name.
  const rows = [
    row("אגס", "אגס-1"),
    row("בננה", "בננה-1"),
    row("בננה", "בננה-2"),
    row("גזר", "גזר-1", 2),
    row("דלעת", "דלעת-1"),
    row("זית", "זית-1", 1),
  ];

  it("without history: families in today's order first, then A→Z", () => {
    expect(familyOrder(rows)).toEqual(["גזר", "זית", "אגס", "בננה", "דלעת"]);
    expect(familyOrder(rows, new Map())).toEqual(["גזר", "זית", "אגס", "בננה", "דלעת"]);
  });

  it("with history: today's-order families first, then by family average high→low, then the rest A→Z", () => {
    // בננה's average is the sum of its two varieties (0.1 + 0.3 = 0.4),
    // more than דלעת's 0.3.
    const usage = new Map([
      ["דלעת-1", 0.3],
      ["בננה-1", 0.1],
      ["בננה-2", 0.3],
    ]);
    expect(familyOrder(rows, usage)).toEqual(["גזר", "זית", "בננה", "דלעת", "אגס"]);
  });

  it("inside the today's-order band, families follow the average too", () => {
    const usage = new Map([
      ["זית-1", 0.5],
      ["גזר-1", 0.2],
    ]);
    expect(familyOrder(rows, usage)).toEqual(["זית", "גזר", "אגס", "בננה", "דלעת"]);
  });

  it("varieties inside a family: by average high→low, ties keep the incoming order", () => {
    const family = [
      row("עגבניה", "עגבניה-א"),
      row("עגבניה", "עגבניה-ב"),
      row("עגבניה", "עגבניה-ג"),
      row("עגבניה", "עגבניה-ד"),
    ];
    const usage = new Map([
      ["עגבניה-ג", 0.4],
      ["עגבניה-ב", 0.1],
      ["עגבניה-ד", 0.1],
    ]);
    const [group] = groupCatalogForBrowsing(family, usage);
    expect(group?.varieties.map((variety) => variety.variety_id)).toEqual([
      "עגבניה-ג",
      "עגבניה-ב",
      "עגבניה-ד",
      "עגבניה-א",
    ]);
  });

  it("a variety that left the shop since the screen opened still counts for its family, so the family keeps its place", () => {
    // חציל-ארוך sold out to other customers mid-order; the live update
    // dropped it from this customer's rows. The screen still remembers it.
    const opened = [...rows, row("חציל", "חציל-ארוך"), row("חציל", "חציל-בלאדי")];
    const now = [...rows, row("חציל", "חציל-בלאדי")];
    const seen = new Map(opened.map((r) => [r.variety_id, r]));
    const usage = new Map([
      ["חציל-ארוך", 0.4],
      ["חציל-בלאדי", 0.05],
      ["דלעת-1", 0.3],
    ]);
    expect(familyOrder(opened, usage)).toEqual(["גזר", "זית", "חציל", "דלעת", "אגס", "בננה"]);
    const groups = groupCatalogForBrowsing(now, usage, seen);
    expect(groups.map((group) => group.familyId)).toEqual(["גזר", "זית", "חציל", "דלעת", "אגס", "בננה"]);
    // Remembered for the ranking only: the sold-out row does not come back.
    expect(groups.find((group) => group.familyId === "חציל")?.varieties.map((v) => v.variety_id)).toEqual([
      "חציל-בלאדי",
    ]);
  });

  it("ignores history for a variety that is not in today's shop", () => {
    const usage = new Map([
      ["נעלם-1", 9],
      ["דלעת-1", 0.1],
    ]);
    const groups = groupCatalogForBrowsing(rows, usage);
    expect(groups.map((group) => group.familyId)).toEqual(["גזר", "זית", "דלעת", "אגס", "בננה"]);
    expect(groups.flatMap((group) => group.varieties)).toHaveLength(rows.length);
  });
});

// James, 2026-12-15 (a screenshot of the office's "הזמנה — א.צ" popup): "Add a
// search product field in orders". The box matches as the stock popup's does:
// a product by its own name or its family's.
describe("filterFamiliesByName", () => {
  const families = [
    {
      familyId: "f1",
      familyName: "פלפל אדום",
      varieties: [{ varietyName: "מובחר" }, { varietyName: "סוג ב" }],
    },
    { familyId: "f2", familyName: "פלפל צהוב", varieties: [{ varietyName: "מובחר" }] },
    {
      familyId: "f3",
      familyName: "ענבים יבוא לבן",
      varieties: [{ varietyName: "טומפסון" }, { varietyName: "אדום גלובוס" }],
    },
    { familyId: "f4", familyName: "פפאיה", varieties: [{ varietyName: "ירוקה" }] },
  ];
  const names = (list: typeof families) =>
    list.map(
      (family) =>
        `${family.familyName}: ${family.varieties.map((variety) => variety.varietyName).join(", ")}`,
    );

  it("keeps every family when the box is empty or only spaces", () => {
    expect(filterFamiliesByName(families, "")).toBe(families);
    expect(filterFamiliesByName(families, "   ")).toBe(families);
  });

  it("keeps a family whose name matches with all its products", () => {
    expect(names(filterFamiliesByName(families, "פלפל"))).toEqual([
      "פלפל אדום: מובחר, סוג ב",
      "פלפל צהוב: מובחר",
    ]);
  });

  it("keeps only the matching products of a family whose name doesn't match", () => {
    expect(names(filterFamiliesByName(families, "גלובוס"))).toEqual([
      "ענבים יבוא לבן: אדום גלובוס",
    ]);
  });

  it("matches a family name and a product name in the same search", () => {
    expect(names(filterFamiliesByName(families, "אדום"))).toEqual([
      "פלפל אדום: מובחר, סוג ב",
      "ענבים יבוא לבן: אדום גלובוס",
    ]);
  });

  it("ignores spaces around what was typed", () => {
    expect(names(filterFamiliesByName(families, "  פפאיה "))).toEqual(["פפאיה: ירוקה"]);
  });

  it("drops every family when nothing matches", () => {
    expect(filterFamiliesByName(families, "אבוקדו")).toEqual([]);
  });
});
