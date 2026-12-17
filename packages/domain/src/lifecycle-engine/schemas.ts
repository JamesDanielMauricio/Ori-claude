import { MAX_PICKED_PALLETS, PICKED_PALLETS_MESSAGE } from "@ori/shared/limits";
import { isPalletQuantity, PALLET_QUANTITY_MESSAGE } from "@ori/shared/pallets";
import { z } from "zod";

// One schema + `toRpcArgs` mapper per lifecycle Postgres function
// (packages/db/migrations/0011_lifecycle-functions.sql), mirroring the
// reference-data module's pattern. open_shop, close_shop (migration 0123)
// and close_arrangement (0122) each name the day they act on: the id of the
// day the office's confirm dialog was opened for, never "whichever day is
// open", so a dialog left open can't act on a day that started after it.

export const initiateBusinessDayInputSchema = z.object({
  tradeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected an ISO date (YYYY-MM-DD)"),
});
export type InitiateBusinessDayInput = z.infer<typeof initiateBusinessDayInputSchema>;

export function toInitiateBusinessDayRpcArgs(input: InitiateBusinessDayInput) {
  return { p_trade_date: input.tradeDate };
}

export const openShopInputSchema = z.object({
  tradingDayId: z.string().uuid(),
  canSeePrices: z.boolean(),
});
export type OpenShopInput = z.infer<typeof openShopInputSchema>;

export function toOpenShopRpcArgs(input: OpenShopInput) {
  return { p_trading_day_id: input.tradingDayId, p_can_see_prices: input.canSeePrices };
}

// close_shop (0123): "סגירת חנות", for the day the dialog was opened for.
export const closeShopInputSchema = z.object({
  tradingDayId: z.string().uuid(),
});
export type CloseShopInput = z.infer<typeof closeShopInputSchema>;

export function toCloseShopRpcArgs(input: CloseShopInput) {
  return { p_trading_day_id: input.tradingDayId };
}

// discard_business_day (0059): deletes a day that was started but whose shop
// was never opened. Takes the day's id rather than acting on "whichever day
// is open", so it can only ever delete the day the person confirmed.
export const discardBusinessDayInputSchema = z.object({
  tradingDayId: z.string().uuid(),
});
export type DiscardBusinessDayInput = z.infer<typeof discardBusinessDayInputSchema>;

export function toDiscardBusinessDayRpcArgs(input: DiscardBusinessDayInput) {
  return { p_trading_day_id: input.tradingDayId };
}

// close_arrangement (0122): "סגירת יום עסקים" after the shop has closed.
// Takes the id of the day the confirm dialog was opened for, like
// discard_business_day, so a dialog left open can never close a day that
// started after it opened.
export const closeArrangementInputSchema = z.object({
  tradingDayId: z.string().uuid(),
});
export type CloseArrangementInput = z.infer<typeof closeArrangementInputSchema>;

export function toCloseArrangementRpcArgs(input: CloseArrangementInput) {
  return { p_trading_day_id: input.tradingDayId };
}

export const submitPickInputSchema = z.object({
  dailyPickId: z.string().uuid(),
});
export type SubmitPickInput = z.infer<typeof submitPickInputSchema>;

export function toSubmitPickRpcArgs(input: SubmitPickInput) {
  return { p_daily_pick_id: input.dailyPickId };
}

// Backoffice-only reverse of submit_pick (migration 0044) — Submitted ->
// Draft, while the trading day is still open. Unlike every other status
// transition in this module, this one is NOT forward-only. It was the
// arrangement board's truck icon until migration 0062 gave the truck a job of
// its own (setPickClosed below); the app no longer calls it, and it stays
// because the database function and its test do. Once the trading day closes,
// every pick is 'closed' (close_arrangement, 0043/0044), so there is no
// submitted pick left to revert — the function's own status check enforces
// that without needing a separate day-phase check.
export const revertPickToDraftInputSchema = z.object({
  dailyPickId: z.string().uuid(),
});
export type RevertPickToDraftInput = z.infer<typeof revertPickToDraftInputSchema>;

export function toRevertPickToDraftRpcArgs(input: RevertPickToDraftInput) {
  return { p_daily_pick_id: input.dailyPickId };
}

// The arrangement board's truck icon (migration 0062): closes one pick, or
// reopens it to whatever it was before (Submitted if it had been sent, else
// Draft) — while the trading day is still running. It names the state wanted
// (`closed`) instead of "flip it", so two clicks that race each other end in a
// state somebody asked for rather than cancelling out. Backoffice-only. A save
// only ever moves a pick Draft -> Submitted, so it can never reach Closed and
// never lights the truck; once the day ends every pick is Closed for good and
// this refuses to reopen one.
export const setPickClosedInputSchema = z.object({
  dailyPickId: z.string().uuid(),
  closed: z.boolean(),
});
export type SetPickClosedInput = z.infer<typeof setPickClosedInputSchema>;

export function toSetPickClosedRpcArgs(input: SetPickClosedInput) {
  return { p_daily_pick_id: input.dailyPickId, p_closed: input.closed };
}

export const updatePickProductPalletsInputSchema = z.object({
  dailyPickProductId: z.string().uuid(),
  // The same rule as save_pick_lines' lines (grower/schemas.ts): 0 to
  // 9,999 (migration 0109), in tenths of a pallet (migration 0117).
  palletsPicked: z
    .number()
    .min(0, PICKED_PALLETS_MESSAGE)
    .max(MAX_PICKED_PALLETS, PICKED_PALLETS_MESSAGE)
    .refine(isPalletQuantity, PALLET_QUANTITY_MESSAGE),
});
export type UpdatePickProductPalletsInput = z.infer<typeof updatePickProductPalletsInputSchema>;

export function toUpdatePickProductPalletsRpcArgs(input: UpdatePickProductPalletsInput) {
  return {
    p_daily_pick_product_id: input.dailyPickProductId,
    p_pallets_picked: input.palletsPicked,
  };
}

// PostgREST surfaces each `raise exception ... using errcode = '...'` as a
// PostgrestError with this code. Named here, once, so the client and the
// tests agree on what each failure mode looks like without re-deriving
// the Postgres error code by hand — see 0011 for where each is raised.
export const LIFECYCLE_ERROR_CODES = {
  /** No row matched (a trading day, pick, or pick-product line that doesn't exist). */
  NOT_FOUND: "P0002",
  /** current_role() <> 'backoffice', or a grower acting on a pick/line that isn't theirs. */
  FORBIDDEN: "42501",
  /** initiate_business_day raced the partial unique index — a trading day is already open. */
  DAY_ALREADY_OPEN: "P0004",
  /** open_shop raced daily_shops' unique trading_day_id — this day already has a shop. */
  SHOP_ALREADY_OPEN: "P0005",
  /** update_pick_product_pallets: the new value is below what's already arranged. */
  ARRANGED_FLOOR_VIOLATION: "P0006",
  /** A phase-transition or status-transition function was called with the day/pick not in the expected prior phase/status (forward-only violation). */
  INVALID_STATE: "P0007",
  /** update_pick_product_pallets: a negative pallet count. */
  INVALID_INPUT: "P0008",
  /** A lifecycle call without a day — close_arrangement() (retired in 0122), open_shop(boolean) or close_shop() (0123): a page from before that release must be refreshed. Nothing was written. */
  REFRESH_REQUIRED: "P0010",
} as const;
