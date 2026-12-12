import { describe, expect, it } from "vitest";

import {
  averageDailyPallets,
  readOrderUsage,
  settleUsage,
  USAGE_DAYS,
  USAGE_WAIT_MS,
} from "./order-usage";

type Client = Parameters<typeof readOrderUsage>[0];
type Row = Record<string, unknown>;
type Call = { method: string; args: unknown[] };
type Reply = { data: Row[] | Row | null; error: { message: string } | null };

// The slice of supabase-js's query builder that readOrderUsage calls, over
// rows held in memory. It applies no filter — the tests assert which filters
// were asked for, not what a database would do with them. Like the real
// thing it returns at most `maxRows` rows to a request (PostgREST's
// max_rows), and it refuses to page a query that is not ordered: pages of an
// unordered query overlap and skip rows.
class FakeQuery implements PromiseLike<Reply> {
  readonly calls: Call[] = [];
  private window: [from: number, to: number] | null = null;
  private one = false;

  constructor(
    readonly table: string,
    private readonly rows: (query: FakeQuery) => Row[],
    private readonly maxRows: number,
  ) {}

  select = (...args: unknown[]) => this.note("select", args);
  eq = (...args: unknown[]) => this.note("eq", args);
  gte = (...args: unknown[]) => this.note("gte", args);
  lt = (...args: unknown[]) => this.note("lt", args);
  in = (...args: unknown[]) => this.note("in", args);
  gt = (...args: unknown[]) => this.note("gt", args);
  order = (...args: unknown[]) => this.note("order", args);

  single() {
    this.one = true;
    return this.note("single", []);
  }

  range(from: number, to: number) {
    if (!this.calls.some((call) => call.method === "order")) {
      throw new Error(`${this.table}: paged without an order`);
    }
    this.window = [from, to];
    return this.note("range", [from, to]);
  }

  has(method: string, ...args: unknown[]) {
    return this.calls.some(
      (call) => call.method === method && args.every((arg, at) => call.args[at] === arg),
    );
  }

  then<Fulfilled = Reply, Rejected = never>(
    onfulfilled?: ((reply: Reply) => Fulfilled | PromiseLike<Fulfilled>) | null,
    onrejected?: ((reason: unknown) => Rejected | PromiseLike<Rejected>) | null,
  ): PromiseLike<Fulfilled | Rejected> {
    return Promise.resolve(this.reply()).then(onfulfilled, onrejected);
  }

  private note(method: string, args: unknown[]) {
    this.calls.push({ method, args });
    return this;
  }

  private reply(): Reply {
    const rows = this.rows(this);
    if (this.one) {
      return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "no row" } };
    }
    const start = this.window?.[0] ?? 0;
    const end = Math.min(this.window ? this.window[1] + 1 : rows.length, start + this.maxRows);
    return { data: rows.slice(start, end), error: null };
  }
}

const DAY_ID = "day-today";
const COMPANY = "company-1";

// A database with one trading day row per call shape: the day's own date
// when asked by id, the window's days otherwise.
function fakeSupabase({
  today = "2026-12-12",
  windowDays = [{ id: "day-a" }, { id: "day-b" }],
  lines = [] as Row[],
  maxRows = 1000,
} = {}) {
  const queries: FakeQuery[] = [];
  const client = {
    from(table: string) {
      const query = new FakeQuery(
        table,
        (q) => {
          if (table === "trading_days") return q.has("eq", "id") ? [{ trade_date: today }] : windowDays;
          if (table === "daily_order_products") return lines;
          return [];
        },
        maxRows,
      );
      queries.push(query);
      return query;
    },
  };
  return { client: client as unknown as Client, queries };
}

const line = (variety: string, pallets: number, id = variety) => ({
  id,
  product_variety_id: variety,
  pallets_ordered: pallets,
  daily_orders: { trading_day_id: "day-a", customer_company_id: COMPANY },
});

describe("averageDailyPallets", () => {
  it("sums each product's pallets and divides by the 30 days", () => {
    expect(USAGE_DAYS).toBe(30);
    const usage = averageDailyPallets([
      { product_variety_id: "a", pallets_ordered: 3 },
      { product_variety_id: "a", pallets_ordered: 1.5 },
      { product_variety_id: "b", pallets_ordered: 0.3 },
    ]);
    expect(usage.get("a")).toBeCloseTo(0.15);
    expect(usage.get("b")).toBeCloseTo(0.01);
    expect(usage.size).toBe(2);
  });
});

