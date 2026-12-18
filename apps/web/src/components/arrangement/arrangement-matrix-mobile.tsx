import { useState } from "react";

import { StatusPill } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import { limitToOneDecimal } from "@/lib/pallet-input";

import { formatPallets } from "./board-data";
import {
  CELL_TONE,
  CLOSED_CHIP,
  CLOSED_LABEL,
  closedPickTitle,
  DONE_FILL,
  DONE_INK,
  DONE_TITLE,
  NO_ROWS_LABEL,
  UNSAVED_BOX,
  UNSAVED_TITLE,
  type MatrixWrite,
} from "./arrangement-matrix";
import {
  cellTone,
  cellTarget,
  editableStockLine,
  isFullyArranged,
  isPickClosed,
  parseMatrixQuantity,
  soleGrowerName,
  type CellTarget,
  type Matrix,
  type MatrixColumn,
  type MatrixGrowerRow,
  type MatrixProductRow,
  type MatrixRow,
} from "./matrix-data";

// The matrix's mobile presentation — a drill-down card list rather than the
// frozen-pane spreadsheet in arrangement-matrix.tsx. That grid is built for
// keyboard-driven desktop entry (fixed column widths, per-cell `position:
// sticky`, virtualisation); none of that translates to a touch screen, so
// this is a second, independent renderer over the SAME `Matrix` data rather
// than a responsive variant of the same markup. Mounted instead of the
// desktop grid below `lg` — see routes/backoffice/new-arrangement.tsx.
//
// The desktop grid's two axes (every product × every customer, always all
// visible at once) become one list you drill into: products down the page,
// collapsed by default, each opening to show that product's customers. A
// customer filter at the top narrows every opened card down to one customer
// instead of building a second, fully-transposed view to keep in sync with
// this one — a distributor working through one customer's whole order picks
// them here once, then opens each product that customer wants.
//
// No arrow-key cell-to-cell navigation, unlike the desktop grid: not
// meaningful for an on-screen keyboard. Enter/blur-to-commit is the one
// interaction carried over.
export function ArrangementMatrixMobile({
  matrix,
  expanded,
  onToggle,
  editable,
  onCommit,
  onEditStock,
  emptyLabel = NO_ROWS_LABEL,
  markClosed = false,
}: {
  matrix: Matrix;
  // Shared with the desktop grid's own expand/collapse set (both keyed by
  // `varietyId`, only one of the two grids ever mounted at a time), even
  // though the meaning shifts slightly here: on desktop it reveals a
  // multi-grower row's per-grower breakdown; here it opens the whole card,
  // including single-grower products that the desktop grid never needs a
  // disclosure for at all.
  expanded: ReadonlySet<string>;
  onToggle: (varietyId: string) => void;
  editable: boolean;
  onCommit: (write: MatrixWrite) => Promise<boolean>;
  /**
   * Opens the quick stock edit for a pick line. When given, "במלאי" on a
   * single-grower line whose pick is not closed becomes a button.
   */
  onEditStock?: (pickLineId: string) => void;
  /** What to say when there are no rows — the caller knows why there are none. */
  emptyLabel?: string;
  /** Mark the closed picks — see ArrangementMatrix's prop of the same name. */
  markClosed?: boolean;
}) {
  const { columns, rows } = matrix;
  const [customerId, setCustomerId] = useState("");

  // Indexed, not just filtered: `cellTarget` and `row.cells` both address a
  // customer by its position in the FULL `columns` array, so narrowing to one
  // customer must keep that original index rather than the filtered list's
  // own position — otherwise a filtered-down card would read (and write!)
  // the wrong customer's cell entirely.
  const entries = columns
    .map((column, index) => ({ column, index }))
    .filter((entry) => !customerId || entry.column.customerId === customerId);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2.5 rounded-xl bg-surface px-3.5 py-2.5 shadow-card ring-1 ring-inset ring-border-strong">
        <span className="shrink-0 text-xs font-semibold text-ink-muted">לקוח</span>
        <Select
          aria-label="סנן לפי לקוח"
          value={customerId}
          onChange={setCustomerId}
          className="min-w-0 flex-1"
          options={[
            { value: "", label: "כל הלקוחות" },
            ...columns.map((column) => ({ value: column.customerId, label: column.customerName })),
          ]}
        />
      </label>

      {rows.length === 0 ? (
        <p className="rounded-xl bg-surface px-6 py-10 text-center text-sm text-ink-muted shadow-card ring-1 ring-inset ring-border/70">
          {emptyLabel}
        </p>
      ) : (
        // Bounded and internally scrolling, the same fix applied to the
        // reference-data screens' RecordList (list-detail-layout.tsx): a full
        // catalog is a few hundred products, and letting the page itself grow
        // to hold every collapsed card would scroll the customer filter above
        // out of reach on exactly the search a distributor needs to keep
        // using. A plain block list, NOT `flex flex-col` — a flex column
        // with 600+ auto-basis children inside a height-capped, overflow-auto
        // container collapses every child to 0 height (default flex-shrink
        // has nowhere else to give), the same trap RecordList's own `<ul>`
        // avoids by staying a plain list. `space-y-2.5` gets the same gap
        // via margins instead. `p-0.5` keeps a card's own ring from being
        // clipped at the scroll box's edge.
        <ul className="max-h-[65dvh] space-y-2.5 overflow-y-auto p-0.5">
          {rows.map((row) => (
            <ProductCard
              key={row.key}
              row={row}
              entries={entries}
              fullColumns={columns}
              open={expanded.has(row.varietyId)}
              onToggle={() => onToggle(row.varietyId)}
              editable={editable}
              onCommit={onCommit}
              onEditStock={onEditStock}
              markClosed={markClosed}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

type ColumnEntry = { column: MatrixColumn; index: number };

function ProductCard({
  row,
  entries,
  fullColumns,
  open,
  onToggle,
  editable,
  onCommit,
  onEditStock,
  markClosed,
}: {
  row: MatrixProductRow;
  entries: ColumnEntry[];
  fullColumns: MatrixColumn[];
  open: boolean;
  onToggle: () => void;
  editable: boolean;
  onCommit: (write: MatrixWrite) => Promise<boolean>;
  onEditStock: ((pickLineId: string) => void) | undefined;
  markClosed: boolean;
}) {
  // Same signal as the desktop grid's marked cells, one level up: this
  // product has demand somewhere, so it's worth opening even before you know
  // from which customer.
  const hasDemand = row.ordered > 0;
  // A single-grower product's "במלאי" is that one line's stock, so it can open
  // the stock popup. The toggle below is a sibling stretched over the row, not
  // a wrapper — a button inside a button is invalid, and a tap on the stock
  // button must not also toggle the card.
  const stockLine = editableStockLine(row, editable && onEditStock !== undefined);
  const closedTitle =
    markClosed && isPickClosed(row) ? closedPickTitle(soleGrowerName(row)) : undefined;

  return (
    <li
      className={`overflow-hidden rounded-xl bg-surface shadow-card ring-1 ring-inset transition-shadow duration-200 ${
        hasDemand ? "ring-marked-edge/60" : "ring-border/70"
      }`}
    >
      {/* The header is one row, laid out exactly as it was before the stock
          button: name and family at the start, the figures, then the chevron
          at the far edge. The toggle is a button stretched over the whole row
          (not wrapped around it), so the stock button below can sit on top
          without ever being nested inside another button. */}
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={row.varietyName}
          className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-bright"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink">{row.varietyName}</span>
          {row.familyName && (
            <span className="mt-0.5 block truncate text-xs text-ink-subtle">{row.familyName}</span>
          )}
        </span>

        <span className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
          {closedTitle && <ClosedChip title={closedTitle} />}
          {stockLine ? (
            <Stat
              label="במלאי"
              value={row.inStock}
              onEdit={() => onEditStock?.(stockLine.pickLineId)}
              editLabel={`עדכון מלאי — ${stockLine.growerName}`}
            />
          ) : (
            <Stat label="במלאי" value={row.inStock} />
          )}
          <Stat
            label="זמין"
            value={row.available}
            tone={row.available < 0 ? "danger" : isFullyArranged(row) ? "done" : "normal"}
          />
          {hasDemand && <StatusPill tone="marked">הוזמן {formatPallets(row.ordered)}</StatusPill>}
        </span>

        <Icon
          name="chevronDown"
          className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </div>

      {open && (
        <div className="border-t border-border/70 bg-surface-muted/40 px-3 py-3">
          {/* Two or more growers have supply of this variety — the same rule
              matrix-data.ts's `expandable` encodes for the desktop grid — so
              there's no single lot to write against until one is picked. */}
          {row.expandable ? (
            <div className="flex flex-col gap-3">
              {row.growers.map((grower) => (
                <GrowerBlock
                  key={grower.pickLineId}
                  grower={grower}
                  entries={entries}
                  fullColumns={fullColumns}
                  editable={editable}
                  onCommit={onCommit}
                  onEditStock={onEditStock}
                  markClosed={markClosed}
                />
              ))}
            </div>
          ) : (
            <CustomerCellList
              owner={row}
              entries={entries}
              fullColumns={fullColumns}
              editable={editable}
              onCommit={onCommit}
              closedTitle={closedTitle}
            />
          )}
        </div>
      )}
    </li>
  );
}

function GrowerBlock({
  grower,
  entries,
  fullColumns,
  editable,
  onCommit,
  onEditStock,
  markClosed,
}: {
  grower: MatrixGrowerRow;
  entries: ColumnEntry[];
  fullColumns: MatrixColumn[];
  editable: boolean;
  onCommit: (write: MatrixWrite) => Promise<boolean>;
  onEditStock: ((pickLineId: string) => void) | undefined;
  markClosed: boolean;
}) {
  const stockLine = editableStockLine(grower, editable && onEditStock !== undefined);
  const closedTitle = markClosed && grower.closed ? closedPickTitle(grower.growerName) : undefined;
  return (
    <div className="overflow-hidden rounded-lg bg-surface shadow-card ring-1 ring-inset ring-border/70">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface-muted/60 px-3 py-2">
        <p className="min-w-0 truncate text-xs font-semibold text-ink" title={grower.growerName}>
          {grower.growerName}
        </p>
        <span className="flex shrink-0 items-center gap-3">
          {closedTitle && <ClosedChip title={closedTitle} />}
          <Stat
            label="במלאי"
            value={grower.inStock}
            {...(stockLine
              ? {
                  onEdit: () => onEditStock?.(stockLine.pickLineId),
                  editLabel: `עדכון מלאי — ${stockLine.growerName}`,
                }
              : {})}
          />
          <Stat
            label="זמין"
            value={grower.available}
            tone={grower.available < 0 ? "danger" : isFullyArranged(grower) ? "done" : "normal"}
          />
        </span>
      </div>
      <div className="px-3 py-2.5">
        <CustomerCellList
          owner={grower}
          entries={entries}
          fullColumns={fullColumns}
          editable={editable}
          onCommit={onCommit}
          closedTitle={closedTitle}
        />
      </div>
    </div>
  );
}

function CustomerCellList({
  owner,
  entries,
  fullColumns,
  editable,
  onCommit,
  closedTitle,
}: {
  owner: MatrixRow;
  entries: ColumnEntry[];
  fullColumns: MatrixColumn[];
  editable: boolean;
  onCommit: (write: MatrixWrite) => Promise<boolean>;
  /** Set when the owner's pick is closed: why its boxes cannot be typed into. */
  closedTitle?: string | undefined;
}) {
  if (entries.length === 0) {
    return <p className="px-1 py-2 text-xs text-ink-muted">אין לקוחות להצגה.</p>;
  }

  return (
    <ul className="flex flex-col gap-1.5">
      {/* Said in words above the boxes, not left to a hover hint: there is
          no hover on a touch screen. */}
      {closedTitle && (
        <li className="flex items-start gap-1.5 px-1 pb-1 text-xs font-semibold text-accent">
          <Icon name="truck" className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{closedTitle}</span>
        </li>
      )}
      {entries.map(({ column, index }) => {
        const cell = owner.cells[index];
        if (!cell) return null;
        // Resolved off the FULL columns array (not `entries`) — see the
        // parent component's own comment on why the index has to stay tied
        // to the unfiltered list.
        const target = cellTarget(owner, index, fullColumns);
        const wanted = cell.ordered > 0;
        // The same three colours, by the same rule, as the desktop grid:
        // plain, yellow for an order nothing is arranged against yet, orange
        // once the cell holds pallets.
        const toneName = cellTone(cell);
        const tone = CELL_TONE[toneName];
        const displayValue = cell.allocated > 0 ? formatPallets(cell.allocated) : "";

        return (
          <li
            key={column.customerId}
            className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md px-2.5 py-2 ${
              tone.fill ?? "bg-surface"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span
                className={`block truncate text-sm ${toneName === "none" ? "text-ink" : `font-semibold ${tone.ink}`}`}
                title={column.customerName}
              >
                {column.customerName}
              </span>
              {wanted && (
                <span className={`block text-xs ${tone.soft}`}>
                  הזמין {formatPallets(cell.ordered)}
                </span>
              )}
              {/* The customer's note on this order line. Printed in full
                  rather than tucked behind the desktop grid's hover icon:
                  there is no hover on a touch screen, and this card has the
                  room a grid cell does not. */}
              {cell.comment && (
                <span className={`block break-words text-xs italic ${tone.soft}`}>
                  הערה: {cell.comment}
                </span>
              )}
            </span>

            {target && editable ? (
              <MatrixMobileInput
                label={`${column.customerName} — כמות`}
                displayValue={displayValue}
                unsaved={cell.unsaved}
                target={target}
                onCommit={onCommit}
              />
            ) : (
              // Same dashed "this is a total, not a control" treatment the
              // desktop grid uses for its own read-only cells — including the
              // accent on a number that is not saved yet, and the plain edge
              // of a closed pick's locked box.
              <span
                title={cell.unsaved ? UNSAVED_TITLE : closedTitle}
                className={`flex h-11 w-24 shrink-0 items-center justify-center rounded-md border text-center text-sm font-semibold ${
                  cell.unsaved
                    ? UNSAVED_BOX
                    : closedTitle
                      ? "border-border bg-surface-muted/70 text-ink-muted"
                      : "border-dashed border-border-strong bg-surface-muted/70 text-ink-muted"
                }`}
              >
                {displayValue}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MatrixMobileInput({
  label,
  displayValue,
  unsaved,
  target,
  onCommit,
}: {
  label: string;
  displayValue: string;
  /** The number shown is not saved yet — see UNSAVED_BOX. */
  unsaved: boolean;
  target: CellTarget;
  onCommit: (write: MatrixWrite) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(displayValue);
  // Re-seeds when the number the grid shows changes under us — another
  // distributor's save, a push refetch, or the unsaved changes changing (a
  // suggestion landing, the changes thrown away, a refusal dropping one) —
  // tracked rather than synced in an effect, so a live update lands in the
  // same render instead of painting the stale figure first. Same pattern as
  // customer-demand-board.tsx's ArrangementCell.
  const [lastSeen, setLastSeen] = useState(displayValue);
  if (lastSeen !== displayValue) {
    setLastSeen(displayValue);
    setDraft(displayValue);
  }

  async function commit() {
    const next = parseMatrixQuantity(draft);
    if (next === null) {
      setDraft(displayValue);
      return;
    }
    if (next === target.current) return;
    const landed = await onCommit({
      pickLineId: target.pickLineId,
      customerId: target.customerId,
      quantity: next,
      recordId: target.recordId,
      price: target.price,
      priceType: target.priceType,
    });
    // A refused write has to put the number back itself — see
    // arrangement-matrix.tsx's identical comment on its own commitDraft.
    if (!landed) setDraft(displayValue);
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      // Digits read left-to-right inside an RTL page, the same rule every
      // number input in this app follows (see globals.css).
      dir="ltr"
      autoComplete="off"
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(limitToOneDecimal(event.target.value))}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          // Blurring is what actually commits (onBlur above) — Enter's only
          // job is to drop the on-screen keyboard's focus so the commit runs
          // without waiting for a second, separate tap elsewhere.
          event.currentTarget.blur();
        }
      }}
      title={unsaved ? UNSAVED_TITLE : undefined}
      className={`h-11 w-24 shrink-0 rounded-md border px-2 text-center text-sm font-semibold outline-none transition-colors duration-150 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/30 ${
        unsaved ? UNSAVED_BOX : "border-border-strong bg-surface text-ink"
      }`}
    />
  );
}

/** A closed pick's mark — the desktop grid's chip, with room for its word. */
function ClosedChip({ title }: { title: string }) {
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${CLOSED_CHIP}`}
    >
      <Icon name="truck" className="h-3.5 w-3.5" />
      <span>{CLOSED_LABEL}</span>
    </span>
  );
}

function Stat({
  label,
  value,
  tone = "normal",
  onEdit,
  editLabel,
}: {
  label: string;
  value: number;
  tone?: "danger" | "done" | "normal";
  /** When given, the stat is a button that calls it (במלאי → the stock popup). */
  onEdit?: () => void;
  editLabel?: string;
}) {
  const content = (
    <>
      <span className="text-ink-subtle">{label} </span>
      <span
        className={`font-semibold tabular-nums ${tone === "danger" ? "text-danger" : "text-ink-muted"}`}
        dir="ltr"
      >
        {formatPallets(value)}
      </span>
    </>
  );
  // Fully arranged: the grid's green and check, as a small chip.
  if (tone === "done") {
    return (
      <span
        title={DONE_TITLE}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-xs ${DONE_FILL} ${DONE_INK}`}
      >
        <Icon name="check" className="h-3 w-3" />
        <span>{label} </span>
        <span className="font-semibold tabular-nums" dir="ltr">
          {formatPallets(value)}
        </span>
        <span className="sr-only"> — הכול סודר</span>
      </span>
    );
  }
  if (!onEdit) return <span className="whitespace-nowrap text-xs">{content}</span>;
  return (
    // Padded to a larger tap target than the text, and underlined on hover
    // like the desktop grid's number. `relative` lifts it above the card's
    // stretched toggle button, so a tap here opens the popup, not the card.
    <button
      type="button"
      onClick={onEdit}
      aria-label={editLabel}
      className="relative -m-2 whitespace-nowrap rounded-sm p-2 text-xs underline-offset-4 hover:underline hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright"
    >
      {content}
    </button>
  );
}
