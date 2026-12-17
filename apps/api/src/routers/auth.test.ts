import { randomUUID } from "node:crypto";

import {
  createTestCompany,
  createTestProfile,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "@ori/domain/auth/testing";
import { afterEach, describe, expect, it } from "vitest";

import type { Context } from "../context";
import { appRouter } from "../router";

function contextWithCaller(caller: Context["caller"]): Context {
  return { req: {} as never, res: {} as never, caller };
}

describe("auth router — role guards", () => {
  const cleanupFns: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  it("rejects an unauthenticated caller from a role-scoped procedure", async () => {
    const trpcCaller = appRouter.createCaller(contextWithCaller(null));

    await expect(
      trpcCaller.auth.adminResetPassword({ targetUserId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects a correctly-authenticated but wrong-role caller from a backoffice-only procedure", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const grower = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(grower.userId));

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: grower.userId, email: grower.email, role: "grower" }),
    );

    await expect(
      trpcCaller.auth.adminResetPassword({ targetUserId: grower.userId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows a backoffice caller through bulkCreateUsers and adminResetPassword", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    const results = await trpcCaller.auth.bulkCreateUsers({
      rows: [
        {
          email: `grower-${randomUUID()}@example.test`,
          displayName: "New Grower",
          role: "grower",
          companyId: company.id,
        },
      ],
    });

    const [firstResult] = results;
    expect(firstResult?.status).toBe("created");
    if (firstResult?.status === "created") {
      cleanupFns.push(() => deleteTestUser(firstResult.userId));
    }

    // Resetting your OWN account is refused by the procedure itself — which
    // is exactly what proves the role guard let a backoffice caller through
    // (a guard refusal would be FORBIDDEN/UNAUTHORIZED), without this test
    // sending a real WhatsApp message. The refusal happens before anything
    // is changed. The reset's own effects are covered by
    // packages/domain/src/auth/admin-reset-password.test.ts.
    await expect(
      trpcCaller.auth.adminResetPassword({ targetUserId: admin.userId }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("updateUserEmail refuses a signed-out caller and a grower", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const grower = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(grower.userId));
    const input = { targetUserId: grower.userId, email: `x-${randomUUID()}@example.test` };

    await expect(
      appRouter.createCaller(contextWithCaller(null)).auth.updateUserEmail(input),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      appRouter
        .createCaller(
          contextWithCaller({ userId: grower.userId, email: grower.email, role: "grower" }),
        )
        .auth.updateUserEmail(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a backoffice caller changes another user's email", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const target = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(target.userId));
    const newEmail = `changed-${randomUUID()}@example.test`;

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    await expect(
      trpcCaller.auth.updateUserEmail({ targetUserId: target.userId, email: newEmail }),
    ).resolves.toEqual({ ok: true, email: newEmail });
  });

  it("a taken address is CONFLICT with the Hebrew sentence", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const target = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(target.userId));

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    await expect(
      trpcCaller.auth.updateUserEmail({ targetUserId: target.userId, email: admin.email }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "כתובת האימייל כבר רשומה למשתמש אחר.",
    });
  });

  it("adminSetPassword refuses a signed-out caller and a grower", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const grower = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(grower.userId));
    const input = { targetUserId: grower.userId, password: `Taken-Over-${randomUUID()}` };

    await expect(
      appRouter.createCaller(contextWithCaller(null)).auth.adminSetPassword(input),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      appRouter
        .createCaller(
          contextWithCaller({ userId: grower.userId, email: grower.email, role: "grower" }),
        )
        .auth.adminSetPassword(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Refused before anything ran: the grower's own password still works.
    await expect(signInTestUser(grower.email, grower.password)).resolves.toBeDefined();
  });

  it("a backoffice caller sets another user's 4-digit password, and the user signs in with it", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const target = await createTestProfile({ companyId: company.id, role: "customer" });
    cleanupFns.push(() => deleteTestUser(target.userId));
    // Under Supabase's own minimum of 6: the office hands out 4-digit ones.
    const password = String(1000 + Math.floor(Math.random() * 9000));

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    await expect(
      trpcCaller.auth.adminSetPassword({ targetUserId: target.userId, password }),
    ).resolves.toEqual({ ok: true });
    await expect(signInTestUser(target.email, password)).resolves.toBeDefined();
  });

  it("adminSetPassword refuses the caller's own account and a too-short password", async () => {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const target = await createTestProfile({ companyId: company.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(target.userId));

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    await expect(
      trpcCaller.auth.adminSetPassword({
        targetUserId: admin.userId,
        password: `Own-${randomUUID()}`,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "לא ניתן לשנות כאן את הסיסמה של החשבון שלך. לשינוי הסיסמה שלך השתמש במסך קביעת הסיסמה.",
    });
    await expect(
      trpcCaller.auth.adminSetPassword({ targetUserId: target.userId, password: "123" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // Neither changed anything.
    await expect(signInTestUser(admin.email, admin.password)).resolves.toBeDefined();
    await expect(signInTestUser(target.email, target.password)).resolves.toBeDefined();
  });
  function newCustomer(companyId: string) {
    return {
      email: `new-${randomUUID()}@example.test`,
      displayName: `לקוח חדש ${randomUUID()}`,
      role: "customer" as const,
      companyId,
      phoneNumber: null,
      password: String(1000 + Math.floor(Math.random() * 9000)),
      blockedProductVarietyIds: [],
      productCategory: null,
    };
  }

  it("createUser refuses a signed-out caller, a grower and a 3-character password", async () => {
    const officeCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(officeCompany.id));
    const customerCompany = await createTestCompany(undefined, "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    const admin = await createTestProfile({ companyId: officeCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const grower = await createTestProfile({ companyId: officeCompany.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(grower.userId));
    const input = newCustomer(customerCompany.id);

    await expect(
      appRouter.createCaller(contextWithCaller(null)).auth.createUser(input),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      appRouter
        .createCaller(
          contextWithCaller({ userId: grower.userId, email: grower.email, role: "grower" }),
        )
        .auth.createUser(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      appRouter
        .createCaller(
          contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
        )
        .auth.createUser({ ...input, password: "123" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // None of them created anything.
    await expect(signInTestUser(input.email, input.password)).rejects.toThrow(/failed to sign in/);
  });

  it("a backoffice caller creates a customer who signs in with the office's password", async () => {
    const officeCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(officeCompany.id));
    const customerCompany = await createTestCompany(undefined, "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    const admin = await createTestProfile({ companyId: officeCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const input = newCustomer(customerCompany.id);

    const trpcCaller = appRouter.createCaller(
      contextWithCaller({ userId: admin.userId, email: admin.email, role: "backoffice" }),
    );

    const created = await trpcCaller.auth.createUser(input);
    cleanupFns.push(() => deleteTestUser(created.userId));
    expect(created.email).toBe(input.email);
    await expect(signInTestUser(input.email, input.password)).resolves.toBeDefined();

    // The office's own company is no customer's: refused, in Hebrew.
    await expect(
      trpcCaller.auth.createUser({ ...newCustomer(officeCompany.id) }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "יש לבחור חברה שמתאימה לתפקיד." });
  });
});
