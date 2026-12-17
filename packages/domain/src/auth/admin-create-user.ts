import { randomBytes } from "node:crypto";

import { db } from "@ori/db";
import { companies, profileBlockedProducts, profiles } from "@ori/db/schema";
import { normalizePhoneNumber } from "@ori/shared/phone";
import type { UserRole } from "@ori/shared/roles";
import { eq, sql } from "drizzle-orm";

import { normalizeEmail } from "./email";
import { CompanyNotForRoleError, EmailInUseError, InvalidPhoneNumberError } from "./errors";
import { createServiceRoleClient } from "./supabase-clients";

export interface AdminCreateUserInput {
  email: string;
  displayName: string;
  role: UserRole;
  // Must be a company of the role's own type: a grower in a grower company, a
  // customer in a customer company, an office user in the office's company.
  companyId: string;
  // As typed. Blank for none; otherwise stored in its tidy form
  // (@ori/shared/phone), and refused if it isn't a phone number.
  phoneNumber: string | null;
  // The password the office chose and will tell the person: 4 characters or
  // more (apps/api checks the length).
  password: string;
  blockedProductVarietyIds: string[];
  // A customer's category (migration 0090). Ignored for anyone else.
  productCategory: "fruit" | "vegetable" | "both" | null;
}

async function emailTaken(email: string): Promise<boolean> {
  const rows = await db.execute(
    sql`select 1 from auth.users where lower(email) = ${email} limit 1`,
  );
  return rows.length > 0;
}

// The Users screen's "משתמש חדש" row: the office adds one person, with a
// password it chose, on the Users screen itself, as Bubble's users table did
// (owner, 2026-12-18). The person signs in with that email and password at
// once. They are not asked to change it, the same as a password the office
// sets on the password page (admin-set-password.ts).
//
// Order matters, so that a refusal leaves nothing behind:
//   1. Everything that can be checked first is: the phone number, the company
//      against the role, and whether the email already has an account.
//   2. The login is created through Supabase's Admin API, with a random
//      password nobody sees. Postgres can't create a login by itself.
//   3. One transaction replaces that password with the office's (written as a
//      bcrypt hash, as in admin-set-password.ts, because the Admin API refuses
//      anything under 6 characters), and adds the profile and the blocked
//      products.
//   4. If step 3 fails, the login from step 2 is deleted (removeLogin), so
//      there is no login without a profile: that account couldn't sign in,
//      and its email would block a retry (see bulk-create-users.ts).
//
// SECURITY: ALLOWS only a backoffice user (apps/api's auth.createUser checks
// that before calling this) to create an account, of any role, with a
// password it chose. The office could already create accounts on the import
// page and set any account's password on the password page, so this hands it
// nothing new. PROTECTS AGAINST anyone else (a grower, a customer, a
// signed-out caller) creating accounts, an office account for themselves
// above all. The service-role key and apps/api's own database connection used
// here bypass every access rule, so the API check is what stops them.
//
// SECURITY: the password reaches the database as a bound parameter, never
// spliced into the SQL text, and only its bcrypt hash is stored.
export async function adminCreateUser(
  input: AdminCreateUserInput,
): Promise<{ userId: string; email: string }> {
  const email = normalizeEmail(input.email);
  const displayName = input.displayName.trim();

  const typedPhone = input.phoneNumber?.trim() ?? "";
  const phoneNumber = typedPhone ? normalizePhoneNumber(typedPhone) : null;
  if (typedPhone && !phoneNumber) {
    throw new InvalidPhoneNumberError();
  }

  // The screen lists only the companies that fit the role
  // (apps/web/src/lib/user-company.ts). Checked again here, because a user in
  // a company of another type has nothing to work with: a grower's screens
  // look for their company's pick, a customer's for their company's order.
  const [company] = await db
    .select({ type: companies.type })
    .from(companies)
    .where(eq(companies.id, input.companyId))
    .limit(1);
  if (!company || company.type !== input.role) {
    throw new CompanyNotForRoleError();
  }

  if (await emailTaken(email)) {
    throw new EmailInUseError();
  }

  const supabase = createServiceRoleClient();
  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email,
    password: randomBytes(32).toString("base64url"),
    email_confirm: true,
  });
  if (createError || !created.user) {
    // Taken between the check above and this call.
    const exists =
      createError !== null && "code" in createError && createError.code === "email_exists";
    if (exists || (await emailTaken(email))) {
      throw new EmailInUseError();
    }
    throw new Error(`Failed to create user: ${createError?.message ?? "no user returned"}`);
  }
  const userId = created.user.id;

  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        update auth.users
        set encrypted_password = extensions.crypt(${input.password}, extensions.gen_salt('bf', 10)),
            updated_at = now()
        where id = ${userId}`);
      await tx.insert(profiles).values({
        userId,
        companyId: input.companyId,
        role: input.role,
        displayName,
        phoneNumber,
        mustChangePassword: false,
        productCategory: input.role === "customer" ? input.productCategory : null,
      });
      const blocked = [...new Set(input.blockedProductVarietyIds)];
      if (blocked.length > 0) {
        await tx
          .insert(profileBlockedProducts)
          .values(blocked.map((productVarietyId) => ({ userId, productVarietyId })));
      }
    });
  } catch (error) {
    await removeLogin(userId);
    throw error;
  }

  return { userId, email };
}

// Step 4: takes back a login whose profile couldn't be saved. A login left
// behind would be invisible on the Users screen (it lists profiles), so the
// office couldn't delete it, and its email would refuse every retry. So when
// the Admin API's delete fails, the row is deleted straight from auth.users,
// which takes its identities and sessions with it. If both fail, the office
// still sees the original failure.
async function removeLogin(userId: string): Promise<void> {
  const supabase = createServiceRoleClient();
  const result = await supabase.auth.admin
    .deleteUser(userId)
    .catch((error: unknown) => ({ error }));
  if (result.error) {
    await db.execute(sql`delete from auth.users where id = ${userId}`).catch(() => undefined);
  }
}
