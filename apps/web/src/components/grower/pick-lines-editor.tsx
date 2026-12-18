import { savePickLinesInputSchema, toSavePickLinesRpcArgs } from "@ori/domain/grower";
import { MAX_COMMENT_LENGTH } from "@ori/shared/limits";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PickConfirmationDialog, type PickReviewFamily } from "@/components/grower/pick-confirmation-dialog";
import {
  linesToSave,
  mergeServerLines,
  toDraftLines,
  toSavedLines,
  type DraftLine,
} from "@/components/grower/pick-draft";
import { SearchBox } from "@/components/arrangement/search-box";
import { ActionBar } from "@/components/reference-data/action-bar";
import { inputClassName } from "@/components/reference-data/form-field";
import { Icon } from "@/components/ui/icon";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/error-message";
import { hasChanges } from "@/lib/has-changes";
import { blockWheel } from "@/lib/integer-input";
import { mergeOnError, optimisticUpdate } from "@/lib/optimistic-mutation";
import { limitToOneDecimal } from "@/lib/pallet-input";
import { growerQueries, type PickProductLineRow } from "@/lib/queries/grower";
import { submitPickIfStillDraft } from "@/lib/submit-pick-if-draft";
import { createClient } from "@/lib/supabase/client";
import { formatVarietyName } from "@/lib/variety-label";

interface PickFamilyVariety {
  id: string;
  varietyName: string;
  pallets: string;
  leftover: string;
  comment: string;
}

interface PickFamilyGroup {
  familyId: string;
  familyName: string;
  imageUrl: string | null;
  varieties: PickFamilyVariety[];
}

// Joins the day's rows (family/variety identity, in the query's own order)
// with the draft (the values actually on screen) into the same
// family-grouped shape every other pick/order view in the app already
// renders — FamilyGroupedLines (the oversight screens' read view) and the
// arrangement board's grower column. This editor was the one place still
// showing a grower's picks as one flat list.
//
// Families holding stock come first, then the rest (owner's request,
// 2026-12-09); each band is sorted by name for findability, same as those
// read views. "Holding stock" is read off the server's rows, never the draft,
// so a family doesn't jump up the list the moment someone types into it — it
// moves only once the pick is saved. Inside a family the products are listed
// alphabetically (James, 2026-12-15: "Please sort alphabetically"); until then
// they kept the query's own order, which read as no order at all.
export function groupDraftByFamily(rows: PickProductLineRow[], draft: DraftLine[]): PickFamilyGroup[] {
  const draftById = new Map(draft.map((line) => [line.id, line]));
  const families = new Map<string, PickFamilyGroup>();
  for (const row of rows) {
    const variety = row.product_varieties;
    if (!variety) continue;
    let group = families.get(variety.family_id);
    if (!group) {
      group = {
        familyId: variety.family_id,
        familyName: variety.product_families?.name ?? "",
        imageUrl: variety.product_families?.image_url ?? null,
        varieties: [],
      };
      families.set(variety.family_id, group);
    }
    const line = draftById.get(row.id);
    group.varieties.push({
      id: row.id,
      varietyName: formatVarietyName(variety.name, variety.sizes),
      pallets: line?.pallets ?? "",
      leftover: line?.leftover ?? "",
      comment: line?.comment ?? "",
    });
  }
  for (const group of families.values()) {
    group.varieties.sort((a, b) => a.varietyName.localeCompare(b.varietyName, "he"));
  }
  const stocked = familiesWithSavedStock(rows);
  const holds = (group: PickFamilyGroup) => Number(stocked.has(group.familyId));
  return [...families.values()]
    .sort((a, b) => a.familyName.localeCompare(b.familyName, "he"))
    .sort((a, b) => holds(b) - holds(a));
}

// The families with a saved pick or leftover above 0 on any of their lines:
// what the list sorts first.
function familiesWithSavedStock(rows: PickProductLineRow[]): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.product_varieties) continue;
    if (Number(row.pallets_picked || 0) > 0 || Number(row.leftover_pallets || 0) > 0) {
      ids.add(row.product_varieties.family_id);
    }
  }
  return ids;
}

