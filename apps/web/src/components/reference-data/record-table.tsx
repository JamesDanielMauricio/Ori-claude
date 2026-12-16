import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { checkboxClassName, inputClassName } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface RecordTableColumn<T> {
  key: string;
  label: string;
  // What this column means for a GROUP row, when the group draws itself into
  // the columns rather than as a band (see RecordTableGroupContent). Rendered
  // under the main label in the subtle ink, so one header row labels both
  // levels at once: "זן" over a variety's name and "משפחה" over the family
  // name in the same column. Omitted by every column a group leaves empty,
  // and by every ungrouped table.
  groupLabel?: string;
  // A column with `renderEdit` is held at least this wide in every row (a
  // Tailwind min-width class on its header cell), so its edit control fits
  // the column instead of spilling over the next one. Defaults to
  // EDIT_COLUMN_MIN_WIDTH; a column whose control needs more room (two price
  // boxes side by side) passes its own.
  editMinWidth?: string;
  // A fixed width (a Tailwind width class on its header cell) for a column
  // whose values are short — a number, a yes/no — but whose label is long:
  // the label wraps onto a second line instead of widening the column for
  // nothing. Takes the place of editMinWidth, so it must leave room for the
  // column's edit control too. A width on a cell is both the column's least
  // and its most here: the table is `min-w-max`, which otherwise sizes every
  // column to its one-line label; and when the table is stretched to fill a
  // wide screen, the spare room goes to the columns without one.
  width?: string;
  // Locks the column on in the column picker (shown there checked and
  // disabled). For a column holding controls the table can't do without —
  // on a grouped table, whichever column the caller puts each group's expand
  // toggle in: hide that one and no group can be opened or closed again.
  alwaysVisible?: boolean;
  render: (row: T) => ReactNode;
  // The inline editable control for this column — an <input>/<select> bound
  // to the caller's own form state via closure, shown instead of `render`
  // while this row is the one being edited. Columns that aren't editable
  // from this screen (a joined display value, a family-level field, an
  // identity managed by Auth, a server-set timestamp) omit it and stay
  // read-only on an editing row.
  renderEdit?: (row: T) => ReactNode;
}

// How one group row draws itself. Two shapes, because a group is a real
// record and its two states want different things from the grid:
//
//   `cells` — the group's own fields sit in the SAME columns its records use,
//   so a single header row stands for both levels (a `groupLabel` on each
//   column says what it means for a group). This is the reading state, and
//   it's what stops a collapsed group from being a name adrift in a row of
//   empty cells.
//
//   `band` — one cell across the full width, for content the column grid
//   can't take. The family EDIT form is the case that forced this: its image
//   URL field is several times the width of any column it could sit in, so
//   aligning it would re-measure every column in the table on each keystroke
//   and shunt the rows underneath sideways while the user typed.
export type RecordTableGroupContent =
  | {
      kind: "cells";
      // Goes in the frozen actions column, alongside the expand toggle the
      // caller draws wherever it likes among `cells`.
      actions: ReactNode;
      // Keyed by column key. A column missing from the map renders empty,
      // and the table maps it through its OWN visible-column list — so a
      // column the user has hidden hides on group rows too and the grid stays
      // aligned.
      cells: Record<string, ReactNode>;
    }
  | { kind: "band"; content: ReactNode };

