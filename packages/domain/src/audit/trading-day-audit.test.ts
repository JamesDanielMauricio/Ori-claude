import { randomUUID } from "node:crypto";

import { db } from "@ori/db";
import { arrangementRecords, dailyArrangements } from "@ori/db/schema";
import {
  createAnonClient,
  createTestCompany,
  createTestProfile,
  deleteTestCompany,
  deleteTestUser,
  runCleanup,
  signInTestUser,
} from "@ori/domain/auth/testing";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import {
  toCreateArrangementRecordRpcArgs,
  toDeleteArrangementRecordRpcArgs,
} from "../arrangement/schemas";
import { createServiceRoleClient } from "../auth/supabase-clients";
import { toSubmitOrderRpcArgs } from "../customer/schemas";
import { getDailyOrderForCustomer, getOrderProductLine } from "../customer/test-helpers";
import { toSavePickLinesRpcArgs, toSendPickReminderRpcArgs } from "../grower/schemas";
import {
  toCloseArrangementRpcArgs,
  toCloseShopRpcArgs,
  toDiscardBusinessDayRpcArgs,
  toInitiateBusinessDayRpcArgs,
  toOpenShopRpcArgs,
  toSetPickClosedRpcArgs,
} from "../lifecycle-engine/schemas";
import {
  createTestGrowerWithProduct,
  deleteTestGrowerWithProduct,
  deleteTestTradingDay,
  getDailyPickForGrower,
  getPickProductLine,
} from "../lifecycle-engine/test-helpers";

// The trading-day audit trail (migration 0121): one row in
// audit.trading_day_changes per change to a trading day's eight tables,
// written by the database in the same transaction. These tests drive the
// real RPCs as signed-in office, grower and customer users through the API,
// exactly as the screens call them, and read the audit back as the database
// owner (the only reader there is in this release).

interface AuditRow {
  [key: string]: unknown;
  id: string;
  transaction_id: string;
  table_name: string;
  row_id: string;
  operation: "INSERT" | "UPDATE" | "DELETE";
  actor_id: string | null;
  actor_origin: string | null;
  before_values: Record<string, unknown> | null;
  after_values: Record<string, unknown> | null;
}

const AUDIT_COLUMNS = sql`
  id::text, transaction_id::text, table_name, row_id::text, operation,
  actor_id::text, actor_origin, before_values, after_values`;

