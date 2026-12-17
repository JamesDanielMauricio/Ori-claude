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
// already been signed out and their old password no longer works, so the
// admin needs to know that retrying is safe and what state the user is in.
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

// The new login email is already on another account — nothing was changed.
export class EmailInUseError extends Error {
  constructor() {
    super("That email address is already in use.");
    this.name = "EmailInUseError";
  }
}

// A new user's company isn't of their role's type (a grower in a customer
// company, say), or no longer exists. Nothing was created.
export class CompanyNotForRoleError extends Error {
  constructor() {
    super("The company does not fit the user's role.");
    this.name = "CompanyNotForRoleError";
  }
}

// A new user's phone number is neither Israeli nor a foreign number with its
// country code (@ori/shared/phone). Nothing was created.
export class InvalidPhoneNumberError extends Error {
  constructor() {
    super("The phone number is not valid.");
    this.name = "InvalidPhoneNumberError";
  }
}
