import type { ComponentProps } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { GrowerSupply } from "./board-data";
import { GrowerSupplyColumn } from "./grower-supply-column";

// A grower with one family whose lines each hold 1 picked pallet, so every
// line has supply: listedFamilies lists it and growerCarries counts it.
function grower(id: string, name: string, varietyIds: string[]): GrowerSupply {
  return {
    growerId: id,
    growerName: name,
    pickId: `pick-${id}`,
    status: "submitted",
    pickupTime: null,
    picked: varietyIds.length,
    leftover: 0,
    allocated: 0,
    families: [
      {
        familyId: `family-${id}`,
        familyName: "משפחה",
        imageUrl: null,
        lines: varietyIds.map((varietyId) => ({
          pickLineId: `line-${id}-${varietyId}`,
          varietyId,
          varietyName: varietyId,
          picked: 1,
          leftover: 0,
          allocated: 0,
          remaining: 1,
          comment: null,
        })),
      },
    ],
    hasSelected: false,
  };
}

const growers = [
  grower("g-a", "אברהמי אהוד", ["v-mango"]),
  grower("g-g", "גולדי", ["v-lemon"]),
  grower("g-t", "תמר", ["v-lemon"]),
];

const lemon = { varietyId: "v-lemon", varietyName: "לימון 100" };

function render(
  overrides: Partial<ComponentProps<typeof GrowerSupplyColumn>> = {},
  toHtml: typeof renderToStaticMarkup = renderToStaticMarkup,
) {
  const noop = () => {};
  return toHtml(
    <GrowerSupplyColumn
      growers={growers}
      selection={null}
      expandedId={null}
      onToggle={noop}
      onSelect={noop}
      onEditPick={noop}
      onToggleTruck={noop}
      search=""
      onSearchChange={noop}
      {...overrides}
    />,
  );
}

// James, 2026-12-06: a small חיפוש מגדל… box at the top of the סידור growers
// column narrows the list as you type, together with the product filter.
describe("GrowerSupplyColumn's grower search", () => {
  it("shows every grower and an empty search box, with the plain count", () => {
    const markup = render();
    expect(markup).toContain("אברהמי אהוד");
    expect(markup).toContain("גולדי");
    expect(markup).toContain("תמר");
    expect(markup).toContain('placeholder="חיפוש מגדל…"');
    expect(markup).toContain('aria-label="חיפוש מגדל"');
    expect(markup).not.toContain("מתוך");
  });

  it("narrows the list to the names that contain the search, and counts X מתוך Y", () => {
    const markup = render({ search: "אבר" });
    expect(markup).toContain("אברהמי אהוד");
    expect(markup).not.toContain("גולדי");
    expect(markup).not.toContain("תמר");
    expect(markup).toContain("1 מתוך 3");
  });

  it("applies the search and the product filter together", () => {
    // "י" is in אברהמי אהוד and גולדי; לימון 100 is carried by גולדי and תמר.
    // Only גולדי passes both.
    const markup = render({ search: "י", filterVariety: lemon });
    expect(markup).toContain("גולדי");
    expect(markup).not.toContain("אברהמי אהוד");
    expect(markup).not.toContain("תמר");
    expect(markup).toContain("1 מתוך 3");
  });

  it("says so when no name matches, quoting the search without its spaces", () => {
    expect(render({ search: " זזז " })).toContain("אין תוצאות עבור &quot;זזז&quot;");
  });

  it("keeps the product filter's own message when that filter alone matches no one", () => {
    const markup = render({ search: "אבר", filterVariety: { varietyId: "v-none", varietyName: "שזיף" } });
    expect(markup).toContain("אף מגדל לא הביא את שזיף.");
    expect(markup).not.toContain("אין תוצאות");
  });

  it("shows no search box on a day with no growers", () => {
    const markup = render({ growers: [] });
    expect(markup).toContain("אין היצע רשום עדיין.");
    expect(markup).not.toContain("חיפוש מגדל…");
  });

  // Chrome's "Translate this page" swaps every text node for <font> tags while
  // React keeps pointing at the old nodes. The two messages take turns in the
  // same <p>, so when one turns into the other React rewrites that <p>'s
  // text: one string is rewritten whole, but loose pieces of text are removed
  // one by one, and removing a piece the translator replaced crashes the
  // screen. renderToString marks the seam between two neighbouring text
  // nodes with <!-- -->, so a message written in one piece has none.
  it("writes both empty-list messages as one piece of text each, so a translated page can swap them", () => {
    const product = render({ search: "אבר", filterVariety: { varietyId: "v-none", varietyName: "שזיף" } }, renderToString);
    expect(product).toContain("אף מגדל לא הביא את שזיף.");
    expect(render({ search: " זזז " }, renderToString)).toContain("אין תוצאות עבור &quot;זזז&quot;");
  });

  it("puts the box above the scrolling list, so it stays in place", () => {
    const markup = render();
    const box = markup.indexOf('placeholder="חיפוש מגדל…"');
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeLessThan(markup.indexOf("lg:overflow-y-auto"));
  });
});
