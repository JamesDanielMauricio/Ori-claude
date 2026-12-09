import { memo, useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { StatusPill } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";
import { blockWheel } from "@/lib/integer-input";
import { limitToOneDecimal } from "@/lib/pallet-input";

import { PREFERRED_GROWER_LABEL } from "./preferred-grower";

export interface OrderVarietyRow {
  varietyId: string;
  varietyName: string;
  priceLabel: string | null;
  packType: "pallets" | "crates" | null;
  pallets: string;
  comment: string;
  outOfStock?: boolean;
  // The variety's own picture (migration 0094) — Bubble's "לחצו כאן לתמונה
  // עדכנית". Null or absent: no picture, no link.
  imageUrl?: string | null;
  // The most this customer can have on this line right now (order-draft.ts's
  // orderLimit), shown beside the quantity box as "מקסימום". Given only on
  // the customer's own order screen: staff ordering on a customer's behalf
  // may deliberately go past it (submit_order never holds them to it), and
  // the read-only historical view builds its rows from already-submitted
  // lines, which carry no live stock figure.
  limit?: number;
  // Two or more growers have this variety in stock today, so the order can
  // name the one it would prefer — the "מגדל מועדף" button (workbook Task 36,
  // migration 0095). Shown only while the row is editable; the choice itself
  // lives in `comment` (preferred-grower.ts).
  choosesGrower?: boolean;
  // The grower `comment` names as preferred, or null: read by the host
  // against the same growers its chooser offers (preferred-grower.ts), so a
  // preference typed or removed by hand shows here too, and the row and the
  // chooser never disagree about it.
  preferredGrower?: string | null;
}

// Where a variety row's price moves from under the name to the middle of
// the row, by the row's own width threshold (see priceLayout in VarietyRow).
// Whole class names, so Tailwind finds them in the source.
const PRICE_LAYOUT = {
  at2xl: {
    underName: "@2xl:hidden",
    centred: "@2xl:block",
    controls: "@2xl:flex @2xl:flex-1 @2xl:items-center @2xl:justify-end @2xl:gap-3",
  },
  at3xl: {
    underName: "@3xl:hidden",
    centred: "@3xl:block",
    controls: "@3xl:flex @3xl:flex-1 @3xl:items-center @3xl:justify-end @3xl:gap-3",
  },
  at4xl: {
    underName: "@4xl:hidden",
    centred: "@4xl:block",
    controls: "@4xl:flex @4xl:flex-1 @4xl:items-center @4xl:justify-end @4xl:gap-3",
  },
} as const;

const PACK_TYPE_LABEL: Record<"pallets" | "crates", string> = {
  pallets: "משטחים",
  crates: "ארגזים",
};

export interface OrderFamilyRow {
  familyId: string;
  familyName: string;
  // product_families.image_url (migration 0036, applied 2026-09-08) — null
  // until a real photo is set per family; ProductThumbnail falls back to a
  // generic icon either way.
  imageUrl?: string | null;
  varieties: OrderVarietyRow[];
}

// The reference design's shop screen: a collapsed row per product FAMILY
// (photo + name + chevron), expanding to that family's individual
// varieties — each with its own price/quantity/comment. One shared
// presentation for both the live order screen (editable) and the
// read-only historical order view (past, closed trading days);
// `onChangePallets`/`onOpenComment`/`onChooseGrower` are omitted in the
// read-only case.
//
// The quantity is one typed number box everywhere, in steps of 0.1 (workbook
// Task 35: a fraction of a pallet can be ordered). It replaced a dropdown on
// the customer's own screen, which would have needed ten options per pallet.
// What the dropdown did there — keep a customer from asking for more than
// they may have — is now the row's `limit`: shown beside the box, the box
// turned red when it is passed, and the send stopped until it is lowered
// (OrderLinesEditor). A row without a `limit` has no ceiling to show.
export function OrderProductList({
  families,
  editable,
  onChangePallets,
  onOpenComment,
  onChooseGrower,
  initiallyExpandedIds,
}: {
  families: OrderFamilyRow[];
  editable: boolean;
  // The families open when the list first mounts; read once, after which
  // opening and closing is the user's alone. Omitted = all closed.
  initiallyExpandedIds?: ReadonlySet<string>;
  onChangePallets?: (varietyId: string, value: string) => void;
  onOpenComment?: (varietyId: string) => void;
  onChooseGrower?: (varietyId: string) => void;
}) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(initiallyExpandedIds));
  // The picture a "לחצו כאן לתמונה עדכנית" link opened (migration 0094). The
  // state setter is passed to the memoized rows as is, so it never changes.
  const [pictureFor, setPictureFor] = useState<{ name: string; url: string } | null>(null);

  function toggle(familyId: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(familyId)) {
        next.delete(familyId);
      } else {
        next.add(familyId);
      }
      return next;
    });
  }

  return (
    // `@container`: the variety rows inside switch layout on THIS list's
    // width, not the viewport's — the two diverge. The viewport gains a
    // 256px sidebar at `md`, so a 768px screen leaves this list narrower
    // than a 767px one does, and the same component also mounts inside the
    // arrangement board's order dialog, where the viewport says nothing
    // about the room available. See the row's own note for the threshold.
    <>
      <ul className="@container">
        {families.map((family, familyIndex) => {
          const isOpen = expandedIds.has(family.familyId);
          // Whether any variety in this family already carries a quantity. Its
          // row is then highlighted green, so a user scrolling a long catalog
          // can see what they've already filled in without opening every
          // family to check — previously the only way to find your own
          // entries was to expand each one in turn. A highlight rather than a
          // count (James, 2026-12-06): the count chip it replaced said how
          // many, which nobody needed. The green background only: the accent
          // bar it first carried along its edge, borrowed from a sent row on
          // בשם מגדל / בשם לקוח, came off at James's request (2026-12-07).
          const hasOrdered = family.varieties.some((variety) => Number(variety.pallets) > 0);

          return (
            <li
              key={family.familyId}
              className="animate-stagger-in border-b border-border last:border-b-0"
              // Capped at 8 so a long catalog's last rows don't arrive after
              // the user has already started scrolling (see globals.css).
              style={{ "--stagger-index": Math.min(familyIndex, 8) } as React.CSSProperties}
            >
              <button
                type="button"
                onClick={() => toggle(family.familyId)}
                aria-expanded={isOpen}
                className={`group flex w-full items-center gap-3 px-4 py-3 text-start transition-colors duration-200 ${
                  hasOrdered
                    ? "bg-accent-soft"
                    : isOpen
                      ? "bg-accent-soft/40"
                      : "hover:bg-surface-muted"
                }`}
              >
                <ProductThumbnail imageUrl={family.imageUrl ?? null} />
                <Icon
                  name="chevronDown"
                  className={`h-4 w-4 shrink-0 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
                    isOpen ? "rotate-180 text-accent" : "text-ink-muted group-hover:text-accent"
                  }`}
                />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {family.familyName}
                </span>
              </button>

              {/* Always rendered, height-animated by the CSS grid technique in
                  globals.css (`.accordion-panel`) rather than mounted and
                  unmounted. Two reasons: a collapse can animate closed at all
                  only if the content still exists on the way out, and keeping
                  the inputs mounted preserves anything typed into a family the
                  user collapses and reopens before saving.
                  `inert` keeps the hidden subtree out of the tab order and off
                  the accessibility tree while it's closed — without it, tabbing
                  past a collapsed family walks through invisible inputs. */}
              <div className="accordion-panel" data-open={isOpen}>
                <div>
                  <ul className="border-t border-border bg-surface-muted/60" inert={!isOpen}>
                    {family.varieties.map((variety) => (
                      <OrderVarietyItem
                        key={variety.varietyId}
                        {...variety}
                        editable={editable}
                        onChangePallets={onChangePallets}
                        onOpenComment={onOpenComment}
                        onChooseGrower={onChooseGrower}
                        onOpenPicture={setPictureFor}
                      />
                    ))}
                  </ul>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={pictureFor !== null}
        onClose={() => setPictureFor(null)}
        title={pictureFor?.name ?? ""}
      >
        {pictureFor && (
          <img
            src={pictureFor.url}
            alt={pictureFor.name}
            className="max-h-[70vh] w-full object-contain"
          />
        )}
      </Dialog>
    </>
  );
}

// One variety's row. Memoized, and given only primitives and the host's
// stable callbacks: the editor re-renders on every keystroke, and every
// family's rows stay mounted (see the accordion note above), so without it
// each digit re-rendered every row in the catalogue to change one.
const OrderVarietyItem = memo(function OrderVarietyItem({
  editable,
  onChangePallets,
  onOpenComment,
  onChooseGrower,
  onOpenPicture,
  ...variety
}: OrderVarietyRow & {
  editable: boolean;
  onChangePallets?: ((varietyId: string, value: string) => void) | undefined;
  onOpenComment?: ((varietyId: string) => void) | undefined;
  onChooseGrower?: ((varietyId: string) => void) | undefined;
  onOpenPicture?: ((picture: { name: string; url: string }) => void) | undefined;
}) {
  const limit = variety.limit;
  // More than this customer may have on the line now: the
  // box and the limit beside it turn red, and the send
  // stops until it is lowered (OrderLinesEditor).
  const overLimit = limit !== undefined && Number(variety.pallets || 0) > limit;
  const limitId = `order-limit-${variety.varietyId}`;
  const showsGrowerButton = editable && variety.choosesGrower === true;
  const preferredGrower = showsGrowerButton ? (variety.preferredGrower ?? null) : null;
  const preferredGrowerText = preferredGrower
    ? `${PREFERRED_GROWER_LABEL}: ${preferredGrower}`
    : undefined;
  // A product with a quantity on the order is highlighted in its family
  // row's green (James, 2026-12-07), so an opened family shows at a glance
  // which of its products are filled in — the family's green says only that
  // one is. It reads the typed box, so it follows typing. No hover colour on
  // a highlighted row: the hover's lighter surface would wipe the green out
  // from under the pointer.
  const hasQuantity = Number(variety.pallets || 0) > 0;
  // The price sits in the middle of the row (owner's request, 2026-12-09)
  // once the row is wide enough for the name and the price to keep about
  // 190px each beside the controls, worked out from the controls' widths
  // in the name's note below: 214 → @2xl (672px), 294 with the limit and
  // 322 with "מגדל מועדף" → @3xl (768px), 402 with both → @4xl (896px).
  // There the controls are wrapped in a box as wide as the name's, so the
  // price between the two is centred in the row. Below that width the
  // wrapper is `contents`, the controls stay the row's own flex items and
  // wrap as before, and the price stays under the name.
  const priceLayout = showsGrowerButton
    ? limit === undefined
      ? PRICE_LAYOUT.at3xl
      : PRICE_LAYOUT.at4xl
    : limit === undefined
      ? PRICE_LAYOUT.at2xl
      : PRICE_LAYOUT.at3xl;
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/70 px-4 py-3 transition-colors duration-150 last:border-b-0 ${
        hasQuantity ? "bg-accent-soft" : "hover:bg-surface"
      }`}
    >
      {/* `w-full` in the narrow layout takes a whole flex
          line, so the quantity control and comment button
          drop underneath the name instead of competing with
          it for the row. Neither of those two can shrink —
          the quantity pill is a fixed `w-32` and the button
          is `shrink-0` — so in a narrow container the name
          was the only flexible thing left and absorbed the
          entire shortfall. Measured across the real 133-row
          catalogue: this column came out 34px wide at 320px
          (46 rows overflowing their own box, names breaking
          into four and five lines) and 89px at 375px.

          `@md` (a 448px list) rather than the grower row's
          `@2xl`, because this row's controls are smaller:
          128 of quantity + 62 of button + 24 of gaps = 214,
          against the pick row's 388. At 448 this name still
          gets 202px, which is what it already had on a 768px
          tablet and reads fine — so the threshold is each
          row's own arithmetic, not a shared guess.

          A row that shows its limit ("מקסימום 2.6", 72px
          wide plus an 8px gap) waits for `@lg` (a 512px
          list) instead: 294 of controls leaves this name
          186px there, where `@md` would have left it 122.

          A row with the "מגדל מועדף" button (workbook Task
          36) has one more control: about 96px — "+ הערה"'s
          62 plus the six more characters of its label, at
          the same size (worked out, not measured) — and one
          more 12px gap. That is 322 of controls, or 402
          with the limit, so such a row waits for `@xl` (a
          576px list, leaving the name 222px) or `@2xl`
          (672px, 238px); one step sooner would leave it 158
          or 142. Below that the button wraps, see its own
          note. */}
      <div
        className={
          showsGrowerButton
            ? limit === undefined
              ? "w-full min-w-0 @xl:w-auto @xl:flex-1"
              : "w-full min-w-0 @2xl:w-auto @2xl:flex-1"
            : limit === undefined
              ? "w-full min-w-0 @md:w-auto @md:flex-1"
              : "w-full min-w-0 @lg:w-auto @lg:flex-1"
        }
      >
        {/* A wrapping flex row, not an inline badge after the
            name. Inline, a narrow row broke the badge's two
            words across lines and turned the pill into a
            two-line blob; as its own flex item it stays whole
            and drops under the name instead. */}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          <span>{variety.varietyName}</span>
          {variety.outOfStock && <StatusPill tone="danger">אזל מהמלאי</StatusPill>}
        </p>
        {/* In the name's font, as is the centred price below. */}
        {variety.priceLabel && (
          <p className={`mt-0.5 text-sm font-medium ${priceLayout.underName}`}>
            {variety.priceLabel}
          </p>
        )}
        {/* Shown on read-only orders too: looking at a picture changes nothing. */}
        {variety.imageUrl && (
          <button
            type="button"
            onClick={() => onOpenPicture?.({ name: variety.varietyName, url: variety.imageUrl! })}
            className="mt-0.5 text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            לחצו כאן לתמונה עדכנית
          </button>
        )}
      </div>
      {variety.priceLabel && (
        <p className={`hidden shrink-0 text-center text-sm font-medium ${priceLayout.centred}`}>
          {variety.priceLabel}
        </p>
      )}
      {!editable && variety.comment && (
        <p className="w-full rounded-md bg-surface px-2.5 py-1.5 text-xs text-ink-muted ring-1 ring-inset ring-border">
          הערה: {variety.comment}
        </p>
      )}
      <div className={`contents ${priceLayout.controls}`}>
        {editable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // `min-h-10` lifts this one button from `sm`'s 36px
            // to 40px without touching the shared size scale.
            // Every other `sm` button in the app is an
            // occasional inline action; this one repeats once
            // per catalogue row — nine or more on screen at a
            // time on a phone — so it is the size that gets
            // mis-tapped. Width is fine at 62px: the miss that
            // matters here is vertical, between two stacked
            // rows.
            className="min-h-10"
            onClick={() => onOpenComment?.(variety.varietyId)}
          >
            {variety.comment ? "✎ הערה" : "+ הערה"}
          </Button>
        )}
        {showsGrowerButton && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // `min-h-10` for the same reason as "+ הערה": it
            // repeats down the catalogue.
            //
            // `order-last` until the row's own threshold (see
            // the name's note): it goes after the quantity, onto
            // a line of its own when there is no room for it, so
            // the quantity box stays on the line it has on a
            // stacked row without the button, instead of
            // dropping one on just these rows. From the
            // threshold on it sits beside "+ הערה".
            //
            // Not below `@xs` (a 320px list: a phone under
            // 360px) on a row that shows its limit. At about
            // that width "+ הערה" and the quantity (62 + 12 +
            // 208 = 282, plus the row's 32 of padding) stop
            // fitting on one line on every row, so the quantity
            // drops under "+ הערה" everywhere, and the button can
            // share "+ הערה"'s line instead — after the quantity
            // it would only add a fourth line.
            //
            // Tab and screen readers keep the DOM order
            // throughout: "+ הערה", this, then the quantity.
            className={`min-h-10 ${limit === undefined ? "order-last @xl:order-none" : "@xs:order-last @2xl:order-none"}`}
            // "✓" once a grower is chosen, as "✎ הערה" marks a
            // comment. The name itself is in the comment, and in
            // the button's name for screen readers and its
            // tooltip, so the button keeps one width whatever
            // the name's length.
            aria-label={preferredGrowerText}
            title={preferredGrowerText}
            onClick={() => onChooseGrower?.(variety.varietyId)}
          >
            {preferredGrower ? `✓ ${PREFERRED_GROWER_LABEL}` : `+ ${PREFERRED_GROWER_LABEL}`}
          </Button>
        )}
        {/* Quantity + pack type together, matching the reference
          design's single pill-shaped control, and — on the
          customer's own screen — the most they can have on
          the line beside it, tied to the box for screen
          readers. The box itself takes one decimal place:
          limitToOneDecimal cuts anything finer as it is
          typed or pasted. */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <input
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              {...(limit === undefined ? {} : { max: limit })}
              disabled={!editable}
              aria-label={`כמות ${variety.packType ? PACK_TYPE_LABEL[variety.packType] : "משטחים"} — ${variety.varietyName}`}
              aria-describedby={limit === undefined ? undefined : limitId}
              aria-invalid={overLimit || undefined}
              className={`${inputClassName} w-32 ps-3 pe-14 font-semibold ${
                overLimit ? "ring-danger focus:ring-danger" : ""
              }`}
              value={variety.pallets}
              onWheel={blockWheel}
              onChange={(event) =>
                onChangePallets?.(variety.varietyId, limitToOneDecimal(event.target.value))
              }
            />
            {variety.packType && (
              <span className="pointer-events-none absolute inset-y-0 end-3 my-auto flex items-center text-xs font-medium text-ink-subtle">
                {PACK_TYPE_LABEL[variety.packType]}
              </span>
            )}
          </div>
          {limit !== undefined && (
            <span
              id={limitId}
              // A fixed width, so the box sits in the same place
              // on every row whatever the number's length.
              className={`min-w-[4.5rem] shrink-0 text-xs font-medium ${overLimit ? "text-danger" : "text-ink-muted"}`}
            >
              מקסימום {limit}
            </span>
          )}
        </div>
      </div>
    </li>
  );
});
