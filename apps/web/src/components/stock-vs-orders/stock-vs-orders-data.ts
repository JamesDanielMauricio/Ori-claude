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

/** One family and its products, as the screen lists them under the family's band. */
export interface StockVsOrdersFamily {
  familyId: string;
  familyName: string;
  /** The family's picture (product_families.image_url), or null when it has none. */
  imageUrl: string | null;
  /** Its products with stock or orders, the most pallets not ordered yet first. */
  rows: StockVsOrdersRow[];
}

export interface StockVsOrders {
  /**
   * Every family with a product to list, in catalog (alphabetical) order.
   * The screen re-orders and searches them (arrangeStockVsOrders).
   */
  families: StockVsOrdersFamily[];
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

  // Grouped under their family, the way the catalog lists products. Keyed by
  // the family's id, not its name: two families could share a name.
  const byFamily = new Map<string, StockVsOrdersFamily>();
  let lackingProducts = 0;
  let lackingPallets = 0;
  for (const [varietyId, totals] of byVariety) {
    // Every grower starts the day with a blank line for each product in
    // season (initiate_business_day), so most products have a line with
    // nothing on it. Nothing in stock and nothing ordered: nothing to report
    // — and a family left with nothing to list gets no band either.
    if (!(totals.stock > 0 || totals.ordered > 0)) continue;

    const variety = totals.variety;
    const familyId = variety?.family_id ?? "";
    let family = byFamily.get(familyId);
    if (!family) {
      family = {
        familyId,
        familyName: variety?.product_families?.name ?? "",
        imageUrl: variety?.product_families?.image_url ?? null,
        rows: [],
      };
      byFamily.set(familyId, family);
    }

    const notOrdered = roundPallets(totals.stock - totals.ordered);
    family.rows.push({
      varietyId,
      varietyName: variety ? formatVarietyName(variety.name, variety.sizes) : "",
      stock: totals.stock,
      ordered: totals.ordered,
      notOrdered,
    });
    if (notOrdered > 0) {
      lackingProducts += 1;
      lackingPallets = roundPallets(lackingPallets + notOrdered);
    }
  }

  // Families alphabetically, as in the catalog and the products grid: a
  // family stays where the owner expects to find it however its orders move.
  // Inside a family the most pallets still to sell come first — that is the
  // question the screen answers — then by name, and by id last, so rows never
  // swap places when the screen re-reads the day after somebody saves.
  const families = [...byFamily.values()].sort(
    (a, b) =>
      a.familyName.localeCompare(b.familyName, "he") || a.familyId.localeCompare(b.familyId),
  );
  for (const family of families) {
    family.rows.sort(
      (a, b) =>
        b.notOrdered - a.notOrdered ||
        a.varietyName.localeCompare(b.varietyName, "he") ||
        a.varietyId.localeCompare(b.varietyId),
    );
  }

  return { families, lackingProducts, lackingPallets };
}

/**
 * The screen's two orders (owner's request, 2026-12-09):
 *   notOrdered — the most pallets nobody has ordered yet first: what still
 *                needs selling. The default.
 *   shortage   — the most ordered beyond stock (the most negative gap)
 *                first: what is missing.
 */
export type StockVsOrdersSort = "notOrdered" | "shortage";

/**
 * The families as the screen shows them: cut to a product search, then put
 * in the chosen order.
 *
 * The search matches a product's name or its family's name, as the products
 * grid's search does (filterMatrixRows): a family whose name matches keeps
 * all its products, any other keeps only the products whose name matches,
 * and a family left with none is dropped.
 *
 * Families stay whole under their band, because a product's name alone
 * ("אלוף", "סיטון") is shared across families. Inside a family its products
 * are in the chosen order; the families are ordered by the product that
 * leads each, so the first row on the screen is the day's biggest gap of
 * that kind. Ties go by name, then id, so rows never swap places when the
 * screen re-reads the day after somebody saves.
 */
export function arrangeStockVsOrders(
  families: readonly StockVsOrdersFamily[],
  sort: StockVsOrdersSort,
  query: string,
): StockVsOrdersFamily[] {
  const needle = query.trim().toLocaleLowerCase("he");
  const matches = (text: string) => text.toLocaleLowerCase("he").includes(needle);
  // notOrdered: biggest first; shortage: smallest (most negative) first.
  const direction = sort === "notOrdered" ? -1 : 1;
  const byGap = (a: StockVsOrdersRow, b: StockVsOrdersRow) =>
    direction * (a.notOrdered - b.notOrdered) ||
    a.varietyName.localeCompare(b.varietyName, "he") ||
    a.varietyId.localeCompare(b.varietyId);

  const shown: StockVsOrdersFamily[] = [];
  for (const family of families) {
    const rows =
      !needle || matches(family.familyName)
        ? [...family.rows]
        : family.rows.filter((row) => matches(row.varietyName));
    if (rows.length === 0) continue;
    rows.sort(byGap);
    shown.push({ ...family, rows });
  }
  return shown.sort(
    (a, b) =>
      direction * (a.rows[0]!.notOrdered - b.rows[0]!.notOrdered) ||
      a.familyName.localeCompare(b.familyName, "he") ||
      a.familyId.localeCompare(b.familyId),
  );
}
