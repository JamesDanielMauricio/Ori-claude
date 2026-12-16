import { describe, expect, it } from "vitest";

import type { ArrangedRecordRow } from "@/lib/queries/order-history";

import { arrangedProductLabel, groupArrangedByCustomer } from "./arranged-by-customer-data";

function record(overrides: Partial<ArrangedRecordRow> & { id: string }): ArrangedRecordRow {
  return {
    customer_company_id: "c1",
    quantity_pallets: 1,
    checked: false,
    companies: { name: "שוק תל אביב" },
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

describe("groupArrangedByCustomer", () => {
  const records = [
    record({
      id: "r1",
      customer_company_id: "c2",
      companies: { name: "שוק תל אביב" },
    }),
    record({
      id: "r2",
      customer_company_id: "c1",
      companies: { name: "סופר השכונה" },
      quantity_pallets: 2.5,
      checked: true,
    }),
    record({
      id: "r3",
      customer_company_id: "c1",
      companies: { name: "סופר השכונה" },
      daily_pick_products: {
        product_varieties: { name: "אבוקדו", sizes: null, product_families: { name: "אבוקדו" } },
        daily_picks: { companies: { name: "אברהמי" } },
      },
    }),
    record({
      id: "r4",
      customer_company_id: "c3",
      companies: { name: "ירקות הצפון" },
      quantity_pallets: 0,
    }),
  ];

  it("lists customers by name, each with its lines by product, and leaves out records with no pallets", () => {
    const customers = groupArrangedByCustomer(records, "");
    expect(customers.map((c) => c.customerName)).toEqual(["סופר השכונה", "שוק תל אביב"]);
    expect(customers[0]!.lines.map((l) => l.id)).toEqual(["r3", "r2"]);
    expect(customers[0]!.lines[1]).toEqual({
      id: "r2",
      productLabel: "עגבניה שרי 5",
      growerName: "גולדי",
      pallets: 2.5,
      checked: true,
    });
    // The office's check (migration 0120) follows each record.
    expect(customers[0]!.lines.map((l) => l.checked)).toEqual([false, true]);
  });

  it("narrows to customers whose name contains the search", () => {
    expect(groupArrangedByCustomer(records, " סופר ").map((c) => c.customerId)).toEqual(["c1"]);
    expect(groupArrangedByCustomer(records, "אין כזה")).toEqual([]);
  });
});
