import { randomUUID } from "node:crypto";

import { db } from "@ori/db";
import { profiles } from "@ori/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { adminSetPassword } from "./admin-set-password";
import { OwnPasswordError, UserNotFoundError } from "./errors";
import {
  createTestCompany,
  createTestProfile,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "./test-helpers";

// The office sets a user's password and tells them what it is. These check
// the effect on the real Auth stack, not only the role guard apps/api's own
// router tests cover: the new password works, the old one doesn't, and every
// device that was signed in has to sign in again.

async function sessionCount(userId: string): Promise<number> {
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from auth.sessions where user_id = ${userId}`,
  );
  return rows[0]?.n ?? 0;
}

async function mustChangePassword(userId: string): Promise<boolean | undefined> {
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  return profile?.mustChangePassword;
}

function newPassword(): string {
  return `Office-Set-${randomUUID()}`;
}

describe("adminSetPassword", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  async function signedInTarget(options: { mustChangePassword?: boolean } = {}) {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const target = await createTestProfile({
      companyId: company.id,
      role: "customer",
      mustChangePassword: options.mustChangePassword ?? false,
    });
    cleanupFns.push(() => deleteTestUser(target.userId));
    const targetClient = await signInTestUser(target.email, target.password);
    return { target, targetClient };
  }

  it("the new password signs in, the old one stops working, and every existing login is ended", async () => {
    const { target, targetClient } = await signedInTarget();
    expect(await sessionCount(target.userId)).toBeGreaterThan(0);

    const password = newPassword();
    await adminSetPassword({ targetUserId: target.userId, actorUserId: randomUUID(), password });

    // The device that was signed in can no longer renew its login.
    expect(await sessionCount(target.userId)).toBe(0);
    const { error: refreshError } = await targetClient.auth.refreshSession();
    expect(refreshError).not.toBeNull();

    await expect(signInTestUser(target.email, target.password)).rejects.toThrow(
      /failed to sign in/,
    );
    await expect(signInTestUser(target.email, password)).resolves.toBeDefined();
  }, 30000);

  it("clears the temporary-password flag: the password the office set is the one they keep", async () => {
    const { target } = await signedInTarget({ mustChangePassword: true });

    await adminSetPassword({
      targetUserId: target.userId,
      actorUserId: randomUUID(),
      password: newPassword(),
    });

    expect(await mustChangePassword(target.userId)).toBe(false);
  }, 30000);

  // What the office does when the step after the password failed: saves the
  // same password again. That must finish the job, not be refused.
  it("setting the same password a second time succeeds", async () => {
    const { target } = await signedInTarget();
    const password = newPassword();

    await adminSetPassword({ targetUserId: target.userId, actorUserId: randomUUID(), password });
    await signInTestUser(target.email, password);
    await expect(
      adminSetPassword({ targetUserId: target.userId, actorUserId: randomUUID(), password }),
    ).resolves.toBeUndefined();

    expect(await sessionCount(target.userId)).toBe(0);
    await expect(signInTestUser(target.email, password)).resolves.toBeDefined();
  }, 30000);

  it("refuses the office user's own account and changes nothing", async () => {
    const { target } = await signedInTarget();
    const sessionsBefore = await sessionCount(target.userId);

    await expect(
      adminSetPassword({
        targetUserId: target.userId,
        actorUserId: target.userId,
        password: newPassword(),
      }),
    ).rejects.toBeInstanceOf(OwnPasswordError);

    expect(await sessionCount(target.userId)).toBe(sessionsBefore);
    await expect(signInTestUser(target.email, target.password)).resolves.toBeDefined();
  }, 30000);

  it("an account that doesn't exist is UserNotFoundError", async () => {
    await expect(
      adminSetPassword({
        targetUserId: randomUUID(),
        actorUserId: randomUUID(),
        password: newPassword(),
      }),
    ).rejects.toBeInstanceOf(UserNotFoundError);
  });
});
