import { MIN_OFFICE_PASSWORD_LENGTH, passwordFitsBcrypt } from "@ori/shared/password";
import type { UserRole } from "@ori/shared/roles";

import { isEmailShaped, normalizeEmailInput } from "./email-input";
import { phoneToSave } from "./phone-to-save";
import type { ProduceCategory } from "./produce-categories";

// The Users screen's "משתמש חדש" row, as typed.
export interface NewUserForm {
  displayName: string;
  // null until something is typed in the box.
  email: string | null;
  // Empty until a role is chosen: the company list waits for one.
  role: UserRole | "";
  companyId: string;
  phoneNumber: string;
  blockedProductVarietyIds: ReadonlySet<string>;
  productCategory: ProduceCategory;
  password: string;
}

// What auth.createUser is sent (apps/api/src/routers/auth.ts).
export interface NewUserInput {
  email: string;
  displayName: string;
  role: UserRole;
  companyId: string;
  phoneNumber: string | null;
  password: string;
  blockedProductVarietyIds: string[];
  productCategory: ProduceCategory | null;
}

export const PASSWORD_TOO_SHORT_MESSAGE = `הסיסמה צריכה להכיל לפחות ${MIN_OFFICE_PASSWORD_LENGTH} תווים.`;

// The row checked before anything is sent, with the sentence that says what
// to fix, in the order of the row's columns. The server checks all of it
// again; this is so the office reads Hebrew at once instead of a refusal.
// The password is sent exactly as typed, as on the password page: it is what
// the office will tell the person.
export function newUserInput(form: NewUserForm): NewUserInput {
  const displayName = form.displayName.trim();
  if (!displayName) throw new Error("יש להזין שם תצוגה.");
  const email = normalizeEmailInput(form.email ?? "");
  if (!isEmailShaped(email)) throw new Error("כתובת האימייל אינה תקינה.");
  if (form.password.length < MIN_OFFICE_PASSWORD_LENGTH)
    throw new Error(PASSWORD_TOO_SHORT_MESSAGE);
  if (!passwordFitsBcrypt(form.password)) throw new Error("הסיסמה ארוכה מדי.");
  if (form.role === "") throw new Error("יש לבחור תפקיד.");
  if (!form.companyId) throw new Error("יש לבחור חברה שמתאימה לתפקיד.");
  const phoneNumber = phoneToSave(form.phoneNumber, null);
  return {
    email,
    displayName,
    role: form.role,
    companyId: form.companyId,
    phoneNumber,
    password: form.password,
    blockedProductVarietyIds: [...form.blockedProductVarietyIds],
    // Only a customer's category means anything (it filters their shop).
    productCategory: form.role === "customer" ? form.productCategory : null,
  };
}
