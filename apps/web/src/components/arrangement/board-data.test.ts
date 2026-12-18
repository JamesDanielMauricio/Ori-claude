import { describe, expect, it } from "vitest";

import {
  buildBoard,
  findPickLine,
  growerCarries,
  customerMatchesSearch,
  growerHasStock,
  growerMatchesSearch,
  hasSupply,
  listedFamilies,
  markSelected,
  OPTIMISTIC_RECORD_PREFIX,
  settleOptimisticRecord,
  splitCustomersByVariety,
  type BoardCompany,
  type BoardOrder,
  type BoardPick,
  type BoardRecord,
  type BoardVarietyRow,
  type GrowerPickLine,
} from "./board-data";

// The fixture is the grower card in the bug report: Avrahami Ehud's lemon
// family, where only "לימון 100" holds anything (0 picked, 5 leftover carried
// in) and the other four are the blank 0 / 0 lines every in-season product
// gets when the day starts. A lychee family with one blank line sits beside it,
// to see a family left with nothing under it disappear.

const GROWER_A = "grower-a";
const GROWER_B = "grower-b";
const CUSTOMER_1 = "customer-1";

const companies: BoardCompany[] = [
  { id: GROWER_A, name: "אברהמי אהוד", default_pickup_time: null },
  { id: GROWER_B, name: "גולדי", default_pickup_time: null },
];

const lemonFamily = { name: "לימון", image_url: null };
const lycheeFamily = { name: "ליצ׳י", image_url: null };

const variety = (id: string, name: string, familyId: string, family: typeof lemonFamily) => ({
  id,
  name,
  family_id: familyId,
  product_families: family,
});
const trepak = variety("variety-trepak", "טרפק אברהמי", "family-lemon", lemonFamily);
const lemon100 = variety("variety-lemon-100", "לימון 100", "family-lemon", lemonFamily);
const lemon123 = variety("variety-lemon-123", "לימון 123", "family-lemon", lemonFamily);
const lemon72 = variety("variety-lemon-72", "לימון 72", "family-lemon", lemonFamily);
const lemon88 = variety("variety-lemon-88", "לימון 88", "family-lemon", lemonFamily);
const lychee = variety("variety-lychee", "ליצי ארוז", "family-lychee", lycheeFamily);

function pickLine(
  id: string,
  pickId: string,
  v: BoardVarietyRow,
  picked: number,
  leftover: number,
) {
  return {
    id,
    daily_pick_id: pickId,
    product_variety_id: v.id,
    pallets_picked: picked,
    leftover_pallets: leftover,
    comment: null,
    product_varieties: v,
  };
}

// Avrahami Ehud, exactly as in the report.
const pickA: BoardPick = {
  id: "pick-a",
  grower_company_id: GROWER_A,
  status: "draft",
  pickup_time: "07:00:00",
  daily_pick_products: [
    pickLine("line-a-trepak", "pick-a", trepak, 0, 0),
    pickLine("line-a-lemon-100", "pick-a", lemon100, 0, 5),
    pickLine("line-a-lemon-123", "pick-a", lemon123, 0, 0),
    pickLine("line-a-lemon-72", "pick-a", lemon72, 0, 0),
    pickLine("line-a-lemon-88", "pick-a", lemon88, 0, 0),
    pickLine("line-a-lychee", "pick-a", lychee, 0, 0),
  ],
};

// A second grower with a blank line for the same lemon — to tell growers apart
// by what they hold rather than by what they are assigned. The trepak gives
// them some stock.
const pickB: BoardPick = {
  id: "pick-b",
  grower_company_id: GROWER_B,
  status: "draft",
  pickup_time: null,
  daily_pick_products: [
    pickLine("line-b-lemon-100", "pick-b", lemon100, 0, 0),
    pickLine("line-b-trepak", "pick-b", trepak, 2, 0),
  ],
};

