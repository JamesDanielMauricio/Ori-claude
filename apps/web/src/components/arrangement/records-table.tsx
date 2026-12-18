import { parsePriceType, type PriceType } from "@ori/shared/price-type";
import { useMemo, useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import {
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { hasChanges } from "@/lib/has-changes";
import { blockWheel } from "@/lib/integer-input";
import { limitToOneDecimal } from "@/lib/pallet-input";
import { PRICE_TYPE_OPTIONS } from "@/lib/price-types";

import { type FlatRecord } from "./board-data";
import { type AllocationPatch } from "./customer-demand-board";
import { sortRecords, type RecordsViewMode } from "./records-sort";

// One row's three inputs as update_arrangement_record would receive them.
// Called twice per row — once on what is typed, once on what the row would
// hold freshly seeded from the server — so "is there anything to save?" is
// decided by the values that would actually be written rather than by the
// text in the boxes. Retyping "12" over a stored 12, or "3.50" over a stored
// 3.5, is then correctly not a change.
//
// A record's price is a number only for מספר, or with no type of its own
// (migration 0100): טווח and the תקליט types show no number of the record's,
// so none is written for them.
function toPatch(
  recordId: string,
  quantity: string,
  price: string,
  priceType: PriceType | "",
): AllocationPatch {
  return {
    id: recordId,
    quantityPallets: Number(quantity),
    price: price === "" || !takesPrice(priceType) ? null : Number(price),
    priceType: priceType || null,
  };
}

function takesPrice(priceType: PriceType | ""): boolean {
  return priceType === "" || priceType === "fixed";
}

// The flat records table, kept from the previous version of this screen and
// moved below the board as a collapsed disclosure.
//
// The board above is now the working surface: quantities are edited on the
// order line they belong to, which is where the distributor is looking. But
// the board is organised per customer, and two things this table does are not
// reachable that way — reading every record on the day in one sorted list
// (the PRD's own "arrangement records" view, and what gets checked before
// Close Arrangement), and editing a record's price/price type directly.
// Collapsed by default so it costs nothing when it isn't wanted.
//
// Hidden for now (2026-12-18): the screen leaves it out while
// SHOW_RECORDS_TABLE in routes/backoffice/arrangement.tsx is false.
export function ArrangementRecordsSection({
  records,
  editable,
  saving,
  onSave,
  onDelete,
}: {
  records: FlatRecord[];
  editable: boolean;
  saving: boolean;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: (recordId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<RecordsViewMode>("by-product");

  // Same records, same fields, one different primary sort key — R6's "one
  // function, several groupings", not separate data models (records-sort.ts).
  const sorted = useMemo(() => sortRecords(records, viewMode), [records, viewMode]);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          // `min-h-10` plus a negative inline-start margin to offset the
          // padding: the button's content is a 16px chevron and a 14px
          // heading, so its box measured 133×20 — under WCAG 2.2's 24px
          // minimum target size, and the only control that opens this
          // section. The padding grows the hit area without moving the
          // heading, which still has to line up with the content below it.
          className="group -ms-2 flex min-h-10 items-center gap-2.5 rounded-md px-2 text-start"
        >
          <Icon
            name="chevronDown"
            className={`h-4 w-4 shrink-0 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
              open ? "rotate-180 text-accent" : "text-ink-muted group-hover:text-accent"
            }`}
          />
          <h2 className="text-sm font-semibold text-ink">רשומות סידור</h2>
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-ink-muted ring-1 ring-inset ring-border">
            {records.length}
          </span>
        </button>

        {open && (
          // A real segmented control: one track, one moving selection.
          <div
            role="group"
            aria-label="תצוגת רשומות"
            className="animate-pop-in inline-flex gap-1 rounded-lg bg-surface-muted p-1 ring-1 ring-inset ring-border"
          >
            {(
              [
                ["by-product", "לפי מוצר"],
                ["by-grower", "לפי מגדל"],
                // Bubble's by-customer list: the same rows, by customer.
                ["by-customer", "לפי לקוח"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors duration-200 ${
                  viewMode === mode
                    ? "bg-surface text-ink shadow-card"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Genuinely unmounted when closed, unlike the accordions on the board.
          This table can run to hundreds of rows, each with three controlled
          inputs; keeping it mounted to animate a collapse would cost more
          than the animation is worth on the one section nobody has open by
          default. */}
      {open && (
        <TableContainer>
          <TableHeader>
            <TableRow>
              <TableHead>זן</TableHead>
              <TableHead>מגדל</TableHead>
              <TableHead>לקוח</TableHead>
              <TableHead>כמות</TableHead>
              <TableHead>מחיר</TableHead>
              <TableHead>סוג תמחור</TableHead>
              <TableHead>פעולות</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((row) => (
              <ArrangementRecordRow
                key={row.recordId}
                row={row}
                editable={editable}
                saving={saving}
                onSave={onSave}
                onDelete={() => onDelete(row.recordId)}
              />
            ))}
            {sorted.length === 0 && (
              <TableRow>
                <TableCell className="text-ink-muted" colSpan={7}>
                  אין רשומות סידור עדיין.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </TableContainer>
      )}
    </section>
  );
}

function ArrangementRecordRow({
  row,
  editable,
  saving,
  onSave,
  onDelete,
}: {
  row: FlatRecord;
  editable: boolean;
  saving: boolean;
  onSave: (patch: AllocationPatch) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [quantity, setQuantity] = useState(String(row.quantity));
  const [price, setPrice] = useState(row.price === null ? "" : String(row.price));
  const [priceType, setPriceType] = useState<PriceType | "">(parsePriceType(row.priceType) ?? "");

  // Re-seed the inputs when the server's copy of this record changes under us.
  //
  // A `useState` initializer only runs on the first mount, and these rows are
  // keyed by record id, so a row that stays on screen kept rendering whatever
  // it was seeded with no matter what the board refetched. That is not
  // theoretical: close_arrangement FILLS IN price/price_type on every
  // un-priced record (apply_arrangement_pricing, migration 0022 — the
  // variety's fixed price, else its range midpoint). Closing the arrangement
  // therefore wrote real prices to the database while this table went on
  // showing the empty boxes from before the close, now disabled, with no way
  // to see the finalized figures short of a full page reload.
  //
  // Editing a quantity on the board above lands here the same way, which is
  // the second reason this stayed: the two views of a record must not drift.
  //
  // Tracking the last-seen server values rather than syncing in an effect
  // keeps this a single render: an effect would paint the stale values first
  // and correct them on the next frame.
  const [lastServer, setLastServer] = useState(row);
  if (
    lastServer.quantity !== row.quantity ||
    lastServer.price !== row.price ||
    lastServer.priceType !== row.priceType
  ) {
    setLastServer(row);
    setQuantity(String(row.quantity));
    setPrice(row.price === null ? "" : String(row.price));
    setPriceType(parsePriceType(row.priceType) ?? "");
  }

  // What "שמור" would write, and what the row already holds. Built from the
  // same expressions that seed the three inputs above, so the two sides can
  // only differ where the user actually changed something.
  const patch = toPatch(row.recordId, quantity, price, priceType);
  const dirty = hasChanges(
    patch,
    toPatch(
      row.recordId,
      String(row.quantity),
      row.price === null ? "" : String(row.price),
      parsePriceType(row.priceType) ?? "",
    ),
  );

  return (
    <TableRow>
      <TableCell>{row.varietyLabel}</TableCell>
      <TableCell>{row.growerName}</TableCell>
      <TableCell>{row.customerName}</TableCell>
      <TableCell>
        <input
          type="number"
          step="0.1"
          min={0}
          inputMode="decimal"
          disabled={!editable}
          aria-label="כמות משטחים"
          className={`${inputClassName} w-24`}
          value={quantity}
          onWheel={blockWheel}
          onChange={(event) => setQuantity(limitToOneDecimal(event.target.value))}
        />
      </TableCell>
      <TableCell>
        <input
          type="number"
          step="0.01"
          min={0}
          // Only מספר, or no type, has a number of its own (toPatch above).
          disabled={!editable || !takesPrice(priceType)}
          aria-label="מחיר"
          className={`${inputClassName} w-24`}
          value={takesPrice(priceType) ? price : ""}
          onWheel={blockWheel}
          onChange={(event) => setPrice(event.target.value)}
        />
      </TableCell>
      <TableCell>
        <Select
          disabled={!editable}
          aria-label="סוג תמחור"
          className="w-32"
          value={priceType}
          onChange={setPriceType}
          options={PRICE_TYPE_OPTIONS}
        />
      </TableCell>
      <TableCell>
        {editable && (
          <div className="flex gap-1">
            <Button
              type="button"
              variant="secondary"
              // Greyed out until one of the three fields actually differs
              // from the stored record: with nothing changed this would spend
              // a write, a board refetch and a re-render to store the values
              // already there.
              disabled={saving || !dirty}
              // This row keeps whatever was typed on a rejection — unlike the
              // board's inline editor, it has an explicit save button and the
              // three fields beside it, so the value being corrected is
              // plainly a draft. `onSave` resolves rather than rejects, so
              // there is nothing here to leave unhandled.
              onClick={() => void onSave(patch)}
            >
              שמור
            </Button>
            <Button type="button" variant="danger" disabled={saving} onClick={onDelete}>
              מחק
            </Button>
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}
