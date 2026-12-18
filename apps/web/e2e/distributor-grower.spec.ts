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
  toInitiateBusinessDayRpcArgs,
} from "@ori/domain/lifecycle-engine";
import {
  createTestGrowerWithProduct,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
} from "@ori/domain/lifecycle-engine/testing";
import { expect, test } from "@playwright/test";

// Drives the distributor's Grower Inventory Status oversight screen end to
// end: a flat, always-visible list of every active grower (the reference
// design's two-column layout — see distributor-grower.tsx's own comment for
// why this replaced a master-detail pane), a chevron per row revealing that
// grower's pick grouped by family, and a pencil opening the exact same
// PickLinesEditor the grower's own screen uses, in a dialog. As with
// grower-picks.spec.ts, the trading day is opened headlessly via the real
// initiate_business_day RPC since there is no backoffice UI for that yet.
test.describe("Backoffice — Grower Inventory Status", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  test.afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  test("a distributor expands a grower's row, edits a pick line via the pencil dialog, saving sends the pick and turns the name green, and the change persists across a reload", async ({
    page,
  }) => {
    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));

    const adminClient = await signInTestUser(admin.email, admin.password);

    const { data: companyRow, error: companyError } = await adminClient
      .from("companies")
      .select("name")
      .eq("id", grower.companyId)
      .single();
    if (companyError) throw companyError;
    const growerName = companyRow.name;
    // This grower's row on the list, found by its pencil's label rather than by
    // role: while a dialog is open the list behind it is inert, and a row
    // located by role would depend on how that is treated. Scoping the name and
    // caption checks to it keeps them about THIS grower on a project that has
    // other growers (each with a caption of their own) on the same page.
    const growerRow = page.locator("li", {
      has: page.locator(`[aria-label="ערוך את מלאי ${growerName}"]`),
    });

    const tradeDate = new Date().toISOString().slice(0, 10);
    const input = initiateBusinessDayInputSchema.parse({ tradeDate });
    const { data, error } = await adminClient.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs(input),
    );
    if (error) throw error;
    const dayId = data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);

    await page.goto("/backoffice/distributor-grower");

    // Expanding shows the pick's one product, grouped under its family —
    // the read-only browse view, distinct from editing.
    // `exact`, not a regex + `.first()`: the row's pencil and bell are
    // labelled "ערוך את מלאי <name>" and "שלח תזכורת ל<name>", so a substring
    // match catches all three — and the pencil comes FIRST in the DOM, so
    // `.first()` was opening the edit dialog here instead of expanding the
    // row, leaving that dialog to swallow the deliberate pencil click below.
    const expandButton = page.getByRole("button", { name: growerName, exact: true });
    await expandButton.click();
    await expect(page.getByRole("button", { name: `ערוך את מלאי ${growerName}` })).toBeVisible();
    // Nothing picked yet: the one product is at 0, so the row lists no
    // products, only that there is no stock yet.
    await expect(growerRow).toContainText("אין עדיין מלאי עבור מגדל זה.");

    // The pencil, not the row itself, is what opens the editor now.
    await page.getByRole("button", { name: `ערוך את מלאי ${growerName}` }).click();
    await expect(page.locator("dialog[open]")).toContainText(`מלאי — ${growerName}`);

    // No "ערוך" gate inside the popup: clicking the pencil already was the
    // decision to edit, so the fields are live and "שמור" is on screen
    // immediately, same as the arrangement board's identical dialog.
    await expect(page.getByRole("button", { name: "ערוך", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "שמור" })).toBeVisible();

    // Every family is always open in the backoffice popup: no expand or
    // collapse toggle to press (pick-lines-editor.tsx `collapsible`).
    await expect(page.locator("dialog[open] [aria-expanded]")).toHaveCount(0);

    // Scoped by aria-label, not `input[type="number"]` — the row now also
    // carries a leftover-pallets input of the same type (pick-lines-editor.tsx).
    const palletsInput = page.locator("dialog[open]").getByLabel("משטחים שנקטפו");
    await expect(palletsInput).toBeEnabled();
    const commentInput = page.locator('dialog[open] input[type="text"]');
    const editorDialog = page.getByRole("dialog", { name: `מלאי — ${growerName}` });
    await palletsInput.fill("8");
    await editorDialog.getByLabel("משטחי עודף").fill("2");
    await commentInput.fill("distributor-entered note");
    // `exact`: the review popup's own confirm button is "שמור ושלח", which a
    // substring match on "שמור" would also hit.
    await editorDialog.getByRole("button", { name: "שמור", exact: true }).click();

    // Save opens the same review popup the grower gets, on top of this one,
    // with each product's picked, leftover and total (picked + leftover).
    const confirmDialog = page.getByRole("dialog", { name: "אישור ליקוט" });
    await expect(confirmDialog).toContainText("נקטף 8");
    await expect(confirmDialog).toContainText("עודף 2");
    await expect(confirmDialog).toContainText("סה״כ 10");
    // Saving here also sends the pick, so the button says so — the same
    // "שמור ושלח" as on the grower's own screen.
    await expect(confirmDialog.getByRole("button", { name: "שמור ושלח" })).toBeVisible();
    // Nothing has been sent yet: backing out below must leave the pick a draft.
    expect((await getDailyPickForGrower(dayId, grower.companyId))?.status).toBe("draft");
    // The name is not green while the pick is a draft.
    await expect(growerRow.getByText(growerName, { exact: true })).not.toHaveClass(/text-accent/);

    // Backing out closes ONLY the review: the editor underneath stays open
    // with the edit still in it. It used to close both — the review's close
    // event reached this dialog's handler too (see ui/dialog.tsx) — so keep
    // working in the editor afterwards: every step below needs it alive.
    await confirmDialog.getByRole("button", { name: "חזרה לעריכה" }).click();
    await expect(confirmDialog).toHaveCount(0);
    await expect(editorDialog).toBeVisible();
    await expect(palletsInput).toHaveValue("8");
    await palletsInput.fill("9");
    await editorDialog.getByRole("button", { name: "שמור", exact: true }).click();
    await expect(confirmDialog).toContainText("סה״כ 11");

    // Confirming saves the lines and sends the pick in one go.
    await confirmDialog.getByRole("button", { name: "שמור ושלח" }).click();
    await expect(page.getByText("הליקוט נשמר ונשלח.")).toBeVisible();
    // No explicit close here: a successful save closes this dialog itself
    // (distributor-grower.tsx's onSaved clears pickDialogGrower), so waiting
    // to click "סגור" waits for a button that is already gone.
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    // Sent: the pick is now submitted...
    expect((await getDailyPickForGrower(dayId, grower.companyId))?.status).toBe("submitted");
    // ...and the grower's name on this screen turns green (`text-accent` is
    // what a submitted or closed pick gets — see `isDone` in
    // distributor-grower.tsx), with the time it was sent under it.
    await expect(growerRow.getByText(growerName, { exact: true })).toHaveClass(/text-accent/);
    await expect(growerRow.getByText(/נשלח ב-/)).toBeVisible();

    await page.reload();
    await page.getByRole("button", { name: `ערוך את מלאי ${growerName}` }).click();
    await expect(page.locator("dialog[open]").getByLabel("משטחים שנקטפו")).toHaveValue("9");
    await expect(page.locator("dialog[open]").getByLabel("משטחי עודף")).toHaveValue("2");
    await expect(page.locator('dialog[open] input[type="text"]')).toHaveValue(
      "distributor-entered note",
    );
  });

  test("a refused save in the pencil popup shows its toast inside the popup, not behind it", async ({
    page,
  }) => {
    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    const { data: companyRow, error: companyError } = await adminClient
      .from("companies")
      .select("name")
      .eq("id", grower.companyId)
      .single();
    if (companyError) throw companyError;
    const growerName = companyRow.name;

    const tradeDate = new Date().toISOString().slice(0, 10);
    const { data, error } = await adminClient.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs(initiateBusinessDayInputSchema.parse({ tradeDate })),
    );
    if (error) throw error;
    const dayId = data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));

    // The refusal the stock floor gives when a number goes below what is
    // already arranged (save_pick_lines, P0006), answered here so the test
    // needs no arranged order to provoke it.
    await page.route("**/rest/v1/rpc/save_pick_lines", (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          code: "P0006",
          message:
            "CONFLICT: cannot reduce pallets picked + leftover to 3 — 5.00 pallets already arranged to customers for this line",
          details: null,
          hint: null,
        }),
      }),
    );

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);
    await page.goto("/backoffice/distributor-grower");

    await page.getByRole("button", { name: `ערוך את מלאי ${growerName}` }).click();
    const editorDialog = page.getByRole("dialog", { name: `מלאי — ${growerName}` });
    await editorDialog.getByLabel("משטחים שנקטפו").fill("3");
    await editorDialog.getByRole("button", { name: "שמור", exact: true }).click();
    await page
      .getByRole("dialog", { name: "אישור ליקוט" })
      .getByRole("button", { name: "שמור ושלח" })
      .click();

    // The editor popup stays open, and the toast is mounted inside it. A
    // modal popup is drawn above the whole page, so a toast mounted in the
    // page sat under the popup's dimmed backdrop and could only be read after
    // closing it (ui/toast.tsx).
    await expect(editorDialog).toBeVisible();
    await expect(editorDialog.getByRole("status")).toContainText(
      "השמירה נכשלה: כבר סודרו 5 משטחים",
    );
  });

  test("filters growers by pick status and counts who has sent", async ({ page }) => {
    const sentGrower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(sentGrower));
    const draftGrower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(draftGrower));

    const adminCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(adminCompany.id));
    const admin = await createTestProfile({ companyId: adminCompany.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    const adminClient = await signInTestUser(admin.email, admin.password);

    const nameOf = async (companyId: string) => {
      const { data, error } = await adminClient
        .from("companies")
        .select("name")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data.name;
    };
    const sentName = await nameOf(sentGrower.companyId);
    const draftName = await nameOf(draftGrower.companyId);

    const tradeDate = new Date().toISOString().slice(0, 10);
    const input = initiateBusinessDayInputSchema.parse({ tradeDate });
    const { data, error } = await adminClient.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs(input),
    );
    if (error) throw error;
    const dayId = data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));

    // Send one of the two picks; the other stays a draft.
    const sentPick = await getDailyPickForGrower(dayId, sentGrower.companyId);
    const submit = await adminClient.rpc("submit_pick", { p_daily_pick_id: sentPick!.id });
    if (submit.error) throw submit.error;

    // The counter's two numbers, read from the database for this day rather
    // than hard-coded: other fixtures may share the day. X = sent or closed
    // picks and Y = picks, both of active growers only (the screen's list).
    const activeGrowers = await adminClient
      .from("companies")
      .select("id")
      .eq("type", "grower")
      .eq("status", "active");
    if (activeGrowers.error) throw activeGrowers.error;
    const activeIds = new Set(activeGrowers.data.map((row) => row.id));
    const picks = await adminClient
      .from("daily_picks")
      .select("grower_company_id, status")
      .eq("trading_day_id", dayId);
    if (picks.error) throw picks.error;
    const ofActive = picks.data.filter((pick) => activeIds.has(pick.grower_company_id));
    const expectedDone = ofActive.filter(
      (pick) => pick.status === "submitted" || pick.status === "closed",
    ).length;
    const expectedTotal = ofActive.length;

    await page.goto("/login");
    await page.getByLabel("אימייל").fill(admin.email);
    await page.getByLabel("סיסמה", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "התחברות" }).click();
    await expect(page).toHaveURL(/\/backoffice\/shop$/);
    await page.goto("/backoffice/distributor-grower");

    const sentEdit = page.getByRole("button", { name: `ערוך את מלאי ${sentName}` });
    const draftEdit = page.getByRole("button", { name: `ערוך את מלאי ${draftName}` });
    const statusFilter = page.getByRole("combobox", { name: "סינון לפי סטטוס" });
    const pickStatus = async (label: string) => {
      await statusFilter.click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };

    await expect(page.getByText(`הזינו קטיף: ${expectedDone} מתוך ${expectedTotal}`)).toBeVisible();
    await expect(sentEdit).toBeVisible();
    await expect(draftEdit).toBeVisible();

    // Phone width: the filter and counter stay on screen (wrapped under the
    // search box) and the page does not scroll sideways.
    await page.setViewportSize({ width: 375, height: 800 });
    await expect(statusFilter).toBeVisible();
    await expect(page.getByText(`הזינו קטיף: ${expectedDone} מתוך ${expectedTotal}`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Screenshots only on request, so CI writes no files.
    if (process.env.ORI_SHOTS) await page.screenshot({ path: `${process.env.ORI_SHOTS}/grower-375.png` });
    await page.setViewportSize({ width: 1280, height: 720 });

    await pickStatus("נשלח");
    await expect(sentEdit).toBeVisible();
    await expect(draftEdit).toHaveCount(0);
    // The counter ignores the filter.
    await expect(page.getByText(`הזינו קטיף: ${expectedDone} מתוך ${expectedTotal}`)).toBeVisible();

    await pickStatus("טיוטה");
    await expect(draftEdit).toBeVisible();
    await expect(sentEdit).toHaveCount(0);

    // An impossible combination: the sent grower, filtered to drafts.
    await page.getByRole("searchbox").fill(sentName);
    await expect(page.getByText("אין מגדלים בסטטוס הזה")).toBeVisible();
    await expect(page.getByText("נסה מונח חיפוש או סטטוס אחר.")).toBeVisible();
  });
});