async function auditOf(...rowIds: string[]): Promise<AuditRow[]> {
  const ids = sql.join(
    rowIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  return [
    ...(await db.execute<AuditRow>(
      sql`select ${AUDIT_COLUMNS} from audit.trading_day_changes where row_id in (${ids}) order by id`,
    )),
  ];
}

async function auditInTransaction(transactionId: string): Promise<AuditRow[]> {
  return [
    ...(await db.execute<AuditRow>(
      sql`select ${AUDIT_COLUMNS} from audit.trading_day_changes where transaction_id = ${transactionId}::bigint order by id`,
    )),
  ];
}

function ok<T>(result: { data: T | null; error: unknown }): T {
  expect(result.error).toBeNull();
  return result.data as T;
}

describe("trading-day audit trail (migration 0121)", () => {
  const cleanupFns: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await runCleanup(cleanupFns);
  });

  async function signedIn(companyId: string, role: "backoffice" | "grower" | "customer") {
    const profile = await createTestProfile({ companyId, role });
    cleanupFns.push(() => deleteTestUser(profile.userId));
    return {
      client: await signInTestUser(profile.email, profile.password),
      userId: profile.userId,
    };
  }

  it("records a whole trading day: who changed stock, orders and allocations, what changed, and what the close changed together", async () => {
    const marker = `audit-comment-${randomUUID()}`;
    const grower = await createTestGrowerWithProduct({ price: 100 });
    cleanupFns.push(() => deleteTestGrowerWithProduct(grower));
    const customerCompany = await createTestCompany(`לקוח בדיקה ${randomUUID()}`, "customer");
    cleanupFns.push(() => deleteTestCompany(customerCompany.id));
    const officeCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(officeCompany.id));

    const office = await signedIn(officeCompany.id, "backoffice");
    const growerUser = await signedIn(grower.companyId, "grower");
    const customerUser = await signedIn(customerCompany.id, "customer");
    const tradeDate = new Date().toISOString().slice(0, 10);

    // --- Day 0: leaves the grower 2 pallets, which carry into day 1 ---
    const day0 = ok(
      await office.client.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate })),
    );
    cleanupFns.push(() => deleteTestTradingDay(day0.id));
    const pick0 = (await getDailyPickForGrower(day0.id, grower.companyId))!;
    const line0 = (await getPickProductLine(pick0.id, grower.varietyId))!;
    // The office enters the grower's pick for them.
    ok(
      await office.client.rpc(
        "save_pick_lines",
        toSavePickLinesRpcArgs({
          dailyPickId: pick0.id,
          lines: [
            { dailyPickProductId: line0.id, palletsPicked: 2, leftoverPallets: 0, comment: null },
          ],
        }),
      ),
    );
    ok(
      await office.client.rpc(
        "open_shop",
        toOpenShopRpcArgs({ tradingDayId: day0.id, canSeePrices: true }),
      ),
    );
    ok(await office.client.rpc("close_shop", toCloseShopRpcArgs({ tradingDayId: day0.id })));
    ok(
      await office.client.rpc(
        "close_arrangement",
        toCloseArrangementRpcArgs({ tradingDayId: day0.id }),
      ),
    );
    expect(await getPickProductLine(pick0.id, grower.varietyId)).toMatchObject({
      endOfDayLeftoverPallets: "2.00",
    });

    const officeForGrower = (await auditOf(line0.id)).find((row) => row.operation === "UPDATE")!;
    expect(officeForGrower).toMatchObject({
      table_name: "daily_pick_products",
      actor_id: office.userId,
      actor_origin: "api_user",
      before_values: { pallets_picked: 0 },
      after_values: {
        daily_pick_id: pick0.id,
        product_variety_id: grower.varietyId,
        pallets_picked: 2,
      },
    });

    // --- Day 1: open, 2 carried in ---
    let started = performance.now();
    const day1 = ok(
      await office.client.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate })),
    );
    const openMs = performance.now() - started;
    cleanupFns.push(() => deleteTestTradingDay(day1.id));
    const pick1 = (await getDailyPickForGrower(day1.id, grower.companyId))!;
    const line1 = (await getPickProductLine(pick1.id, grower.varietyId))!;
    expect(line1).toMatchObject({ leftoverPallets: "2.00", palletsPicked: "0.00" });
    const [arrangement1] = await db
      .select()
      .from(dailyArrangements)
      .where(eq(dailyArrangements.tradingDayId, day1.id));

    const [line1Created] = await auditOf(line1.id);
    expect(line1Created).toMatchObject({
      operation: "INSERT",
      before_values: null,
      after_values: {
        daily_pick_id: pick1.id,
        leftover_pallets: 2,
        pallets_picked: 0,
        end_of_day_leftover_pallets: null,
      },
      actor_id: office.userId,
    });
    const [day1Created] = await auditOf(day1.id);
    expect(day1Created).toMatchObject({
      operation: "INSERT",
      after_values: { trade_date: tradeDate, phase: "initiated" },
    });
    // The trading day, its arrangement, the grower's pick and its line were
    // written by one initiate_business_day call: one transaction.
    expect(line1Created!.transaction_id).toBe(day1Created!.transaction_id);

    // The grower adds stock: 10 picked, keeping the 2 carried in.
    ok(
      await growerUser.client.rpc(
        "save_pick_lines",
        toSavePickLinesRpcArgs({
          dailyPickId: pick1.id,
          lines: [
            {
              dailyPickProductId: line1.id,
              palletsPicked: 10,
              leftoverPallets: 2,
              comment: marker,
            },
          ],
        }),
      ),
    );
    const growerSave = (await auditOf(line1.id)).at(-1)!;
    expect(growerSave).toMatchObject({
      operation: "UPDATE",
      actor_id: growerUser.userId,
      actor_origin: "api_user",
      before_values: { pallets_picked: 0, leftover_pallets: 2 },
      after_values: { pallets_picked: 10, leftover_pallets: 2 },
    });

    // A rolled-back save through the app: save_pick_lines updates the first
    // line (11 pallets), then refuses the second, and the whole save rolls
    // back — the audit row of the first line with it.
    const refused = await office.client.rpc(
      "save_pick_lines",
      toSavePickLinesRpcArgs({
        dailyPickId: pick1.id,
        lines: [
          { dailyPickProductId: line1.id, palletsPicked: 11, leftoverPallets: 2, comment: null },
          { dailyPickProductId: randomUUID(), palletsPicked: 1, leftoverPallets: 0, comment: null },
        ],
      }),
    );
    expect(refused.error?.code).toBe("P0002");
    expect(await getPickProductLine(pick1.id, grower.varietyId)).toMatchObject({
      palletsPicked: "10.00",
    });
    expect(
      (await auditOf(line1.id)).filter((row) => row.after_values?.pallets_picked === 11),
    ).toEqual([]);

    // The same, on a direct database connection: the audit row exists inside
    // the transaction and is gone once it rolls back.
    let seenInside = -1;
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`update public.daily_pick_products set pallets_picked = 12 where id = ${line1.id}::uuid`,
        );
        const [inside] = await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from audit.trading_day_changes
              where row_id = ${line1.id}::uuid and (after_values ->> 'pallets_picked')::numeric = 12`,
        );
        seenInside = inside!.n;
        throw new Error("roll back on purpose");
      }),
    ).rejects.toThrow("roll back on purpose");
    expect(seenInside).toBe(1);
    expect(
      (await auditOf(line1.id)).filter((row) => row.after_values?.pallets_picked === 12),
    ).toEqual([]);

    // --- The shop opens; the customer orders 6, the office changes it to 9 for them ---
    ok(
      await office.client.rpc(
        "open_shop",
        toOpenShopRpcArgs({ tradingDayId: day1.id, canSeePrices: true }),
      ),
    );
    ok(
      await customerUser.client.rpc(
        "submit_order",
        toSubmitOrderRpcArgs({
          tradingDayId: day1.id,
          lines: [{ productVarietyId: grower.varietyId, palletsOrdered: 6, comment: marker }],
        }),
      ),
    );
    const order1 = (await getDailyOrderForCustomer(day1.id, customerCompany.id))!;
    const orderLine = (await getOrderProductLine(order1.id, grower.varietyId))!;
    ok(
      await office.client.rpc(
        "submit_order",
        toSubmitOrderRpcArgs({
          tradingDayId: day1.id,
          customerCompanyId: customerCompany.id,
          lines: [{ productVarietyId: grower.varietyId, palletsOrdered: 9, comment: marker }],
        }),
      ),
    );
    expect(await getOrderProductLine(order1.id, grower.varietyId)).toMatchObject({
      id: orderLine.id,
      palletsOrdered: "9.00",
    });

    const orderLineAudit = await auditOf(orderLine.id);
    expect(orderLineAudit).toEqual([
      expect.objectContaining({
        operation: "INSERT",
        actor_id: customerUser.userId,
        actor_origin: "api_user",
        after_values: {
          daily_order_id: order1.id,
          product_variety_id: grower.varietyId,
          pallets_ordered: 6,
        },
      }),
      expect.objectContaining({
        operation: "UPDATE",
        // The office made the change; the customer it belongs to is in the
        // order's own row, not in actor_id.
        actor_id: office.userId,
        before_values: {
          daily_order_id: order1.id,
          product_variety_id: grower.varietyId,
          pallets_ordered: 6,
        },
        after_values: {
          daily_order_id: order1.id,
          product_variety_id: grower.varietyId,
          pallets_ordered: 9,
        },
      }),
    ]);
    const orderSent = (await auditOf(order1.id)).find((row) => row.operation === "UPDATE")!;
    expect(orderSent).toMatchObject({
      actor_id: customerUser.userId,
      before_values: {
        trading_day_id: day1.id,
        customer_company_id: customerCompany.id,
        status: "open",
      },
      after_values: {
        trading_day_id: day1.id,
        customer_company_id: customerCompany.id,
        status: "submitted",
      },
    });

    // --- Allocate 8, delete it, allocate 8 again ---
    const record1 = ok(
      await office.client.rpc(
        "create_arrangement_record",
        toCreateArrangementRecordRpcArgs({
          dailyPickProductId: line1.id,
          dailyOrderProductId: orderLine.id,
          quantityPallets: 8,
        }),
      ),
    );
    ok(
      await office.client.rpc(
        "delete_arrangement_record",
        toDeleteArrangementRecordRpcArgs({ id: record1.id }),
      ),
    );
    const record2 = ok(
      await office.client.rpc(
        "create_arrangement_record",
        toCreateArrangementRecordRpcArgs({
          dailyPickProductId: line1.id,
          dailyOrderProductId: orderLine.id,
          quantityPallets: 8,
        }),
      ),
    );
    const allocation = {
      daily_arrangement_id: arrangement1!.id,
      daily_pick_product_id: line1.id,
      daily_order_product_id: orderLine.id,
      customer_company_id: customerCompany.id,
      quantity_pallets: 8,
    };
    expect(await auditOf(record1.id)).toEqual([
      expect.objectContaining({
        table_name: "arrangement_records",
        operation: "INSERT",
        actor_id: office.userId,
        actor_origin: "api_user",
        before_values: null,
        after_values: allocation,
      }),
      expect.objectContaining({
        operation: "DELETE",
        actor_id: office.userId,
        before_values: allocation,
        after_values: null,
      }),
    ]);

    // Changes outside the allowlist leave no audit row: the reminder stamps
    // only reminder_sent_at, and the office's ✓ on סידור לפי לקוח is the
    // browser writing arrangement_records.checked directly.
    const pickRowsBefore = (await auditOf(pick1.id)).length;
    ok(
      await office.client.rpc(
        "send_pick_reminder",
        toSendPickReminderRpcArgs({ dailyPickId: pick1.id }),
      ),
    );
    expect((await auditOf(pick1.id)).length).toBe(pickRowsBefore);
    expect(
      (
        await office.client
          .from("arrangement_records")
          .update({ checked: true })
          .eq("id", record2.id)
      ).error,
    ).toBeNull();
    expect(await auditOf(record2.id)).toHaveLength(1);

    // --- Close the shop, close the grower's pick (the truck), end the day ---
    ok(await office.client.rpc("close_shop", toCloseShopRpcArgs({ tradingDayId: day1.id })));
    ok(
      await office.client.rpc(
        "set_pick_closed",
        toSetPickClosedRpcArgs({ dailyPickId: pick1.id, closed: true }),
      ),
    );
    expect((await auditOf(pick1.id)).at(-1)).toMatchObject({
      operation: "UPDATE",
      actor_id: office.userId,
      before_values: expect.objectContaining({
        trading_day_id: day1.id,
        grower_company_id: grower.companyId,
      }),
      after_values: {
        trading_day_id: day1.id,
        grower_company_id: grower.companyId,
        status: "closed",
      },
    });
    started = performance.now();
    const endOfDay = ok(
      await office.client.rpc(
        "close_arrangement",
        toCloseArrangementRpcArgs({ tradingDayId: day1.id }),
      ),
    );
    const closeMs = performance.now() - started;
    expect(endOfDay).toMatchObject({ trading_day_id: day1.id, performed_by: office.userId });

    // Reconciliation: 2 carried in + 10 picked - 8 allocated = 4 left, and the
    // saved order (9), allocation (8) and stock line agree with the audit.
    const line1Closed = (await getPickProductLine(pick1.id, grower.varietyId))!;
    expect(line1Closed).toMatchObject({
      leftoverPallets: "2.00",
      palletsPicked: "10.00",
      endOfDayLeftoverPallets: "4.00",
    });
    const [record2Saved] = await db
      .select()
      .from(arrangementRecords)
      .where(eq(arrangementRecords.id, record2.id));
    expect(record2Saved).toMatchObject({
      quantityPallets: "8.00",
      dailyOrderProductId: orderLine.id,
    });
    expect((await auditOf(line1.id)).at(-1)!.after_values).toEqual({
      daily_pick_id: pick1.id,
      product_variety_id: grower.varietyId,
      pallets_picked: 10,
      leftover_pallets: 2,
      end_of_day_leftover_pallets: 4,
    });
    expect((await auditOf(orderLine.id)).at(-1)!.after_values).toMatchObject({
      pallets_ordered: 9,
    });
    expect((await auditOf(record2.id)).at(-1)!.after_values).toEqual(allocation);

    // Everything the day's close changed shares one transaction id.
    const dayClosed = (await auditOf(day1.id)).find((row) => row.after_values?.phase === "closed")!;
    expect(dayClosed.before_values).toMatchObject({ phase: "shop_closed" });
    const closeRows = await auditInTransaction(dayClosed.transaction_id);
    expect(closeRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table_name: "trading_days",
          row_id: day1.id,
          operation: "UPDATE",
        }),
        expect.objectContaining({
          table_name: "daily_arrangements",
          row_id: arrangement1!.id,
          before_values: { trading_day_id: day1.id, status: "open" },
          after_values: { trading_day_id: day1.id, status: "closed" },
        }),
        expect.objectContaining({
          table_name: "daily_pick_products",
          row_id: line1.id,
          before_values: expect.objectContaining({ end_of_day_leftover_pallets: null }),
          after_values: expect.objectContaining({ end_of_day_leftover_pallets: 4 }),
        }),
      ]),
    );
    expect(
      closeRows.every((row) => row.actor_id === office.userId && row.actor_origin === "api_user"),
    ).toBe(true);
    // The close sets every allocation's price, which the audit leaves out, and
    // does not re-close the pick already closed with the truck.
    expect(closeRows.filter((row) => row.table_name === "arrangement_records")).toEqual([]);
    expect(closeRows.filter((row) => row.row_id === pick1.id)).toEqual([]);

    // --- Day 2 opens with the 4 carried in ---
    const day2 = ok(
      await office.client.rpc("initiate_business_day", toInitiateBusinessDayRpcArgs({ tradeDate })),
    );
    cleanupFns.push(() => deleteTestTradingDay(day2.id));
    const pick2 = (await getDailyPickForGrower(day2.id, grower.companyId))!;
    const line2 = (await getPickProductLine(pick2.id, grower.varietyId))!;
    expect(line2).toMatchObject({ leftoverPallets: "4.00" });
    expect((await auditOf(line2.id))[0]).toMatchObject({
      operation: "INSERT",
      after_values: { daily_pick_id: pick2.id, leftover_pallets: 4 },
    });

    // Writes with no signed-in user. The service-role key (the WhatsApp
    // dispatcher's) has no right to write these tables here — 0078 grants it
    // only the notification tables — so it is refused and nothing is audited.
    // The system path that can write them is a direct database session (a
    // migration, the SQL Editor, a one-off repair script): no actor, origin
    // direct_db.
    const serviceRoleWrite = await createServiceRoleClient()
      .from("daily_pick_products")
      .update({ pallets_picked: 1 })
      .eq("id", line2.id);
    expect(serviceRoleWrite.error?.code).toBe("42501");
    await db.execute(
      sql`update public.daily_pick_products set pallets_picked = 1 where id = ${line2.id}::uuid`,
    );
    const line2Audit = await auditOf(line2.id);
    expect(line2Audit).toHaveLength(2);
    expect(line2Audit[1]).toMatchObject({
      operation: "UPDATE",
      actor_id: null,
      actor_origin: "direct_db",
      before_values: { pallets_picked: 0 },
      after_values: { pallets_picked: 1 },
    });

    // The office discards day 2 (never opened): one delete cascades to its
    // arrangement, picks and lines, and each audited row keeps its parent ids.
    ok(
      await office.client.rpc(
        "discard_business_day",
        toDiscardBusinessDayRpcArgs({ tradingDayId: day2.id }),
      ),
    );
    const discarded = (await auditOf(day2.id, pick2.id, line2.id)).filter(
      (row) => row.operation === "DELETE",
    );
    expect(discarded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table_name: "trading_days",
          before_values: { trade_date: tradeDate, phase: "initiated" },
        }),
        expect.objectContaining({
          table_name: "daily_picks",
          before_values: {
            trading_day_id: day2.id,
            grower_company_id: grower.companyId,
            status: "draft",
          },
        }),
        expect.objectContaining({
          table_name: "daily_pick_products",
          before_values: expect.objectContaining({
            daily_pick_id: pick2.id,
            product_variety_id: grower.varietyId,
            leftover_pallets: 4,
          }),
        }),
      ]),
    );
    expect(new Set(discarded.map((row) => row.transaction_id)).size).toBe(1);
    expect(
      discarded.every((row) => row.actor_id === office.userId && row.after_values === null),
    ).toBe(true);

    // Free text never reaches the audit.
    const everything = await auditOf(
      day1.id,
      pick1.id,
      line1.id,
      order1.id,
      orderLine.id,
      record1.id,
      record2.id,
    );
    expect(JSON.stringify(everything)).not.toContain(marker);

    console.log(
      `[audit] initiate_business_day ${openMs.toFixed(0)}ms, close_arrangement ${closeMs.toFixed(0)}ms (with the audit on)`,
    );
  }, 120000);

  it("keeps the audit private: not served by the API, not readable or writable by the API roles", async () => {
    const officeCompany = await createTestCompany();
    cleanupFns.push(() => deleteTestCompany(officeCompany.id));
    const office = await signedIn(officeCompany.id, "backoffice");

    for (const client of [office.client, createAnonClient(), createServiceRoleClient()]) {
      const read = await (client as unknown as SupabaseClient)
        .schema("audit")
        .from("trading_day_changes")
        .select("id")
        .limit(1);
      expect(read.data).toBeNull();
      expect(read.error).not.toBeNull();
    }

    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role authenticated`);
        await tx.execute(sql`select 1 from audit.trading_day_changes limit 1`);
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role authenticated`);
        await tx.execute(
          sql`insert into audit.trading_day_changes (transaction_id, table_name, row_id, operation, after_values)
              values (1, 'trading_days', gen_random_uuid(), 'INSERT', '{}')`,
        );
      }),
    ).rejects.toThrow(/permission denied/);

    const [fn] = await db.execute<{
      owner: string;
      security_definer: boolean;
      config: string[] | null;
    }>(sql`
      select pg_catalog.pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer, p.proconfig as config
      from pg_catalog.pg_proc p
      where p.oid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure`);
    expect(fn).toEqual({
      owner: "ori_audit_writer",
      security_definer: true,
      config: ['search_path=""'],
    });

    const triggers = await db.execute<{ table_name: string; enabled: string }>(sql`
      select c.relname as table_name, t.tgenabled as enabled
      from pg_catalog.pg_trigger t
      join pg_catalog.pg_class c on c.oid = t.tgrelid
      where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
      order by c.relname`);
    expect([...triggers]).toEqual(
      [
        "arrangement_records",
        "daily_arrangements",
        "daily_order_products",
        "daily_orders",
        "daily_pick_products",
        "daily_picks",
        "daily_shops",
        "trading_days",
      ].map((table_name) => ({ table_name, enabled: "O" })),
    );
  });
});
