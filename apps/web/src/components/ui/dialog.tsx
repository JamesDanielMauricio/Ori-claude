import {
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";

import { markDialogOpen } from "@/lib/open-dialogs";
import { useExitAnimation } from "@/lib/use-exit-animation";

import { Icon } from "./icon";

// Built on the native <dialog> element rather than a hand-rolled overlay:
// focus trapping, Escape-to-close, and the ::backdrop are all native
// browser behavior, not something we have to reimplement or keep in sync
// with RTL manually. (The open/close animation and the backdrop blur are
// styled in globals.css, which is where anything that has to target
// `dialog[open]::backdrop` has to live — a pseudo-element can't be reached
// from a className here.)
// Width steps. `md` is the original max-w-lg every existing caller was
// written against, so it stays the default and nothing they render moves.
// `lg` exists for the arrangement board's order popup, which mounts the same
// catalog editor the full-page order screen does — at 32rem its price/pallet/
// comment row wraps into a column and stops being scannable.
const SIZE_CLASSES = {
  md: "max-w-lg",
  lg: "max-w-3xl",
} as const;

export function Dialog({
  open,
  onClose,
  title,
  size = "md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: keyof typeof SIZE_CLASSES;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // The heading IS the dialog's accessible name — without this link the
  // modal is announced as an unnamed dialog, and nothing on the page can
  // address it by what it says it is (a test included).
  const titleId = useId();

  // `open` turning false no longer closes the dialog outright: it stays up,
  // marked `data-closing`, while globals.css plays its exit, and only then
  // is it really closed — see lib/use-exit-animation.ts.
  const { present, closing } = useExitAnimation(open, ref);

  // What the dialog was showing the last time it was open, replayed while it
  // animates out. Most callers close a dialog by clearing the very state it
  // displays (`open={pickId !== null}`, then `setPickId(null)`), so without
  // this the content would blank out — or drop to a loading state, or the
  // delete confirmation lose the name it was asking about — halfway through
  // the fade. Updated after each commit, so it only ever holds content that
  // actually made it to the screen.
  const lastShown = useRef({ title, children });
  useLayoutEffect(() => {
    if (open) lastShown.current = { title, children };
  });
  const shown = closing ? lastShown.current : { title, children };

  // A layout effect, so showModal()/close() land before the browser paints.
  // The render that ends the exit animation also removes `data-closing`, and
  // an ordinary effect could let one frame through in between: a still-open
  // dialog that has just lost its exit animation, and so starts its entrance
  // over again.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (present && !element.open) {
      element.showModal();
    } else if (!present && element.open) {
      element.close();
    }
  }, [present]);

  // Tells the toasts which popup is on top, so they mount inside it and show
  // above its backdrop (lib/open-dialogs.ts). Keyed on `open`, not `present`:
  // a closing popup stops hosting them as soon as it starts to fade. Declared
  // after the effect above, so showModal() has already run when it does.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!open || !element) return;
    return markDialogOpen(element);
  }, [open]);

  // Escape. Left alone, the browser closes the dialog on the spot, skipping
  // the exit animation. Cancelling that and asking the caller to close
  // instead routes Escape through the same animated path as the × button.
  //
  // Chrome only lets a page cancel this if the user has clicked or typed
  // since the last time it did (so a page can't trap you in a dialog). When
  // it refuses, preventDefault() does nothing, the dialog closes
  // instantly, and the native `close` event below still tells the caller —
  // it just goes without the animation.
  //
  // Both this and handleClose below act only on the dialog's OWN event
  // (`target === currentTarget`). React propagates every event except
  // onScroll up the component tree — through portals too — so when one
  // Dialog is rendered inside another's content (a confirmation opened from a
  // popup's Save, a comment popup inside an order popup), the inner dialog's
  // cancel/close reached the outer dialog's handlers as well, and dismissing
  // the inner one closed both, throwing away whatever was being edited
  // underneath. For a dialog with nothing nested inside it these events only
  // ever come from the dialog itself, so the check changes nothing there.
  // It also ignores the `cancel` a file input fires when its picker is
  // dismissed, which would otherwise close the dialog holding that input.
  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  }

  function handleClose(event: SyntheticEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    onClose();
  }

  // A click outside the dialog, on the dimmed backdrop, does NOT close it
  // (James, 2026-12-15). It used to, and a popup closed by mistake throws away
  // whatever was typed in it: a client lost an unsent order that way. A press
  // that starts inside the dialog and is let go outside it (a few pixels up
  // on the title bar, or drag-selecting text past the edge) fires its click on
  // the <dialog> element itself, which looked exactly like a backdrop click.
  // A dialog now closes only on purpose: its × button, its own buttons
  // (ביטול, שמור…), or Escape.

  // Rendered into <body> rather than wherever it was declared. A modal is
  // conceptually a sibling of the app, not a child of the panel that opened
  // it — and here that is load-bearing, not tidiness: the alerts bell and the
  // day-lifecycle panel both live inside the sidebar, which re-points the
  // color tokens to its own palette for its whole subtree (see globals.css).
  // A dialog left in that subtree would inherit the sidebar's palette instead
  // of the page's — in dark mode, a near-black modal over a charcoal page.
  // Portalling to <body> puts it back on the page's tokens for the current
  // theme, with no per-component override.
  //
  // React still routes events through the React tree, so callbacks passed in
  // by the opening component keep working exactly as before.
  return createPortal(
    <dialog
      ref={ref}
      onClose={handleClose}
      onCancel={handleCancel}
      aria-labelledby={titleId}
      data-closing={closing || undefined}
      // `m-auto` restores the browser default a modal <dialog> relies on to
      // center itself. Tailwind preflight zeroes `margin` on every element,
      // which silently overrides the UA stylesheet rule and left every modal
      // in the app pinned to the top inline-start corner of the viewport.
      // `w-[calc(100%-2rem)]` keeps a gutter on phones, where a max-w-lg
      // dialog would otherwise run edge to edge with its corners cut off.
      //
      // `overflow-hidden` is what lets the header's tinted bar meet the
      // dialog's rounded corners cleanly — without it the square-cornered
      // header paints over the radius.
      // `max-h-[85dvh]` + a scrolling body, because a dialog is not
      // guaranteed to be short. Every modal in the app used to be a handful
      // of fields, so nothing had ever overflowed; the arrangement board's
      // order popup mounts the whole day's catalogue and ran straight off the
      // bottom of the viewport with its own save button unreachable and no
      // way to scroll to it. The cap belongs here rather than in that one
      // caller — any dialog can grow, and none of them should be able to put
      // their controls out of reach.
      //
      // `open:flex`, never a bare `flex`. A closed <dialog> is hidden by the
      // UA stylesheet's `dialog:not([open]) { display: none }`, and an author
      // `display: flex` beats it — so setting it unconditionally paints every
      // mounted-but-closed dialog into the page. This screen mounts two of
      // them at all times, and both appeared as stray form fragments below
      // the board until the variant was added.
      //
      // `backdrop:bg-scrim`, not a faded `ink`: in the dark theme `ink` is
      // near-white, and the page behind a modal would turn pale instead of dim.
      className={`m-auto max-h-[85dvh] w-[calc(100%-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-surface p-0 text-ink shadow-overlay backdrop:bg-scrim open:flex ${SIZE_CLASSES[size]}`}
    >
      {/* `py-3`, paired with the 40px close button below, keeps this header
          the same 64px it was when the button was 32px and the padding was
          `py-4` — the button grew into the padding rather than on top of it,
          so no dialog in the app changes height. */}
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border bg-surface-muted px-6 py-3">
        <h2 id={titleId} className="text-sm font-semibold">
          {shown.title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="סגור"
          // 40px box around a 16px glyph. The old bare "×" was roughly a 12px
          // tap target; the box brought that to 32px, which clears WCAG's
          // 24px floor but not the ~40px this app builds its controls to —
          // and on a phone this is the visible way out of every modal the
          // customer and grower screens open. The 90° spin on hover is the
          // cheapest way to confirm the target is live before the click
          // lands.
          className="-me-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-muted transition-[background-color,color,transform] duration-200 hover:rotate-90 hover:bg-surface hover:text-danger"
        >
          <Icon name="close" className="h-4 w-4" />
        </button>
      </div>
      {/* The scrolling part. `min-h-0` is what actually lets it shrink: a
          flex child defaults to `min-height: auto`, which refuses to go below
          its content's height and would push the overflow back outside the
          dialog no matter what the cap above says.

          `flex-auto` (1 1 auto), not `flex-1` (1 1 0%). The dialog has only a
          max-height, never a height, so a percentage basis has nothing to
          resolve against. Chrome and current WebKit read that as "size to
          content"; older WebKit (seen on 26.0 and 26.4, fine on 26.5 —
          iPhones that have not updated yet) reads it as zero, which
          collapsed this body to its own padding: a 107px dialog with the
          order list cut off after one row, on every popup in the app. A
          content basis sizes the same in all of them, and `min-h-0` + the
          cap above still shrink it to scroll. */}
      <div className="min-h-0 flex-auto overflow-y-auto px-6 py-5">{shown.children}</div>
    </dialog>,
    document.body,
  );
}
