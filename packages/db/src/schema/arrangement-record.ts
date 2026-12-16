import { boolean, numeric, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

import { companies } from "./company";
import { dailyArrangements } from "./daily-arrangement";
import { dailyOrderProducts } from "./daily-order-product";
import { dailyPickProducts } from "./daily-pick-product";
import { priceTypeEnum } from "./enums";

// A single grower-supply-to-customer-demand match: `quantity_pallets` of
// one `daily_pick_product` line arranged to one `daily_order_product`
// line — a specific pick line paired with a specific order line, per the
// arrangement module's own requirement, not just "a pick line and a
// customer company" the way the source's `dailyarrangementrecords` did
// (it never linked to a specific order line at all, only the customer
// company — a real loss of precision this schema doesn't repeat).
// `customer_company_id` stays as a denormalized column (derived from
// `daily_order_product_id`'s parent order at write time, by
// `create_arrangement_record`/`update_arrangement_record`, never supplied
// independently) purely so RLS and read queries don't need a join to
// scope by customer.
export const arrangementRecords = pgTable("arrangement_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  dailyArrangementId: uuid("daily_arrangement_id")
    .notNull()
    .references(() => dailyArrangements.id, { onDelete: "cascade" }),
  dailyPickProductId: uuid("daily_pick_product_id")
    .notNull()
    .references(() => dailyPickProducts.id, { onDelete: "cascade" }),
  dailyOrderProductId: uuid("daily_order_product_id")
    .notNull()
    .references(() => dailyOrderProducts.id, { onDelete: "cascade" }),
  customerCompanyId: uuid("customer_company_id")
    .notNull()
    .references(() => companies.id),
  quantityPallets: numeric("quantity_pallets", { precision: 10, scale: 2 }).notNull(),
  price: numeric("price", { precision: 10, scale: 2 }),
  // The product's price range, kept as a range when the record is closed
  // with one (no fixed price, none set on the record): price then stays
  // empty — a range is never turned into one number (D8, migration 0083).
  priceRangeFrom: numeric("price_range_from", { precision: 10, scale: 2 }),
  priceRangeTo: numeric("price_range_to", { precision: 10, scale: 2 }),
  // The record's price type (migration 0100, the same list as
  // product_varieties.priceType): set on the record by the distributor, or
  // copied from its product by close_arrangement's price-population step.
  // It decides what the closing message shows.
  priceType: priceTypeEnum("price_type"),
  // The office's check on the item on "סידור לפי לקוח" (migration 0120):
  // display only, nothing else reads it.
  checked: boolean("checked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