// One collapsible section of a grouped table — a product FAMILY on the
// Products screen, the only screen that groups so far. The caller owns the
// whole header row (its own expand toggle, its own edit controls, its own
// fields when the group itself is being edited), because a group is a real
// record on that screen and not merely a label: this component's job is
// only to decide which groups are listed, which are open, and which rows
// belong under which one.
export interface RecordTableGroup {
  id: string;
  // What a search term matches the GROUP against, independent of its rows —
  // so a family with no varieties yet is still findable by name.
  searchText: string;
  // The header row's content. Receives the expansion state the table ACTUALLY
  // rendered with, which is not always the `expandedIds` the caller passed in
  // (see `grouping` below) — drawing the chevron from this argument is what
  // keeps it pointing the same way as the rows underneath it.
  header: (expanded: boolean) => RecordTableGroupContent;
  // The group's expand/collapse action. Passing it makes the WHOLE header row
  // a click target, not just the toggle the caller drew inside one cell: a
  // family band is sixteen columns wide, and pressing its category or one of
  // its empty cells should open it exactly as pressing the chevron does. It
  // is a pointer convenience layered over the caller's own toggle button,
  // which stays the control a keyboard or screen reader reaches — a <tr>
  // can't be made into a button without breaking the table's semantics.
  //
  // Only a `cells` header gets it. A `band` holds a form, and a click that
  // misses an input by a few pixels must not fold the group shut mid-edit.
  //
  // While it applies, the row is the named group `group/section`, so the
  // caller's toggle can react to the row being hovered
  // (`group-hover/section:`) and show that anywhere on the row will do.
  //
  // Written as an explicit `| undefined` for the same
  // `exactOptionalPropertyTypes` reason `renderAddRow` below gives: a caller
  // builds every group in one place and decides per group whether it has one.
  onToggle?: (() => void) | undefined;
}

// Anything a click inside a group header row already belongs to.
const INTERACTIVE_SELECTOR = "a, button, input, label, select, summary, textarea, [role='button']";

// Turns a click on a group header row into that group's toggle, except where
// the click already belongs to something else — each of these would otherwise
// toggle when it shouldn't:
//   - a control inside the row. Most importantly the caller's own toggle
//     button: its onClick has already run by the time the click bubbles up
//     here, so toggling again would open the group and shut it straight back.
//   - the pinned actions cell, as a whole. Its buttons fill it, and a disabled
//     one is `pointer-events-none` (RowIconButton), so a press on a greyed-out
//     pencil lands on the cell behind it — which would fold the family instead
//     of doing nothing.
//   - the end of a drag that selected text, so copying a family's name
//     doesn't also collapse it.
//   - a click that isn't inside the row at all. React bubbles events along
//     the component tree, not the DOM, so a click inside a dropdown or
//     popover that a cell portals into <body> would still arrive here.
function handleGroupRowClick(event: MouseEvent<HTMLTableRowElement>, toggle: () => void) {
  const row = event.currentTarget;
  const target = event.target as Element;
  if (!row.contains(target)) return;
  const control = target.closest(INTERACTIVE_SELECTOR);
  if (control && row.contains(control)) return;
  if (target.closest("[data-row-actions]")) return;
  if (window.getSelection()?.isCollapsed === false) return;
  toggle();
}

// The width every inline edit control takes: the whole column. Paired with
// EDIT_CELL below, which keeps the control from widening its column, so
// opening a row for editing leaves the table exactly as wide as it was.
// Before, each control carried its own fixed width (w-28, min-w-[9rem]…), the
// editing row came out wider than the rows around it, and on a table that
// just fit the screen the last columns were pushed out of view until the
// edit was saved or cancelled.
//
// The room a control needs comes from its COLUMN instead (editMinWidth /
// EDIT_COLUMN_MIN_WIDTH, held in every row), never from a minimum on the
// control: a control wider than its column would spill over the next one.
export const EDIT_WIDTH = "w-full";

// The least an editable column is ever drawn at: 7.5rem, less the cell's
// 2rem of padding, leaves a dropdown room for "משטחים" and its chevron.
const EDIT_COLUMN_MIN_WIDTH = "min-w-[7.5rem]";

// Wraps the edit control in an editing row's cell. `w-0` means the control
// adds nothing to the column's width when the table sizes its columns;
// `min-w-full` then stretches it to whatever width the column came out at.
const EDIT_CELL = "w-0 min-w-full";