const build = (picks: BoardPick[], records: BoardRecord[] = []) =>
  buildBoard({ picks, orders: [], records, companies });

const line = (over: Partial<GrowerPickLine> = {}): GrowerPickLine => ({
  pickLineId: "line",
  varietyId: "variety",
  varietyName: "זן",
  picked: 0,
  leftover: 0,
  allocated: 0,
  remaining: 0,
  comment: null,
  ...over,
});

describe("hasSupply", () => {
  it("is true for a line with pallets picked", () => {
    expect(hasSupply(line({ picked: 3 }))).toBe(true);
  });

  it("is true for a line with only leftover carried in — the report's לימון 100", () => {
    expect(hasSupply(line({ picked: 0, leftover: 5 }))).toBe(true);
  });

  it("is true for half a pallet", () => {
    expect(hasSupply(line({ picked: 0.5 }))).toBe(true);
  });

  it("is false for a blank line", () => {
    expect(hasSupply(line())).toBe(false);
  });

  it("is true for a line with pallets arranged against it, even at 0 picked and 0 leftover", () => {
    // A line served wholly from carried-in stock ends a closed day like this
    // (close_out_pick_leftovers), and the history view still has to show it.
    expect(hasSupply(line({ picked: 0, leftover: 0, allocated: 5 }))).toBe(true);
  });
});

// What decides a grower's place at the end of the column, in white.
describe("growerHasStock", () => {
  it("is true for pallets picked or carried in, half a pallet included", () => {
    expect(growerHasStock({ picked: 2, leftover: 0 })).toBe(true);
    expect(growerHasStock({ picked: 0, leftover: 0.5 })).toBe(true);
  });

  it("is false with nothing picked or carried in", () => {
    expect(growerHasStock({ picked: 0, leftover: 0 })).toBe(false);
  });
});

describe("listedFamilies", () => {
  it("lists only לימון 100 on the report's card, and drops the family left with nothing", () => {
    const grower = build([pickA]).growers[0]!;
    // The data underneath is whole: six lines in two families.
    expect(grower.families.map((f) => f.lines.length)).toEqual([5, 1]);

    const listed = listedFamilies(grower.families);
    expect(listed.map((f) => f.familyName)).toEqual(["לימון"]);
    expect(listed[0]!.lines.map((l) => [l.varietyName, l.picked, l.leftover])).toEqual([
      ["לימון 100", 0, 5],
    ]);
  });

  it("keeps every line, and the same family object, when they all have supply", () => {
    const full: BoardPick = {
      ...pickA,
      daily_pick_products: [
        pickLine("l1", "pick-a", lemon100, 2, 0),
        pickLine("l2", "pick-a", lemon123, 0, 1),
      ],
    };
    const grower = build([full]).growers[0]!;
    const listed = listedFamilies(grower.families);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toBe(grower.families[0]);
    expect(listed[0]!.lines.map((l) => l.varietyName)).toEqual(["לימון 100", "לימון 123"]);
  });

  it("keeps the order the lines and families come in", () => {
    const grower = build([
      {
        ...pickA,
        daily_pick_products: [
          pickLine("l1", "pick-a", lemon88, 1, 0),
          pickLine("l2", "pick-a", lemon72, 1, 0),
          pickLine("l3", "pick-a", lychee, 1, 0),
          pickLine("l4", "pick-a", lemon100, 0, 0),
        ],
      },
    ]).growers[0]!;
    const listed = listedFamilies(grower.families);
    expect(listed.map((f) => f.familyName)).toEqual(grower.families.map((f) => f.familyName));
    expect(listed.flatMap((f) => f.lines.map((l) => l.varietyName))).toEqual(
      grower.families.flatMap((f) =>
        f.lines.filter((l) => l.picked + l.leftover > 0).map((l) => l.varietyName),
      ),
    );
  });

  it("lists nothing for a grower with no supply at all", () => {
    const blank: BoardPick = {
      ...pickA,
      daily_pick_products: pickA.daily_pick_products.map((l) =>
        pickLine(l.id, "pick-a", l.product_varieties!, 0, 0),
      ),
    };
    expect(listedFamilies(build([blank]).growers[0]!.families)).toEqual([]);
  });

  it("still lists a line with pallets arranged against it after its supply has gone to 0", () => {
    const record: BoardRecord = {
      id: "record-1",
      daily_pick_product_id: "line-a-trepak",
      daily_order_product_id: "order-line-1",
      customer_company_id: CUSTOMER_1,
      quantity_pallets: 5,
      price: null,
      price_type: null,
    };
    const grower = build([pickA], [record]).growers[0]!;
    const names = listedFamilies(grower.families).flatMap((f) => f.lines.map((l) => l.varietyName));
    expect(names).toEqual(["טרפק אברהמי", "לימון 100"]);
  });

  it("does not modify what it is given", () => {
    const grower = build([pickA]).growers[0]!;
    const before = JSON.stringify(grower.families);
    listedFamilies(grower.families);
    expect(JSON.stringify(grower.families)).toBe(before);
  });
});

