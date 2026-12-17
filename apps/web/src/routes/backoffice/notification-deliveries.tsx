import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";
import { useLocation } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Card, StatusPill } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import {
  canSendAgain,
  DELIVERY_SECTION,
  DELIVERY_STATUS,
  failureReason,
  FINAL_FAILURES_ANCHOR,
  RECIPIENT_TYPE_LABEL,
  skipReason,
  templateLabel,
} from "@/lib/delivery-labels";
import { errorMessage } from "@/lib/error-message";
import { runWhatsAppDispatchNow } from "@/lib/nudge-whatsapp-dispatch";
import {
  deliveryQueries,
  type DeliveryRow,
  MAX_SETTLED_ROWS,
  MAX_UNSETTLED_ROWS,
} from "@/lib/queries/deliveries";
import { createClient } from "@/lib/supabase/client";

// "הודעות WhatsApp" — every WhatsApp message queued in the last week, in four
// sections (dev brief "WhatsApp retries and failure alerts", 2026-12-17):
//   1. כשלונות סופיים — final failures: three failed tries, nobody to send to
//      (no WhatsApp group, no usable phone number), or not sent within 12
//      hours. Nothing sends these on their own. Each shows why, and "send
//      again" — after the cause is fixed — which gives it three fresh tries;
//      recipients who already got it are not sent it twice (the queue keeps
//      who was reached). The sidebar's red count links here
//      (#final-failures).
//   2. ממתינות — still going out on their own: queued, being sent, or waiting
//      2 or 4 minutes before trying again.
//   3. נשלחו — went out.
//   4. לא נשלחו — skipped, never sent: the switch was off, the company is
//      inactive, or there was nobody to send to when it was queued (no
//      WhatsApp group, no usable phone number — 0125). Each row says which.
//      Shown only when there are any.
// A red banner says when WhatsApp itself is not sending — a wrong token, for
// instance — in which case messages wait without using up their tries.
//
// Read-only except "send again" (retry_outbox_row, backoffice-only in the
// database). Re-read by hand ("רענן"), after each "send again", and by live
// updates when a message becomes a final failure or is sent again (0124).

// Hoisted: building an Intl formatter is the slow part of formatting.
const DATE_TIME = new Intl.DateTimeFormat("he-IL", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Jerusalem",
});
const TIME = new Intl.DateTimeFormat("he-IL", { timeStyle: "short", timeZone: "Asia/Jerusalem" });
// A trade date is a calendar date with no time of its own.
const DATE = new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeZone: "UTC" });