describe("readOrderUsage", () => {
  it("reads the 30 days before the order's day, and only lines above 0 on them", async () => {
    const { client, queries } = fakeSupabase({ lines: [line("a", 2)] });
    const usage = await readOrderUsage(client, { tradingDayId: DAY_ID, tradeDate: "2026-12-12" });

    const window = queries.find((q) => q.table === "trading_days")!;
    expect(window.has("gte", "trade_date", "2026-11-12")).toBe(true);
    expect(window.has("lt", "trade_date", "2026-12-12")).toBe(true);

    const read = queries.find((q) => q.table === "daily_order_products")!;
    expect(read.calls.find((call) => call.method === "in")?.args).toEqual([
      "daily_orders.trading_day_id",
      ["day-a", "day-b"],
    ]);
    expect(read.has("gt", "pallets_ordered", 0)).toBe(true);
    expect(usage.get("a")).toBeCloseTo(2 / 30);
  });

  it("reads the day's date by its id only when the screen did not pass it", async () => {
    const given = fakeSupabase();
    await readOrderUsage(given.client, { tradingDayId: DAY_ID, tradeDate: "2026-12-12" });
    expect(given.queries.some((q) => q.table === "trading_days" && q.has("eq", "id"))).toBe(false);

    const missing = fakeSupabase({ today: "2026-12-20" });
    await readOrderUsage(missing.client, { tradingDayId: DAY_ID });
    const byId = missing.queries.find((q) => q.table === "trading_days" && q.has("eq", "id"))!;
    expect(byId.has("eq", "id", DAY_ID)).toBe(true);
    const window = missing.queries.find((q) => q.table === "trading_days" && q.has("gte"))!;
    expect(window.has("gte", "trade_date", "2026-11-20")).toBe(true);
    expect(window.has("lt", "trade_date", "2026-12-20")).toBe(true);
  });

  it("with no trading days in the window, returns nothing and reads no order lines", async () => {
    const { client, queries } = fakeSupabase({ windowDays: [], lines: [line("a", 2)] });
    const usage = await readOrderUsage(client, { tradingDayId: DAY_ID, tradeDate: "2026-12-12" });
    expect(usage.size).toBe(0);
    expect(queries.some((q) => q.table === "daily_order_products")).toBe(false);
  });

  it("a customer's own session sends no company filter; the office filters to the customer", async () => {
    const own = fakeSupabase({ lines: [line("a", 1)] });
    await readOrderUsage(own.client, { tradingDayId: DAY_ID, tradeDate: "2026-12-12" });
    const ownRead = own.queries.find((q) => q.table === "daily_order_products")!;
    expect(ownRead.has("eq", "daily_orders.customer_company_id")).toBe(false);

    const office = fakeSupabase({ lines: [line("a", 1)] });
    await readOrderUsage(office.client, {
      tradingDayId: DAY_ID,
      tradeDate: "2026-12-12",
      customerCompanyId: COMPANY,
    });
    const officeRead = office.queries.find((q) => q.table === "daily_order_products")!;
    expect(officeRead.has("eq", "daily_orders.customer_company_id", COMPANY)).toBe(true);
  });

  it("reads every page past the 1000-row cap, ordered by id", async () => {
    const lines = Array.from({ length: 2500 }, (_, at) => line("a", 1, `line-${at}`));
    const { client, queries } = fakeSupabase({ lines, maxRows: 1000 });
    const usage = await readOrderUsage(client, { tradingDayId: DAY_ID, tradeDate: "2026-12-12" });

    const pages = queries.filter((q) => q.table === "daily_order_products");
    expect(pages.map((q) => q.calls.find((call) => call.method === "range")?.args)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    expect(pages.every((q) => q.has("order", "id"))).toBe(true);
    expect(usage.get("a")).toBeCloseTo(2500 / 30);
  });
});

// The order list takes ONE history answer for the screen's life: the first
// that arrives, a failure, or "waited long enough" — and then never changes,
// whatever a later re-read brings (a return to the tab, a retry).
describe("settleUsage", () => {
  const history = new Map([["a", 0.5]]);
  const waiting = { data: undefined, status: "pending" as const };
  const arrived = { data: history, status: "success" as const };
  const failed = { data: undefined, status: "error" as const };

  it("waits while the history is still on its way", () => {
    expect(settleUsage(null, waiting, false)).toBeNull();
  });

  it("takes the history when it arrives", () => {
    expect(settleUsage(null, arrived, false)).toEqual({ usage: history });
  });

  it("a failed read settles on no history, so the plain order shows at once", () => {
    expect(settleUsage(null, failed, false)).toEqual({ usage: undefined });
  });

  it("after waiting long enough, settles on no history", () => {
    expect(USAGE_WAIT_MS).toBe(2000);
    expect(settleUsage(null, waiting, true)).toEqual({ usage: undefined });
  });

  it("once settled, nothing later changes it", () => {
    const plain = settleUsage(null, failed, false);
    expect(settleUsage(plain, waiting, false)).toBe(plain);
    expect(settleUsage(plain, arrived, false)).toBe(plain);
    const sorted = settleUsage(null, arrived, false);
    expect(settleUsage(sorted, failed, true)).toBe(sorted);
    expect(settleUsage(sorted, { data: new Map([["b", 9]]), status: "success" }, false)).toBe(sorted);
  });
});
