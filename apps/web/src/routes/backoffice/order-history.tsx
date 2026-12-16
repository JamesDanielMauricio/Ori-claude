import { todayIsoDate } from "@ori/shared/dates";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { groupArrangedByCustomer } from "@/components/arranged-by-customer/arranged-by-customer-data";
import { SearchBox } from "@/components/arrangement/search-box";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { orderHistoryQueries } from "@/lib/queries/order-history";
import { useSelectedTradingDay, useTradingDayView } from "@/lib/trading-day-view";

// The date shown in the header — the same long form the Arrangement screen
// shows under its own title.
const DATE_LABEL_FORMAT = new Intl.DateTimeFormat("he-IL", { dateStyle: "long" });

// "סידור לפי לקוח" — the source app's screen of the same name
// (side_bar_v2's "סידור לפי לקוח", tab `arranged history`, reusable
// "Distributor (customer orders)"): a card for every customer with pallets
// arranged on the day, each listing what was arranged to them — product,
// grower, pallets and, when the customer may see it, the price — with a
// search on the customer's name. Read-only: no writes anywhere on this
// screen. The route keeps its old path (/backoffice/order-history), so links
// to the screen it replaced still open it.
//
// Privileged cross-company read: RLS (arrangement_records_select_backoffice
// and the other backoffice read policies) is what enforces that, not a
// client-side filter.
export default function ArrangedByCustomerPage() {
  // Shows the day the sidebar is on — the live day, or the date pinned in its
  // calendar — like every other date-aware backoffice screen. The sidebar's
  // calendar is the one place a date is chosen (the source had a date picker
  // on this screen; here the sidebar's does that job).
  //
  // `selectedDate` matters for a pinned date that has NO trading day: the
  // sidebar then has no day row to offer (dayView.day is null), and this
  // screen must answer "no trading day on this date" for that date — not
  // quietly show today's instead. Today stays the fallback only when the
  // sidebar has nothing at all (nothing open, nothing pinned). `null` while
  // the sidebar's own day is still loading, so the screen waits for it
  // instead of flashing today's empty state first.
  const dayView = useTradingDayView();
  const { selectedDate } = useSelectedTradingDay();
  const date =
    dayView.day?.trade_date ?? selectedDate ?? (dayView.isLoading ? null : todayIsoDate());
  const [search, setSearch] = useState("");

  const dayQuery = useQuery(orderHistoryQueries.tradingDay(date));
  const dayId = dayQuery.data?.id;
  const recordsQuery = useQuery(orderHistoryQueries.records(dayId));
  const pricesQuery = useQuery(orderHistoryQueries.shopShowsPrices(dayId));

  const customers = useMemo(
    () => groupArrangedByCustomer(recordsQuery.data ?? [], pricesQuery.data ?? false, search),
    [recordsQuery.data, pricesQuery.data, search],
  );
  // Whether the day has anything arranged at all, search aside: "nothing
  // arranged" and "no customer matches the search" are different answers.
  const hasAnyRecord = (recordsQuery.data ?? []).length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageHeader
        title="סידור לפי לקוח"
        subtitle="מה סודר לכל לקוח ביום המסחר: מוצר, מגדל ומשטחים. קריאה בלבד."
        actions={
          // Which date this is, on the screen itself: the sidebar shows it
          // too, but on a phone the sidebar is folded away in the menu.
          date !== null && (
            <span className="flex items-center gap-1.5 text-sm font-medium text-ink-muted">
              <Icon name="calendar" className="h-4 w-4" />
              {DATE_LABEL_FORMAT.format(new Date(date))}
            </span>
          )
        }
      />

      {date === null || dayQuery.isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : dayQuery.isError && dayQuery.data === undefined ? (
        <QueryError
          what="יום המסחר"
          onRetry={() => void dayQuery.refetch()}
          retrying={dayQuery.isFetching}
        />
      ) : !dayId ? (
        <div className="rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70">
          <EmptyState
            icon="calendar"
            title="אין יום מסחר בתאריך זה"
            hint="בחר תאריך אחר בלוח השנה שבסרגל הצד כדי לראות את הסידור שנעשה בו."
          />
        </div>
      ) : recordsQuery.isLoading || pricesQuery.isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : recordsQuery.isError && !recordsQuery.data ? (
        <QueryError
          what="הסידור של היום"
          onRetry={() => void recordsQuery.refetch()}
          retrying={recordsQuery.isFetching}
        />
      ) : pricesQuery.isError && pricesQuery.data === undefined ? (
        <QueryError
          what="הגדרות החנות של היום"
          onRetry={() => void pricesQuery.refetch()}
          retrying={pricesQuery.isFetching}
        />
      ) : !hasAnyRecord ? (
        <div className="rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70">
          <EmptyState icon="clipboard" title="אין סידור ליום זה" />
        </div>
      ) : (
        <>
          <SearchBox
            value={search}
            onChange={setSearch}
            label="חיפוש לקוח"
            placeholder="חיפוש לקוח…"
            className="w-full sm:w-72"
          />
          {customers.length === 0 ? (
            <div className="rounded-xl bg-surface shadow-raised ring-1 ring-inset ring-border/70">
              <EmptyState icon="search" title="אין לקוח בשם הזה" hint="נסה חיפוש אחר." />
            </div>
          ) : (
            // Two cards a row, as in the source; one on a phone.
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {customers.map((customer) => {
                const anyPrice = customer.lines.some((line) => line.price !== null);
                return (
                  <Card key={customer.customerId} title={customer.customerName} padded={false}>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-start text-sm">
                        <TableHeader>
                          <tr>
                            <TableHead>מוצר</TableHead>
                            <TableHead>מגדל</TableHead>
                            <TableHead className="text-end">משטחים</TableHead>
                            {anyPrice && <TableHead className="text-end">מחיר</TableHead>}
                          </tr>
                        </TableHeader>
                        <TableBody>
                          {customer.lines.map((line) => (
                            <TableRow key={line.id}>
                              <TableCell className="font-medium text-ink">
                                {line.productLabel}
                              </TableCell>
                              <TableCell className="text-ink-muted">{line.growerName}</TableCell>
                              <TableCell className="text-end font-semibold tabular-nums text-ink">
                                {line.pallets}
                              </TableCell>
                              {anyPrice && (
                                <TableCell className="text-end tabular-nums text-ink-muted">
                                  {line.price ?? ""}
                                </TableCell>
                              )}
                            </TableRow>
                          ))}
                        </TableBody>
                      </table>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
