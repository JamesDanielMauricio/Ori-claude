import type { ComponentProps } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { CustomerDemand, SelectedPickLine } from "./board-data";
import { CustomerDemandBoard } from "./customer-demand-board";

// The box under the board's dashed rule (James, 2026-12-06). With מנגו מאיה
// selected, the two customers above the rule are אברהם שיווק (ordered it) and
// גולן פירות (moved up with +); the three below are everyone else trading
// today. No one here ordered another mango, so there is no middle group.
const VARIETIES: Record<string, { varietyName: string; familyId: string; familyName: string }> = {
  "v-mango": { varietyName: "מאיה", familyId: "f-mango", familyName: "מנגו" },
  "v-mango-keitt": { varietyName: "קיט", familyId: "f-mango", familyName: "מנגו" },
  "v-lemon": { varietyName: "לימון 100", familyId: "f-lemon", familyName: "לימון" },
};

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
      ...VARIETIES[varietyId]!,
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

// The same day plus אברמוב, who ordered another mango (קיט): the middle
// group (client via James, 2026-12-12).
const withSibling = [...customers, customer("c-6", "אברמוב", ["v-mango-keitt"])];

// The pick line selected in the growers column: one grower's מנגו מאיה.
const selectedMango: SelectedPickLine = {
  grower: {
    growerId: "g-1",
    growerName: "מגדל",
    pickId: "p-1",
    status: "submitted",
    submitted: true,
    pickupTime: null,
    picked: 5,
    leftover: 0,
    allocated: 0,
    families: [],
    hasSelected: true,
  },
  line: {
    pickLineId: "pl-1",
    varietyId: "v-mango",
    varietyName: "מאיה",
    picked: 5,
    leftover: 0,
    allocated: 0,
    remaining: 5,
    comment: null,
  },
  family: { familyId: "f-mango", familyName: "מנגו", imageUrl: null, lines: [] },
};

type Props = ComponentProps<typeof CustomerDemandBoard>;

function render(overrides: Partial<Props> = {}, toHtml: (node: React.ReactElement) => string = renderToStaticMarkup) {
  const props: Props = {
    customers,
    selection: { pickLineId: "pl-1", varietyId: "v-mango", growerId: "g-1" },
    selected: selectedMango,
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

// The bottom group's rule, and the middle group's (client via James,
// 2026-12-12), for the selected family מנגו.
const RULE = "לא הזמינו מנגו";
const MIDDLE_RULE = "הזמינו זן אחר של מנגו";
const cardNames = (html: string) => [...html.matchAll(/<article[^>]*?aria-label="([^"]+)"/g)].map((match) => match[1]);
// The cards above the dashed rule and below it, by customer name.
function split(html: string) {
  const at = html.indexOf(RULE);
  return at === -1
    ? { above: cardNames(html), below: [] }
    : { above: cardNames(html.slice(0, at)), below: cardNames(html.slice(at)) };
}
// The three groups, by customer name: above the middle rule, between the two
// rules, and below the bottom rule. A missing rule leaves its group empty.
function groups(html: string) {
  const middle = html.indexOf(MIDDLE_RULE);
  const bottom = html.indexOf(RULE);
  const topEnd = middle !== -1 ? middle : bottom !== -1 ? bottom : html.length;
  return {
    top: cardNames(html.slice(0, topEnd)),
    middle: middle === -1 ? [] : cardNames(html.slice(middle, bottom === -1 ? html.length : bottom)),
    bottom: bottom === -1 ? [] : cardNames(html.slice(bottom)),
  };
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
    expect(html).toContain("כל מי שנמצא הועבר לראש הרשימה");
    expect(html).not.toContain("אין תוצאות");
    expect(above).toEqual(["אברהם שיווק", "גולן פירות"]);
    expect(below).toEqual([]);
    expect(count(html)).toBe("2 מתוך 5");
  });

  it("keeps the no-match message when the only match was above the line all along (he ordered it; no one moved him)", () => {
    const html = render({ search: "אברהם" });
    expect(html).toContain("אין תוצאות עבור &quot;אברהם&quot;");
    expect(html).not.toContain("כל מי שנמצא הועבר לראש הרשימה");
  });

  it("writes the moved-up line as one piece of text, so a translated page can swap it with the no-match message", () => {
    const html = render({ search: "גולן" }, renderToString);
    expect(html).toContain(">כל מי שנמצא הועבר לראש הרשימה<");
  });
});

