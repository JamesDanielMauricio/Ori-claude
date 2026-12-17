import { randomUUID } from "node:crypto";

import { db } from "@ori/db";
import {
  companies,
  dailyOrders,
  dailyShops,
  lifecycleSessions,
  notificationOutbox,
  tradingDays,
} from "@ori/db/schema";
import {
  createTestBackofficeAdmin,
  createTestCompany,
  createTestProfile,
  deleteTestBackofficeAdmin,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "@ori/domain/auth/testing";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import {
  LIFECYCLE_ERROR_CODES,
  toCloseArrangementRpcArgs,
  toCloseShopRpcArgs,
  toInitiateBusinessDayRpcArgs,
  toOpenShopRpcArgs,
  toRevertPickToDraftRpcArgs,
  toSetPickClosedRpcArgs,
  toSubmitPickRpcArgs,
  toUpdatePickProductPalletsRpcArgs,
} from "./schemas";
import {
  createTestArrangementRecord,
  createTestGrowerWithProduct,
  createTestOrderProductLine,
  createTestTradingDay,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
  getPickProductLine,
} from "./test-helpers";

// Every test here owns exactly one trading day, start to finish, and
// tears it down in its own afterEach before the next test runs. This
// isn't just tidiness: Lifecycle Invariant 1 ("at most one trading day is
// ever open at a time") is enforced GLOBALLY, not per-fixture, unlike
// every other constraint this project's tests have exercised so far — two
// tests with an open day at the same moment would collide on the exact
// mechanism this suite is trying to prove works. Keeping every test in
// one file, run sequentially (vitest's default — nothing here uses
// `.concurrent`), is what makes that safe.
describe("lifecycle engine", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  async function signedInBackoffice() {
    const company = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(company.id));
    const admin = await createTestProfile({ companyId: company.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(admin.userId));
    return signInTestUser(admin.email, admin.password);
  }

  async function signedInGrowerFor(growerCompanyId: string) {
    const grower = await createTestProfile({ companyId: growerCompanyId, role: "grower" });
    cleanupFns.push(() => deleteTestUser(grower.userId));
    return signInTestUser(grower.email, grower.password);
  }

  it("walks all four phases in order, holding Invariants 1, 2, 3, 4, and 5", async () => {
    // This test alone makes ~15 round trips to the real remote Supabase
    // project (fixtures, sign-ins, four RPC calls, several verifying
    // selects) — comfortably past vitest's 5s default. Letting it time
    // out is actively harmful here, not just slow: vitest moves on to
    // afterEach while this test's own promise chain is still running in
    // the background (Node has no true cancellation), so cleanup can run
    // against a half-populated `cleanupFns` array while the abandoned
    // chain is still creating rows — exactly the kind of FK-violation
    // flake a short timeout would otherwise cause here.
    const submittingGrower = await createTestGrowerWithProduct({ defaultPickupTime: "06:30" });
    cleanupFns.push(() => deleteTestGrowerWithProduct(submittingGrower));
    const noShowGrower = await createTestGrowerWithProduct({ defaultPickupTime: "09:45" });
    cleanupFns.push(() => deleteTestGrowerWithProduct(noShowGrower));
    const customer = await createTestCompany(`לקוח בדיקה ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(customer.id));

    const backoffice = await signedInBackoffice();
    const tradeDate = new Date().toISOString().slice(0, 10);

    // --- Phase 1: Initiate Business Day ---
    const initiate = await backoffice.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs({ tradeDate }),
    );
    expect(initiate.error).toBeNull();
    const day = initiate.data!;
    cleanupFns.push(() => deleteTestTradingDay(day.id));
    expect(day.phase).toBe("initiated");

    // Bootstrap: both growers got a Daily Pick + one pick-product line,
    // starting in Draft.
    const submittingPick = await getDailyPickForGrower(day.id, submittingGrower.companyId);
    const noShowPick = await getDailyPickForGrower(day.id, noShowGrower.companyId);
    expect(submittingPick).toMatchObject({ status: "draft" });
    expect(noShowPick).toMatchObject({ status: "draft" });
    const submittingLine = await getPickProductLine(submittingPick!.id, submittingGrower.varietyId);
    expect(submittingLine).toMatchObject({ palletsPicked: "0.00" });

    // A Daily Arrangement exists for the day, Open.
    const { data: arrangementRows } = await backoffice
      .from("daily_arrangements")
      .select("status")
      .eq("trading_day_id", day.id);
    expect(arrangementRows).toEqual([{ status: "open" }]);

    // Invariant 1: a second initiate, while this one is still open, must
    // fail — not silently orphan the first day's records the way the
    // source did.
    const secondInitiate = await backoffice.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs({ tradeDate }),
    );
    expect(secondInitiate.error).not.toBeNull();
    expect(secondInitiate.error?.code).toBe(LIFECYCLE_ERROR_CODES.DAY_ALREADY_OPEN);

    // The grower submits their pick before the shop even opens — allowed
    // per Invariant 4 ("Phase 1-2: Draft or Submitted").
    const growerClient = await signedInGrowerFor(submittingGrower.companyId);
    const submit = await growerClient.rpc(
      "submit_pick",
      toSubmitPickRpcArgs({ dailyPickId: submittingPick!.id }),
    );
    expect(submit.error).toBeNull();
    // submit_pick snapshots the grower's CURRENT company default onto the
    // pick's own pickup_time (0043) — pickup time is a per-grower setting,
    // not a per-product one, and this snapshot is what keeps this record's
    // collection time stable even if the company default is edited later.
    expect(submit.data).toMatchObject({ status: "submitted", pickup_time: "06:30:00" });

    // --- Phase 2: Open Shop ---
    const openShop = await backoffice.rpc(
      "open_shop",
      toOpenShopRpcArgs({ tradingDayId: day.id, canSeePrices: true }),
    );
    expect(openShop.error).toBeNull();
    expect(openShop.data).toMatchObject({ trading_day_id: day.id, status: "open" });

    const { data: dayAfterOpen } = await backoffice
      .from("trading_days")
      .select("phase")
      .eq("id", day.id)
      .single();
    expect(dayAfterOpen).toMatchObject({ phase: "shop_open" });

    // Bootstrap: the active customer got a Daily Order header.
    const { data: orderRows } = await backoffice
      .from("daily_orders")
      .select("status")
      .eq("trading_day_id", day.id)
      .eq("customer_company_id", customer.id);
    expect(orderRows).toEqual([{ status: "open" }]);

    // --- Phase 3: Close Shop ---
    const sessionCountBeforeClose = await backoffice
      .from("lifecycle_sessions")
      .select("id", { count: "exact", head: true })
      .eq("trading_day_id", day.id);

    const closeShop = await backoffice.rpc(

      "close_shop",

      toCloseShopRpcArgs({ tradingDayId: day.id }),

    );
    expect(closeShop.error).toBeNull();
    expect(closeShop.data).toMatchObject({ trading_day_id: day.id, session_type: "close_shop" });

    const { data: dayAfterCloseShop } = await backoffice
      .from("trading_days")
      .select("phase")
      .eq("id", day.id)
      .single();
    expect(dayAfterCloseShop).toMatchObject({ phase: "shop_closed" });

    const { data: shopAfterClose } = await backoffice
      .from("daily_shops")
      .select("status")
      .eq("trading_day_id", day.id)
      .single();
    expect(shopAfterClose).toMatchObject({ status: "closed" });

    // Invariant 5: exactly one session logged for this real close.
    const sessionCountAfterClose = await backoffice
      .from("lifecycle_sessions")
      .select("id", { count: "exact", head: true })
      .eq("trading_day_id", day.id);
    expect((sessionCountAfterClose.count ?? 0) - (sessionCountBeforeClose.count ?? 0)).toBe(1);

    // The no-show grower's pick is still open — this is legitimate at
    // phase 3 (Invariant 4: picks stay open through phase 3).
    const noShowPickBeforeClose = await getDailyPickForGrower(day.id, noShowGrower.companyId);
    expect(noShowPickBeforeClose).toMatchObject({ status: "draft" });

    // --- Phase 4: Close Arrangement (terminal) ---
    const closeArrangement = await backoffice.rpc(
      "close_arrangement",
      toCloseArrangementRpcArgs({ tradingDayId: day.id }),
    );
    expect(closeArrangement.error).toBeNull();
    expect(closeArrangement.data).toMatchObject({ trading_day_id: day.id, session_type: "end_the_day" });

    const { data: dayAfterClose } = await backoffice
      .from("trading_days")
      .select("phase")
      .eq("id", day.id)
      .single();
    expect(dayAfterClose).toMatchObject({ phase: "closed" });

    const { data: arrangementAfterClose } = await backoffice
      .from("daily_arrangements")
      .select("status, closed_at")
      .eq("trading_day_id", day.id)
      .single();
    expect(arrangementAfterClose?.status).toBe("closed");
    expect(arrangementAfterClose?.closed_at).not.toBeNull();

    // Invariant 4: EVERY pick for the day is Closed, including the
    // no-show — surfaced, not silently folded in, via this session's
    // metadata.
    const submittingPickAfterClose = await getDailyPickForGrower(day.id, submittingGrower.companyId);
    const noShowPickAfterClose = await getDailyPickForGrower(day.id, noShowGrower.companyId);
    expect(submittingPickAfterClose).toMatchObject({ status: "closed" });
    expect(noShowPickAfterClose).toMatchObject({ status: "closed" });

    // close_arrangement's mass pick-close backfills pickup_time (from the
    // grower's current company default) AND submitted_at (0043/0044) for a
    // pick that never went through submit_pick — the no-show — while
    // leaving a pick that already captured its own values at submission
    // untouched.
    const { data: picksAfterClose } = await backoffice
      .from("daily_picks")
      .select("grower_company_id, pickup_time, submitted_at")
      .in("id", [submittingPick!.id, noShowPick!.id]);
    expect(picksAfterClose).toContainEqual(
      expect.objectContaining({
        grower_company_id: submittingGrower.companyId,
        pickup_time: "06:30:00",
        submitted_at: submit.data!.submitted_at,
      }),
    );
    const noShowAfterClose = picksAfterClose!.find(
      (row) => row.grower_company_id === noShowGrower.companyId,
    );
    expect(noShowAfterClose).toMatchObject({ pickup_time: "09:45:00" });
    expect(noShowAfterClose!.submitted_at).not.toBeNull();

    const metadata = closeArrangement.data!.metadata as {
      draftPicksForceClosed: Array<{ dailyPickId: string; growerCompanyId: string }>;
    };
    // Scoped to this test's own two growers rather than asserting the list
    // has exactly one entry. initiate_business_day bootstraps a pick for
    // EVERY active grower with in-season products (0011/0015), so on a
    // database that holds anything besides this fixture — seeded demo
    // growers, another suite's leftovers — every one of those growers is
    // also a no-show and lands in this list. The invariant under test is
    // "the no-show is surfaced, the submitter is not", which is what these
    // two assertions say; the total count was only ever a proxy for it that
    // happened to hold while the database was empty.
    expect(metadata.draftPicksForceClosed).toContainEqual(
      expect.objectContaining({
        dailyPickId: noShowPick!.id,
        growerCompanyId: noShowGrower.companyId,
      }),
    );
    expect(metadata.draftPicksForceClosed).not.toContainEqual(
      expect.objectContaining({ growerCompanyId: submittingGrower.companyId }),
    );

    // Invariant 3: there is no App Settings singleton to "reset" — the
    // real test is that the day's records stay reachable via their FK
    // (already proven above) and that closing this day does not block
    // the very next initiate. No stale reference, no manual field-clear.
    const nextDayInitiate = await backoffice.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs({ tradeDate }),
    );
    expect(nextDayInitiate.error).toBeNull();
    cleanupFns.push(() => deleteTestTradingDay(nextDayInitiate.data!.id));
  }, 45000);

  it("initiate_business_day and open_shop each reject a concurrent double-call — the R7 guard", async () => {
    const backoffice = await signedInBackoffice();
    const tradeDate = new Date().toISOString().slice(0, 10);

    const [firstInitiate, secondInitiate] = await Promise.all([
      backoffice.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate })),
      backoffice.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate })),
    ]);

    const initiateResults = [firstInitiate, secondInitiate];
    const succeeded = initiateResults.filter((r) => r.error === null);
    const failed = initiateResults.filter((r) => r.error !== null);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.error?.code).toBe(LIFECYCLE_ERROR_CODES.DAY_ALREADY_OPEN);

    const dayId = succeeded[0]!.data!.id;
    cleanupFns.push(() => deleteTestTradingDay(dayId));

    const [firstOpen, secondOpen] = await Promise.all([
      backoffice.rpc("open_shop", toOpenShopRpcArgs({ tradingDayId: dayId, canSeePrices: true })),
      backoffice.rpc("open_shop", toOpenShopRpcArgs({ tradingDayId: dayId, canSeePrices: true })),
    ]);

    const openResults = [firstOpen, secondOpen];
    const openSucceeded = openResults.filter((r) => r.error === null);
    const openFailed = openResults.filter((r) => r.error !== null);
    expect(openSucceeded).toHaveLength(1);
    expect(openFailed).toHaveLength(1);
    // Either the unique constraint on daily_shops.trading_day_id fires
    // (SHOP_ALREADY_OPEN), or — because open_shop locks the trading_days
    // row with `for update` before it ever inserts — the second call's
    // SELECT blocks on the first's lock, re-reads the now-committed
    // phase, and rejects on the phase check instead (INVALID_STATE)
    // before it ever reaches the insert. Both are the real guard doing
    // its job; which one fires is a legitimate implementation detail of
    // how the row lock happens to interleave, not something this test
    // should pin to one path.
    expect([LIFECYCLE_ERROR_CODES.SHOP_ALREADY_OPEN, LIFECYCLE_ERROR_CODES.INVALID_STATE]).toContain(
      openFailed[0]!.error?.code,
    );

    // Only one daily_shops row exists for the day, regardless of the race.
    const { data: shops } = await backoffice.from("daily_shops").select("id").eq("trading_day_id", dayId);
    expect(shops).toHaveLength(1);
  });

  it("every phase transition rejects an out-of-order call and logs nothing on that failure — Invariant 5", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "initiated" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    // open_shop expects "initiated" — force the day one phase past that
    // by hand (bypassing the RPC, so this is a single, non-concurrent
    // call exercising the phase check on its own, independent of the
    // `for update` locking that also happens to catch a genuine race).
    await backoffice.from("trading_days").update({ phase: "shop_open" }).eq("id", day.id);
    const openShopOutOfOrder = await backoffice.rpc(
      "open_shop",
      toOpenShopRpcArgs({ tradingDayId: day.id, canSeePrices: true }),
    );
    expect(openShopOutOfOrder.error).not.toBeNull();
    expect(openShopOutOfOrder.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    await backoffice.from("trading_days").update({ phase: "initiated" }).eq("id", day.id);

    // The day is only "initiated" — close_shop expects "shop_open".
    const closeShop = await backoffice.rpc(
      "close_shop",
      toCloseShopRpcArgs({ tradingDayId: day.id }),
    );
    expect(closeShop.error).not.toBeNull();
    expect(closeShop.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    const { count: sessionsAfterFailedCloseShop } = await backoffice
      .from("lifecycle_sessions")
      .select("id", { count: "exact", head: true })
      .eq("trading_day_id", day.id);
    expect(sessionsAfterFailedCloseShop).toBe(0);

    // Same for close_arrangement — the day hasn't even reached
    // "shop_closed" yet.
    const closeArrangement = await backoffice.rpc(
      "close_arrangement",
      toCloseArrangementRpcArgs({ tradingDayId: day.id }),
    );
    expect(closeArrangement.error).not.toBeNull();
    expect(closeArrangement.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    // Since 0122 it closes only the day it names: a day that doesn't exist
    // is refused, and the open day is not closed in its place.
    const closeUnknownDay = await backoffice.rpc(
      "close_arrangement",
      toCloseArrangementRpcArgs({ tradingDayId: randomUUID() }),
    );
    expect(closeUnknownDay.error?.code).toBe(LIFECYCLE_ERROR_CODES.NOT_FOUND);

    const { count: sessionsAfterFailedCloseArrangement } = await backoffice
      .from("lifecycle_sessions")
      .select("id", { count: "exact", head: true })
      .eq("trading_day_id", day.id);
    expect(sessionsAfterFailedCloseArrangement).toBe(0);

    // The day's phase itself never moved — a rejected transition is a
    // true no-op, not a partial one.
    const { data: dayNow } = await backoffice.from("trading_days").select("phase").eq("id", day.id).single();
    expect(dayNow).toMatchObject({ phase: "initiated" });
  });

  it("close_shop rejects a genuinely concurrent double-call — two real rpc() calls racing via Promise.all", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "shop_open" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));
    const directShop = await backoffice
      .from("daily_shops")
      .insert({ trading_day_id: day.id, opened_by: admin.userId })
      .select()
      .single();
    expect(directShop.error).toBeNull();

    // Both calls are fired before either is awaited — this is a genuine
    // race, not two sequential calls where the second trivially fails
    // because the first already committed.
    const [first, second] = await Promise.all([
      backoffice.rpc("close_shop", toCloseShopRpcArgs({ tradingDayId: day.id })),
      backoffice.rpc("close_shop", toCloseShopRpcArgs({ tradingDayId: day.id })),
    ]);

    const results = [first, second];
    const succeeded = results.filter((r) => r.error === null);
    const failed = results.filter((r) => r.error !== null);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    // The loser's SELECT ... FOR UPDATE blocks on the winner's row lock,
    // then re-reads the now-committed phase ("shop_closed") and fails the
    // explicit phase check — not a unique-constraint race, since nothing
    // here is uniquely constrained; this IS the guard in action.
    expect(failed[0]!.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    const { data: sessions } = await backoffice
      .from("lifecycle_sessions")
      .select("id")
      .eq("trading_day_id", day.id)
      .eq("session_type", "close_shop");
    expect(sessions).toHaveLength(1);

    const { data: dayAfter } = await backoffice.from("trading_days").select("phase").eq("id", day.id).single();
    expect(dayAfter).toMatchObject({ phase: "shop_closed" });
  });

  it("close_arrangement rejects a genuinely concurrent double-call — two real rpc() calls racing via Promise.all", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "shop_closed" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));
    const directArrangement = await backoffice
      .from("daily_arrangements")
      .insert({ trading_day_id: day.id, status: "open" })
      .select()
      .single();
    expect(directArrangement.error).toBeNull();

    const [first, second] = await Promise.all([
      backoffice.rpc("close_arrangement", toCloseArrangementRpcArgs({ tradingDayId: day.id })),
      backoffice.rpc("close_arrangement", toCloseArrangementRpcArgs({ tradingDayId: day.id })),
    ]);

    const results = [first, second];
    const succeeded = results.filter((r) => r.error === null);
    const failed = results.filter((r) => r.error !== null);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    // Since 0122 both calls name the day, and lock its row by id. The
    // loser's SELECT ... FOR UPDATE waits for the winner, then reads the
    // now-committed phase "closed" and is refused as "already closed"
    // (INVALID_STATE). Before 0122 it looked for "the day that isn't
    // closed", found none, and answered NOT_FOUND instead.
    expect(failed[0]!.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    expect(failed[0]!.error?.message).toMatch(
      /^INVALID_STATE: the trading day of \S+ is already closed/,
    );

    // This is the exact scenario the source's documented double-click bug
    // produced (a duplicate Session row) — here there is exactly one.
    const { data: sessions } = await backoffice
      .from("lifecycle_sessions")
      .select("id")
      .eq("trading_day_id", day.id)
      .eq("session_type", "end_the_day");
    expect(sessions).toHaveLength(1);

    const { data: dayAfter } = await backoffice.from("trading_days").select("phase").eq("id", day.id).single();
    expect(dayAfter).toMatchObject({ phase: "closed" });
  });

  // Migration 0123, the shop dialogs' counterpart of 0122's close-day test
  // (arrangement.test.ts): "פתיחת חנות" and "סגירת חנות" used to act on
  // whichever day was open. A dialog opened for day A and confirmed after A
  // had run its whole day and day B had started acted on B: it opened B's
  // shop (sending every customer B's "the shop is open" message) or closed
  // it. Now each sends A's id, and the function acts on that day only.
  it("open_shop and close_shop act only on the day they name: stale confirms for an earlier day leave the next day untouched", async () => {
    const backoffice = await signedInBackoffice();
    // An active customer, so opening a shop really queues a "shop is open"
    // message and creates an order (open_shop writes one of each per active
    // customer): a wrong open of B would show in B's footprint.
    const customer = await createTestCompany(`Test Active Customer ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(customer.id));
    const today = new Date().toISOString().slice(0, 10);
    const nextDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    // Day A, with the open-shop dialog opened for it (and later the
    // close-shop dialog): each keeps A's id. A then runs its whole day.
    const initiateA = await backoffice.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs({ tradeDate: today }),
    );
    expect(initiateA.error).toBeNull();
    const dayA = initiateA.data!;
    cleanupFns.push(() => deleteTestTradingDay(dayA.id));
    const dialogForA = { tradingDayId: dayA.id };
    expect(
      (await backoffice.rpc("open_shop", toOpenShopRpcArgs({ ...dialogForA, canSeePrices: true })))
        .error,
    ).toBeNull();
    expect((await backoffice.rpc("close_shop", toCloseShopRpcArgs(dialogForA))).error).toBeNull();
    expect(
      (await backoffice.rpc("close_arrangement", toCloseArrangementRpcArgs(dialogForA))).error,
    ).toBeNull();

    // Day B starts.
    const initiateB = await backoffice.rpc(
      "initiate_business_day",
      toInitiateBusinessDayRpcArgs({ tradeDate: nextDate }),
    );
    expect(initiateB.error).toBeNull();
    const dayB = initiateB.data!;
    cleanupFns.push(() => deleteTestTradingDay(dayB.id));

    // Everything opening or closing B's shop writes, read straight from the
    // database. Outbox rows without their delivery columns, which the
    // WhatsApp sender may change at any moment.
    async function footprintOfB() {
      const [day] = await db.select().from(tradingDays).where(eq(tradingDays.id, dayB.id));
      const shops = await db.select().from(dailyShops).where(eq(dailyShops.tradingDayId, dayB.id));
      const orders = await db
        .select()
        .from(dailyOrders)
        .where(eq(dailyOrders.tradingDayId, dayB.id))
        .orderBy(dailyOrders.id);
      const outbox = await db
        .select({ id: notificationOutbox.id, templateKey: notificationOutbox.templateKey })
        .from(notificationOutbox)
        .where(eq(notificationOutbox.tradingDayId, dayB.id))
        .orderBy(notificationOutbox.id);
      const sessions = await db
        .select()
        .from(lifecycleSessions)
        .where(eq(lifecycleSessions.tradingDayId, dayB.id))
        .orderBy(lifecycleSessions.id);
      return { day, shops, orders, outbox, sessions };
    }

    // A's old open-shop dialog is confirmed: refused, naming A's date, and
    // B has no shop, no orders and no "shop is open" messages.
    const started = await footprintOfB();
    expect(started.day?.phase).toBe("initiated");
    expect(started.shops).toEqual([]);
    expect(started.orders).toEqual([]);
    const staleOpen = await backoffice.rpc(
      "open_shop",
      toOpenShopRpcArgs({ ...dialogForA, canSeePrices: true }),
    );
    expect(staleOpen.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    expect(staleOpen.error?.message).toBe(
      `INVALID_STATE: cannot open shop — the trading day of ${dayA.trade_date} is in phase closed, expected initiated`,
    );
    expect(await footprintOfB()).toEqual(started);

    // A page from before 0123 calls the forms without a day (left out of the
    // generated types on purpose, hence the untyped client): refused with a
    // Hebrew "refresh", nothing written.
    const oldPage = backoffice as unknown as SupabaseClient;
    const oldOpen = await oldPage.rpc("open_shop", { p_can_see_prices: true });
    expect(oldOpen.error?.code).toBe(LIFECYCLE_ERROR_CODES.REFRESH_REQUIRED);
    expect(oldOpen.error?.message).toContain("רעננו את הדף");
    expect(await footprintOfB()).toEqual(started);

    // A fresh dialog opens B's shop.
    const openB = await backoffice.rpc(
      "open_shop",
      toOpenShopRpcArgs({ tradingDayId: dayB.id, canSeePrices: true }),
    );
    expect(openB.error).toBeNull();
    expect(openB.data).toMatchObject({ trading_day_id: dayB.id, status: "open" });
    const opened = await footprintOfB();
    expect(opened.day?.phase).toBe("shop_open");
    expect(opened.orders.map((order) => order.customerCompanyId)).toContain(customer.id);
    expect(opened.outbox.filter((row) => row.templateKey === "shop_open")).not.toEqual([]);

    // A's old close-shop dialog is confirmed: refused, and B's shop stays
    // open for its customers.
    const staleClose = await backoffice.rpc("close_shop", toCloseShopRpcArgs(dialogForA));
    expect(staleClose.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    expect(staleClose.error?.message).toBe(
      `INVALID_STATE: cannot close shop — the trading day of ${dayA.trade_date} is in phase closed, expected shop_open`,
    );
    const oldClose = await oldPage.rpc("close_shop");
    expect(oldClose.error?.code).toBe(LIFECYCLE_ERROR_CODES.REFRESH_REQUIRED);
    expect(await footprintOfB()).toEqual(opened);

    // A fresh dialog closes B's shop.
    const closeB = await backoffice.rpc(
      "close_shop",
      toCloseShopRpcArgs({ tradingDayId: dayB.id }),
    );
    expect(closeB.error).toBeNull();
    expect(closeB.data).toMatchObject({ trading_day_id: dayB.id, session_type: "close_shop" });
    const closed = await footprintOfB();
    expect(closed.day?.phase).toBe("shop_closed");
    expect(closed.shops.map((shop) => shop.status)).toEqual(["closed"]);
  }, 45000);

  it("the arrangement-edit rule: pallets_picked can never drop below what's already arranged", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const customer = await createTestCompany(`לקוח בדיקה ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(customer.id));

    // Created directly at "shop_closed" (not via initiate_business_day)
    // since this test needs a specific phase and its own hand-built pick
    // line, not a full bootstrap — the bootstrap itself is covered by the
    // first test in this file.
    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "shop_closed" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const growerClient = await signedInGrowerFor(grower.companyId);

    // createTestTradingDay is a direct insert — unlike
    // initiate_business_day, it doesn't create the day's Daily
    // Arrangement, so that (and the pick line below) is built by hand too.
    const directArrangement = await backoffice
      .from("daily_arrangements")
      .insert({ trading_day_id: day.id, status: "open" })
      .select()
      .single();
    expect(directArrangement.error).toBeNull();

    const directPick = await backoffice
      .from("daily_picks")
      .insert({ trading_day_id: day.id, grower_company_id: grower.companyId, status: "submitted" })
      .select()
      .single();
    expect(directPick.error).toBeNull();
    const dailyPickId = directPick.data!.id;

    const directLine = await backoffice
      .from("daily_pick_products")
      .insert({ daily_pick_id: dailyPickId, product_variety_id: grower.varietyId, pallets_picked: 10 })
      .select()
      .single();
    expect(directLine.error).toBeNull();
    const lineId = directLine.data!.id;

    const orderLine = await createTestOrderProductLine(day.id, customer.id, grower.varietyId, 6);
    await createTestArrangementRecord({
      dailyArrangementId: directArrangement.data!.id,
      dailyPickProductId: lineId,
      dailyOrderProductId: orderLine.id,
      customerCompanyId: customer.id,
      quantityPallets: 6,
    });

    // Below the arranged floor (6) — rejected.
    const belowFloor = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 5 }),
    );
    expect(belowFloor.error).not.toBeNull();
    expect(belowFloor.error?.code).toBe(LIFECYCLE_ERROR_CODES.ARRANGED_FLOOR_VIOLATION);

    // Exactly at the floor — allowed (the boundary case).
    const atFloor = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 6 }),
    );
    expect(atFloor.error).toBeNull();
    // PostgREST/supabase-js parses `numeric` columns as JS numbers here
    // (unlike Drizzle's own numeric mapping, which is a string — see
    // getPickProductLine's assertion above, read via Drizzle directly).
    expect(atFloor.data).toMatchObject({ pallets_picked: 6 });

    // Above the floor — trivially allowed.
    const aboveFloor = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 20 }),
    );
    expect(aboveFloor.error).toBeNull();
    expect(aboveFloor.data).toMatchObject({ pallets_picked: 20 });

    // A different grower can't touch this line at all.
    const otherGrower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(otherGrower));
    const otherGrowerClient = await signedInGrowerFor(otherGrower.companyId);
    const forbidden = await otherGrowerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 100 }),
    );
    expect(forbidden.error).not.toBeNull();
    expect(forbidden.error?.code).toBe(LIFECYCLE_ERROR_CODES.FORBIDDEN);
  }, 30000);

  it("a closed pick rejects further edits, and submit_pick is forward-only and grower-scoped", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "initiated" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const growerClient = await signedInGrowerFor(grower.companyId);

    const directPick = await backoffice
      .from("daily_picks")
      .insert({ trading_day_id: day.id, grower_company_id: grower.companyId, status: "draft" })
      .select()
      .single();
    const dailyPickId = directPick.data!.id;
    const directLine = await backoffice
      .from("daily_pick_products")
      .insert({ daily_pick_id: dailyPickId, product_variety_id: grower.varietyId, pallets_picked: 0 })
      .select()
      .single();
    const lineId = directLine.data!.id;

    // Draft -> Submitted: allowed.
    const submit = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(submit.error).toBeNull();
    expect(submit.data).toMatchObject({ status: "submitted" });

    // Submitting again (not draft anymore): rejected, forward-only.
    const resubmit = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(resubmit.error).not.toBeNull();
    expect(resubmit.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    // A grower can still edit a Submitted pick's lines.
    const editWhileSubmitted = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 7 }),
    );
    expect(editWhileSubmitted.error).toBeNull();

    // Force the pick closed directly (standing in for close_arrangement's
    // mass-close, already covered end to end in the first test).
    await backoffice.from("daily_picks").update({ status: "closed" }).eq("id", dailyPickId);

    const editWhileClosed = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked: 8 }),
    );
    expect(editWhileClosed.error).not.toBeNull();
    expect(editWhileClosed.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    // Another grower's client can't submit or edit this pick either.
    const otherGrower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(otherGrower));
    const otherGrowerClient = await signedInGrowerFor(otherGrower.companyId);
    const forbiddenSubmit = await otherGrowerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(forbiddenSubmit.error).not.toBeNull();
    expect(forbiddenSubmit.error?.code).toBe(LIFECYCLE_ERROR_CODES.FORBIDDEN);
  }, 30000);

  // revert_pick_to_draft (0044) is the one deliberate exception to this
  // module's otherwise forward-only rule. It was the arrangement board's truck
  // icon until migration 0062 gave the truck a different job — closing and
  // reopening a pick (see set_pick_closed's test below); nothing in the app
  // calls it now, and it stays covered because it is still deployed. Proves:
  // backoffice-only, only accepts a submitted pick, clears
  // submitted_at AND the pickup_time snapshot (0043) so a later
  // re-submission captures the company's default fresh rather than the
  // stale one from before the revert, and a closed pick can never be
  // reverted.
  it("revert_pick_to_draft is backoffice-only, only reverts a submitted pick, and clears its pickup_time snapshot for a fresh re-submission", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const grower = await createTestGrowerWithProduct({ defaultPickupTime: "07:00" });
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "initiated" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const growerClient = await signedInGrowerFor(grower.companyId);

    const directPick = await backoffice
      .from("daily_picks")
      .insert({ trading_day_id: day.id, grower_company_id: grower.companyId, status: "draft" })
      .select()
      .single();
    const dailyPickId = directPick.data!.id;

    // Still draft: nothing to revert.
    const revertWhileDraft = await backoffice.rpc(
      "revert_pick_to_draft",
      toRevertPickToDraftRpcArgs({ dailyPickId }),
    );
    expect(revertWhileDraft.error).not.toBeNull();
    expect(revertWhileDraft.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    const submit = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(submit.error).toBeNull();
    expect(submit.data).toMatchObject({ status: "submitted", pickup_time: "07:00:00" });

    // The grower can't revert their own submission — this is a
    // distributor-side control, unlike submit_pick's "owning grower, or
    // backoffice".
    const forbidden = await growerClient.rpc(
      "revert_pick_to_draft",
      toRevertPickToDraftRpcArgs({ dailyPickId }),
    );
    expect(forbidden.error).not.toBeNull();
    expect(forbidden.error?.code).toBe(LIFECYCLE_ERROR_CODES.FORBIDDEN);

    const revert = await backoffice.rpc("revert_pick_to_draft", toRevertPickToDraftRpcArgs({ dailyPickId }));
    expect(revert.error).toBeNull();
    expect(revert.data).toMatchObject({ status: "draft", submitted_at: null, pickup_time: null });

    // The distributor changes the grower's default before it's submitted
    // again — proves the clear-on-revert is what lets the next submission
    // pick up the NEW value rather than replaying the stale one.
    await db.update(companies).set({ defaultPickupTime: "11:15" }).where(eq(companies.id, grower.companyId));

    const resubmit = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(resubmit.error).toBeNull();
    expect(resubmit.data).toMatchObject({ status: "submitted", pickup_time: "11:15:00" });

    // Force the pick closed (standing in for close_arrangement's mass
    // close) — a closed pick can never be reverted either.
    await backoffice.from("daily_picks").update({ status: "closed" }).eq("id", dailyPickId);
    const revertWhileClosed = await backoffice.rpc(
      "revert_pick_to_draft",
      toRevertPickToDraftRpcArgs({ dailyPickId }),
    );
    expect(revertWhileClosed.error).not.toBeNull();
    expect(revertWhileClosed.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
  }, 30000);

  // set_pick_closed (0062) is the arrangement board's truck icon: it closes a
  // pick and, pressed again, puts it back the way it was. Proves what the screen
  // relies on — closing leaves submitted_at and pickup_time alone; reopening goes
  // back to Submitted for a pick that had been sent and to Draft for one that had
  // not; a save's own steps (save_pick_lines, then submit_pick) move a pick to
  // Submitted and never to Closed, which is the reported bug (they used to light
  // the truck); a closed pick refuses edits; the call is idempotent; only a
  // backoffice caller can use it, through the function or by writing the column;
  // and once the trading day has ended it can reopen nothing.
  it("set_pick_closed closes a pick and reopens it to the state it was in, is never reached by a save, is backoffice-only, and is refused once the day has ended", async () => {
    const backoffice = await signedInBackoffice();
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));

    const grower = await createTestGrowerWithProduct({ defaultPickupTime: "07:00" });
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "initiated" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const growerClient = await signedInGrowerFor(grower.companyId);

    const directPick = await backoffice
      .from("daily_picks")
      .insert({ trading_day_id: day.id, grower_company_id: grower.companyId, status: "draft" })
      .select()
      .single();
    const dailyPickId = directPick.data!.id;
    const directLine = await backoffice
      .from("daily_pick_products")
      .insert({
        daily_pick_id: dailyPickId,
        product_variety_id: grower.varietyId,
        pallets_picked: 0,
      })
      .select()
      .single();
    const lineId = directLine.data!.id;

    const setClosed = (closed: boolean) =>
      backoffice.rpc("set_pick_closed", toSetPickClosedRpcArgs({ dailyPickId, closed }));
    const editLine = (palletsPicked: number) =>
      growerClient.rpc(
        "update_pick_product_pallets",
        toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: lineId, palletsPicked }),
      );

    // A Draft pick: closing it leaves submitted_at and pickup_time as they were
    // (empty), and a closed pick can't be edited.
    const closeDraft = await setClosed(true);
    expect(closeDraft.error).toBeNull();
    expect(closeDraft.data).toMatchObject({
      status: "closed",
      submitted_at: null,
      pickup_time: null,
    });
    const editWhileClosed = await editLine(5);
    expect(editWhileClosed.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);

    // Reopening it brings back a Draft — and editing works again.
    const reopenDraft = await setClosed(false);
    expect(reopenDraft.error).toBeNull();
    expect(reopenDraft.data).toMatchObject({ status: "draft", submitted_at: null });
    expect((await editLine(5)).error).toBeNull();

    // The reported bug: what a save does to a pick is send it (submit_pick) —
    // Submitted, never Closed — so the truck, which is lit on Closed alone,
    // stays unlit.
    const submit = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(submit.error).toBeNull();
    expect(submit.data).toMatchObject({ status: "submitted", pickup_time: "07:00:00" });

    // A Submitted pick: closing keeps its submitted_at and pickup_time...
    const closeSubmitted = await setClosed(true);
    expect(closeSubmitted.error).toBeNull();
    expect(closeSubmitted.data).toMatchObject({
      status: "closed",
      submitted_at: submit.data!.submitted_at,
      pickup_time: "07:00:00",
    });
    // ...closing it again (a double-click) writes nothing...
    const closeAgain = await setClosed(true);
    expect(closeAgain.error).toBeNull();
    expect(closeAgain.data).toMatchObject({
      status: "closed",
      updated_at: closeSubmitted.data!.updated_at,
    });
    // ...and reopening it goes back to Submitted, not to Draft — the previous
    // state, as the truck promises.
    const reopenSubmitted = await setClosed(false);
    expect(reopenSubmitted.error).toBeNull();
    expect(reopenSubmitted.data).toMatchObject({
      status: "submitted",
      submitted_at: submit.data!.submitted_at,
      pickup_time: "07:00:00",
    });
    const reopenAgain = await setClosed(false);
    expect(reopenAgain.error).toBeNull();
    expect(reopenAgain.data).toMatchObject({
      status: "submitted",
      updated_at: reopenSubmitted.data!.updated_at,
    });

    // A grower cannot press the truck — their own pick's included — and cannot
    // close a pick by writing the column either (a grower has no update policy
    // on daily_picks, so Row Level Security filters the write).
    const forbidden = await growerClient.rpc(
      "set_pick_closed",
      toSetPickClosedRpcArgs({ dailyPickId, closed: true }),
    );
    expect(forbidden.error?.code).toBe(LIFECYCLE_ERROR_CODES.FORBIDDEN);
    await growerClient.from("daily_picks").update({ status: "closed" }).eq("id", dailyPickId);
    const afterGrowerWrite = await backoffice
      .from("daily_picks")
      .select("status")
      .eq("id", dailyPickId)
      .single();
    expect(afterGrowerWrite.data!.status).toBe("submitted");

    // Input the function refuses: a pick that doesn't exist, and a missing
    // true/false (which must never be read as "reopen").
    const unknown = await backoffice.rpc(
      "set_pick_closed",
      toSetPickClosedRpcArgs({ dailyPickId: randomUUID(), closed: true }),
    );
    expect(unknown.error?.code).toBe(LIFECYCLE_ERROR_CODES.NOT_FOUND);
    const noAnswer = await backoffice.rpc("set_pick_closed", {
      p_daily_pick_id: dailyPickId,
      p_closed: null as unknown as boolean,
    });
    expect(noAnswer.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_INPUT);

    // The day ends: close_arrangement leaves every pick Closed and the day's
    // phase 'closed' (stood in for directly, as the tests above do). From here
    // the pick can be neither reopened nor closed — a Closed pick is now final.
    expect((await setClosed(true)).error).toBeNull();
    await backoffice.from("trading_days").update({ phase: "closed" }).eq("id", day.id);
    const reopenAfterDay = await setClosed(false);
    expect(reopenAfterDay.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    const closeAfterDay = await setClosed(true);
    expect(closeAfterDay.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
    const finalRow = await backoffice
      .from("daily_picks")
      .select("status")
      .eq("id", dailyPickId)
      .single();
    expect(finalRow.data!.status).toBe("closed");
  }, 30000);

  it("open_shop enqueues one shop_open notification per active customer, none for an inactive one — id 4", async () => {
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));
    const backoffice = await signInTestUser(admin.email, admin.password);

    const activeCustomer = await createTestCompany(`Test Active Customer ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(activeCustomer.id));
    const inactiveCustomer = await createTestCompany(`Test Inactive Customer ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(inactiveCustomer.id));
    await backoffice.from("companies").update({ status: "inactive" }).eq("id", inactiveCustomer.id);

    const tradeDate = new Date().toISOString().slice(0, 10);
    const initiate = await backoffice.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate }));
    expect(initiate.error).toBeNull();
    const day = initiate.data!;
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const openShop = await backoffice.rpc(

      "open_shop",

      toOpenShopRpcArgs({ tradingDayId: day.id, canSeePrices: true }),

    );
    expect(openShop.error).toBeNull();

    const activeRows = await db
      .select()
      .from(notificationOutbox)
      .where(eq(notificationOutbox.recipientCompanyId, activeCustomer.id));
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0]).toMatchObject({
      templateKey: "shop_open",
      recipientType: "customer",
      tradingDayId: day.id,
    });

    const inactiveRows = await db
      .select()
      .from(notificationOutbox)
      .where(eq(notificationOutbox.recipientCompanyId, inactiveCustomer.id));
    expect(inactiveRows).toHaveLength(0);
  }, 30000);

  it("update_pick_product_pallets queues pick_updated for the grower's own company only when the grower edits — id 3", async () => {
    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));
    const backoffice = await signInTestUser(admin.email, admin.password);

    const grower = await createTestGrowerWithProduct();
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));

    const tradeDate = new Date().toISOString().slice(0, 10);
    const initiate = await backoffice.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate }));
    expect(initiate.error).toBeNull();
    const day = initiate.data!;
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const pick = await getDailyPickForGrower(day.id, grower.companyId);
    const line = await getPickProductLine(pick!.id, grower.varietyId);

    // Backoffice editing on the grower's behalf (distributor-grower
    // screen) must NOT self-notify.
    const backofficeEdit = await backoffice.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: line!.id, palletsPicked: 3 }),
    );
    expect(backofficeEdit.error).toBeNull();
    const afterBackofficeEdit = await db
      .select()
      .from(notificationOutbox)
      .where(eq(notificationOutbox.recipientCompanyId, admin.companyId));
    expect(afterBackofficeEdit).toHaveLength(0);

    // The grower editing their own line queues one pick_updated row for the
    // grower's own company (0107) — and none for the office.
    const growerClient = await signedInGrowerFor(grower.companyId);
    const growerEdit = await growerClient.rpc(
      "update_pick_product_pallets",
      toUpdatePickProductPalletsRpcArgs({ dailyPickProductId: line!.id, palletsPicked: 6 }),
    );
    expect(growerEdit.error).toBeNull();

    const afterGrowerEdit = await db
      .select()
      .from(notificationOutbox)
      .where(eq(notificationOutbox.recipientCompanyId, grower.companyId));
    const growerPickUpdated = afterGrowerEdit.filter((r) => r.templateKey === "pick_updated");
    expect(growerPickUpdated).toHaveLength(1);
    expect(growerPickUpdated[0]).toMatchObject({
      templateKey: "pick_updated",
      recipientType: "grower",
      recipientCompanyId: grower.companyId,
      tradingDayId: day.id,
    });
    const officeAfterGrowerEdit = await db
      .select()
      .from(notificationOutbox)
      .where(eq(notificationOutbox.recipientCompanyId, admin.companyId));
    expect(officeAfterGrowerEdit).toHaveLength(0);
  }, 30000);
});

// Migration 0105: Bubble lets a grower change the day's pickup time on their
// own picking screen until the pick is closed. set_pick_closed's truck is the
// "closed" switch; submit_pick used to overwrite the time with the company
// default every time, so a time the grower chose is now kept.
describe("the grower sets the day's pickup time (0105)", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  // One grower with a default time of 07:00, a draft pick on an open day, and
  // sessions for the grower and for backoffice.
  async function setUp() {
    const office = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(office.id));
    const bo = await createTestProfile({ companyId: office.id, role: "backoffice" });
    cleanupFns.push(() => deleteTestUser(bo.userId));
    const backoffice = await signInTestUser(bo.email, bo.password);

    const admin = await createTestBackofficeAdmin();
    cleanupFns.push(() => deleteTestBackofficeAdmin(admin));
    const grower = await createTestGrowerWithProduct({ defaultPickupTime: "07:00" });
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const day = await createTestTradingDay({ initiatedByUserId: admin.userId, phase: "initiated" });
    cleanupFns.push(() => deleteTestTradingDay(day.id));

    const profile = await createTestProfile({ companyId: grower.companyId, role: "grower" });
    cleanupFns.push(() => deleteTestUser(profile.userId));
    const growerClient = await signInTestUser(profile.email, profile.password);

    const pick = await backoffice
      .from("daily_picks")
      .insert({ trading_day_id: day.id, grower_company_id: grower.companyId, status: "draft" })
      .select()
      .single();
    expect(pick.error).toBeNull();
    const dailyPickId = pick.data!.id;

    const setTime = (client: typeof growerClient, pickupTime: string | null) =>
      client.rpc("set_pick_pickup_time", {
        p_daily_pick_id: dailyPickId,
        p_pickup_time: pickupTime as string,
      });
    return { backoffice, growerClient, dailyPickId, setTime };
  }

  it("the pick's own grower sets it on a draft", async () => {
    const { growerClient, setTime } = await setUp();
    const result = await setTime(growerClient, "06:30");
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ status: "draft", pickup_time: "06:30:00" });
  }, 60000);

  it("sending keeps a time the grower chose", async () => {
    const { growerClient, dailyPickId, setTime } = await setUp();
    expect((await setTime(growerClient, "06:30")).error).toBeNull();
    const sent = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(sent.error).toBeNull();
    expect(sent.data).toMatchObject({ status: "submitted", pickup_time: "06:30:00" });
  }, 60000);

  it("a grower who never chose still gets the default when sending", async () => {
    const { growerClient, dailyPickId } = await setUp();
    const sent = await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }));
    expect(sent.error).toBeNull();
    expect(sent.data).toMatchObject({ status: "submitted", pickup_time: "07:00:00" });
  }, 60000);

  it("it can change after sending", async () => {
    const { growerClient, dailyPickId, setTime } = await setUp();
    expect((await growerClient.rpc("submit_pick", toSubmitPickRpcArgs({ dailyPickId }))).error).toBeNull();
    const changed = await setTime(growerClient, "05:15");
    expect(changed.error).toBeNull();
    expect(changed.data).toMatchObject({ status: "submitted", pickup_time: "05:15:00" });
  }, 60000);

  it("backoffice may set it", async () => {
    const { backoffice, setTime } = await setUp();
    const result = await setTime(backoffice, "08:45");
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ pickup_time: "08:45:00" });
  }, 60000);

  it("refuses a closed pick", async () => {
    const { backoffice, growerClient, dailyPickId, setTime } = await setUp();
    expect(
      (await backoffice.rpc("set_pick_closed", toSetPickClosedRpcArgs({ dailyPickId, closed: true }))).error,
    ).toBeNull();
    for (const client of [growerClient, backoffice]) {
      const refused = await setTime(client, "06:30");
      expect(refused.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_STATE);
      expect(refused.error?.message).toBe("INVALID_STATE: this pick is closed — no further edits are permitted");
    }
  }, 60000);

  it("refuses a NULL time", async () => {
    const { growerClient, setTime } = await setUp();
    const refused = await setTime(growerClient, null);
    expect(refused.error?.code).toBe(LIFECYCLE_ERROR_CODES.INVALID_INPUT);
    expect(refused.error?.message).toBe("INVALID_INPUT: pickup time is required");
  }, 60000);
});
