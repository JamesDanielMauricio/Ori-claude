import { db } from "@ori/db";
import { profiles } from "@ori/db/schema";
import { eq, sql } from "drizzle-orm";

import {
  OwnPasswordError,
  PasswordSetNotFinishedError,
  UserNotFoundError,
  WeakPasswordError,
} from "./errors";
import { createServiceRoleClient } from "./supabase-clients";

export interface AdminSetPasswordInput {
  targetUserId: string;
  // The office user doing it. Their own account is refused (OwnPasswordError).
  actorUserId: string;
  password: string;
}

// The office sets a user's password itself and tells them what it is: the
// Users screen's password page, beside the WhatsApp reset link
// (admin-reset-password.ts). For when the link can't reach the person, or the
// office would rather just give them a password.
//
// In order:
//   1. Supabase Auth sets the password (Admin API, service-role key). A
//      password it refuses changes nothing.
//   2. Every existing login of the user is ended, and their "temporary
//      password" flag is cleared: the password the office chose is the one
//      they use, so their next sign-in goes straight in. If only this step
//      fails, the office is told the password already changed, and saving it
//      again is safe.
//
// SECURITY: ALLOWS only a backoffice user (apps/api's auth.adminSetPassword
// checks that before calling this) to set another account's password. That
// hands the office nothing new: it could already take an account over by
// changing its phone number and sending a reset link there. PROTECTS AGAINST
// anyone else (a grower, a customer, a signed-out caller) setting a password
// on someone's account. The service-role key below bypasses every access
// rule, so the API check is what stops them.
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

  const [target] = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(eq(profiles.userId, targetUserId))
    .limit(1);
  if (!target) {
    throw new UserNotFoundError();
  }

  const supabase = createServiceRoleClient();
  const { error } = await supabase.auth.admin.updateUserById(targetUserId, { password });
  // "same_password": the account already has exactly this password, which is
  // what was asked for. Happens when the office saves again after step 2
  // failed, so it carries on to step 2 rather than refusing.
  if (error && error.code !== "same_password") {
    if (error.status === 404) {
      throw new UserNotFoundError();
    }
    // supabase-js's AuthWeakPasswordError: its `reasons` say what failed.
    if (error.code === "weak_password") {
      throw new WeakPasswordError(
        "reasons" in error && Array.isArray(error.reasons) ? error.reasons.map(String) : [],
      );
    }
    throw new Error(`Failed to set the password: ${error.message}`);
  }

  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from auth.sessions where user_id = ${targetUserId}`);
      await tx
        .update(profiles)
        .set({ mustChangePassword: false, updatedAt: new Date() })
        .where(eq(profiles.userId, targetUserId));
    });
  } catch (cause) {
    throw new PasswordSetNotFinishedError(cause);
  }
}
