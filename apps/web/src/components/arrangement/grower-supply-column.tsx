import { roundPallets } from "@ori/shared/pallets";
import { useMemo, useRef } from "react";

import { Icon } from "@/components/ui/icon";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";

import {
  formatPallets,
  formatPickupTime,
  growerCarries,
  growerHasStock,
  type GrowerFamilyGroup,
  type GrowerSupply,
  listedFamilies,
  type PickSelection,
} from "./board-data";
import { GrowerFinder } from "./grower-finder";

// The reference design's right-hand column: the day's growers as a list of
// collection slots, each expanding to show what that grower actually picked.
//
// This column is also the screen's selector. Clicking one of a grower's
// variety rows is what sets "the product being arranged", and it has to be
// this list rather than a product picker of its own, because an arrangement
// record points at a specific `daily_pick_products` row — a variety alone
// doesn't identify one, and the same variety from two growers is two
// different lots with two different remaining balances.
//
// Collapsed by default, because the column's first job is the roll-call —
// who is coming, when, and is anything of theirs still unallocated. Every
// grower on the day is in it: those with stock first (the ones who sent their
// pick, then the rest), then those with none, in white, each part by name (see
// buildBoard), so a grower is quick to find, and the חיפוש מגדל… dropdown at
// the top jumps straight to one.

