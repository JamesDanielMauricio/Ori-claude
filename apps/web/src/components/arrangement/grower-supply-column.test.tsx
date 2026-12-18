import type { ComponentProps } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { GrowerSupply } from "./board-data";
import { GrowerSupplyColumn } from "./grower-supply-column";

// A grower with one family whose lines each hold 1 picked pallet, so every
// line has supply: listedFamilies lists it and growerCarries counts it.
function grower(
  id: string,
  name: string,
  varietyIds: string[],
  over: Partial<GrowerSupply> = {},
): GrowerSupply {
  return {
    growerId: id,
    growerName: name,
    pickId: `pick-${id}`,
    status: "submitted",
    submitted: true,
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
    ...over,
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

// Client, 2026-12-16: a grower's row is green once they sent their pick,
// orange while they have stock but haven't sent it. User, 2026-12-18: white
// with no stock, whether they sent their pick or not.
describe("GrowerSupplyColumn row colours", () => {
  // The opening tag of one grower's row (the tinted bar with their name).
  const rowTag = (markup: string, id: string) => {
    const from = markup.indexOf(`data-grower-id="${id}"`);
    expect(from).toBeGreaterThan(-1);
    const tag = /<div[^>]*data-tone="[a-z]+"[^>]*>/.exec(markup.slice(from));
    expect(tag).not.toBeNull();
    return tag?.[0] ?? "";
  };
  const day = [
    grower("g-sent", "אבי", ["v-lemon"]),
    grower("g-stock", "גולדי", ["v-lemon"], { submitted: false, status: "draft" }),
    // No stock: nothing picked or carried in. Not sent either, and with
    // pallets already arranged from them (a closed day's history).
    grower("g-none", "תמר", ["v-lemon"], {
      submitted: false,
      status: "closed",
      picked: 0,
      leftover: 0,
      allocated: 2,
    }),
  ];

  it("colours a grower who sent their pick green", () => {
    const tag = rowTag(render({ growers: day }), "g-sent");
    expect(tag).toContain('data-tone="sent"');
    expect(tag).toContain("bg-grower-sent");
  });

  it("colours a grower with stock who hasn't sent it orange", () => {
    const tag = rowTag(render({ growers: day }), "g-stock");
    expect(tag).toContain('data-tone="stock"');
    expect(tag).toContain("bg-grower-stock");
  });

  it("leaves a grower with no stock white", () => {
    const tag = rowTag(render({ growers: day }), "g-none");
    expect(tag).toContain('data-tone="none"');
    expect(tag).not.toContain("bg-grower-sent");
    expect(tag).not.toContain("bg-grower-stock");
  });

  // A grower can send an empty pick ("nothing today"): white, not green.
  it("leaves a grower with no stock white even once they sent their pick", () => {
    const sentEmpty = grower("g-empty", "אבי", []);
    expect(sentEmpty.submitted).toBe(true);
    const tag = rowTag(render({ growers: [sentEmpty] }), "g-empty");
    expect(tag).toContain('data-tone="none"');
    expect(tag).not.toContain("bg-grower-sent");
  });

  // The small "N נקטף" line under the name sits on the tint too: in the
  // lighter grey it fell just under 4.5:1 there, so it uses ink-muted.
  it("draws the count line in a grey that stays readable on the tints", () => {
    const markup = render({ growers: day });
    const from = markup.indexOf('data-grower-id="g-stock"');
    const line = /<span class="([^"]*)"><span>[^<]*נקטף<\/span>/.exec(markup.slice(from));
    expect(line?.[1]).toMatch(/(^|\s)text-ink-muted(\s|$)/);
  });

  // An open card used to tint its row green; that would now read as "sent".
  it("keeps the row's own colour while its card is open", () => {
    const markup = render({ growers: day, expandedId: "g-stock" });
    const tag = rowTag(markup, "g-stock");
    expect(tag).toContain("bg-grower-stock");
    expect(tag).not.toContain("bg-grower-sent");
  });
});
