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

const data: StockVsOrders = {
  rows: [
    {
      varietyId: "v-mango",
      varietyName: "קיט 10-12",
      familyName: "מנגו",
      stock: 8,
      ordered: 2,
      notOrdered: 6,
    },
    {
      varietyId: "v-lemon",
      varietyName: "לימון 100",
      familyName: "לימון",
      stock: 4,
      ordered: 4,
      notOrdered: 0,
    },
    {
      varietyId: "v-galia",
      varietyName: "גליה",
      familyName: "מלון",
      stock: 3,
      ordered: 5,
      notOrdered: -2,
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

  it("shows the rows in the order it is given — the most pallets still to sell first is decided upstream", () => {
    const html = renderToStaticMarkup(<StockVsOrdersList data={data} />);

    const positions = ["קיט 10-12", "לימון 100", "גליה"].map((name) => html.indexOf(`>${name}<`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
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
