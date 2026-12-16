import { primaryKey, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { companies } from "./company";
import { tradingDays } from "./trading-day";

// The office's comment on a customer for one trading day, on "סידור לפי לקוח"
// (migration 0120). At most one per customer per day, up to 500 characters,
// never blank (clearing it deletes the row). Office only: never sent to the
// customer.
export const arrangedCustomerComments = pgTable(
  "arranged_customer_comments",
  {
    tradingDayId: uuid("trading_day_id")
      .notNull()
      .references(() => tradingDays.id, { onDelete: "cascade" }),
    customerCompanyId: uuid("customer_company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    comment: text("comment").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tradingDayId, table.customerCompanyId] })],
);
