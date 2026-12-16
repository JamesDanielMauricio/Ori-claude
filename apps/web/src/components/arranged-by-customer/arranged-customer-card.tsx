import { MAX_COMMENT_LENGTH } from "@ori/shared/limits";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { inputClassName } from "@/components/reference-data/form-field";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/error-message";
import { mergeOnError, optimisticUpdate } from "@/lib/optimistic-mutation";
import { orderHistoryQueries, type ArrangedRecordRow } from "@/lib/queries/order-history";
import { createClient } from "@/lib/supabase/client";

import type { ArrangedCustomer } from "./arranged-by-customer-data";

// One customer's card on "סידור לפי לקוח": what was arranged to them, each
// item with the office's check beside its pallets, and the office's comment
// on the customer for the day under it (client's request, 2026-12-16; James
// chose a comment per day, seen by the office only — migration 0120).
//
// Both are written in place, with no edit mode ("Please make it inline, no
// need to change to edit mode"): a tap on the check saves it at once, and the
// comment saves when the box is left or Enter is pressed.
export function ArrangedCustomerCard({
  customer,
  dayId,
  comment,
}: {
  customer: ArrangedCustomer;
  dayId: string;
  // The comment as saved, "" for none.
  comment: string;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const recordsKey = orderHistoryQueries.records(dayId).queryKey;

  // The check shows at once and goes back if the save is refused.
  const checkOptimistic = optimisticUpdate<ArrangedRecordRow[], { id: string; checked: boolean }>(
    queryClient,
    recordsKey,
    (records, { id, checked }) =>
      records?.map((record) => (record.id === id ? { ...record, checked } : record)),
  );
  const check = useMutation({
    mutationFn: async ({ id, checked }: { id: string; checked: boolean }) => {
      const { error } = await createClient()
        .from("arrangement_records")
        .update({ checked })
        .eq("id", id);
      if (error) throw error;
    },
    onMutate: checkOptimistic.onMutate,
    onError: mergeOnError(checkOptimistic.onError, (error: unknown) => {
      showToast(`הסימון לא נשמר: ${errorMessage(error)}`, "error");
    }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: recordsKey }),
  });

  const anyPrice = customer.lines.some((line) => line.price !== null);
  const checkedCount = customer.lines.filter((line) => line.checked).length;

  return (
    <Card
      title={customer.customerName}
      padded={false}
      actions={
        // How far the office has got with this customer, so a full card is
        // recognisable without reading every row.
        <span
          className={`text-xs font-semibold tabular-nums ${
            checkedCount === customer.lines.length ? "text-accent" : "text-ink-muted"
          }`}
        >
          {`סומנו ${checkedCount} מתוך ${customer.lines.length}`}
        </span>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-start text-sm">
          <TableHeader>
            <tr>
              <TableHead>מוצר</TableHead>
              <TableHead>מגדל</TableHead>
              <TableHead className="text-end">משטחים</TableHead>
              <TableHead className="w-14 text-center">
                <span className="sr-only">סימון</span>
                <Icon name="check" className="mx-auto h-4 w-4" />
              </TableHead>
              {anyPrice && <TableHead className="text-end">מחיר</TableHead>}
            </tr>
          </TableHeader>
          <TableBody>
            {customer.lines.map((line) => (
              <TableRow
                key={line.id}
                // Green while checked, as the client asked — kept under the
                // pointer too (`!` over the row's own lighter hover tint).
                className={line.checked ? "bg-accent-soft! hover:bg-accent-soft!" : ""}
              >
                <TableCell className="font-medium text-ink">{line.productLabel}</TableCell>
                <TableCell className="text-ink-muted">{line.growerName}</TableCell>
                <TableCell className="text-end font-semibold tabular-nums text-ink">
                  {line.pallets}
                </TableCell>
                <TableCell className="py-1.5 text-center">
                  <button
                    type="button"
                    aria-pressed={line.checked}
                    aria-label={`סימון ${line.productLabel} מ${line.growerName}`}
                    title={line.checked ? "בטל סימון" : "סמן"}
                    onClick={() => check.mutate({ id: line.id, checked: !line.checked })}
                    className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright ${
                      line.checked
                        ? "bg-accent text-accent-ink hover:bg-accent-hover"
                        : "text-ink-subtle ring-1 ring-inset ring-border-strong hover:bg-accent-soft hover:text-accent"
                    }`}
                  >
                    <Icon name="check" className="h-4 w-4" />
                  </button>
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
      <CustomerComment dayId={dayId} customer={customer} comment={comment} />
    </Card>
  );
}

// The office's comment on the customer for the day, written in place. Saved
// when the box is left or Enter is pressed; Esc puts back what was saved. An
// emptied box deletes the comment (the table keeps no blank ones, 0120).
function CustomerComment({
  dayId,
  customer,
  comment,
}: {
  dayId: string;
  customer: ArrangedCustomer;
  comment: string;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const inputId = useId();
  const commentsKey = orderHistoryQueries.customerComments(dayId).queryKey;
  const [draft, setDraft] = useState(comment);
  const editing = useRef(false);
  // Set by Esc, so the blur that follows it doesn't save what Esc threw away.
  const discarding = useRef(false);

  // A comment saved elsewhere (another office device) shows here, unless
  // this box is being typed in.
  useEffect(() => {
    if (!editing.current) setDraft(comment);
  }, [comment]);

  const save = useMutation({
    mutationFn: async (text: string) => {
      const supabase = createClient();
      const { error } =
        text === ""
          ? await supabase
              .from("arranged_customer_comments")
              .delete()
              .eq("trading_day_id", dayId)
              .eq("customer_company_id", customer.customerId)
          : await supabase.from("arranged_customer_comments").upsert(
              {
                trading_day_id: dayId,
                customer_company_id: customer.customerId,
                comment: text,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "trading_day_id,customer_company_id" },
            );
      if (error) throw error;
    },
    onSuccess: (_data, text) => {
      queryClient.setQueryData<Record<string, string>>(commentsKey, (current) => {
        const next = { ...current };
        if (text === "") delete next[customer.customerId];
        else next[customer.customerId] = text;
        return next;
      });
    },
    onError: (error: unknown) => {
      showToast(`ההערה לא נשמרה: ${errorMessage(error)}`, "error");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: commentsKey }),
  });

  function commit() {
    editing.current = false;
    if (discarding.current) {
      discarding.current = false;
      return;
    }
    const text = draft.trim();
    if (text !== draft) setDraft(text);
    if (text !== comment) save.mutate(text);
  }

  return (
    <div className="flex items-center gap-2 border-t border-border bg-surface-muted/40 px-4 py-3">
      <label htmlFor={inputId} className="shrink-0 text-xs font-semibold text-ink-muted">
        הערה
      </label>
      <input
        id={inputId}
        className={`${inputClassName} h-9 w-full`}
        value={draft}
        placeholder="הוספת הערה ללקוח (למשרד בלבד)…"
        maxLength={MAX_COMMENT_LENGTH}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            discarding.current = true;
            setDraft(comment);
            event.currentTarget.blur();
          }
        }}
      />
      <span aria-live="polite" className="w-14 shrink-0 text-xs text-ink-muted">
        {save.isPending
          ? "שומר…"
          : save.isSuccess && draft === comment && comment !== ""
            ? "נשמר"
            : ""}
      </span>
    </div>
  );
}
