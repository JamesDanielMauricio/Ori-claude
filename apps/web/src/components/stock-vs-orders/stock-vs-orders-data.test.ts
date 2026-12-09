import { describe, expect, it } from "vitest";

import type {
  BoardOrder,
  BoardPick,
  BoardSubmissionTime,
  BoardVarietyRow,
} from "@/components/arrangement/board-data";

import {
  arrangeStockVsOrders,
  buildStockVsOrders,
  type StockVsOrdersFamily,
} from "./stock-vs-orders-data";

// The day's data exactly as the products grid's query returns it (see
// arrangementQueries.matrix): picks with their lines, orders with theirs, a
// variety embedded on every line, its family embedded on the variety.

interface Family {
  id: string;
  name: string;
  image: string | null;
}

// Family ids deliberately run in the REVERSE of the families' alphabetical
// order, so sorting by id can never pass for sorting by name.
const avocadoFamily: Family = { id: "family-4", name: "אבוקדו", image: null };
const lemonFamily: Family = { id: "family-3", name: "לימון", image: "https://img.test/lemon.jpg" };
const mangoFamily: Family = { id: "family-2", name: "מנגו", image: "https://img.test/mango.jpg" };
const tomatoFamily: Family = { id: "family-1", name: "עגבניות", image: null };
const melonFamily: Family = { id: "family-0", name: "מלון", image: null };

function variety(id: string, name: string, family: Family, sizes: string | null = null) {
  return {
    id,
    name,
    sizes,
    family_id: family.id,
    product_families: { name: family.name, image_url: family.image },
  } satisfies BoardVarietyRow;
}

const mango = variety("v-mango", "קיט", mangoFamily, "10-12");
const cherry = variety("v-cherry", "שרי", tomatoFamily);
const lemon = variety("v-lemon", "לימון 100", lemonFamily);
const galia = variety("v-galia", "גליה", melonFamily);
const avocado = variety("v-avocado", "האס", avocadoFamily, "18");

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

    expect(result.families).toEqual([
      {
        familyId: "family-2",
        familyName: "מנגו",
        imageUrl: "https://img.test/mango.jpg",
        rows: [
          {
            varietyId: "v-mango",
            varietyName: "קיט 10-12",
            stock: 7,
            ordered: 3.5,
            notOrdered: 3.5,
          },
        ],
      },
    ]);
  });

  it("leaves out a product with no stock and no orders — the blank line every in-season product starts the day with — and a family left with nothing", () => {
    const result = buildStockVsOrders({
      picks: [
        pick("a", [
          [mango, 4],
          [cherry, 0, 0],
        ]),
      ],
      orders: [order("1", [[mango, 1]])],
    });

    expect(
      result.families.map((family) => [family.familyName, family.rows.map((row) => row.varietyId)]),
    ).toEqual([["מנגו", ["v-mango"]]]);
  });

  it("lists a product ordered beyond its stock with a negative gap, whether its pick line is blank or it has none at all", () => {
    const result = buildStockVsOrders({
      // The lemon's line is blank (0 picked, 0 leftover); nobody has a line
      // for the galia melon.
      picks: [pick("a", [[lemon, 0, 0]])],
      orders: [order("1", [[lemon, 2]]), order("2", [[galia, 3]])],
    });

    expect(result.families).toEqual([
      {
        familyId: "family-3",
        familyName: "לימון",
        imageUrl: "https://img.test/lemon.jpg",
        rows: [
          { varietyId: "v-lemon", varietyName: "לימון 100", stock: 0, ordered: 2, notOrdered: -2 },
        ],
      },
      {
        familyId: "family-0",
        familyName: "מלון",
        imageUrl: null,
        rows: [{ varietyId: "v-galia", varietyName: "גליה", stock: 0, ordered: 3, notOrdered: -3 }],
      },
    ]);
  });

  it("lists the families in catalog (alphabetical) order, and inside each the most pallets still not ordered first, equal ones by name", () => {
    const austin = variety("v-mango-austin", "אוסטין", mangoFamily);
    const shelly = variety("v-mango-shelly", "שלי", mangoFamily);
    const result = buildStockVsOrders({
      // Arrival order (tomato, mango, lemon, avocado) and family ids (see
      // above) both disagree with alphabetical order; inside מנגו, "v-mango"
      // sorts before "v-mango-austin" although "אוסטין" comes before "קיט".
      picks: [
        pick("a", [
          [cherry, 4],
          [mango, 4],
          [austin, 3],
          [shelly, 6],
          [lemon, 7],
          [avocado, 3],
        ]),
      ],
      orders: [
        order("1", [
          [cherry, 3],
          [mango, 2],
          [austin, 1],
          [shelly, 1],
          [lemon, 3],
          [avocado, 3],
        ]),
      ],
    });

    // Gaps: cherry 1; mango 2, austin 2, shelly 5; lemon 4; avocado 0.
    expect(
      result.families.map((family) => [
        family.familyName,
        family.rows.map((row) => [row.varietyId, row.notOrdered]),
      ]),
    ).toEqual([
      ["אבוקדו", [["v-avocado", 0]]],
      ["לימון", [["v-lemon", 4]]],
      [
        "מנגו",
        [
          ["v-mango-shelly", 5],
          ["v-mango-austin", 2],
          ["v-mango", 2],
        ],
      ],
      ["עגבניות", [["v-cherry", 1]]],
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

    expect(
      result.families.flatMap((family) => family.rows.map((row) => [row.ordered, row.notOrdered])),
    ).toEqual([[3, 0]]);
    expect(result.lackingProducts).toBe(0);
    expect(result.lackingPallets).toBe(0);
  });
});

