import { describe, expect, it } from "vitest";

import { computeOrderStats, type OrderStatsLine } from "./order-stats";

const days = [
  { id: "d1", trade_date: "2026-12-01" },
  { id: "d2", trade_date: "2026-12-02" },
];

const line = (
  dayId: string,
  customerId: string,
  ordered: number,
  received: number,
): OrderStatsLine => ({ dayId, customerId, customerName: `לקוח ${customerId}`, ordered, received });

describe("computeOrderStats", () => {
  it("averages customers who ordered and pallets ordered over the window's days", () => {
    const stats = computeOrderStats(days, [
      // d1: A orders two products (still one customer), B one.
      line("d1", "A", 2, 2),
      line("d1", "A", 3, 3),
      line("d1", "B", 1, 1),
      // d2: only A.
      line("d2", "A", 4, 4),
    ]);
    expect(stats.dayCount).toBe(2);
    expect(stats.avgCustomersPerDay).toBe(1.5); // (2 + 1) / 2
    expect(stats.avgPalletsPerDay).toBe(5); // (2 + 3 + 1 + 4) / 2
    expect(stats.firstDate).toBe("2026-12-01");
    expect(stats.lastDate).toBe("2026-12-02");
  });

  it("counts a day nobody ordered on in the average", () => {
    const stats = computeOrderStats(days, [line("d1", "A", 6, 6)]);
    expect(stats.avgCustomersPerDay).toBe(0.5);
    expect(stats.avgPalletsPerDay).toBe(3);
  });

  it("ignores lines of 0 pallets, even when an extra was arranged on them", () => {
    const stats = computeOrderStats(days, [line("d1", "A", 0, 5), line("d1", "B", 2, 1)]);
    expect(stats.avgCustomersPerDay).toBe(0.5); // only B ordered
    expect(stats.fulfilment.map((c) => c.customerId)).toEqual(["B"]);
    expect(stats.topCustomers.map((c) => c.customerId)).toEqual(["B"]);
  });

  it("caps each line at its order, so extra on one product does not cover another", () => {
    const stats = computeOrderStats(days, [
      line("d1", "A", 4, 8), // got double
      line("d1", "A", 4, 0), // got nothing
    ]);
    expect(stats.fulfilment[0]).toMatchObject({ ordered: 8, received: 4, rate: 0.5 });
  });

  it("lists every customer lowest rate first, ties by name", () => {
    const stats = computeOrderStats(days, [
      line("d1", "C", 2, 2), // 100%
      line("d1", "A", 2, 0), // 0%
      line("d1", "B", 4, 3), // 75%
      line("d2", "D", 1, 0), // 0%
    ]);
    expect(stats.fulfilment.map((c) => [c.customerId, c.rate])).toEqual([
      ["A", 0],
      ["D", 0],
      ["B", 0.75],
      ["C", 1],
    ]);
  });

  it("takes the 5 customers with the most pallets ordered", () => {
    const stats = computeOrderStats(days, [
      line("d1", "A", 1, 0),
      line("d1", "B", 6, 0),
      line("d2", "B", 1, 0),
      line("d1", "C", 3, 0),
      line("d1", "D", 9, 0),
      line("d1", "E", 2, 0),
      line("d1", "F", 4, 0),
    ]);
    expect(stats.topCustomers).toEqual([
      { customerId: "D", customerName: "לקוח D", pallets: 9 },
      { customerId: "B", customerName: "לקוח B", pallets: 7 },
      { customerId: "F", customerName: "לקוח F", pallets: 4 },
      { customerId: "C", customerName: "לקוח C", pallets: 3 },
      { customerId: "E", customerName: "לקוח E", pallets: 2 },
    ]);
  });

  it("rounds sums back to two decimals", () => {
    const stats = computeOrderStats(days, [line("d1", "A", 0.1, 0.1), line("d1", "A", 0.2, 0.2)]);
    expect(stats.fulfilment[0]).toMatchObject({ ordered: 0.3, received: 0.3, rate: 1 });
  });

  it("drops lines outside the window", () => {
    const stats = computeOrderStats(days, [line("old", "A", 5, 5)]);
    expect(stats.avgPalletsPerDay).toBe(0);
    expect(stats.fulfilment).toEqual([]);
  });

  it("has no averages without days", () => {
    const stats = computeOrderStats([], []);
    expect(stats).toMatchObject({
      dayCount: 0,
      firstDate: null,
      avgCustomersPerDay: null,
      avgPalletsPerDay: null,
    });
  });
});
