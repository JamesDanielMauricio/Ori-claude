import type { ComponentProps } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { CustomerDemand } from "./board-data";
import { CustomerDemandBoard } from "./customer-demand-board";

// The box under the board's "לא הזמינו את המוצר הנבחר" rule (James,
// 2026-12-06). With מנגו מאיה selected, the two customers above the rule are
// אברהם שיווק (ordered it) and גולן פירות (moved up with +); the three below
// are everyone else trading today.
function customer(customerId: string, customerName: string, varietyIds: string[]): CustomerDemand {
  return {
    dailyOrderId: `o-${customerId}`,
    customerId,
    customerName,
    status: "open",
    ordered: varietyIds.length,
    allocated: 0,
    hasSelected: false,
    lines: varietyIds.map((varietyId, index) => ({
      orderLineId: `ol-${customerId}-${index}`,
      varietyId,
      varietyName: varietyId === "v-mango" ? "מאיה" : "לימון 100",
      familyName: varietyId === "v-mango" ? "מנגו" : "לימון",
      ordered: 1,
      previousOrdered: null,
      allocated: 0,
      comment: null,
      allocations: [],
    })),
  };
}

const customers = [
  customer("c-1", "אברהם שיווק", ["v-mango"]),
  customer("c-2", "גולן פירות", []),
  customer("c-3", "אברבנאל", ["v-lemon"]),
  customer("c-4", "דן ירקות", []),
  customer("c-5", "משק לוי", []),
];

type Props = ComponentProps<typeof CustomerDemandBoard>;

function render(overrides: Partial<Props> = {}, toHtml: (node: React.ReactElement) => string = renderToStaticMarkup) {
  const props: Props = {
    customers,
    selection: { pickLineId: "pl-1", varietyId: "v-mango", growerId: "g-1" },
    selected: null,
    promoted: new Set(["c-2"]),
    editable: false,
    saving: false,
    filterVarietyId: null,
    onFilterVariety: () => {},
    onPromote: () => {},
    onEditOrders: () => {},
    onRemind: () => {},
    remindDisabled: () => false,
    remindingId: null,
    onArrange: async () => true,
    onSave: async () => true,
    onDelete: () => {},
    search: "",
    onSearchChange: () => {},
    ...overrides,
  };
  return toHtml(<CustomerDemandBoard {...props} />);
}

const RULE = "לא הזמינו את המוצר הנבחר";
const cardNames = (html: string) => [...html.matchAll(/<article[^>]*?aria-label="([^"]+)"/g)].map((match) => match[1]);
// The cards above the dashed rule and below it, by customer name.
function split(html: string) {
  const at = html.indexOf(RULE);
  return at === -1
    ? { above: cardNames(html), below: [] }
    : { above: cardNames(html.slice(0, at)), below: cardNames(html.slice(at)) };
}
// The number beside the "לקוחות" title.
const count = (html: string) => /לקוחות<\/h2><span[^>]*>([^<]*)<\/span>/.exec(html)?.[1];

describe("CustomerDemandBoard: the חיפוש לקוח… box", () => {
  it("has no box while no product is selected (there is no rule to sit under)", () => {
    const html = render({ selection: null });
    expect(html).not.toContain(RULE);
    expect(html).not.toContain('aria-label="חיפוש לקוח"');
  });

  it("puts the box right under the rule, above the first card below it", () => {
    const html = render();
    const rule = html.indexOf(RULE);
    const box = html.indexOf('aria-label="חיפוש לקוח"');
    const firstBelow = html.indexOf('aria-label="אברבנאל"');
    expect(rule).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(rule);
    expect(firstBelow).toBeGreaterThan(box);
    expect(html).toContain('placeholder="חיפוש לקוח…"');
  });

  // James, 2026-12-07: the box fills the board's width, like the cards under
  // it, instead of stopping at about one card wide.
  it("fills the width: the box's wrapper has no max-width cap", () => {
    const html = render();
    const box = html.indexOf('aria-label="חיפוש לקוח"');
    const wrapperAt = html.lastIndexOf('<div class="relative', box);
    const wrapperClass = /^<div class="([^"]*)"/.exec(html.slice(wrapperAt))?.[1];
    expect(wrapperAt).toBeGreaterThan(html.indexOf(RULE));
    expect(wrapperClass).toBeDefined();
    expect(wrapperClass).not.toMatch(/(^|\s)max-w-/);
  });

  it("narrows only the cards below the rule; both customers above stay, matching or not", () => {
    const { above, below } = split(render({ search: "אבר" }));
    expect(above).toEqual(["אברהם שיווק", "גולן פירות"]);
    expect(below).toEqual(["אברבנאל"]);
  });

  it("counts what is on screen as X מתוך Y while narrowing, and the plain number otherwise", () => {
    expect(count(render({ search: "אבר" }))).toBe("3 מתוך 5");
    expect(count(render())).toBe("5");
    expect(count(render({ search: "   " }))).toBe("5");
  });

  it("says when nothing below the rule matches, and keeps the cards above", () => {
    const html = render({ search: " זזז " });
    const { above, below } = split(html);
    expect(html).toContain("אין תוצאות עבור &quot;זזז&quot;");
    expect(above).toEqual(["אברהם שיווק", "גולן פירות"]);
    expect(below).toEqual([]);
    expect(count(html)).toBe("2 מתוך 5");
  });

  it("writes the no-match message and the count as one piece of text each, so a translated page can swap them", () => {
    const html = render({ search: " זזז " }, renderToString);
    expect(html).toContain("אין תוצאות עבור &quot;זזז&quot;");
    expect(html).toContain(">2 מתוך 5<");
  });

  // James's pick (2026-12-06): a search that found someone, then + on them,
  // used to end on "אין תוצאות", which read as if they had gone.
  it("says everyone found was moved above the line once + has moved every match up", () => {
    const html = render({ search: "גולן" });
    const { above, below } = split(html);
    expect(html).toContain("כל מי שנמצא הועבר מעל הקו");
    expect(html).not.toContain("אין תוצאות");
    expect(above).toEqual(["אברהם שיווק", "גולן פירות"]);
    expect(below).toEqual([]);
    expect(count(html)).toBe("2 מתוך 5");
  });

  it("keeps the no-match message when the only match was above the line all along (he ordered it; no one moved him)", () => {
    const html = render({ search: "אברהם" });
    expect(html).toContain("אין תוצאות עבור &quot;אברהם&quot;");
    expect(html).not.toContain("כל מי שנמצא הועבר מעל הקו");
  });

  it("writes the moved-up line as one piece of text, so a translated page can swap it with the no-match message", () => {
    const html = render({ search: "גולן" }, renderToString);
    expect(html).toContain(">כל מי שנמצא הועבר מעל הקו<");
  });
});