// The pinned first column. Frozen with `position: sticky` rather than left
// in the scroll flow: these tables are deliberately wide enough to need
// horizontal scrolling (Products carries sixteen fields), and an actions
// column that scrolls away means scrolling back to the start of the row to
// press "edit" — or worse, saving the wrong row. The `after:` hairline is
// drawn as a pseudo-element instead of a border so it can't be swallowed by
// the table's collapsed borders, and the hover fill is the exact colour the
// row's own translucent hover produces over `surface`, so the pinned cell
// tracks the row instead of sitting on it as a white notch.
//
// `z-0`, deliberately NOT the `z-10` the sticky <thead> carries: both are
// positioned, so at equal z-index the later one in document order — a body
// cell — wins, and an opaque actions cell then painted straight over the
// header as its row scrolled under it. (Very visible while editing: the
// row's save/cancel buttons appeared to float above the header instead of
// sliding out of view with their row.) Sitting one layer below the header
// keeps the cell above its own row's static cells, which is all the
// horizontal freeze actually needs.
const PINNED_CELL =
  "sticky start-0 z-0 bg-surface group-hover/row:bg-[color-mix(in_oklab,var(--color-accent-soft)_55%,var(--color-surface))] after:absolute after:inset-y-0 after:end-0 after:w-px after:bg-border";

// The group row's own fill — a shade stronger than the sticky header's (see
// table.tsx for why both are mixed from `ink` rather than taken from
// `surface-muted`), so a section band reads as a section and not as one more
// record. Named because the pinned actions cell on a group row has to repeat
// it: that cell is opaque by necessity (it hides the cells scrolling under
// it), so taking `surface` there would punch a hole in the band.
const GROUP_ROW_FILL = "bg-[color-mix(in_oklab,var(--color-ink)_9%,var(--color-surface))]";

const PINNED_GROUP_CELL = `sticky start-0 z-0 ${GROUP_ROW_FILL} after:absolute after:inset-y-0 after:end-0 after:w-px after:bg-border`;

