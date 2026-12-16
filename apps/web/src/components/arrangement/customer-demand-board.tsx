import { isPalletQuantity, roundPallets } from "@ori/shared/pallets";
import { useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
import { StatusPill, type StatusTone } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { blockWheel } from "@/lib/integer-input";
import { isClearingDraft, limitToOneDecimal } from "@/lib/pallet-input";

import {
  allocationFor,
  customerMatchesSearch,
  formatPallets,
  splitCustomersByVariety,
  type CustomerDemand,
  type CustomerOrderLine,
  type LineAllocation,
  type PickSelection,
  type SelectedPickLine,
} from "./board-data";
import { SearchBox } from "./search-box";

// The reference design's left-hand area: every customer's order as its own
// card, split by dashed rules into those who ordered the selected product
// and those who did not.
//
// That split is the screen's working method. With one grower's pick line
// selected in the column opposite, the group above the first rule is the
// work in front of you — each of those customers asked for this product, and
// each gets a quantity box and a ✓ to commit pallets off that line. Below it
// is everyone else trading today: they didn't ask for it, but if the grower
// brought more than the orders cover, the + button moves one of them up and
// offers them some. Those who ordered another variety of the same family come
// first, under their own rule (client via James, 2026-12-12): someone who
// ordered one kiwi is the likeliest taker for another.
//
// Nothing about + touches the database. A customer who is promoted and then
// left alone has had nothing done to them; it is ✓ that writes, and only
// then does an order line get created — at zero pallets, because they never
// ordered it — alongside the arrangement record. That is one RPC,
// arrange_to_customer (migration 0040), not two round trips the UI would
// have to keep consistent.

export interface AllocationPatch {
  id: string;
  quantityPallets: number;
  price: number | null;
  priceType: string | null;
}

/** What the ✓ button asks the route to do. */
export interface ArrangeRequest {
  customerId: string;
  quantityPallets: number;
  existing: LineAllocation | null;
}

const ORDER_STATUS: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: "פתוחה", tone: "neutral" },
  closed: { label: "סגורה", tone: "neutral" },
};

