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
      {...overrides}
    />,
  );
}

// James, 2026-12-06: the חיפוש מגדל… box at the top of the סידור growers column
// is a dropdown. It suggests growers and jumps to the one chosen, and the
// column itself keeps every grower; only a product clicked on a customer's
// card still narrows it. The dropdown is tested in grower-finder.test.tsx, and
// keys, clicks and the jump in the real browser (the arrangement screen check).
describe("GrowerSupplyColumn with the חיפוש מגדל… dropdown", () => {
  it("lists every grower, in the order given, under the dropdown box, with the plain count", () => {
    const markup = render();
    const at = ["אברהמי אהוד", "גולדי", "תמר"].map((name) => markup.indexOf(name));
    expect(at.every((index) => index > -1)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(markup).toContain('role="combobox"');
    expect(markup).toContain('placeholder="חיפוש מגדל…"');
    expect(markup).not.toContain("מתוך");
  });

  it("with a product clicked on a customer's card, lists only the growers who brought it, counted X מתוך Y", () => {
    const markup = render({ filterVariety: lemon });
    expect(markup).toContain("גולדי");
    expect(markup).toContain("תמר");
    expect(markup).not.toContain("אברהמי אהוד");
    expect(markup).toContain("2 מתוך 3");
  });

  // Chrome's "Translate this page" swaps every text node for <font> tags while
  // React keeps pointing at the old nodes. This message changes in place when
  // another product nobody brought is clicked: one string is rewritten whole,
  // but loose pieces of text are removed one by one, and removing a piece the
  // translator replaced crashes the screen. renderToString marks the seam
  // between two neighbouring text nodes with <!-- -->, so a message written
  // in one piece has none.
  it("keeps the product filter's message when no grower brought the product, written in one piece", () => {
    const html = render({ filterVariety: { varietyId: "v-none", varietyName: "שזיף" } }, renderToString);
    expect(html).toContain(">אף מגדל לא הביא את שזיף.<");
  });

  // A grower chosen in the dropdown gets the focus at the very top of the
  // column's scrolling list, where an outline drawn outside the row is cut
  // off and shows as a stray L. Drawn inside the row, it shows whole.
  it("draws a row's focus ring inside the row, so the edge of the list can't cut it off", () => {
    const toggles = render().match(/<button[^>]*aria-expanded="[^"]*"[^>]*>/g) ?? [];
    expect(toggles).toHaveLength(3);
    for (const tag of toggles) expect(tag).toContain("focus-visible:-outline-offset-2");
  });

  it("keeps everything in a row clear of that ring: room at the far end, where the pickup time sits", () => {
    const classes = (render().match(/<button[^>]*aria-expanded="[^"]*"[^>]*>/g) ?? []).map(
      (tag) => tag.match(/class="([^"]*)"/)?.[1]?.split(" ") ?? [],
    );
    expect(classes).toHaveLength(3);
    for (const list of classes) expect(list).toContain("pe-2");
  });

  it("shows no search box on a day with no growers", () => {
    const markup = render({ growers: [] });
    expect(markup).toContain("אין היצע רשום עדיין.");
    expect(markup).not.toContain("חיפוש מגדל…");
  });

  it("puts the box above the scrolling list, so it stays in place", () => {
    const markup = render();
    const box = markup.indexOf('placeholder="חיפוש מגדל…"');
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeLessThan(markup.indexOf("lg:overflow-y-auto"));
  });
});
