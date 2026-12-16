import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { formatPallets } from "@/components/arrangement/board-data";
import { Icon, type IconName } from "@/components/ui/icon";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import type { CustomerFulfilment, CustomerPallets } from "@/lib/order-stats";
import { STATS_WINDOW_DAYS } from "@/lib/order-stats";
import { shopQueries } from "@/lib/queries/shop";

// The ניהול חנות screen's look back over the last 30 business days (client
// request, 10 December 2026): two daily averages, every customer by pallets
// ordered, and every customer's fill rate. The rules behind the
// numbers are in lib/order-stats.ts. Drawn in the screen's own card style
// (shop.tsx's MetricCard), so it reads as more of the same screen.

const AVERAGE_FORMAT = new Intl.NumberFormat("he-IL", { maximumFractionDigits: 1 });
const SHORT_DATE = new Intl.DateTimeFormat("he-IL", { dateStyle: "short" });

export function OrderStatsSection({
  beforeDate,
  enabled,
}: {
  /** The day the screen shows: the window is the closed days before it. */
  beforeDate: string | null;
  /** False while the shown day is still loading, so the window isn't read twice. */
  enabled: boolean;
}) {
  const query = useQuery(shopQueries.orderStats(beforeDate, enabled));
  const stats = query.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xs font-semibold tracking-[0.08em] text-ink-subtle">
          {STATS_WINDOW_DAYS} ימי מסחר אחרונים
        </h2>
        {stats && stats.firstDate && stats.lastDate && (
          <p className="text-xs text-ink-subtle tabular-nums">
            {SHORT_DATE.format(new Date(stats.firstDate))} –{" "}
            {SHORT_DATE.format(new Date(stats.lastDate))}
            {/* Said only when the window is short of 30, which is when the
                averages need the caveat. */}
            {stats.dayCount < STATS_WINDOW_DAYS && ` · ${stats.dayCount} ימים בלבד`}
          </p>
        )}
      </div>

      {query.isError && !stats ? (
        <QueryError
          what="נתוני 30 הימים"
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : stats && stats.dayCount === 0 ? (
        <p className="rounded-xl bg-surface px-5 py-6 text-sm text-ink-muted shadow-card ring-1 ring-inset ring-border/70">
          אין עדיין ימי מסחר סגורים לחישוב.
        </p>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-4">
            <AverageCard
              label="לקוחות שהזמינו — ממוצע ליום"
              icon="users"
              value={stats?.avgCustomersPerDay ?? null}
            />
            <AverageCard
              label="משטחים שחולקו - ממוצע ליום על פני 30 ימי עסקים"
              icon="package"
              value={stats?.avgArrangedPalletsPerDay ?? null}
            />
          </section>
          <section className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <OrdersByCustomerPanel customers={stats?.customersByOrdered ?? null} />
            <FulfilmentPanel customers={stats?.fulfilment ?? null} />
          </section>
        </>
      )}
    </div>
  );
}

function AverageCard({
  label,
  icon,
  value,
}: {
  label: string;
  icon: IconName;
  value: number | null;
}) {
  return (
    <div className="animate-rise-in rounded-xl bg-surface p-5 shadow-card ring-1 ring-inset ring-border/70">
      <div className="flex items-center gap-2 text-ink-subtle">
        <Icon name={icon} className="h-4 w-4 shrink-0" />
        <p className="line-clamp-2 text-xs font-medium">{label}</p>
      </div>
      {value === null ? (
        <Skeleton className="mt-3 h-8 w-16" />
      ) : (
        // <bdi>, not dir="ltr" on the <p>: a left-to-right paragraph
        // aligns left, away from the label above it.
        <p className="mt-2.5 font-display text-2xl leading-none text-ink tabular-nums">
          <bdi dir="ltr">{AVERAGE_FORMAT.format(value)}</bdi>
        </p>
      )}
    </div>
  );
}

/** A titled card holding a list; the two lists below share it. */
function Panel({
  title,
  hint,
  icon,
  children,
}: {
  title: string;
  hint?: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <div className="animate-rise-in overflow-hidden rounded-xl bg-surface shadow-card ring-1 ring-inset ring-border/70">
      <div className="border-b border-border/70 px-5 py-3.5">
        <div className="flex items-center gap-2 text-ink">
          <Icon name={icon} className="h-4 w-4 shrink-0 text-ink-subtle" />
          <h3 className="text-sm font-semibold">{title}</h3>
        </div>
        {hint && <p className="mt-1 text-xs leading-relaxed text-ink-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-5 w-full" />
      ))}
    </div>
  );
}

