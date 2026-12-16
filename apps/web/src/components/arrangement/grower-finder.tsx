import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { formatPickupTime, growerMatchesSearch, type GrowerSupply } from "./board-data";
import { SearchBox } from "./search-box";

/** What a line of the list needs to know about a grower. */
type FinderGrower = Pick<GrowerSupply, "growerId" | "growerName" | "pickupTime">;

/**
 * The growers the list offers for what is typed: every one whose name contains
 * it (growerMatchesSearch, the rule of every name search on this screen), in
 * the order given, which is the column's own: those who sent their pick
 * first, then the rest, each A–Z (buildBoard). Nothing until something is
 * typed, so the list only drops down once there is a name to look for.
 */
export function growerSuggestions<T extends Pick<GrowerSupply, "growerName">>(
  growers: readonly T[],
  text: string,
): T[] {
  if (text.trim() === "") return [];
  return growers.filter((grower) => growerMatchesSearch(grower, text));
}

/**
 * The growers column's חיפוש מגדל… box (James, 2026-12-06). Typing drops down
 * a list of the matching growers, each with its pickup time. Choosing one (a
 * click, or ↓/↑ and Enter) hands it to `onChoose`, where the column opens that
 * grower's row and scrolls to it, and empties the box for the next one. Unlike
 * the narrow-as-you-type box it replaced, the column itself never shrinks.
 *
 * Built on the screen's shared SearchBox, so it looks like the customers
 * board's box and keeps its 16px text on touch screens.
 *
 * What is typed is held here rather than by the screen, so a key press redraws
 * this box only, not the whole board.
 */
export function GrowerFinder({
  growers,
  onChoose,
}: {
  /** The growers the column shows: with a product clicked on a customer's card, only those who brought it. */
  growers: readonly FinderGrower[];
  onChoose: (growerId: string) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  // The first match is highlighted, so typing "כה" and Enter is enough.
  const [highlighted, setHighlighted] = useState(0);
  const listId = useId();

  const suggestions = growerSuggestions(growers, text);
  // The matches can change under the highlight (a product clicked on a
  // customer's card narrows `growers`), so it is held inside the list.
  const active = Math.min(highlighted, Math.max(suggestions.length - 1, 0));
  const showList = open && text.trim() !== "";

  function choose(growerId: string) {
    setText("");
    setOpen(false);
    onChoose(growerId);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (text.trim() === "") return;
        // The caret stays where it is rather than jumping to an end.
        event.preventDefault();
        if (!showList) {
          setOpen(true);
          return;
        }
        if (suggestions.length === 0) return;
        // Round from the last line to the first and back, like the app's
        // other dropdowns (Select).
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlighted((active + step + suggestions.length) % suggestions.length);
        return;
      }
      case "Enter": {
        const grower = showList ? suggestions[active] : undefined;
        if (!grower) return;
        event.preventDefault();
        choose(grower.growerId);
        return;
      }
      case "Escape":
        // With the list closed, the box's own Esc empties it (SearchBox).
        if (!showList) return;
        // With it open, Esc only closes it. preventDefault() also tells the
        // box to keep the text, and stops a search field's own Esc, which
        // would clear it.
        event.preventDefault();
        setOpen(false);
    }
  }

  return (
    <SearchBox
      value={text}
      onChange={(next) => {
        setText(next);
        setHighlighted(0);
        setOpen(next.trim() !== "");
      }}
      label="חיפוש מגדל"
      placeholder="חיפוש מגדל…"
      inputProps={{
        role: "combobox",
        "aria-autocomplete": "list",
        "aria-expanded": showList,
        // Only while the list is there: an id pointing at nothing is an
        // accessibility error.
        "aria-controls": showList ? listId : undefined,
        "aria-activedescendant": showList && suggestions.length > 0 ? `${listId}-${active}` : undefined,
        onKeyDown: handleKeyDown,
        // Coming back to a box that still holds text brings its list back.
        onFocus: () => {
          if (text.trim() !== "") setOpen(true);
        },
        // Tabbing away or clicking elsewhere closes the list; the text stays.
        onBlur: () => setOpen(false),
      }}
    >
      {showList && (
        <GrowerSuggestions
          id={listId}
          suggestions={suggestions}
          highlighted={active}
          text={text}
          onHighlight={setHighlighted}
          onChoose={choose}
        />
      )}
    </SearchBox>
  );
}

