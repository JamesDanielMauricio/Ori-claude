import { formatPallets } from "@/components/arrangement/board-data";
import { Card, StatusPill } from "@/components/ui/card";
import { TableBody, TableHeader, TableRow } from "@/components/ui/table";

import type { StockVsOrders } from "./stock-vs-orders-data";

// The body of "מלאי מול הזמנות": one line on top saying how much is still
// waiting for orders, then one row per product — its stock, what was
// ordered, and what is not ordered yet.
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
const TD = "px-2 py-3 align-middle sm:px-4";

export function StockVsOrdersList({ data }: { data: StockVsOrders }) {
  return (
    <Card padded={false}>
      <div className="border-b border-border px-4 py-3">
        <StatusPill tone={data.lackingProducts > 0 ? "warning" : "accent"} dot>
          {/* Its own <span>: handed to the pill bare, the text would not be
              the pill's only child (the pill also holds its dot), so React
              would update it as a loose text node — and on a translated page
              it then stays frozen at the old count while the numbers below
              move on. */}
          <span>{lackingSummary(data.lackingProducts, data.lackingPallets)}</span>
        </StatusPill>
      </div>

      {/* Named, and each row headed by its product (the <th scope="row">
          below), so a screen reader says which product a number belongs to. */}
      <table aria-label="מלאי מול הזמנות" className="w-full border-collapse text-sm">
        <TableHeader>
          <tr>
            <th scope="col" className={`${TH} text-start`}>
              מוצר
            </th>
            <th scope="col" className={`${TH} text-center`}>
              במלאי
            </th>
            <th scope="col" className={`${TH} text-center`}>
              הוזמן
            </th>
            <th scope="col" className={`${TH} text-center`}>
              טרם הוזמן
            </th>
          </tr>
        </TableHeader>
        <TableBody>
          {data.rows.map((row) => (
            <TableRow key={row.varietyId}>
              {/* `wrap-anywhere`, not `break-words`: a table column is never
                  narrower than its longest unbreakable word unless the word
                  may break (overflow-wrap: anywhere), and a product name with
                  one very long word would otherwise widen this column until
                  the card cut off "טרם הוזמן" on a phone. */}
              <th scope="row" className={`${TD} text-start font-normal`}>
                <span className="block font-medium text-ink wrap-anywhere">{row.varietyName}</span>
                {row.familyName && (
                  <span className="mt-0.5 block text-xs text-ink-muted wrap-anywhere">
                    {row.familyName}
                  </span>
                )}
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
      </table>
    </Card>
  );
}
