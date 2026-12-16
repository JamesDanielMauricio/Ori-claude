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
  // orderLimit), shown under the product's name and price as "אפשר להזמין
  // עד N". Given only on
  // the customer's own order screen: staff ordering on a customer's behalf
  // may deliberately go past it (submit_order never holds them to it), and
  // the read-only historical view builds its rows from already-submitted
  // lines, which carry no live stock figure.
  limit?: number;
  // Two or more growers have this variety in stock today, so the order can
  // name the one it would prefer (workbook Task 36, migration 0095) — in the
  // line's popup, beside its comment (LineNoteDialog). Only while the row is
  // editable; the choice itself lives in `comment` (preferred-grower.ts).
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
// `onChangePallets`/`onOpenComment` are omitted in the read-only case.
//
// The quantity is one typed number box everywhere, in steps of 0.1 (workbook
// Task 35: a fraction of a pallet can be ordered). It replaced a dropdown on
// the customer's own screen, which would have needed ten options per pallet.
// What the dropdown did there — keep a customer from asking for more than
// they may have — is now the row's `limit`: written under the product's
// name, the row turned red with a warning in words when it is passed, and
// the send stopped until it is lowered (OrderLinesEditor). A row without a
// `limit` has no ceiling to show.
export function OrderProductList({
  families,
  editable,
  onChangePallets,
  onOpenComment,
  openAll = false,
}: {
  families: OrderFamilyRow[];
  editable: boolean;
  onChangePallets?: (varietyId: string, value: string) => void;
  // Opens the line's popup: its comment, and its "מגדל מועדף" when the row
  // has `choosesGrower`.
  onOpenComment?: (varietyId: string) => void;
  // Every family shown open, whatever was clicked: set by the office's order
  // popup while its product search holds text (James, 2026-12-15), so the
  // products a search finds are on screen without opening each family.
  openAll?: boolean;
}) {
  // One family open at a time, and none to begin with (owner's request,
  // 2026-12-09): opening a family closes the one that was open, so a long
  // catalogue never fills up with open families to scroll past.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // The picture a "לחצו כאן לתמונה עדכנית" link opened (migration 0094). The
  // state setter is passed to the memoized rows as is, so it never changes.
  const [pictureFor, setPictureFor] = useState<{ name: string; url: string } | null>(null);

  function toggle(familyId: string) {
    setExpandedId((current) => (current === familyId ? null : familyId));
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
          const isOpen = openAll || expandedId === family.familyId;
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
  onOpenPicture,
  ...variety
}: OrderVarietyRow & {
  editable: boolean;
  onChangePallets?: ((varietyId: string, value: string) => void) | undefined;
  onOpenComment?: ((varietyId: string) => void) | undefined;
  onOpenPicture?: ((picture: { name: string; url: string }) => void) | undefined;
}) {
  const limit = variety.limit;
  // More than this customer may have on the line now: the row
  // turns red, the limit line under the name becomes a warning,
  // and the send stops until it is lowered (OrderLinesEditor).
  const overLimit = limit !== undefined && Number(variety.pallets || 0) > limit;
  const limitId = `order-limit-${variety.varietyId}`;
  const choosesGrower = editable && variety.choosesGrower === true;
  const preferredGrower = choosesGrower ? (variety.preferredGrower ?? null) : null;
  // A product with a quantity on the order is highlighted in its family
  // row's green (James, 2026-12-07), so an opened family shows at a glance
  // which of its products are filled in — the family's green says only that
  // one is. It reads the typed box, so it follows typing. No hover colour on
  // a highlighted row: the hover's lighter surface would wipe the green out
  // from under the pointer. A line over its limit is red instead of green:
  // a tint across the whole row, as the warning under the name is, so the
  // problem is found by scrolling, not only by reading each box.
  const hasQuantity = Number(variety.pallets || 0) > 0;
  const rowTone = overLimit
    ? "bg-danger-soft"
    : hasQuantity
      ? "bg-accent-soft"
      : "hover:bg-surface";
  // One button for the comment and the grower (client's request,
  // 2026-12-16), named for both when the product has growers to choose from.
  // Its name says which grower is chosen, as the star button's did.
  const noteText = `${variety.comment ? "עריכת הערה" : "הוספת הערה"}${
    choosesGrower ? ` ו${PREFERRED_GROWER_LABEL}` : ""
  }${preferredGrower ? ` (${PREFERRED_GROWER_LABEL}: ${preferredGrower})` : ""}`;
  return (
    <li
      className={`flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-border/70 px-4 py-3 transition-colors duration-150 last:border-b-0 @2xl:gap-x-3 ${rowTone}`}
    >
      {/* Always one line, at every width (owner's request,
          2026-12-09): the name's column, then the הערה button as
          an icon (40px; it opens the מגדל מועדף choice too), then
          the quantity box. The name's column is `flex-1 min-w-0` — a zero
          basis that may shrink to nothing — so it gives way and
          wraps its own words, and never pushes the controls onto
          a second line. (Below a 320px list the name used to take
          the whole line and the controls wrapped under it, so on
          a phone under 360px every row broke in two and grew from
          84px to 134px.) `flex-wrap` stays for the read-only
          order's comment, which takes a line of its own.

          The box is 96px, or 72px below `@2xs` (a 288px list: a
          320px phone) so the name keeps room there even beside
          the grower button: on a 320px phone that leaves the name
          120px, or 72 with the grower button. A box with a pack
          type stays 96px: its "משטחים" / "ארגזים" label needs the
          room. The limit is written under the name and price, not
          under or beside the box, so the controls are one row of
          44px-high targets and the row is no taller than its text.

          From `@2xl` (a 672px list: desktop, and the בשם לקוח
          popup) the controls are wrapped in a box as wide as
          the name's, so the price between the two sits in the
          middle of the row (owner's request, 2026-12-09); the
          quantity box is 128px there, so the controls are at
          most 232px. Below `@2xl` the wrapper is `contents`, the
          controls are the row's own flex items, and the price
          stays under the name. */}
      <div className="min-w-0 flex-1">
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
        {/* The most this customer can have on the line, as a
            sentence under the price (it used to be "מקסימום N"
            under the box), tied to the box for screen readers by
            its id. Passed, it becomes a warning in words with an
            icon, not only a colour change. Each state is a whole
            element of its own, swapped as one, and its number is
            the only child of its own span: Chrome's page
            translation replaces text nodes, and React removing a
            loose text node it no longer owns takes the screen
            down (see the error boundaries). */}
        {limit !== undefined &&
          (overLimit ? (
            <p
              key="over"
              id={limitId}
              className="mt-0.5 flex items-start gap-1 text-xs font-semibold text-danger"
            >
              <Icon name="alertCircle" className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>{`אפשר להזמין רק עד ${limit}`}</span>
            </p>
          ) : (
            <p key="within" id={limitId} className="mt-0.5 text-xs font-medium text-ink-muted">
              <span>אפשר להזמין עד </span>
              <span className="font-bold text-ink">{limit}</span>
            </p>
          ))}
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
        {/* An icon alone, to fit the row on a phone: its name is
            on the button for screen readers and as a tooltip.
            40×40, not the 36px of `sm`, because it repeats once
            per catalogue row, so it is what gets mis-tapped. A
            dot marks a written comment, as "✎" did; a small filled
            star in its place marks a chosen grower, as the star
            button that this one replaced did. */}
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
            {preferredGrower ? (
              <Icon
                name="star"
                className="absolute end-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-surface fill-current p-px"
              />
            ) : (
              variety.comment && (
                <span className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-accent ring-2 ring-surface" />
              )
            )}
          </button>
        )}
        {/* Quantity + pack type together, matching the reference
          design's single pill-shaped control. 44px high (`h-11`,
          as the arrangement grid's phone boxes): it repeats once
          per row, so it is what gets tapped. The box takes one
          decimal place: limitToOneDecimal cuts anything finer as
          it is typed or pasted. */}
        <div className="relative shrink-0">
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
            // Room for the pack type kept on the LEFT, named by side and not
            // as `pe-`: a number box reads left to right (globals.css), so
            // its inline end is the right — the room went there, the label
            // sat on the left, and the typed number landed on top of it
            // ("מ2שטחים", seen 2026-12-16).
            className={`${inputClassName} h-11 font-semibold @2xl:w-32 ${
              variety.packType ? "w-24 pl-12 pr-3 @2xl:pl-14" : "w-18 px-3 @2xs:w-24"
            } ${overLimit ? "ring-danger focus:ring-danger" : ""}`}
            value={variety.pallets}
            onWheel={blockWheel}
            onChange={(event) =>
              onChangePallets?.(variety.varietyId, limitToOneDecimal(event.target.value))
            }
          />
          {variety.packType && (
            // On the left, the side the box keeps room on (see above).
            <span className="pointer-events-none absolute inset-y-0 left-3 my-auto flex items-center text-xs font-medium text-ink-subtle">
              {PACK_TYPE_LABEL[variety.packType]}
            </span>
          )}
        </div>
      </div>
    </li>
  );
});
