import { nameMatchesSearch } from "@/components/arrangement/board-data";
import { formatVarietyName } from "@/lib/variety-label";
import type { ArrangedRecordRow, ArrangedVariety } from "@/lib/queries/order-history";

// "סידור לפי לקוח": the source app's "Distributor (customer orders)" screen
// (side_bar_v2's "סידור לפי לקוח", tab `arranged history`). One card per
// customer who has pallets arranged on the day, each listing that customer's
// arrangement records: product, grower and pallets. The source also showed
// the price; the client asked for it off this screen (2026-12-17). Each item
// carries the office's check, and each customer the office's comment for the
// day (migration 0120).

export interface ArrangedLine {
  id: string;
  productLabel: string;
  growerName: string;
  pallets: number;
  /** The office's check on the item (migration 0120). */
  checked: boolean;
}

export interface ArrangedCustomer {
  customerId: string;
  customerName: string;
  lines: ArrangedLine[];
}

/**
 * The product as the source app names it on this screen: the family's name
 * first, unless the variety already carries it, then the variety and its
 * size. "עגבניה שרי 5", but "בננה 7" for a variety called בננה itself.
 */
export function arrangedProductLabel(variety: ArrangedVariety | null): string {
  if (!variety) return "";
  const varietyLabel = formatVarietyName(variety.name, variety.sizes);
  const familyName = variety.product_families?.name;
  return familyName && familyName !== variety.name ? `${familyName} ${varietyLabel}` : varietyLabel;
}

/**
 * The day's records as the screen lists them: grouped by customer, customers
 * by name (the source's sort), lines by product then grower. Only records
 * with pallets arranged, and only customers whose name matches the search.
 */
export function groupArrangedByCustomer(
  records: readonly ArrangedRecordRow[],
  search: string,
): ArrangedCustomer[] {
  const byCustomer = new Map<string, ArrangedCustomer>();
  for (const record of records) {
    if (!(record.quantity_pallets > 0)) continue;
    const customerName = record.companies?.name ?? "—";
    if (!nameMatchesSearch(customerName, search)) continue;
    let customer = byCustomer.get(record.customer_company_id);
    if (!customer) {
      customer = { customerId: record.customer_company_id, customerName, lines: [] };
      byCustomer.set(record.customer_company_id, customer);
    }
    customer.lines.push({
      id: record.id,
      productLabel: arrangedProductLabel(record.daily_pick_products?.product_varieties ?? null),
      growerName: record.daily_pick_products?.daily_picks?.companies?.name ?? "—",
      pallets: record.quantity_pallets,
      checked: record.checked === true,
    });
  }

  const customers = [...byCustomer.values()];
  for (const customer of customers) {
    customer.lines.sort(
      (a, b) =>
        a.productLabel.localeCompare(b.productLabel, "he") ||
        a.growerName.localeCompare(b.growerName, "he") ||
        a.id.localeCompare(b.id),
    );
  }
  return customers.sort(
    (a, b) =>
      a.customerName.localeCompare(b.customerName, "he") ||
      a.customerId.localeCompare(b.customerId),
  );
}
