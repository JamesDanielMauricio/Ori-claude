// Pure derivation for the arrangement MATRIX — no React, no Supabase.
//
// The matrix is the source app's "סידור לפי מוצרים" screen: one row per
// product, one column per customer, and a cell wherever the two meet. It is
// the same day's data as the arrangement board next door (board-data.ts) —
// the same picks, orders and arrangement records, out of the same single
// query — projected a different way. The board asks "who gets this grower's
// pallets?"; the matrix asks "where did every product go?", and lets the
// distributor answer that for the whole day without selecting anything
// first.
//
// Two row shapes, and the distinction is the screen's central idea:
//
//   PRODUCT row — one variety. Its cells are read-only sums, because a
//                 pallet has to come off a NAMED grower's lot: an
//                 arrangement record points at a daily_pick_products row, so
//                 "3 pallets of lemons to Gabbai" is not by itself a
//                 writable fact once two growers have picked lemons.
//   GROWER row  — one pick line under that product, revealed by expanding.
//                 These carry the editable cells.
//
// When only ONE grower has the variety — stock picked or carried in, or
// pallets arranged off it (hasSupply); other growers' blank lines at zero do
// not count — there is no ambiguity to resolve, so the product row carries
// that grower's editable cells directly and does not expand at all. That is
// why `expandable` is a property of the data rather than a UI preference — it
// follows from how many lots have supply.
//
// Kept free of React and of the network so the arithmetic — which is what a
// distributor is trusting when they decide a customer is covered — can be
// read and tested on its own, exactly as board-data.ts is.
import { isPalletQuantity, roundPallets } from "@ori/shared/pallets";
import { parsePriceType } from "@ori/shared/price-type";

import { formatVarietyName } from "@/lib/variety-label";

import {
  canArrangeFrom,
  hasSupply,
  parsePallets,
  type BoardCompany,
  type BoardOrder,
  type BoardPick,
  type BoardRecord,
  type BoardSubmissionTime,
} from "./board-data";

/** One customer column. */
export interface MatrixColumn {
  customerId: string;
  customerName: string;
}

/** One row's figures for one customer. */
export interface MatrixCell {
  /**
   * Pallets this customer ordered of the row's VARIETY — the number printed
   * above the box, and the thing that makes a cell worth looking at.
   *
   * Carried on grower rows too, even though they never print it: the "this
   * customer wants this product" highlight has to run down the expanded
   * grower rows as well, and re-deriving it there from the parent row would
   * be a second chance for the highlight and the number to disagree.
   */
  ordered: number;
  /**
   * The note this customer left on their order line for the row's VARIETY
   * ("רק יפה", "2 משטחים"), or null when they left none. Free text the
   * distributor has to read for themselves — nothing here interprets it.
   *
   * Like `ordered`, a fact about the request rather than about any one lot,
   * so it is carried on grower rows too.
   */
  comment: string | null;
  /**
   * Pallets arranged to this customer out of this row's supply — as saved,
   * or as an unsaved change sets the cell (see `unsaved`).
   */
  allocated: number;
  /**
   * The number shown is not what is saved: typed, cleared or suggested, and
   * not saved yet. On a multi-grower product row's sum: true when any grower
   * cell under it is. False everywhere unless buildMatrix was given a
   * `proposal`.
   */
  unsaved: boolean;
  /**
   * The arrangement record behind `allocated`, when this row addresses
   * exactly one pick line. Null on a multi-grower product row (whose sum
   * spans several records) and on any cell with nothing arranged yet.
   */
  recordId: string | null;
  /**
   * The price saved on the record behind `allocated`, and its type. Carried
   * into the cell's write (CellTarget, MatrixWrite), but the grid's save
   * sends no price: save_arrangement_changes (0103) leaves
   * arrange_to_customer's price arguments out, so it COALESCEs onto the
   * existing row (migration 0040) and a changed quantity keeps the record's
   * own price.
   */
  price: number | null;
  priceType: string | null;
}

