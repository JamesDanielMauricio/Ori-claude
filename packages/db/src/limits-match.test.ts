import { readFileSync } from "node:fs";

import {
  MAX_COMMENT_LENGTH,
  MAX_LEFTOVER_PALLETS,
  MAX_ORDERED_PALLETS,
  MAX_PICKED_PALLETS,
} from "@ori/shared/limits";
import { describe, expect, it } from "vitest";

// The limits exist twice: in the database (migration 0109, which refuses a
// row however it is written) and in packages/shared/src/limits.ts (which the
// screens and the zod schemas check first, to answer in Hebrew). If the two
// drift, a screen lets through what the database then refuses with an English
// error — or refuses what the database would take. This reads the migration's
// own text and holds every number in it to the shared one.
const sql = readFileSync(
  new URL("../migrations/0109_pick-and-order-limits.sql", import.meta.url),
  "utf8",
);
// 0117 replaced 0109's whole-pallet rule for picks with tenths (decision D18).
const tenthsSql = readFileSync(
  new URL("../migrations/0117_picks-in-tenths.sql", import.meta.url),
  "utf8",
);

// The CHECK expression of one constraint, as the migration writes it.
function checkOf(name: string, source = sql): string {
  const match = new RegExp(`add constraint ${name}\\s+check \\(([^;]*?)\\)(?:,|;)`, "s").exec(
    source,
  );
  if (!match) throw new Error(`constraint ${name} not found`);
  return match[1]!.replace(/\s+/g, " ");
}

describe("the database's limits (0109) match the screens' (packages/shared/src/limits.ts)", () => {
  // isPalletQuantity (packages/shared/src/pallets.ts) is the screens' side.
  it("picked pallets: tenths since 0117, from 0 to MAX_PICKED_PALLETS", () => {
    expect(tenthsSql).toContain(
      "drop constraint if exists daily_pick_products_pallets_picked_whole",
    );
    expect(checkOf("daily_pick_products_pallets_picked_tenths", tenthsSql)).toBe(
      "pallets_picked = trunc(pallets_picked, 1)",
    );
    expect(checkOf("daily_pick_products_pallets_picked_range")).toBe(
      `pallets_picked >= 0 and pallets_picked <= ${MAX_PICKED_PALLETS}`,
    );
  });

  it("leftover pallets: a changed leftover is tenths, from 0 to MAX_LEFTOVER_PALLETS", () => {
    const body =
      /create or replace function public\.refuse_leftover_out_of_range\(\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/.exec(
        sql,
      )?.[1];
    if (!body) throw new Error("refuse_leftover_out_of_range not found in 0109");
    const rule = body.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");
    expect(rule).toContain("if new.leftover_pallets is distinct from old.leftover_pallets and (");
    expect(rule).toContain("new.leftover_pallets < 0");
    expect(rule).toContain(`new.leftover_pallets > ${MAX_LEFTOVER_PALLETS}`);
    expect(rule).toContain("new.leftover_pallets <> trunc(new.leftover_pallets, 1)");
  });

  // Opening a day inserts each line with the last day's picked + leftover −
  // arranged, which can pass any limit. A CHECK on leftover_pallets — or a
  // trigger that also fires on INSERT — would refuse that, and with it the
  // opening of the whole day.
  it("never holds a carried-over leftover to the limit: no CHECK on it, and the trigger fires on UPDATE only", () => {
    const leftoverChecks = [...sql.matchAll(/add constraint (\w+)\s+check \(([^;]*?)\)(?:,|;)/gs)]
      .filter(([, , expression]) => /leftover/.test(expression!))
      .map(([, name]) => name);
    expect(leftoverChecks).toEqual([]);
    const trigger = /create trigger daily_pick_products_leftover_range\s+([\s\S]*?);/
      .exec(sql)?.[1]
      ?.replace(/\s+/g, " ");
    expect(trigger).toBe(
      "before update of leftover_pallets on public.daily_pick_products for each row execute function public.refuse_leftover_out_of_range()",
    );
  });

  it("ordered pallets: from 0 to MAX_ORDERED_PALLETS", () => {
    expect(checkOf("daily_order_products_pallets_ordered_range")).toBe(
      `pallets_ordered >= 0 and pallets_ordered <= ${MAX_ORDERED_PALLETS}`,
    );
  });

  it("every comment: up to MAX_COMMENT_LENGTH characters", () => {
    for (const name of [
      "daily_pick_products_comment_length",
      "daily_order_products_comment_length",
      "daily_orders_comment_length",
    ]) {
      expect(checkOf(name)).toBe(`char_length(comment) <= ${MAX_COMMENT_LENGTH}`);
    }
  });

  // The office's comment on a customer for the day (migration 0120) keeps the
  // same limit: its box on "סידור לפי לקוח" stops at MAX_COMMENT_LENGTH.
  it("the office's comment on a customer (0120): up to MAX_COMMENT_LENGTH characters", () => {
    const comments = readFileSync(
      new URL("../migrations/0120_arranged-by-customer-comments-and-checks.sql", import.meta.url),
      "utf8",
    );
    expect(
      /constraint arranged_customer_comments_comment_length check \(([^;]*?)\),/.exec(
        comments,
      )?.[1],
    ).toBe(`char_length(comment) <= ${MAX_COMMENT_LENGTH}`);
  });
});