function OrdersByCustomerPanel({ customers }: { customers: CustomerPallets[] | null }) {
  // Bars are relative to the first place, so the gaps between customers read
  // at a glance; the first is always full.
  const max = customers?.[0]?.pallets ?? 0;
  return (
    <Panel title={`הזמנות לפי לקוח על פני ${STATS_WINDOW_DAYS} ימי עסקים`} icon="star">
      {customers === null ? (
        <ListSkeleton rows={6} />
      ) : customers.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-muted">אף לקוח לא הזמין בתקופה זו.</p>
      ) : (
        // Every customer who ordered, as in the fill-rate list beside it: it
        // scrolls inside its card rather than pushing the page.
        <ol className="max-h-96 divide-y divide-border/60 overflow-y-auto">
          {customers.map((customer, index) => (
            <li key={customer.customerId} className="px-5 py-3">
              <div className="flex items-baseline gap-3">
                <span className="w-6 shrink-0 text-xs font-semibold text-ink-subtle tabular-nums">
                  {index + 1}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-sm text-ink"
                  title={customer.customerName}
                >
                  {customer.customerName}
                </span>
                <span className="shrink-0 text-sm font-semibold text-ink tabular-nums" dir="ltr">
                  {formatPallets(customer.pallets)}
                </span>
              </div>
              <Bar ratio={max > 0 ? customer.pallets / max : 0} className="ms-9" />
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function FulfilmentPanel({ customers }: { customers: CustomerFulfilment[] | null }) {
  return (
    <Panel
      title="אחוז מילוי הזמנות לפי לקוח"
      hint="כמה מהמשטחים שכל לקוח הזמין הוא קיבל בפועל, מהגבוה לנמוך. כל מוצר נספר עד הכמות שהוזמנה; תוספת ללא הזמנה לא נספרת."
      icon="checkCircle"
    >
      {customers === null ? (
        <ListSkeleton rows={6} />
      ) : customers.length === 0 ? (
        <p className="px-5 py-4 text-sm text-ink-muted">אף לקוח לא הזמין בתקופה זו.</p>
      ) : (
        // Every customer who ordered can be 80 rows; the list scrolls inside
        // its card rather than pushing the page.
        <ul className="max-h-96 divide-y divide-border/60 overflow-y-auto">
          {customers.map((customer) => {
            const pct = percent(customer.rate);
            return (
              <li key={customer.customerId} className="px-5 py-3">
                <div className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink" title={customer.customerName}>
                      {customer.customerName}
                    </span>
                    <span className="block text-xs text-ink-subtle">
                      קיבל {formatPallets(customer.received)} מתוך {formatPallets(customer.ordered)}{" "}
                      משטחים
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-sm font-semibold tabular-nums ${pct === 100 ? "text-accent" : "text-ink"}`}
                    dir="ltr"
                  >
                    {pct}%
                  </span>
                </div>
                <Bar ratio={customer.rate} complete={pct === 100} />
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// 100% only when everything ordered arrived: 99.6% rounds down, not up, or
// a customer who missed a pallet would read as fully served.
function percent(rate: number): number {
  return rate >= 1 ? 100 : Math.min(99, Math.round(rate * 100));
}

// The screen's progress bar (shop.tsx's MetricCard): gray while partial,
// emerald only when complete, filled with a transform so updates never
// cause layout.
function Bar({
  ratio,
  complete = false,
  className = "",
}: {
  ratio: number;
  complete?: boolean;
  className?: string;
}) {
  return (
    <div className={`mt-2 h-1 overflow-hidden rounded-full bg-surface-muted ${className}`}>
      <div
        className={`h-full origin-right rounded-full transition-transform duration-500 ease-[cubic-bezier(0.22,0.61,0.36,1)] ${complete ? "bg-accent" : "bg-ink-subtle"}`}
        style={{ transform: `scaleX(${Math.max(0, Math.min(ratio, 1))})` }}
      />
    </div>
  );
}