export interface MatrixGrowerRow {
  kind: "grower";
  /** Stable identity for React keys and for the focused-cell address. */
  key: string;
  /** The variety this row sits under — its parent product row's id. */
  varietyId: string;
  pickLineId: string;
  growerId: string;
  growerName: string;
  /** סה"כ במלאי — pallets_picked on this one line. */
  inStock: number;
  /** Leftover carried into today on this line — see BoardPickLine.leftover_pallets. */
  leftover: number;
  /** סה"כ חולק — arranged off this line, to anyone. */
  allocated: number;
  /** זמין — (inStock + leftover) minus allocated: what is still free to give away from this line. */
  available: number;
  /**
   * The grower's pick is closed (the truck icon): nothing on this line can be
   * arranged until it is reopened (migration 0089), so its cells are read-only
   * — see cellTarget.
   */
  closed: boolean;
  cells: MatrixCell[];
}

export interface MatrixProductRow {
  kind: "product";
  key: string;
  varietyId: string;
  varietyName: string;
  familyName: string;
  /** סה"כ במלאי — summed across every grower who picked this variety. */
  inStock: number;
  /** Leftover carried into today, summed across every grower who has this variety. */
  leftover: number;
  /** סה"כ הוזמן — summed across every customer column. */
  ordered: number;
  /** סה"כ חולק — summed across this row's growers. */
  allocated: number;
  /** זמין — (inStock + leftover) minus allocated. */
  available: number;
  /**
   * Two or more growers have supply of this variety, so the row opens rather
   * than being typed into. See the header comment: with one lot there is
   * nothing to disambiguate, so the row IS the grower row.
   */
  expandable: boolean;
  /**
   * The growers with supply of this variety (see buildMatrix), or every
   * grower with a line of it when none has any.
   */
  growers: MatrixGrowerRow[];
  cells: MatrixCell[];
}

export type MatrixRow = MatrixProductRow | MatrixGrowerRow;

// The products column's width, as a share of the grid's own and within two
// limits. It is the one column that is not a fixed width, because it is the
// one whose right size depends on the screen: on a wide monitor there is
// room for whole product names, and on a laptop every pixel it gives up is a
// pixel of another customer on screen without scrolling.
const PRODUCT_COLUMN_SHARE = 0.14;
// Below this a two-word name with a size ("סנטה מריה 55-60") no longer fits
// its lines and rows of the same product become indistinguishable.
const PRODUCT_COLUMN_MIN = 120;
const PRODUCT_COLUMN_MAX = 200;

/**
 * How wide the products column is for a grid `gridWidth` pixels wide. Zero —
 * the grid has not been measured yet — gives the narrowest, so a first paint
 * can only ever be followed by the column growing, not by customers being
 * pushed off the screen.
 */
export function productColumnWidth(gridWidth: number): number {
  const share = Math.round(gridWidth * PRODUCT_COLUMN_SHARE);
  return Math.min(PRODUCT_COLUMN_MAX, Math.max(PRODUCT_COLUMN_MIN, share));
}

/**
 * The pick line the סה״כ במלאי number would open the quick stock edit for, or
 * null when it stays a plain number: `allowed` is false (the grid is held or
 * no popup is wired in), the product row sums several growers (there is no
 * single line to edit), or that line's pick is closed — the server refuses
 * every change to a closed pick. Shared by both presentations of the grid.
 */
export function editableStockLine(row: MatrixRow, allowed: boolean): MatrixGrowerRow | null {
  if (!allowed) return null;
  const line = row.kind === "grower" ? row : row.expandable ? undefined : row.growers[0];
  return line && !line.closed ? line : null;
}

/** What a customer cell's colour says — see cellTone. */
export type CellTone = "none" | "ordered" | "arranged";

/**
 * The one rule for a customer cell's colour, shared by both presentations of
 * the grid so they cannot disagree:
 *
 *   none      nobody asked, nothing given — no tint at all
 *   ordered   the customer ordered the product and nothing is arranged yet:
 *             the cells still waiting for a decision
 *   arranged  the cell holds pallets — saved, or an unsaved change (typed
 *             or suggested) — whether or not they were ordered, and whether
 *             or not they cover the whole order
 *
 * "Arranged" wins over "ordered" deliberately. The question a distributor
 * scans the grid with is "what have I not dealt with yet?", and a cell with a
 * number in it has been dealt with; how its number compares with the order
 * is printed right above it.
 */
