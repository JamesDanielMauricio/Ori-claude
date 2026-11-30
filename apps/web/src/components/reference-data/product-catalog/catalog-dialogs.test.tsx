import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ZeroLimitWarningDialog } from "./catalog-dialogs";

// The real Dialog portals into document.body, which the server renderer (and
// this node test environment) has no notion of. Stand in a plain element that
// keeps what matters here: whether it is open, the title and the content.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: React.ReactNode;
  }) => (
    <section data-open={String(open)}>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

function render({ open, pending }: { open: boolean; pending: boolean }) {
  return renderToStaticMarkup(
    <ZeroLimitWarningDialog open={open} pending={pending} onClose={() => undefined} onConfirm={() => undefined} />,
  );
}

describe("ZeroLimitWarningDialog", () => {
  it("warns that saving 0 hides the product and deletes the open day's orders, with ביטול and המשך", () => {
    const html = render({ open: true, pending: false });
    expect(html).toContain('data-open="true"');
    expect(html).toContain("<h2>הסתרת המוצר מהחנות</h2>");
    expect(html).toContain("יש יום פתוח. שמירת 0 תסתיר את המוצר מהחנות ותמחק את כל ההזמנות שלו ליום הפתוח. להמשיך?");
    expect(html).toMatch(/<button[^>]*>ביטול<\/button>/);
    expect(html).toMatch(/<button[^>]*>המשך<\/button>/);
  });

  it("can't be confirmed twice: while the save runs its button is off", () => {
    expect(render({ open: true, pending: true })).toMatch(/<button[^>]*disabled=""[^>]*>שומר…<\/button>/);
  });

  it("is closed when not open", () => {
    expect(render({ open: false, pending: false })).toContain('data-open="false"');
  });
});