// The five Backoffice management screens' record view (Products, Growers,
// Customers, Transporters, Users): every field of every record as its own
// column, visible at once, replacing the old list + detail-pane split
// (`ListDetailLayout`/`RecordList` — no screen uses them since
// /backoffice/order-history became "סידור לפי לקוח", but they are kept;
// this is a second, denser pattern for screens where seeing every row's
// fields at once is the point).
//
// Two rules follow from that, and they're why this component looks the way
// it does:
//
//   1. Nothing is hidden behind an interaction. No expanding rows, no
//      fields that only appear once a row is in edit mode, no columns
//      hidden by default. A value that exists on the record has a column,
//      and that column shows it whether or not the row is being edited.
//      Width is solved by scrolling horizontally under a pinned actions
//      column, not by hiding fields.
//   2. Editing happens INLINE, one row at a time — the row's own cells
//      become inputs in place. `editingId` is owned by the caller (which
//      id, from `getRowId`, is mid-edit; the caller also decides what a
//      "new record" draft row's id is, e.g. "__new__", and prepends that
//      draft object to `rows` itself while it's active — this component has
//      no concept of create vs. update, only "is this particular row the
//      one being edited right now").
//
// Filtering is client-side, same rationale RecordList's own comment gives:
// reference data in the low hundreds of rows, already fetched in full.
export function RecordTable<T>({
  columns,
  rows,
  getRowId,
  searchText,
  editingId,
  savingEdit = false,
  dirtyEdit = true,
  onEdit,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  canDelete,
  onAdd,
  addLabel,
  toolbarExtra,
  grouping,
  loading = false,
  loadError = null,
  searchPlaceholder = "חיפוש",
  emptyLabel = "אין רשומות עדיין.",
}: {
  columns: RecordTableColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  // What a search term matches against — the concatenation of whatever
  // fields are worth finding a row by, not necessarily every visible column.
  searchText: (row: T) => string;
  // The id (via getRowId) of the row currently in inline-edit mode, or null.
  // On a grouped table this may also be a GROUP's id while the group itself
  // is being edited: no row matches it, so nothing renders as an editing
  // row, but the table locks in exactly the same way (every row's
  // edit/delete disabled, the add button disabled) — which is the point,
  // since two concurrent edits on one screen would need two forms and two
  // save buttons competing for the same Escape key.
  editingId: string | null;
  savingEdit?: boolean;
  // Whether the editing row's draft actually differs from the server's
  // values — gates the save (checkmark) button, same rationale ActionBar's
  // own `dirty` prop gives.
  dirtyEdit?: boolean;
  // Starts inline-editing this row (the caller seeds its own form state and
  // sets `editingId`).
  onEdit: (row: T) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDelete: (row: T) => void;
  // Hides the delete action on rows it returns false for (the Users screen's
  // own account). Omitted, every row can be deleted.
  canDelete?: ((row: T) => boolean) | undefined;
  // Omitted on the one screen with no "create" flow of its own (Users —
  // accounts come from the bulk-import page instead); `toolbarExtra` is
  // where that screen puts its own links in the add button's place.
  onAdd?: (() => void) | undefined;
  addLabel?: string | undefined;
  toolbarExtra?: ReactNode;
  // Opt-in: omit it and the table is the flat list every other screen uses.
  // All three parts are required together — a group list, the row → group
  // mapping, and which groups the USER has opened (owned by the caller, the
  // same way `editingId` is, so the screen can open a group in response to
  // its own actions, e.g. keeping the family it just added a variety to
  // open after the save).
  grouping?: {
    groups: RecordTableGroup[];
    getGroupId: (row: T) => string;
    expandedIds: ReadonlySet<string>;
    // The "add a record to THIS group" affordance, rendered as the first row
    // inside every expanded group. Optional: a grouped table without one
    // simply opens onto its records.
    //
    // It exists because the group is already named by the act of opening it
    // — asking the user to press a toolbar button and then re-state the group
    // in a dropdown throws that away. Returns the same content shape a group
    // header does, so an add row lines up with the columns like everything
    // else in the table.
    //
    // Hidden, not disabled, while any row is being edited: the draft it
    // creates lands in this very position, so leaving a greyed-out copy of
    // the control directly above its own result reads as a second, broken
    // add row rather than as a locked one.
    // Written as an explicit `| undefined` (like `onAdd` above) because
    // `exactOptionalPropertyTypes` is on: a caller that decides per-screen
    // whether an add row exists has to be able to pass `undefined` for it.
    renderAddRow?: ((group: RecordTableGroup) => RecordTableGroupContent) | undefined;
  };
  loading?: boolean;
  // Set when the rows couldn't be loaded at all. Without it a failed read
  // fell through to the empty state and told the user "no records yet" — a
  // confident, wrong answer (see ui/query-error.tsx). Callers pass it only
  // while they have no data, so a background refetch that fails doesn't
  // hide rows already on screen.
  loadError?: { what: string; onRetry: () => void; retrying: boolean } | null;
  searchPlaceholder?: string;
  emptyLabel?: string;
}) {
  const [query, setQuery] = useState("");
  // Everything starts visible (see rule 1 above). This exists so a user can
  // narrow a wide table to the columns THEY care about — an opt-out they
  // control, not a default that decides for them which fields matter.
  const [hiddenColumns, setHiddenColumns] = useState<ReadonlySet<string>>(() => new Set());

  const visibleColumns = columns.filter((column) => !hiddenColumns.has(column.key));

  // Escape cancels the row currently being edited — the same "back out
  // without saving" affordance the old dialog got for free from the native
  // <dialog>'s own Escape handling. A cell popover that's open swallows the
  // keypress first (see cell-popover.tsx), so Escape closes that instead of
  // discarding the whole row.
  //
  // Ignored while the save is in flight, like the disabled × button: backing
  // out then would unlock the other rows, and the save's late onSuccess (which
  // closes "the" edit) would close whichever one the user had opened next.
  useEffect(() => {
    if (!editingId) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || savingEdit) return;
      // An Escape while a dialog is open belongs to that dialog: it closes
      // the dialog, and that is all. Without this check the key also reached
      // here and threw away the row's unsaved edit — on the Growers screen,
      // dismissing the out-of-season stock warning that a different row's
      // save had opened ended this row's edit. (The keydown runs before the
      // dialog closes, so it is still `open` here.)
      if (document.querySelector("dialog[open]")) return;
      onCancelEdit();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editingId, savingEdit, onCancelEdit]);

  const needle = query.trim().toLocaleLowerCase("he");

  // Whether one row survives the search box. The row being edited always
  // does, so it never disappears out from under the user just because their
  // draft no longer matches — most visibly the blank "new record" draft,
  // whose every field is empty.
  const rowMatches = useCallback(
    (row: T) =>
      needle === "" ||
      getRowId(row) === editingId ||
      searchText(row).toLocaleLowerCase("he").includes(needle),
    [needle, searchText, editingId, getRowId],
  );

  const filtered = useMemo(
    () => (needle === "" ? rows : rows.filter(rowMatches)),
    [rows, needle, rowMatches],
  );

  // Every row bucketed into the caller's groups, in the caller's order.
  // Null when the table isn't grouped, which is the signal further down to
  // render one flat list exactly as before.
  const grouped = useMemo(() => {
    if (!grouping) return null;
    const byGroup = new Map<string, T[]>();
    for (const row of rows) {
      const groupId = grouping.getGroupId(row);
      const list = byGroup.get(groupId);
      if (list) list.push(row);
      else byGroup.set(groupId, [row]);
    }

    const sections = grouping.groups.flatMap((group) => {
      const allRows = byGroup.get(group.id) ?? [];
      // Consumed, so whatever is left in the map afterwards is genuinely
      // orphaned rather than merely already-placed.
      byGroup.delete(group.id);

      // The group being edited is pinned in place for the same reason the
      // row being edited is: it must not vanish because the search box no
      // longer matches the name being typed INTO it. Most visibly a
      // brand-new group, whose name starts empty and so matches nothing.
      const pinned = group.id === editingId;

      // Searching a tree, not a list: a group that matches ON ITS OWN TEXT
      // keeps ALL of its rows, because the user asked for the group and a
      // family that opens onto nothing is worse than no result at all.
      // Otherwise only the rows that matched survive, and the group is
      // listed only if that left any — except with an empty search box,
      // where every group is listed including the empty ones, since a group
      // with no rows is still a record and its header is the only way to
      // reach it.
      const groupMatches =
        needle !== "" && group.searchText.toLocaleLowerCase("he").includes(needle);
      const groupRows =
        needle === "" || groupMatches || pinned ? allRows : allRows.filter(rowMatches);
      if (needle !== "" && !groupMatches && !pinned && groupRows.length === 0) return [];

      // Two things open a group no matter what the user last clicked:
      //   - a search whose hits are rows INSIDE it, which would otherwise
      //     sit behind a chevron the user has to guess at. A search that
      //     matched the group's own name doesn't count: there the answer is
      //     "here are the families", and force-opening each one would bury
      //     that answer under every variety they hold.
      //   - an edit in progress on one of its rows, most importantly a
      //     not-yet-saved draft row, which a collapse would destroy.
      const expanded =
        grouping.expandedIds.has(group.id) ||
        (needle !== "" && !groupMatches && groupRows.length > 0) ||
        groupRows.some((row) => getRowId(row) === editingId);

      return [{ group, rows: groupRows, expanded }];
    });

    // A row whose group id matches no listed group is still shown, after
    // every group and without a header, rather than dropped: silently
    // hiding a record because its parent is missing is the one failure mode
    // a user cannot diagnose from the screen.
    const orphans = [...byGroup.values()].flat().filter(rowMatches);
    return { sections, orphans };
  }, [grouping, rows, needle, rowMatches, editingId, getRowId]);

  const isEmpty = grouped
    ? grouped.sections.length === 0 && grouped.orphans.length === 0
    : filtered.length === 0;

  function toggleColumn(key: string) {
    setHiddenColumns((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // One group row's cells. The `cells` shape is laid out against this
  // component's own `visibleColumns` rather than against whatever the caller
  // thinks the columns are: the column-visibility picker lives here, so only
  // here knows which ones survived it, and a group that emitted its own <td>
  // list would fall out of alignment the moment a column was hidden.
  // `pinnedClassName` because the two callers sit on different fills: a group
  // HEADER carries the band colour, while the add row is an ordinary row in
  // the list and has to take the row fill and the row hover, or it reads as a
  // second band wedged under the first.
  function renderGroupCells(content: RecordTableGroupContent, pinnedClassName = PINNED_GROUP_CELL) {
    if (content.kind === "band") {
      // `p-0` because a band owns its own padding inside whatever block it
      // renders (typically a `sticky start-0` one, so a long form stays put
      // at the frozen edge while the table scrolls sideways under it);
      // padding on the cell itself would push that block off the edge.
      return (
        <td colSpan={visibleColumns.length + 1} className="p-0">
          {content.content}
        </td>
      );
    }

    // `data-row-actions` marks the cell a header row's click-to-toggle leaves
    // alone — see handleGroupRowClick.
    return (
      <>
        <TableCell className={pinnedClassName} data-row-actions>
          {content.actions}
        </TableCell>
        {visibleColumns.map((column) => (
          <TableCell key={column.key}>{content.cells[column.key] ?? null}</TableCell>
        ))}
      </>
    );
  }

  // One record's <tr>. A function rather than inline JSX because a grouped
  // table emits these from inside each section as well as, for orphans,
  // outside them — and a second copy of the pinned actions cell is exactly
  // the kind of duplication that drifts.
  function renderRow(row: T) {
    const id = getRowId(row);
    const isEditing = id === editingId;
    return (
      <TableRow key={id}>
        <TableCell className={PINNED_CELL}>
          {isEditing ? (
            <div className="flex items-center gap-1.5">
              <RowIconButton
                icon="checkCircle"
                label="שמור"
                tone="accent"
                onClick={onSaveEdit}
                disabled={savingEdit || !dirtyEdit}
              />
              <RowIconButton
                icon="close"
                label="ביטול"
                tone="neutral"
                onClick={onCancelEdit}
                disabled={savingEdit}
              />
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {(canDelete?.(row) ?? true) && (
                <RowIconButton
                  icon="trash"
                  label="מחק"
                  tone="danger"
                  onClick={() => onDelete(row)}
                  disabled={editingId !== null}
                />
              )}
              <RowIconButton
                icon="pencil"
                label="ערוך"
                tone="neutral"
                onClick={() => onEdit(row)}
                disabled={editingId !== null}
              />
            </div>
          )}
        </TableCell>
        {visibleColumns.map((column) => (
          <TableCell key={column.key}>
            {isEditing && column.renderEdit ? (
              <div className={EDIT_CELL}>{column.renderEdit(row)}</div>
            ) : (
              column.render(row)
            )}
          </TableCell>
        ))}
      </TableRow>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Icon
            name="search"
            className="pointer-events-none absolute inset-y-0 start-3 my-auto h-4 w-4 text-ink-subtle"
          />
          {/* The shared field skin, minus its own inline-start padding —
              the search icon sits there instead. */}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className={`${inputClassName} w-full min-w-[10rem] ps-9`}
          />
        </div>

        {/* Column visibility — a plain <details> disclosure rather than a
            positioned popover: unlike the table's own cell popovers, this
            button doesn't sit inside a clipping scroll container, so
            there's nothing a fixed-position portal would be solving. */}
        <details className="group relative shrink-0">
          <summary
            className="flex h-10 list-none items-center gap-2 rounded-md bg-surface px-3.5 text-sm font-semibold text-ink shadow-card ring-1 ring-inset ring-border-strong transition-colors duration-150 marker:content-none hover:bg-surface-muted [&::-webkit-details-marker]:hidden"
            aria-label="בחירת עמודות"
          >
            <Icon name="columns" className="h-4 w-4" />
            עמודות
          </summary>
          {/* `start-0`, not `end-0`. The document is RTL, so `end` is the
              LEFT side: pinning the panel's left edge to the button's left
              edge made it grow rightwards, away from its own trigger, and
              measured 169→393px on a 375px screen — 18px off the right of
              the viewport (73px off at 320px). `start-0` pins it to the
              button's right edge and grows it leftwards instead, which is
              both the direction an RTL menu should open and the one that
              stays on screen: measured 36→260px, inside every width down to
              320. It also matches how the table's own cell popovers anchor
              (cell-popover.tsx aligns to `rect.right`).

              `max-w-` is the belt to that braces: the panel is positioned
              against the button, not the pane, so it can outgrow a narrow
              container regardless of which edge it is pinned to. */}
          <div className="absolute start-0 top-[calc(100%+0.5rem)] z-20 max-h-80 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-surface p-2 shadow-overlay">
            {columns.map((column) => (
              <label
                key={column.key}
                className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-ink ${
                  column.alwaysVisible ? "" : "cursor-pointer hover:bg-surface-muted"
                }`}
              >
                <input
                  type="checkbox"
                  checked={!hiddenColumns.has(column.key)}
                  disabled={column.alwaysVisible}
                  onChange={() => toggleColumn(column.key)}
                  className={checkboxClassName}
                />
                {column.label}
              </label>
            ))}
          </div>
        </details>

        {onAdd && (
          <Button type="button" onClick={onAdd} disabled={editingId !== null}>
            <Icon name="plusCircle" className="h-4 w-4" />
            {addLabel}
          </Button>
        )}
        {toolbarExtra}
      </div>

      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : loadError ? (
        <QueryError
          what={loadError.what}
          onRetry={loadError.onRetry}
          retrying={loadError.retrying}
        />
      ) : isEmpty ? (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-surface px-6 py-14 text-center shadow-raised ring-1 ring-inset ring-border/70">
          <Icon name={query ? "search" : "clipboard"} className="h-6 w-6 text-ink-subtle" />
          <p className="text-sm text-ink-muted">
            {query ? `אין תוצאות עבור "${query.trim()}"` : emptyLabel}
          </p>
        </div>
      ) : (
        <TableContainer className="max-h-[70dvh]">
          <TableHeader>
            <TableRow>
              {/* z-20, above the other header cells: this one is sticky on
                  BOTH axes (its thead pins it vertically, `start-0` pins it
                  horizontally) and has to stay on top of whichever header
                  cell scrolls under it. */}
              {/* Opaque, and mixed to the SAME tint the <thead> carries (see
                  table.tsx) rather than to `surface-muted`: this cell has to
                  hide the header cells sliding under it, so it can't take the
                  thead's own translucency — but if it takes a different
                  colour instead it reads as a notch cut out of the header.
                  Those two were the same value on the light page and five
                  points apart on the dark one, which is what made the notch
                  visible there and nowhere else. */}
              <TableHead className="sticky start-0 z-20 w-24 bg-[color-mix(in_oklab,var(--color-ink)_7%,var(--color-surface))] align-top after:absolute after:inset-y-0 after:end-0 after:w-px after:bg-border-strong">
                פעולות
              </TableHead>
              {/* Two lines, not "זן / משפחה" on one: stacking keeps the
                  column's width at the wider of the two words instead of
                  their sum, which matters on a table already wide enough to
                  scroll — and it reads as what it is, one column standing
                  for a record and for the group above it. The group meaning
                  goes in a lighter weight, on the second line, so the record
                  meaning still leads. Not a lighter ink: on this header's
                  tinted band even ink-subtle measures under 4.5:1 (4.4:1
                  light, 4.3:1 dark), so both lines share ink-muted.
                  `align-top` so every primary label sits on one baseline
                  whether or not its column carries a second line. */}
              {visibleColumns.map((column) => (
                <TableHead
                  key={column.key}
                  className={`align-top ${
                    column.width ??
                    (column.renderEdit ? (column.editMinWidth ?? EDIT_COLUMN_MIN_WIDTH) : "")
                  }`}
                >
                  <span className="block">{column.label}</span>
                  {column.groupLabel && (
                    <span className="mt-0.5 block font-medium">{column.groupLabel}</span>
                  )}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grouped
              ? [
                  ...grouped.sections.map((section) => {
                    const header = section.group.header(section.expanded);
                    // Whole-row toggling, for a reading header only — see
                    // RecordTableGroup.onToggle.
                    const toggle = header.kind === "cells" ? section.group.onToggle : undefined;
                    return (
                      <Fragment key={`group:${section.group.id}`}>
                        {/* The band has to read as a SECTION, not as one more
                          record: a collapsed group is a row whose cells are
                          all empty, so if it carries the same fill as the
                          rows around it the screen becomes a list of names
                          floating in an otherwise blank grid — which is
                          exactly what it looked like. Same self-flipping ink
                          mix the header uses, a shade stronger, so the
                          separation survives the dark theme (`surface-muted`
                          at 70% did not — see table.tsx). The rules top and
                          bottom close the band off from the rows above and
                          below it.

                          The conditional class comes after a SPACE, never
                          glued on as `…]${…}`: Tailwind finds class names by
                          scanning this file's text, and read that as the one
                          unknown token `shadow-[…]${`, so it never generated
                          the rules at all. */}
                        <tr
                          className={`${GROUP_ROW_FILL} shadow-[inset_0_1px_0_var(--color-border-strong),inset_0_-1px_0_var(--color-border-strong)] ${
                            toggle ? "group/section" : ""
                          }`}
                          onClick={
                            toggle ? (event) => handleGroupRowClick(event, toggle) : undefined
                          }
                        >
                          {renderGroupCells(header)}
                        </tr>
                        {/* Collapsed groups render no rows at all. The
                          height-animated `.accordion-panel` used elsewhere
                          in the app can't apply here — a <tbody> can't be a
                          CSS grid without destroying the column alignment
                          that is the entire point of a table — so the
                          motion budget goes on the chevron instead. */}
                        {section.expanded && grouping?.renderAddRow && editingId === null && (
                          <tr className="group/row transition-colors duration-150 hover:bg-accent-soft/40">
                            {renderGroupCells(grouping.renderAddRow(section.group), PINNED_CELL)}
                          </tr>
                        )}
                        {section.expanded && section.rows.map(renderRow)}
                      </Fragment>
                    );
                  }),
                  ...grouped.orphans.map(renderRow),
                ]
              : filtered.map(renderRow)}
          </TableBody>
        </TableContainer>
      )}
    </div>
  );
}

// The round action button every record row carries. Exported so a grouped
// table's group header (products.tsx's family row) can use the identical
// control for the group's own edit/save/cancel rather than a second,
// nearly-matching button that drifts out of step with this one.
export function RowIconButton({
  icon,
  label,
  tone,
  onClick,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  tone: "danger" | "neutral" | "accent";
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      // Delete and edit sit on EVERY row, so they are drawn as outlines and
      // fill in only on hover/focus. Filled chips read fine on one row and
      // badly on forty: a soft-red disc repeated down the whole length of the
      // table made the most destructive control on the screen its single
      // loudest element, and the eye had to push past a column of them to
      // reach the data. The glyph keeps its colour, so the affordance is
      // still legible at rest — it is the block of fill that goes, not the
      // warning.
      //
      // `accent` is the exception and stays filled: it is the save button,
      // which exists on at most one row at a time and is the primary action
      // of that moment.
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 ring-inset transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 ${
        tone === "danger"
          ? "text-danger ring-border hover:bg-danger hover:text-danger-ink hover:ring-danger"
          : tone === "accent"
            ? "bg-accent text-accent-ink ring-accent hover:bg-accent-hover"
            : "text-ink-muted ring-border hover:bg-accent-soft hover:text-accent hover:ring-accent/30"
      }`}
    >
      <Icon name={icon} className="h-3.5 w-3.5" />
    </button>
  );
}
