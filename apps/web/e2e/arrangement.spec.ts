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
  createTestOrderProductLine,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
  getPickProductLine,
} from "@ori/domain/lifecycle-engine/testing";
import { expect, type Page, test } from "@playwright/test";

// Drives the distributor's allocation workspace end to end.
//
// The board's method is one grower's pick line at a time: select a product
// inside a grower's card, and the customer list splits at a dashed rule into
// the people who ordered it and the people who did not. This walks that —
// the four day figures, the ✓/✎ quantity control on a customer who ordered,
// the + that pushes surplus to one who did not, and Close Arrangement as the
// terminal action — plus the sibling screen that presents the same day as a
// product × customer grid (/backoffice/new-arrangement), since a cell typed
// there has to land on this board.
//
// Same headless-RPC-bootstrap convention as
// customer-order.spec.ts/distributor-grower.spec.ts (no backoffice UI exists
// yet for opening/closing the shop itself).
//
// REQUIRES migration 0040 (arrange_to_customer). The ✓ button is that
// function; without it the board reports "פעולה זו דורשת מיגרציה שטרם הורצה".
// The grid's "שמור שינויים" needs 0103 (save_arrangement_changes) the same way.
test.describe("Backoffice — arrangement workspace", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  test.afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  // Page state resets on every navigation, and the board deliberately starts
  // with nothing selected — so anything that leaves and comes back has to
  // choose the grower's product again before the figures mean anything.
  //
  // Expands THIS test's grower card and selects its single product line.
  //
  // `growerName` is required rather than defaulting to the first card on the
  // board: initiate_business_day bootstraps a pick for every eligible grower,
  // so the column also lists every seeded demo grower. Taking `.first()`
  // there selected somebody else's card, and the strip then reported their
  // figures (0 picked) against this test's expectations (10).
  async function selectGrowerProduct(page: Page, growerName: string) {
    const growersColumn = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "מגדלים" }) });
    const growerCard = growersColumn.locator("li").filter({ hasText: growerName });
    await growerCard.locator("button[aria-expanded]").first().click();
    await growerCard.locator("button[aria-pressed]").first().click();
  }

  // Longer than the 30s default: this walks the board, the matrix, the
  // records table, both pencils and the close, and deliberately sits out one
  // toast's full lifetime (see the "+ pushes surplus" section). Against the
  // hosted project from a developer machine every round trip is a real
  // network hop, which left the run already close to 30s before that wait
  // was added. The extra budget is for those round trips, not for hiding a
  // hang; each individual assertion keeps its own (much shorter) timeout.
  test("selects a grower's product, allocates to an ordering and a non-ordering customer, and closes the arrangement", async ({
    page,
  }) => {
    test.slow();
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    // Priced, unlike every other spec's fixture, so the close at the end has a
    // catalog price to fall back on: the ✓ that pushes surplus to a
    // non-ordering customer writes a quantity and no price, and
    // close_arrangement fills that in from the product. (A product with no
    // price no longer stops the close — migration 0065 — it just leaves the
    // record's price empty.) Deliberately NOT the 12.5 typed into the records
    // table below, so the assertion that the typed price survives a
    // quantity-only press still proves something.
    const grower = await createTestGrowerWithProduct({ price: 9.9 });
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    // The board addresses growers by name — see selectGrowerProduct.
    const growerName = grower.companyName;
    const customerCompany = await createTestCompany("לקוח בדיקה", "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    // Created BEFORE open_shop, which is what bootstraps a daily_orders
    // header per active customer. This one never orders anything: they are
    // the board's lower section, and the target of the + button.
    const surplusCompany = await createTestCompany("Surplus Customer", "customer");
    cleanupFns.push(() => deleteTestCompany(surplusCompany.id));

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

    const pick = await getDailyPickForGrower(dayId, grower.companyId);
    const pickLine = await getPickProductLine(pick!.id, grower.varietyId);
    const pickUpdate = await adminClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs(
        updatePickProductPalletsInputSchema.parse({
          dailyPickProductId: pickLine!.id,
          palletsPicked: 10,
        }),
      ),
    );
    if (pickUpdate.error) throw pickUpdate.error;

    // open_shop already bootstrapped this customer's daily_orders header —
    // createTestOrderProductLine only adds the line.
    await createTestOrderProductLine(dayId, customerCompany.id, grower.varietyId, 6);

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);

    // --- Nothing is selected until a grower's product is clicked ---
    await page.goto("/backoffice/arrangement");
    await expect(page.getByText("בחר מוצר מכרטיס של מגדל כדי לסדר אותו ללקוחות.")).toBeVisible();

    // --- Filtering growers from a customer's order line is hidden ---
    // (docs/HIDDEN_FEATURES.md, 2026-12-09): the line is plain text, not a
    // button. The variety name is unique to this test, so this is this
    // fixture's own line.
    await expect(
      page.getByRole("button", { name: `סנן מגדלים לפי ${grower.varietyName}` }),
    ).toHaveCount(0);

    await selectGrowerProduct(page, growerName);

    // Each figure is a named `role="group"` wrapping its own label and
    // numeral, which is what makes them addressable at all — the numbers
    // themselves ("10", "6") are far too common on this screen to assert on
    // by text.
    await expect(page.getByRole("group", { name: "נקטף" })).toContainText("10");
    await expect(page.getByRole("group", { name: "הוזמן" })).toContainText("6");
    await expect(page.getByRole("group", { name: "חולק" })).toContainText("0");
    await expect(page.getByRole("group", { name: "נותר" })).toContainText("10");

    // The dashed rule, with the customer who ordered above it and the one
    // who did not below. It names the product's family; this fixture's family
    // has no other variety, so there is no middle group ("הזמינו זן אחר של…").
    await expect(page.getByText(`לא הזמינו ${grower.familyName}`, { exact: true })).toBeVisible();

    // --- The arrangement matrix (סידור לפי מוצרים) ---
    // Products down the side, customers across the top, reached from
    // BackofficeNav's own item like any other backoffice route. Each cell is
    // one grower's lot going to one customer, so a cell is addressable by
    // "<product> — <customer>" — both halves, not just the customer: the grid
    // carries a cell per product row, so anchoring on the customer alone
    // matches every seeded product's cell in that column too.
    await page.goto("/backoffice/new-arrangement");
    // The grid opens on the ordered products only; this walk types into
    // cells regardless of orders, so it starts from the whole day.
    await page.getByRole("button", { name: "הצג הכול" }).click();

    // Filter down to this fixture's product first. The grid is virtualised —
    // only the rows in the scroll window exist in the DOM (see
    // arrangement-matrix.tsx's `visibleRows`) — so against a seeded catalog
    // of hundreds of varieties this row is simply not rendered until the
    // search narrows the list to it.
    await page.getByPlaceholder("חיפוש מוצר…").fill(grower.varietyName);

    // Scoped to this fixture's own product row. The board lists every
    // variety with supply on the day, so "is there any expand control on the
    // page" would otherwise be answered by somebody else's multi-grower row.
    const productRow = page.locator("tr").filter({ hasText: grower.varietyName });
    await expect(productRow.getByRole("button", { name: /^פתח מגדלים/ })).toHaveCount(0);

    const matrixCell = page.getByLabel(`${grower.varietyName} — ${customerCompany.name}`, {
      exact: true,
    });
    const saveButton = page.getByRole("button", { name: "שמור שינויים" });
    const search = page.getByPlaceholder("חיפוש מוצר…");
    // How a refused save names this cell: "product (grower) ← customer".
    const cellName = `${grower.varietyName} (${growerName}) ← ${customerCompany.name}`;
    await expect(matrixCell).toHaveValue("");

    // 1. Enter only moves on; the number waits, marked unsaved, for שמור
    // שינויים (James, 2026-11-13).
    await matrixCell.fill("5");
    await matrixCell.press("Enter");
    await expect(matrixCell).toHaveValue("5");
    await expect(matrixCell).toHaveAttribute("title", "עדיין לא נשמר");
    await expect(page.getByText("שינוי אחד שלא נשמר.")).toBeVisible();
    const written = await adminClient
      .from("arrangement_records")
      .select("id")
      .eq("daily_pick_product_id", pickLine!.id);
    expect(written.data).toEqual([]); // nothing is written while typing
    await saveButton.click();
    await expect(page.getByText("הסידור נשמר: תא אחד.")).toBeVisible();
    await expect(matrixCell).not.toHaveAttribute("title", "עדיין לא נשמר");

    // 2. A refused save saves nothing and keeps the number to correct;
    // discarding asks first. Only 10 were picked, so 99 over-allocates and
    // the save is refused (P0009).
    await matrixCell.fill("99");
    await matrixCell.press("Enter");
    await saveButton.click();
    await expect(page.getByText(/חורגת ממה שנקטף/).first()).toBeVisible();
    // Named on the bar, which outlasts the toast.
    await expect(page.getByRole("status").filter({ hasText: "שלא נשמר" })).toContainText(cellName);
    await expect(matrixCell).toHaveValue("99");
    await page.getByRole("button", { name: "בטל שינויים" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: "בטל שינויים" }).click();
    await expect(matrixCell).toHaveValue("5");
    // The dialog stays open, holding the page behind it inert, while it
    // animates out (lib/use-exit-animation.ts). Typing into the grid before
    // it has gone would type into nothing.
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 3. Someone else changes the same cell meanwhile: refused, named, their
    // number shows.
    await matrixCell.fill("4");
    await matrixCell.press("Enter");
    const theirs = await adminClient.rpc("arrange_to_customer", {
      p_daily_pick_product_id: pickLine!.id,
      p_customer_company_id: customerCompany.id,
      p_quantity_pallets: 2,
    });
    if (theirs.error) throw theirs.error;
    await saveButton.click();
    await expect(page.getByText(/השתנו בינתיים/).first()).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "השתנו בינתיים" }).first(),
    ).toContainText(cellName);
    await expect(matrixCell).toHaveValue("2");
    await expect(matrixCell).not.toHaveAttribute("title", "עדיין לא נשמר");

    // 4. Leaving while the save is still on its way: it lands anyway.
    //
    // Step 1's toast says the same words and lives four seconds. Waiting for
    // it to clear first is what makes the toast check below prove THIS save:
    // otherwise it could pass on that stale toast before this save landed.
    await expect(page.getByText("הסידור נשמר: תא אחד.")).toHaveCount(0);
    await matrixCell.fill("5");
    await matrixCell.press("Enter");
    await page.route("**/rest/v1/rpc/save_arrangement_changes", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    await saveButton.click();
    await page.getByRole("link", { name: "לסידור לפי מגדל" }).click();
    await expect(page.getByText("הסידור נשמר: תא אחד.")).toBeVisible({ timeout: 10000 });
    await page.unroute("**/rest/v1/rpc/save_arrangement_changes");
    await page.getByRole("link", { name: "סידור לפי מוצרים" }).click();
    await search.fill(grower.varietyName);
    await expect(matrixCell).toHaveValue("5");
    // The bar, not page text: a closed <dialog> keeps its words in the DOM.
    await expect(page.getByRole("status").filter({ hasText: "שלא נשמר" })).toHaveCount(0);

    // Unsaved numbers survive switching screens…
    await matrixCell.fill("3");
    await matrixCell.press("Enter");
    await page.getByRole("link", { name: "לסידור לפי מגדל" }).click();
    // On the board for real before coming back: two clicks in a row could
    // otherwise both land before the grid was ever taken off the page.
    await expect(page.getByText("בחר מוצר מכרטיס של מגדל כדי לסדר אותו ללקוחות.")).toBeVisible();
    await page.getByRole("link", { name: "סידור לפי מוצרים" }).click();
    await search.fill(grower.varietyName);
    await expect(matrixCell).toHaveValue("3");
    await expect(matrixCell).toHaveAttribute("title", "עדיין לא נשמר");

    // …a reload drops them (James: fine to lose on reload)…
    await page.reload();
    await search.fill(grower.varietyName);
    await expect(matrixCell).toHaveValue("5");
    await matrixCell.fill("3");
    await matrixCell.press("Enter");
    // Unsaved before signing out, so the check after signing back in has
    // something to prove.
    await expect(matrixCell).toHaveAttribute("title", "עדיין לא נשמר");

    // 5. …and so does signing out and back in.
    await page.getByRole("button", { name: "התנתקות" }).click();
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);
    await page.getByRole("link", { name: "סידור לפי מוצרים" }).click();
    await search.fill(grower.varietyName);
    await expect(matrixCell).toHaveValue("5");
    await expect(matrixCell).not.toHaveAttribute("title", "עדיין לא נשמר");

    // --- Back on the board: the matrix's record shows against the day ---
    await page.goto("/backoffice/arrangement");
    await selectGrowerProduct(page, growerName);
    await expect(page.getByRole("group", { name: "חולק" })).toContainText("5");
    await expect(page.getByRole("group", { name: "נותר" })).toContainText("5");

    // The records table is collapsed by default now that the board above is
    // the working surface — it has to be opened before it can be read.
    await page.getByRole("button", { name: /רשומות סידור/ }).click();
    await expect(page.getByLabel("כמות משטחים", { exact: true })).toHaveValue("5");

    // The matrix writes quantities and nothing else — pricing is
    // close_arrangement's job, or a deliberate edit here. Setting one now is
    // what gives the COALESCE assertion further down something to survive.
    // `exact` because the sidebar's always-present Business Day Panel carries
    // a "לקוחות מורשים רואים מחירים" checkbox, and getByLabel matches on
    // substring — same collision reference-data-products.spec.ts handles.
    //
    // Scoped to the records table on top of that: PriceEditDialog stays
    // mounted while closed, and its own field is labelled exactly "מחיר" too,
    // so even the exact match resolves to two inputs. getByLabel does not
    // filter by visibility, so being closed does not take it out of the
    // running.
    const recordPrice = page.locator("table").getByLabel("מחיר", { exact: true });
    await expect(recordPrice).toHaveValue("");
    await recordPrice.fill("12.5");
    await page.getByRole("button", { name: "שמור", exact: true }).click();
    await expect(page.getByText("השיוך עודכן.")).toBeVisible();
    await expect(recordPrice).toHaveValue("12.5");

    // Toggling the view mode re-sorts the same underlying records table —
    // it must still show the one record, not clear it.
    await page.getByRole("button", { name: "לפי מגדל" }).click();
    await expect(page.getByLabel("כמות משטחים", { exact: true })).toHaveValue("5");

    // --- ✓ / ✎ on a customer who ordered the selected product ---
    // A row with a record already written starts idle: pencil showing, box
    // locked. Pressing the pencil is what opens it for editing.
    const arrangeInput = page.getByLabel("כמות לסידור עבור לקוח בדיקה");
    await expect(arrangeInput).toHaveValue("5");
    await expect(arrangeInput).toBeDisabled();
    await page.getByRole("button", { name: "ערוך סידור עבור לקוח בדיקה" }).click();
    await expect(arrangeInput).toBeEnabled();

    await arrangeInput.fill("4");
    await page.getByRole("button", { name: "שמור סידור עבור לקוח בדיקה" }).click();
    await expect(page.getByText("הסידור נשמר.")).toBeVisible();
    await expect(page.getByRole("group", { name: "חולק" })).toContainText("4");
    // Saved rows go back to idle.
    await expect(page.getByRole("button", { name: "ערוך סידור עבור לקוח בדיקה" })).toBeVisible();

    // The price must survive a quantity-only press. arrange_to_customer
    // COALESCEs price onto the existing record rather than assigning it, so
    // the 12.5 set in the records table above is still there — a plain
    // assignment would have blanked it and nothing on the board would have
    // shown that it had.
    await expect(page.getByLabel("כמות משטחים", { exact: true })).toHaveValue("4");
    await expect(recordPrice).toHaveValue("12.5");

    // A refused quantity must not be left sitting in the box. Only 10 were
    // picked, so 99 over-allocates and the RPC raises P0009; the row has
    // to put the stored value back, because a rejected write leaves that
    // value unchanged and so the re-seed-on-server-change guard never fires.
    await page.getByRole("button", { name: "ערוך סידור עבור לקוח בדיקה" }).click();
    await arrangeInput.fill("99");
    await arrangeInput.press("Enter");
    await expect(page.getByText(/חורגת ממה שנקטף/)).toBeVisible();
    await expect(arrangeInput).toHaveValue("4");
    await expect(page.getByRole("group", { name: "חולק" })).toContainText("4");

    // --- + pushes surplus to a customer who never ordered it ---
    // The + writes nothing on its own: it moves the card above the rule and
    // offers a box. The order line only comes into existence on ✓, at zero
    // pallets, which is what makes the row below read "ordered 0, got 2".
    //
    // The ✓ save above raised this section's "הסידור נשמר." toast well under
    // its 4s lifetime ago (toast.tsx's TOAST_DURATION_MS), so it is still on
    // screen. Waiting for it to clear first is what makes the toast assertion
    // below prove THIS save: without it, the stale toast satisfied it before
    // this save's response arrived — and when the response was fast enough
    // that both were up at once, CI failed on a strict-mode "resolved to 2
    // elements" instead.
    await expect(page.getByText("הסידור נשמר.")).toHaveCount(0);
    const surplusCard = page.getByRole("article", { name: "Surplus Customer" });
    await surplusCard.getByRole("button", { name: /הצע את המוצר הנבחר/ }).click();

    const surplusInput = page.getByLabel("כמות לסידור עבור Surplus Customer");
    await expect(surplusInput).toBeVisible();
    await surplusInput.fill("2");
    await surplusInput.press("Enter");
    await expect(page.getByText("הסידור נשמר.")).toBeVisible();

    await expect(page.getByRole("group", { name: "חולק" })).toContainText("6");
    await expect(page.getByRole("group", { name: "נותר" })).toContainText("4");
    await expect(
      page.getByRole("article", { name: "Surplus Customer" }).getByTitle("הוזמן 0, חולק 2"),
    ).toBeVisible();

    // --- Both pencils open popups, neither navigates ---
    // The board is a working position — a selected pick line, a promoted
    // customer, a scroll offset — and correcting a grower's pallet count or a
    // customer's order must not cost the distributor that position.
    await page
      .getByRole("button", { name: /^ערוך את מלאי/ })
      .first()
      .click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await expect(page.locator("dialog[open]")).toContainText("מלאי —");
    await expect(page).toHaveURL(/\/backoffice\/arrangement$/);
    // Clicking the pencil WAS the decision to edit, so the popup does not
    // ask a second time: the fields are live and "שמור" is already on
    // screen rather than under the whole line list.
    const growerDialog = page.locator("dialog[open]");
    await expect(growerDialog.getByRole("button", { name: "ערוך", exact: true })).toHaveCount(0);
    await expect(growerDialog.locator('input[type="number"]').first()).toBeEnabled();
    await expect(growerDialog.getByRole("button", { name: "שמור" })).toBeVisible();
    await page.locator("dialog[open]").getByRole("button", { name: "סגור" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.getByRole("button", { name: "ערוך את הזמנת לקוח בדיקה" }).click();
    await expect(page.locator("dialog[open]")).toContainText("הזמנה — לקוח בדיקה");
    await expect(page).toHaveURL(/\/backoffice\/arrangement$/);
    const orderDialog = page.locator("dialog[open]");
    await expect(orderDialog.getByRole("button", { name: "ערוך", exact: true })).toHaveCount(0);
    await expect(orderDialog.getByRole("button", { name: "שמור" })).toBeVisible();
    await page.locator("dialog[open]").getByRole("button", { name: "סגור" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // The selection survived both popups, so the board is still usable.
    await expect(page.getByRole("group", { name: "חולק" })).toContainText("6");

    // --- Close Business Day: blocked until the shop is closed ---
    // This screen carries no close-arrangement control of its own any more
    // — the sidebar's BusinessDayPanel, mounted on every backoffice screen
    // including this one, is the one write surface for it. "סגירת יום
    // עסקים" here calls the exact same close_arrangement RPC the removed
    // page-level button used to.
    const closeDayButton = page.getByRole("button", { name: "סגירת יום עסקים" });
    await expect(closeDayButton).toBeDisabled();

    const closeShop = await adminClient.rpc("close_shop", { p_trading_day_id: dayId });
    if (closeShop.error) throw closeShop.error;

    await page.reload();
    await expect(closeDayButton).toBeEnabled();
    await closeDayButton.click();
    await page.getByRole("button", { name: "סגור יום עסקים" }).click();
    await expect(page.getByText("יום העסקים נסגר.")).toBeVisible();

    // Once the day reaches phase "closed", it drops out of the workspace's
    // "currently active day" query — same convention as
    // distributor-grower's own open-day query (`neq("phase", "closed")`).
    // The empty state is itself proof the close committed, on top of the
    // success toast above.
    await expect(page.getByRole("heading", { name: "אין יום מסחר פתוח" })).toBeVisible();
  });

  // A day with one customer whose order is open and un-submitted, signed in on
  // the board with a grower's product selected — the state the bell is for.
  async function startReminderDay(page: Page) {
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    // A grower's product must be selected for the board to list customers who
    // ordered nothing (they are held back until there is a product to offer).
    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    // Created before open_shop, which gives every active customer an order
    // header (open, un-submitted) — the state the bell is for.
    const customerCompany = await createTestCompany(
      `לקוח תזכורת ${crypto.randomUUID()}`,
      "customer",
    );
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    const withPhone = await createTestProfile({
      companyId: customerCompany.id,
      role: "customer",
      displayName: "אבי עם טלפון",
      phoneNumber: "0501234567",
    });
    cleanupFns.push(() => deleteTestUser(withPhone.userId));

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

    // Only a line with supply is listed on the grower's card.
    const pick = await getDailyPickForGrower(dayId, grower.companyId);
    const pickLine = await getPickProductLine(pick!.id, grower.varietyId);
    const pickUpdate = await adminClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs(
        updatePickProductPalletsInputSchema.parse({
          dailyPickProductId: pickLine!.id,
          palletsPicked: 10,
        }),
      ),
    );
    if (pickUpdate.error) throw pickUpdate.error;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);

    await page.goto("/backoffice/arrangement");
    await selectGrowerProduct(page, grower.companyName);
    const bell = page.getByRole("button", { name: `שלח תזכורת ל${customerCompany.name}` });
    await expect(bell).toBeEnabled();
    return { adminClient, bell, customerCompany, dayId, grower };
  }

  test("a customer card's bell asks first, then sends the reminder to the group or everyone", async ({
    page,
  }) => {
    const { adminClient, bell, customerCompany, dayId, grower } = await startReminderDay(page);

    // Every reminder request the page makes, to prove cancelling sends none
    // and to read the body of the one that is sent.
    const reminderBodies: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/rpc/send_order_reminder")) {
        reminderBodies.push(request.postData() ?? "");
      }
    });

    await bell.click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText("שליחת תזכורת");
    await expect(dialog).toContainText(`לשלוח ל${customerCompany.name} תזכורת לשלוח הזמנה?`);
    // Bubble's board does not let you choose people: no checkboxes here.
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);

    await dialog.getByRole("button", { name: "ביטול", exact: true }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(reminderBodies).toHaveLength(0);

    await bell.click();
    await page.locator("dialog[open]").getByRole("button", { name: "שלח", exact: true }).click();
    await expect(page.getByText("התזכורת נשלחה.")).toBeVisible();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // The request carries the order and no list of people.
    expect(reminderBodies).toHaveLength(1);
    const body = JSON.parse(reminderBodies[0]!) as Record<string, unknown>;
    expect(body).toHaveProperty("p_daily_order_id");
    expect(body).not.toHaveProperty("p_recipient_user_ids");

    // The outbox row, read from the database: no list, so the server's
    // routing rule (the group, else each person) decides who gets it.
    const outbox = await adminClient
      .from("notification_outbox")
      .select("recipient_company_id, recipient_user_ids")
      .eq("recipient_company_id", customerCompany.id)
      .eq("template_key", "order_reminder");
    if (outbox.error) throw outbox.error;
    expect(outbox.data).toHaveLength(1);
    expect(outbox.data[0]!.recipient_user_ids).toBeNull();

    // Once the order is submitted there is nothing to remind about.
    const markSent = await adminClient
      .from("daily_orders")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("trading_day_id", dayId)
      .eq("customer_company_id", customerCompany.id);
    if (markSent.error) throw markSent.error;
    await page.reload();
    await selectGrowerProduct(page, grower.companyName);
    await expect(
      page.getByRole("button", { name: `שלח תזכורת ל${customerCompany.name}` }),
    ).toBeDisabled();
  });

  test("a refusal after confirming shows as a toast", async ({ page }) => {
    const { adminClient, bell, customerCompany, dayId } = await startReminderDay(page);

    await bell.click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText(`לשלוח ל${customerCompany.name} תזכורת לשלוח הזמנה?`);

    // The customer sends the order after the board loaded and before the
    // button is pressed — the page still shows the bell enabled.
    const markSent = await adminClient
      .from("daily_orders")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("trading_day_id", dayId)
      .eq("customer_company_id", customerCompany.id);
    if (markSent.error) throw markSent.error;

    await dialog.getByRole("button", { name: "שלח", exact: true }).click();
    await expect(
      page.getByText("שליחת התזכורת נכשלה: הלקוח כבר שלח את ההזמנה, ואין צורך בתזכורת."),
    ).toBeVisible();
  });

  // --- The quick stock edit on סידור לפי מוצרים ---
  // A day with one single-grower product (`grower`, 10 pallets picked), a
  // customer column, and — when asked — a second grower's product, so a test
  // can hold an unsaved number on a product other than the one being edited.
  async function startStockDay(page: Page, options: { withOther?: boolean; picked?: number } = {}) {
    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const other = options.withOther ? await createTestGrowerWithProduct() : null;
    if (other) cleanupFns.push(() => deleteTestGrowerWithProduct(other));
    // Created before open_shop, so it is a column of the grid.
    const customerCompany = await createTestCompany("לקוח מלאי", "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));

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

    async function pick(fixture: { companyId: string; varietyId: string }, pallets: number) {
      const dailyPick = await getDailyPickForGrower(dayId, fixture.companyId);
      const line = await getPickProductLine(dailyPick!.id, fixture.varietyId);
      const update = await adminClient.rpc(
        "update_pick_product_pallets",
        toUpdatePickProductPalletsRpcArgs(
          updatePickProductPalletsInputSchema.parse({
            dailyPickProductId: line!.id,
            palletsPicked: pallets,
          }),
        ),
      );
      if (update.error) throw update.error;
      return line!;
    }
    const pickLine = await pick(grower, options.picked ?? 10);
    const otherLine = other ? await pick(other, 5) : null;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);
    await page.goto("/backoffice/new-arrangement");
    // The grid opens on the ordered products only; these tests type into
    // products nobody ordered, so they start from the whole day.
    await page.getByRole("button", { name: "הצג הכול" }).click();

    return { adminClient, grower, other, otherLine, customerCompany, pickLine };
  }

  test("סה״כ במלאי opens the stock popup and the new stock shows in the grid", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { adminClient, grower, other, customerCompany, pickLine } = await startStockDay(page, {
      withOther: true,
    });
    const search = page.getByPlaceholder("חיפוש מוצר…");
    const saveBar = page.getByRole("status").filter({ hasText: "שלא נשמר" });

    // An unsaved number on ANOTHER product, which the popup must not touch.
    await search.fill(other!.varietyName);
    const otherCell = page.getByLabel(`${other!.varietyName} — ${customerCompany.name}`, {
      exact: true,
    });
    await otherCell.fill("1");
    await otherCell.press("Enter");
    await expect(otherCell).toHaveAttribute("title", "עדיין לא נשמר");
    await expect(page.getByText("שינוי אחד שלא נשמר.")).toBeVisible();

    await search.fill(grower.varietyName);
    const row = page.locator("tr").filter({ hasText: grower.varietyName });
    const stockButton = row.getByRole("button", { name: `עדכון מלאי — ${grower.companyName}` });
    await expect(stockButton).toHaveText("10");
    // The trailing pane: זמין, then סה״כ חולק.
    const available = async () => {
      const cells = await row.locator("td").allTextContents();
      return cells[cells.length - 2];
    };
    await expect.poll(available).toBe("10");

    await stockButton.click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText(
      `עדכון מלאי — ${grower.companyName} · ${grower.varietyName}`,
    );
    await expect(dialog.getByLabel("משטחים מהיום:")).toHaveValue("10");
    await expect(dialog.getByLabel("מלאי קודם:")).toHaveValue("0");
    await expect(dialog).toContainText("כבר סודרו: 0");

    await dialog.getByLabel("משטחים מהיום:").fill("12");
    await dialog.getByLabel("מלאי קודם:").fill("3");
    await dialog.getByRole("button", { name: "אישור" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await expect(stockButton).toHaveText("12");
    await expect.poll(available).toBe("15");
    const saved = await adminClient
      .from("daily_pick_products")
      .select("pallets_picked, leftover_pallets")
      .eq("id", pickLine.id)
      .single();
    expect(Number(saved.data!.pallets_picked)).toBe(12);
    expect(Number(saved.data!.leftover_pallets)).toBe(3);

    // The other product's unsaved number is still there, still unsaved, and
    // the bar still counts one change.
    await expect(page.getByText("שינוי אחד שלא נשמר.")).toBeVisible();
    await expect(saveBar).toBeVisible();
    await search.fill(other!.varietyName);
    await expect(otherCell).toHaveValue("1");
    await expect(otherCell).toHaveAttribute("title", "עדיין לא נשמר");
  });

  test("a total below what is arranged is refused and the popup stays open", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // 12 picked, 9 arranged.
    const { adminClient, grower, customerCompany, pickLine } = await startStockDay(page, {
      picked: 12,
    });
    const arrange = (quantity: number) =>
      adminClient.rpc("arrange_to_customer", {
        p_daily_pick_product_id: pickLine.id,
        p_customer_company_id: customerCompany.id,
        p_quantity_pallets: quantity,
      });
    const first = await arrange(9);
    if (first.error) throw first.error;
    // Arranged after the grid first loaded, so read it again.
    await page.reload();

    await page.getByPlaceholder("חיפוש מוצר…").fill(grower.varietyName);
    const row = page.locator("tr").filter({ hasText: grower.varietyName });
    await row.getByRole("button", { name: `עדכון מלאי — ${grower.companyName}` }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText("כבר סודרו: 9");

    // Below the 9 arranged: אישור is off.
    const confirm = dialog.getByRole("button", { name: "אישור" });
    await dialog.getByLabel("משטחים מהיום:").fill("8");
    await dialog.getByLabel("מלאי קודם:").fill("0");
    await expect(confirm).toBeDisabled();
    // An empty box is as good as missing.
    await dialog.getByLabel("מלאי קודם:").fill("");
    await expect(confirm).toBeDisabled();

    // Someone else arranges two more pallets while the popup is open. The
    // popup still believes 9, so 10 + 0 passes its own check — the server is
    // the one to refuse it, with the real floor (11).
    //
    // Live updates re-read everything on screen when anything changes, so
    // the popup would normally hear of the 11 within moments and switch
    // אישור off by itself (CI, with real Realtime, did exactly that). The
    // server's refusal is for when that news is late or lost, so the popup's
    // re-read of this line is held until the refusal has been shown.
    const heldReads: Array<() => Promise<void>> = [];
    let holding = true;
    const isThisLinesRead = (url: URL) =>
      url.pathname.endsWith("/rest/v1/daily_pick_products") &&
      url.searchParams.get("id") === `eq.${pickLine.id}`;
    await page.route(isThisLinesRead, async (route) => {
      if (holding) heldReads.push(() => route.continue());
      else await route.continue();
    });
    const second = await arrange(11);
    if (second.error) throw second.error;
    await dialog.getByLabel("משטחים מהיום:").fill("10");
    await dialog.getByLabel("מלאי קודם:").fill("0");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText("כבר סודרו 11 משטחים");
    await expect(dialog).toBeVisible();

    // Nothing was written, and reopening shows what is true now.
    const stored = await adminClient
      .from("daily_pick_products")
      .select("pallets_picked")
      .eq("id", pickLine.id)
      .single();
    expect(Number(stored.data!.pallets_picked)).toBe(12);
    // Let the held re-reads through, then stop holding, so reopening reads
    // what is true now. A held read can already be over by then — the page
    // drops an older read when it starts a newer one — and there is nothing
    // left to let through for that one, so its "already handled" is ignored.
    holding = false;
    for (const release of heldReads.splice(0)) await release().catch(() => {});
    await page.unroute(isThisLinesRead);
    await dialog.getByRole("button", { name: "ביטול" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await row.getByRole("button", { name: `עדכון מלאי — ${grower.companyName}` }).click();
    await expect(page.locator("dialog[open]")).toContainText("כבר סודרו: 11");
    await expect(page.locator("dialog[open]").getByLabel("משטחים מהיום:")).toHaveValue("12");
  });

  test("the phone card header keeps במלאי beside זמין, and only the rest of the header toggles", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { grower } = await startStockDay(page);

    await page.getByPlaceholder("חיפוש מוצר…").fill(grower.varietyName);
    const card = page.locator("li").filter({ hasText: grower.varietyName }).first();
    // The toggle has a name (the variety), and holds no other button.
    const toggle = card.getByRole("button", { name: grower.varietyName, exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(card.locator("button button")).toHaveCount(0);

    // In the right-to-left row the figures read: במלאי, then זמין, then the
    // chevron at the far (left) edge — so במלאי is to the right of זמין.
    const stock = card.getByRole("button", { name: `עדכון מלאי — ${grower.companyName}` });
    const stockBox = (await stock.boundingBox())!;
    const availableBox = (await card.getByText("זמין", { exact: false }).first().boundingBox())!;
    expect(stockBox.x).toBeGreaterThan(availableBox.x);

    // The stock button opens the popup and does not toggle the card.
    await stock.click();
    await expect(page.locator("dialog[open]")).toHaveCount(1);
    await page.locator("dialog[open]").getByRole("button", { name: "ביטול" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Anywhere else on the header toggles it (here: the variety's name).
    // `force`: Playwright refuses a click whose target has the (invisible)
    // toggle laid over it; the click still lands where a finger would.
    await card.getByText(grower.varietyName, { exact: true }).first().click({ force: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  test("the phone layout offers the same popup", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { adminClient, grower, pickLine } = await startStockDay(page);

    await page.getByPlaceholder("חיפוש מוצר…").fill(grower.varietyName);
    const stockButton = page.getByRole("button", { name: `עדכון מלאי — ${grower.companyName}` });
    await expect(stockButton).toContainText("10");
    await stockButton.click();

    const dialog = page.locator("dialog[open]");
    await expect(dialog).toContainText(`עדכון מלאי — ${grower.companyName}`);
    await dialog.getByLabel("משטחים מהיום:").fill("7");
    await dialog.getByLabel("מלאי קודם:").fill("2");
    await dialog.getByRole("button", { name: "אישור" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(stockButton).toContainText("7");

    const saved = await adminClient
      .from("daily_pick_products")
      .select("pallets_picked, leftover_pallets")
      .eq("id", pickLine.id)
      .single();
    expect(Number(saved.data!.pallets_picked)).toBe(7);
    expect(Number(saved.data!.leftover_pallets)).toBe(2);
  });
});
