import { useMemo, useState } from "react";

import { formatPallets } from "@/components/arrangement/board-data";
import { SearchBox } from "@/components/arrangement/search-box";
import { Button } from "@/components/ui/button";
import { Card, StatusPill } from "@/components/ui/card";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";
import { TableBody, TableHeader, TableRow } from "@/components/ui/table";

import {
  arrangeStockVsOrders,
  type StockVsOrders,
  type StockVsOrdersSort,
} from "./stock-vs-orders-data";

// The body of "מלאי מול הזמנות": one line on top saying how much is still
// waiting for orders, then the products grouped under their family — each
// product's stock, what was ordered, and what is not ordered yet.
//
// Laid out like the catalog's table (reference-data/record-table.tsx): the
// full width of the screen, a scroll area capped at 70% of the screen's
// height, and the column titles pinned at its top while the rows scroll
// under them (TableHeader is sticky; the cap is what gives it something to
// stick within). Each family is a band with its picture and name, in the
// same tint as the catalog's family bands.
//
// A plain table rather than the shared TableContainer: that one stops its
// table from ever being narrower than its content (`min-w-max`), so on a
// phone the product names would not wrap and the three numbers — the reason
// anyone opens this screen — would scroll off the edge. Here the names wrap
// and the numbers stay in view down to phone width, with tighter padding
// below `sm`.
//
// Every piece of text sits alone inside its own element, one string each:
// staff use Chrome's "Translate this page", which swaps loose text for its
// own tags, and React crashes when it later updates text it no longer finds
// (see screen-error-boundary.tsx). This screen re-renders on every saved
// order, so that matters here more than on most screens.

/**
 * The line above the table: how many products still have stock nobody has
 * ordered, and how many pallets that is — or that everything was ordered.
 */
export function lackingSummary(products: number, pallets: number): string {
  if (products === 0) return "כל המלאי הוזמן";
  const productsLabel = products === 1 ? "מוצר אחד" : `${products} מוצרים`;
  const palletsLabel = pallets === 1 ? "משטח אחד" : `${formatPallets(pallets)} משטחים`;
  return `${productsLabel} עם מלאי שטרם הוזמן · ${palletsLabel}`;
}

// The "not ordered yet" number, by what it says: pallets still to sell are
// the thing to act on, so they are the boldest thing in the row; a product
// ordered exactly to its stock has nothing to say and goes grey; a product
// ordered BEYOND its stock (overbooking) is red. Not by colour alone — the
// minus sign says it too, and the page subtitle explains the red.
function gapClass(notOrdered: number): string {
  if (notOrdered > 0) return "font-bold text-ink";
  if (notOrdered < 0) return "font-bold text-danger";
  return "text-ink-subtle";
}

const TH = "px-2 py-3 text-xs font-semibold tracking-[0.06em] text-ink-muted sm:px-4";
// The three number columns keep one width from `sm` up, so a number changing
// as orders come in never nudges the columns sideways. On a phone they size
// to their numbers, which leaves the product names the most room.
const NUMBER_COLUMN = "sm:w-24";
const TD = "px-2 py-3 align-middle sm:px-4";
// A product's name starts where its family's name starts in the band above
// (the band's padding + the 2rem picture + its 0.625rem gap), so the products
// read as the family's contents. On a phone, where every pixel of the name
// column counts, only a small indent.
const PRODUCT_CELL = "py-3 pe-2 ps-4 align-middle sm:pe-4 sm:ps-[3.625rem]";
// The catalog's family band (record-table.tsx's GROUP_ROW_FILL and rules):
// mixed from the ink colour rather than surface-muted, which does not flip
// with the theme and would vanish in dark mode.
const FAMILY_BAND =
  "bg-[color-mix(in_oklab,var(--color-ink)_9%,var(--color-surface))] shadow-[inset_0_1px_0_var(--color-border-strong),inset_0_-1px_0_var(--color-border-strong)]";

// The two orders the screen offers, the default first (owner's request,
// 2026-12-09): see StockVsOrdersSort.
const SORTS: ReadonlyArray<{ value: StockVsOrdersSort; label: string }> = [
  { value: "notOrdered", label: "מלאי שטרם הוזמן" },
  { value: "shortage", label: "חוסר במלאי" },
];

