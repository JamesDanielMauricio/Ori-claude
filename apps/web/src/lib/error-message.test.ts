import { updateArrangementRecordInputSchema } from "@ori/domain/arrangement";
import { savePickLinesInputSchema } from "@ori/domain/grower";
import { saveCustomerInputSchema, saveProductInputSchema } from "@ori/domain/reference-data";
import {
  COMMENT_LENGTH_MESSAGE,
  LEFTOVER_PALLETS_MESSAGE,
  ORDERED_PALLETS_MESSAGE,
  PICKED_PALLETS_MESSAGE,
} from "@ori/shared/limits";
import { PALLET_QUANTITY_MESSAGE } from "@ori/shared/pallets";
import { describe, expect, it } from "vitest";

import { errorMessage } from "./error-message";

// The errors here are REAL ones, thrown by the same schemas the save buttons
// parse their forms with — so a change in how zod shapes its issues shows up
// here rather than as English JSON in a toast.
function thrownBy(parse: () => unknown): unknown {
  try {
    parse();
  } catch (error) {
    return error;
  }
  throw new Error("expected the schema to reject this input");
}

const validProduct = {
  id: null,
  familyId: "11111111-1111-4111-8111-111111111111",
  name: "זן",
  sizes: null,
  packType: null,
  price: null,
  priceRangeFrom: null,
  priceRangeTo: null,
  priceType: null,
  noOverbooking: 0,
  highlightPriceFluctuations: false,
  isSeasonalAvailable: true,
  numberOfOrdersPerCustomer: null,
  expectedVersion: null,
};

