import { formatPriceByType } from "@ori/shared/price-type";
import { useQuery } from "@tanstack/react-query";

import { StatusPill } from "@/components/ui/card";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";
import { arrangementQueries } from "@/lib/queries/arrangement";

import { formatPallets, type BoardProduct, type SelectedPickLine } from "./board-data";

// The reference design's top band: the product currently being worked on,
// and the four numbers that decide what to do about it.
//
// Those four are the whole point of the screen — picked, ordered, allocated,
// still free — and in the old layout none of them existed. Supply and demand
// were two separate lists you had to read against each other, and "how much
// of this have I already committed" was only recoverable by scrolling to the
// records table and adding rows up by eye.
//
// This is a readout, not a picker. Selection happens by clicking a variety
// inside a grower's card in the column below, because an allocation is
// always *from a particular grower's pick line* — a product on its own is
// not enough to write one. An earlier revision had a chip rail here that
// selected a bare variety; on the seeded catalogue that was 607 chips, and
// it could not answer "from whom" anyway.

const STATS: Array<{
  key: "picked" | "leftover" | "ordered" | "allocated" | "remaining" | "overbookingAllowed";
  label: string;
  hint: string;
}> = [
  { key: "picked", label: "נקטף", hint: "סך המשטחים שהמגדלים קטפו היום" },
  { key: "leftover", label: "עודף", hint: "סך המשטחים שנותרו מימים קודמים ולא סודרו" },
  { key: "ordered", label: "הוזמן", hint: "סך המשטחים שהלקוחות הזמינו" },
  { key: "allocated", label: "חולק", hint: "משטחים שכבר שויכו ברשומות סידור" },
  {
    key: "remaining",
    label: "נותר",
    hint: "נקטף ועודף פחות חולק — מה שעוד פנוי לסידור",
  },
  // Bubble's arrangement header shows it too, in orange: the variety's own
  // setting, not a figure for the day.
  {
    key: "overbookingAllowed",
    label: "הזמנת יתר מותרת",
    hint: "כמה משטחים מותר ללקוחות להזמין מהמוצר הזה מעבר למלאי",
  },
];

