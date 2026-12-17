import { MAX_PASSWORD_BYTES, MIN_OFFICE_PASSWORD_LENGTH } from "@ori/shared/password";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";

import { FormField, inputClassName } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth-context";
import { referenceDataQueries } from "@/lib/queries/reference-data";
import { trpc } from "@/lib/trpc-client";

// Last four digits of a phone as typed on the profile — enough to confirm
// it's the right person without printing the whole number on screen.
function lastFourDigits(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

function Spinner() {
  return (
    <span
      aria-hidden
      className="animate-spin-loop h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent"
    />
  );
}

// Outcome banners get an icon and a tinted rule, matching the toast
// vocabulary. Success text is built from what the server reports it did.
function SuccessBanner({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 rounded-lg bg-accent-soft px-4 py-3 text-sm text-accent ring-1 ring-inset ring-accent/20">
      <Icon name="checkCircle" className="mt-px h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function ErrorBanner({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2.5 rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger ring-1 ring-inset ring-danger/20"
    >
      <Icon name="alertCircle" className="mt-px h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

// The office's password page for one user, with two ways to change it. Either
// way the user is signed out of every device:
//   - set a new password here and tell the user what it is
//     (packages/domain/src/auth/admin-set-password.ts). Works without WhatsApp;
//   - send the user a one-time link on WhatsApp, to the phone on their own
//     profile, to choose a password themselves
//     (packages/domain/src/auth/admin-reset-password.ts). The link itself is
//     never shown here.
export default function UserPasswordPage() {
  const { user } = useAuth();
  const [targetUserId, setTargetUserId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const queryClient = useQueryClient();
  // Both change the Users table's סיסמה column: a link turns "ממתין לשינוי" on, a
  // password set here turns it off. Not mounted here, so this only marks it stale.
  const invalidateUsers = () => {
    void queryClient.invalidateQueries({ queryKey: referenceDataQueries.users().queryKey });
  };
  const setPassword = trpc.auth.adminSetPassword.useMutation({ onSuccess: invalidateUsers });
  const resetPassword = trpc.auth.adminResetPassword.useMutation({ onSuccess: invalidateUsers });

  // Readable by backoffice through the "profiles_select_backoffice" policy.
  // The contact-person picker's directory: the same columns, so one entry.
  const usersQuery = useQuery(referenceDataQueries.contactPersonProfiles());
  // Shown beside the chosen user so two people with the same name can be
  // told apart. Optional: both actions work without it.
  const emailsQuery = trpc.auth.listUserEmails.useQuery();

  // The signed-in office user is left out: changing your own password here
  // would sign you out mid-flow, and the server refuses it anyway. Your own
  // password is changed on /change-password.
  const options = useMemo(
    () => [
      { value: "", label: "בחר משתמש", disabled: true },
      ...(usersQuery.data ?? [])
        .filter((row) => row.user_id !== user?.id)
        .map((row) => ({
          value: row.user_id,
          label: row.companies?.name ? `${row.display_name} — ${row.companies.name}` : row.display_name,
        })),
    ],
    [usersQuery.data, user?.id],
  );

  const selected = usersQuery.data?.find((row) => row.user_id === targetUserId) ?? null;
  const selectedDigits = lastFourDigits(selected?.phone_number ?? null);
  const passwordLongEnough = newPassword.length >= MIN_OFFICE_PASSWORD_LENGTH;

  function handleSelect(next: string) {
    setTargetUserId(next);
    // A result belongs to the user it was for — don't leave it on screen
    // under a different name. Nor a password typed for someone else.
    setNewPassword("");
    setPassword.reset();
    resetPassword.reset();
  }

  function handlePasswordInput(next: string) {
    setNewPassword(next);
    // "Saved" describes the password that was saved, not this one.
    setPassword.reset();
  }

  function handleSetPassword(event: FormEvent) {
    event.preventDefault();
    if (!selected || !passwordLongEnough) return;
    setPassword.mutate({ targetUserId: selected.user_id, password: newPassword });
  }

  function handleSendLink(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    resetPassword.mutate({ targetUserId: selected.user_id });
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="שינוי סיסמה למשתמש"
        subtitle="בחר משתמש, ואז קבע לו סיסמה חדשה ומסור לו אותה, או שלח לו ב-WhatsApp קישור לקביעת סיסמה. בשתי הדרכים המשתמש מנותק מכל המכשירים שבהם הוא מחובר."
      />

      {usersQuery.isLoading ? (
        <Card className="max-w-md">
          <Skeleton className="h-24 w-full" />
        </Card>
      ) : usersQuery.isError && usersQuery.data === undefined ? (
        <Card className="max-w-md">
          <QueryError
            what="רשימת המשתמשים"
            onRetry={() => void usersQuery.refetch()}
            retrying={usersQuery.isFetching}
          />
        </Card>
      ) : (
        <>
          <Card className="max-w-md">
            <div className="flex flex-col gap-2">
              <FormField label="משתמש" htmlFor="targetUser">
                <Select
                  id="targetUser"
                  aria-label="משתמש"
                  className="w-full"
                  value={targetUserId}
                  onChange={handleSelect}
                  options={options}
                />
              </FormField>
              {selected && emailsQuery.data?.[selected.user_id] && (
                <p className="text-sm text-ink-muted" dir="ltr">
                  {emailsQuery.data[selected.user_id]}
                </p>
              )}
            </div>
          </Card>

          <Card title="קביעת סיסמה חדשה" className="max-w-md">
            <form onSubmit={handleSetPassword} className="flex flex-col gap-4">
              <FormField label="סיסמה חדשה" htmlFor="newPassword">
                {/* Shown as typed, not masked: the office has to read it to
                    pass it on, and a typo here would lock the user out. A
                    plain text box also keeps the browser from offering to
                    save it as the office user's own password for this site. */}
                <input
                  id="newPassword"
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={MAX_PASSWORD_BYTES}
                  className={`${inputClassName} w-full text-left`}
                  disabled={!selected}
                  value={newPassword}
                  onChange={(event) => handlePasswordInput(event.target.value)}
                />
              </FormField>
              <p className="text-sm text-ink-muted">
                לפחות {MIN_OFFICE_PASSWORD_LENGTH} תווים. מהשמירה והלאה המשתמש נכנס עם הסיסמה הזו בלבד.
              </p>

              <Button
                type="submit"
                disabled={setPassword.isPending || !selected || !passwordLongEnough}
                className="self-start"
              >
                {setPassword.isPending && <Spinner />}
                {setPassword.isPending ? "שומר…" : "שמור סיסמה"}
              </Button>

              {setPassword.isSuccess && selected && (
                <SuccessBanner>
                  הסיסמה של {selected.display_name} נשמרה. המשתמש נותק מכל המכשירים, ומעכשיו נכנס
                  עם הסיסמה החדשה.
                </SuccessBanner>
              )}
              {setPassword.isError && <ErrorBanner>{setPassword.error.message}</ErrorBanner>}
            </form>
          </Card>

          <Card title="שליחת קישור ב-WhatsApp" className="max-w-md">
            <form onSubmit={handleSendLink} className="flex flex-col gap-4">
              <p className="text-sm text-ink-muted">
                שולח למשתמש ב-WhatsApp, למספר הטלפון שבפרופיל שלו, קישור חד-פעמי לקביעת סיסמה חדשה,
                התקף לשעה. הקישור לא מוצג כאן. הסיסמה הקודמת שלו מפסיקה לעבוד, והכניסה הבאה שלו היא
                דרך הקישור.
              </p>

              {selected &&
                (selectedDigits ? (
                  <p className="text-sm text-ink-muted">
                    הקישור יישלח ב-WhatsApp למספר המסתיים ב-
                    <span dir="ltr" className="font-semibold text-ink">
                      {selectedDigits}
                    </span>
                    .
                  </p>
                ) : (
                  <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-sm text-warning ring-1 ring-inset ring-warning/20">
                    <Icon name="alertCircle" className="mt-px h-4 w-4 shrink-0" />
                    למשתמש אין מספר טלפון בפרופיל, ולכן אי אפשר לשלוח לו את הקישור. הוסף מספר במסך
                    המשתמשים, או קבע לו סיסמה חדשה למעלה.
                  </p>
                ))}

              <Button
                type="submit"
                variant="secondary"
                disabled={resetPassword.isPending || !selected || !selectedDigits}
                className="self-start"
              >
                {resetPassword.isPending && <Spinner />}
                {resetPassword.isPending ? "שולח…" : "שלח קישור לאיפוס"}
              </Button>

              {resetPassword.isSuccess &&
                (resetPassword.data.devRedirected ? (
                  <p className="flex items-start gap-2.5 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning ring-1 ring-inset ring-warning/20">
                    <Icon name="alertCircle" className="mt-px h-4 w-4 shrink-0" />
                    <span>
                      המערכת במצב פיתוח: הקישור נשלח למספר הבדיקה (המסתיים ב-
                      <span dir="ltr">{resetPassword.data.lastDigits}</span>) ולא למשתמש. המשתמש
                      נותק והסיסמה הקודמת שלו כבר לא פעילה.
                    </span>
                  </p>
                ) : (
                  <SuccessBanner>
                    הקישור נשלח ב-WhatsApp למספר המסתיים ב-
                    <span dir="ltr">{resetPassword.data.lastDigits}</span>. המשתמש נותק מכל המכשירים
                    והסיסמה הקודמת שלו כבר לא פעילה.
                  </SuccessBanner>
                ))}
              {resetPassword.isError && <ErrorBanner>{resetPassword.error.message}</ErrorBanner>}
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
