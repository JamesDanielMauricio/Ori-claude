import { saveUserInputSchema, toSaveUserRpcArgs } from "@ori/domain/reference-data";
import { MAX_PASSWORD_BYTES, MIN_OFFICE_PASSWORD_LENGTH } from "@ori/shared/password";
import type { UserRole } from "@ori/shared/roles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";

import { CellChipList } from "@/components/reference-data/cell-popover";
import { inputClassName } from "@/components/reference-data/form-field";
import { ProductMultiSelectCell } from "@/components/reference-data/product-multi-select-cell";
import { EDIT_WIDTH, RecordTable, type RecordTableColumn } from "@/components/reference-data/record-table";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/lib/auth-context";
import { planEmailChange } from "@/lib/email-input";
import { errorMessage } from "@/lib/error-message";
import { hasChanges } from "@/lib/has-changes";
import { newUserInput } from "@/lib/new-user-input";
import { mergeOnError, optimisticUpdate } from "@/lib/optimistic-mutation";
import { phoneForDisplay, phoneToSave } from "@/lib/phone-to-save";
import {
  PRODUCE_CATEGORIES,
  PRODUCE_CATEGORY_LABEL,
  type ProduceCategory,
} from "@/lib/produce-categories";
import { referenceDataQueries, type ProfileRow } from "@/lib/queries/reference-data";
import { createClient } from "@/lib/supabase/client";
import { trpc } from "@/lib/trpc-client";
import { useCatalogOptions } from "@/lib/use-catalog-options";
import { companyFitsRole, type SavedPairing } from "@/lib/user-company";

// One place for the role wording, so the table's badge and the <select>
// below can never drift apart.
const ROLE_LABEL: Record<UserRole, string> = {
  backoffice: "משרד אחורי",
  grower: "מגדל",
  customer: "לקוח",
};

const CREATED_AT_FORMAT = new Intl.DateTimeFormat("he-IL", { dateStyle: "short" });

// The id of the "משתמש חדש" row while it is open: a draft prepended to the
// table, so RecordTable's "is this row being edited" check (it compares ids)
// needs no create mode of its own. The same pattern as growers.tsx.
const NEW_ROW_ID = "__new__";

// The link to the bulk-import page (ייבוא משתמשים), hidden 2026-12-18: users
// are added on this screen's own "משתמש חדש" row now, as in Bubble (owner).
// The page itself is still there, at /backoffice/users/import. See
// docs/HIDDEN_FEATURES.md.
const SHOW_USER_IMPORT = false;

interface FormState {
  displayName: string;
  // The login address, as typed. It lives in Auth, not in profiles, so it is
  // saved through its own API call. null until the user types in the box —
  // the box then shows the saved address from the emails query, which may
  // arrive late or fail, and editing must not depend on it.
  email: string | null;
  // Empty only on the "משתמש חדש" row until a role is chosen: the company
  // list follows the role, so it waits for one.
  role: UserRole | "";
  companyId: string;
  phoneNumber: string;
  blockedProductVarietyIds: Set<string>;
  // A customer user's category (migration 0090). No category and "both"
  // both mean everything, so a user with none is shown — and saved — as both.
  productCategory: ProduceCategory;
  // The new user's password, typed by the office on the "משתמש חדש" row.
  // Always empty on an existing user's row: theirs is changed on the
  // password page (users-reset.tsx).
  password: string;
}

// The phone as stored before this save, taken when שמור is pressed: by the
// time mutationFn runs, the optimistic patch may already have replaced it.
interface SaveVariables {
  storedPhone: string | null;
}

function toFormState(row: ProfileRow, blocked: string[], email: string | null = null): FormState {
  return {
    displayName: row.display_name,
    email,
    role: row.role,
    companyId: row.company_id,
    phoneNumber: row.phone_number ?? "",
    blockedProductVarietyIds: new Set(blocked),
    productCategory: row.product_category ?? "both",
    password: "",
  };
}