describe("growerCarries", () => {
  const [a, b] = build([pickA, pickB]).growers;
  const growerA = a!.growerId === GROWER_A ? a! : b!;
  const growerB = a!.growerId === GROWER_B ? a! : b!;

  it("is true for a variety the grower has supply of", () => {
    expect(growerCarries(growerA, lemon100.id)).toBe(true);
  });

  it("is false for a variety the grower only has a blank line for", () => {
    expect(growerCarries(growerA, lemon123.id)).toBe(false);
    expect(growerCarries(growerB, lemon100.id)).toBe(false);
  });

  it("is false for a variety the grower has no line for", () => {
    expect(growerCarries(growerB, lychee.id)).toBe(false);
  });
});

describe("markSelected", () => {
  it("marks only the growers that have supply of the selected variety", () => {
    const board = build([pickA, pickB]);
    const marked = markSelected(board, lemon100.id);
    const flag = (growerId: string) =>
      marked.growers.find((grower) => grower.growerId === growerId)?.hasSelected;
    expect(flag(GROWER_A)).toBe(true);
    // Grower B has a line for the same variety, but it is blank.
    expect(flag(GROWER_B)).toBe(false);
  });

  it("returns the board untouched when nothing is selected", () => {
    const board = build([pickA, pickB]);
    expect(markSelected(board, null)).toBe(board);
  });
});

describe("the board data underneath stays whole", () => {
  // Hiding a blank line from a card must not change what the screen computes
  // from it: the selection resolves against the full board, the totals add up
  // the same, and a grower with nothing yet is still on the roll-call.
  it("still resolves a selection on a blank line", () => {
    const board = build([pickA]);
    const found = findPickLine(board, "line-a-lemon-123");
    expect(found?.line.varietyName).toBe("לימון 123");
    expect(found?.grower.growerName).toBe("אברהמי אהוד");
  });

  it("keeps the grower's totals as they were", () => {
    const grower = build([pickA]).growers[0]!;
    expect(grower.picked).toBe(0);
    expect(grower.leftover).toBe(5);
    expect(grower.allocated).toBe(0);
  });

  // User, 2026-12-18 (from 2026-12-16 such a grower was left out).
  it("keeps a grower whose lines are all blank, after the growers with stock", () => {
    // אברהמי אהוד comes first by name, so only having no stock puts them last.
    const blank: BoardPick = {
      ...pickA,
      daily_pick_products: [pickLine("line-a", "pick-a", lemon100, 0, 0)],
    };
    const board = build([blank, pickB]);
    expect(board.growers.map((g) => g.growerId)).toEqual([GROWER_B, GROWER_A]);
  });

  it("keeps a grower with only half a pallet", () => {
    const half: BoardPick = {
      ...pickB,
      daily_pick_products: [pickLine("line-b", "pick-b", lemon100, 0.5, 0)],
    };
    const board = build([pickA, half]);
    expect(board.growers.map((g) => g.growerId).sort()).toEqual([GROWER_A, GROWER_B].sort());
  });
});