export function cellTone(cell: Pick<MatrixCell, "ordered" | "allocated">): CellTone {
  if (cell.allocated > 0) return "arranged";
  return cell.ordered > 0 ? "ordered" : "none";
}

/**
 * What one cell is to hold once saved, not saved yet: this many pallets, off
 * this grower's lot, to this customer. Addressed exactly as a cell write is
 * (see CellTarget), which is what lets a typed, cleared or suggested number
 * be shown in the grid and then saved through the same call.
 */
export interface ProposedAllocation {
  pickLineId: string;
  customerId: string;
  /** What the cell is to hold once saved; 0 removes the saved allocation. */
  quantity: number;
  /**
   * Meant to fill the customer's order (suggested, or typed for a customer who
   * had ordered the product), as opposed to a push typed by the distributor.
   * The save hands it on, so the database can refuse such a cell if the order
   * has gone.
   */
  forOrder?: boolean;
  /** What the cell held when the change was made — sent with the save (0103). */
  expected: { recordId: string | null; quantity: number };
}

export interface Matrix {
  columns: MatrixColumn[];
  rows: MatrixProductRow[];
}

// The two halves of a composite map key. A NUL separator rather than ":"
// because both halves are UUIDs today but the variety half is only ever
// going to be as safe as whatever produces it — a separator that cannot
// occur in either half costs nothing and removes the question.
const SEP = "\u0000";

