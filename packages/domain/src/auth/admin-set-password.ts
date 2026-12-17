import { db } from "@ori/db";
import { profiles } from "@ori/db/schema";
import { eq, sql } from "drizzle-orm";

import { OwnPasswordError, UserNotFoundError } from "./errors";

export interface AdminSetPasswordInput {
  targetUserId: string;
  // The office user doing it. Their own account is refused (OwnPasswordError).
  actorUserId: string;
  password: string;
}

// The office sets a user's password itself and tells them what it is: the
// Users screen's password page, beside the WhatsApp reset link
// (admin-reset-password.ts). For when the link can't reach the person, or the
// office would rather just give them a password, such as the last 4 digits of
// their phone (owner, 2026-12-18; see @ori/shared/password).
//
// One transaction: the password is replaced, every existing login of the user
// is ended, and their "temporary password" flag is cleared, so their next
// sign-in goes straight in with the password the office chose. Either all of
// it happens or none of it does.
//
// The password is written as a bcrypt hash straight into auth.users, the
// statement the Bubble import used to set every login's password
// (packages/db/scripts/import-from-bubble.ts), not through Supabase's Admin
// API: that API refuses anything under its own minimum (6 characters), and
// the office hands out 4-digit ones. Supabase Auth checks a sign-in against
// the hash whichever way it was written.
//
// SECURITY: ALLOWS only a backoffice user (apps/api's auth.adminSetPassword
// checks that before calling this) to set another account's password,
// including a short one. That hands the office nothing new: it could already
// take an account over by changing its phone number and sending a reset link
// there. PROTECTS AGAINST anyone else (a grower, a customer, a signed-out
// caller) setting a password on someone's account. This runs over apps/api's
// own database connection (the owner role), which bypasses every access rule,
// so the API check is what stops them.
//
// SECURITY: the password reaches the database as a bound parameter, never
// spliced into the SQL text, and only its bcrypt hash is stored.
//
// SECURITY: deleting the user's auth.sessions rows ends every login, as in
// admin-reset-password.ts (see there for why that is "signed out
// everywhere"). This ALLOWS the office to cut off whoever is signed in with
// the old password, such as a lost or shared phone. It PROTECTS AGAINST that
// device staying signed in after the office changed the password to lock it out.
export async function adminSetPassword({
  targetUserId,
  actorUserId,
  password,
}: AdminSetPasswordInput): Promise<void> {
  if (targetUserId === actorUserId) {
    throw new OwnPasswordError();
  }

  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.userId, targetUserId))
      .limit(1);
    if (!target) {
      throw new UserNotFoundError();
    }

    const updated = await tx.execute(sql`
      update auth.users
      set encrypted_password = extensions.crypt(${password}, extensions.gen_salt('bf', 10)),
          updated_at = now()
      where id = ${targetUserId}
      returning id`);
    if (updated.length === 0) {
      throw new UserNotFoundError();
    }

    await tx.execute(sql`delete from auth.sessions where user_id = ${targetUserId}`);
    await tx
      .update(profiles)
      .set({ mustChangePassword: false, updatedAt: new Date() })
      .where(eq(profiles.userId, targetUserId));
  });
}
