import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { WhatsAppFailuresLink } from "./whatsapp-failures-alert";

const draw = (count: number) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <WhatsAppFailuresLink count={count} />
    </MemoryRouter>,
  );

describe("the sidebar's WhatsApp failures alert", () => {
  it("is not there while nothing has failed", () => {
    expect(draw(0)).toBe("");
  });

  it("shows the count and opens the WhatsApp log at its final failures", () => {
    const html = draw(3);
    expect(html).toContain('href="/backoffice/notification-deliveries#final-failures"');
    expect(html).toContain(">3<");
    expect(html).toContain("כשלונות WhatsApp");
    expect(html).toContain('aria-label="3 הודעות WhatsApp נכשלו — לפתיחת הכשלונות ביומן ההודעות"');
  });

  it("says one message in the singular", () => {
    expect(draw(1)).toContain(
      'aria-label="הודעת WhatsApp אחת נכשלה — לפתיחת הכשלונות ביומן ההודעות"',
    );
  });
});
