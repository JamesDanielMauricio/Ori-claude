// The shortest password Ori accepts: the rule for a person choosing their own
// (/change-password) and for the office setting one for someone (the Users
// screen's password page). Supabase Auth has a lower floor of its own (6 on
// the local stack, supabase/config.toml's minimum_password_length), so this
// is the rule people actually meet.
export const MIN_PASSWORD_LENGTH = 8;

// The longest Supabase Auth takes: it hashes with bcrypt, which reads no
// more than 72 bytes, and refuses a longer password.
export const MAX_PASSWORD_LENGTH = 72;
