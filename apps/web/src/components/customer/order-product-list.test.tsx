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

// James, 2026-12-06: no count of filled products on a family's row any more;
// a family with something on it is highlighted green instead, in the same
// green as a sent row on בשם מגדל / בשם לקוח.
describe("OrderProductList family rows", () => {
  it("highlights a family with something on the order in the sent-row green", () => {
    const [pineapple] = familyHeaders();
    expect(pineapple?.classes).toEqual(expect.arrayContaining(["bg-accent-soft", "shadow-[inset_-4px_0_0_var(--color-accent)]"]));
  });

  it("leaves a family with nothing on the order plain", () => {
    const [, peach] = familyHeaders();
    expect(peach?.classes).not.toContain("bg-accent-soft");
    expect(peach?.classes).not.toContain("shadow-[inset_-4px_0_0_var(--color-accent)]");
  });

  it("shows no count on a family's row, only its name", () => {
    expect(familyHeaders().map((header) => header.text)).toEqual(["אננס", "אפרסק"]);
  });
});