// Client via James, 2026-12-12: after the customers who ordered the selected
// variety, those who ordered another variety of its family, then the rest.
describe("CustomerDemandBoard: the family's middle group", () => {
  it("lays out three groups: this variety, another variety of the family, everyone else", () => {
    const html = render({ customers: withSibling });
    expect(groups(html)).toEqual({
      top: ["אברהם שיווק", "גולן פירות"],
      middle: ["אברמוב"],
      bottom: ["אברבנאל", "דן ירקות", "משק לוי"],
    });
  });

  it("puts the box under the middle rule, above its first card", () => {
    const html = render({ customers: withSibling });
    const middle = html.indexOf(MIDDLE_RULE);
    const box = html.indexOf('aria-label="חיפוש לקוח"');
    expect(middle).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(middle);
    expect(html.indexOf('aria-label="אברמוב"')).toBeGreaterThan(box);
    expect(html.indexOf(RULE)).toBeGreaterThan(html.indexOf('aria-label="אברמוב"'));
  });

  it("has no middle rule when no one ordered another variety of the family", () => {
    const html = render();
    expect(html).not.toContain(MIDDLE_RULE);
    expect(html.indexOf(RULE)).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="חיפוש לקוח"')).toBeGreaterThan(html.indexOf(RULE));
  });

  it("offers the selected product with + on a middle card", () => {
    const html = render({ customers: withSibling, editable: true });
    expect(html).toContain('aria-label="הצע את המוצר הנבחר לאברמוב"');
  });

  it("narrows both lower groups, never the top one, and counts all three", () => {
    const html = render({ customers: withSibling, search: "אבר" });
    expect(groups(html)).toEqual({
      top: ["אברהם שיווק", "גולן פירות"],
      middle: ["אברמוב"],
      bottom: ["אברבנאל"],
    });
    expect(count(html)).toBe("4 מתוך 6");
  });

  it("finds a middle customer by name and drops the bottom rule, which would head nothing", () => {
    const html = render({ customers: withSibling, search: "אברמוב" });
    expect(html).not.toContain(RULE);
    expect(html).not.toContain("אין תוצאות");
    expect(groups(html).middle).toEqual(["אברמוב"]);
    expect(count(html)).toBe("3 מתוך 6");
  });

  it("says when nothing in either lower group matches", () => {
    const html = render({ customers: withSibling, search: "זזז" });
    expect(html).toContain("אין תוצאות עבור &quot;זזז&quot;");
    expect(groups(html)).toEqual({ top: ["אברהם שיווק", "גולן פירות"], middle: [], bottom: [] });
    expect(count(html)).toBe("2 מתוך 6");
  });

  it("keeps the old two groups and rule text when the selected family is not known", () => {
    const html = render({ customers: withSibling, selected: null });
    expect(html).not.toContain(MIDDLE_RULE);
    const at = html.indexOf("לא הזמינו את המוצר הנבחר");
    expect(at).toBeGreaterThan(-1);
    expect(cardNames(html.slice(at))).toEqual(["אברבנאל", "דן ירקות", "משק לוי", "אברמוב"]);
  });

  // Real family names run to 23 characters ("פלפל אדום / כתום / צהוב", dev,
  // 2026-12-12), so the middle rule can be 40: on a phone it must wrap, not be
  // cut off at the board's edge. (The rule became a heading band on
  // 2026-12-16; its words still wrap.)
  it("lets a long heading wrap on a narrow screen: the words may shrink, never cut off", () => {
    const html = render({ customers: withSibling });
    const at = html.indexOf(`>${MIDDLE_RULE}<`);
    const words = /<span class="([^"]*)">[^<]*$/.exec(html.slice(0, at + 1))?.[1];
    expect(words).toBeDefined();
    expect(words).not.toMatch(/(^|\s)shrink-0(\s|$)/);
    expect(words).not.toMatch(/(^|\s)truncate(\s|$)/);
    expect(words).toMatch(/(^|\s)min-w-0(\s|$)/);
  });

  it("writes each rule as one piece of text, so a translated page can swap it", () => {
    const html = render({ customers: withSibling }, renderToString);
    expect(html).toContain(`>${MIDDLE_RULE}<`);
    expect(html).toContain(`>${RULE}<`);
  });

  // A sent order is the normal state on this board, so its card carries no
  // "נשלחה" chip (James, 2026-12-16); the other states still say what they are.
  it("shows no status chip for a sent order, and still shows one for an open order", () => {
    const html = render({
      customers: [{ ...customers[0]!, status: "submitted" }, customers[2]!],
    });
    const sent = html.slice(html.indexOf("aria-label=\"אברהם שיווק\""), html.indexOf("aria-label=\"אברבנאל\""));
    expect(sent).not.toContain("נשלחה");
    expect(html).toContain("פתוחה");
  });

  // The arranged number stays orange even once the line is fully arranged
  // (James, 2026-12-16): green read as a status it is not.
  it("draws the arranged number orange, also on a fully arranged line", () => {
    const full = customers[0]!;
    const html = render({
      customers: [{ ...full, allocated: 1, lines: [{ ...full.lines[0]!, allocated: 1 }] }],
    });
    const stats = html.slice(html.indexOf("title=\"הוזמן 1, חולק 1\""));
    expect(stats).toMatch(/^[^]*?<span class="font-semibold text-warning">1<\/span>/);
    expect(stats.slice(0, stats.indexOf("</span></span>"))).not.toContain("text-accent");
  });
});

