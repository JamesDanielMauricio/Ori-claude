import { MIN_PASSWORD_LENGTH } from "@ori/shared/password";
import { resolveHomeRoute } from "@ori/shared/roles";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { AuthCard } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/auth/password-input";
import { FormField } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    // Covers both cases this page serves: a reset link (the session comes
    // from a Supabase recovery-link exchange, detected automatically on load)
    // and a voluntary change from an already signed-in session.
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) {
        navigate("/login");
        return;
      }
      setCheckingSession(false);
    });
  }, [navigate]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const supabase = createClient();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      navigate("/login");
      return;
    }

    // No "current password" re-entry — possession of a valid session (via
    // ordinary sign-in or a Supabase recovery link) is the authorization.
    // This also closes the PRD's documented bug where the equivalent field
    // was present but never actually checked.
    const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
    if (updateError) {
      setError(updateError.message);
      setIsSubmitting(false);
      return;
    }

    // Where to go next: the user's own home screen. Their own row, readable
    // through the "profiles_select_own" RLS policy.
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("user_id", userData.user.id)
      .single();

    if (profileError || !profile) {
      setError("הסיסמה עודכנה, אך משהו השתבש בסיום התהליך. נסה להתחבר מחדש.");
      setIsSubmitting(false);
      return;
    }

    navigate(resolveHomeRoute(profile.role));
  }

  if (checkingSession) {
    return null;
  }

  return (
    <AuthCard
      title="קביעת סיסמה חדשה"
      subtitle={`לפחות ${MIN_PASSWORD_LENGTH} תווים. לאחר השמירה תועבר ישירות למסך הבית שלך.`}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormField label="סיסמה חדשה" htmlFor="newPassword">
          <PasswordInput
            id="newPassword"
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
          />
        </FormField>

        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? "שומר…" : "שמור סיסמה חדשה"}
        </Button>
      </form>
    </AuthCard>
  );
}
