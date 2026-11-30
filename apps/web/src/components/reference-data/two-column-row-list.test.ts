import { describe, expect, it } from "vitest";

import { splitIntoColumns } from "./two-column-row-list";

describe("splitIntoColumns", () => {
  it("down: the first half, rounded up, then the rest", () => {
    expect(splitIntoColumns([1, 2, 3, 4, 5], "down")).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
    expect(splitIntoColumns([1, 2, 3, 4], "down")).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(splitIntoColumns([1], "down")).toEqual([[1], []]);
    expect(splitIntoColumns([], "down")).toEqual([[], []]);
  });

  it("across: alternates by index, exactly as today", () => {
    expect(splitIntoColumns([1, 2, 3, 4, 5], "across")).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
  });
});