describe("settleOptimisticRecord", () => {
  // A ✓ adds a placeholder record before the server answers; once it has,
  // the placeholder must carry the real id or a × on it sends one that
  // delete_arrangement_record cannot read.
  const record = (id: string, pickLineId: string, orderLineId: string, quantity: number) => ({
    id,
    daily_pick_product_id: pickLineId,
    daily_order_product_id: orderLineId,
    customer_company_id: CUSTOMER_1,
    quantity_pallets: quantity,
    price: null,
    price_type: null,
  });
  const dayWith = (records: BoardRecord[]) => ({
    id: "day",
    daily_arrangements: { id: "arrangement", arrangement_records: records },
  });
  const saved = {
    id: "real-id",
    daily_pick_product_id: "line-a",
    daily_order_product_id: "order-1",
  };

  it("gives the matching placeholder the saved id, keeping what it holds", () => {
    const other = record("other-id", "line-b", "order-1", 2);
    // 4, not what was saved: a later edit typed over the same cell.
    const placeholder = record(`${OPTIMISTIC_RECORD_PREFIX}x`, "line-a", "order-1", 4);
    const settled = settleOptimisticRecord(dayWith([other, placeholder]), saved);
    expect(settled.daily_arrangements.arrangement_records).toEqual([
      other,
      { ...placeholder, id: "real-id" },
    ]);
  });

  it("leaves a real record on the same cell alone", () => {
    const day = dayWith([record("existing-id", "line-a", "order-1", 3)]);
    expect(settleOptimisticRecord(day, saved)).toBe(day);
  });

  it("leaves a placeholder on another cell alone", () => {
    const day = dayWith([
      record(`${OPTIMISTIC_RECORD_PREFIX}y`, "line-a", "order-2", 1),
      record(`${OPTIMISTIC_RECORD_PREFIX}z`, "line-b", "order-1", 1),
    ]);
    expect(settleOptimisticRecord(day, saved)).toBe(day);
  });

  it("hands back the same day when there is no arrangement", () => {
    const day = { id: "day", daily_arrangements: null };
    expect(settleOptimisticRecord(day, saved)).toBe(day);
  });
});

// The סידור strip's "הזמנת יתר מותרת" (Bubble parity): the variety's own
// overbooking allowance, product_varieties.no_overbooking.
describe("a board customer", () => {
  it("each customer carries its order's id", () => {
    const board = buildBoard({
      picks: [],
      orders: [
        {
          id: "order-77",
          customer_company_id: CUSTOMER_1,
          status: "open",
          daily_order_products: [],
        },
      ],
      records: [],
      companies: [...companies, { id: CUSTOMER_1, name: "לקוח", default_pickup_time: null }],
    });
    expect(board.customers[0]?.dailyOrderId).toBe("order-77");
  });
});

describe("a board product's overbooking allowance", () => {
  it("is the variety's no_overbooking, and 0 when the row has none", () => {
    const allowed = { ...variety("variety-allowed", "לימון מורשה", "family-lemon", lemonFamily), no_overbooking: 3 };
    const plain = variety("variety-plain", "לימון רגיל", "family-lemon", lemonFamily);
    const board = buildBoard({
      picks: [
        {
          id: "pick-x",
          grower_company_id: GROWER_A,
          status: "draft",
          pickup_time: null,
          daily_pick_products: [pickLine("x-allowed", "pick-x", allowed, 4, 0), pickLine("x-plain", "pick-x", plain, 2, 0)],
        },
      ],
      orders: [],
      records: [],
      companies,
    });
    expect(board.products.find((product) => product.varietyId === "variety-allowed")?.overbookingAllowed).toBe(3);
    expect(board.products.find((product) => product.varietyId === "variety-plain")?.overbookingAllowed).toBe(0);
  });
});