// One of the row's two numeric columns (נקטף / עודף), with the caption that
// replaces the column header once the row stops being a four-column grid.
//
// The wrapper is `w-24` at EVERY size and the input fills it, so in the wide
// layout this renders at exactly the width a bare `w-24` input did — the
// column header above still lines up, pixel for pixel, and the desktop
// screen is unchanged. In the narrow layout the wrapper stacks its caption
// above the field.
//
// The caption is `aria-hidden` and the input keeps its own `aria-label`.
// Assistive tech is already told "משטחים שנקטפו — <variety>", which names the
// column AND the row; announcing a bare "נקטף" on top of that would be a
// second, vaguer name for the same field. The caption exists for the eye
// only, which is the sense that lost the information when the header hid.
function NumberCell({
  caption,
  ariaLabel,
  value,
  disabled,
  onChange,
}: {
  caption: string;
  ariaLabel: string;
  value: string;
  disabled: boolean;
  onChange: (next: string) => void;
}) {
  // One decimal place, so half a pallet can be entered (decision D18,
  // migration 0117): limitToOneDecimal cuts anything finer as it is typed or
  // pasted, as on the customer's order screen.
  return (
    <div className="flex w-24 shrink-0 flex-col gap-1">
      <span aria-hidden className="text-[11px] font-medium text-ink-subtle @2xl:hidden">
        {caption}
      </span>
      <input
        type="number"
        min="0"
        step="0.1"
        inputMode="decimal"
        disabled={disabled}
        aria-label={ariaLabel}
        className={`${inputClassName} w-full`}
        value={value}
        onWheel={blockWheel}
        onChange={(event) => onChange(limitToOneDecimal(event.target.value))}
      />
    </div>
  );
}

// Whether a variety holds stock: a pick (נקטף) or a leftover (עודף) above 0,
// the same quantity test reviewFamilies applies below (a comment alone
// doesn't count). A carried-over leftover (migration 0050) is real supply the
// distributor can arrange from, exactly like a fresh pick, so a variety
// holding only leftover is not an empty one. Read from the draft, so it
// follows typing instead of waiting for a save.
function holdsStock(variety: Pick<PickFamilyVariety, "pallets" | "leftover">): boolean {
  return Number(variety.pallets || 0) > 0 || Number(variety.leftover || 0) > 0;
}

