import { describe, expect, it } from "vitest";

import { getTopDialog, markDialogOpen } from "./open-dialogs";

// Stand-ins: the list only ever compares them by identity.
function fakeDialog(name: string) {
  return { name } as unknown as HTMLDialogElement;
}

describe("open dialogs", () => {
  it("is empty until a popup opens", () => {
    expect(getTopDialog()).toBeNull();
  });

  it("puts the latest popup on top and falls back as they close", () => {
    const editor = fakeDialog("editor");
    const confirm = fakeDialog("confirm");

    const closeEditor = markDialogOpen(editor);
    expect(getTopDialog()).toBe(editor);

    // A confirmation opened from the editor's Save sits on top of it.
    const closeConfirm = markDialogOpen(confirm);
    expect(getTopDialog()).toBe(confirm);

    // Backing out of the confirmation leaves the editor on top again.
    closeConfirm();
    expect(getTopDialog()).toBe(editor);

    closeEditor();
    expect(getTopDialog()).toBeNull();
  });

  it("keeps the top popup when one underneath closes first", () => {
    const below = fakeDialog("below");
    const above = fakeDialog("above");
    const closeBelow = markDialogOpen(below);
    const closeAbove = markDialogOpen(above);

    closeBelow();
    expect(getTopDialog()).toBe(above);

    closeAbove();
    expect(getTopDialog()).toBeNull();
  });
});
