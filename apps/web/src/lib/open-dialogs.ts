import { useSyncExternalStore } from "react";

/**
 * The popups (modal <dialog>s) open right now, in the order they opened: the
 * last one is on top.
 *
 * An open modal <dialog> sits in the browser's "top layer", drawn above the
 * whole page whatever its z-index, and it makes the rest of the page inert.
 * So anything that has to stay readable while a popup is up (the toasts, see
 * ui/toast.tsx) is mounted inside the topmost popup. The page can't tell
 * which open dialog is on top: document order is the order they were
 * mounted, not the order they opened. So ui/dialog.tsx reports each one here.
 *
 * A popup leaves the list the moment it starts closing, not when its exit
 * animation ends. A popup's Save usually closes it and raises a toast in the
 * same click, and that toast must not fade out with the popup.
 */
let openDialogs: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Adds a popup that just opened; the returned function takes it off again. */
export function markDialogOpen(dialog: HTMLDialogElement): () => void {
  openDialogs = [...openDialogs, dialog];
  notify();
  return () => {
    openDialogs = openDialogs.filter((open) => open !== dialog);
    notify();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The popup on top right now, or null when none is open. */
export function getTopDialog(): HTMLDialogElement | null {
  return openDialogs[openDialogs.length - 1] ?? null;
}

/** getTopDialog(), kept current in a component. */
export function useTopDialog(): HTMLDialogElement | null {
  return useSyncExternalStore(subscribe, getTopDialog, () => null);
}
