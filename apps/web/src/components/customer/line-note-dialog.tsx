import { MAX_COMMENT_LENGTH } from "@ori/shared/limits";
import { useEffect, useId, useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";

import { composeLineNote, splitLineNote } from "./line-note";
import { PREFERRED_GROWER_LABEL } from "./preferred-grower";

// One popup for a product line's comment and its "מגדל מועדף" (client's
// request, 2026-12-16: "can the comment and grower selection be in the same
// popup?"). It replaced two: CommentPopup for the line's comment and
// PreferredGrowerDialog for the grower, each behind its own icon on the row.
//
// The grower is still kept as words in the comment ("מגדל מועדף: <name>",
// preferred-grower.ts), so the popup splits the comment in two when it opens
// — the customer's own words in the box, the preference as the chosen radio —
// and joins them again on "אישור" (line-note.ts). The preference never shows
// inside the box as well, where it could be typed over and disagree with the
// radio below it.
//
// "אישור" writes into the caller's draft only, as both popups did: the server
// hears of it when the whole order is sent.
export function LineNoteDialog({
  open,
  varietyName,
  comment,
  growers,
  hasQuantity,
  onClose,
  onConfirm,
}: {
  open: boolean;
  // Which product the note is for, shown at the top: the popup covers the
  // row it was opened from.
  varietyName: string;
  // The line's whole comment as it stands in the draft.
  comment: string;
  // Today's growers for this product when it has two or more, which is when
  // the order may name one; empty, the popup is the comment box alone.
  growers: readonly string[];
  // A line's comment is saved only with a quantity (submit_order skips a
  // line of 0 pallets), so without one the popup says so.
  hasQuantity: boolean;
  onClose: () => void;
  onConfirm: (comment: string) => void;
}) {
  const choosesGrower = growers.length > 0;
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<string | null | undefined>(null);
  const groupName = useId();

  // Back to what the comment says every time it opens. `comment` is a plain
  // string, so a refetch bringing the same growers does not reset an edit in
  // progress.
  useEffect(() => {
    if (!open) return;
    const split = splitLineNote(comment, growers);
    setText(split.text);
    setChoice(split.choice);
    // `growers` is left out on purpose: a new array with the same names on
    // every render of the host would reset the popup while it is being used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, comment]);

  const next = composeLineNote(comment, growers, text, choice);
  const tooLong = next.length > MAX_COMMENT_LENGTH;

  const options: Array<{ value: string | null; label: string }> = [
    { value: null, label: "ללא העדפה" },
    ...growers.map((name) => ({ value: name, label: name })),
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={choosesGrower ? `הערה ו${PREFERRED_GROWER_LABEL}` : "הערה"}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm font-medium text-ink">{varietyName}</p>
        <input
          className={`${inputClassName} w-full`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="הוסף הערה…"
          aria-label="הערה"
          maxLength={MAX_COMMENT_LENGTH}
          // Not with the grower list under it: on a phone the keyboard it
          // opens would cover the list, which is half of what the popup is for.
          autoFocus={!choosesGrower}
        />
        {choosesGrower && (
          // A plain fieldset, not a flex one: a legend inside a flex fieldset
          // is laid out differently from browser to browser.
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink">{PREFERRED_GROWER_LABEL}</legend>
            {/* Real radio buttons, each row the whole label, tinted when
                chosen: arrow keys move the choice, and the tap target is the
                row and not the 16px dot. */}
            <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-lg bg-surface-muted/60 p-2 ring-1 ring-inset ring-border">
              {options.map((option) => {
                const checked = choice === option.value;
                return (
                  <label
                    key={option.value ?? ""}
                    className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                      checked
                        ? "bg-accent-soft font-medium text-accent"
                        : "text-ink hover:bg-surface"
                    }`}
                  >
                    <input
                      type="radio"
                      name={groupName}
                      checked={checked}
                      onChange={() => setChoice(option.value)}
                    />
                    <span className="min-w-0 break-words">{option.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        {tooLong ? (
          <p className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2.5 text-xs text-danger ring-1 ring-inset ring-danger/20">
            <Icon name="alertCircle" className="h-4 w-4 shrink-0" />
            <span>{`ההערה ארוכה מדי יחד עם שם המגדל — עד ${MAX_COMMENT_LENGTH} תווים.`}</span>
          </p>
        ) : (
          !hasQuantity && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-xs text-warning ring-1 ring-inset ring-warning/20">
              <Icon name="alertCircle" className="h-4 w-4 shrink-0" />
              <span>
                {choosesGrower
                  ? "ההערה וההעדפה נשמרות רק יחד עם כמות — יש להזין כמות למוצר הזה."
                  : "ההערה נשמרת רק יחד עם כמות — יש להזין כמות למוצר הזה."}
              </span>
            </p>
          )
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            ביטול
          </Button>
          <Button
            type="button"
            disabled={tooLong}
            onClick={() => {
              onConfirm(next);
              onClose();
            }}
          >
            אישור
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