// One variety's row. Memoized, and given only primitives and the editor's
// stable `updateLine`: the editor re-renders on every keystroke, and every
// family's rows stay mounted (see the accordion note below), so without it
// each digit re-rendered every row of a grower's in-season list — hundreds —
// to change one. Exported for its test only.
export const PickVarietyRow = memo(function PickVarietyRow({
  locked,
  onUpdate,
  ...variety
}: PickFamilyVariety & {
  locked: boolean;
  onUpdate: (id: string, patch: Partial<DraftLine>) => void;
}) {
  // A row holding stock is highlighted in its family row's green (James,
  // 2026-12-07), so an opened family shows at a glance which of its
  // products hold stock — the family's green says only that one does.
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-3 last:border-b-0 ${
        holdsStock(variety) ? "bg-accent-soft" : ""
      }`}
    >
      {/* `w-full` in the narrow layout takes a whole flex
          line, which pushes the inputs down to their own
          row. Measured at 375px, sharing the line left this
          name 87px — and 32px at 320px, 28px on a 768px
          tablet — so a variety like "עגבניה אשכולות L"
          broke across three lines beside two full-width
          number boxes. The inputs don't shrink (they carry
          explicit widths), so the name was the only thing
          that could absorb a narrow container, and it
          absorbed all of it. At `@2xl` it goes back to
          sharing the line, which is where the column header
          above lines up. */}
      <p className="w-full min-w-0 text-sm font-medium text-ink @2xl:w-auto @2xl:flex-1">
        {variety.varietyName}
      </p>
      {/* The shared header above labels these two columns
          (נקטף/עודף) — this input carries its own
          aria-label too, so it's still identified on its
          own for anyone not reading the header visually. */}
      <NumberCell
        caption="נקטף"
        disabled={locked}
        ariaLabel={`משטחים שנקטפו — ${variety.varietyName}`}
        value={variety.pallets}
        onChange={(next) => onUpdate(variety.id, { pallets: next })}
      />
      {/* Carried forward from the grower's most recent prior
          line for this variety (bootstrap_grower_pick /
          sync_grower_picks, migration 0050) and
          independently editable — kept as its own number,
          not folded into "pallets", so a grower can see
          which pallets are fresh vs. carried over and can
          zero this out alone if it's gone bad. Counts as
          real arrangeable supply either way: the save floor
          (P0006) guards pallets + leftover combined, not
          either field alone. */}
      <NumberCell
        caption="עודף"
        disabled={locked}
        ariaLabel={`משטחי עודף — ${variety.varietyName}`}
        value={variety.leftover}
        onChange={(next) => onUpdate(variety.id, { leftover: next })}
      />
      {/* Wrapped in the same caption-spacer shape as
          NumberCell, even though this field has no caption
          of its own (its placeholder already says "הערה").
          Without the spacer, this was the only item in the
          row shorter than the NumberCells' caption+input
          stack, so `items-center` on the row centered it
          against them instead of lining up its top edge —
          it sat visibly lower than the two number boxes. */}
      <div className="flex w-40 flex-1 flex-col gap-1 @2xl:w-auto @2xl:flex-none">
        <span aria-hidden className="invisible text-[11px] font-medium @2xl:hidden">
          הערה
        </span>
        <input
          type="text"
          disabled={locked}
          placeholder="הערה"
          // The database's own limit on a comment (migration 0109): the box
          // stops at it, so nothing typed can be refused by the save.
          maxLength={MAX_COMMENT_LENGTH}
          aria-label={`הערה — ${variety.varietyName}`}
          className={`${inputClassName} w-full`}
          value={variety.comment}
          onChange={(event) => onUpdate(variety.id, { comment: event.target.value })}
        />
      </div>
    </li>
  );
});

// The one place both the grower's own picking screen and the
// distributor's Grower Inventory Status oversight screen edit a Daily
// Pick's lines — same fields, same rules (save_pick_lines accepts "the
// owning grower, or backoffice"), so one component covers both instead of
// two near-identical copies (R1).
//
// Cancel-by-construction (the task's explicit requirement): `draft` is
// local component state, re-seeded from the query only while the user is
// not mid-edit (see the effect below for what "mid-edit" means). Typing in
// a field only ever calls `setDraft`; nothing touches the server until
// Save. Cancel re-seeds from the query — there is no server call to undo,
// so there is nothing to get wrong.
export function PickLinesEditor({
  dailyPickId,
  pickStatus,
  onSaved,
  submitOnSave = false,
  sticky = false,
  readOnly = false,
  collapsible = true,
  searchable = false,
}: {
  dailyPickId: string;
  pickStatus: "draft" | "submitted" | "closed";
  // Pins the ActionBar to the bottom of the scroll area instead of leaving
  // it wherever the line table happens to end. GrowerPickDialog needs it
  // because that dialog is a fixed-height scroll area; the grower's own
  // full-page screen needs it for the same reason the customer's order
  // screen does, and now passes it too.
  //
  // It used to be false there, on the reasoning that "the page itself
  // scrolls, so a bar pinned partway down it would float over content
  // instead of sitting at the bottom of anything". Floating over content IS
  // what a sticky bar does, and it is the point: measured on a phone, the
  // save button sat at y=2168 of a 2228px document with only thirteen
  // varieties expanded — about three and a half screens below a correction
  // made at the top, with nothing on the way down to confirm the edit was
  // still pending. A bar that is in flow only ever reaches the viewport
  // when the user has already scrolled past everything.
  sticky?: boolean;
  // Forces the same locked-down rendering `pickStatus === "closed"` gets
  // (inputs disabled, no ActionBar), independent of the pick's own status.
  // The backoffice oversight screens use this once the sidebar's date
  // picker (lib/trading-day-view.tsx) has pinned a day other than the live
  // one — including the one date this pick's own status can't catch on its
  // own: pinning the SAME date the live day already has. That reads as
  // "pinned" (not live) by the picker's own rules, yet the pick underneath
  // is still genuinely open, so `pickStatus` alone would say it's editable
  // when it must not be through this screen right now.
  readOnly?: boolean;
  // Fired after a successful save, for hosts that show this editor over
  // other data derived from the same pick — the arrangement board mounts it
  // in a popup and has to re-read the day's supply once pallets change, and
  // the grower's own screen and "בשם מגדל" re-read the pick's status, which a
  // save with `submitOnSave` can change. Optional; this component still
  // refreshes its own query either way. Mirrors OrderLinesEditor's
  // `onSubmitted`.
  onSaved?: () => void;
  // The grower's own screen, and the distributor's "בשם מגדל": "שמור" is the
  // ONLY button, and it both saves and sends — confirming
  // PickConfirmationDialog saves the lines and then, if the pick is still a
  // draft, submits it (submit_pick). There used to be a separate "שלח ליקוט"
  // button, and a grower who only pressed "שמור" left their pick sitting in
  // draft without knowing it.
  //
  // Every host shows that confirmation; this prop decides only whether
  // confirming also sends. Off for the arrangement board's pencil, which only
  // saves. On for "בשם מגדל": without it that screen's distributor could edit a
  // grower's pick but never send it, and the grower's name there (green =
  // sent) could never turn green.
  //
  // "Sending" here is draft -> submitted, and no further. It never closes the
  // pick: closing is the arrangement board's truck icon, a later status
  // ('closed', migration 0062) that a save cannot reach — so a save that sends
  // a pick never lights the truck.
  submitOnSave?: boolean;
  // Whether each family can be collapsed behind a chevron. On for the
  // grower's own screen. Off in the backoffice's GrowerPickDialog (סידור's
  // pencil and בשם מגדל): there every family is always open and its header is
  // a plain label, so the office edits a grower's pick without opening
  // families one by one (owner's request, 2026-12-09).
  collapsible?: boolean;
  // A product search above the families, pinned to the top of the scroll
  // area. On in the backoffice's GrowerPickDialog (owner's request,
  // 2026-12-09), where every family is open and a grower's list is long.
  // It only narrows what is shown: a line edited and then searched out of
  // view keeps its edit, and "שמור" saves every line as before.
  searchable?: boolean;
}) {
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [saving, setSaving] = useState(false);
  // PickConfirmationDialog — what "שמור" opens; the save itself runs from its
  // confirm button.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [draft, setDraft] = useState<DraftLine[]>([]);
  // The lines this person has changed since the last save or discard — see
  // the re-seeding effect below.
  const editedIds = useRef<Set<string>>(new Set());
  // Collapsed by default on the grower's own screen, which can list a dozen
  // families. Unused when `collapsible` is off (the backoffice popup), where
  // every family is always open. Local UI state, not tied to
  // the draft/query: it survives a save or a refetch, only resetting when
  // this component itself unmounts (e.g. the oversight dialog closes).
  const [expandedFamilyIds, setExpandedFamilyIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");

  function toggleFamily(familyId: string) {
    setExpandedFamilyIds((current) => {
      const next = new Set(current);
      if (next.has(familyId)) {
        next.delete(familyId);
      } else {
        next.add(familyId);
      }
      return next;
    });
  }

  const linesOptions = growerQueries.pickLines(dailyPickId);
  const queryKey = linesOptions.queryKey;

  const linesQuery = useQuery(linesOptions);

  // Keeps the draft tracking the server without ever clobbering typing in
  // progress: every refetch re-seeds the lines this person has NOT edited and
  // keeps the ones they have (mergeServerLines). The pick can be open in two
  // places at once — the grower's own screen and the distributor's pencil —
  // and the whole draft used to freeze at the first keystroke, so each save
  // put back the other side's lines as they were when typing began.
  useEffect(() => {
    if (!linesQuery.data) return;
    const rows = linesQuery.data;
    setDraft((current) => mergeServerLines(current, rows, editedIds.current));
  }, [linesQuery.data]);

  // ONE call, one transaction (R4). This previously built an array of up to two
  // RPCs per changed line and awaited them with Promise.all — each its own
  // transaction, so a failure partway through (a dropped connection, or the
  // P0006 already-arranged floor rejecting one line) committed some lines and
  // not others, then reported a single error over a half-written table with no
  // indication of which edits had survived. save_pick_lines (migration 0039)
  // takes the lines it is sent and applies them all-or-nothing, so a rejected
  // save leaves the database exactly as it was.
  //
  // Only the lines edited here are sent (linesToSave), each with its full
  // state; the function still decides what actually changed by comparing
  // against the stored row, which is also what keeps its pick_updated
  // notification tied to a real quantity change instead of to whatever the
  // client believed had changed.
  // The visible pallet/comment text is already the draft, live as the grower
  // types — nothing there waits on the network. What DOES currently wait is
  // `dirty` (below), which is derived by comparing the draft against
  // `linesQuery.data`: until the round trip lands and this cache refetches,
  // the ActionBar keeps showing "unsaved changes" even though Save was
  // already clicked. Patching the cache here with the draft's own values
  // resolves that the instant Save is pressed; a rejection rolls it back,
  // which reinstates `dirty` and re-enables Save/Discard exactly as if the
  // click had never landed.
  const saveOptimistic = optimisticUpdate<PickProductLineRow[], void>(
    queryClient,
    queryKey,
    (rows) => {
      if (!rows) return rows;
      const draftById = new Map(draft.map((line) => [line.id, line]));
      return rows.map((row) => {
        const line = draftById.get(row.id);
        return line
          ? {
              ...row,
              // The numbers save_pick_lines is about to store (toSavedLines).
              pallets_picked: Number(line.pallets || 0),
              leftover_pallets: Number(line.leftover || 0),
              comment: line.comment || null,
            }
          : row;
      });
    },
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const input = savePickLinesInputSchema.parse({
        dailyPickId,
        // Only the lines changed here (linesToSave): a line nobody here
        // touched is never rewritten, whatever happened to it meanwhile.
        lines: linesToSave(draft, editedIds.current),
      });
      const { error } = await supabase.rpc("save_pick_lines", toSavePickLinesRpcArgs(input));
      if (error) throw error;
      if (!submitOnSave) return { submitError: null };
      // `submitOnSave`'s second step, only now that the lines have committed —
      // see submitPickIfStillDraft for why it re-reads the status, and why it
      // never throws: the lines ARE saved by this point, and a throw would send
      // this mutation down onError, which rolls the line cache back and shows
      // "השמירה נכשלה" over numbers that did in fact save. (Shared with the
      // "בשם מגדל" picking upload, which sends a pick the same way.)
      const submit = await submitPickIfStillDraft(supabase, dailyPickId);
      return { submitError: submit.status === "failed" ? submit.error : null };
    },
    onMutate: saveOptimistic.onMutate,
    onSuccess: ({ submitError }) => {
      if (submitError) {
        // Save stays clickable on a draft pick (see `canSaveUnchanged`
        // below), so pressing it again is a real retry: the lines re-save
        // unchanged and the submit is attempted again.
        showToast(
          `השורות נשמרו, אך שליחת הליקוט נכשלה: ${errorMessage(submitError)}. לחץ שמירה שוב כדי לשלוח.`,
          "error",
        );
      } else {
        showToast(submitOnSave ? "הליקוט נשמר ונשלח." : "השורות נשמרו.", "success");
      }
      // The draft now matches the server, so nothing is "edited" any more —
      // the refetch below re-seeds every line, including the ones just saved.
      editedIds.current = new Set();
      void queryClient.invalidateQueries({ queryKey });
      // Also how the grower's screen learns the pick's status just changed
      // to "נשלח" — it refetches the pick when told a save landed.
      onSaved?.();
    },
    onError: mergeOnError(saveOptimistic.onError, (error: { message?: string }) => {
      showToast(`השמירה נכשלה: ${errorMessage(error)}`, "error");
    }),
  });

  // Stable (it touches only a ref and a state setter), so the memoized
  // PickVarietyRow re-renders only when its own values change.
  const updateLine = useCallback((id: string, patch: Partial<DraftLine>) => {
    editedIds.current.add(id);
    setDraft((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  }, []);

  const families = useMemo(
    () => groupDraftByFamily(linesQuery.data ?? [], draft),
    [linesQuery.data, draft],
  );

  // The families on screen: all of them, or those the search matches. As in
  // the products grid's search (filterMatrixRows), a product matches by its
  // own name or its family's; a family whose name matches shows all its
  // products, any other only the matching ones.
  const shownFamilies = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase("he");
    if (!needle) return families;
    const matches = (text: string) => text.toLocaleLowerCase("he").includes(needle);
    return families
      .map((family) =>
        matches(family.familyName)
          ? family
          : {
              ...family,
              varieties: family.varieties.filter((variety) => matches(variety.varietyName)),
            },
      )
      .filter((family) => family.varieties.length > 0);
  }, [families, search]);

  // What PickConfirmationDialog lists: the same draft, same grouping, as
  // numbers rather than input text ("8.00" from Postgres and a typed "8" both
  // show as 8), keeping only lines with a quantity or a comment — see the
  // dialog's own comment for why the empty ones are left out.
  const reviewFamilies = useMemo<PickReviewFamily[]>(
    () =>
      families
        .map((family) => ({
          familyId: family.familyId,
          familyName: family.familyName,
          imageUrl: family.imageUrl,
          varieties: family.varieties
            .map((variety) => ({
              id: variety.id,
              varietyName: variety.varietyName,
              pallets: Number(variety.pallets || 0),
              leftover: Number(variety.leftover || 0),
              comment: variety.comment.trim(),
            }))
            .filter((variety) => variety.pallets > 0 || variety.leftover > 0 || variety.comment !== ""),
        }))
        .filter((family) => family.varieties.length > 0),
    [families],
  );

  // The lines with no unsaved edits — what "בטל שינויים" puts back, and what
  // the draft is measured against to decide whether either button has
  // anything to do.
  const baselineLines = toDraftLines(linesQuery.data ?? []);
  const dirty = hasChanges(toSavedLines(draft), toSavedLines(baselineLines));

  function handleDiscard() {
    // Puts the fields back to what's stored, and nothing else — there is no
    // read-only mode for this button to drop into any more.
    setDraft(baselineLines);
    editedIds.current = new Set();
  }

  function handleSave() {
    setSaving(true);
    saveMutation.mutate(undefined, {
      onSettled: () => {
        setSaving(false);
        // Closed on failure too, not only on success. Toasts render below
        // the browser's top layer, where a modal <dialog> lives, so an error
        // raised with the popup still open would sit behind its dimmed
        // backdrop, unreadable. A failed save (e.g. P0006, a number below
        // what's already arranged) also means the grower has to go back and
        // edit, which is where closing puts them.
        setConfirmOpen(false);
      },
    });
  }

  // "שמור" opens the review (PickConfirmationDialog), except on a pick with
  // nothing in it: no line with a pick, a leftover or a comment. Its review
  // had nothing to list but "לא הוזנו כמויות", so the pick is saved at once
  // (owner's request, 2026-12-18, as for an empty order). Where "שמור" also
  // sends (`submitOnSave`), that sends the empty pick, which is how a grower
  // reports nothing today; on a draft pick that takes one press even with
  // nothing edited (`canSaveUnchanged`). The bar's "שומר…" shows the save
  // under way, and its toast that it landed.
  function handleSavePress() {
    if (reviewFamilies.length === 0) {
      handleSave();
      return;
    }
    setConfirmOpen(true);
  }

  const locked = pickStatus === "closed" || readOnly;

  if (linesQuery.isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  // "This grower has no in-season products" is a real, actionable state
  // (someone has to fix their product list) — so it must not double as the
  // display for a failed fetch, which needs a retry instead.
  if (linesQuery.isError && linesQuery.data === undefined) {
    return (
      <QueryError
        what="שורות הליקוט"
        onRetry={() => void linesQuery.refetch()}
        retrying={linesQuery.isFetching}
      />
    );
  }

  if (!linesQuery.data || linesQuery.data.length === 0) {
    return <p className="text-sm text-ink-muted">אין מוצרים בעונה עבור מגדל זה.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      {searchable && (
        // Pinned under the popup's header while the families scroll: the
        // popup's body is the scroll area, and its top padding (py-5) is
        // pulled in so the box sits flush against the header, on a white
        // band that hides the rows passing beneath it.
        <div className="sticky -top-5 z-10 -mx-6 -mt-5 -mb-1 bg-surface px-6 pt-5 pb-3">
          <SearchBox
            value={search}
            onChange={setSearch}
            label="חיפוש מוצר"
            placeholder="חיפוש מוצר…"
            // In a popup, Esc also closes the popup — and an unsaved pick
            // with it. While the box holds text, Esc only empties it: the
            // keydown's default is cancelled, which is what stops the
            // dialog closing, and the box is emptied here instead (SearchBox
            // leaves a cancelled Esc alone). On an empty box Esc closes the
            // popup as usual.
            inputProps={{
              onKeyDown: (event) => {
                if (event.key === "Escape" && search !== "") {
                  event.preventDefault();
                  setSearch("");
                }
              },
            }}
          />
        </div>
      )}
      {shownFamilies.length === 0 && (
        <p className="py-6 text-center text-sm text-ink-muted">
          <span>אין מוצרים שתואמים לחיפוש.</span>
        </p>
      )}
      <div className="flex flex-col gap-3">
        {shownFamilies.map((family) => {
          const expanded = !collapsible || expandedFamilyIds.has(family.familyId);
          // Whether any variety in this family holds stock (holdsStock above:
          // a pick or a leftover). Its row is then highlighted green, so
          // anyone scrolling a long list can see which families hold stock
          // without opening each one — the same highlight, for the same
          // reason, as OrderProductList's `hasOrdered`. A highlight rather
          // than a count (James, 2026-12-06): the count chip it replaced said
          // how many, which nobody needed. The green background only: the
          // accent bar it first carried along its edge, borrowed from a sent
          // row on בשם מגדל / בשם לקוח, came off at James's request
          // (2026-12-07).
          const hasStock = family.varieties.some(holdsStock);
          const familyLabel = (
            <>
              <ProductThumbnail imageUrl={family.imageUrl} size="sm" />
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                {family.familyName}
              </p>
            </>
          );
          return (
            <div
              key={family.familyId}
              // `@container`: the variety rows below switch between a
              // four-column grid and a stacked layout based on THIS card's
              // width, not the viewport's. They are not the same number.
              // The viewport gains a 256px sidebar at `md`, so a 768px
              // screen gives this card 448px while a 767px one gives it 727
              // — the content column gets narrower as the window gets wider,
              // and doesn't recover until ~1040px. A viewport breakpoint
              // cannot see that: `sm:` (640px) put the four-column layout on
              // a 448px card and squeezed the variety name to 28px, which
              // was worse on a tablet than on a phone. The same editor also
              // mounts inside GrowerPickDialog, where the viewport says
              // nothing at all about the space available.
              className="@container overflow-hidden rounded-xl bg-surface shadow-card ring-1 ring-inset ring-border/70"
            >
              {collapsible ? (
                <button
                  type="button"
                  onClick={() => toggleFamily(family.familyId)}
                  aria-expanded={expanded}
                  className={`group flex w-full items-center gap-2.5 px-4 py-3 text-start transition-colors duration-200 ${
                    hasStock ? "bg-accent-soft" : "bg-surface-muted/50 hover:bg-surface-muted"
                  } ${expanded ? "border-b border-border/70" : ""}`}
                >
                  <Icon
                    name="chevronDown"
                    className={`h-4 w-4 shrink-0 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
                      expanded ? "rotate-180 text-accent" : "text-ink-muted group-hover:text-accent"
                    }`}
                  />
                  {familyLabel}
                </button>
              ) : (
                // Always open: a plain header, nothing to press.
                <div
                  className={`flex w-full items-center gap-2.5 border-b border-border/70 px-4 py-3 ${
                    hasStock ? "bg-accent-soft" : "bg-surface-muted/50"
                  }`}
                >
                  {familyLabel}
                </div>
              )}
              {/* Height-animated rather than mounted/unmounted (globals.css
                  `.accordion-panel`), and `inert` while collapsed so a closed
                  family's inputs stay out of the tab order — same pattern as
                  the arrangement board's grower rows (grower-supply-column.tsx). */}
              <div className="accordion-panel" data-open={expanded}>
                <div>
                  {/* Column header, per family rather than once for the
                      whole list: a header above the list can scroll out of
                      view long before a family further down gets opened,
                      leaving that family's own numbers unlabeled. Living
                      inside the panel it opens with means it's always right
                      there when the columns it names actually appear.
                      Reuses each row's own widths (w-24/w-24/w-40) so the
                      labels line up with their inputs.

                      Shown at exactly the size the row below IS a
                      four-column grid (`@2xl` = a 672px card — the row needs
                      96+96+160 of controls plus 36 of gaps, so anything
                      narrower leaves no readable name column and the row
                      stacks instead). That is now one condition expressed
                      once, rather than a header breakpoint guessing at a row
                      layout it could drift from.

                      It used to be `sm:flex`, and below 640px it simply
                      vanished with nothing in its place — which left a
                      grower on a phone looking at two identical unlabeled
                      number boxes per variety with no way to tell picked
                      from leftover. In the stacked layout the two numbers
                      now carry their own captions instead; see NumberCell. */}
                  <div className="hidden items-center gap-3 border-b border-border/60 px-4 py-1.5 text-xs font-medium text-ink-subtle @2xl:flex">
                    <span className="min-w-0 flex-1" />
                    <span className="w-24 text-center">נקטף</span>
                    <span className="w-24 text-center">עודף</span>
                    <span className="w-40 flex-1 @2xl:flex-none" />
                  </div>
                  <ul inert={!expanded}>
                    {family.varieties.map((variety) => (
                      <PickVarietyRow
                        key={variety.id}
                        {...variety}
                        locked={locked}
                        onUpdate={updateLine}
                      />
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!locked && (
        <ActionBar
          saving={saving}
          dirty={dirty}
          // A draft pick still has to be SENT even when every number on it is
          // already saved — e.g. one saved before "שמור" also sent, or one
          // whose carried-over leftover is already right. Once it's
          // submitted, a save with nothing changed would do nothing, so the
          // usual dirty rule applies again.
          canSaveUnchanged={submitOnSave && pickStatus === "draft"}
          sticky={sticky}
          onDiscard={handleDiscard}
          onSave={handleSavePress}
        />
      )}

      {/* On the backoffice hosts this opens on top of GrowerPickDialog — a
          dialog inside a dialog. Dismissing it ("חזרה לעריכה", ×, Escape)
          must leave the editor popup underneath open with the edits still in
          it, which is what Dialog's own-event check (ui/dialog.tsx) is for. */}
      {!locked && (
        <PickConfirmationDialog
          open={confirmOpen}
          families={reviewFamilies}
          sends={submitOnSave}
          confirming={saving}
          onClose={() => setConfirmOpen(false)}
          onConfirm={handleSave}
        />
      )}
    </div>
  );
}
