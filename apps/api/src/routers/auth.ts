import {
  adminCreateUser,
  adminResetPassword,
  adminSetPassword,
  bulkCreateUsers,
  createWhatsAppRecoveryDelivery,
  deleteUser,
  listUserEmails,
  updateUserEmail,
} from "@ori/domain/auth";
import { produceCategorySchema } from "@ori/domain/reference-data";
import { emailSchema } from "@ori/shared/email";
import { MIN_OFFICE_PASSWORD_LENGTH, passwordFitsBcrypt } from "@ori/shared/password";
import { userRoleSchema } from "@ori/shared/roles";
import { z } from "zod";

import { backofficeProcedure, router } from "../trpc";
import { toTRPCError } from "../trpc-errors";

// Where a reset or bulk-import link lands after Supabase verifies it:
// /change-password on the site the admin is using, taken from the request's
// Origin header — the same page the self-service reset (reset-password.tsx)
// sends people to. The link is what brings them there: nobody is sent to
// /change-password after signing in (forced change removed 2026-12-18).
//
// SECURITY: this only chooses a redirect target, and Supabase itself ignores
// any target not on the project's redirect allow-list (falling back to the
// Site URL), so a forged Origin can't send the link's session anywhere
// unapproved. Anything that isn't a plain http(s) origin is dropped here
// rather than passed along.
function changePasswordUrl(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:"
      ? `${url.origin}/change-password`
      : undefined;
  } catch {
    return undefined;
  }
}

// Everything else (sign-in, sign-out, session, password change,
// self-service reset) is pure supabase-js calls made directly from
// apps/web — no API round-trip needed, since Supabase IS the identity
// provider. This router only holds the two operations that require the
// service-role key (bypassing Row Level Security) and therefore must run
// in a trusted server context — see docs/ARCHITECTURE.md and
// packages/domain/src/auth/supabase-clients.ts.
export const authRouter = router({
  bulkCreateUsers: backofficeProcedure
    .input(
      z.object({
        rows: z
          .array(
            z.object({
              email: z.string().email(),
              displayName: z.string().min(1),
              role: userRoleSchema,
              companyId: z.string().uuid(),
            }),
          )
          .min(1)
          .max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await bulkCreateUsers({
          rows: input.rows,
          redirectTo: changePasswordUrl(ctx.req?.headers?.origin),
        });
      } catch (error) {
        throw toTRPCError(error);
      }
    }),

  // The Users screen's "משתמש חדש" row: one person, with the password the
  // office typed, created on the Users screen itself as in Bubble (see
  // packages/domain/src/auth/admin-create-user.ts). They sign in with it at
  // once and aren't asked to change it.
  // Allows: a signed-in backoffice user only, for any role.
  // Protects against: anyone else creating an account, an office account for
  // themselves above all. `backofficeProcedure` rejects them before the
  // service-role call runs.
  createUser: backofficeProcedure
    .input(
      z.object({
        email: emailSchema,
        displayName: z.string().trim().min(1),
        role: userRoleSchema,
        companyId: z.string().uuid(),
        phoneNumber: z.string().max(50).nullable(),
        password: z.string().min(MIN_OFFICE_PASSWORD_LENGTH).refine(passwordFitsBcrypt),
        blockedProductVarietyIds: z.array(z.string().uuid()).max(5000),
        productCategory: produceCategorySchema.nullable(),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        return await adminCreateUser(input);
      } catch (error) {
        throw toTRPCError(error);
      }
    }),

  // Sends the target a one-time recovery link on WhatsApp, to the phone on
  // their own profile, and signs them out everywhere — see
  // packages/domain/src/auth/admin-reset-password.ts. The admin gets back
  // only whether it went out and the number's last four digits.
  adminResetPassword: backofficeProcedure
    .input(z.object({ targetUserId: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      try {
        const receipt = await adminResetPassword({
          targetUserId: input.targetUserId,
          actorUserId: ctx.caller.userId,
          delivery: createWhatsAppRecoveryDelivery(),
          redirectTo: changePasswordUrl(ctx.req?.headers?.origin),
        });
        return {
          ok: true as const,
          lastDigits: receipt.lastDigits,
          devRedirected: receipt.devRedirected,
        };
      } catch (error) {
        throw toTRPCError(error);
      }
    }),

  // The office sets a user's password itself and tells them what it is: no
  // WhatsApp needed, and as short as 4 characters (the last 4 digits of their
  // phone, say). Signs the user out everywhere; see
  // packages/domain/src/auth/admin-set-password.ts.
  // Allows: a signed-in backoffice user only, for any account but their own.
  // Protects against: anyone else setting a password on someone's account.
  // `backofficeProcedure` rejects them before the database write runs.
  adminSetPassword: backofficeProcedure
    .input(
      z.object({
        targetUserId: z.string().uuid(),
        password: z.string().min(MIN_OFFICE_PASSWORD_LENGTH).refine(passwordFitsBcrypt),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      try {
        await adminSetPassword({
          targetUserId: input.targetUserId,
          actorUserId: ctx.caller.userId,
          password: input.password,
        });
        return { ok: true as const };
      } catch (error) {
        throw toTRPCError(error);
      }
    }),

  // The Users screen's email column — `auth.users.email` isn't reachable
  // from the browser's own Supabase client (PostgREST exposes `public`
  // only), so the screen reads it here and joins it onto the profiles rows
  // it already has. Read-only: changing a login email is an auth operation,
  // not a profile edit.
  listUserEmails: backofficeProcedure.query(async () => {
    try {
      return await listUserEmails();
    } catch (error) {
      throw toTRPCError(error);
    }
  }),

  // Changes a user's login email. Allows: a signed-in backoffice user only.
  // Protects against: anyone else (a grower, a customer, a signed-out caller)
  // changing who can log in as whom — taking over an account by pointing its
  // email at themselves. `backofficeProcedure` rejects them BEFORE the
  // service-role call in updateUserEmail runs, because that key bypasses
  // every access rule.
  updateUserEmail: backofficeProcedure
    .input(z.object({ targetUserId: z.string().uuid(), email: emailSchema }))
    .mutation(async ({ input }) => {
      try {
        const { email } = await updateUserEmail({
          targetUserId: input.targetUserId,
          email: input.email,
        });
        return { ok: true as const, email };
      } catch (error) {
        throw toTRPCError(error);
      }
    }),

  // The Users screen's delete action — needs the service-role Admin API to
  // remove the `auth.users` identity itself, which RLS can't reach (see
  // packages/domain/src/auth/delete-user.ts).
  deleteUser: backofficeProcedure
    .input(z.object({ targetUserId: z.string().uuid() }))
    .mutation(async ({ input }) => {
      try {
        await deleteUser({ targetUserId: input.targetUserId });
        return { ok: true as const };
      } catch (error) {
        throw toTRPCError(error);
      }
    }),
});
