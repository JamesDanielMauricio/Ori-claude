import { describe, expect, it } from "vitest";

import type {
  BoardOrder,
  BoardPick,
  BoardSubmissionTime,
  BoardVarietyRow,
} from "@/components/arrangement/board-data";

import { buildStockVsOrders } from "./stock-vs-orders-data";

// The day's data exactly as the products grid's query returns it (see
// arrangementQueries.matrix): picks with their lines, orders with theirs, a
// variety embedded on every line.

function variety(id: string, name: string, familyName: string, sizes: string | null = null) {
  return {
    id,
    name,
    sizes,
    family_id: `family-${familyName}`,
    product_families: { name: familyName, image_url: null },
  } satisfies BoardVarietyRow;
}

const mango = variety("v-mango", "קיט", "מנגו", "10-12");
const cherry = variety("v-cherry", "שרי", "עגבניות");
const lemon = variety("v-lemon", "לימון 100", "לימון");
const galia = variety("v-galia", "גליה", "מלון");
const avocado = variety("v-avocado", "האס", "אבוקדו", "18");

// One grower's pick: [variety, pallets picked, leftover carried in]. `status`
// is the pick's own: "draft" until the grower sends it, then "submitted", or
// "closed" once the truck icon closes it.
function pick(
  id: string,
  lines: Array<[BoardVarietyRow, number, number?]>,
  status = "submitted",
): BoardPick {
  return {
    id,
    grower_company_id: `grower-${id}`,
    status,
    pickup_time: null,
    daily_pick_products: lines.map(([v, picked, leftover = 0], index) => ({
      id: `${id}-line-${index}`,
      daily_pick_id: id,
      product_variety_id: v.id,
      pallets_picked: picked,
      leftover_pallets: leftover,
      comment: null,
      product_varieties: v,
    })),
  };
}

// One customer's order: [variety, pallets ordered].
function order(
  id: string,
  lines: Array<[BoardVarietyRow, number]>,
): BoardOrder<BoardSubmissionTime> {
  return {
    id,
    customer_company_id: `customer-${id}`,
    status: "submitted",
    submitted_at: "2026-12-02T06:00:00Z",
    order_submission_logs: [],
    daily_order_products: lines.map(([v, ordered], index) => ({
      id: `${id}-line-${index}`,
      daily_order_id: id,
      product_variety_id: v.id,
      pallets_ordered: ordered,
      comment: null,
      created_at: "2026-12-02T06:00:00Z",
      product_varieties: v,
    })),
  };
}

describe("buildStockVsOrders", () => {
  it("stock is picked + leftover over every grower's line whatever the pick's status, ordered is every customer's lines, and the gap is what is still not ordered", () => {
    const result = buildStockVsOrders({
      // A pick not sent yet, a sent one and a closed one: all of it is stock,
      // as it is for the shop (shop_variety_orderability, migration 0018).
      picks: [
        pick("a", [[mango, 3, 1]], "draft"),
        pick("b", [[mango, 2]], "submitted"),
        pick("c", [[mango, 1]], "closed"),
      ],
      orders: [order("1", [[mango, 2]]), order("2", [[mango, 1.5]])],
    });

    expect(result.rows).toEqual([
      {
        varietyId: "v-mango",
        varietyName: "קיט 10-12",
        familyName: "מנגו",
        stock: 7,
        ordered: 3.5,
        notOrdered: 3.5,
      },
    ]);
  });

  it("leaves out a product with no stock and no orders — the blank line every in-season product starts the day with", () => {
    const result = buildStockVsOrders({
      picks: [
        pick("a", [
          [mango, 4],
          [cherry, 0, 0],
        ]),
      ],
      orders: [order("1", [[mango, 1]])],
    });

    expect(result.rows.map((row) => row.varietyId)).toEqual(["v-mango"]);
  });

  it("lists a product ordered beyond its stock with a negative gap, whether its pick line is blank or it has none at all", () => {
    const result = buildStockVsOrders({
      // The lemon's line is blank (0 picked, 0 leftover); nobody has a line
      // for the galia melon.
      picks: [pick("a", [[lemon, 0, 0]])],
      orders: [order("1", [[lemon, 2]]), order("2", [[galia, 3]])],
    });

    expect(result.rows).toEqual([
      {
        varietyId: "v-lemon",
        varietyName: "לימון 100",
        familyName: "לימון",
        stock: 0,
        ordered: 2,
        notOrdered: -2,
      },
      {
        varietyId: "v-galia",
        varietyName: "גליה",
        familyName: "מלון",
        stock: 0,
        ordered: 3,
        notOrdered: -3,
      },
    ]);
  });

  it("puts the most pallets still not ordered first, and products with an equal gap in catalog order (family, then variety)", () => {
    const austin = variety("v-mango-austin", "אוסטין", "מנגו");
    const result = buildStockVsOrders({
      // Listed so that neither the order the lines arrive in nor the ids
      // happen to match catalog order: cherry comes first and "v-cherry"
      // sorts before "v-mango", and "v-mango" before "v-mango-austin".
      picks: [
        pick("a", [
          [cherry, 4],
          [mango, 4],
          [austin, 3],
          [lemon, 7],
          [galia, 1],
          [avocado, 3],
        ]),
      ],
      orders: [
        order("1", [
          [cherry, 2],
          [mango, 2],
          [austin, 1],
          [lemon, 2],
          [galia, 2],
          [avocado, 3],
        ]),
      ],
    });

    // Gaps: lemon 5; austin, mango and cherry 2; avocado 0; galia -1. Of the
    // three at 2, the family מנגו sorts before עגבניות, and inside מנגו
    // "אוסטין" before "קיט 10-12".
    expect(result.rows.map((row) => [row.varietyId, row.notOrdered])).toEqual([
      ["v-lemon", 5],
      ["v-mango-austin", 2],
      ["v-mango", 2],
      ["v-cherry", 2],
      ["v-avocado", 0],
      ["v-galia", -1],
    ]);
  });

  it("counts only the products still waiting for orders, and adds up only their pallets", () => {
    const result = buildStockVsOrders({
      picks: [
        pick("a", [
          [cherry, 5],
          [mango, 3],
          [lemon, 2],
          [galia, 1],
        ]),
      ],
      // Gaps: cherry 5, mango 2.5, lemon 0 (fully ordered), galia -2 (ordered
      // beyond stock — it must not cancel out the others' pallets).
      orders: [
        order("1", [
          [mango, 0.5],
          [lemon, 2],
          [galia, 3],
        ]),
      ],
    });

    expect(result.lackingProducts).toBe(2);
    expect(result.lackingPallets).toBe(7.5);
  });

  it("takes JavaScript's rounding noise out of the sums, so a product ordered exactly to its stock reads as fully ordered", () => {
    // 2.3 + 0.4 + 0.3 is 2.9999999999999996 in JavaScript, which would leave a
    // sliver of 3 pallets "not ordered yet".
    const result = buildStockVsOrders({
      picks: [pick("a", [[mango, 3]])],
      orders: [order("1", [[mango, 2.3]]), order("2", [[mango, 0.4]]), order("3", [[mango, 0.3]])],
    });

    expect(result.rows.map((row) => [row.ordered, row.notOrdered])).toEqual([[3, 0]]);
    expect(result.lackingProducts).toBe(0);
    expect(result.lackingPallets).toBe(0);
  });
});
