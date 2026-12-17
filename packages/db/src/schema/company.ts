import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { boolean, pgTable, text, time, timestamp, uuid } from "drizzle-orm/pg-core";

import { companyStatusEnum, companyTypeEnum } from "./enums";
import { profiles } from "./profile";

// The full Company aggregate — growers, customers, transporters, and the
// distributor's own backoffice company are all rows here, discriminated by
// `type`, per the PRD's own entity model ("Names of growers, customers,
// distributors, and transporters are all Company records"). This is a
// deliberate polymorphic table, not the R2 "god object" pattern: R2 is
// about a *singleton* config record with list-of-reference fields that get
// manually cleared, not about a normal entity table that happens to have a
// type discriminator — there's no cardinality-one config row here, and no
// field on this table is ever "the current X".
export const companies = pgTable("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  type: companyTypeEnum("type").notNull(),
  status: companyStatusEnum("status").notNull().default("active"),
  // Bubble's "Should not receive arrangement?" — true: this grower is not
  // sent the arrangement sale message (migration 0081).
  noArrangementMessage: boolean("no_arrangement_message").notNull().default(false),
  // Grower-only in practice (PRD: "Only meaningful for Grower companies").
  // Left nullable rather than split into a per-type table — the PRD's own
  // "meaningful for X only" fields are a real, if slightly awkward,
  // business shape (R6), not something to redesign away in this pass.
  defaultPickupTime: time("default_pickup_time"),
  // Grower-only in practice — the transporter company assigned to move
  // that grower's arranged produce. Missing from reference/prd/company.md's
  // own field table (a real PRD gap, same shape as the mainalert/session-
  // type gaps found elsewhere) but confirmed live via the source's
  // `company.Transporter` field, populated on real grower rows. Self-
  // referencing FK, default RESTRICT — deleting a transporter company
  // while a grower still points at it is a data-integrity problem to
  // surface, not silently null out.
  transporterCompanyId: uuid("transporter_company_id").references((): AnyPgColumn => companies.id),
  // Customer-only in practice — Bubble's "Can see product prices"
  // (מורשה לראות מחירים on the customers screen). A customer sees prices
  // only when this AND the day's daily_shops.can_see_prices are on, both in
  // the shop (0072) and in the closing WhatsApp message (0083).
  canSeeProductPrices: boolean("can_see_product_prices"),
  // Company-level WhatsApp group id for notifications; when empty the
  // notifications module falls back to per-user dispatch (a later
  // module's concern, not this table's).
  whatsappGroupId: text("whatsapp_group_id"),
  // The distributor's point of contact for this company — ANY profile in
  // the system, not necessarily one belonging to this company itself. A
  // Transporter company never has profiles of its own (userRoleEnum's
  // comment: transporters never sign in), so restricting this to "this
  // company's users" would make a transporter's contact unsettable. Set
  // null (not RESTRICT, unlike transporterCompanyId) if that user's
  // account is deleted — a routine admin action that must not be blocked
  // by a stale contact reference.
  contactPersonId: uuid("contact_person_id").references((): AnyPgColumn => profiles.userId, {
    onDelete: "set null",
  }),
  // The company's own contact and accounting details (migration 0092) —
  // free text for people to read, shown on the company screens as in Bubble.
  // טלפון — Bubble "Phone no.".
  phone: text("phone"),
  // כתובת — Bubble "Address Line".
  addressLine: text("address_line"),
  // יישוב — Bubble "City".
  city: text("city"),
  // ח.פ. (under הנה״ח) — Bubble "Tax ID".
  taxId: text("tax_id"),
  // מספר בהנה״ח (under הנה״ח) — Bubble "Accounting ID".
  accountingId: text("accounting_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
