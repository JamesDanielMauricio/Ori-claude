import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PickVarietyRow } from "./pick-lines-editor";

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
