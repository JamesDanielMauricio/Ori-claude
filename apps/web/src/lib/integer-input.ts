import type { WheelEvent } from "react";

// Once the home of the whole-pallet boxes' rules (the grower's pick boxes and
// the office's stock dialog), which cut "2.5" back to 2. Picks take one
// decimal place since migration 0117 (decision D18), so those boxes use
// pallet-input.ts like every other pallet box, and only the wheel rule below,
// which every number input in the app shares, is left here.

// Chrome, Firefox and Edge all change a focused number input's value on
// mouse-wheel scroll — and this app hides the spinner buttons that would
// normally hint at that (globals.css), so there's no visible affordance
// telling anyone the field even responds to scrolling. A cursor that happens
// to rest on a price or quantity field while the page (or a long list, or a
// dialog) scrolls past it silently edits that field's value.
//
// Blurring on wheel is the fix, not `preventDefault`: the browser's
// scroll-to-increment isn't reliably stopped by it (Chrome applies it before
// a non-passive listener would run), but an unfocused input has nothing for
// the wheel to increment, and the scroll then falls through to the page like
// it would over any other element. Shared by every number input in the app,
// price fields included.
export function blockWheel(event: WheelEvent<HTMLInputElement>) {
  event.currentTarget.blur();
}
