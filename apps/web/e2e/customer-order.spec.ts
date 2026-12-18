import { db } from "@ori/db";
import { growerProducts } from "@ori/db/schema";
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
import { createTestProductVariety, deleteTestProductVariety } from "@ori/domain/reference-data/testing";
import { expect, test } from "@playwright/test";


// Drives the customer's browse/order/history screens end to end. The
// trading day, shop, and grower supply are all bootstrapped headlessly via
// the real lifecycle/grower RPCs (initiate_business_day, open_shop,
// update_pick_product_pallets) — there is no backoffice UI for opening a
// day yet, matching the same convention grower-picks.spec.ts and
// distributor-grower.spec.ts already use. This is also what sets up the
// "mixed family" scenario for real: a second variety in the same family
// is added to the grower's in-season list directly (no UI for that
// specific step either) but deliberately left at zero supply, so it's
// the live orderable-catalog computation — not a fixture shortcut — that
// decides it should stay hidden while its sibling variety and their
// shared family both show.
test.describe("Customer — order + history", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  test.afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  // Longer than the 30s default: this walks the whole customer journey —
  // browse, comment, submit, reload, history, back into the order — and every
  // one of those steps re-renders a catalog that, since the seed grew to
  // ~600 varieties, is a genuinely large list. The extra budget is for the
  // rendering, not for hiding a hang; each individual assertion keeps its own
  // (much shorter) expect timeout.
  test("browse (mixed family), add to cart, comment, submit, and see it in history", async ({ page }) => {
    test.slow();
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const growerUser = await createTestProfile({ companyId: grower.companyId, role: "grower" });
    cleanupFns.push(() => deleteTestUser(growerUser.userId));

    // A second variety in the SAME family as the grower's first product —
    // added to the grower's in-season list but never picked, so it has no
    // picking at all. This is what makes the family "mixed": one variety
    // with real supply, one without.
    //
    // It also carries an overbooking allowance of 3, which used to be enough
    // on its own to list it (0 picked + 0 leftover + 3 overbooking > 0
    // ordered, migration 0018's formula) and let customers order it. The shop
    // shows only products that have picking, so it must stay hidden anyway.
    const depletedVariety = await createTestProductVariety({
      familyId: grower.familyId,
      noOverbooking: 3,
    });
    cleanupFns.push(() => deleteTestProductVariety(depletedVariety.id));
    await db.insert(growerProducts).values({ companyId: grower.companyId, productVarietyId: depletedVariety.id });

    const customerCompany = await createTestCompany("לקוח בדיקה", "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    const customerUser = await createTestProfile({ companyId: customerCompany.id, role: "customer" });
    cleanupFns.push(() => deleteTestUser(customerUser.userId));

    const tradeDate = new Date().toISOString().slice(0, 10);
    const initiate = await adminClient.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs(initiateBusinessDayInputSchema.parse({ tradeDate })),
    );
    if (initiate.error) throw initiate.error;
    const dayId = initiate.data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));

    const openShop = await adminClient.rpc(
      "open_shop",
      toOpenShopRpcArgs(openShopInputSchema.parse({ tradingDayId: dayId, canSeePrices: true })),
    );
    if (openShop.error) throw openShop.error;

    // The grower picks 10 pallets of their first variety; the second
    // (depletedVariety) is left untouched at its bootstrap default of 0.
    const growerClient = await signInTestUser(growerUser.email, growerUser.password);
    const pick = await getDailyPickForGrower(dayId, grower.companyId);
    const line = await getPickProductLine(pick!.id, grower.varietyId);
    const pickUpdate = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs(
        updatePickProductPalletsInputSchema.parse({ dailyPickProductId: line!.id, palletsPicked: 10 }),
      ),
    );
    if (pickUpdate.error) throw pickUpdate.error;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(customerUser.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(customerUser.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/customer\/order$/);

    // Mixed family: this fixture's family holds two varieties, and the
    // depleted one (no picking — overbooking allowance or not — and not in
    // this customer's cart) must not render while its in-stock sibling — and
    // therefore the family itself — still does.
    //
    // Scoped to this test's own family rather than counting rows across the
    // whole page. initiate_business_day bootstraps a pick for EVERY eligible
    // grower, so the catalog this customer sees also contains every seeded
    // demo family; "exactly one row on the page" only ever held while the
    // database was empty.
    const familyName = grower.familyName;
    const familyItem = page.locator("main li").filter({ hasText: familyName });
    // The toggle is addressed structurally, not by accessible name, so the
    // test doesn't depend on what the row says. (Until 2026-12-06 a family
    // holding a quantity grew a filled-count chip, which changed its name to
    // "<family> 1"; it turns green instead now.)
    const familyToggle = familyItem.locator("button[aria-expanded]").first();
    await expect(familyToggle).toBeVisible();

    // The product search at the top of the customer's screen (client's
    // request, 2026-12-16). This family's own name finds it, opened so its
    // products show without a tap, and a name nothing has finds nothing.
    // Emptied again before the order is filled in, so the steps below see
    // the catalogue as it opens.
    const productSearch = page.getByRole("searchbox", { name: "חיפוש מוצר" });
    await productSearch.fill(familyName);
    await expect(familyToggle).toHaveAttribute("aria-expanded", "true");
    await expect(familyItem.getByRole("spinbutton")).toHaveCount(1);
    await productSearch.fill("אין-מוצר-כזה-בקטלוג");
    await expect(page.getByText("אין מוצרים שתואמים לחיפוש.")).toBeVisible();
    await productSearch.fill("");
    await expect(familyToggle).toHaveAttribute("aria-expanded", "false");

    // Rows render collapsed (image + name + chevron); the quantity box and
    // comment control only exist once a row is expanded. The quantity is a
    // typed number in steps of 0.1 (workbook Task 35), with the most the
    // customer can order written under the product's name.
    await familyToggle.click();
    // One box = one variety row under this family. That IS the assertion the
    // row count used to make: the depleted sibling is absent.
    const quantityBox = familyItem.getByRole("spinbutton");
    await expect(quantityBox).toHaveCount(1);
    await expect(familyItem.getByText(/^אפשר להזמין עד \d/)).toBeVisible();

    // No "ערוך" gate: the shop is open, so the order is editable, full stop
    // (routes/customer/order.tsx's isOrderEditable). The box is live
    // immediately and "שמור" is already on screen. Part of a pallet, as the
    // client asked for.
    await expect(page.getByRole("button", { name: "ערוך", exact: true })).toHaveCount(0);
    await expect(quantityBox).toBeEnabled();
    await quantityBox.fill("2.5");

    // Scoped to this family: every other family in the catalog renders its
    // own comment buttons too (the accordion panels stay mounted while
    // collapsed, by design — see order-product-list.tsx).
    await familyItem.getByRole("button", { name: /הערה/ }).click();
    // Scoped to the open popup: the editor holds a second comment popup,
    // the order's "הערה כללית" (migration 0093), and a closed Dialog keeps
    // its box in the page, so a page-wide lookup finds two.
    await page.locator("dialog[open]").getByPlaceholder("הוסף הערה…").fill("gate code 4321");
    await page.getByRole("button", { name: "אישור" }).click();

    await page.getByRole("button", { name: "שמור" }).click();
    await expect(page.getByText("אישור הזמנה")).toBeVisible();
    await expect(page.getByText("2.5 משטחים")).toBeVisible();

    await page.getByRole("button", { name: "שלח הזמנה" }).click();
    await expect(page.getByText("ההזמנה נשלחה.")).toBeVisible();

    // Optimistic UI update: no reload needed to see the submitted state.
    await expect(quantityBox).toHaveValue("2.5");

    // A fresh reload confirms it actually persisted server-side, not just
    // in local draft state. The row collapses again on remount, so expand
    // it before reading the value back.
    await page.reload();
    await familyToggle.click();
    await expect(quantityBox).toHaveValue("2.5");

    await page.goto("/customer/history");
    const historyRow = page.getByRole("button", { name: "נשלח" });
    await expect(historyRow).toBeVisible();
    await historyRow.click();

    // Still today's open trading day (only submitted, not closed), so
    // history routes back to the same live, editable editor — pre-filled
    // with what was just submitted — rather than a read-only view.
    await expect(page).toHaveURL(/\/customer\/order\?orderId=/);
    await familyToggle.click();
    await expect(familyItem.getByRole("spinbutton")).toHaveValue("2.5");
    // "הערה: <text>" is the READ-ONLY rendering. This view is the live
    // editable one (the comment two lines up says so — the day is still
    // open), where a comment shows as the note icon button ("עריכת הערה")
    // that opens it, so the plain-text form is never in this DOM. Reading the value back out of
    // the popup checks the same thing the text did — that the comment
    // survived the round trip — without asserting the wrong view's markup.
    await familyItem.getByRole("button", { name: /הערה/ }).click();
    await expect(page.locator("dialog[open]").getByPlaceholder("הוסף הערה…")).toHaveValue(
      "gate code 4321",
    );
    await page.locator("dialog[open]").getByRole("button", { name: "ביטול" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // Clearing the order: every quantity back to 0, and "שמור" sends it at
    // once. An empty order gets no review popup (owner's request, 2026-12-18):
    // it had nothing to list but "ההזמנה ריקה". Had the popup opened, it
    // would still be waiting for "שלח הזמנה" and the toast below would never
    // come.
    await familyItem.getByRole("spinbutton").fill("0");
    await page.getByRole("button", { name: "שמור" }).click();
    await expect(page.getByText("ההזמנה נשלחה.")).toBeVisible();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // Sent for real: after a reload the line is gone (an empty box, not 0).
    await page.reload();
    await familyToggle.click();
    await expect(familyItem.getByRole("spinbutton")).toHaveValue("");
  });
});
