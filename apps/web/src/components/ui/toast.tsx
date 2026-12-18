import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { useTopDialog } from "@/lib/open-dialogs";

import { Icon, type IconName } from "./icon";

type ToastVariant = "default" | "success" | "error";

interface ToastMessage {
  id: string;
  message: string;
  variant: ToastVariant;
  /** performance.now() when it was raised: see ToastItem. */
  shownAt: number;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

// How long a toast stays up. Named because the countdown bar's animation has
// to run for exactly this long — if the two drift apart, the bar either
// empties early or is cut off mid-sweep, which looks broken.
const TOAST_DURATION_MS = 4000;

// Filled semantic backgrounds, kept from the original: a toast appears over
// whatever screen the user was already reading, so it has to win on contrast
// immediately rather than blend into the page as a bordered white card would.
// The inset top highlight is the same trick the filled buttons use — it keeps
// a saturated block of color from reading as flat.
const VARIANT_CLASSES: Record<ToastVariant, string> = {
  default: "border-border-strong bg-surface text-ink",
  success:
    "border-accent-hover bg-accent text-accent-ink shadow-[inset_0_1px_0_0_rgb(255_255_255/0.18)]",
  error:
    "border-danger-hover bg-danger text-danger-ink shadow-[inset_0_1px_0_0_rgb(255_255_255/0.18)]",
};

// The countdown bar's own color, per variant — it has to sit on top of the
// toast's fill, so it can't just reuse the border token. On the filled
// variants it is the label's own ink, faded: white on the light theme's deep
// fills, near-black on the dark theme's bright ones.
const VARIANT_BAR_CLASSES: Record<ToastVariant, string> = {
  default: "bg-accent/55",
  success: "bg-accent-ink/45",
  error: "bg-danger-ink/45",
};

// A tinted disc behind the icon, so the glyph reads as a deliberate status
// mark rather than as punctuation floating next to the sentence.
const VARIANT_ICON_WRAP_CLASSES: Record<ToastVariant, string> = {
  default: "bg-accent-soft text-accent",
  success: "bg-accent-ink/20 text-accent-ink",
  error: "bg-danger-ink/20 text-danger-ink",
};

// An icon alongside the text so the outcome is legible before the sentence
// is read — and so success/failure isn't carried by color alone, which is
// the same reason the message itself always states what happened.
const VARIANT_ICONS: Record<ToastVariant, IconName> = {
  default: "infoCircle",
  success: "checkCircle",
  error: "alertCircle",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((message: string, variant: ToastVariant = "default") => {
    const id = crypto.randomUUID();
    const shownAt = performance.now();
    setToasts((current) => [...current, { id, message, variant, shownAt }]);
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, TOAST_DURATION_MS);
  }, []);

  // Memoized so a toast appearing/dismissing (which changes `toasts` state,
  // re-rendering this provider) doesn't hand every useToast() consumer
  // app-wide a new object reference — showToast itself never changes.
  const value = useMemo(() => ({ showToast }), [showToast]);

  // Where the stack mounts: inside the popup on top, if one is open. A modal
  // <dialog> is drawn in the browser's top layer, above any z-index, so a
  // stack left in the page sat under the popup's dimmed backdrop: a refused
  // save inside a popup could only be read after closing it. Inside the
  // popup, the stack is part of what the popup shows, and a screen reader
  // reaches it too (the page behind a modal is inert). This is the same move
  // ui/select.tsx makes for its dropdown list.
  const topDialog = useTopDialog();

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 &&
        createPortal(<ToastStack toasts={toasts} />, topDialog ?? document.body)}

      {/* Declared here rather than in globals.css because the keyframe exists
          only to serve the bar below, and keeping it adjacent is what stops
          the two from drifting apart. */}
      <style>{`@keyframes toast-countdown { from { transform: scaleX(1) } to { transform: scaleX(0) } }`}</style>
    </ToastContext.Provider>
  );
}

function ToastStack({ toasts }: { toasts: ToastMessage[] }) {
  const ref = useRef<HTMLDivElement>(null);

  // Also lifted into the top layer itself, as a `manual` popover, shown after
  // the popup it sits in, so it is drawn above it. Being inside the popup
  // already puts it above the backdrop; this is for the popup's own entrance
  // animation, whose transform would otherwise pin the stack to the popup's
  // box (and clip it) for that moment. A browser without popovers (Safari
  // before 17) ignores the attribute and shows the plain fixed stack, which
  // is still inside the popup. `manual`: it never closes on an outside click
  // and never closes anything else.
  useLayoutEffect(() => {
    const stack = ref.current;
    if (!stack || typeof stack.showPopover !== "function") return;
    if (!stack.matches(":popover-open")) stack.showPopover();
    return () => {
      if (stack.matches(":popover-open")) stack.hidePopover();
    };
  }, []);

  return (
    // `flex-col-reverse` so a second toast pushes the stack upward from the
    // bottom edge: new messages appear nearest the bottom where the eye
    // already is, instead of shoving the existing one down out of view.
    //
    // `top-auto`, `w-auto`, `overflow-visible` and `bg-transparent` undo the
    // browser's own popover styles (centred, shrink-wrapped, scrolling, filled
    // with the page color). The unconditional `flex` matters too: it beats
    // the browser's `display: none` for a popover that isn't shown, so the
    // stack is visible before showPopover() runs, and where it never can.
    <div
      ref={ref}
      popover="manual"
      className="pointer-events-none fixed inset-x-0 top-auto bottom-6 z-50 m-0 flex h-auto w-auto flex-col-reverse items-center gap-2 overflow-visible border-0 bg-transparent px-4 py-0"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

function ToastItem({ toast }: { toast: ToastMessage }) {
  // How long this toast has already been up, read once when it mounts. It
  // mounts again whenever the stack moves (a popup opens or closes while it
  // is showing), and that would replay its entrance and restart its
  // countdown bar, so the bar would run past the toast's real end. Starting
  // both animations this far in, with a negative delay, picks them up where
  // they were. Zero for a new toast.
  const [delay] = useState(() => `${-Math.round(performance.now() - toast.shownAt)}ms`);

  // No `pointer-events-auto`: a toast has nothing to click, and taps go
  // through it to whatever is underneath. Over a popup that matters: on a
  // phone a tall popup's buttons reach the bottom of the screen, and a
  // refusal toast covering שמור would swallow the second try for 4 seconds.
  return (
    <div
      role="status"
      className={`animate-toast-in relative flex w-full max-w-md items-center gap-3 overflow-hidden rounded-lg border py-3 pe-4 ps-3 text-sm font-medium shadow-overlay ${VARIANT_CLASSES[toast.variant]}`}
      style={{ animationDelay: delay }}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${VARIANT_ICON_WRAP_CLASSES[toast.variant]}`}
      >
        <Icon name={VARIANT_ICONS[toast.variant]} className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">{toast.message}</span>

      {/* A depleting bar along the bottom edge showing the remaining
          dwell time, so the toast's disappearance is predicted rather
          than sudden. It animates `transform: scaleX()` from a keyframe
          declared inline — the duration has to match TOAST_DURATION_MS,
          and the compositor handles scaleX without repainting. The
          inline style is the one honest way to bind a CSS duration to a
          JS constant; a Tailwind class would hardcode it twice. */}
      <span
        aria-hidden
        className={`absolute inset-x-0 bottom-0 h-0.5 origin-right ${VARIANT_BAR_CLASSES[toast.variant]}`}
        style={{ animation: `toast-countdown ${TOAST_DURATION_MS}ms linear ${delay} forwards` }}
      />
    </div>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}