// James, 2026-12-06: the סידור growers column lists growers by name, not by
// pickup time. Each case gives the growers pickup times that run against
// their names, so a time order and a name order can't pass for each other.
describe("growers column order", () => {
  type Row = {
    id: string;
    name: string;
    time: string | null;
    status?: string;
    submittedAt?: string | null;
    /** Pallets picked on the grower's one line; 1 unless given. */
    picked?: number;
  };
  const board = (rows: Row[]) =>
    buildBoard({
      picks: rows.map((row) => ({
        id: `pick-${row.id}`,
        grower_company_id: row.id,
        status: row.status ?? "submitted",
        submitted_at: row.submittedAt ?? (row.status === undefined ? "2026-12-16T05:00:00Z" : null),
        pickup_time: row.time,
        daily_pick_products: [
          pickLine(`line-${row.id}`, `pick-${row.id}`, lemon100, row.picked ?? 1, 0),
        ],
      })),
      orders: [],
      records: [],
      companies: rows.map((row) => ({ id: row.id, name: row.name, default_pickup_time: null })),
    }).growers;
  const order = (rows: Row[]) => board(rows).map((g) => `${g.growerName}|${g.growerId}`);

  // Client, 2026-12-16: "who has submitted then the rest", each part by name.
  it("lists the growers who sent their pick first, then the rest, each part alphabetically", () => {
    expect(
      order([
        { id: "g-1", name: "תמר", time: null, status: "draft" },
        { id: "g-2", name: "אבי", time: null, status: "draft" },
        { id: "g-3", name: "גולדי", time: null, status: "submitted", submittedAt: "2026-12-16T05:00:00Z" },
        { id: "g-4", name: "שמש", time: null, status: "submitted", submittedAt: "2026-12-16T04:00:00Z" },
      ]),
    ).toEqual(["גולדי|g-3", "שמש|g-4", "אבי|g-2", "תמר|g-1"]);
  });

  // User, 2026-12-18: the growers with no stock are listed too, after all
  // those with some. Their rows are all white, so among themselves they go
  // by name alone, with no sent-first part.
  it("lists the growers with no stock last, by name, whether or not they sent their pick", () => {
    expect(
      order([
        { id: "g-1", name: "שמש", time: null, status: "submitted", submittedAt: "2026-12-18T05:00:00Z", picked: 0 },
        { id: "g-2", name: "אבי", time: null, status: "draft", picked: 0 },
        { id: "g-3", name: "גולדי", time: null, status: "draft" },
        { id: "g-4", name: "תמר", time: null, status: "submitted", submittedAt: "2026-12-18T05:00:00Z" },
      ]),
    ).toEqual(["תמר|g-4", "גולדי|g-3", "אבי|g-2", "שמש|g-1"]);
  });

  // The truck closes a pick without touching submitted_at, and reopening it
  // goes back to Submitted exactly when there is one (migration 0062) — so a
  // closed pick counts as sent when it has a submitted_at, and not otherwise.
  it("counts a truck-closed pick as sent only when it was sent before", () => {
    const growers = board([
      { id: "g-1", name: "אבי", time: null, status: "closed", submittedAt: null },
      { id: "g-2", name: "תמר", time: null, status: "closed", submittedAt: "2026-12-16T05:00:00Z" },
    ]);
    expect(growers.map((g) => `${g.growerName}|${g.submitted}`)).toEqual(["תמר|true", "אבי|false"]);
  });

  it("marks a draft pick as not sent and a submitted one as sent", () => {
    const growers = board([
      { id: "g-1", name: "אבי", time: null, status: "draft" },
      { id: "g-2", name: "תמר", time: null, status: "submitted", submittedAt: "2026-12-16T05:00:00Z" },
    ]);
    expect(growers.map((g) => `${g.growerName}|${g.submitted}`)).toEqual(["תמר|true", "אבי|false"]);
  });

  // All sent (the helper's default), so these two are about the name order
  // within one part.
  it("lists growers alphabetically, whatever their pickup time", () => {
    expect(
      order([
        { id: "g-1", name: "תמר", time: "06:00:00" },
        { id: "g-2", name: "אבי", time: null },
        { id: "g-3", name: "גולדי", time: "12:00:00" },
      ]),
    ).toEqual(["אבי|g-2", "גולדי|g-3", "תמר|g-1"]);
  });

  it("puts two growers with the same name in id order", () => {
    expect(
      order([
        { id: "g-b", name: "שמש", time: "06:00:00" },
        { id: "g-a", name: "שמש", time: "07:00:00" },
      ]),
    ).toEqual(["שמש|g-a", "שמש|g-b"]);
  });
});