export function CustomerDemandBoard({
  customers,
  selection,
  selected,
  promoted,
  editable,
  saving,
  filterVarietyId,
  onFilterVariety,
  onPromote,
  onEditOrders,
  onRemind,
  remindDisabled,
  remindingId,
  onArrange,
  onSave,
  onDelete,
  search,
  onSearchChange,
}: {
  customers: CustomerDemand[];
  selection: PickSelection | null;
  selected: SelectedPickLine | null;
  promoted: ReadonlySet<string>;
  editable: boolean;
  saving: boolean;
  /** The variety a click on an order line below is currently asking the
   * growers column (opposite) to narrow down to — see this prop's own
   * comment on OrderLineRow for why it's a separate idea from `selection`. */
  filterVarietyId: string | null;
  onFilterVariety: (varietyId: string) => void;
  onPromote: (customerId: string) => void;
  onEditOrders: (customerId: string) => void;
  /** Opens the reminder window for this customer's order. */
  onRemind: (customerId: string) => void;
  /** Whether this card's bell is off (past day, order already submitted, or a send under way). */
  remindDisabled: (customer: CustomerDemand) => boolean;
  /** The customer whose reminder is being sent right now, for the bell's spinner. */
  remindingId: string | null;
  onArrange: (request: ArrangeRequest) => Promise<boolean>;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: (recordId: string) => void;
  /**
   * The text in the חיפוש לקוח… box under the first dashed rule (James,
   * 2026-12-06), held by the screen: narrows the customers below that rule —
   * the family's middle group and everyone else — to those whose name
   * contains it (customerMatchesSearch). The ones above it are never hidden.
   */
  search: string;
  onSearchChange: (search: string) => void;
}) {
  const { ordering, family, other } = splitCustomersByVariety(
    customers,
    selection?.varietyId ?? null,
    promoted,
    selected?.family.familyId ?? null,
  );
  // Only the lower groups are searched: they are the long part (everyone
  // trading today), and the place a distributor goes to offer the product to
  // someone. Both of them, so a customer in the middle group is found too
  // rather than reported missing while on screen just above (James's pick,
  // 2026-12-12).
  const visibleFamily = family.filter((customer) => customerMatchesSearch(customer, search));
  const visibleOther = other.filter((customer) => customerMatchesSearch(customer, search));
  const lowerCount = family.length + other.length;
  const visibleLowerCount = visibleFamily.length + visibleOther.length;
  const searchText = search.trim();
  // The lower groups are only ever filled while a product is selected, which
  // is also the only time the box shows.
  const narrowed = lowerCount > 0 && searchText !== "";
  // Nothing below matches, but + has already moved up someone the search found
  // (James, 2026-12-06): say so, rather than "אין תוצאות", which read as if
  // that customer had gone. Someone above because they ordered the product was
  // never moved, so they don't count.
  const allFoundMovedUp =
    visibleLowerCount === 0 &&
    ordering.some(
      (customer) => promoted.has(customer.customerId) && customerMatchesSearch(customer, search),
    );

  // The rules' words. Each is one string, so a translated page gets it
  // written in whole. The bottom rule names the family — nobody under it
  // ordered anything from it — which the old "לא הזמינו את המוצר הנבחר" no
  // longer told apart from the middle group. That old text stays only for
  // a family without a name.
  const familyName = selected?.family.familyName ?? "";
  const familyRule = familyName ? `הזמינו זן אחר של ${familyName}` : "הזמינו זן אחר מאותה משפחה";
  const otherRule = familyName ? `לא הזמינו ${familyName}` : "לא הזמינו את המוצר הנבחר";
  const varietyName = selected?.line.varietyName ?? "";
  const topRule = varietyName ? `הזמינו ${varietyName}` : "הזמינו את המוצר הנבחר";

  const shared = {
    selection,
    selected,
    editable,
    saving,
    filterVarietyId,
    onFilterVariety,
    onEditOrders,
    onRemind,
    remindDisabled,
    remindingId,
    onArrange,
    onSave,
    onDelete,
    onPromote,
  };

  return (
    // Scrolls on its own beside the growers column, the same way and for the
    // same reason (see GrowerSupplyColumn): title pinned, cards scrolling
    // under it, from `lg` only.
    <section className="animate-rise-in overflow-hidden rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70 lg:flex lg:max-h-[max(22rem,calc(100dvh-11rem))] lg:flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface-muted/60 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-ink">לקוחות</h2>
        {/* Counts what is on screen, not what came back from the query — the
            two differ while nothing is selected, because customers who
            ordered nothing are held back until there is a product to offer
            them — and reads "X מתוך Y" while the search below the rule hides
            some. One string (or number) in its own element, so a translated
            page still gets each new count written in whole. */}
        <span className="text-xs text-ink-muted">
          {narrowed
            ? `${ordering.length + visibleLowerCount} מתוך ${ordering.length + lowerCount}`
            : ordering.length + lowerCount}
        </span>
      </header>

      <div className="lg:min-h-0 lg:overflow-y-auto">
        {ordering.length + lowerCount === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-ink-muted">אין ביקוש רשום עדיין.</p>
        ) : (
          <>
            {/* The top group's heading (client, 2026-12-16): only while a
                product is selected — with none, this is everyone who ordered
                anything, and there is no group to name. */}
            {selection && ordering.length > 0 && (
              <GroupHeading label={topRule} count={ordering.length} tone="top" />
            )}
            {ordering.length > 0 ? (
              // Two cards abreast from `xl` only. The reference runs two
              // columns on a wide desktop, but these cards hold a customer's
              // whole order and an editable row inside it — squeezed to half of
              // a 1024px screen they wrap into unreadable ribbons.
              <div className="grid gap-4 p-4 xl:grid-cols-2">
                {ordering.map((customer, index) => (
                  <CustomerCard
                    key={customer.customerId}
                    {...shared}
                    customer={customer}
                    index={index}
                    section="ordering"
                    promoted={promoted.has(customer.customerId)}
                  />
                ))}
              </div>
            ) : (
              selection && (
                <p className="px-5 py-8 text-center text-sm text-ink-muted">
                  אף לקוח לא הזמין את המוצר הנבחר. השתמש ב־+ כדי להציע אותו למישהו.
                </p>
              )
            )}

            {/* The lower groups: the family's middle group under its own
                heading, then everyone else under theirs. With no middle group
                the first heading is the bottom one, as before it existed. */}
            {selection && lowerCount > 0 && (
              <>
                {family.length > 0 ? (
                  <GroupHeading label={familyRule} count={visibleFamily.length} tone="family" />
                ) : (
                  <GroupHeading label={otherRule} count={visibleOther.length} tone="other" />
                )}

                {/* The name search (James, 2026-12-06): right under the first
                    rule, narrowing both groups below it (never the one above),
                    so a distributor finds the customer to offer the product to
                    without scrolling past everyone trading today. As wide as
                    the board, lined up with the cards under it (James,
                    2026-12-07). Esc and the browser's × empty it (SearchBox). */}
                <div className="px-4 pt-3">
                  <SearchBox
                    value={search}
                    onChange={onSearchChange}
                    label="חיפוש לקוח"
                    placeholder="חיפוש לקוח…"
                  />
                </div>

                {visibleLowerCount === 0 ? (
                  // One string in its own element, whichever of the two it is:
                  // it changes with every key typed, and a translated page
                  // must get it written in whole.
                  <p className="px-5 py-8 text-center text-sm text-ink-muted">
                    {allFoundMovedUp ? "כל מי שנמצא הועבר לראש הרשימה" : `אין תוצאות עבור "${searchText}"`}
                  </p>
                ) : (
                  <>
                    {visibleFamily.length > 0 && (
                      <LowerCards customers={visibleFamily} shared={shared} />
                    )}
                    {visibleOther.length > 0 && (
                      <>
                        {/* Only under a middle group: otherwise the first rule
                            above already is this one. And only over cards — a
                            search that leaves none here would have it head
                            nothing. */}
                        {family.length > 0 && (
                          <GroupHeading label={otherRule} count={visibleOther.length} tone="other" />
                        )}
                        <LowerCards customers={visibleOther} shared={shared} />
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * A group's heading on the customer list (client, 2026-12-16: "Separators
 * need to be clearer"). It replaced a thin dashed rule with small grey text:
 * a full-width band, the group's name in bold, and how many cards are in it.
 * A short coloured bar tells the three groups apart at a glance — green for
 * the customers who ordered this product, orange for those who ordered another
 * variety of it, grey for the rest.
 *
 * From `lg`, where the list scrolls inside its column, the heading stays
 * pinned to the column's top while its group scrolls under it; the next
 * group's heading then slides over it. Not below `lg`: there the page itself
 * scrolls, and the phone's sticky top bar would cover it.
 *
 * The name carries the family's or the variety's name, and real ones run to
 * 23 characters ("פלפל אדום / כתום / צהוב"), so on a phone it wraps rather
 * than being cut off. The name and the count are one string each, so a
 * translated page gets each written in whole.
 */
const HEADING_BAR = {
  top: "bg-accent",
  family: "bg-warning",
  other: "bg-border-strong",
} as const;

function GroupHeading({
  label,
  count,
  tone,
}: {
  label: string;
  count: number;
  tone: keyof typeof HEADING_BAR;
}) {
  return (
    <h3 className="z-10 flex items-center gap-2.5 border-y border-border bg-surface-muted px-5 py-2 lg:sticky lg:top-0">
      <span aria-hidden="true" className={`h-4 w-1 shrink-0 rounded-full ${HEADING_BAR[tone]}`}></span>
      <span className="min-w-0 flex-1 text-sm font-bold text-balance text-ink">{label}</span>
      <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted ring-1 ring-inset ring-border">
        {count}
      </span>
    </h3>
  );
}

/** One lower group's cards: each gets the + that moves it above the first rule. */
function LowerCards({
  customers,
  shared,
}: {
  customers: CustomerDemand[];
  shared: Omit<CardProps, "customer" | "index" | "section" | "promoted">;
}) {
  return (
    <div className="grid gap-4 p-4 xl:grid-cols-2">
      {customers.map((customer, index) => (
        <CustomerCard
          key={customer.customerId}
          {...shared}
          customer={customer}
          index={index}
          section="other"
          promoted={false}
        />
      ))}
    </div>
  );
}

interface CardProps {
  customer: CustomerDemand;
  index: number;
  section: "ordering" | "other";
  promoted: boolean;
  selection: PickSelection | null;
  selected: SelectedPickLine | null;
  editable: boolean;
  saving: boolean;
  filterVarietyId: string | null;
  onFilterVariety: (varietyId: string) => void;
  onPromote: (customerId: string) => void;
  onEditOrders: (customerId: string) => void;
  onRemind: (customerId: string) => void;
  remindDisabled: (customer: CustomerDemand) => boolean;
  remindingId: string | null;
  onArrange: (request: ArrangeRequest) => Promise<boolean>;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: (recordId: string) => void;
}

function CustomerCard({
  customer,
  index,
  section,
  promoted,
  selection,
  selected,
  editable,
  saving,
  filterVarietyId,
  onFilterVariety,
  onPromote,
  onEditOrders,
  onRemind,
  remindDisabled,
  remindingId,
  onArrange,
  onSave,
  onDelete,
}: CardProps) {
  // Which lines have their per-grower allocation list open. Local to the
  // card: expanding a line on one customer says nothing about any other.
  const [openLines, setOpenLines] = useState<Set<string>>(new Set());
  const toggleLine = (lineId: string) =>
    setOpenLines((open) => {
      const next = new Set(open);
      if (!next.delete(lineId)) next.add(lineId);
      return next;
    });

  // No chip for a sent order (James, 2026-12-16): on this board that is the
  // normal state, so "נשלחה" on almost every card said nothing. An open or
  // closed order still gets its chip — that one is worth noticing.
  const status =
    customer.status === "submitted"
      ? null
      : (ORDER_STATUS[customer.status] ?? { label: customer.status, tone: "neutral" });
  const outstanding = roundPallets(customer.ordered - customer.allocated);
  const inOrderingSection = section === "ordering";

  // A promoted customer has no order line for the selected variety yet — by
  // design, since + writes nothing — so the row they are being offered has
  // to be synthesised here rather than read off the query result.
  const syntheticLine: CustomerOrderLine | null =
    promoted &&
    selection &&
    selected &&
    !customer.lines.some((l) => l.varietyId === selection.varietyId)
      ? {
          orderLineId: `pending:${customer.customerId}:${selection.varietyId}`,
          varietyId: selection.varietyId,
          varietyName: selected.line.varietyName,
          familyId: selected.family.familyId,
          familyName: selected.family.familyName,
          ordered: 0,
          previousOrdered: null,
          allocated: 0,
          comment: null,
          allocations: [],
        }
      : null;

  const lines = syntheticLine ? [syntheticLine, ...customer.lines] : customer.lines;

  return (
    <article
      // Named, so the grid reads as a list of customers rather than as a run
      // of anonymous "article" landmarks.
      aria-label={customer.customerName}
      // `@container`: the header below stacks or stays on one line depending
      // on how wide THIS card is, which is not a function of the viewport.
      className={`animate-stagger-in flex flex-col overflow-hidden rounded-lg bg-surface shadow-card ring-1 ring-inset transition-shadow duration-200 ${
        customer.hasSelected || promoted ? "ring-accent/45" : "ring-border/70"
      }`}
      style={{ "--stagger-index": Math.min(index, 8) } as React.CSSProperties}
    >
      {/* The two status pills sit on the fraction's line rather than beside
          the name. They don't shrink, so on the name's own line they cost a
          fixed ~108px, and the name — which is `flex-1 min-w-0` — absorbed
          every shortfall: measured 86px for a name needing 195px at a 1280px
          viewport. That is not a cosmetic truncation. `xl:grid-cols-2` splits
          this board into two columns at 1280px, so cards get NARROWER as the
          window gets wider (416px at a 768px viewport, 300px at 1024, 270px
          at 1280) — and the board carries several companies sharing a first
          word, so both "אחים כבביה שיווק פירות וירקות בע\"מ" and "אחים פשה
          בע\"מ" rendered as the same cut-off string. Whose produce is being
          allocated became a guess.

          Moving them down rather than giving the name its own row is what
          keeps this cheap. The two buttons are 36px and already span both
          text lines, so a row holding only them wastes their height: a full
          stack measured 59px → 101px of header on a 166px card, +34% on a
          board whose whole value is seeing many customers at once. This costs
          ~7px and still hands the name the width it needed.

          `flex-wrap` on that line so a card narrow enough to need it adds a
          row only then, instead of squeezing the pills. */}
      <header className="flex items-center gap-2 border-b border-border bg-surface-muted/40 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink" title={customer.customerName}>
            {customer.customerName}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* Only the fraction is forced LTR — the unit stays in the page's
                RTL flow, so this reads "0/11 משטחים" right-to-left rather than
                stranding the Hebrew word on the wrong side of the numbers. */}
            <p className="text-xs text-ink-subtle">
              <span dir="ltr">
                {formatPallets(customer.allocated)} / {formatPallets(customer.ordered)}
              </span>{" "}
              משטחים
            </p>
            {/* Only shown when something is still owed. A "0 חסר" chip on every
                settled customer is noise on a grid of thirty cards; the absence
                of the chip is the "done" signal. */}
            {outstanding > 0 && (
              <StatusPill tone="warning">חסר {formatPallets(outstanding)}</StatusPill>
            )}
            {status && <StatusPill tone={status.tone}>{status.label}</StatusPill>}
          </div>
        </div>

        {/* The two buttons keep their place beside the name block, where they
            span both of its lines — that overlap is exactly what a separate
            controls row would have thrown away. */}
        <div className="flex shrink-0 items-center gap-2">

          {/* The lower section's + : offer this customer the selected product.
              Client-side only — see the note at the top of this file. */}
          {!inOrderingSection && selection && editable && (
            <button
              type="button"
              onClick={() => onPromote(customer.customerId)}
              aria-label={`הצע את המוצר הנבחר ל${customer.customerName}`}
              title="הוסף את המוצר הנבחר ללקוח זה"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent ring-1 ring-inset ring-accent/25 transition-colors duration-200 hover:bg-accent hover:text-accent-ink"
            >
              <Icon name="plusCircle" className="h-4 w-4" />
            </button>
          )}

          {/* Card-level pencil: edits the customer's ORDER, in a popup. Not to
              be confused with the pencil on a product row below, which edits
              the ARRANGEMENT for that row. Different objects, so they sit at
              different levels — this one beside the customer's name, that one
              beside the product it belongs to. */}
          <button
            type="button"
            onClick={() => onEditOrders(customer.customerId)}
            aria-label={`ערוך את הזמנת ${customer.customerName}`}
            title="ערוך הזמנת לקוח"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-subtle transition-colors duration-200 hover:bg-accent-soft hover:text-accent"
          >
            <Icon name="pencil" className="h-3.5 w-3.5" />
          </button>

          {/* Reminder bell: opens the window that asks who should get the
              nudge to submit this order. Same look as the bell on בשם לקוח.
              Off once the order is submitted (nothing left to remind), on a
              past day, or while a send is under way. Kept at h-9 w-9 like its
              neighbours so the header's buttons don't squeeze the name. */}
          <button
            type="button"
            onClick={() => onRemind(customer.customerId)}
            disabled={remindDisabled(customer)}
            aria-label={`שלח תזכורת ל${customer.customerName}`}
            title={`שלח תזכורת ל${customer.customerName}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent ring-1 ring-inset ring-accent/25 transition-colors duration-150 enabled:hover:bg-accent enabled:hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {remindingId === customer.customerId ? (
              <span
                aria-hidden
                className="animate-spin-loop h-3 w-3 rounded-full border-2 border-current border-t-transparent"
              />
            ) : (
              <Icon name="bell" className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      <ul className="flex-1">
        {lines.map((line) => (
          <OrderLineRow
            key={line.orderLineId}
            line={line}
            customerId={customer.customerId}
            customerName={customer.customerName}
            selection={selection}
            open={openLines.has(line.orderLineId)}
            onToggle={() => toggleLine(line.orderLineId)}
            editable={editable}
            saving={saving}
            filterVarietyId={filterVarietyId}
            onFilterVariety={onFilterVariety}
            onArrange={onArrange}
            onSave={onSave}
            onDelete={onDelete}
          />
        ))}
        {lines.length === 0 && (
          <li className="px-3 py-3 text-xs text-ink-muted">אין שורות בהזמנה.</li>
        )}
      </ul>
    </article>
  );
}

// The chevron on an order line that opens its per-grower allocation list
// (AllocationRow below). Hidden for now at the owner's request (2026-12-09),
// not removed: set back to true to bring the chevron and the list back.
const SHOW_ALLOCATION_LIST = false;

// Clicking an order line's name and numbers narrows the growers column to the
// growers of that product (`filterThisRow` below). Hidden for now at the
// owner's request (2026-12-09), not removed: the line is plain text, and
// setting this back to true makes it a button again.
const FILTER_GROWERS_FROM_LINE = false;

function OrderLineRow({
  line,
  customerId,
  customerName,
  selection,
  open,
  onToggle,
  editable,
  saving,
  filterVarietyId,
  onFilterVariety,
  onArrange,
  onSave,
  onDelete,
}: {
  line: CustomerOrderLine;
  customerId: string;
  customerName: string;
  selection: PickSelection | null;
  open: boolean;
  onToggle: () => void;
  editable: boolean;
  saving: boolean;
  filterVarietyId: string | null;
  onFilterVariety: (varietyId: string) => void;
  onArrange: (request: ArrangeRequest) => Promise<boolean>;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: (recordId: string) => void;
}) {
  const isSelected = selection?.varietyId === line.varietyId;
  const isFiltering = filterVarietyId === line.varietyId;
  const covered = line.allocated >= line.ordered && line.ordered > 0;
  const expandable = SHOW_ALLOCATION_LIST && line.allocations.length > 0;

  // The line's whole story: what we're giving them (allocated) and what
  // they're asking for (ordered), always adjacent — arranged first, current
  // order second, no arrow between the two. The arrow is reserved for order
  // HISTORY: it only appears, with a third number, when the customer's
  // current figure differs from their previous submission. Deliberately left
  // in the page's RTL flow rather than forced dir="ltr" — DOM order is
  // [before?, arrow?, ordered, allocated], which an RTL parent renders
  // right-to-left as "before → current → allocated" and, read as pixels
  // left-to-right, comes out "allocated current ← before" (arranged, current
  // order, then what it changed from).
  const stats = (
    <span
      className="shrink-0 text-xs tabular-nums"
      title={
        line.previousOrdered !== null
          ? `הוזמן ${formatPallets(line.ordered)} (היה ${formatPallets(line.previousOrdered)}), חולק ${formatPallets(line.allocated)}`
          : `הוזמן ${formatPallets(line.ordered)}, חולק ${formatPallets(line.allocated)}`
      }
    >
      {line.previousOrdered !== null && (
        <>
          <span className="text-ink-subtle">{formatPallets(line.previousOrdered)}</span>
          <span aria-hidden className="mx-1 text-ink-subtle">
            &#8592;
          </span>
        </>
      )}
      <span className="font-semibold text-ink">{formatPallets(line.ordered)}</span>
      <span aria-hidden className="whitespace-pre">   </span>
      {/* Always orange, fully arranged or not (James, 2026-12-16): the
          number is what was arranged, set apart from the order beside it —
          the green it used to turn on a covered line read as a status. */}
      <span className="font-semibold text-warning">
        {formatPallets(line.allocated)}
      </span>
    </span>
  );
  const name = (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-xs text-ink">
        {line.familyName && <span className="text-ink-muted">{line.familyName} · </span>}
        <span className="font-medium">{line.varietyName}</span>
      </span>
      {line.comment && (
        <span className="mt-0.5 block truncate text-xs italic text-ink-subtle">
          {line.comment}
        </span>
      )}
    </span>
  );

  // Clicking the row is how a distributor asks "who has this?" without
  // already knowing which grower to look under — it sets the variety the
  // growers column (opposite) narrows its list down to. Kept independent of
  // `onToggle`/`isSelected`: this is a read-only lookup, not a step toward
  // writing an allocation, so it must never disturb an arrangement already
  // in progress on another row.
  const filterThisRow = () => onFilterVariety(line.varietyId);

  return (
    <li
      className={`border-b border-border/60 last:border-b-0 ${
        isSelected
          ? "bg-accent-soft/45 shadow-[inset_3px_0_0_var(--color-accent)]"
          : isFiltering
            ? "bg-accent-soft/20 shadow-[inset_3px_0_0_var(--color-accent)]"
            : // Fully covered lines get their own background, not just the
              // green arranged figure — a row a distributor doesn't need to
              // act on should be findable at a glance, not just on close
              // reading. Loses to selection above: mid-arrangement is a more
              // urgent state than already-done.
              covered
              ? "bg-warning-soft"
              : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        {/* Two separate hit targets now, not one: the chevron only ever opens
            the allocation history below, and the name/stats button only ever
            sets the growers filter opposite. They used to be one button that
            did both, which meant there was no way to check "who has this?"
            without also popping open the history list underneath it. */}
        {expandable ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`הצג שיוכים עבור ${line.varietyName}`}
            className="group shrink-0"
          >
            <Icon
              name="chevronDown"
              className={`h-3.5 w-3.5 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
                open ? "rotate-180 text-accent" : "text-ink-subtle group-hover:text-accent"
              }`}
            />
          </button>
        ) : (
          <span aria-hidden className="w-3.5 shrink-0" />
        )}
        {FILTER_GROWERS_FROM_LINE ? (
          <button
            type="button"
            onClick={filterThisRow}
            aria-label={`סנן מגדלים לפי ${line.varietyName}`}
            className="group flex min-w-0 flex-1 items-center gap-2 text-start"
          >
            {name}
            {stats}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {name}
            {stats}
          </div>
        )}

        {/* The arrangement editor, and ONLY on the row whose product is the
            one selected in the growers column. Every other row on the card
            stays a plain read-out — the reference's own rule, and the reason
            the screen never leaves any doubt about which pick line a ✓ is
            going to draw from. */}
        {isSelected && selection && editable && (
          <ArrangementCell
            // Keyed by pick line, so switching to another grower's lot
            // rebuilds the control from that lot's own allocation instead of
            // carrying the previous one's draft across.
            key={selection.pickLineId}
            customerId={customerId}
            customerName={customerName}
            existing={allocationFor(line, selection.pickLineId)}
            saving={saving}
            onArrange={onArrange}
            onDelete={onDelete}
          />
        )}
      </div>

      {SHOW_ALLOCATION_LIST && (
        <div className="accordion-panel" data-open={open}>
          <div>
            <div className="border-t border-border/60 bg-surface-muted/40 px-3 py-2" inert={!open}>
              <ul className="flex flex-col gap-1.5">
                {line.allocations.map((allocation) => (
                  <AllocationRow
                    key={allocation.recordId}
                    allocation={allocation}
                    editable={editable}
                    saving={saving}
                    onSave={onSave}
                    onDelete={onDelete}
                  />
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

// The ✓ / ✎ control from the reference: a quantity box and one button that
// commits it.
//
// The button is a two-state toggle rather than an always-live save. With a
// record already written the row is idle and shows a pencil; pressing it
// opens the box and the pencil becomes a ✓; pressing ✓ writes and it goes
// back to a pencil. A row with nothing arranged yet starts open, because
// there is nothing to protect and the distributor's next act is obviously to
// type a number.
function ArrangementCell({
  customerId,
  customerName,
  existing,
  saving,
  onArrange,
  onDelete,
}: {
  customerId: string;
  customerName: string;
  existing: LineAllocation | null;
  saving: boolean;
  onArrange: (request: ArrangeRequest) => Promise<boolean>;
  onDelete: (recordId: string) => void;
}) {
  const [editing, setEditing] = useState(existing === null);
  const [draft, setDraft] = useState(existing ? String(existing.quantity) : "");

  // Re-seed when the server's copy of this allocation changes under us,
  // tracking the last-seen value rather than syncing in an effect — an
  // effect would paint the stale number first and correct it a frame later.
  const serverQuantity = existing?.quantity ?? null;
  const [lastSeen, setLastSeen] = useState(serverQuantity);
  if (lastSeen !== serverQuantity) {
    setLastSeen(serverQuantity);
    setDraft(serverQuantity === null ? "" : String(serverQuantity));
    setEditing(serverQuantity === null);
  }

  const parsed = Number(draft);
  // 0 or an empty box removes the arrangement (owner's request, 2026-12-09);
  // with nothing arranged yet there is nothing to remove, so it is no change.
  const clearing = isClearingDraft(draft);
  // Otherwise above zero, at most one decimal place (workbook Task 35).
  const valid = clearing || (isPalletQuantity(parsed) && parsed > 0);
  const invalidDraft = editing && !valid;
  // Compared as the number that would be SENT, not as typed, so re-entering
  // the same figure ("5" over a stored 5, or "05") is correctly nothing to
  // save. AllocationRow just below has always worked this way — it hides its
  // ✓ until the quantity differs — and this control now agrees with it.
  const dirty = clearing ? serverQuantity !== null : parsed !== serverQuantity;

  const commit = async () => {
    if (!valid || !dirty) return;
    if (clearing) {
      // Deleting brings the server quantity back to none, and the re-seed
      // above then empties the box and leaves it open for a new number.
      if (existing) onDelete(existing.recordId);
      return;
    }
    const saved = await onArrange({ customerId, quantityPallets: parsed, existing });
    // A refused write has to put the number back itself: a rejection leaves
    // the stored quantity exactly as it was, so the re-seed above sees no
    // change and would otherwise leave the box showing a figure the database
    // turned down, beside a "חולק" total that disagrees with it.
    if (saved) setEditing(false);
    else setDraft(serverQuantity === null ? "" : String(serverQuantity));
  };

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <input
        type="number"
        step="0.1"
        min={0}
        inputMode="decimal"
        disabled={!editing || saving}
        aria-label={`כמות לסידור עבור ${customerName}`}
        aria-invalid={invalidDraft}
        className={`${inputClassName} h-9 w-20 px-2 text-xs ${
          invalidDraft ? "ring-danger focus:ring-danger" : ""
        }`}
        value={draft}
        onChange={(event) => setDraft(limitToOneDecimal(event.target.value))}
        onWheel={blockWheel}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(serverQuantity === null ? "" : String(serverQuantity));
            if (serverQuantity !== null) setEditing(false);
          }
        }}
      />

      {editing ? (
        <button
          type="button"
          disabled={saving || !valid || !dirty}
          onClick={() => void commit()}
          aria-label={`שמור סידור עבור ${customerName}`}
          // Reopening a written row and pressing ✓ without touching the
          // number used to re-run arrange_to_customer for the value already
          // stored. Greyed out instead — but that leaves the box open with no
          // button to close it, so the tooltip names the key that does. Esc
          // was already the way out (see onKeyDown); it just never said so
          // while ✓ was always available.
          title={
            valid && !dirty
              ? "אין שינוי לשמירה — Esc לסגירה"
              : clearing
                ? "הסר סידור (Enter)"
                : "שמור סידור (Enter)"
          }
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink shadow-card transition-colors duration-200 hover:bg-accent-hover disabled:bg-surface-muted disabled:text-ink-subtle disabled:shadow-none"
        >
          <Icon name="checkCircle" className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`ערוך סידור עבור ${customerName}`}
          title="ערוך סידור"
          className="animate-pop-in flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-accent ring-1 ring-inset ring-accent/35 transition-colors duration-200 hover:bg-accent-soft"
        >
          <Icon name="pencil" className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

// One existing arrangement record, inside a line's expanded list. This is
// where allocations from OTHER growers are read and removed — the ✓ control
// above only ever touches the selected pick line.
function AllocationRow({
  allocation,
  editable,
  saving,
  onSave,
  onDelete,
}: {
  allocation: LineAllocation;
  editable: boolean;
  saving: boolean;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: (recordId: string) => void;
}) {
  const [draft, setDraft] = useState(String(allocation.quantity));

  const [lastServerQuantity, setLastServerQuantity] = useState(allocation.quantity);
  if (lastServerQuantity !== allocation.quantity) {
    setLastServerQuantity(allocation.quantity);
    setDraft(String(allocation.quantity));
  }

  const parsed = Number(draft);
  // 0 or an empty box removes this allocation, the same as its ✕ button
  // (owner's request, 2026-12-09).
  const clearing = isClearingDraft(draft);
  const dirty = clearing || parsed !== allocation.quantity;
  // Otherwise above zero, at most one decimal place (workbook Task 35).
  const valid = clearing || (isPalletQuantity(parsed) && parsed > 0);

  const revert = () => setDraft(String(allocation.quantity));

  const commit = async () => {
    // `saving` too, as the ✓ is disabled by: Enter must not start a second
    // write while another is in flight.
    if (!dirty || !valid || saving) return;
    if (clearing) {
      onDelete(allocation.recordId);
      return;
    }
    const saved = await onSave({
      id: allocation.recordId,
      quantityPallets: parsed,
      // Sent back unchanged on purpose: update_arrangement_record assigns
      // price and price_type unconditionally, so passing null here would
      // silently wipe the price off an already-priced record.
      price: allocation.price,
      priceType: allocation.priceType,
    });
    if (!saved) revert();
  };

  return (
    <li className="flex items-center gap-2 rounded-md bg-surface px-2 py-1.5 ring-1 ring-inset ring-border/70">
      {/* Wraps to two lines rather than truncating. This name is the row's
          whole subject — the row says "this grower supplies N pallets of it"
          — and beside a quantity box and two buttons that don't shrink it was
          getting 82px of the 123px it needed even at a 1280px viewport, so
          "א.ש. שמאי סחר ושיווק בע\"מ" rendered as "א.ש. שמאי סחר…". The
          `title` stays as a hover fallback, but hover is not available on a
          touch screen and should not be the only way to read a name. */}
      <span
        className="line-clamp-2 min-w-0 flex-1 break-words text-xs text-ink-muted"
        title={allocation.growerName}
      >
        {allocation.growerName}
      </span>

      {editable ? (
        <>
          <input
            type="number"
            step="0.1"
            min={0}
            inputMode="decimal"
            aria-label={`כמות משטחים מ${allocation.growerName}`}
            aria-invalid={!valid}
            className={`${inputClassName} h-9 w-24 px-2 text-xs ${
              !valid ? "ring-danger focus:ring-danger" : ""
            }`}
            value={draft}
            onChange={(event) => setDraft(limitToOneDecimal(event.target.value))}
            onWheel={blockWheel}
            onKeyDown={(event) => {
              // Enter commits, Escape abandons. Never saved on blur: tabbing
              // between allocations while rebalancing them would fire a write
              // per stop, and each of those can be rejected for
              // over-allocation mid-way through a change that would have been
              // valid once finished.
              if (event.key === "Enter") {
                event.preventDefault();
                void commit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                revert();
              }
            }}
          />

          {dirty && (
            <button
              type="button"
              disabled={saving || !valid}
              onClick={() => void commit()}
              aria-label={clearing ? "הסר שיוך" : "שמור כמות"}
              title={clearing ? "הסר שיוך (Enter)" : "שמור (Enter)"}
              className="animate-pop-in flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink shadow-card transition-colors duration-200 hover:bg-accent-hover disabled:bg-surface-muted disabled:text-ink-subtle disabled:shadow-none"
            >
              <Icon name="checkCircle" className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => onDelete(allocation.recordId)}
            aria-label={`מחק שיוך מ${allocation.growerName}`}
            title="מחק שיוך"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-subtle transition-colors duration-200 hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed disabled:text-border-strong"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </>
      ) : (
        <span className="text-xs font-semibold tabular-nums text-ink" dir="ltr">
          {formatPallets(allocation.quantity)}
        </span>
      )}
    </li>
  );
}