export function StockVsOrdersList({ data }: { data: StockVsOrders }) {
  const [sort, setSort] = useState<StockVsOrdersSort>("notOrdered");
  const [search, setSearch] = useState("");
  const families = useMemo(
    () => arrangeStockVsOrders(data.families, sort, search),
    [data.families, sort, search],
  );
  return (
    <Card padded={false}>
      {/* The summary, then the product search and the two orders. On a
          phone they wrap under it, the search box taking a line of its own. */}
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <StatusPill tone={data.lackingProducts > 0 ? "warning" : "accent"} dot>
          {/* Its own <span>: handed to the pill bare, the text would not be
              the pill's only child (the pill also holds its dot), so React
              would update it as a loose text node — and on a translated page
              it then stays frozen at the old count while the numbers below
              move on. */}
          <span>{lackingSummary(data.lackingProducts, data.lackingPallets)}</span>
        </StatusPill>
        <div className="flex w-full flex-wrap items-center gap-3 sm:ms-auto sm:w-auto">
          <SearchBox
            value={search}
            onChange={setSearch}
            label="חיפוש מוצר"
            placeholder="חיפוש מוצר…"
            className="w-full sm:w-56"
          />
          {/* Toggles, one pressed at a time: `aria-pressed` carries which for
              a screen reader, the filled style for everyone else. */}
          <div role="group" aria-label="מיון" className="flex items-center gap-2">
            {SORTS.map((option) => (
              <Button
                key={option.value}
                variant={sort === option.value ? "primary" : "secondary"}
                size="sm"
                aria-pressed={sort === option.value}
                onClick={() => setSort(option.value)}
              >
                <span>{option.label}</span>
              </Button>
            ))}
          </div>
        </div>
      </div>

      {families.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-ink-muted">
          <span>אין מוצרים שתואמים לחיפוש.</span>
        </p>
      ) : (
        <div className="max-h-[70dvh] overflow-auto">
          {/* Named, each family a row group headed by its band, and each row
            headed by its product, so a screen reader says which product — and
            which family — a number belongs to. */}
          <table aria-label="מלאי מול הזמנות" className="w-full border-collapse text-sm">
            <TableHeader>
              <tr>
                <th scope="col" className={`${TH} text-start`}>
                  מוצר
                </th>
                <th scope="col" className={`${TH} ${NUMBER_COLUMN} text-center`}>
                  במלאי
                </th>
                <th scope="col" className={`${TH} ${NUMBER_COLUMN} text-center`}>
                  הוזמן
                </th>
                <th scope="col" className={`${TH} ${NUMBER_COLUMN} text-center`}>
                  טרם הוזמן
                </th>
              </tr>
            </TableHeader>
            {families.map((family) => (
              <TableBody key={family.familyId}>
                <tr className={FAMILY_BAND}>
                  <th
                    scope="rowgroup"
                    colSpan={4}
                    className="px-2 py-2 text-start font-normal sm:px-4"
                  >
                    <span className="flex items-center gap-2.5">
                      <ProductThumbnail imageUrl={family.imageUrl} size="sm" />
                      <span className="text-[0.9375rem] font-semibold text-ink wrap-anywhere">
                        {family.familyName}
                      </span>
                    </span>
                  </th>
                </tr>
                {family.rows.map((row) => (
                  <TableRow key={row.varietyId}>
                    {/* `wrap-anywhere`, not `break-words`: a table column is
                      never narrower than its longest unbreakable word unless
                      the word may break (overflow-wrap: anywhere), and a
                      product name with one very long word would otherwise
                      widen this column until the card cut off "טרם הוזמן" on
                      a phone. */}
                    <th scope="row" className={`${PRODUCT_CELL} text-start font-normal`}>
                      <span className="block font-medium text-ink wrap-anywhere">
                        {row.varietyName}
                      </span>
                    </th>
                    <td className={`${TD} text-center tabular-nums`}>
                      <span dir="ltr" className="text-ink">
                        {formatPallets(row.stock)}
                      </span>
                    </td>
                    <td className={`${TD} text-center tabular-nums`}>
                      <span dir="ltr" className="text-ink">
                        {formatPallets(row.ordered)}
                      </span>
                    </td>
                    <td className={`${TD} text-center tabular-nums`}>
                      <span
                        dir="ltr"
                        className={`text-base ${gapClass(row.notOrdered)}`}
                        title={row.notOrdered < 0 ? "הוזמן יותר מהמלאי" : undefined}
                      >
                        {formatPallets(row.notOrdered)}
                      </span>
                    </td>
                  </TableRow>
                ))}
              </TableBody>
            ))}
          </table>
        </div>
      )}
    </Card>
  );
}