// The growers column's חיפוש מגדל… box: the same rule as בשם מגדל's.
describe("growerMatchesSearch", () => {
  const named = (growerName: string) => ({ growerName });

  it("matches everyone when the search is empty or only spaces", () => {
    expect(growerMatchesSearch(named("אברהמי אהוד"), "")).toBe(true);
    expect(growerMatchesSearch(named("אברהמי אהוד"), "   ")).toBe(true);
  });

  it("matches a name that contains the search, anywhere", () => {
    expect(growerMatchesSearch(named("אברהמי אהוד"), "אבר")).toBe(true);
    expect(growerMatchesSearch(named("אברהמי אהוד"), "אהוד")).toBe(true);
    expect(growerMatchesSearch(named("אברהמי אהוד"), "גולדי")).toBe(false);
  });

  it("ignores spaces around the search and letter case", () => {
    expect(growerMatchesSearch(named("אברהמי אהוד"), "  אהוד ")).toBe(true);
    expect(growerMatchesSearch(named("Kiwi Farm"), "kiwi")).toBe(true);
  });
});

// The box under the board's first dashed rule (James, 2026-12-06): the same
// rule as the growers box, on the customer's name.
describe("customerMatchesSearch", () => {
  const named = (customerName: string) => ({ customerName });

  it("matches a name that contains the search, anywhere", () => {
    expect(customerMatchesSearch(named("משק כהן"), "כהן")).toBe(true);
    expect(customerMatchesSearch(named("משק כהן"), "לוי")).toBe(false);
  });

  it("ignores spaces around the search and letter case", () => {
    expect(customerMatchesSearch(named("abc market"), "  ABC  ")).toBe(true);
  });

  it("matches everyone when the search is empty or only spaces", () => {
    expect(customerMatchesSearch(named("משק כהן"), "")).toBe(true);
    expect(customerMatchesSearch(named("משק כהן"), "   ")).toBe(true);
  });
});

