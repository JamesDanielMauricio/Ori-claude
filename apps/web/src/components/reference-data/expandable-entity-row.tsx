import type { ReactNode } from "react";

import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";

// One row of the "בשם מגדל" / "בשם לקוח" oversight screens — a grower or a
// customer, today's engagement status carried by the NAME's own color
// (matching the reference design, which marks status this way rather than
// with a separate badge), three actions (edit, remind, expand), and an
// expand panel for the read-only family-grouped view of their picking/order
// data. Shared between both screens because the shell is identical; only
// what fills `children` when expanded, and what the edit pencil opens,
// differs. "בשם מגדל" adds a fourth action, the picking upload (`onUpload`);
// without it the row is exactly the three-action row "בשם לקוח" shows.
//
// `sent` (הזמנות only, James 2026-11-30) makes a sent order stand out beyond
// its green name: a light green row, a green edge on the right, and a tick
// before the name. It is its own prop rather than another tone because on a
// closed day every name turns green while only the customers who actually
// sent keep this look. Without it the row renders exactly as before.
const TONE_TEXT = {
  // The warmest color, reserved for whichever state each screen considers
  // most in need of the distributor's attention right now. Meaning is
  // screen-specific: distributor-customer.tsx uses it for "no order yet
  // today"; distributor-grower.tsx uses it for "carrying leftover stock"
  // (see that file's own tone comment) rather than "hasn't picked yet".
  warning: "text-warning",
  // Done: submitted or closed.
  accent: "text-accent",
  // In progress, or nothing to report either way.
  neutral: "text-ink",
} as const;

export function ExpandableEntityRow({
  name,
  tone,
  caption,
  expanded,
  onToggle,
  onEdit,
  editLabel,
  onRemind,
  remindLabel,
  remindDisabled,
  reminding,
  onUpload,
  uploadLabel,
  uploadDisabledReason,
  sent = false,
  children,
}: {
  name: string;
  tone: keyof typeof TONE_TEXT;
  /** The order was sent: light green row, green right edge, tick before the name. */
  sent?: boolean;
  /** Short status line under the name once expanded — submitted time, etc. */
  caption?: string | null;
  expanded: boolean;
  onToggle: () => void;
  onEdit: () => void;
  editLabel: string;
  onRemind: () => void;
  remindLabel: string;
  remindDisabled: boolean;
  reminding: boolean;
  /** The upload button ("בשם מגדל" only); no button at all without it. */
  onUpload?: () => void;
  uploadLabel?: string;
  /** Why the upload can't be used on this row right now, or null when it can. */
  uploadDisabledReason?: string | null;
  children: ReactNode;
}) {
  const { showToast } = useToast();
  return (
    <li className="border-b border-border last:border-b-0">
      <div
        className={`flex items-center gap-2 py-2 ps-1 pe-3 transition-colors duration-150 ${
          sent
            ? "bg-accent-soft shadow-[inset_-4px_0_0_var(--color-accent)]"
            : expanded
              ? "bg-accent-soft/30"
              : "hover:bg-surface-muted"
        }`}
      >
        {/* Edit — opens the same full editor the grower/customer's own
            screen uses, in a dialog. A pencil rather than a link: leaving
            this list to reach a separate page would lose the distributor's
            place in a list they may be working down top to bottom. */}
        <button
          type="button"
          onClick={onEdit}
          aria-label={editLabel}
          title={editLabel}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-subtle ring-1 ring-inset ring-border transition-colors duration-150 hover:bg-surface hover:text-accent hover:ring-accent/40"
        >
          <Icon name="pencil" className="h-3.5 w-3.5" />
        </button>

        {/* Remind — send_pick_reminder / send_order_reminder, the same
            write both screens already made before this redesign. A tinted
            fill distinguishes it from the neutral edit button: this is the
            "nudge someone else" action, not "change what's on screen." */}
        <button
          type="button"
          onClick={onRemind}
          disabled={remindDisabled}
          aria-label={remindLabel}
          title={remindLabel}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent ring-1 ring-inset ring-accent/25 transition-colors duration-150 enabled:hover:bg-accent enabled:hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          {reminding ? (
            <span
              aria-hidden
              className="animate-spin-loop h-3 w-3 rounded-full border-2 border-current border-t-transparent"
            />
          ) : (
            <Icon name="bell" className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Upload — fill this row's pick from a spreadsheet (workbook Task
            38). Neutral like the pencil, because like the pencil it changes
            what is on screen. After the bell rather than between the two, so
            the pencil and the bell stay where hands already know them.

            Unavailable is `aria-disabled`, not `disabled`, so that it can
            still say WHY (a past day, no pick, a closed pick). A disabled
            button fires no hover and leaves the tab order; this one keeps the
            reason as its `title` — shown on hover, read out as its
            description — and pressing it, by mouse, finger or keyboard, shows
            the reason as a toast instead of opening the upload: a title alone
            never shows on a phone, or to someone who reached the button by
            Tab. */}
        {onUpload && (
          <button
            type="button"
            onClick={uploadDisabledReason ? () => showToast(uploadDisabledReason) : onUpload}
            aria-disabled={uploadDisabledReason ? true : undefined}
            aria-label={uploadLabel}
            title={uploadDisabledReason ?? uploadLabel}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-subtle ring-1 ring-inset ring-border transition-colors duration-150 ${
              uploadDisabledReason
                ? "cursor-not-allowed opacity-40"
                : "hover:bg-surface hover:text-accent hover:ring-accent/40"
            }`}
          >
            <Icon name="upload" className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Expand — the family-grouped read-only summary in `children`. */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="group flex min-w-0 flex-1 items-center justify-between gap-2 py-1 text-start"
        >
          <span className="min-w-0">
            {sent ? (
              // The tick is decorative (the caption already says "נשלח ב-…"),
              // never shrinks, and leaves the name itself to truncate.
              <span
                className={`flex min-w-0 items-center gap-1.5 text-sm font-semibold ${TONE_TEXT[tone]}`}
              >
                <span
                  aria-hidden
                  data-sent-tick
                  className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink"
                >
                  <Icon name="check" className="h-3 w-3" />
                </span>
                <span className="truncate">{name}</span>
              </span>
            ) : (
              <span className={`block truncate text-sm font-semibold ${TONE_TEXT[tone]}`}>
                {name}
              </span>
            )}
            {caption && (
              <span className="block truncate text-xs text-ink-subtle">{caption}</span>
            )}
          </span>
          <Icon
            name="chevronDown"
            className={`h-4 w-4 shrink-0 transition-[transform,color] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${
              expanded ? "rotate-180 text-accent" : "text-ink-muted group-hover:text-accent"
            }`}
          />
        </button>
      </div>

      {/* Height-animated, same accordion mechanism as the arrangement
          board's grower rows (globals.css `.accordion-panel`) — and
          `inert` while closed for the same reason: a collapsed row's
          content must not sit in the tab order. */}
      <div className="accordion-panel" data-open={expanded}>
        <div>
          <div className="border-t border-border bg-surface-muted/50 px-3 py-2.5" inert={!expanded}>
            {children}
          </div>
        </div>
      </div>
    </li>
  );
}