function blankForm(): FormState {
  return {
    displayName: "",
    email: "",
    role: "",
    companyId: "",
    phoneNumber: "",
    blockedProductVarietyIds: new Set(),
    productCategory: "both",
    password: "",
  };
}

// The "משתמש חדש" row. Every column the office fills has an input in it; the
// one that doesn't (נוצר) reads from this.
function blankRow(): ProfileRow {
  return {
    user_id: NEW_ROW_ID,
    display_name: "",
    role: "customer",
    company_id: "",
    phone_number: null,
    must_change_password: false,
    created_at: "",
    companies: null,
    product_category: null,
  };
}

// Whether the user is still on a temporary password: set by the import and
// WhatsApp-reset flows, cleared by their own password change.
function passwordStatus(row: ProfileRow) {
  return row.must_change_password ? (
    <StatusPill tone="warning" dot>
      ממתין לשינוי
    </StatusPill>
  ) : (
    <span className="text-sm text-ink-subtle">—</span>
  );
}

// The Users management screen — add, view/edit, delete, and the per-user
// product blacklist. A new user is added on the table's own "משתמש חדש" row,
// as in Bubble (owner, 2026-12-18), with a password the office types: one API
// call creates the login and the profile together, because a `profiles` row
// with no matching `auth.users` identity would be an orphan (see
// packages/domain/src/auth/admin-create-user.ts). Deleting goes through the
// service-role Admin API too, not a plain RLS-scoped delete (see
// packages/domain/src/auth/delete-user.ts).
export default function UsersPage() {
  const supabase = createClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { user, refreshProfile } = useAuth();

  // Which row (by user_id) is being edited inline right now — NEW_ROW_ID for
  // the "משתמש חדש" row, an existing user's id, or null.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  // The row itself, not its id: the optimistic delete takes it out of the
  // cache while the dialog is still naming it.
  const [deleteTarget, setDeleteTarget] = useState<ProfileRow | null>(null);

  const usersQueryKey = referenceDataQueries.users().queryKey;
  const blockedQueryKey = referenceDataQueries.blockedProducts().queryKey;

  const usersQuery = useQuery(referenceDataQueries.users());

  // Login emails live in `auth.users`, which PostgREST doesn't expose — so
  // they come from the API's service-role endpoint and get joined onto the
  // profiles rows by id here. See apps/api/src/routers/auth.ts.
  const emailsQuery = trpc.auth.listUserEmails.useQuery();
  const updateEmail = trpc.auth.updateUserEmail.useMutation();
  const trpcUtils = trpc.useUtils();
  // Set when the email was changed during the current save, so a later
  // failure can say so (the email is already committed by then).
  const emailChangedRef = useRef(false);

  // Every user's blocked-product selection in ONE read (see
  // referenceDataQueries.blockedProducts).
  const blockedQuery = useQuery(referenceDataQueries.blockedProducts());

  const companiesQuery = useQuery(referenceDataQueries.companiesForUsers());

  // The whole catalog for the blocked-product chips and picker — the same
  // entry the Growers screen reads (useCatalogOptions).
  const {
    catalogQuery,
    families: catalogFamilies,
    labelById: varietyLabelById,
  } = useCatalogOptions();

  const isNew = editingId === NEW_ROW_ID;
  const selected = usersQuery.data?.find((row) => row.user_id === editingId) ?? null;
  // The role and company the edited user is saved with — the one pairing the
  // company list keeps on offer even when it doesn't follow the rule
  // (lib/user-company.ts).
  const savedPairing: SavedPairing | null = selected
    ? { role: selected.role, companyId: selected.company_id }
    : null;

  // The other screens that read these same profiles under a key of their
  // own: the contact-person picker on the company screens and the
  // password-reset page (name, phone, company). Not mounted here, so this
  // only marks it stale — reference data is out of live updates (migration
  // 0061), and without it they'd serve the pre-save copy for up to the 30 s
  // staleTime.
  function invalidateProfileReaders() {
    void queryClient.invalidateQueries({
      queryKey: referenceDataQueries.contactPersonProfiles().queryKey,
    });
  }

  const saveOptimistic = optimisticUpdate<ProfileRow[], SaveVariables>(
    queryClient,
    usersQueryKey,
    (rows) =>
      rows?.map((row) =>
        row.user_id === editingId && form
          ? {
              ...row,
              display_name: form.displayName,
              // Never empty here: only the new user's row starts without a role.
              role: form.role || row.role,
              company_id: form.companyId,
              phone_number: phoneForDisplay(form.phoneNumber),
              // What the save sends: a customer's chosen category; anyone
              // else's is left as it is.
              product_category: form.role === "customer" ? form.productCategory : row.product_category,
            }
          : row,
      ),
  );

  // The blacklist is its own query, so it needs its own optimistic patch —
  // see growers.tsx's identical pairing.
  const saveBlockedOptimistic = optimisticUpdate<Map<string, string[]>, SaveVariables>(
    queryClient,
    blockedQueryKey,
    (byUser) => {
      if (!byUser || !editingId || !form) return byUser;
      const next = new Map(byUser);
      next.set(editingId, [...form.blockedProductVarietyIds]);
      return next;
    },
  );

  const saveMutation = useMutation({
    mutationFn: async ({ storedPhone }: SaveVariables): Promise<{ user_id: string }> => {
      if (!editingId || !form) throw new Error("No user selected");
      emailChangedRef.current = false;
      // Changing the role empties a company that doesn't fit the new one (the
      // role column below), so a user is never saved into a company of the
      // wrong type. Checked before anything is written, like the email.
      if (!form.companyId) throw new Error("יש לבחור חברה שמתאימה לתפקיד.");
      // Checked before anything is written, like the phone below — but only
      // when the user really changed the address (see planEmailChange).
      const emailPlan = planEmailChange(emailsQuery.data?.[editingId], form.email);
      if (emailPlan.kind === "invalid") throw new Error("כתובת האימייל אינה תקינה.");
      // One stored form per number — 0501234567, or +12125551234 for a
      // foreign one (migration 0077). Checked before anything is saved, so a
      // refused number leaves the role, company and blocked products
      // untouched too.
      const phone = phoneToSave(form.phoneNumber, storedPhone);
      const input = saveUserInputSchema.parse({
        userId: editingId,
        displayName: form.displayName,
        role: form.role,
        companyId: form.companyId,
        blockedProductVarietyIds: [...form.blockedProductVarietyIds],
        // Only a customer's category means anything (it filters their shop);
        // for anyone else it is left out, and save_user keeps what is there.
        productCategory: form.role === "customer" ? form.productCategory : undefined,
      });
      // The email goes first: it is the write most likely to be refused (an
      // address another user has), and if it is, nothing else has been saved
      // yet, so the whole edit can simply be corrected and retried.
      if (emailPlan.kind === "change") {
        await updateEmail.mutateAsync({ targetUserId: editingId, email: emailPlan.email });
        emailChangedRef.current = true;
      }
      const { data, error } = await supabase.rpc("save_user", toSaveUserRpcArgs(input));
      if (error) throw error;
      // Phone number isn't part of save_user's RPC signature — a plain
      // update, covered by the same "profiles_update_backoffice" RLS policy
      // that lets this screen edit another user's role/company at all. Sent
      // only when it changed: most saves are a role, company or blocked list.
      if (phone !== storedPhone) {
        const { error: phoneError } = await supabase
          .from("profiles")
          .update({ phone_number: phone })
          .eq("user_id", editingId);
        if (phoneError) throw phoneError;
      }
      return data;
    },
    onMutate: async (variables) => {
      const rows = await saveOptimistic.onMutate(variables);
      const blocked = await saveBlockedOptimistic.onMutate(variables);
      return { rows, blocked };
    },
    onSuccess: (saved) => {
      showToast("הנתונים נשמרו.", "success");
      setEditingId(null);
      setForm(null);
      void queryClient.invalidateQueries({ queryKey: usersQueryKey });
      void queryClient.invalidateQueries({ queryKey: blockedQueryKey });
      void trpcUtils.auth.listUserEmails.invalidate();
      invalidateProfileReaders();
      // Their own row: the shell shows the name from the auth context, not
      // from this query.
      if (saved.user_id === user?.id) void refreshProfile();
    },
    onError: (
      error: { message?: string },
      variables,
      context:
        | {
            rows: { previous: ProfileRow[] | undefined } | undefined;
            blocked: { previous: Map<string, string[]> | undefined } | undefined;
          }
        | undefined,
    ) => {
      saveOptimistic.onError(error, variables, context?.rows);
      saveBlockedOptimistic.onError(error, variables, context?.blocked);
      // The save is two writes, so a failed phone update can follow a
      // save_user that already committed. Re-read rather than leave the
      // rolled-back values on screen as if nothing had been saved.
      void queryClient.invalidateQueries({ queryKey: usersQueryKey });
      void queryClient.invalidateQueries({ queryKey: blockedQueryKey });
      invalidateProfileReaders();
      if (emailChangedRef.current) {
        void trpcUtils.auth.listUserEmails.invalidate();
        showToast(`האימייל עודכן, אבל שאר השינויים לא נשמרו: ${errorMessage(error)}`, "error");
        return;
      }
      showToast(`השמירה נכשלה: ${errorMessage(error)}`, "error");
    },
  });

  // The "משתמש חדש" row's save: one call creates the login, sets the password
  // the office typed and adds the profile (auth.createUser). Not optimistic,
  // like a new grower: the row appears once the server has made it. A refusal
  // leaves the row open as typed, to be corrected and saved again.
  const createUser = trpc.auth.createUser.useMutation();
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!form) throw new Error("No user selected");
      return createUser.mutateAsync(newUserInput(form));
    },
    onSuccess: (created) => {
      showToast(`המשתמש נוצר. אפשר להיכנס עם ${created.email} והסיסמה שהוזנה.`, "success");
      setEditingId(null);
      setForm(null);
      void queryClient.invalidateQueries({ queryKey: usersQueryKey });
      void queryClient.invalidateQueries({ queryKey: blockedQueryKey });
      void trpcUtils.auth.listUserEmails.invalidate();
      invalidateProfileReaders();
    },
    onError: (error: { message?: string }) => {
      showToast(`יצירת המשתמש נכשלה: ${errorMessage(error)}`, "error");
    },
  });

  const deleteOptimistic = optimisticUpdate<ProfileRow[], { targetUserId: string }>(
    queryClient,
    usersQueryKey,
    (rows, variables) => rows?.filter((row) => row.user_id !== variables.targetUserId),
  );

  const deleteMutation = trpc.auth.deleteUser.useMutation({
    onMutate: deleteOptimistic.onMutate,
    onSuccess: () => {
      showToast("המשתמש נמחק.", "success");
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: usersQueryKey });
      invalidateProfileReaders();
    },
    onError: mergeOnError(deleteOptimistic.onError, (error: { message?: string }) => {
      showToast(`המחיקה נכשלה: ${errorMessage(error)}`, "error");
      setDeleteTarget(null);
    }),
  });

  // Seeded synchronously from data the table already has — the blacklist is
  // loaded up front for its column, not lazily on click.
  function handleEditRow(row: ProfileRow) {
    setEditingId(row.user_id);
    setForm(toFormState(row, blockedQuery.data?.get(row.user_id) ?? []));
  }

  function handleNew() {
    setEditingId(NEW_ROW_ID);
    setForm(blankForm());
  }

  function handleCancel() {
    setEditingId(null);
    setForm(null);
  }

  const baselineForm = isNew
    ? blankForm()
    : selected
      ? // The email is compared separately below, so it is copied from the form here.
        toFormState(selected, blockedQuery.data?.get(selected.user_id) ?? [], form?.email ?? null)
      : null;
  // A late-arriving email list cannot flip this: the box only counts as changed
  // when the user typed an address that differs from a KNOWN saved one.
  const emailEdited =
    selected !== null &&
    planEmailChange(emailsQuery.data?.[selected.user_id], form?.email ?? null).kind !== "none";
  const dirty = baselineForm === null || emailEdited || hasChanges(form, baselineForm);

  function handleSave() {
    setSaving(true);
    if (isNew) {
      createMutation.mutate(undefined, { onSettled: () => setSaving(false) });
      return;
    }
    saveMutation.mutate(
      { storedPhone: selected?.phone_number ?? null },
      { onSettled: () => setSaving(false) },
    );
  }

  function toggleBlocked(id: string) {
    setForm((current) => {
      if (!current) return current;
      const next = new Set(current.blockedProductVarietyIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...current, blockedProductVarietyIds: next };
    });
  }

  const columns: RecordTableColumn<ProfileRow>[] = [
    // The columns a new user's row needs filled in can't be hidden with the
    // column picker (alwaysVisible): a hidden one would leave the office
    // with a refusal and no box to fix it in.
    {
      key: "name",
      label: "שם תצוגה",
      alwaysVisible: true,
      render: (row) => <span className="font-medium text-ink">{row.display_name}</span>,
      renderEdit: () => {
        if (!form) return null;
        return (
          <input
            aria-label="שם תצוגה"
            autoFocus
            required
            className={`${inputClassName} ${EDIT_WIDTH}`}
            value={form.displayName}
            onChange={(event) =>
              setForm((current) => current && { ...current, displayName: event.target.value })
            }
          />
        );
      },
    },
    {
      key: "email",
      label: "אימייל",
      alwaysVisible: true,
      // The login identity is an Auth record, not a profile field, so it is
      // changed through its own API call (auth.updateUserEmail), not
      // save_user. That call runs first in the save: an address another user
      // has is refused, and refusing before anything else is written means
      // the rest of the edit is not half-saved.
      render: (row) => emailsQuery.data?.[row.user_id] ?? "—",
      renderEdit: () => {
        if (!form) return null;
        // A new user has no saved address to wait for.
        if (isNew) {
          return (
            <input
              type="email"
              dir="ltr"
              aria-label="אימייל"
              autoComplete="off"
              className={`${inputClassName} ${EDIT_WIDTH}`}
              value={form.email ?? ""}
              onChange={(event) => setForm((current) => current && { ...current, email: event.target.value })}
            />
          );
        }
        // Until the saved address is known the box is locked: the rest of the
        // edit still saves without it. Once it arrives it shows the address
        // (form.email stays null until the user types, so nothing is overwritten).
        const saved = editingId ? emailsQuery.data?.[editingId] : undefined;
        return (
          <input
            type="email"
            dir="ltr"
            aria-label="אימייל"
            className={`${inputClassName} ${EDIT_WIDTH}`}
            disabled={saved === undefined}
            placeholder={saved === undefined ? "טוען…" : undefined}
            value={form.email ?? saved ?? ""}
            onChange={(event) => setForm((current) => current && { ...current, email: event.target.value })}
          />
        );
      },
    },
    {
      key: "password",
      label: "סיסמה",
      alwaysVisible: true,
      // Typed by the office on the "משתמש חדש" row: the person signs in with
      // it at once and isn't asked to change it. Anyone else's password is
      // changed on the password page (שינוי סיסמה), so their row only shows
      // whether they are still on a temporary one.
      render: passwordStatus,
      renderEdit: (row) => {
        if (!form || !isNew) return passwordStatus(row);
        return (
          <input
            type="text"
            dir="ltr"
            aria-label="סיסמה"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={MAX_PASSWORD_BYTES}
            placeholder={`לפחות ${MIN_OFFICE_PASSWORD_LENGTH} תווים`}
            className={`${inputClassName} ${EDIT_WIDTH}`}
            value={form.password}
            onChange={(event) =>
              setForm((current) => current && { ...current, password: event.target.value })
            }
          />
        );
      },
    },
    {
      key: "role",
      label: "תפקיד",
      alwaysVisible: true,
      render: (row) => <StatusPill tone="neutral">{ROLE_LABEL[row.role]}</StatusPill>,
      renderEdit: () => {
        if (!form) return null;
        return (
          <Select
            aria-label="תפקיד"
            className={EDIT_WIDTH}
            value={form.role}
            onChange={(next) =>
              setForm((current) => {
                if (!current || next === "") return current;
                // A company that no longer fits the new role is emptied rather
                // than kept (the import screen does the same), so "שמור" asks
                // for one that does. Left as it is while the company list is
                // still loading — there is nothing yet to check it against.
                const company = companiesQuery.data?.find(
                  (option) => option.id === current.companyId,
                );
                const keeps =
                  companiesQuery.data === undefined ||
                  (company !== undefined && companyFitsRole(company, next, savedPairing));
                return { ...current, role: next, companyId: keeps ? current.companyId : "" };
              })
            }
            options={[
              // The new user's row, until a role is chosen.
              ...(form.role === "" ? [{ value: "" as const, label: "בחר תפקיד", disabled: true }] : []),
              ...(Object.keys(ROLE_LABEL) as UserRole[]).map((role) => ({
                value: role,
                label: ROLE_LABEL[role],
              })),
            ]}
          />
        );
      },
    },
    {
      key: "company",
      label: "חברה",
      alwaysVisible: true,
      render: (row) => row.companies?.name ?? "—",
      renderEdit: () => {
        if (!form) return null;
        const role = form.role;
        // The new user's row: the list follows the role, so it waits for one.
        if (role === "") {
          return (
            <Select
              aria-label="חברה"
              className={EDIT_WIDTH}
              value=""
              disabled
              onChange={() => undefined}
              options={[{ value: "", label: "בחר תפקיד קודם", disabled: true }]}
            />
          );
        }
        return (
          <Select
            aria-label="חברה"
            className={EDIT_WIDTH}
            value={form.companyId}
            onChange={(next) =>
              setForm((current) => current && { ...current, companyId: next })
            }
            // Only companies that fit the role (lib/user-company.ts), and a
            // "בחר חברה" prompt once a role change has emptied the choice.
            options={[
              ...(form.companyId === "" ? [{ value: "", label: "בחר חברה", disabled: true }] : []),
              ...(companiesQuery.data ?? [])
                .filter((company) => companyFitsRole(company, role, savedPairing))
                .map((company) => ({ value: company.id, label: company.name })),
            ]}
          />
        );
      },
    },
    {
      key: "phone",
      label: "טלפון",
      render: (row) => row.phone_number || "—",
      renderEdit: () => {
        if (!form) return null;
        return (
          <input
            type="tel"
            aria-label="טלפון"
            className={`${inputClassName} ${EDIT_WIDTH}`}
            value={form.phoneNumber}
            onChange={(event) =>
              setForm((current) => current && { ...current, phoneNumber: event.target.value })
            }
          />
        );
      },
    },
    {
      key: "blocked",
      label: "מוצרים חסומים",
      render: (row) => (
        <CellChipList
          items={(blockedQuery.data?.get(row.user_id) ?? []).map(
            (id) => varietyLabelById.get(id) ?? id,
          )}
          emptyLabel="אין מוצרים חסומים"
          tone="danger"
        />
      ),
      renderEdit: () => {
        if (!form) return null;
        return (
          <ProductMultiSelectCell
            label="מוצרים חסומים"
            families={catalogFamilies}
            selectedIds={form.blockedProductVarietyIds}
            onToggle={toggleBlocked}
          />
        );
      },
    },
    {
      // A customer user's category (migration 0090, Bubble's "default
      // product category"): they see only that category's products and the
      // "both" ones. Meaningless for anyone else, so shown only for customers.
      key: "category",
      label: "קטגוריה",
      render: (row) =>
        row.role === "customer" ? PRODUCE_CATEGORY_LABEL[row.product_category ?? "both"] : "—",
      renderEdit: () => {
        if (!form) return null;
        if (form.role !== "customer") return "—";
        return (
          <Select
            aria-label="קטגוריה"
            className={EDIT_WIDTH}
            value={form.productCategory}
            onChange={(next) =>
              setForm((current) => current && { ...current, productCategory: next })
            }
            options={PRODUCE_CATEGORIES.map((category) => ({
              value: category,
              label: PRODUCE_CATEGORY_LABEL[category],
            }))}
          />
        );
      },
    },
    {
      key: "created",
      label: "נוצר",
      render: (row) =>
        row.created_at ? CREATED_AT_FORMAT.format(new Date(row.created_at)) : "—",
    },
  ];

  const rows = isNew ? [blankRow(), ...(usersQuery.data ?? [])] : (usersQuery.data ?? []);

  return (
    <>
      <PageHeader title="משתמשים" subtitle="חשבונות המערכת: הוספה, עריכת פרופיל, תפקיד ושיוך לחברה." />
      <RecordTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.user_id}
        searchText={(row) =>
          `${row.display_name} ${row.companies?.name ?? ""} ${emailsQuery.data?.[row.user_id] ?? ""}`
        }
        editingId={editingId}
        savingEdit={saving}
        dirtyEdit={dirty}
        onEdit={handleEditRow}
        onSaveEdit={handleSave}
        onCancelEdit={handleCancel}
        onDelete={(row) => setDeleteTarget(row)}
        // Not your own account, as on the password-reset page: deleting it
        // would sign you out mid-flow.
        canDelete={(row) => row.user_id !== user?.id}
        onAdd={handleNew}
        addLabel="משתמש חדש"
        toolbarExtra={
          <>
            {SHOW_USER_IMPORT && (
              <Link to="/backoffice/users/import">
                <Button type="button" variant="secondary">
                  ייבוא משתמשים
                </Button>
              </Link>
            )}
            <Link to="/backoffice/users/reset">
              <Button type="button" variant="secondary">
                שינוי סיסמה
              </Button>
            </Link>
          </>
        }
        loading={usersQuery.isLoading || blockedQuery.isLoading || catalogQuery.isLoading}
        // The blocked-product lists are a column too: without them every
        // user would read as having nothing blocked. And the catalog names
        // what is in them — without it the chips read as raw ids.
        loadError={
          (usersQuery.isError && !usersQuery.data) ||
          (blockedQuery.isError && !blockedQuery.data) ||
          (catalogQuery.isError && catalogQuery.data === undefined)
            ? {
                what: "רשימת המשתמשים",
                onRetry: () => {
                  void usersQuery.refetch();
                  void blockedQuery.refetch();
                  void catalogQuery.refetch();
                },
                retrying: usersQuery.isFetching || blockedQuery.isFetching || catalogQuery.isFetching,
              }
            : null
        }
        searchPlaceholder="חיפוש משתמש"
        emptyLabel="אין משתמשים עדיין."
      />

      <Dialog open={deleteTarget !== null} onClose={() => setDeleteTarget(null)} title="מחיקת משתמש">
        <p className="mb-4 text-sm">
          האם למחוק את המשתמש &quot;{deleteTarget?.display_name}&quot;? פעולה זו אינה הפיכה — חשבון
          ההתחברות יימחק לחלוטין. ההזמנות וההיסטוריה שלו נשארות, בלי השם שלו.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            ביטול
          </Button>
          <Button
            variant="danger"
            onClick={() => deleteTarget && deleteMutation.mutate({ targetUserId: deleteTarget.user_id })}
            disabled={deleteMutation.isPending}
          >
            {deleteMutation.isPending ? "מוחק…" : "מחק"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