export function buildMatrix({
  picks,
  orders,
  records,
  companies,
  proposal = [],
}: {
  picks: BoardPick[];
  orders: BoardOrder<BoardSubmissionTime>[];
  records: BoardRecord[];
  companies: BoardCompany[];
  /**
   * Unsaved changes: numbers typed, cleared or suggested for the day, not
   * yet saved. The grid shows the day as it would stand once they are. Per
   * cell, the SUM of its allocations replaces the saved number (0 clears
   * it), and every total moves with it. Each cell named is marked `unsaved`.
   */
  proposal?: ReadonlyArray<Pick<ProposedAllocation, "pickLineId" | "customerId" | "quantity">>;
}): Matrix {
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const nameOf = (id: string) => companyById.get(id)?.name ?? id;

  // ---- columns ----------------------------------------------------------
  // Every customer with an order HEADER for the day, not only those who
  // ordered something. open_shop bootstraps one header per active customer,
  // and a header is precisely what arrange_to_customer requires to exist (it
  // raises P0002 without one) — so this list is exactly the set of people a
  // cell can be written for. A customer who ordered nothing is a column of
  // zeroes, which is the honest picture: they are trading today, and surplus
  // can still be pushed to them.
  const columns: MatrixColumn[] = orders
    .map((order) => ({
      customerId: order.customer_company_id,
      customerName: nameOf(order.customer_company_id),
    }))
    .sort((a, b) => a.customerName.localeCompare(b.customerName, "he"));

  const columnIndex = new Map(columns.map((column, index) => [column.customerId, index]));

  // ---- indexes over the raw rows ----------------------------------------
  const growerIdByPickId = new Map(picks.map((pick) => [pick.id, pick.grower_company_id]));

  // An order line resolves to (customer, variety). This is the authoritative
  // join for a record's customer — arrangement_records.customer_company_id
  // is a denormalised copy of the same fact, used only as the fallback below.
  const orderLineOwner = new Map<string, string>();
  // Ordered pallets per variety per customer: the number above every
  // product-row box.
  const orderedByVarietyCustomer = new Map<string, number>();
  // The customer's note on that same line. Keyed exactly as the quantity is,
  // because it is read exactly where the quantity is: beside the number above
  // the box. An order line is unique per (order, variety), so there is one
  // note per key and nothing to merge.
  const commentByVarietyCustomer = new Map<string, string>();

  for (const order of orders) {
    for (const line of order.daily_order_products) {
      orderLineOwner.set(line.id, order.customer_company_id);
      const varietyId = line.product_varieties?.id ?? line.product_variety_id;
      const key = `${varietyId}${SEP}${order.customer_company_id}`;
      orderedByVarietyCustomer.set(
        key,
        roundPallets((orderedByVarietyCustomer.get(key) ?? 0) + parsePallets(line.pallets_ordered)),
      );
      // A note of nothing but whitespace is no note: marking the cell for it
      // would send the distributor looking for something that isn't there.
      const comment = line.comment?.trim();
      if (comment) commentByVarietyCustomer.set(key, comment);
    }
  }

  // What each pick line has committed, and to whom.
  //
  // The per-line TOTAL is accumulated from every record, while the per-cell
  // entry is written only when the record's customer resolves to a column.
  // Deliberately not one pass: a record whose order line didn't come back
  // still consumed the grower's pallets, so dropping it from the total would
  // show supply as free when it is not — and זמין is the one number on this
  // screen that must never read high.
  const allocatedByPickLine = new Map<string, number>();
  const cellByPickLineCustomer = new Map<
    string,
    {
      allocated: number;
      unsaved: boolean;
      recordId: string | null;
      price: number | null;
      priceType: string | null;
    }
  >();

  for (const record of records) {
    const quantity = parsePallets(record.quantity_pallets);
    allocatedByPickLine.set(
      record.daily_pick_product_id,
      roundPallets((allocatedByPickLine.get(record.daily_pick_product_id) ?? 0) + quantity),
    );

    const customerId =
      orderLineOwner.get(record.daily_order_product_id) ?? record.customer_company_id;
    if (!customerId || !columnIndex.has(customerId)) continue;

    // One record per (pick line, customer): an order line is unique per
    // (order, variety) and an order is unique per (day, customer), so this
    // pair cannot legitimately collide. Summing rather than assigning means
    // that if one ever did, it would surface as a too-large number the
    // server then refuses, instead of silently hiding one of the two.
    const key = `${record.daily_pick_product_id}${SEP}${customerId}`;
    const existing = cellByPickLineCustomer.get(key);
    cellByPickLineCustomer.set(key, {
      allocated: roundPallets((existing?.allocated ?? 0) + quantity),
      unsaved: false,
      recordId: record.id,
      price: record.price === null ? null : parsePallets(record.price),
      // As board-data.ts reads it: always a code (migration 0100).
      priceType: parsePriceType(record.price_type),
    });
  }

  // Unsaved changes ride the same two indexes as the saved records above, but
  // they SET a cell rather than add to it: the sum of the changes named for a
  // cell (two numbers for one cell add up) replaces whatever was saved there,
  // and 0 empties it. The pick line's total moves by the difference, so
  // everything below this point — a cell, a product row's sum, זמין — needs no
  // second code path to show the day with the changes in it. The record, price
  // and price type are kept: they are still what is saved, and the save needs
  // the record to rewrite or remove.
  const unsavedByCell = new Map<string, { pickLineId: string; quantity: number }>();
  for (const allocation of proposal) {
    const key = `${allocation.pickLineId}${SEP}${allocation.customerId}`;
    const sum = roundPallets((unsavedByCell.get(key)?.quantity ?? 0) + allocation.quantity);
    unsavedByCell.set(key, { pickLineId: allocation.pickLineId, quantity: sum });
  }
  for (const [key, { pickLineId, quantity }] of unsavedByCell) {
    const saved = cellByPickLineCustomer.get(key);
    allocatedByPickLine.set(
      pickLineId,
      roundPallets((allocatedByPickLine.get(pickLineId) ?? 0) - (saved?.allocated ?? 0) + quantity),
    );
    cellByPickLineCustomer.set(key, {
      allocated: quantity,
      unsaved: true,
      recordId: saved?.recordId ?? null,
      price: saved?.price ?? null,
      priceType: saved?.priceType ?? null,
    });
  }

  // ---- rows -------------------------------------------------------------
  // Grouped by variety across ALL growers, which is the point of the screen:
  // two growers' lemons are one row of the distributor's stock, and only
  // become two rows when the row is opened.
  interface Accumulator {
    varietyName: string;
    familyName: string;
    growers: MatrixGrowerRow[];
  }
  const byVariety = new Map<string, Accumulator>();

  for (const pick of picks) {
    for (const line of pick.daily_pick_products) {
      const variety = line.product_varieties;
      // A line whose variety didn't come back has no row to belong to and
      // nothing to label it with. Skipped rather than bucketed under a
      // placeholder, the same way board-data.ts drops orphaned records.
      if (!variety) continue;

      let entry = byVariety.get(variety.id);
      if (!entry) {
        entry = {
          varietyName: formatVarietyName(variety.name, variety.sizes),
          familyName: variety.product_families?.name ?? "",
          growers: [],
        };
        byVariety.set(variety.id, entry);
      }

      const inStock = parsePallets(line.pallets_picked);
      const leftover = parsePallets(line.leftover_pallets);
      const allocated = allocatedByPickLine.get(line.id) ?? 0;
      const growerId = growerIdByPickId.get(line.daily_pick_id) ?? "";
      const cells = columns.map(({ customerId }): MatrixCell => {
        const demand = `${variety.id}${SEP}${customerId}`;
        const allocation = cellByPickLineCustomer.get(`${line.id}${SEP}${customerId}`);
        return {
          ordered: orderedByVarietyCustomer.get(demand) ?? 0,
          comment: commentByVarietyCustomer.get(demand) ?? null,
          allocated: allocation?.allocated ?? 0,
          unsaved: allocation?.unsaved ?? false,
          recordId: allocation?.recordId ?? null,
          price: allocation?.price ?? null,
          priceType: allocation?.priceType ?? null,
        };
      });

      entry.growers.push({
        kind: "grower",
        key: line.id,
        varietyId: variety.id,
        pickLineId: line.id,
        growerId,
        growerName: growerId ? nameOf(growerId) : "—",
        inStock,
        leftover,
        allocated,
        available: roundPallets(inStock + leftover - allocated),
        closed: !canArrangeFrom(pick),
        cells,
      });
    }
  }

  const rows: MatrixProductRow[] = [...byVariety.entries()]
    .map(([varietyId, entry]) => {
      // Only the growers with supply (hasSupply: stock picked or carried in,
      // or pallets already arranged off the line). Starting the day gives
      // every grower a blank line for each in-season product, so most
      // varieties also have other growers' lines at zero; those are nothing to
      // choose between (user, 2026-12-19), and a variety one grower has stock
      // of is that grower's row. Dropping them changes no total: they hold no
      // stock and no pallets. A variety no grower has supply of keeps every
      // line, as before, so stock can still be entered for it from here.
      const supplied = entry.growers.filter((grower) =>
        hasSupply({
          picked: grower.inStock,
          leftover: grower.leftover,
          allocated: grower.allocated,
        }),
      );
      const growers = (supplied.length > 0 ? supplied : entry.growers).sort((a, b) =>
        a.growerName.localeCompare(b.growerName, "he"),
      );

      // Present only when exactly one lot of this variety has supply — the case
      // where the product row and the grower row are the same row.
      const soleGrower = growers.length === 1 ? growers[0] : undefined;
      // With one lot the product row IS the grower row, so it takes that
      // grower's cells verbatim — recordId, price and all — and becomes
      // directly writable. This is the one place the two row shapes merge,
      // and it is why there is no expand control on a row that would only
      // ever reveal a copy of itself.
      const cells = soleGrower
        ? soleGrower.cells
        : columns.map(({ customerId }, index): MatrixCell => {
            // The product row's own cell: the customer's request (a fact about
            // the variety, identical on every grower row beneath it) over the
            // sum of what those growers have committed to them. No recordId —
            // the sum may span several records, which is exactly why it is
            // read-only.
            const demand = `${varietyId}${SEP}${customerId}`;
            return {
              ordered: orderedByVarietyCustomer.get(demand) ?? 0,
              comment: commentByVarietyCustomer.get(demand) ?? null,
              allocated: roundPallets(
                growers.reduce((sum, grower) => sum + (grower.cells[index]?.allocated ?? 0), 0),
              ),
              unsaved: growers.some((grower) => grower.cells[index]?.unsaved === true),
              recordId: null,
              price: null,
              priceType: null,
            };
          });

      // Rounded to the database's two decimals: in JavaScript 0.1 + 0.2 is
      // 0.30000000000000004, and זמין would show a sliver of stock left.
      const inStock = roundPallets(growers.reduce((sum, grower) => sum + grower.inStock, 0));
      const leftover = roundPallets(growers.reduce((sum, grower) => sum + grower.leftover, 0));
      const allocated = roundPallets(growers.reduce((sum, grower) => sum + grower.allocated, 0));

      return {
        kind: "product" as const,
        key: varietyId,
        varietyId,
        varietyName: entry.varietyName,
        familyName: entry.familyName,
        inStock,
        leftover,
        ordered: roundPallets(cells.reduce((sum, cell) => sum + cell.ordered, 0)),
        allocated,
        available: roundPallets(inStock + leftover - allocated),
        expandable: growers.length > 1,
        growers,
        cells,
      };
    })
    .sort(byCatalogOrder);

  return { columns, rows };
}