export function GrowerSupplyColumn({
  growers,
  selection,
  expandedId,
  onToggle,
  onSelect,
  onEditPick,
  onToggleTruck,
  toggleTruckDisabled = false,
  showTruck = true,
  filterVariety,
  onClearFilter,
}: {
  growers: GrowerSupply[];
  selection: PickSelection | null;
  expandedId: string | null;
  onToggle: (growerId: string) => void;
  onSelect: (selection: PickSelection) => void;
  onEditPick: (grower: GrowerSupply) => void;
  // The truck icon: closes the grower's pick, and pressing it again puts the
  // pick back the way it was (Submitted if the grower had sent it, Draft if
  // not). It is lit while the pick is 'closed' and nothing else — a save moves
  // a pick to 'submitted', which is not closed, so a save never lights it
  // (migration 0062). While closed, a pick can't be edited: the pencil's
  // popup and the grower's own screen both go read-only until it is reopened.
  onToggleTruck: (grower: GrowerSupply) => void;
  // True once the trading day itself is no longer open for changes (the
  // sidebar's date picker has pinned a past day) — the whole column is then a
  // read-only history view, so the truck icon is disabled the same way the
  // pencil's edits are gated elsewhere on this screen.
  toggleTruckDisabled?: boolean;
  // False once the trading day has ended: close_arrangement then closes every
  // pick for good, so a lit truck would mean nothing and pressing it could do
  // nothing. The icon is left off the row entirely rather than sitting lit on
  // every grower.
  showTruck?: boolean;
  /**
   * Set by clicking a product on a customer's order card (opposite column):
   * narrows this list to growers who actually carry that variety, so a
   * distributor doesn't have to open every grower's card in turn to find who
   * has it. Named (not just an id) because the empty state below needs the
   * variety's own label to explain itself.
   */
  filterVariety?: { varietyId: string; varietyName: string } | null;
  onClearFilter?: () => void;
}) {
  // "Carry" means have supply of it (growerCarries) — a grower whose only line
  // for the variety is a blank 0 / 0 one did not bring it, and its card would
  // have nothing to show for it when opened.
  const withProduct = filterVariety
    ? growers.filter((grower) => growerCarries(grower, filterVariety.varietyId))
    : growers;
  const listRef = useRef<HTMLDivElement>(null);

  // A grower chosen in the חיפוש מגדל… dropdown (James, 2026-12-06): open his
  // row, bring it to the top of the column, and put the focus on it, ready
  // for a product to be picked. Opening and scrolling only: nothing selected
  // and nothing on the customers board changes.
  function openAndReveal(growerId: string) {
    // onToggle would shut a row that is already open.
    if (expandedId !== growerId) onToggle(growerId);
    const list = listRef.current;
    if (!list) return;
    const reveal = () => {
      const row = list.querySelector<HTMLElement>(`[data-grower-id="${CSS.escape(growerId)}"]`);
      if (!row) return;
      if (getComputedStyle(list).overflowY === "auto") {
        // Side by side (`lg`), the list scrolls on its own: only it moves,
        // never the page.
        list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      } else {
        // Stacked, the page scrolls; the row's scroll-mt keeps it clear of a
        // phone's sticky top bar.
        row.scrollIntoView({ block: "start" });
      }
      return row;
    };
    // Once the row has opened on screen...
    requestAnimationFrame(() => {
      reveal()?.querySelector<HTMLElement>("button[aria-expanded]")?.focus({ preventScroll: true });
    });
    // ...and again whenever a row in the list finishes opening or closing
    // (the 0.28s accordion, globals.css). A row closing above this one moves
    // it up as it animates in a browser that doesn't hold a scrolled-to row in
    // place by itself (scroll anchoring, missing from older Safari), and this
    // row opening near the end of the list makes room to scroll it further.
    // On the animation's own end rather than after a fixed time: on a busy
    // device it can start late. Listened for a second, so a row opened later
    // by hand never pulls the list back here.
    const settle = (event: TransitionEvent) => {
      if (event.propertyName === "grid-template-rows") reveal();
    };
    list.addEventListener("transitionend", settle);
    window.setTimeout(() => list.removeEventListener("transitionend", settle), 1000);
  }

  return (
    // Side by side (from `lg`, arrangement.tsx's grid), this column scrolls on
    // its own: capped at the room left under the screen's title and product
    // strip (about 11rem; client, 2026-12-16 — it was 70% of the screen,
    // which left a band unused under both columns), never below 22rem on a
    // short window, with the title and filter pinned and only the list below them
    // scrolling, so the wheel moves the column under the mouse rather than
    // the whole page. Stacked on smaller screens, the page scrolls as before.
    // `min-h-0` is what lets the list shrink to fit under the cap (a flex
    // item will not go below its content's height without it).
    <section className="animate-rise-in overflow-hidden rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70 lg:flex lg:max-h-[max(22rem,calc(100dvh-11rem))] lg:flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface-muted/60 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-ink">מגדלים</h2>
        {/* "X מתוך Y" while the product filter narrows the list. One string
            (or number) in its own element, so a translated page still gets
            each new count written in whole (see GrowerRow). */}
        <span className="text-xs text-ink-muted">
          {filterVariety ? `${withProduct.length} מתוך ${growers.length}` : growers.length}
        </span>
      </header>

      {/* The חיפוש מגדל… dropdown: suggests the growers the column shows (with
          a product clicked, only those who brought it) and jumps to the one
          chosen. Pinned with the title, outside the scrolling list, so it
          never scrolls away. Not shown on a day with no growers — there is no
          one to look for. */}
      {growers.length > 0 && (
        <div className="border-b border-border px-3 py-2">
          <GrowerFinder growers={withProduct} onChoose={openAndReveal} />
        </div>
      )}

      {/* The active filter, named and clearable — a silently shortened list
          would read as "today has fewer growers than it does." */}
      {filterVariety && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-accent-soft/40 px-5 py-2">
          <p className="truncate text-xs text-ink-muted">
            מציג מגדלים עם <span className="font-semibold text-accent">{filterVariety.varietyName}</span>
          </p>
          <button
            type="button"
            onClick={onClearFilter}
            className="shrink-0 text-xs font-semibold text-ink-muted underline decoration-dotted underline-offset-2 hover:text-accent"
          >
            נקה סינון
          </button>
        </div>
      )}

      <div ref={listRef} className="lg:min-h-0 lg:overflow-y-auto">
        {growers.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-ink-muted">אין היצע רשום עדיין.</p>
        ) : withProduct.length === 0 ? (
          // ONE string, on purpose. React reuses this <p> when another
          // product nobody brought is clicked, and on a page Chrome has
          // translated, a message split into pieces crashes the screen when
          // it changes (see GrowerRow).
          <p className="px-5 py-8 text-center text-sm text-ink-muted">{`אף מגדל לא הביא את ${filterVariety?.varietyName}.`}</p>
        ) : (
          <ul>
            {withProduct.map((grower, index) => (
              <GrowerRow
                key={grower.growerId}
                grower={grower}
                index={index}
                selection={selection}
                expanded={expandedId === grower.growerId}
                onToggle={() => onToggle(grower.growerId)}
                onSelect={onSelect}
                onEditPick={onEditPick}
                onToggleTruck={onToggleTruck}
                toggleTruckDisabled={toggleTruckDisabled}
                showTruck={showTruck}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

type RowTone = "sent" | "stock" | "none";

// Where a grower stands today, for their row colour. With stock (picked or
// carried in): green once they sent their pick, orange until then (client,
// 2026-12-16). With no stock: white, whether they sent their pick or not
// (user, 2026-12-18). Those rows are listed last (see buildBoard).
function rowTone(grower: GrowerSupply): RowTone {
  if (!growerHasStock(grower)) return "none";
  return grower.submitted ? "sent" : "stock";
}

// The tinted rows go a shade lighter under the pointer; a white row greys.
// The two colours are tokens of their own (globals.css), strong enough to
// tell apart at a glance in both themes.
const ROW_TONE: Record<RowTone, string> = {
  sent: "bg-grower-sent hover:bg-grower-sent/80",
  stock: "bg-grower-stock hover:bg-grower-stock/80",
  none: "hover:bg-surface-muted",
};

function GrowerRow({
  grower,
  index,
  selection,
  expanded,
  onToggle,
  onSelect,
  onEditPick,
  onToggleTruck,
  toggleTruckDisabled,
  showTruck,
}: {
  grower: GrowerSupply;
  index: number;
  selection: PickSelection | null;
  expanded: boolean;
  onToggle: () => void;
  onSelect: (selection: PickSelection) => void;
  onEditPick: (grower: GrowerSupply) => void;
  onToggleTruck: (grower: GrowerSupply) => void;
  toggleTruckDisabled: boolean;
  showTruck: boolean;
}) {
  const time = formatPickupTime(grower.pickupTime);
  // Free stock is picked + leftover minus allocated — carried-forward
  // leftover counts as real supply the same as a fresh pick (see board-data.ts).
  const free = roundPallets(grower.picked + grower.leftover - grower.allocated);
  const holdsSelection = selection?.growerId === grower.growerId;
  const tone = rowTone(grower);
  // Only the lines with supply are listed (see hasSupply): every in-season
  // product has a blank line from the moment the day starts, and a card of
  // 0 / 0 rows hides the one or two the distributor came for. Keyed on
  // `families` rather than `grower` because selecting a product re-creates
  // every grower object (markSelected) but leaves this array alone.
  const listed = useMemo(() => listedFamilies(grower.families), [grower.families]);

  return (
    <li
      // `data-grower-id` is how the חיפוש מגדל… dropdown finds the row to
      // jump to; `scroll-mt-20` stops that jump, on a stacked screen, under a
      // phone's sticky top bar (about 60px, backoffice-nav.tsx).
      data-grower-id={grower.growerId}
      className="animate-stagger-in scroll-mt-20 border-b border-border last:border-b-0"
      // Capped at 8 rows' worth of delay — see globals.css.
      style={{ "--stagger-index": Math.min(index, 8) } as React.CSSProperties}
    >
      {/* Coloured by where the grower stands today (client, 2026-12-16):
          green once they sent their pick, orange while they have stock but
          haven't sent it, white with no stock, sent or not (user,
          2026-12-18). The colour stays put while the
          card is open — an open card used to turn its row green, which would
          now read as "sent"; the turned, green chevron shows it is open. */}
      <div
        data-tone={tone}
        className={`flex items-center gap-1 transition-colors duration-200 ${ROW_TONE[tone]}`}
      >
        {/* Its focus ring is drawn inside it (`-outline-offset-2`): the
            חיפוש מגדל… dropdown puts the focus here with the row at the very
            top of the scrolling list, where the app's usual ring, 2px outside,
            is cut off and shows as a stray L. `pe-2` keeps what sits at the
            far end (the pickup time, or נבחר) clear of that inside ring. */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="group flex min-w-0 flex-1 items-center gap-2.5 py-3 ps-4 pe-2 text-start focus-visible:-outline-offset-2"
        >
          <Icon
            name="chevronDown"
            className={`h-4 w-4 shrink-0 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
              expanded ? "rotate-180 text-accent" : "text-ink-muted group-hover:text-accent"
            }`}
          />
          <span className="min-w-0 flex-1">
            <span
              className={`block truncate text-sm font-semibold ${
                // Tinted when this grower has supply of the selected variety,
                // and marked below when it is *this* grower's line that is
                // actually selected.
                grower.hasSelected ? "text-accent" : "text-ink"
              }`}
            >
              {grower.growerName}
            </span>
            {/* Left in RTL flow: "51 נקטף" is a Hebrew phrase, and forcing
                it LTR put the numeral on the far side of the word it
                counts.

                Each piece is a <span> of its own holding one string, for
                Chrome's "Translate this page". The translator swaps every
                bit of text on the page for its own <font> tags, while React
                still points at the text it wrote. Removing a bare piece of
                text then fails and crashes the screen — "· N פנוי" going
                away as an over-stock arrangement is tried was one staff hit.
                A whole <span> is something the translator leaves in place,
                so React can always add or remove it, and a <span> holding a
                single string gets its new text written in whole, so a
                translated page still shows the new numbers. */}
            {/* ink-muted, not ink-subtle: the lighter grey fell just under
                4.5:1 on the row colours. */}
            <span className="mt-0.5 block text-xs text-ink-muted">
              <span>{`${formatPallets(grower.picked)} נקטף`}</span>
              {grower.leftover > 0 && <span>{` + ${formatPallets(grower.leftover)} עודף`}</span>}
              {free > 0 && <span>{` · ${formatPallets(free)} פנוי`}</span>}
            </span>
          </span>
          {holdsSelection && (
            <span className="animate-pop-in shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-ink">
              נבחר
            </span>
          )}
          {time && (
            <span className="shrink-0 text-xs font-semibold tabular-nums text-ink-muted" dir="ltr">
              {time}
            </span>
          )}
        </button>

        <div className="me-3 flex shrink-0 items-center gap-1.5">
          {/* The truck toggle: closes the pick, or puts it back the way it was.
              Coloured like the "נבחר" pill while the pick is closed, so a
              glance down the column shows which growers' picks are closed.

              It lights on `closed` and on nothing else — NOT on `submitted`.
              Submitted is what a save produces ("נשלח", the green name on
              "בשם מגדל"), and a save must never light this. Left off the row
              once the trading day has ended (`showTruck`): every pick is then
              closed for good, so there is nothing to toggle. */}
          {showTruck && (
            <button
              type="button"
              onClick={() => onToggleTruck(grower)}
              disabled={toggleTruckDisabled}
              aria-label={
                grower.status === "closed"
                  ? `החזר את הליקוט של ${grower.growerName} למצב הקודם`
                  : `סגור את הליקוט של ${grower.growerName}`
              }
              title={grower.status === "closed" ? "החזר למצב הקודם" : "סגור ליקוט"}
              className={`flex h-10 w-10 items-center justify-center rounded-md ring-1 ring-inset transition-colors duration-200 disabled:pointer-events-none disabled:opacity-40 ${
                grower.status === "closed"
                  ? "bg-accent-soft/60 text-accent ring-accent/40 hover:bg-accent-soft hover:ring-accent/60"
                  : "text-ink-subtle ring-border hover:bg-surface hover:text-accent hover:ring-accent/40"
              }`}
            >
              <Icon name="truck" className="h-4 w-4" />
            </button>
          )}

          {/* Opens the grower's pick in a popup, the same way the pencil on
              a customer card opens their order. Not a link to the "בשם
              מגדל" screen: the distributor is working one pick line down a
              list of customers, and navigating away to correct a pallet
              count would throw away the selection and everything built on
              top of it. */}
          <button
            type="button"
            onClick={() => onEditPick(grower)}
            aria-label={`ערוך את מלאי ${grower.growerName}`}
            title="ערוך מלאי מגדל"
            className="flex h-10 w-10 items-center justify-center rounded-md text-ink-subtle ring-1 ring-inset ring-border transition-colors duration-200 hover:bg-surface hover:text-accent hover:ring-accent/40"
          >
            <Icon name="pencil" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Height-animated rather than mounted/unmounted (globals.css
          `.accordion-panel`), and `inert` while closed so a collapsed
          grower's buttons stay out of the tab order. */}
      <div className="accordion-panel" data-open={expanded}>
        <div>
          <div className="border-t border-border bg-surface-muted/50 px-4 py-3" inert={!expanded}>
            {listed.length === 0 ? (
              <p className="text-xs text-ink-muted">אין מוצרים שנקטפו או עודפים.</p>
            ) : (
              listed.map((family) => (
                <GrowerFamilyBlock
                  key={family.familyId}
                  family={family}
                  growerId={grower.growerId}
                  selection={selection}
                  onSelect={onSelect}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function GrowerFamilyBlock({
  family,
  growerId,
  selection,
  onSelect,
}: {
  family: GrowerFamilyGroup;
  growerId: string;
  selection: PickSelection | null;
  onSelect: (selection: PickSelection) => void;
}) {
  return (
    <div className="mb-3 overflow-hidden rounded-lg bg-surface shadow-card ring-1 ring-inset ring-border/70 last:mb-0">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <ProductThumbnail imageUrl={family.imageUrl} size="sm" />
        <p className="truncate text-sm font-semibold text-ink">{family.familyName}</p>
      </div>

      <ul className="border-t border-border/70">
        {family.lines.map((line) => {
          const isSelected = selection?.pickLineId === line.pickLineId;
          // Every pallet this line has is spoken for, so the distributor can
          // skip it (client feedback, 10 December 2026). The epsilon absorbs
          // float sums of one-decimal quantities.
          const supply = line.picked + line.leftover;
          const isDone = supply > 0 && line.allocated >= supply - 1e-9;
          return (
            <li key={line.pickLineId} className="border-b border-border/60 last:border-b-0">
              <button
                type="button"
                aria-pressed={isSelected}
                title={isDone ? "הושלם — כל המשטחים סודרו" : undefined}
                onClick={() =>
                  onSelect({
                    pickLineId: line.pickLineId,
                    varietyId: line.varietyId,
                    growerId,
                  })
                }
                className={`w-full px-3 py-2.5 text-start transition-colors duration-150 ${
                  // The selected row is banded and gets an edge bar rather
                  // than only a colour: the customer list opposite is read
                  // with this one in peripheral vision, so the match needs a
                  // shape.
                  // A done line gets a light green tint a step under the
                  // selected one, so the selected line stays the strongest
                  // mark on the column; the check by its numbers says "done"
                  // without relying on the colour.
                  isSelected
                    ? "bg-accent-soft/60 shadow-[inset_3px_0_0_var(--color-accent)]"
                    : isDone
                      ? "bg-accent-soft/45 hover:bg-accent-soft/70"
                      : "hover:bg-surface-muted/70"
                }`}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span
                    className={`min-w-0 flex-1 truncate text-xs ${
                      isSelected ? "font-semibold text-accent" : "font-medium text-ink"
                    }`}
                  >
                    {line.varietyName}
                  </span>
                  {/* Allocated over picked+leftover, the way the reference
                      pairs its two boxes — "how much of what he has is spoken
                      for" is one fact, not two. Committed-first so it reads
                      as the familiar "4 of 10", matching the identical
                      fraction in the customer card headers; a numeric
                      fraction with no Hebrew in it, so it stays LTR. The
                      denominator is picked+leftover, not picked alone —
                      leftover counts as real supply and is the true ceiling
                      this line can be arranged against (see
                      check_arrangement_allocation). The per-field breakdown
                      lives in the pick editor behind the pencil above. */}
                  <span className="flex shrink-0 items-baseline gap-1" dir="ltr">
                    {isDone && (
                      <>
                        <Icon name="check" className="h-3.5 w-3.5 self-center text-accent" />
                        <span className="sr-only">הושלם</span>
                      </>
                    )}
                    <span className="text-xs tabular-nums">
                      <span className={line.allocated > 0 ? "text-accent" : "text-ink-subtle"}>
                        {formatPallets(line.allocated)}
                      </span>
                      <span className="text-ink-subtle"> / </span>
                      <span className="font-semibold text-ink">
                        {formatPallets(line.picked + line.leftover)}
                      </span>
                    </span>
                  </span>
                </span>
                {line.comment && (
                  <span
                    className="mt-1 block truncate text-xs italic text-ink-muted"
                    title={line.comment}
                  >
                    {line.comment}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
