import { describe, expect, it } from "vitest";

import type { ArrangedRecordRow } from "@/lib/queries/order-history";

import {
  arrangedProductLabel,
  groupArrangedByCustomer,
  showsPrice,
} from "./arranged-by-customer-data";

function record(overrides: Partial<ArrangedRecordRow> & { id: string }): ArrangedRecordRow {
  return {
    customer_company_id: "c1",
    quantity_pallets: 1,
    price: null,
    price_range_from: null,
    price_range_to: null,
    price_type: null,
    checked: false,
    companies: { name: "שוק תל אביב", can_see_product_prices: true },
    daily_pick_products: {
      product_varieties: { name: "שרי", sizes: "5", product_families: { name: "עגבניה" } },
      daily_picks: { companies: { name: "גולדי" } },
    },
    ...overrides,
  };
}

describe("arrangedProductLabel", () => {
  it("puts the family's name before the variety and its size", () => {
    expect(
      arrangedProductLabel({ name: "שרי", sizes: "5", product_families: { name: "עגבניה" } }),
    ).toBe("עגבניה שרי 5");
  });

  it("leaves the family out when the variety already carries its name, as the source app does", () => {
    expect(
      arrangedProductLabel({ name: "בננה", sizes: "7", product_families: { name: "בננה" } }),
    ).toBe("בננה 7");
  });

  it("shows only the variety when it has no family or size", () => {
    expect(arrangedProductLabel({ name: "שרי", sizes: null, product_families: null })).toBe("שרי");
    expect(arrangedProductLabel(null)).toBe("");
  });
});

describe("showsPrice", () => {
  const priced = record({ id: "1", price: 12, price_type: "fixed" });

  it("shows the price when the shop shows prices, the customer may see them and the record has a type", () => {
    expect(showsPrice(priced, true)).toBe(true);
  });

  it("hides it when the day's shop does not show prices", () => {
    expect(showsPrice(priced, false)).toBe(false);
  });

  it("hides it from a customer who may not see prices, or whose setting is unset", () => {
    expect(
      showsPrice({ ...priced, companies: { name: "x", can_see_product_prices: false } }, true),
    ).toBe(false);
    expect(
      showsPrice({ ...priced, companies: { name: "x", can_see_product_prices: null } }, true),
    ).toBe(false);
  });

  it("hides it when the record has no price type", () => {
    expect(showsPrice({ ...priced, price_type: null }, true)).toBe(false);
  });
});

describe("groupArrangedByCustomer", () => {
  const records = [
    record({
      id: "r1",
      customer_company_id: "c2",
      companies: { name: "שוק תל אביב", can_see_product_prices: true },
    }),
    record({
      id: "r2",
      customer_company_id: "c1",
      companies: { name: "סופר השכונה", can_see_product_prices: true },
      quantity_pallets: 2.5,
      price: 12,
      price_type: "fixed",
      checked: true,
    }),
    record({
      id: "r3",
      customer_company_id: "c1",
      companies: { name: "סופר השכונה", can_see_product_prices: true },
      daily_pick_products: {
        product_varieties: { name: "אבוקדו", sizes: null, product_families: { name: "אבוקדו" } },
        daily_picks: { companies: { name: "אברהמי" } },
      },
    }),
    record({
      id: "r4",
      customer_company_id: "c3",
      companies: { name: "ירקות הצפון", can_see_product_prices: true },
      quantity_pallets: 0,
    }),
  ];

  it("lists customers by name, each with its lines by product, and leaves out records with no pallets", () => {
    const customers = groupArrangedByCustomer(records, true, "");
    expect(customers.map((c) => c.customerName)).toEqual(["סופר השכונה", "שוק תל אביב"]);
    expect(customers[0]!.lines.map((l) => l.id)).toEqual(["r3", "r2"]);
    expect(customers[0]!.lines[1]).toEqual({
      id: "r2",
      productLabel: "עגבניה שרי 5",
      growerName: "גולדי",
      pallets: 2.5,
      price: "₪12",
      checked: true,
    });
    // The office's check (migration 0120) follows each record.
    expect(customers[0]!.lines.map((l) => l.checked)).toEqual([false, true]);
  });

  it("shows no price when the day's shop does not show prices", () => {
    const customers = groupArrangedByCustomer(records, false, "");
    expect(customers.flatMap((c) => c.lines).every((l) => l.price === null)).toBe(true);
  });

  it("narrows to customers whose name contains the search", () => {
    expect(groupArrangedByCustomer(records, true, " סופר ").map((c) => c.customerId)).toEqual([
      "c1",
    ]);
    expect(groupArrangedByCustomer(records, true, "אין כזה")).toEqual([]);
  });
});
