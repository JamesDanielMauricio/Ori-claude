import { boolean, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { authUsers } from "./auth-users";
import { companies } from "./company";
import { produceCategoryEnum, userRoleEnum } from "./enums";

// The "ours" extension of a Supabase Auth identity. One row per
// login-capable user, keyed by (and cascade-deleted with) the
// corresponding `auth.users` row. Email and credentials live in
// `auth.users`, managed entirely by Supabase — see docs/SCHEMA_DECISIONS.md.
export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => authUsers.id, { onDelete: "cascade" }),
  companyId: uuid("company_id")
    .notNull()
    .references(() => companies.id),
  role: userRoleEnum("role").notNull(),
  displayName: text("display_name").notNull(),
  // Nullable — the source's edit-profile screen treats phone as an
  // optional editable field (see reference/prd/edit-profile.md), and it's
  // also the source of the individual-WhatsApp-dispatch batch
  // (close-arrangement-phase-4-terminal.md action 8: "no group_id" ->
  // per-user phone, 972-prefixed, leading 0 stripped) — a user with no
  // phone on file simply isn't reachable by that batch, not an error.
  phoneNumber: text("phone_number"),
  // UNUSED since 2026-12-18. It forced a password change at sign-in; the
  // owner had that removed, so nothing sets it to true or reads it any more.
  // Kept so the removal can be undone by reverting code alone; dropping it
  // is a later migration.
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  // A customer user's product category (migration 0090; Bubble's "default
  // product category"): fruit or vegetable limits their shop to that category
  // and "both". Null or both = everything. Read only for customers.
  productCategory: produceCategoryEnum("product_category"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
