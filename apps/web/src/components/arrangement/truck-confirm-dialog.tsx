import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

import type { GrowerSupply } from "./board-data";

// Asked before the truck on a grower's row does anything (owner's request,
// 2026-12-09). The truck used to act on the first click, and closing a pick
// is not a quiet change: when something has been arranged from it, closing
// sends the grower and the transporter their messages (migration 0081). One
// dialog for both directions, worded for the one the click would take.
export function TruckConfirmDialog({
  grower,
  pending,
  onClose,
  onConfirm,
}: {
  // The grower whose truck was pressed; null = closed.
  grower: GrowerSupply | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (grower: GrowerSupply) => void;
}) {
  const reopening = grower?.status === "closed";
  return (
    <Dialog
      open={grower !== null}
      onClose={onClose}
      title={reopening ? "החזרת הליקוט למצב הקודם" : "סגירת ליקוט"}
    >
      <p className="mb-4 text-sm">
        {reopening
          ? `להחזיר את הליקוט של ${grower?.growerName ?? ""} למצב הקודם?`
          : `לסגור את הליקוט של ${grower?.growerName ?? ""}? אם סודר ממנו משהו, תישלח הודעת הסידור למגדל ולמוביל.`}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          ביטול
        </Button>
        <Button onClick={() => grower && onConfirm(grower)} disabled={pending}>
          {reopening ? "החזר" : "סגור ליקוט"}
        </Button>
      </div>
    </Dialog>
  );
}
