import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ProductThumbnail } from "@/components/ui/product-thumbnail";
import { formatVarietyName } from "@/lib/variety-label";

import { formatPrice, type FamilyGroup } from "./catalog-grouping";

// The submission confirmation step (task requirement, not a separate
// screen): a review of exactly what's about to be submitted, built from
// the same family groups the main order screen renders — just grouped
// from the nonzero-quantity subset of the draft instead of the whole
// catalog. See catalog-grouping.ts's header comment.
//
// It looks like the grower's PickConfirmationDialog on purpose: both are the
// same "read it over before it goes" moment, and someone who uses both
// shouldn't have to learn two layouts. So: the same family cards (tinted
// header with the family photo and name, the varieties divided underneath),
// the same scroll area, the same buttons. Only what each row says differs,
// because an order and a pick carry different numbers. The card classes are
// copied from that file rather than shared, so if you change how one of the
// two looks, change the other too (components/grower/pick-confirmation-dialog.tsx).
export function SubmissionConfirmationDialog({
  open,
  families,
  confirming,
  onClose,
  onConfirm,
  orderComment,
}: {
  open: boolean;
  families: FamilyGroup[];
  confirming: boolean;
  onClose: () => void;
  onConfirm: () => void;
  // The comment on the whole order (migration 0093), shown with the lines it
  // goes out with. Omitted when there is none.
  orderComment?: string | undefined;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="אישור הזמנה">
      <div className="flex flex-col gap-4">
        {/* OrderLinesEditor sends an empty order without opening this review
            (its handleSave). This text is for an order that empties while
            the review is open: a live update can still reset the lines the
            person didn't edit. */}
        {families.length === 0 ? (
          <p className="text-sm text-ink-muted">ההזמנה ריקה — לא נבחרו כמויות.</p>
        ) : (
          // Its own scroll area, so the buttons below stay on screen however
          // long the order is. Sized and stacked exactly as in
          // PickConfirmationDialog, whose comment explains each part: `55dvh`
          // to fit inside the dialog's own 85dvh cap on a phone, the 4px
          // padding (offset by the negative margin) so the cards' shadow isn't
          // clipped at the edges, and `space-y` rather than `flex flex-col
          // gap` so a card can't be squashed to fit — the list scrolls instead.
          <div className="-m-1 max-h-[55dvh] space-y-3 overflow-y-auto p-1">
            {families.map((family) => (
              <section
                key={family.familyId}
                className="overflow-hidden rounded-xl bg-surface shadow-card ring-1 ring-inset ring-border/70"
              >
                <div className="flex items-center gap-2.5 border-b border-border/70 bg-surface-muted/50 px-4 py-3">
                  <ProductThumbnail imageUrl={family.imageUrl} size="sm" />
                  <h3 className="min-w-0 flex-1 break-words text-sm font-semibold text-ink">
                    {family.familyName}
                  </h3>
                </div>
                <ul>
                  {family.varieties.map((variety) => (
                    <li
                      key={variety.variety_id}
                      // Three columns (owner's request, 2026-12-09): the name,
                      // the price in the middle of the line, the quantity at
                      // the end. The two outer columns share what is left
                      // equally, so the price sits in the exact centre
                      // whatever the name's length; `minmax(0, …)` lets a long
                      // name wrap inside its column instead of pushing the
                      // others out.
                      className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 border-b border-border/60 px-4 py-3 last:border-b-0"
                    >
                      {/* Wraps rather than truncating: someone checking an
                          order needs the whole name, as two sizes of one
                          variety differ only at the end of it. */}
                      <span className="break-words text-sm font-medium text-ink">
                        {formatVarietyName(variety.variety_name, variety.sizes)}
                        {!variety.is_orderable && (
                          <span className="ms-2 text-xs text-danger">(אזל מהמלאי)</span>
                        )}
                      </span>
                      {/* The price and the quantity are what is being agreed
                          to, so they are the line's strongest type. An empty
                          middle cell when the line has no price keeps the
                          quantity in its column. */}
                      <span className="text-center text-base font-semibold tabular-nums text-ink">
                        {formatPrice(variety) ?? ""}
                      </span>
                      {/* A bold number with its label beside it. The space
                          between the two spans is a real text node, so it
                          reads "12 משטחים", not "12משטחים". */}
                      <span className="justify-self-end whitespace-nowrap text-sm">
                        <span className="text-lg font-bold tabular-nums text-ink">
                          {variety.pallets_ordered}
                        </span>{" "}
                        <span className="text-sm font-medium text-ink-muted">משטחים</span>
                      </span>
                      {/* The line's comment goes out with it, so it is read
                          over with it too — as in the pick dialog. Across all
                          three columns, on a line of its own under them. */}
                      {variety.comment && (
                        <p className="col-span-3 break-words text-xs text-ink-muted">
                          הערה: {variety.comment}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {orderComment && (
          <p className="rounded-md bg-surface-muted px-3 py-2 text-sm text-ink ring-1 ring-inset ring-border">
            הערה כללית: {orderComment}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={confirming}>
            חזרה לעריכה
          </Button>
          <Button type="button" onClick={onConfirm} disabled={confirming}>
            {confirming ? "שולח…" : "שלח הזמנה"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
