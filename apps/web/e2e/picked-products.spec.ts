import {
  createTestCompany,
  createTestProfile,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "@ori/domain/auth/testing";
import {
  initiateBusinessDayInputSchema,
  openShopInputSchema,
  toInitiateBusinessDayRpcArgs,
  toOpenShopRpcArgs,
  toUpdatePickProductPalletsRpcArgs,
  updatePickProductPalletsInputSchema,
} from "@ori/domain/lifecycle-engine";
import {
  createTestGrowerWithProduct,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
  getPickProductLine,
} from "@ori/domain/lifecycle-engine/testing";
import { expect, test } from "@playwright/test";

// מוצרים שנקטפו: the "משטחים במלאי" number is plain text. Pressing it opens
// nothing, not even for a product only one grower supplies (it used to open
// the quick stock popup of סידור לפי מוצרים; the owner removed that on
// 2026-12-09).
test.describe("Backoffice — picked products stock number", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  test.afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  test("the stock number opens no popup", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    // The only grower of its product: the case that used to get the popup.
    const solo = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(solo));

    const initiate = await adminClient.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs(
        initiateBusinessDayInputSchema.parse({ tradeDate: new Date().toISOString().slice(0, 10) }),
      ),
    );
    if (initiate.error) throw initiate.error;
    const dayId = initiate.data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));
    const openShop = await adminClient.rpc(
      "open_shop",
      toOpenShopRpcArgs(openShopInputSchema.parse({ tradingDayId: dayId, canSeePrices: true })),
    );
    if (openShop.error) throw openShop.error;

    const dailyPick = await getDailyPickForGrower(dayId, solo.companyId);
    const line = await getPickProductLine(dailyPick!.id, solo.varietyId);
    const update = await adminClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs(
        updatePickProductPalletsInputSchema.parse({
          dailyPickProductId: line!.id,
          palletsPicked: 10,
        }),
      ),
    );
    if (update.error) throw update.error;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);
    await page.goto("/backoffice/picked-products");

    // The table opens with every family collapsed; searching by the variety
    // name opens the match.
    await page.getByPlaceholder("חיפוש מוצר, זן או משפחה").fill(solo.varietyName);
    const soloRow = page.locator("tr").filter({ hasText: solo.varietyName });
    await expect(soloRow).toContainText("10");
    await expect(soloRow.getByRole("button", { name: /^עדכון מלאי/ })).toHaveCount(0);

    await soloRow.getByText("10", { exact: true }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });
});
