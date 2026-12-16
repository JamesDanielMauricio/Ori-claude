import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TableHead } from "./table";

// A header has to line up with the figures under it. With the default
// `text-start` added beside a column's own `text-end`, the stylesheet's order
// picked `text-start`, and order history's הוזמן / סודר headers sat away from
// their numbers (James, 2026-12-16).
function headClass(className = ""): string {
  const html = renderToStaticMarkup(
    <table>
      <thead>
        <tr>
          <TableHead className={className}>הוזמן</TableHead>
        </tr>
      </thead>
    </table>,
  );
  return html.match(/<th[^>]*class="([^"]*)"/)?.[1] ?? "";
}

describe("TableHead", () => {
  it("aligns to the start when the column asks for nothing else", () => {
    expect(headClass().split(" ")).toContain("text-start");
  });

  it("carries only the column's own alignment when it sets one", () => {
    for (const align of ["text-end", "text-center"]) {
      const classes = headClass(`${align} w-24`).split(" ");
      expect(classes).toContain(align);
      expect(classes).not.toContain("text-start");
    }
  });

  it("is not fooled by a colour class that starts with text-", () => {
    expect(headClass("text-ink").split(" ")).toContain("text-start");
  });
});