/**
 * The list under the box: one line per matching grower, or the no-match
 * message. It sits over the column's rows (inside the column, so it moves with
 * it), never taller than 16rem or 40% of the screen; past that it scrolls.
 */
export function GrowerSuggestions({
  id,
  suggestions,
  highlighted,
  text,
  onHighlight,
  onChoose,
}: {
  id: string;
  suggestions: readonly FinderGrower[];
  highlighted: number;
  text: string;
  onHighlight: (index: number) => void;
  onChoose: (growerId: string) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Keeps the highlighted line in view as the arrows move past the list's
  // edge. Scrolls the list only: scrollIntoView() would also scroll the
  // column and the page to chase a line that is already on screen (Select).
  useEffect(() => {
    const panel = panelRef.current;
    const option = document.getElementById(`${id}-${highlighted}`);
    if (!panel || !option) return;
    const padding = parseFloat(getComputedStyle(panel).paddingTop);
    const top = option.offsetTop - padding;
    const bottom = option.offsetTop + option.offsetHeight + padding;
    if (top < panel.scrollTop) panel.scrollTop = top;
    else if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
  }, [id, highlighted]);

  const matches = suggestions.length > 0;
  return (
    <div
      ref={panelRef}
      id={id}
      role={matches ? "listbox" : undefined}
      aria-label={matches ? "חיפוש מגדל" : undefined}
      // Never a Tab stop: Chrome (130 on) and Firefox stop Tab on a scrolling
      // box with nothing focusable in it, as this list is once it holds more
      // lines than fit. Tab would move the focus onto it, the box would close
      // the list on blur, and the focus would fall to the page. With -1, Tab
      // goes from the box straight on to the column's first row.
      tabIndex={-1}
      // A click or tap on the list must not take the focus from the box
      // first: the box closes its list when it loses focus, which would take
      // the line away before the click on it counted. (It also keeps a click
      // from focusing the list itself, which tabIndex above would allow.)
      onMouseDown={(event) => event.preventDefault()}
      className="animate-popover absolute inset-x-0 top-full z-20 mt-1 max-h-[min(16rem,40dvh)] origin-top overflow-y-auto rounded-xl border border-border bg-surface p-1.5 text-ink shadow-overlay"
    >
      {matches ? (
        suggestions.map((grower, index) => {
          const time = formatPickupTime(grower.pickupTime);
          const isHighlighted = index === highlighted;
          return (
            // The name and the time are each one string in a <span> of its
            // own, and lines come and go as whole elements: Chrome's
            // "Translate this page" swaps text for its own tags, and React can
            // then still add and remove whole elements, and rewrites a
            // single-string <span> in whole (see GrowerRow).
            <div
              key={grower.growerId}
              id={`${id}-${index}`}
              role="option"
              aria-selected={isHighlighted}
              onMouseEnter={() => onHighlight(index)}
              onClick={() => onChoose(grower.growerId)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2.5 text-sm transition-colors duration-150 ${
                isHighlighted ? "bg-accent-soft text-accent" : "text-ink hover:bg-surface-muted"
              }`}
            >
              <span className="min-w-0 truncate">{grower.growerName}</span>
              {time && (
                <span className="shrink-0 text-xs font-semibold tabular-nums text-ink-muted" dir="ltr">
                  {time}
                </span>
              )}
            </div>
          );
        })
      ) : (
        // One string, for the same reason: it changes with every key typed.
        <p className="px-3 py-2.5 text-sm text-ink-muted">{`אין תוצאות עבור "${text.trim()}"`}</p>
      )}
    </div>
  );
}
