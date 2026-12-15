import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PickProductLineRow } from "@/lib/queries/grower";

import { groupDraftByFamily, PickVarietyRow } from "./pick-lines-editor";

// One product (variety) row as the grower's picks screen, "בשם מגדל" and the
// arrangement board's pencil draw it: its <li> classes.
function rowClasses(pallets: string, leftover: string) {
  const html = renderToStaticMarkup(
    <ul>
      <PickVarietyRow
        id="line-1"
        varietyName="קווין"
        pallets={pallets}
        leftover={leftover}
        comment=""
        locked={false}
        onUpdate={() => {}}
      />
    </ul>,
  );
  const [, classes = ""] = /<li class="([^"]*)"/.exec(html) ?? [];
  return classes.split(/\s+/);
}

// James, 2026-12-07: a product holding stock (נקטף or עודף above 0) is
// highlighted in the same green as its family's row, without a bar along the
// edge, so an opened family shows which of its products hold stock.
describe("PickVarietyRow", () => {
  it("highlights a product with a pick", () => {
    expect(rowClasses("2", "")).toContain("bg-accent-soft");
  });

  it("highlights a product holding only a carried-over leftover", () => {
    expect(rowClasses("", "1")).toContain("bg-accent-soft");
  });

  it("leaves a product with nothing picked and nothing left over plain", () => {
    expect(rowClasses("", "")).not.toContain("bg-accent-soft");
    expect(rowClasses("0", "0")).not.toContain("bg-accent-soft");
  });

  it("draws no bar along the row's edge", () => {
    expect(rowClasses("2", "1").some((name) => name.startsWith("shadow-"))).toBe(false);
  });
});

// One line of a grower's pick, as the query returns it.
function line(
  id: string,
  familyId: string,
  familyName: string,
  name: string,
  sizes: string | null,
  leftover = 0,
): PickProductLineRow {
  return {
    id,
    pallets_picked: 0,
    leftover_pallets: leftover,
    comment: null,
    product_variety_id: `v-${id}`,
    product_varieties: {
      name,
      sizes,
      family_id: familyId,
      product_families: { name: familyName, image_url: null },
    },
  };
}

// James, 2026-12-15 (a screenshot of "מלאי — סיטון"): "Please sort
// alphabetically" — the products inside a family came in the query's own
// order. The families keep their order: those holding stock first, then the
// rest, each alphabetical.
describe("groupDraftByFamily", () => {
  const rows = [
    // In the order the screenshot showed them.
    line("1", "f-clem", "קלמנטינה", "מירב", "65"),
    line("2", "f-clem", "קלמנטינה", "מיכל", "70 טרפק"),
    line("3", "f-clem", "קלמנטינה", "מירב", "80 טרפק", 4),
    line("4", "f-clem", "קלמנטינה", "מירב", "75 טרפק", 4),
    line("5", "f-clem", "קלמנטינה", "מיכל", "60 / 65"),
    line("6", "f-apple", "תפוח", "גאלה", null),
    line("7", "f-avo", "אבוקדו", "האס", null),
    line("8", "f-avo", "אבוקדו", "אטינגר", null),
  ];

  it("lists the products inside each family alphabetically", () => {
    const families = groupDraftByFamily(rows, []);
    const clementine = families.find((family) => family.familyName === "קלמנטינה");
    expect(clementine?.varieties.map((variety) => variety.varietyName)).toEqual([
      "מיכל 60 / 65",
      "מיכל 70 טרפק",
      "מירב 65",
      "מירב 75 טרפק",
      "מירב 80 טרפק",
    ]);
    const avocado = families.find((family) => family.familyName === "אבוקדו");
    expect(avocado?.varieties.map((variety) => variety.varietyName)).toEqual(["אטינגר", "האס"]);
  });

  it("keeps the families' own order: those holding stock first, then the rest, each alphabetical", () => {
    expect(groupDraftByFamily(rows, []).map((family) => family.familyName)).toEqual([
      "קלמנטינה",
      "אבוקדו",
      "תפוח",
    ]);
  });
});
