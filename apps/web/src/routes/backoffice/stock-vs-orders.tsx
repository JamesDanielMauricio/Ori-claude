import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";

import { buildStockVsOrders } from "@/components/stock-vs-orders/stock-vs-orders-data";
import { StockVsOrdersList } from "@/components/stock-vs-orders/stock-vs-orders-list";
import { Card, StatusPill } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { arrangementQueries } from "@/lib/queries/arrangement";
import { useTradingDayView } from "@/lib/trading-day-view";

const TITLE = "מלאי מול הזמנות";
const SUBTITLE =
  "לכל מוצר: המלאי (נקטף + עודף), כמה ממנו הוזמן, וכמה עוד לא הוזמן. מספר אדום — הוזמן יותר מהמלאי. המסך מתעדכן מעצמו כשנשמרות הזמנות או מלאי.";

// "מלאי מול הזמנות" — which products still have stock nobody has ordered,
// for the day shown in the sidebar's picker (the live day unless a date is
// pinned there, like every other daily screen — lib/trading-day-view.tsx).
//
// The client asked for it (2 December 2026): during the morning the office
// tells the owner which products are short of orders, and the owner wanted
// to be able to check that at any moment, including after more orders come in.
// So the screen is read-only and has nothing to refresh by hand: it re-reads
// the day whenever anybody saves an order or a pick, because lib/live-updates.ts
// re-reads every query on screen when the database announces a change.
export default function StockVsOrdersPage() {
  const dayView = useTradingDayView();
  const day = dayView.day;

  // The products grid's own read of the day — picks, orders and the rest, in
  // one request (arrangementQueries.matrix) — rather than a read of its own:
  // the two screens then share one cached copy and can never disagree about
  // what was ordered, and no new query has to be kept in step with the grid's.
  const dayQuery = useQuery(arrangementQueries.matrix(day?.id ?? null));

  // Worked out again only when a new read of the day arrives.
  const report = useMemo(
    () =>
      dayQuery.data
        ? buildStockVsOrders({
            picks: dayQuery.data.daily_picks,
            orders: dayQuery.data.daily_orders,
          })
        : null,
    [dayQuery.data],
  );

  const tradeDateLabel = day
    ? new Intl.DateTimeFormat("he-IL", { dateStyle: "long" }).format(new Date(day.trade_date))
    : null;

  let body: ReactNode;
  if (dayView.isLoadError) {
    body = (
      <QueryError
        what="יום המסחר"
        onRetry={() => void dayView.refetch()}
        retrying={dayView.isFetching}
      />
    );
  } else if (dayQuery.isError && dayQuery.data === undefined) {
    // Only when there is nothing to show. If a re-read fails after a good
    // one, the numbers already on screen stay, as on the other daily screens.
    body = (
      <QueryError
        what="המלאי וההזמנות"
        onRetry={() => void dayQuery.refetch()}
        retrying={dayQuery.isFetching}
      />
    );
  } else if (dayView.isLoading) {
    body = <LoadingBody />;
  } else if (!day) {
    body = (
      <Card>
        <EmptyState
          icon="columns"
          title={dayView.isLive ? "אין יום מסחר פתוח." : "לא נמצא יום מסחר בתאריך שנבחר."}
        />
      </Card>
    );
  } else if (dayQuery.isPending) {
    // `isPending`, not `isLoading`: no answer has arrived yet. A read that
    // cannot be sent — the device is offline — waits paused, and isLoading is
    // false while it waits; this screen would then say "nothing in stock or
    // ordered" about a day it simply has not read yet. Asked only once a day
    // is known: with no day the read never starts, so it is pending for good.
    body = <LoadingBody />;
  } else if (!report || report.families.length === 0) {
    body = (
      <Card>
        <EmptyState icon="columns" title="אין מלאי או הזמנות ביום המסחר הזה." />
      </Card>
    );
  } else {
    body = <StockVsOrdersList data={report} />;
  }

  return (
    // The full width of the screen, as the other list screens use it.
    <div className="flex flex-col">
      <PageHeader
        title={TITLE}
        subtitle={SUBTITLE}
        actions={
          <>
            {/* The date in its own <span>: handed to the pill bare, it would
                not be the pill's only child (the pill keeps a slot for its
                dot), so React would update it as a loose text node — and on a
                page run through Chrome's translator the old date would stay
                up when the day changes with this screen open. */}
            {tradeDateLabel && (
              <StatusPill tone="neutral">
                <span>{tradeDateLabel}</span>
              </StatusPill>
            )}
            {!dayView.isLive && <StatusPill tone="warning">יום מסחר קודם</StatusPill>}
          </>
        }
      />
      {body}
    </div>
  );
}

function LoadingBody() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