describe("errorMessage", () => {
  it("says which price a price type needs (migration 0100)", () => {
    expect(errorMessage(thrownBy(() => saveProductInputSchema.parse({ ...validProduct, priceType: "fixed" })))).toBe(
      'לסוג המחיר "מספר" יש להזין מחיר.',
    );
    expect(
      errorMessage(
        thrownBy(() => saveProductInputSchema.parse({ ...validProduct, priceType: "range", priceRangeFrom: 12, priceRangeTo: 10 })),
      ),
    ).toBe('בטווח המחירים, "מ-" לא יכול להיות גבוה מ"עד".');
  });

  it("says what to fix for a blank required name, instead of the ZodError's JSON", () => {
    const error = thrownBy(() =>
      saveCustomerInputSchema.parse({
        id: null,
        name: "",
        status: "active",
        canSeeProductPrices: false,
        whatsappGroupId: null,
      }),
    );
    expect(errorMessage(error)).toBe("יש למלא את כל שדות החובה.");
  });

  it("explains number problems in words", () => {
    expect(
      errorMessage(thrownBy(() => saveProductInputSchema.parse({ ...validProduct, noOverbooking: 1.5 }))),
    ).toBe("יש להזין מספר שלם.");
    // A negative overbooking allowance (found 2026-11-22: −2 was saved).
    expect(
      errorMessage(thrownBy(() => saveProductInputSchema.parse({ ...validProduct, noOverbooking: -2 }))),
    ).toBe("המספר שהוזן קטן מדי.");
    // An order limit of 0 is allowed since migration 0114 (the product can't
    // be ordered); below 0 is still refused.
    expect(
      errorMessage(
        thrownBy(() => saveProductInputSchema.parse({ ...validProduct, numberOfOrdersPerCustomer: -1 })),
      ),
    ).toBe("המספר שהוזן קטן מדי.");
    expect(
      errorMessage(thrownBy(() => saveProductInputSchema.parse({ ...validProduct, price: Number("x") }))),
    ).toBe("יש להזין מספר.");
    expect(
      errorMessage(
        thrownBy(() =>
          updateArrangementRecordInputSchema.parse({
            id: "11111111-1111-4111-8111-111111111111",
            quantityPallets: 0,
          }),
        ),
      ),
    ).toBe("המספר שהוזן קטן מדי.");
  });

  it("says a quantity takes one decimal place at most (Task 35)", () => {
    expect(
      errorMessage(
        thrownBy(() =>
          updateArrangementRecordInputSchema.parse({
            id: "11111111-1111-4111-8111-111111111111",
            quantityPallets: 0.14,
          }),
        ),
      ),
    ).toBe("כמות משטחים יכולה לכלול ספרה אחת לכל היותר אחרי הנקודה (למשל 0.4).");
  });

  it("asks for a choice when an id is missing", () => {
    expect(errorMessage(thrownBy(() => saveProductInputSchema.parse({ ...validProduct, familyId: "" })))).toBe(
      "יש לבחור ערך מהרשימה.",
    );
  });

  it("passes other errors' own messages through, and never returns an empty string", () => {
    expect(errorMessage({ code: "P0009", message: "OVER_ALLOCATION: too many" })).toBe(
      "OVER_ALLOCATION: too many",
    );
    expect(errorMessage(new Error("network down"))).toBe("network down");
    expect(errorMessage({ message: "" })).toBe("שגיאה לא ידועה");
    expect(errorMessage(null)).toBe("שגיאה לא ידועה");
    expect(errorMessage("text")).toBe("שגיאה לא ידועה");
  });

  it("explains save_pick_lines' refusals, from the function's own messages (migration 0076)", () => {
    expect(
      errorMessage({
        code: "P0006",
        message:
          "CONFLICT: cannot reduce pallets picked + leftover to 3 — 5.00 pallets already arranged to customers for this line",
      }),
    ).toBe("כבר סודרו 5 משטחים מאחד המוצרים ללקוחות, ואי אפשר להוריד את מה שנקטף ואת העודף שלו מתחת לזה.");
    expect(
      errorMessage({ code: "P0007", message: "INVALID_STATE: this pick is closed — no further edits are permitted" }),
    ).toBe("הליקוט סגור, ואי אפשר לשנות אותו.");
    expect(
      errorMessage({
        code: "P0002",
        message: "NOT_FOUND: pick product line 11111111-1111-4111-8111-111111111111 does not exist",
      }),
    ).toBe("אחד המוצרים כבר לא בליקוט. רעננו את הדף ונסו שוב.");
    expect(errorMessage({ code: "42501", message: "FORBIDDEN: not this pick's grower" })).toBe(
      "אין הרשאה לשנות את הליקוט הזה.",
    );
  });

  it("leaves the same codes alone when another function raised them", () => {
    const proposal = "CONFLICT: 2 cell(s) of this proposal were filled after it was read";
    expect(errorMessage({ code: "P0006", message: proposal })).toBe(proposal);
    const submit = "INVALID_STATE: pick 1 is submitted — can only submit from draft";
    expect(errorMessage({ code: "P0007", message: submit })).toBe(submit);
  });

  it("explains a delete refused because the record is in use, and only a delete", () => {
    expect(
      errorMessage({
        code: "23503",
        message: 'update or delete on table "companies" violates foreign key constraint "daily_orders_customer_company_id_fkey" on table "daily_orders"',
      }),
    ).toMatch(/^אי אפשר למחוק — הרשומה כבר בשימוש/);
    const insert = 'insert or update on table "daily_orders" violates foreign key constraint "daily_orders_customer_company_id_fkey"';
    expect(errorMessage({ code: "23503", message: insert })).toBe(insert);
  });

  it("maps the recipient refusals", () => {
    expect(
      errorMessage({ code: "P0008", message: "INVALID_INPUT: choose at least one recipient" }),
    ).toBe("יש לבחור לפחות אדם אחד.");
    expect(
      errorMessage({
        code: "P0008",
        message: "INVALID_INPUT: a recipient is not a user of this customer",
      }),
    ).toBe("אחד המקבלים כבר לא משויך ללקוח הזה. סגרו את החלון ופתחו אותו שוב.");
    const other = "INVALID_INPUT: something else";
    expect(errorMessage({ code: "P0008", message: other })).toBe(other);
  });

  // submit_order's refusal of a line over what is left for this customer
  // (migration 0042; 0107 today). The order screen checks the same limit
  // first, so this is reached only when the stock changed after it did:
  // another customer took the last pallets while the confirmation was open,
  // or both pressed send at once. Found in a real browser on 2026-11-22: the
  // toast showed this English, scrambled by the right-to-left page.
  it("explains an order refused because the stock changed meanwhile", () => {
    const overLimit = (limit: string) => ({
      code: "P0008",
      message: `INVALID_INPUT: 13 pallets requested exceeds the ${limit} pallet limit available for this product`,
    });
    expect(errorMessage(overLimit("12.00"))).toBe(
      "המלאי השתנה בינתיים, ומאחד המוצרים אפשר להזמין עכשיו עד 12. תקנו את הכמות ושלחו שוב.",
    );
    expect(errorMessage(overLimit("2.50"))).toBe(
      "המלאי השתנה בינתיים, ומאחד המוצרים אפשר להזמין עכשיו עד 2.5. תקנו את הכמות ושלחו שוב.",
    );
    expect(errorMessage(overLimit("0.00"))).toBe("המלאי השתנה בינתיים, ואחד המוצרים אזל. תקנו את הכמות ושלחו שוב.");
  });

  // submit_order's refusal of a send whose screen missed a change (migration
  // 0111, workbook Task 09): someone else changed the order after the screen
  // read it. The order screen reads it again, keeping what was typed.
  it("explains an order refused because it changed since the screen read it, and only that refusal", () => {
    expect(errorMessage({ code: "P0006", message: "CONFLICT: the order changed since this screen read it" })).toBe(
      "מישהו אחר עדכן את ההזמנה בינתיים, ולכן היא לא נשלחה. המסך עודכן, ומה שהקלדתם נשאר בו — בדקו ושלחו שוב.",
    );
    const other = "CONFLICT: something else changed";
    expect(errorMessage({ code: "P0006", message: other })).toBe(other);
  });

  it("maps the reminder refusal for an order the customer already sent, and only that one", () => {
    expect(
      errorMessage({
        code: "P0007",
        message: "INVALID_STATE: cannot send a reminder about an order that's already been submitted",
      }),
    ).toBe("הלקוח כבר שלח את ההזמנה, ואין צורך בתזכורת.");
    const other = "INVALID_STATE: cannot send a reminder about something else";
    expect(errorMessage({ code: "P0007", message: other })).toBe(other);
  });

  // The limits (migration 0109, packages/shared/src/limits.ts): the schemas'
  // own Hebrew messages pass through, and so does the database's refusal of
  // the same rule, should a screen ever send what the schema missed.
  it("shows a pick or order limit's own Hebrew message", () => {
    const tooMany = savePickLines({ palletsPicked: 10000 });
    expect(errorMessage(tooMany)).toBe(PICKED_PALLETS_MESSAGE);
    // Half a pallet is a pick since migration 0117; a quarter is not.
    const quarter = savePickLines({ palletsPicked: 4.25 });
    expect(errorMessage(quarter)).toBe(PALLET_QUANTITY_MESSAGE);
    const longComment = savePickLines({ comment: "א".repeat(501) });
    expect(errorMessage(longComment)).toBe(COMMENT_LENGTH_MESSAGE);
  });

  it("maps the database's refusal of each limit (23514) to the same Hebrew", () => {
    const refusal = (constraint: string, table = "daily_pick_products") => ({
      code: "23514",
      message: `new row for relation "${table}" violates check constraint "${constraint}"`,
    });
    expect(errorMessage(refusal("daily_pick_products_pallets_picked_tenths"))).toBe(
      PALLET_QUANTITY_MESSAGE,
    );
    expect(errorMessage(refusal("daily_pick_products_pallets_picked_range"))).toBe(PICKED_PALLETS_MESSAGE);
    // Not a CHECK but a trigger that words its refusal the same way (0109).
    expect(errorMessage(refusal("daily_pick_products_leftover_range"))).toBe(LEFTOVER_PALLETS_MESSAGE);
    expect(errorMessage(refusal("daily_order_products_pallets_ordered_range", "daily_order_products"))).toBe(
      ORDERED_PALLETS_MESSAGE,
    );
    for (const [constraint, table] of [
      ["daily_pick_products_comment_length", "daily_pick_products"],
      ["daily_order_products_comment_length", "daily_order_products"],
      ["daily_orders_comment_length", "daily_orders"],
    ] as const) {
      expect(errorMessage(refusal(constraint, table))).toBe(COMMENT_LENGTH_MESSAGE);
    }
    // Any other rule keeps its own words.
    const other = refusal("some_other_rule");
    expect(errorMessage(other)).toBe(other.message);
  });

  // 0089 refuses adding, re-sizing or removing an arrangement of a grower's
  // closed pick (the truck icon); its message is already Hebrew.
  it("shows the closed-pick refusal (P0010) in its own Hebrew", () => {
    const closedPick = "הליקוט של המגדל סגור (סמל המשאית). כדי לשנות את הסידור שלו, פתחו את הליקוט מחדש.";
    expect(errorMessage({ code: "P0010", message: closedPick })).toBe(closedPick);
  });
});

// A pick save's ZodError, as the editors meet it before sending.
function savePickLines(line: Record<string, unknown>) {
  const result = savePickLinesInputSchema.safeParse({
    dailyPickId: "00000000-0000-4000-8000-000000000001",
    lines: [
      {
        dailyPickProductId: "00000000-0000-4000-8000-000000000002",
        palletsPicked: 1,
        leftoverPallets: 0,
        comment: null,
        ...line,
      },
    ],
  });
  if (result.success) throw new Error("expected the schema to refuse this line");
  return result.error;
}