export default function NotificationDeliveriesPage() {
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const location = useLocation();

  const unsettledQuery = useQuery(deliveryQueries.unsettled());
  const settledQuery = useQuery(deliveryQueries.settled());
  const statusQuery = useQuery(deliveryQueries.dispatchStatus());

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["deliveries"] });
  };

  const sendAgain = useMutation({
    mutationFn: async (row: DeliveryRow) => {
      const { error } = await supabase.rpc("retry_outbox_row", { p_outbox_id: row.id });
      if (error) throw error;
      // Start a run now rather than waiting for the next scheduled one; the
      // log is read again once it is over (onSettled).
      await runWhatsAppDispatchNow(supabase);
    },
    onSuccess: () => {
      showToast("ההודעה הוחזרה לתור ונשלחת.", "success");
    },
    onError: (error: { message?: string }) => {
      showToast(`השליחה החוזרת נכשלה: ${errorMessage(error)}`, "error");
    },
    onSettled: refresh,
  });

  const status = statusQuery.data;
  const unsettled = unsettledQuery.data ?? [];
  const settled = settledQuery.data ?? [];
  const finalFailures = unsettled.filter((row) => DELIVERY_SECTION[row.status] === "final");
  const pending = unsettled.filter((row) => DELIVERY_SECTION[row.status] === "pending");
  const sent = settled.filter((row) => row.status === "sent");
  const skipped = settled.filter((row) => row.status === "skipped");

  // Opened from the sidebar's count (…#final-failures): bring that section
  // into view and move focus to its heading, once it has its rows. Runs again
  // when the count is clicked while this screen is already open (a new
  // location key).
  const unsettledReady = !unsettledQuery.isLoading;
  useEffect(() => {
    if (!unsettledReady || !location.hash) return;
    const section = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!section) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
    section.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [unsettledReady, location.hash, location.key]);

  const unsettledBody = (rows: DeliveryRow[], table: ReactNode, empty: string) =>
    unsettledQuery.isError ? (
      <div className="p-4">
        <QueryError what="ההודעות" onRetry={refresh} retrying={unsettledQuery.isFetching} />
      </div>
    ) : unsettledQuery.isLoading ? (
      <LoadingRows />
    ) : rows.length === 0 ? (
      <p className="px-4 py-6 text-center text-sm text-ink-muted">{empty}</p>
    ) : (
      table
    );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="הודעות WhatsApp"
        subtitle="מה קרה לכל הודעת WhatsApp מהשבוע האחרון. הודעה שנכשלה שלוש פעמים, שאין למי לשלוח אותה או שלא נשלחה תוך 12 שעות לא תישלח לבד — אפשר לשלוח אותה שוב מכאן."
        actions={
          <Button
            variant="secondary"
            onClick={refresh}
            disabled={unsettledQuery.isFetching || settledQuery.isFetching}
          >
            רענן
          </Button>
        }
      />

      {status?.channel_problem && (
        <Card className="ring-1 ring-inset ring-danger/40">
          <div className="flex flex-col gap-1.5" role="alert">
            <p className="font-semibold text-danger">WhatsApp לא שולח כרגע</p>
            <p className="break-words text-sm text-ink" dir="ltr">
              {status.channel_problem}
            </p>
            <p className="text-sm text-ink-muted">
              {status.channel_problem_since && <>מאז {DATE_TIME.format(new Date(status.channel_problem_since))}. </>}
              ההודעות ממתינות ולא מאבדות ניסיונות. אחרי תיקון ההגדרות הן יישלחו בהרצה הבאה, אם עברו פחות מ-12 שעות מאז
              שנוצרו.
            </p>
          </div>
        </Card>
      )}

      <LogSection
        id={FINAL_FAILURES_ANCHOR}
        title="כשלונות סופיים"
        count={unsettledQuery.isSuccess ? finalFailures.length : null}
        tone="danger"
        hint="לא יישלחו לבד. תקנו את הסיבה — למשל קבוצת WhatsApp או מספר טלפון — ולחצו על שלח שוב."
        footer={
          status?.last_run_at && (
            <span className="text-xs text-ink-muted">
              הרצת שליחה אחרונה: {DATE_TIME.format(new Date(status.last_run_at))}
            </span>
          )
        }
      >
        {unsettledBody(
          finalFailures,
          <TableContainer>
            <TableHeader>
              <tr>
                <TableHead>נוצרה</TableHead>
                <TableHead>הודעה</TableHead>
                <TableHead>נמען</TableHead>
                <TableHead>סיבה</TableHead>
                <TableHead>ניסיון אחרון</TableHead>
                <TableHead>
                  <span className="sr-only">פעולה</span>
                </TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {finalFailures.map((row) => {
                const reason = failureReason(row);
                const sendingThis = sendAgain.isPending && sendAgain.variables?.id === row.id;
                return (
                  <TableRow key={row.id}>
                    <CreatedCell row={row} />
                    <MessageCell row={row} />
                    <RecipientCell row={row} />
                    <TableCell>
                      <div className="flex max-w-sm flex-col gap-0.5">
                        <p className="text-sm font-medium text-danger" dir="auto">
                          {reason.headline}
                        </p>
                        {reason.detail && (
                          <p className="line-clamp-2 break-words text-xs text-ink-muted" title={reason.detail} dir="auto">
                            {reason.detail}
                          </p>
                        )}
                        {row.delivered_count > 0 && (
                          <p className="text-xs text-ink-muted">
                            {row.delivered_count === 1
                              ? "נמען אחד כבר קיבל אותה, ולא יקבל אותה שוב."
                              : `${row.delivered_count} נמענים כבר קיבלו אותה, ולא יקבלו אותה שוב.`}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-ink-muted">
                      {row.last_attempted_at ? DATE_TIME.format(new Date(row.last_attempted_at)) : "—"}
                    </TableCell>
                    <TableCell>
                      {canSendAgain(row.status) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={sendAgain.isPending}
                          onClick={() => sendAgain.mutate(row)}
                        >
                          {sendingThis ? "שולח…" : "שלח שוב"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </TableContainer>,
          "אין כשלונות סופיים מהשבוע האחרון.",
        )}
      </LogSection>

      <LogSection
        id="pending"
        title="ממתינות לשליחה"
        count={unsettledQuery.isSuccess ? pending.length : null}
        hint="בתור, בשליחה עכשיו, או ממתינות לניסיון חוזר — אחרי 2 דקות, ואז אחרי 4 דקות."
      >
        {unsettledBody(
          pending,
          <TableContainer>
            <TableHeader>
              <tr>
                <TableHead>נוצרה</TableHead>
                <TableHead>הודעה</TableHead>
                <TableHead>נמען</TableHead>
                <TableHead>מצב</TableHead>
                <TableHead>ניסיונות</TableHead>
                <TableHead>שגיאה אחרונה</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {pending.map((row) => {
                const state = DELIVERY_STATUS[row.status];
                return (
                  <TableRow key={row.id}>
                    <CreatedCell row={row} />
                    <MessageCell row={row} />
                    <RecipientCell row={row} />
                    <TableCell>
                      <div className="flex flex-col items-start gap-1" title={state.explain}>
                        <StatusPill tone={state.tone} dot>
                          {state.label}
                        </StatusPill>
                        {row.status === "retrying" && row.next_attempt_at && (
                          <span className="text-xs text-ink-muted">
                            ניסיון הבא בסביבות {TIME.format(new Date(row.next_attempt_at))}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {row.attempt_count} / {row.max_attempts}
                    </TableCell>
                    <TableCell>
                      {row.last_error ? (
                        <span
                          className="line-clamp-2 block max-w-xs break-words text-xs text-ink-muted"
                          title={row.last_error}
                          dir="auto"
                        >
                          {row.last_error}
                        </span>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </TableContainer>,
          "אין הודעות שממתינות לשליחה.",
        )}
        {unsettled.length >= MAX_UNSETTLED_ROWS && (
          <p className="border-t border-border px-4 py-2 text-xs text-ink-muted">
            מוצגות {MAX_UNSETTLED_ROWS} ההודעות האחרונות בלבד.
          </p>
        )}
      </LogSection>

      <LogSection id="sent" title="נשלחו" count={settledQuery.isSuccess ? sent.length : null}>
        {settledQuery.isError ? (
          <div className="p-4">
            <QueryError what="ההודעות שנשלחו" onRetry={refresh} retrying={settledQuery.isFetching} />
          </div>
        ) : settledQuery.isLoading ? (
          <LoadingRows />
        ) : sent.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-ink-muted">לא נשלחו הודעות בשבוע האחרון.</p>
        ) : (
          <TableContainer>
            <TableHeader>
              <tr>
                <TableHead>נוצרה</TableHead>
                <TableHead>הודעה</TableHead>
                <TableHead>נמען</TableHead>
                <TableHead>נשלחה</TableHead>
                <TableHead>נמענים</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {sent.map((row) => (
                <TableRow key={row.id}>
                  <CreatedCell row={row} />
                  <MessageCell row={row} />
                  <RecipientCell row={row} />
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {row.sent_at ? DATE_TIME.format(new Date(row.sent_at)) : "—"}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {row.delivered_count > 0 ? row.delivered_count : <span className="text-ink-subtle">—</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableContainer>
        )}
        {settled.length >= MAX_SETTLED_ROWS && (
          <p className="border-t border-border px-4 py-2 text-xs text-ink-muted">
            מוצגות {MAX_SETTLED_ROWS} ההודעות האחרונות בלבד.
          </p>
        )}
      </LogSection>

      {skipped.length > 0 && (
        <LogSection
          id="skipped"
          title="לא נשלחו"
          count={skipped.length}
          hint={DELIVERY_STATUS.skipped.explain}
        >
          <TableContainer>
            <TableHeader>
              <tr>
                <TableHead>נוצרה</TableHead>
                <TableHead>הודעה</TableHead>
                <TableHead>נמען</TableHead>
                <TableHead>סיבה</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {skipped.map((row) => (
                <TableRow key={row.id}>
                  <CreatedCell row={row} />
                  <MessageCell row={row} />
                  <RecipientCell row={row} />
                  <TableCell>
                    <p className="max-w-sm text-sm text-ink-muted" dir="auto">
                      {skipReason(row.last_error)}
                    </p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableContainer>
        </LogSection>
      )}
    </div>
  );
}

// One section of the log: a heading with its count, a line on what belongs
// in it, and its table. The heading takes focus when the sidebar's count
// opens the log at this section.
function LogSection({
  id,
  title,
  count,
  tone,
  hint,
  footer,
  children,
}: {
  id: string;
  title: string;
  count: number | null;
  tone?: "danger";
  hint?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const alarming = tone === "danger" && count !== null && count > 0;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-4">
      <Card padded={false} className={alarming ? "ring-1 ring-inset ring-danger/40" : ""}>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3">
          <div className="flex flex-col gap-0.5">
            <h2
              id={`${id}-title`}
              tabIndex={-1}
              className="-mx-1 inline-flex items-center gap-2 self-start rounded-sm px-1 text-sm font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {title}
              {count !== null && (
                <StatusPill tone={alarming ? "danger" : "neutral"}>{count}</StatusPill>
              )}
            </h2>
            {hint && <p className="text-xs text-ink-muted">{hint}</p>}
          </div>
          {footer}
        </div>
        {children}
      </Card>
    </section>
  );
}

function LoadingRows() {
  return (
    <div className="flex flex-col gap-2 p-4">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function CreatedCell({ row }: { row: DeliveryRow }) {
  return <TableCell className="whitespace-nowrap tabular-nums">{DATE_TIME.format(new Date(row.created_at))}</TableCell>;
}

function MessageCell({ row }: { row: DeliveryRow }) {
  return (
    <TableCell>
      <p className="font-medium text-ink">{templateLabel(row.template_key, row.recipient_type)}</p>
      {row.trade_date && (
        <p className="text-xs text-ink-muted">יום מסחר {DATE.format(new Date(`${row.trade_date}T00:00:00Z`))}</p>
      )}
    </TableCell>
  );
}

function RecipientCell({ row }: { row: DeliveryRow }) {
  return (
    <TableCell>
      <p className="text-ink">{row.recipient_name ?? "—"}</p>
      <p className="text-xs text-ink-muted">{RECIPIENT_TYPE_LABEL[row.recipient_type] ?? row.recipient_type}</p>
    </TableCell>
  );
}
