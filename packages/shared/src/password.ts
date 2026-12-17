// The shortest password a person may choose for themselves (/change-password).
// Supabase Auth has a lower floor of its own (6 on the local stack,
// supabase/config.toml's minimum_password_length), so this is the rule people
// actually meet there.
export const MIN_PASSWORD_LENGTH = 8;

// The shortest password the office may set for someone (the Users screen's
// password page): 4, so it can hand out short ones such as the last 4 digits
// of the person's phone (owner, 2026-12-18). That is under Supabase Auth's own
// floor, so the page saves the password straight into the database
// (packages/domain/src/auth/admin-set-password.ts).
export const MIN_OFFICE_PASSWORD_LENGTH = 4;

// The longest password that can ever sign in: Supabase Auth hashes with
// bcrypt, which reads no more than 72 bytes (a Hebrew letter takes two).
export const MAX_PASSWORD_BYTES = 72;

export function passwordFitsBcrypt(password: string): boolean {
  return new TextEncoder().encode(password).length <= MAX_PASSWORD_BYTES;
}
