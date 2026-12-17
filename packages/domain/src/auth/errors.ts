export class UserNotFoundError extends Error {
  constructor() {
    super("User not found.");
    this.name = "UserNotFoundError";
  }
}

// Why an admin-mediated reset was refused before anything was changed — the
// target is left exactly as it was (still signed in, password untouched, no
// link generated). apps/api's trpc-errors.ts turns each reason into the
// sentence the admin reads.
export type RecoveryLinkUndeliverableReason =
  // An admin resetting their own account through this screen would sign
  // themselves out mid-flow; their own password is changed on
  // /change-password instead.
  | "self_reset"
  // No phone number on the target's profile, so WhatsApp has nowhere to go.
  | "no_phone"
  // A phone number that isn't one WhatsApp can reach: neither Israeli nor a
  // foreign number with its country code (@ori/shared/phone).
  | "invalid_phone"
  // notification_settings.whatsapp_enabled is off — the master switch that
  // blocks every WhatsApp send.
  | "whatsapp_disabled"
  // The server has no Green API credentials for the active environment.
  | "whatsapp_not_configured"
  // Dev environment, and notification_settings.whatsapp_dev_override_phone —
  // where every dev send is redirected — is unset.
  | "dev_phone_missing";

export class RecoveryLinkUndeliverableError extends Error {
  constructor(readonly reason: RecoveryLinkUndeliverableReason) {
    super(`Recovery link cannot be delivered: ${reason}`);
    this.name = "RecoveryLinkUndeliverableError";
  }
}

// The WhatsApp send itself failed AFTER the reset was applied: the target has
// already been signed out and flagged to set a new password, so the admin
// needs to know that retrying is safe and what state the user is in.
export class RecoveryLinkSendFailedError extends Error {
  constructor(readonly detail: string) {
    super(`Recovery link could not be sent: ${detail}`);
    this.name = "RecoveryLinkSendFailedError";
  }
}

// The office tried to set its own account's password on the Users screen's
// password page. Setting a password there signs the account out everywhere,
// so the office would be signed out mid-flow. Nothing was changed. A person
// changes their own password on /change-password, which keeps them signed in.
export class OwnPasswordError extends Error {
  constructor() {
    super("Set your own password on /change-password, not through the Users screen.");
    this.name = "OwnPasswordError";
  }
}

// Supabase Auth refused the new password under the project's password rules
// (on the hosted project, set in its dashboard). `reasons` is Supabase's list:
// "length", "characters", "pwned". Nothing was changed.
export class WeakPasswordError extends Error {
  constructor(readonly reasons: string[]) {
    super(`Password refused as weak: ${reasons.join(", ") || "no reason given"}`);
    this.name = "WeakPasswordError";
  }
}

// The new password is saved, but the step after it failed: signing the user
// out everywhere and clearing their "temporary password" flag. The office
// needs to know the password already changed. Saving the same password again
// is safe and finishes the job.
export class PasswordSetNotFinishedError extends Error {
  constructor(cause: unknown) {
    super("The password was set, but ending the user's logins failed.", { cause });
    this.name = "PasswordSetNotFinishedError";
  }
}

// The new login email is already on another account — nothing was changed.
export class EmailInUseError extends Error {
  constructor() {
    super("That email address is already in use.");
    this.name = "EmailInUseError";
  }
}
