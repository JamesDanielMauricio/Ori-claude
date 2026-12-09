import { memo, useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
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
  const noteText = variety.comment ? "עריכת הערה" : "הוספת הערה";
  const growerText = preferredGrowerText ?? `בחירת ${PREFERRED_GROWER_LABEL}`;
  return (
    <li
      className={`flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-border/70 px-4 py-3 transition-colors duration-150 last:border-b-0 @2xl:gap-x-3 ${
        hasQuantity ? "bg-accent-soft" : "hover:bg-surface"
      }`}
    >
      {/* One line from a 320px list, i.e. any phone from 360px
          (owner's request, 2026-12-09): the name, the הערה and
          מגדל מועדף buttons as icons (40px each), and the
          quantity box, 96px wide below `@2xl` with the limit
          under it rather than beside it. That is 144px of
          controls and 8px gaps, 192 with the grower button, so
          on a 375px phone (a 335px list) the name keeps 151px,
          or 103 with the grower button; a longer name wraps
          onto a second line of its own column. Below 320 the
          name takes the whole line (`w-full`) and the controls
          wrap under it, as every row did before.

          From `@2xl` (a 672px list: desktop, and the בשם לקוח
          popup) the controls are wrapped in a box as wide as
          the name's, so the price between the two sits in the
          middle of the row (owner's request, 2026-12-09); the
          box is 128px with the limit beside it there, so the
          controls are at most 312px and the name and the box
          get about 278px each. Below `@2xl` the wrapper is
          `contents`, the controls are the row's own flex
          items, and the price stays under the name. */}
      <div className="w-full min-w-0 @xs:w-auto @xs:flex-1">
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
          <p className="mt-0.5 text-sm font-medium @2xl:hidden">{variety.priceLabel}</p>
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
        <p className="hidden shrink-0 text-center text-sm font-medium @2xl:block">
          {variety.priceLabel}
        </p>
      )}
      {!editable && variety.comment && (
        <p className="w-full rounded-md bg-surface px-2.5 py-1.5 text-xs text-ink-muted ring-1 ring-inset ring-border">
          הערה: {variety.comment}
        </p>
      )}
      <div className="contents @2xl:flex @2xl:flex-1 @2xl:items-center @2xl:justify-end @2xl:gap-3">
        {/* Icons alone, to fit the row on a phone: their names
            are on the buttons for screen readers and as tooltips.
            40×40, not the 36px of `sm`, because they repeat once
            per catalogue row, so they are what gets mis-tapped.
            A dot marks a written comment, as "✎" did; the star
            fills once a grower is chosen, as "✓" did. */}
        {editable && (
          <button
            type="button"
            aria-label={noteText}
            title={noteText}
            onClick={() => onOpenComment?.(variety.varietyId)}
            className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors duration-200 hover:bg-accent-soft hover:text-accent ${
              variety.comment ? "text-accent" : "text-ink-subtle"
            }`}
          >
            <Icon name="note" className="h-5 w-5" />
            {variety.comment && (
              <span className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface" />
            )}
          </button>
        )}
        {showsGrowerButton && (
          <button
            type="button"
            aria-label={growerText}
            title={growerText}
            onClick={() => onChooseGrower?.(variety.varietyId)}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors duration-200 hover:bg-accent-soft hover:text-accent ${
              preferredGrower ? "text-accent" : "text-ink-subtle"
            }`}
          >
            <Icon name="star" className={`h-5 w-5 ${preferredGrower ? "fill-current" : ""}`} />
          </button>
        )}
        {/* Quantity + pack type together, matching the reference
          design's single pill-shaped control, and — on the
          customer's own screen — the most they can have on
          the line, tied to the box for screen readers: under
          the box below `@2xl`, beside it from there. The box
          itself takes one decimal place: limitToOneDecimal cuts
          anything finer as it is typed or pasted. */}
        <div className="flex shrink-0 flex-col items-stretch gap-1 @2xl:flex-row @2xl:items-center @2xl:gap-2">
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
              className={`${inputClassName} w-24 ps-3 font-semibold @2xl:w-32 ${
                variety.packType ? "pe-12 @2xl:pe-14" : "pe-3"
              } ${overLimit ? "ring-danger focus:ring-danger" : ""}`}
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
              // Beside the box, a fixed width, so the box sits in
              // the same place on every row whatever the number's
              // length; under it, centred on it.
              className={`shrink-0 text-center text-xs font-medium @2xl:min-w-[4.5rem] @2xl:text-start ${overLimit ? "text-danger" : "text-ink-muted"}`}
            >
              מקסימום {limit}
            </span>
          )}
        </div>
      </div>
    </li>
  );
});
