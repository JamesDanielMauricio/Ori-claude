// Pure derivation for "מלאי מול הזמנות" (stock vs orders) — no React, no
// Supabase.
//
// For every product on a trading day: its STOCK, how much of it customers
// have ORDERED, and the gap between the two — the pallets still waiting for
// an order. That gap is the screen's whole point: the owner checks it during
// the morning to see which products still need selling, at any moment,
// instead of waiting to be told.
//
// The words are the business's own:
//   stock       = pallets picked + leftover carried in, over every grower's
//                 line for the product (any pick status — the same supply
//                 the shop lets customers order against);
//   overbooking = ordering beyond stock, up to the product's allowance. It is
//                 never stock, so a product ordered beyond its stock shows a
//                 NEGATIVE gap rather than zero.
//
// It reads the same day the products grid (סידור לפי מוצרים) reads — one
// request, arrangementQueries.matrix — so the two screens can never disagree
// on what was ordered. Kept free of React and of the network so the
// arithmetic can be read and tested on its own, like board-data.ts.
import { roundPallets } from "@ori/shared/pallets";

import {
  parsePallets,
  type BoardOrder,
  type BoardPick,
  type BoardSubmissionTime,
  type BoardVarietyRow,
} from "@/components/arrangement/board-data";
import { formatVarietyName } from "@/lib/variety-label";

export interface StockVsOrdersRow {
  varietyId: string;
  /** The variety's name with its size (formatVarietyName). */
  varietyName: string;
  familyName: string;
  /** במלאי — pallets picked + leftover, over every grower's line for the product. */
  stock: number;
  /** הוזמן — pallets ordered, over every customer's line for the product. */
  ordered: number;
  /**
   * טרם הוזמן — stock minus ordered: pallets nobody has ordered yet.
   * Negative when more was ordered than there is stock (overbooking).
   */
  notOrdered: number;
}

export interface StockVsOrders {
  /** Every product with stock or orders, the most pallets not ordered yet first. */
  rows: StockVsOrdersRow[];
  /** How many products still have stock nobody has ordered (a gap above 0). */
  lackingProducts: number;
  /**
   * Those products' gaps added up. A product ordered beyond its stock does
   * not subtract from it: its extra orders cannot be filled from another
   * product's unsold pallets.
   */
  lackingPallets: number;
}

export function buildStockVsOrders({
  picks,
  orders,
}: {
  picks: ReadonlyArray<Pick<BoardPick, "daily_pick_products">>;
  orders: ReadonlyArray<Pick<BoardOrder<BoardSubmissionTime>, "daily_order_products">>;
}): StockVsOrders {
  // Running totals per product. Keyed by the line's own variety id, which
  // every line carries, so an ordered product no grower has a line for still
  // gets a row. The embedded variety is only its label.
  interface Totals {
    variety: BoardVarietyRow | null;
    stock: number;
    ordered: number;
  }
  const byVariety = new Map<string, Totals>();
  const totalsFor = (varietyId: string, variety: BoardVarietyRow | null): Totals => {
    let totals = byVariety.get(varietyId);
    if (!totals) {
      totals = { variety, stock: 0, ordered: 0 };
      byVariety.set(varietyId, totals);
    }
    totals.variety ??= variety;
    return totals;
  };

  // Every sum is rounded as it goes (roundPallets: two decimals, what the
  // database keeps): in JavaScript 2.3 + 0.4 + 0.3 is 2.9999999999999996,
  // and a fully ordered product would read as having a sliver left to sell.
  for (const pick of picks) {
    for (const line of pick.daily_pick_products) {
      const totals = totalsFor(line.product_variety_id, line.product_varieties);
      totals.stock = roundPallets(
        totals.stock + parsePallets(line.pallets_picked) + parsePallets(line.leftover_pallets),
      );
    }
  }
  for (const order of orders) {
    for (const line of order.daily_order_products) {
      const totals = totalsFor(line.product_variety_id, line.product_varieties);
      totals.ordered = roundPallets(totals.ordered + parsePallets(line.pallets_ordered));
    }
  }

  const rows = [...byVariety.entries()]
    // Every grower starts the day with a blank line for each product in
    // season (initiate_business_day), so most products have a line with
    // nothing on it. Nothing in stock and nothing ordered: nothing to report.
    .filter(([, totals]) => totals.stock > 0 || totals.ordered > 0)
    .map(([varietyId, totals]) => ({
      varietyId,
      varietyName: totals.variety
        ? formatVarietyName(totals.variety.name, totals.variety.sizes)
        : "",
      familyName: totals.variety?.product_families?.name ?? "",
      stock: totals.stock,
      ordered: totals.ordered,
      notOrdered: roundPallets(totals.stock - totals.ordered),
    }))
    // The most pallets still to sell on top: that is the question the screen
    // answers first. Equal gaps in catalog order (family, then variety, the
    // grid's order), and the id last, so rows never swap places when the
    // screen re-reads the day after somebody saves.
    .sort(
      (a, b) =>
        b.notOrdered - a.notOrdered ||
        a.familyName.localeCompare(b.familyName, "he") ||
        a.varietyName.localeCompare(b.varietyName, "he") ||
        a.varietyId.localeCompare(b.varietyId),
    );

  const lacking = rows.filter((row) => row.notOrdered > 0);
  return {
    rows,
    lackingProducts: lacking.length,
    lackingPallets: roundPallets(lacking.reduce((sum, row) => sum + row.notOrdered, 0)),
  };
}