export function ProductStrip({
  product,
  selected,
  onEditPrice,
}: {
  product: BoardProduct | null;
  selected: SelectedPickLine | null;
  onEditPrice: (varietyId: string) => void;
}) {
  // The variety's current price, shown beside "ערוך מחיר" (owner's request,
  // 2026-12-09). The board's day data carries record prices only, never the
  // variety's, so it is read the way PriceEditDialog reads it: the same
  // query, which that dialog updates on save, so the figure here follows.
  const priceQuery = useQuery(arrangementQueries.priceVariety(product?.varietyId ?? null));
  const priceLabel = priceQuery.data
    ? (formatPriceByType({
        priceType: priceQuery.data.price_type,
        price: priceQuery.data.price,
        priceRangeFrom: priceQuery.data.price_range_from,
        priceRangeTo: priceQuery.data.price_range_to,
      }) ?? "—")
    : "…";

  return (
    <section className="animate-rise-in overflow-hidden rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70">
      {/* One compact row (client, 2026-12-16: "very little room for client
          cards"): the product, then each figure as "label number" on one
          line, rather than a label over a large numeral — about half the
          height, so the customer list below gets the difference. */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2">
        {product ? (
          <div className="group flex min-w-0 items-center gap-2.5">
            <ProductThumbnail imageUrl={product.imageUrl} size="sm" />
            <div className="min-w-0">
              {/* Family above, variety below. The reference sets the family
                  as the headline and the variety as a smaller line under it,
                  which is the right way round: "רימון" is what the
                  distributor is thinking about, "4 וונדרפול" is which one. */}
              <p className="truncate text-sm font-semibold leading-tight text-ink">
                {product.familyName || product.varietyName}
              </p>
              <p className="mt-0.5 truncate text-xs font-semibold text-ink-muted">
                {product.varietyName}
              </p>
            </div>
            {product.outOfStock && <StatusPill tone="danger">חוסר במלאי</StatusPill>}
          </div>
        ) : (
          <p className="text-sm text-ink-muted">בחר מוצר מכרטיס של מגדל כדי לסדר אותו ללקוחות.</p>
        )}

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {STATS.map((stat) => {
            const value = product ? product[stat.key] : null;
            // Only "נותר" carries a colour, and only when it has gone
            // negative — which means more has been arranged off this variety
            // than was ever picked. Tinting all four would make the row a
            // decoration; tinting the one that can be wrong makes it an
            // alarm.
            const negative = value !== null && stat.key === "remaining" && value < 0;
            return (
              // Grouped and named, so the label and the numeral are announced
              // as one thing. As two bare paragraphs a screen reader read
              // "נקטף" and "80" as unrelated text, which is exactly as useful
              // as reading a table with its headers stripped off.
              <div
                key={stat.key}
                role="group"
                aria-label={stat.label}
                className="flex items-baseline gap-1.5"
                title={stat.hint}
              >
                <p aria-hidden className="text-xs font-semibold text-ink-subtle">
                  {stat.label}
                </p>
                {/* The numeral reads left to right (a minus sign stays in
                    front) inside a <bdi>, not with dir="ltr" on the <p>: a
                    left-to-right paragraph also aligns to the LEFT, which
                    once put each figure at the far edge from its label. */}
                <p
                  className={`font-display text-lg leading-none ${
                    negative
                      ? "text-danger"
                      : stat.key === "overbookingAllowed"
                        ? "text-warning"
                        : "text-ink"
                  }`}
                >
                  <bdi dir="ltr">{value === null ? "—" : formatPallets(value)}</bdi>
                </p>
              </div>
            );
          })}

          {product && (
            <div
              role="group"
              aria-label="מחיר"
              className="flex items-baseline gap-1.5"
              title="המחיר הנוכחי של המוצר"
            >
              <p aria-hidden className="text-xs font-semibold text-ink-subtle">
                מחיר
              </p>
              <p className="font-display text-lg leading-none text-ink">{priceLabel}</p>
            </div>
          )}

          {product && (
            <button
              type="button"
              onClick={() => onEditPrice(product.varietyId)}
              className="flex h-8 shrink-0 items-center rounded-md px-3 text-xs font-semibold text-ink-muted ring-1 ring-inset ring-border-strong transition-colors duration-200 hover:bg-accent-soft/70 hover:text-accent"
            >
              ערוך מחיר
            </button>
          )}
        </div>
      </div>

      {/* Which grower's pallets are being handed out, and how many of them
          are left. Every ✓ on the customer list below writes against this one
          pick line, so naming it here is not context — it is the subject of
          every action on the screen, and leaving it implicit is how produce
          ends up allocated off the wrong grower. */}
      {selected && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-border bg-accent-soft/40 px-4 py-1.5">
          <p className="text-xs text-ink-muted">
            מסדר מ־<span className="font-semibold text-accent">{selected.grower.growerName}</span>
          </p>
          {/* Every piece of text in this line is a tag of its own, for
              Chrome's "Translate this page": the "· עודף" piece comes and
              goes as the selection moves, and React can only add or remove
              it safely between tags the translator leaves in place. See the
              grower card's count line (grower-supply-column.tsx) for why a
              bare piece of text crashes the screen. */}
          <p className="text-xs text-ink-muted">
            <span>{"נקטף "}</span>
            <span className="font-semibold text-ink">{formatPallets(selected.line.picked)}</span>
            {selected.line.leftover > 0 && (
              <span>
                <span>{" · עודף "}</span>
                <span className="font-semibold text-ink">
                  {formatPallets(selected.line.leftover)}
                </span>
              </span>
            )}
            <span>{" · חולק "}</span>
            <span className="font-semibold text-ink">{formatPallets(selected.line.allocated)}</span>
            <span>{" · פנוי "}</span>
            <span
              className={`font-semibold ${selected.line.remaining > 0 ? "text-accent" : "text-danger"}`}
            >
              {formatPallets(selected.line.remaining)}
            </span>
          </p>
          {selected.line.comment && (
            <p className="truncate text-xs italic text-ink-muted">{selected.line.comment}</p>
          )}
        </div>
      )}
    </section>
  );
}