describe("arrangeStockVsOrders", () => {
  const row = (varietyId: string, varietyName: string, notOrdered: number) => ({
    varietyId,
    varietyName,
    stock: Math.max(notOrdered, 0),
    ordered: Math.max(-notOrdered, 0),
    notOrdered,
  });
  // Alphabetical, as buildStockVsOrders hands them over.
  const families: StockVsOrdersFamily[] = [
    {
      familyId: "f-onion",
      familyName: "בצל",
      imageUrl: null,
      rows: [row("v-onion", "מובחר", -1)],
    },
    {
      familyId: "f-cabbage",
      familyName: "כרוב אדום",
      imageUrl: null,
      rows: [row("v-alouf", "אלוף", 2), row("v-lazari", "ללזרי", 5)],
    },
    {
      familyId: "f-white",
      familyName: "כרוב לבן",
      imageUrl: null,
      rows: [row("v-white-alouf", "אלוף", 3), row("v-tray", "מגש", -4)],
    },
  ];
  const shape = (shown: StockVsOrdersFamily[]) =>
    shown.map((family) => [family.familyName, family.rows.map((r) => r.notOrdered)]);

  it("by default puts the most pallets not ordered yet first: inside each family, and the families by the product that leads each", () => {
    expect(shape(arrangeStockVsOrders(families, "notOrdered", ""))).toEqual([
      ["כרוב אדום", [5, 2]],
      ["כרוב לבן", [3, -4]],
      ["בצל", [-1]],
    ]);
  });

  it("by shortage puts the most ordered beyond stock first, the same way", () => {
    expect(shape(arrangeStockVsOrders(families, "shortage", ""))).toEqual([
      ["כרוב לבן", [-4, 3]],
      ["בצל", [-1]],
      ["כרוב אדום", [2, 5]],
    ]);
  });

  it("orders families with the same leading gap by name, and leaves what it was given as it was", () => {
    const tied = families.map((family) => ({ ...family, rows: [row(family.familyId, "x", 1)] }));
    expect(arrangeStockVsOrders(tied, "notOrdered", "").map((f) => f.familyName)).toEqual([
      "בצל",
      "כרוב אדום",
      "כרוב לבן",
    ]);
    expect(families[1]!.rows.map((r) => r.notOrdered)).toEqual([2, 5]);
  });

  it("searches products by their own name or their family's: a matching family keeps all its products, others keep the matching ones, and the rest go", () => {
    expect(shape(arrangeStockVsOrders(families, "notOrdered", " כרוב "))).toEqual([
      ["כרוב אדום", [5, 2]],
      ["כרוב לבן", [3, -4]],
    ]);
    expect(shape(arrangeStockVsOrders(families, "notOrdered", "אלוף"))).toEqual([
      ["כרוב לבן", [3]],
      ["כרוב אדום", [2]],
    ]);
    expect(arrangeStockVsOrders(families, "notOrdered", "אבטיח")).toEqual([]);
  });
});
