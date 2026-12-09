import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { StockVsOrders } from "./stock-vs-orders-data";
import { lackingSummary, StockVsOrdersList } from "./stock-vs-orders-list";

// The class list of the <span> whose whole text is `text`.
function classOf(html: string, text: string): string[] {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const span = html.match(new RegExp(`<span[^>]*>${escaped}</span>`))?.[0] ?? "";
  return (span.match(/class="([^"]*)"/)?.[1] ?? "").split(" ");
}

// Not in alphabetical order on purpose: the list shows what it is given.
const data: StockVsOrders = {
  families: [
    {
      familyId: "family-mango",
      familyName: "מנגו",
      imageUrl: "https://img.test/mango.jpg",
      rows: [
        { varietyId: "v-mango", varietyName: "קיט 10-12", stock: 8, ordered: 2, notOrdered: 6 },
      ],
    },
    {
      familyId: "family-lemon",
      familyName: "לימון",
      imageUrl: null,
      rows: [
        { varietyId: "v-lemon", varietyName: "לימון 100", stock: 4, ordered: 4, notOrdered: 0 },
      ],
    },
    {
      familyId: "family-melon",
      familyName: "מלון",
      imageUrl: null,
      rows: [{ varietyId: "v-galia", varietyName: "גליה", stock: 3, ordered: 5, notOrdered: -2 }],
    },
  ],
  lackingProducts: 1,
  lackingPallets: 6,
};

describe("StockVsOrdersList", () => {
  it("marks pallets not ordered yet in bold, a fully ordered product in grey, and one ordered beyond its stock in red", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    expect(classOf(html, "6")).toEqual(expect.arrayContaining(["font-bold", "text-ink"]));
    expect(classOf(html, "0")).toContain("text-ink-subtle");
    // formatPallets writes a negative number with a left-to-right mark first.
    expect(classOf(html, "‎-2")).toEqual(expect.arrayContaining(["font-bold", "text-danger"]));
  });

  it("puts the summary alone in its own element, so a page run through Chrome's translator still updates it", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    expect(html).toContain("<span>מוצר אחד עם מלאי שטרם הוזמן · 6 משטחים</span>");
  });

  it("shows each family's band followed by its products, the most pallets not ordered yet first", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    const positions = ["מנגו", "קיט 10-12", "לימון", "לימון 100", "מלון", "גליה"].map((text) =>
      html.indexOf(`>${text}<`),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("offers a product search and the two orders, the default one pressed", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    expect(html).toContain('placeholder="חיפוש מוצר…"');
    expect(html).toMatch(/aria-pressed="true"[^>]*><span>מלאי שטרם הוזמן<\/span>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*><span>חוסר במלאי<\/span>/);
  });

  it("leads each family's band with the family's picture", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    const picture = html.indexOf('src="https://img.test/mango.jpg"');
    expect(picture).toBeGreaterThanOrEqual(0);
    // In the מנגו band, before the family's name.
    expect(picture).toBeLessThan(html.indexOf(">מנגו<"));
    expect(picture).toBeGreaterThan(html.indexOf("</thead>"));
  });
});

describe("lackingSummary", () => {
  it("names how many products still have stock nobody ordered, and how many pallets", () => {
    expect(lackingSummary(12, 37.5)).toBe("12 מוצרים עם מלאי שטרם הוזמן · 37.5 משטחים");
  });

  it("uses the singular for one product and one pallet", () => {
    expect(lackingSummary(1, 1)).toBe("מוצר אחד עם מלאי שטרם הוזמן · משטח אחד");
    expect(lackingSummary(1, 2)).toBe("מוצר אחד עם מלאי שטרם הוזמן · 2 משטחים");
  });

  it("says everything was ordered when no product is waiting", () => {
    expect(lackingSummary(0, 0)).toBe("כל המלאי הוזמן");
  });
});
