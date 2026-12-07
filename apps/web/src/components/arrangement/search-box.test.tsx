import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SearchBox } from "./search-box";

// The one search box of the סידור screen: the customers board's חיפוש לקוח…,
// and the growers column's חיפוש מגדל… dropdown, which is built on it (James,
// 2026-12-06). Esc emptying it is checked in the real browser (the arrangement
// screen check), where keys can be pressed.
describe("SearchBox", () => {
  const html = renderToStaticMarkup(
    <SearchBox value="כהן" onChange={() => {}} label="חיפוש לקוח" placeholder="חיפוש לקוח…" />,
  );
  const input = html.match(/<input[^>]*>/)?.[0] ?? "";

  it("is a search field, named for what it searches, showing the text typed", () => {
    expect(input).toContain('type="search"');
    expect(input).toContain('aria-label="חיפוש לקוח"');
    expect(input).toContain('placeholder="חיפוש לקוח…"');
    expect(input).toContain('value="כהן"');
  });

  it("carries field-control, so its text is 16px on touch screens and an iPhone doesn't zoom in", () => {
    expect(input).toMatch(/class="[^"]*\bfield-control\b/);
  });

  // What the growers dropdown hands it: its combobox attributes, and the list
  // of suggestions to show under the box.
  it("passes extra attributes through to the input", () => {
    const markup = renderToStaticMarkup(
      <SearchBox
        value=""
        onChange={() => {}}
        label="חיפוש מגדל"
        placeholder="חיפוש מגדל…"
        inputProps={{ role: "combobox", "aria-expanded": false, "aria-autocomplete": "list" }}
      />,
    );
    const tag = markup.match(/<input[^>]*>/)?.[0] ?? "";
    expect(tag).toContain('role="combobox"');
    expect(tag).toContain('aria-expanded="false"');
    expect(tag).toContain('aria-autocomplete="list"');
  });

  it("shows what it is given under the input, inside its wrapper", () => {
    const markup = renderToStaticMarkup(
      <SearchBox value="" onChange={() => {}} label="חיפוש מגדל" placeholder="חיפוש מגדל…">
        <p>under</p>
      </SearchBox>,
    );
    expect(markup.indexOf("<p>under</p>")).toBeGreaterThan(markup.indexOf("<input"));
    expect(markup.endsWith("<p>under</p></div>")).toBe(true);
  });
});
