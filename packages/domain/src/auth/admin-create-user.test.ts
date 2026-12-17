import { randomUUID } from "node:crypto";

import { db } from "@ori/db";
import { profileBlockedProducts, profiles } from "@ori/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import {
  createTestCustomerCompany,
  createTestGrowerCompany,
  createTestProductFamily,
  createTestProductVariety,
  deleteTestCompany as deleteReferenceCompany,
  deleteTestProductFamily,
  deleteTestProductVariety,
} from "../reference-data/test-helpers";
import { adminCreateUser, type AdminCreateUserInput } from "./admin-create-user";
import { CompanyNotForRoleError, EmailInUseError, InvalidPhoneNumberError } from "./errors";
import { createTestProfile, deleteTestUser, runCleanup, signInTestUser } from "./test-helpers";

// The Users screen's "משתמש חדש" row, against the real Auth stack: the person
// signs in at once with the password the office typed, and every refusal
// leaves no login behind.

async function loginIdsFor(email: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(
    sql`select id from auth.users where lower(email) = ${email.trim().toLowerCase()}`,
  );
  return rows.map((row) => row.id);
}

function fourDigits(): string {
  return String(1000 + Math.floor(Math.random() * 9000));
}

describe("adminCreateUser", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  async function growerCompany() {
    const company = await createTestGrowerCompany();
    cleanupFns.push(() => deleteReferenceCompany(company.id));
    return company;
  }

  function newUser(
    values: Partial<AdminCreateUserInput> & { companyId: string },
  ): AdminCreateUserInput {
    return {
      email: `new-${randomUUID()}@example.test`,
      displayName: `משתמש חדש ${randomUUID()}`,
      role: "grower",
      phoneNumber: null,
      password: fourDigits(),
      blockedProductVarietyIds: [],
      productCategory: null,
      ...values,
    };
  }

  async function create(values: AdminCreateUserInput) {
    const created = await adminCreateUser(values);
    cleanupFns.push(() => deleteTestUser(created.userId));
    return created;
  }

  it("creates a grower who signs in at once with the office's 4-digit password", async () => {
    const company = await growerCompany();
    const family = await createTestProductFamily();
    cleanupFns.push(() => deleteTestProductFamily(family.id));
    const variety = await createTestProductVariety({ familyId: family.id });
    cleanupFns.push(() => deleteTestProductVariety(variety.id));

    const values = newUser({
      companyId: company.id,
      email: `  New-${randomUUID()}@Example.test `,
      displayName: "  מגדל חדש  ",
      phoneNumber: "050-123-4567",
      blockedProductVarietyIds: [variety.id, variety.id],
      // Only a customer's category is kept.
      productCategory: "fruit",
    });
    const created = await create(values);

    expect(created.email).toBe(values.email.trim().toLowerCase());
    await expect(signInTestUser(created.email, values.password)).resolves.toBeDefined();

    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, created.userId));
    expect(profile).toMatchObject({
      companyId: company.id,
      role: "grower",
      displayName: "מגדל חדש",
      phoneNumber: "0501234567",
      mustChangePassword: false,
      productCategory: null,
    });
    const blocked = await db
      .select()
      .from(profileBlockedProducts)
      .where(eq(profileBlockedProducts.userId, created.userId));
    expect(blocked.map((row) => row.productVarietyId)).toEqual([variety.id]);
  }, 30000);

  it("keeps a customer's category", async () => {
    const company = await createTestCustomerCompany();
    cleanupFns.push(() => deleteReferenceCompany(company.id));

    const created = await create(
      newUser({ companyId: company.id, role: "customer", productCategory: "vegetable" }),
    );

    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, created.userId));
    expect(profile?.productCategory).toBe("vegetable");
  }, 30000);

  it("refuses a company of another type, a bad phone and a taken email, and creates no login", async () => {
    const growers = await growerCompany();
    const customers = await createTestCustomerCompany();
    cleanupFns.push(() => deleteReferenceCompany(customers.id));

    const growerInCustomerCompany = newUser({ companyId: customers.id, role: "grower" });
    await expect(adminCreateUser(growerInCustomerCompany)).rejects.toBeInstanceOf(
      CompanyNotForRoleError,
    );
    expect(await loginIdsFor(growerInCustomerCompany.email)).toEqual([]);

    const unknownCompany = newUser({ companyId: randomUUID() });
    await expect(adminCreateUser(unknownCompany)).rejects.toBeInstanceOf(CompanyNotForRoleError);
    expect(await loginIdsFor(unknownCompany.email)).toEqual([]);

    const badPhone = newUser({ companyId: growers.id, phoneNumber: "12" });
    await expect(adminCreateUser(badPhone)).rejects.toBeInstanceOf(InvalidPhoneNumberError);
    expect(await loginIdsFor(badPhone.email)).toEqual([]);

    const existing = await createTestProfile({ companyId: growers.id, role: "grower" });
    cleanupFns.push(() => deleteTestUser(existing.userId));
    await expect(
      adminCreateUser(newUser({ companyId: growers.id, email: existing.email.toUpperCase() })),
    ).rejects.toBeInstanceOf(EmailInUseError);
    // The account that has the address is untouched.
    expect(await loginIdsFor(existing.email)).toEqual([existing.userId]);
    await expect(signInTestUser(existing.email, existing.password)).resolves.toBeDefined();
  }, 30000);

  it("takes the login back when the profile can't be saved, so the email stays free", async () => {
    const company = await growerCompany();
    // A blocked product that doesn't exist fails the profile step.
    const values = newUser({ companyId: company.id, blockedProductVarietyIds: [randomUUID()] });

    await expect(adminCreateUser(values)).rejects.toThrow();
    expect(await loginIdsFor(values.email)).toEqual([]);
  }, 30000);
});