/**
 * Every pallet of the line is arranged: it had supply and זמין is down to 0
 * (client feedback, 10 December 2026: shown green). A line that never had
 * stock is not "done" — it had nothing to give — and a negative זמין is an
 * over-commitment, shown as an error instead. `available` is already rounded
 * (roundPallets), so the comparison is exact.
 */
export function isFullyArranged(
  row: Pick<MatrixProductRow | MatrixGrowerRow, "inStock" | "leftover" | "available">,
): boolean {
  return row.inStock + row.leftover > 0 && row.available === 0;
}

/**
 * The row stands for a closed pick (the truck on סידור לפי מגדל), so nothing
 * on it can be arranged until that pick is reopened. A grower row is its own
 * line; a product row counts only when every grower under it is closed — the
 * whole row is read-only then. One with only some growers closed does not:
 * those growers carry the mark on their own rows once it is opened, and the
 * row itself can still be filled from the others.
 */
export function isPickClosed(row: MatrixRow): boolean {
  if (row.kind === "grower") return row.closed;
  return row.growers.length > 0 && row.growers.every((grower) => grower.closed);
}

/** The grower a row's pick belongs to, or null when the row spans several. */
export function soleGrowerName(row: MatrixRow): string | null {
  if (row.kind === "grower") return row.growerName;
  return row.growers.length === 1 ? (row.growers[0]?.growerName ?? null) : null;
}

