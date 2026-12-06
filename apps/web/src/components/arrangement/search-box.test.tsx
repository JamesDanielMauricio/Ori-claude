import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SearchBox } from "./search-box";

// The one search box of the סידור screen: the growers column's חיפוש מגדל…
// and the customers board's חיפוש לקוח… (James, 2026-12-06). Esc emptying it
// is checked in the real browser (the arrangement screen check), where keys
// can be pressed.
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
});
