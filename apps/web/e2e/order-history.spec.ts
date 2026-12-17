import { toCreateArrangementRecordRpcArgs } from "@ori/domain/arrangement";
import {
  createTestCompany,
  createTestProfile,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "@ori/domain/auth/testing";
import { toInitiateBusinessDayRpcArgs, toUpdatePickProductPalletsRpcArgs } from "@ori/domain/lifecycle-engine";
import {
  createTestGrowerWithProduct,
  createTestOrderProductLine,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
  getPickProductLine,
} from "@ori/domain/lifecycle-engine/testing";
import { expect, test } from "@playwright/test";

import { pickSidebarDate } from "./pick-sidebar-date";

// "סידור לפי לקוח" (route /backoffice/order-history; the source app's
// "Distributor (customer orders)" screen): pick a date, see a card per
// customer with what was arranged to them — product, grower, pallets — and,
// since migration 0120, a check on each item and the office's comment on each
// customer, both written in place.
test.describe("Backoffice — סידור לפי לקוח", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  test.afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  test("a distributor picks a known date and sees each customer's arranged lines, with product, grower and pallets", async ({ page }) => {
    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const customerCompany = await createTestCompany(`לקוח בדיקה ${crypto.randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));

    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    const tradeDate = "2026-06-15";
    const initiate = await adminClient.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate }));
    if (initiate.error) throw initiate.error;
    const day = initiate.data!;
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const openShop = await adminClient.rpc("open_shop", {

      p_trading_day_id: day.id,

      p_can_see_prices: true,

    });
    if (openShop.error) throw openShop.error;

    const pick = await getDailyPickForGrower(day.id, grower.companyId);
    const pickLine = await getPickProductLine(pick!.id, grower.varietyId);
    const updatePallets = await adminClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: pickLine!.id, palletsPicked: 10 }),
    );
    if (updatePallets.error) throw updatePallets.error;

    // Ordered 6, 4 arranged: the card shows what was arranged, 4.
    const orderLine = await createTestOrderProductLine(day.id, customerCompany.id, grower.varietyId, 6);
    const createRecord = await adminClient.rpc(
      "create_arrangement_record",
      toCreateArrangementRecordRpcArgs({ dailyPickProductId: pickLine!.id, dailyOrderProductId: orderLine.id, quantityPallets: 4 }),
    );
    if (createRecord.error) throw createRecord.error;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);

    await page.goto("/backoffice/order-history");
    // The date is chosen in the sidebar's calendar — the screen has no date
    // field of its own any more (see order-history.tsx). tradeDate is also
    // the live day here, so the screen would open on it anyway; picking it
    // keeps this test about "pick a date, see that date's orders".
    await pickSidebarDate(page, tradeDate);

    await expect(page.getByRole("heading", { name: "סידור לפי לקוח", level: 1 })).toBeVisible();

    // The customer's own card: other specs may arrange on the same date, so
    // everything below is looked for inside it.
    const card = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: customerCompany.name, exact: true }) });
    await expect(card).toBeVisible();
    await expect(
      card.getByRole("cell", { name: `${grower.familyName} ${grower.varietyName}`, exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("cell", { name: grower.companyName, exact: true })).toBeVisible();
    await expect(card.getByRole("cell", { name: "4", exact: true })).toBeVisible();

    // The item's check and the customer's comment for the day (client's
    // request, 2026-12-16): no edit mode, each saved as it is made.
    const checkButton = card.getByRole("button", { name: /^סימון / });
    await expect(checkButton).toHaveAttribute("aria-pressed", "false");
    await checkButton.click();
    await expect(checkButton).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByText("סומנו 1 מתוך 1")).toBeVisible();
    const commentBox = card.getByLabel("הערה", { exact: true });
    await commentBox.fill("להעמיס ראשון");
    await commentBox.press("Enter");
    await expect(card.getByText("נשמר", { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const { data } = await adminClient
          .from("arrangement_records")
          .select("checked")
          .eq("id", createRecord.data!.id)
          .single();
        return data?.checked;
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const { data } = await adminClient
          .from("arranged_customer_comments")
          .select("comment")
          .eq("trading_day_id", day.id)
          .eq("customer_company_id", customerCompany.id)
          .maybeSingle();
        return data?.comment;
      })
      .toBe("להעמיס ראשון");

    // The search narrows the cards by customer name.
    const search = page.getByLabel("חיפוש לקוח");
    await search.fill(customerCompany.name);
    await expect(card).toBeVisible();
    await search.fill(`אין לקוח כזה ${crypto.randomUUID()}`);
    await expect(page.getByText("אין לקוח בשם הזה")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("picking a date with no trading day shows an empty state, not an error", async ({ page }) => {
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);

    await page.goto("/backoffice/order-history");
    // A date that can never have a trading day: before the first one ever
    // recorded (2025-02-11), and in the past, where the start-day dialog
    // can't create one. Nearer than the 2019-01-01 this used to type into the
    // screen's own date field, because the sidebar's calendar is stepped to
    // it one month at a time.
    await pickSidebarDate(page, "2024-12-15");
    // No trailing period: this copy is an EmptyState `title`, and titles
    // across the app are written without terminal punctuation. The string
    // here kept a period from back when the same message was a sentence,
    // which `getByText`'s substring match can never find inside the
    // period-less heading actually rendered.
    await expect(page.getByText("אין יום מסחר בתאריך זה")).toBeVisible();
  });
});
