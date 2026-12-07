import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { GrowerSupply } from "./board-data";
import { GrowerFinder, GrowerSuggestions, growerSuggestions } from "./grower-finder";

// James, 2026-12-06: the סידור growers column's חיפוש מגדל… box drops down a
// list of the growers whose name contains what is typed, each with its pickup
// time; choosing one opens that grower's row. Keys, clicks and the jump itself
// are checked in the real browser (the arrangement screen check).

type Line = Pick<GrowerSupply, "growerId" | "growerName" | "pickupTime">;
const cohen: Line = { growerId: "g-cohen", growerName: "משק כהן", pickupTime: "07:30:00" };
const alon: Line = { growerId: "g-alon", growerName: "משק אלון", pickupTime: "08:15:00" };
const zait: Line = { growerId: "g-zait", growerName: "כרם הזית", pickupTime: null };
const three = [cohen, alon, zait];
const noop = () => {};

describe("growerSuggestions", () => {
  it("offers nothing until something is typed", () => {
    expect(growerSuggestions(three, "")).toEqual([]);
    expect(growerSuggestions(three, "   ")).toEqual([]);
  });

  it("offers every grower whose name contains the text, in the order given", () => {
    expect(growerSuggestions(three, "משק")).toEqual([cohen, alon]);
  });

  it("ignores the spaces around the text, and matches any part of the name", () => {
    expect(growerSuggestions(three, " כה ")).toEqual([cohen]);
    expect(growerSuggestions(three, "זית")).toEqual([zait]);
  });

  it("ignores letter case", () => {
    const latin: Line = { growerId: "g-latin", growerName: "Cohen Farm", pickupTime: null };
    expect(growerSuggestions([latin], "cohen")).toEqual([latin]);
  });
});

describe("GrowerSuggestions, the open list", () => {
  const html = renderToStaticMarkup(
    <GrowerSuggestions id="f" suggestions={three} highlighted={1} text="מ" onHighlight={noop} onChoose={noop} />,
  );
  // Each option, from its opening tag to its closing </div>: an option holds
  // only spans, so the first </div> is its own.
  const options = html.match(/<div[^>]*role="option"[\s\S]*?<\/div>/g) ?? [];

  it("is a list with one option per grower, numbered from the list's own id", () => {
    expect(html).toContain('role="listbox"');
    expect(options).toHaveLength(3);
    expect(options.map((option) => option.match(/id="([^"]*)"/)?.[1])).toEqual(["f-0", "f-1", "f-2"]);
  });

  it("marks only the highlighted line, and tints it", () => {
    expect(options.map((option) => option.includes('aria-selected="true"'))).toEqual([false, true, false]);
    expect(options[1]).toContain("bg-accent-soft");
    expect(options[0]).not.toContain("bg-accent-soft");
  });

  // Chrome (130 on) and Firefox let Tab stop on a scrolling box that holds
  // nothing focusable. Tab from the box would land on the list, the box would
  // lose the focus and take the list away, and the focus would fall to the
  // page itself.
  it("is never a Tab stop of its own, with matches or without", () => {
    const panelTag = (markup: string) => markup.match(/<div[^>]*>/)?.[0] ?? "";
    expect(panelTag(html)).toContain('tabindex="-1"');
    const none = renderToStaticMarkup(
      <GrowerSuggestions id="f" suggestions={[]} highlighted={0} text="זזז" onHighlight={noop} onChoose={noop} />,
    );
    expect(panelTag(none)).toContain('tabindex="-1"');
  });

  it("shows each grower's name, and the pickup time when there is one", () => {
    expect(options[0]).toContain("משק כהן");
    expect(options[0]).toMatch(/<span[^>]*dir="ltr"[^>]*>07:30<\/span>/);
    expect(options[1]).toContain("משק אלון");
    expect(options[1]).toContain(">08:15<");
    expect(options[2]).toContain("כרם הזית");
    expect(options[2]).not.toContain('dir="ltr"');
  });
});

describe("GrowerSuggestions with no match", () => {
  // Chrome's "Translate this page" swaps every text node for <font> tags while
  // React keeps pointing at the old ones. This message changes with every key
  // typed: written as one string, React rewrites it whole; in loose pieces it
  // would remove them one by one and crash the screen. renderToString marks
  // the seam between two neighbouring text nodes with <!-- -->, so a message
  // in one piece has none.
  it("says so, quoting the text without its spaces, in one piece of text", () => {
    const html = renderToString(
      <GrowerSuggestions id="f" suggestions={[]} highlighted={0} text=" זזז " onHighlight={noop} onChoose={noop} />,
    );
    expect(html).not.toContain('role="option"');
    expect(html).not.toContain('role="listbox"');
    expect(html).toContain(">אין תוצאות עבור &quot;זזז&quot;<");
  });
});

describe("GrowerFinder, before anything is typed", () => {
  const html = renderToStaticMarkup(<GrowerFinder growers={three} onChoose={noop} />);
  const input = html.match(/<input[^>]*>/)?.[0] ?? "";

  it("is a combobox named חיפוש מגדל, closed, with no list under it", () => {
    expect(input).toContain('role="combobox"');
    expect(input).toContain('aria-expanded="false"');
    expect(input).toContain('aria-autocomplete="list"');
    expect(input).toContain('aria-label="חיפוש מגדל"');
    expect(input).toContain('placeholder="חיפוש מגדל…"');
    // Only while the list is there: an id pointing at nothing is an
    // accessibility error.
    expect(input).not.toContain("aria-controls");
    expect(input).not.toContain("aria-activedescendant");
    expect(html).not.toContain('role="listbox"');
  });

  it("keeps the shared box's field-control, so an iPhone doesn't zoom in", () => {
    expect(input).toMatch(/class="[^"]*\bfield-control\b/);
  });
});