// Client, 2026-12-16: "Separators need to be clearer". Each group is headed
// by a band with its name and how many cards are in it — the top group
// included, which had no heading — and the heading stays pinned at the top
// of the scrolling column while its group scrolls under it.
describe("CustomerDemandBoard: group headings", () => {
  const headings = (html: string) =>
    [...html.matchAll(/<h3[^>]*>(?:<span aria-hidden="true"[^>]*><\/span>)?<span[^>]*>([^<]*)<\/span><span[^>]*>([^<]*)<\/span><\/h3>/g)].map(
      (match) => `${match[1]}|${match[2]}`,
    );

  it("heads every group, the top one with the selected variety, each with its count", () => {
    expect(headings(render())).toEqual(["הזמינו מאיה|2", `${RULE}|3`]);
    expect(headings(render({ customers: withSibling }))).toEqual([
      "הזמינו מאיה|2",
      `${MIDDLE_RULE}|1`,
      `${RULE}|3`,
    ]);
  });

  it("puts the top heading above the top group's cards", () => {
    const html = render();
    const heading = html.indexOf("הזמינו מאיה");
    expect(heading).toBeGreaterThan(-1);
    expect(heading).toBeLessThan(html.indexOf('aria-label="אברהם שיווק"'));
  });

  it("counts the cards the search leaves", () => {
    expect(headings(render({ search: "אבר" }))).toEqual(["הזמינו מאיה|2", `${RULE}|1`]);
  });

  it("has no headings while no product is selected", () => {
    expect(headings(render({ selection: null, selected: null }))).toEqual([]);
  });

  it("pins each heading to the top of the scrolling column, from lg", () => {
    const tags = [...render({ customers: withSibling }).matchAll(/<h3 class="([^"]*)"/g)].map((m) => m[1]);
    expect(tags).toHaveLength(3);
    for (const cls of tags) expect(cls).toMatch(/(^|\s)lg:sticky(\s|$)/);
  });
});
