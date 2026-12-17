import { describe, expect, it } from "vitest";

import {
  INACTIVE_ACCOUNT_LOGIN,
  resolveAuthDecision,
  type AuthDecisionInput,
} from "./require-role";

// The route guard's decision order is security-adjacent, so these pin it
// against the behaviour the old server-side requireSession()/requireRole()
// pair had. The forced password change it also used to decide was removed on
// 2026-12-18: it never sends a signed-in user to /change-password now.

const signedIn = (over: Partial<AuthDecisionInput> = {}): AuthDecisionInput => ({
  role: "backoffice",
  loading: false,
  hasUser: true,
  profile: { role: "backoffice", accountActive: true },
  ...over,
});

describe("resolveAuthDecision", () => {
  it("waits while the session is still resolving, rather than assuming signed out", () => {
    expect(resolveAuthDecision(signedIn({ loading: true, hasUser: false, profile: null }))).toEqual(
      { kind: "pending" },
    );
  });

  it("sends an unauthenticated visitor to /login", () => {
    expect(resolveAuthDecision(signedIn({ hasUser: false, profile: null }))).toEqual({
      kind: "redirect",
      to: "/login",
      signOut: false,
    });
  });

  it("treats an authenticated user with no profiles row as signed out (orphan account)", () => {
    expect(resolveAuthDecision(signedIn({ profile: null }))).toEqual({
      kind: "redirect",
      to: "/login",
      signOut: false,
    });
  });

  it("allows a matching role through", () => {
    expect(resolveAuthDecision(signedIn())).toEqual({ kind: "allow" });
  });

  it("hard signs out on a role mismatch, per the PRD access-gating rule", () => {
    expect(
      resolveAuthDecision(signedIn({ profile: { role: "customer", accountActive: true } })),
    ).toEqual({ kind: "redirect", to: "/login", signOut: true });
  });

  describe("an unroled area (/profile — the old requireSession)", () => {
    it("admits any authenticated user regardless of role", () => {
      expect(
        resolveAuthDecision(
          signedIn({ role: undefined, profile: { role: "grower", accountActive: true } }),
        ),
      ).toEqual({ kind: "allow" });
    });

    it("still requires authentication", () => {
      expect(
        resolveAuthDecision(signedIn({ role: undefined, hasUser: false, profile: null })),
      ).toEqual({ kind: "redirect", to: "/login", signOut: false });
    });
  });

  // Migration 0088: a user whose company is inactive is refused everything by
  // the database, so the guard sends them to sign-in with the reason — from every
  // area, the unroled /profile included.
  describe("a user of an inactive company", () => {
    const inactive = { accountActive: false } as const;

    it("is sent to sign-in with the reason (the sign-in page signs them out)", () => {
      expect(
        resolveAuthDecision(
          signedIn({ role: "customer", profile: { role: "customer", ...inactive } }),
        ),
      ).toEqual({
        kind: "redirect",
        to: INACTIVE_ACCOUNT_LOGIN,
        signOut: false,
      });
    });

    it("is sent away from /profile too", () => {
      expect(
        resolveAuthDecision(
          signedIn({ role: undefined, profile: { role: "grower", ...inactive } }),
        ),
      ).toEqual({
        kind: "redirect",
        to: INACTIVE_ACCOUNT_LOGIN,
        signOut: false,
      });
    });
  });
});
