import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ExpandableEntityRow } from "./expandable-entity-row";

// The row reads useToast for its upload button's "why not" message, and the
// real hook throws outside its provider. Nothing here presses a button, so a
// stand-in that shows nothing is enough.
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ showToast: () => undefined }),
}));

const noop = () => undefined;

function render({ sent, tone }: { sent?: boolean; tone: "warning" | "accent" | "neutral" }) {
  return renderToStaticMarkup(
    <ExpandableEntityRow
      name="בסטת הכרמל"
      tone={tone}
      caption="נשלח ב-09:12"
      expanded={false}
      onToggle={noop}
      onEdit={noop}
      editLabel="ערוך את הזמנת בסטת הכרמל"
      onRemind={noop}
      remindLabel="שלח תזכורת לבסטת הכרמל"
      remindDisabled
      reminding={false}
      {...(sent === undefined ? {} : { sent })}
    >
      <p>שורות ההזמנה</p>
    </ExpandableEntityRow>,
  );
}

describe("ExpandableEntityRow", () => {
  it("a sent row is tinted, has the right-hand edge and a tick before the name", () => {
    const html = render({ sent: true, tone: "accent" });
    expect(html).toContain("bg-accent-soft shadow-[inset_-4px_0_0_var(--color-accent)]");
    expect(html).toContain("data-sent-tick");
    // The visible name, as element text: the buttons' labels carry it too.
    expect(html).toContain(">בסטת הכרמל<");
    expect(html.indexOf("data-sent-tick")).toBeLessThan(html.indexOf(">בסטת הכרמל<"));
  });

  it("a green name alone (a closed day) is not a sent row", () => {
    const html = render({ tone: "accent" });
    expect(html).not.toContain("data-sent-tick");
    expect(html).not.toContain("inset_-4px");
    expect(html).toContain("hover:bg-surface-muted");
  });
});