/** The optional זמין sort: ascending, descending, or none (catalog order). */
export type AvailableSort = "asc" | "desc" | null;

/**
 * Each product row's place when sorted by זמין, keyed by varietyId. Stable:
 * rows with the same זמין keep their catalog order (family, then variety).
 *
 * A rank map rather than a sorted list so the caller can take it once — when
 * the sort is chosen, or when the saved day changes — and keep the order
 * still while numbers are typed. Re-sorting on every keystroke would move the
 * row being edited out from under the cursor.
 */
export function rankByAvailable(
  rows: readonly MatrixProductRow[],
  direction: "asc" | "desc",
): Map<string, number> {
  const sign = direction === "asc" ? 1 : -1;
  const sorted = [...rows].sort((a, b) => sign * (a.available - b.available));
  return new Map(sorted.map((row, index) => [row.varietyId, index]));
}

/**
 * The rows in the order a rank map gives (see rankByAvailable). A row the
 * map does not know — one that appeared after the ranks were taken — goes
 * last, in the order it came. No map is the order as given.
 */
export function orderByRanks(
  rows: MatrixProductRow[],
  ranks: ReadonlyMap<string, number> | null,
): MatrixProductRow[] {
  if (!ranks) return rows;
  const unranked = Number.MAX_SAFE_INTEGER;
  return [...rows].sort(
    (a, b) => (ranks.get(a.varietyId) ?? unranked) - (ranks.get(b.varietyId) ?? unranked),
  );
}

