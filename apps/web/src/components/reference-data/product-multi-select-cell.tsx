import { useState, type ReactNode } from "react";

import { CellPopover } from "@/components/reference-data/cell-popover";
import { ProductFamilyPicker } from "@/components/reference-data/product-family-picker";
import { Button } from "@/components/ui/button";
import type { CatalogFamilyGroup } from "@/lib/catalog-families";

// The editable half of a "pick varieties from the catalog" cell — a
// grower's in-season list, a user's blocked-product list. Both are a subset
// of the same ~900-variety catalog, picked from the family-grouped list with
// its own search box (ProductFamilyPicker), which "בשם מגדל"'s products
// dialog uses too.
//
// The picker is only mounted while the popover is open (see CellPopover), so
// its rows aren't in the DOM for every table row — only for the one cell
// being edited, while it's open. It is mounted afresh on every opening, so
// each one starts with the search box empty and only the families holding a
// selection open.
//
// Two modes:
// - Live (`onToggle`, the Users screen): every tick changes the caller's
//   state at once, and closing the popup keeps it.
// - Draft (`onSave`, the Growers screen): ticks change only the popup's own
//   copy, and only "שמור" hands it over. ביטול, ✕, Escape and a click
//   outside all just close the popup, and the copy goes with it — the copy
//   lives in DraftPicker, which is mounted only while the popup is open, so
//   every opening starts again from `selectedIds`.
export function ProductMultiSelectCell({
  label,
  families,
  selectedIds,
  onToggle,
  onSave,
  triggerLabel,
  trigger,
  disabled = false,
}: {
  label: string;
  families: readonly CatalogFamilyGroup[];
  selectedIds: ReadonlySet<string>;
  onToggle?: (id: string) => void;
  onSave?: (ids: Set<string>) => void;
  // The trigger's and the popup's accessible name, when it must differ from
  // `label` — one per row, e.g. "מוצרים בעונה — <grower>". The search box
  // keeps `label` ("סינון מוצרים בעונה").
  triggerLabel?: string;
  // See CellPopover's `trigger`.
  trigger?: { className: string; content: ReactNode };
  disabled?: boolean;
}) {
  return (
    <CellPopover
      label={triggerLabel ?? label}
      summary={`${selectedIds.size} נבחרו`}
      {...(trigger ? { trigger } : {})}
      disabled={disabled}
      // A flex column, so the panel's height cap squeezes the list (the one
      // part that scrolls) instead of scrolling the whole panel, search box
      // and all, around a list that scrolls as well.
      panelClassName="flex w-80 flex-col"
    >
      {onSave
        ? (close) => (
            <DraftPicker
              label={label}
              families={families}
              initialIds={selectedIds}
              onSave={onSave}
              close={close}
            />
          )
        : (
            <ProductFamilyPicker
              label={label}
              families={families}
              selectedIds={selectedIds}
              onToggle={onToggle ?? (() => undefined)}
              // The popover floats over the page: a scroll that runs past the
              // list's end must stop at the list, not move the table behind it.
              listClassName="overscroll-contain"
            />
          )}
    </CellPopover>
  );
}

// The draft mode's body: the picker over a copy of the selection, and the
// two buttons. The buttons sit below the list, outside its scroll, so they
// are always in view however long the list is.
function DraftPicker({
  label,
  families,
  initialIds,
  onSave,
  close,
}: {
  label: string;
  families: readonly CatalogFamilyGroup[];
  initialIds: ReadonlySet<string>;
  onSave: (ids: Set<string>) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(() => new Set(initialIds));

  function toggle(id: string) {
    setDraft((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <>
      <ProductFamilyPicker
        label={label}
        families={families}
        selectedIds={draft}
        onToggle={toggle}
        listClassName="overscroll-contain"
      />
      <div className="mt-3 flex shrink-0 justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={close}>
          ביטול
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            onSave(draft);
            close();
          }}
        >
          שמור
        </Button>
      </div>
    </>
  );
}
