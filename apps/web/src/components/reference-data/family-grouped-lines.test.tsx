import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FamilyGroupedLines, type FamilyGroupedRow } from "./family-grouped-lines";

const families: FamilyGroupedRow[] = [
  {
    familyId: "f1",
    familyName: "שרי וויטני",
    imageUrl: null,
    lines: [
      { id: "l1", varietyName: "עשור", quantityLabel: "2", hasQuantity: true },
      { id: "l2", varietyName: "נספק עשור", quantityLabel: "0", hasQuantity: false },
    ],
  },
];

// The classes of the quantity whose text is `text` (quantities are the only
// spans written left-to-right).
const cls = (html: string, text: string) =>
  html.match(new RegExp(`class="([^"]*)" dir="ltr">${text}<`))?.[1] ?? "";

describe("FamilyGroupedLines", () => {
  it("large quantities: 16px bold in the quantity color; a zero stays grey at the same size", () => {
    const html = renderToStaticMarkup(
      <FamilyGroupedLines families={families} emptyLabel="-" largeQuantities />,
    );
    expect(cls(html, "2").split(" ")).toEqual(
      expect.arrayContaining(["text-base", "font-bold", "text-quantity"]),
    );
    expect(cls(html, "0").split(" ")).toEqual(
      expect.arrayContaining(["text-base", "font-bold", "text-ink-subtle"]),
    );
  });

  it("without it, quantities look as before", () => {
    const html = renderToStaticMarkup(<FamilyGroupedLines families={families} emptyLabel="-" />);
    expect(cls(html, "2").split(" ")).toEqual(
      expect.arrayContaining(["text-xs", "font-semibold", "text-accent"]),
    );
    expect(cls(html, "0").split(" ")).toEqual(
      expect.arrayContaining(["text-xs", "font-semibold", "text-ink-subtle"]),
    );
  });
});