// The customers board's three groups (client via James, 2026-12-12): with
// לימון 100 selected, first who ordered it, then who ordered another lemon,
// then everyone else trading today.
describe("splitCustomersByVariety", () => {
  const order = (customerId: string, varieties: BoardVarietyRow[]): BoardOrder => ({
    id: `order-${customerId}`,
    customer_company_id: customerId,
    status: "open",
    daily_order_products: varieties.map((v, index) => ({
      id: `line-${customerId}-${index}`,
      daily_order_id: `order-${customerId}`,
      product_variety_id: v.id,
      pallets_ordered: 1,
      comment: null,
      product_varieties: v,
    })),
  });
  // Ids sort in the board's own customer order (by name, all equally owed).
  const customers = buildBoard({
    picks: [],
    orders: [
      order("c-this", [lemon100]),
      order("c-both", [lemon100, lemon72]),
      order("c-sibling", [lemon72]),
      order("c-other-family", [lychee]),
      order("c-nothing", []),
    ],
    records: [],
    companies: [
      { id: "c-this", name: "א לימון 100", default_pickup_time: null },
      { id: "c-both", name: "ב גם וגם", default_pickup_time: null },
      { id: "c-sibling", name: "ג לימון 72", default_pickup_time: null },
      { id: "c-other-family", name: "ד ליצ׳י", default_pickup_time: null },
      { id: "c-nothing", name: "ה כלום", default_pickup_time: null },
    ],
  }).customers;
  const ids = (list: { customerId: string }[]) => list.map((c) => c.customerId);
  const none = new Set<string>();

  it("gives each order line its variety's family id", () => {
    const sibling = customers.find((c) => c.customerId === "c-sibling")!;
    expect(sibling.lines.map((line) => line.familyId)).toEqual(["family-lemon"]);
  });

  it("splits into this variety, another variety of the family, and everyone else", () => {
    const split = splitCustomersByVariety(customers, lemon100.id, none, "family-lemon");
    expect(ids(split.ordering)).toEqual(["c-this", "c-both"]);
    expect(ids(split.family)).toEqual(["c-sibling"]);
    expect(ids(split.other)).toEqual(["c-other-family", "c-nothing"]);
  });

  it("puts a customer moved up with + above, even one who ordered another variety of the family", () => {
    const split = splitCustomersByVariety(customers, lemon100.id, new Set(["c-sibling"]), "family-lemon");
    expect(ids(split.ordering)).toEqual(["c-this", "c-both", "c-sibling"]);
    expect(ids(split.family)).toEqual([]);
  });

  // A line at 0 pallets exists when the office gave the customer pallets with
  // + and ✓, or the customer removed a product that had pallets arranged —
  // and it stays behind, empty, when the office later clears those pallets.
  // Only the empty one is not "ordered another variety of the family"
  // (James, 2026-12-13).
  it("counts a 0-pallet line of the family only while it has pallets arranged", () => {
    const zeroLine = (customerId: string) => ({
      id: `order-${customerId}`,
      customer_company_id: customerId,
      status: "open",
      daily_order_products: [
        {
          id: `line-${customerId}`,
          daily_order_id: `order-${customerId}`,
          product_variety_id: lemon72.id,
          pallets_ordered: 0,
          comment: null,
          product_varieties: lemon72,
        },
      ],
    });
    const board = buildBoard({
      picks: [],
      orders: [order("c-sibling", [lemon72]), zeroLine("c-arranged"), zeroLine("c-empty")],
      records: [
        {
          id: "record-1",
          daily_pick_product_id: "pick-line-1",
          daily_order_product_id: "line-c-arranged",
          customer_company_id: "c-arranged",
          quantity_pallets: 2,
          price: null,
          price_type: null,
        },
      ],
      companies: [
        { id: "c-sibling", name: "א לימון 72", default_pickup_time: null },
        { id: "c-arranged", name: "ב קיבל בלי הזמנה", default_pickup_time: null },
        { id: "c-empty", name: "ג שורה ריקה", default_pickup_time: null },
      ],
    }).customers;
    const split = splitCustomersByVariety(board, lemon100.id, none, "family-lemon");
    expect(ids(split.family)).toEqual(["c-sibling", "c-arranged"]);
    expect(ids(split.other)).toEqual(["c-empty"]);
  });

  it("has no middle group when the selected family is not known", () => {
    const split = splitCustomersByVariety(customers, lemon100.id, none, null);
    expect(ids(split.family)).toEqual([]);
    expect(ids(split.other)).toEqual(["c-sibling", "c-other-family", "c-nothing"]);
  });

  it("with nothing selected, lists only customers who ordered something, in one group", () => {
    const split = splitCustomersByVariety(customers, null, none, null);
    expect(ids(split.ordering)).toEqual(["c-this", "c-both", "c-sibling", "c-other-family"]);
    expect(split.family).toEqual([]);
    expect(split.other).toEqual([]);
  });
});
