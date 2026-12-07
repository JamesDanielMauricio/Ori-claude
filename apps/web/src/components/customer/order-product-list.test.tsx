import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { OrderProductList, type OrderFamilyRow, type OrderVarietyRow } from "./order-product-list";

// The real Dialog portals into document.body, which the server renderer (and
// this node test environment) has no notion of. The list's only dialog shows
// a product's picture, which plays no part in these tests.
vi.mock("@/components/ui/dialog", () => ({ Dialog: () => null }));

const variety = (name: string, pallets: string): OrderVarietyRow => ({
  varietyId: `v-${name}`,
  varietyName: name,
  priceLabel: null,
  packType: "pallets",
  pallets,
  comment: "",
});

const families: OrderFamilyRow[] = [
  // Two of its three products are on the order (1.5 is a real quantity).
  { familyId: "f-pineapple", familyName: "אננס", varieties: [variety("קווין", "3"), variety("אננס ישראלי", "1.5"), variety("מיני", "0")] },
  // Nothing on the order: one box empty, one at 0.
  { familyId: "f-peach", familyName: "אפרסק", varieties: [variety("ענבר", ""), variety("פלטפרוקס", "0")] },
];

// Each family's header row: its classes, and the text a person reads on it.
function familyHeaders() {
  const html = renderToStaticMarkup(<OrderProductList families={families} editable />);
  return [...html.matchAll(/<button type="button" aria-expanded="(?:true|false)" class="([^"]*)">(.*?)<\/button>/gs)].map(
    ([, classes = "", inner = ""]) => ({ classes: classes.split(/\s+/), text: inner.replace(/<[^>]+>/g, "") }),
  );
}

// Each product (variety) row: its classes, and the text a person reads on it.
function varietyRows() {
  const html = renderToStaticMarkup(<OrderProductList families={families} editable />);
  return [...html.matchAll(/<li class="(flex flex-wrap[^"]*)">([\s\S]*?)<\/li>/g)].map(
    ([, classes = "", inner = ""]) => ({ classes: classes.split(/\s+/), text: inner.replace(/<[^>]+>/g, "") }),
  );
}

// Any shadow class: the highlight once carried a 4px accent bar on its edge
// as an inset shadow, which James asked to remove (2026-12-07).
const hasShadow = (classes: string[] | undefined) => (classes ?? []).some((name) => name.startsWith("shadow-"));

// James, 2026-12-06: no count of filled products on a family's row any more;
// a family with something on it is highlighted green instead. 2026-12-07: the
// green background only, without the bar along its edge.
describe("OrderProductList family rows", () => {
  it("highlights a family with something on the order in green, with no bar along its edge", () => {
    const [pineapple] = familyHeaders();
    expect(pineapple?.classes).toContain("bg-accent-soft");
    expect(hasShadow(pineapple?.classes)).toBe(false);
  });

  it("leaves a family with nothing on the order plain", () => {
    const [, peach] = familyHeaders();
    expect(peach?.classes).not.toContain("bg-accent-soft");
    expect(hasShadow(peach?.classes)).toBe(false);
  });

  it("shows no count on a family's row, only its name", () => {
    expect(familyHeaders().map((header) => header.text)).toEqual(["אננס", "אפרסק"]);
  });
});

// James, 2026-12-07: each product with a quantity on the order is highlighted
// too, in the family row's green, so an opened family shows which of its
// products are filled in.
describe("OrderProductList product rows", () => {
  const highlighted = (name: string) => varietyRows().find((row) => row.text.includes(name))?.classes.includes("bg-accent-soft");

  it("highlights each product with a quantity, a fraction included", () => {
    expect(highlighted("קווין")).toBe(true);
    expect(highlighted("אננס ישראלי")).toBe(true);
  });

  it("leaves a product at 0 or with an empty box plain, even in a highlighted family", () => {
    expect(highlighted("מיני")).toBe(false);
    expect(highlighted("ענבר")).toBe(false);
    expect(highlighted("פלטפרוקס")).toBe(false);
  });

  it("draws no bar along a product row's edge", () => {
    expect(varietyRows().some((row) => hasShadow(row.classes))).toBe(false);
  });
});
