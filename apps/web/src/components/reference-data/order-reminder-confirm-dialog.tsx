import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

// The question asked before a reminder goes out: a customer's order reminder
// (the סידור board and בשם לקוח) and a grower's pick reminder (בשם מגדל).
//
// It asks first because a reminder is a real WhatsApp message and cannot be
// taken back. The grower's bell sent on the first click until the preview test
// of 10 December 2026 noticed it; now it asks the same way. It lists nobody:
// Bubble's board does not, and James chose the same for בשם לקוח (2026-11-17).
// The server decides who receives it — the customer's or grower's WhatsApp
// group, otherwise each person with a usable phone.
//
// שלח hands the target to `onConfirm` — once per opening — and closes the box
// at once; the caller's bell shows the send in progress, and the result
// arrives as a toast.
function ReminderConfirmDialog<T extends object>({
  target,
  question,
  onClose,
  onConfirm,
}: {
  // What to remind about; null keeps the box closed.
  target: T | null;
  question: (target: T) => string;
  onClose: () => void;
  onConfirm: (target: T) => void;
}) {
  // The opening whose שלח was already pressed. While the box fades out it keeps
  // showing its last content (see Dialog), and שלח keeps the keyboard focus, so
  // a quick second Enter or Space would run the handler again with the same
  // target and send a second WhatsApp message. (A second mouse click cannot:
  // the closing box ignores the pointer.) Every screen builds a new target
  // object on every bell press, so a fresh opening is never blocked.
  const confirmedFor = useRef<T | null>(null);

  return (
    <Dialog open={target !== null} onClose={onClose} title="שליחת תזכורת">
      <p className="mb-4 text-sm">{target ? question(target) : ""}</p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          ביטול
        </Button>
        <Button
          onClick={() => {
            if (!target || confirmedFor.current === target) return;
            confirmedFor.current = target;
            onConfirm(target);
            onClose();
          }}
        >
          שלח
        </Button>
      </div>
    </Dialog>
  );
}

export function OrderReminderConfirmDialog({
  target,
  onClose,
  onConfirm,
}: {
  // The order to remind about and the name the question shows.
  target: { dailyOrderId: string; customerName: string } | null;
  onClose: () => void;
  onConfirm: (dailyOrderId: string) => void;
}) {
  return (
    <ReminderConfirmDialog
      target={target}
      question={(order) => `לשלוח ל${order.customerName} תזכורת לשלוח הזמנה?`}
      onClose={onClose}
      onConfirm={(order) => onConfirm(order.dailyOrderId)}
    />
  );
}

export function PickReminderConfirmDialog({
  target,
  onClose,
  onConfirm,
}: {
  // The pick to remind about and the grower's name the question shows.
  target: { dailyPickId: string; growerName: string } | null;
  onClose: () => void;
  onConfirm: (dailyPickId: string) => void;
}) {
  return (
    <ReminderConfirmDialog
      target={target}
      question={(pick) => `לשלוח ל${pick.growerName} תזכורת לעדכן את הליקוט?`}
      onClose={onClose}
      onConfirm={(pick) => onConfirm(pick.dailyPickId)}
    />
  );
}
