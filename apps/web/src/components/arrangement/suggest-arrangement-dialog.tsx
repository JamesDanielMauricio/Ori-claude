import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";

import type { FamilyToSuggest } from "./matrix-data";

/**
 * What "הצע סידור" is asking, if anything (user, 2026-12-19):
 *
 *   needs-search  nothing is searched for: the suggestion runs on the
 *                 products a search leaves on screen, never on the whole day
 *   confirm       the products it will propose for (productsToSuggest), to
 *                 approve before anything is proposed
 */
export type SuggestAsk =
  { kind: "needs-search" } | { kind: "confirm"; search: string; families: FamilyToSuggest[] };

/**
 * Asked before "הצע סידור" proposes anything. One dialog for both questions;
 * closed while `ask` is null (the Dialog replays what it last showed while it
 * animates out).
 */
export function SuggestArrangementDialog({
  ask,
  onClose,
  onConfirm,
}: {
  ask: SuggestAsk | null;
  onClose: () => void;
  onConfirm: (varieties: ReadonlySet<string>) => void;
}) {
  const products = ask?.kind === "confirm" ? ask.families.flatMap((f) => f.products) : [];
  const title =
    ask?.kind !== "confirm"
      ? "הצע סידור"
      : products.length === 1
        ? "להציע סידור למוצר הזה?"
        : `להציע סידור ל-${products.length} המוצרים האלה?`;

  return (
    <Dialog open={ask !== null} onClose={onClose} title={title}>
      {ask?.kind === "confirm" ? (
        <>
          <p className="mb-4 flex items-center gap-2 text-sm text-ink-muted">
            <Icon name="search" className="h-4 w-4" />
            לפי החיפוש:
            <span className="rounded-md bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">
              {ask.search}
            </span>
          </p>
          <div className="mb-4 flex flex-col gap-4">
            {ask.families.map((family) => (
              <section key={family.familyName}>
                <h3 className="mb-2 flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold text-ink">{family.familyName}</span>
                  <span className="text-xs text-ink-muted">
                    {family.products.length === 1 ? "זן אחד" : `${family.products.length} זנים`}
                  </span>
                </h3>
                <ul className="grid grid-cols-2 gap-1.5">
                  {family.products.map((row) => (
                    <li
                      key={row.varietyId}
                      className="truncate rounded-md px-3 py-2 text-sm text-ink ring-1 ring-inset ring-border"
                    >
                      {row.varietyName}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <p className="mb-4 text-xs text-ink-muted">
            ההצעה תחושב רק למוצרים האלה. שום דבר לא נשמר עד ללחיצה על "שמור שינויים".
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              ביטול
            </Button>
            <Button onClick={() => onConfirm(new Set(products.map((row) => row.varietyId)))}>
              הצע סידור
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="mb-4 text-sm">
            התהליך עובד רק עם פילטר על מוצרים. נא להשתמש בשורת החיפוש כדי לצמצם את המוצרים המוצגים
            ואז ללחוץ שוב על הכפתור.
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>הבנתי</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