/**
 * The header's product search.
 *
 * Matches family or variety name, because a distributor hunting for "לימון"
 * is as likely to be thinking of the family as of the exact variety name
 * they would otherwise have to spell. An empty query is the whole list
 * rather than nothing.
 *
 * Word by word: every word typed must appear in the family name or the
 * variety name, in any order — so "שרי ויטני", a family and a variety as the
 * row shows them, finds שרי · ויטני (James, 2026-12-16). Matching the whole
 * phrase against one name at a time found nothing. A one-word search, or a
 * phrase inside one name ("לימון 100"), matches exactly as it did.
 */
/**
 * Family first, then variety — the same catalog order the board's product
 * strip uses, so the two screens list the day's stock the same way instead of
 * each in an order of its own. The grid's rows are in it (buildMatrix), and so
 * is what "הצע סידור" lists (productsToSuggest).
 */
function byCatalogOrder(
  a: Pick<MatrixProductRow, "familyName" | "varietyName">,
  b: Pick<MatrixProductRow, "familyName" | "varietyName">,
): number {
  return (
    a.familyName.localeCompare(b.familyName, "he") ||
    a.varietyName.localeCompare(b.varietyName, "he")
  );
}

/** One family of the products "הצע סידור" lists for approval. */
export interface FamilyToSuggest {
  familyName: string;
  products: MatrixProductRow[];
}

/**
 * What "הצע סידור" will propose for, out of the product rows a search left on
 * screen (user, 2026-12-19): those somebody ordered that still have stock
 * free on a pick that is not closed. Free stock on a closed pick (the truck)
 * does not count: nothing is arranged off one, so the engine proposes nothing
 * from it (dayToPropose), and listing it would promise a suggestion that never
 * comes. For any other product there is nothing the engine could propose.
 * Listed by family, in catalog order whatever order the grid is in (the זמין
 * sort), for the distributor to approve before anything is proposed.
 */
export function productsToSuggest(rows: readonly MatrixProductRow[]): FamilyToSuggest[] {
  const suggestable = (row: MatrixProductRow) =>
    row.ordered > 0 && row.growers.some((grower) => !grower.closed && grower.available > 0);
  const families: FamilyToSuggest[] = [];
  for (const row of rows.filter(suggestable).sort(byCatalogOrder)) {
    const last = families.at(-1);
    if (last?.familyName === row.familyName) last.products.push(row);
    else families.push({ familyName: row.familyName, products: [row] });
  }
  return families;
}

export function filterMatrixRows(rows: MatrixProductRow[], query: string): MatrixProductRow[] {
  const words = query.toLocaleLowerCase("he").split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const variety = row.varietyName.toLocaleLowerCase("he");
    const family = row.familyName.toLocaleLowerCase("he");
    return words.every((word) => variety.includes(word) || family.includes(word));
  });
}

/**
 * The matrix cut down to what was ordered: the products someone ordered and
 * the customers who ordered. Everything else is dropped — and that is most of
 * a day's grid, which has a row for every product in season and a column for
 * every customer trading, ordered or not — leaving the part of the day there
 * are decisions to make about.
 *
 * Pallets are never hidden. A product holding pallets nobody ordered — a
 * push — stays, and so does the customer they went to: they are off a
 * grower's stock whether or not an order stands behind them, and a view that
 * left them out would show the day as emptier than it is. "Holding pallets"
 * is `allocated`, so an unsaved number counts (see buildMatrix): the
 * cut-down view shows every unsaved change. So does a cell being cleared:
 * its row and its column stay while it is marked unsaved, even at zero.
 *
 * An order line of zero pallets is not an order — it is what
 * arrange_to_customer creates to hang a push on, and what is left of one
 * once its pallets are taken back.
 *
 * A product that is kept keeps every grower's lot under it, arranged from or
 * not: those lots are what its orders can still be filled from.
 *
 * Columns are judged against the WHOLE day, not against whichever rows a
 * search has left on screen — callers cut first and search second — so the
 * set of customers does not jump about as a product name is typed.
 *
 * Every row's cells are re-cut to the kept columns in the same order, which
 * is the one invariant cellTarget and both renderers rely on: cell i belongs
 * to column i.
 */
export function orderedOnly(matrix: Matrix): Matrix {
  const kept = matrix.columns
    .map((_, index) => index)
    .filter((index) =>
      matrix.rows.some((row) => {
        const cell = row.cells[index];
        return cell !== undefined && (cell.ordered > 0 || cell.allocated > 0 || cell.unsaved);
      }),
    );
  const cut = (cells: MatrixCell[]) =>
    kept.flatMap((index) => {
      const cell = cells[index];
      return cell ? [cell] : [];
    });

  return {
    columns: kept.flatMap((index) => {
      const column = matrix.columns[index];
      return column ? [column] : [];
    }),
    rows: matrix.rows
      .filter(
        (row) => row.ordered > 0 || row.allocated > 0 || row.cells.some((cell) => cell.unsaved),
      )
      .map((row) => ({
        ...row,
        cells: cut(row.cells),
        growers: row.growers.map((grower) => ({ ...grower, cells: cut(grower.cells) })),
      })),
  };
}

/**
 * Products flattened into the rows actually painted, each expanded product
 * followed by its growers.
 *
 * Kept here rather than inline in the component because the matrix is
 * virtualised: the renderer needs a flat, index-addressable list whose
 * length it can multiply by a row height — and "which index is which row" is
 * then also what keyboard navigation moves through.
 */
export function flattenMatrixRows(
  rows: MatrixProductRow[],
  expanded: ReadonlySet<string>,
): MatrixRow[] {
  const flat: MatrixRow[] = [];
  for (const row of rows) {
    flat.push(row);
    if (row.expandable && expanded.has(row.varietyId)) flat.push(...row.growers);
  }
  return flat;
}

/** The one cell a write is addressed to. Null when the cell is read-only. */
export interface CellTarget {
  pickLineId: string;
  customerId: string;
  recordId: string | null;
  price: number | null;
  priceType: string | null;
  /**
   * The number the cell shows — what is saved, or its unsaved change — so an
   * edit that leaves it as it is can be skipped. Not what the save expects
   * to find there: that is the unsaved line's own `expected`
   * (arrangement-proposal.ts).
   */
  current: number;
}

/**
 * Parses a cell's typed value into the quantity a write would carry, or
 * `null` when the text isn't a valid one to commit — shared by both grid
 * presentations (the desktop spreadsheet and the mobile card list) so a
 * quantity is accepted or rejected by the same rule wherever it's typed.
 *
 * At most one decimal place (workbook Task 35) — the cell's own `onChange`
 * (limitToOneDecimal) already cuts anything finer as it is typed or pasted,
 * so a finer value that still arrives here is refused rather than rounded:
 * nothing is written that the person did not type. An empty box means
 * "nothing is arranged here", which is a deletion (quantity 0), not a no-op
 * or an invalid entry.
 */
export function parseMatrixQuantity(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "") return 0;
  const value = Number(trimmed);
  if (!isPalletQuantity(value)) return null;
  return roundPallets(value);
}

/**
 * Resolves "row × column" to the pick line a write lands on.
 *
 * Returns null for a multi-grower product row — the read-only sum. The whole
 * editability of the grid hangs off this one rule, so it lives in a single
 * tested function rather than being re-decided at each call site.
 */
export function cellTarget(
  row: MatrixRow,
  columnIndex: number,
  columns: MatrixColumn[],
): CellTarget | null {
  const column = columns[columnIndex];
  const cell = row.cells[columnIndex];
  if (!column || !cell) return null;

  const pickLineId =
    row.kind === "grower"
      ? row.pickLineId
      : row.expandable
        ? null
        : (row.growers[0]?.pickLineId ?? null);
  // A closed pick is read-only (migration 0089 refuses arranging from it).
  const closed = row.kind === "grower" ? row.closed : (row.growers[0]?.closed ?? false);
  if (!pickLineId || closed) return null;

  return {
    pickLineId,
    customerId: column.customerId,
    recordId: cell.recordId,
    price: cell.price,
    priceType: cell.priceType,
    current: cell.allocated,
  };
}
