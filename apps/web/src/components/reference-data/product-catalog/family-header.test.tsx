import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { blankForm } from "./catalog-form";
import { buildFamilyHeader, type FamilyHeaderContext } from "./family-header";
import { buildVarietyColumns, type VarietyColumnsContext } from "./variety-columns";

// A family's header row lays its pieces out in the variety columns, by key.
// When the משפחה and גודל columns went (2026-12-16) the category and the
// variety count, which sat in those two, silently stopped showing — a key
// with no column is simply dropped. CI's products e2e caught it.
describe("a family's header row", () => {
  const columnKeys = buildVarietyColumns({
    form: blankForm("F"),
    setForm: () => undefined,
    photo: {} as VarietyColumnsContext["photo"],
    saving: false,
  }).map((column) => column.key);

  const ctx = {
    editingFamilyId: null,
    tableEditingId: null,
    savingFamily: false,
    familyDirty: false,
    toggleFamily: () => undefined,
    handleEditFamily: () => undefined,
    setDeleteFamilyTarget: () => undefined,
  } as unknown as FamilyHeaderContext;
  const family = { id: "fam-1", name: "עגבניות", category: "vegetable" as const, image_url: null };

  function header(varietyCount: number) {
    const content = buildFamilyHeader(ctx, family, varietyCount, false);
    if (content.kind !== "cells") throw new Error("expected the read-state cells");
    return content;
  }

  it("puts every piece in a column the table still has", () => {
    for (const key of Object.keys(header(0).cells)) expect(columnKeys).toContain(key);
  });

  it("shows the family's category and its variety count", () => {
    const { cells } = header(0);
    // Laid out the way record-table.tsx does: one cell per column, by key.
    const html = renderToStaticMarkup(<>{columnKeys.map((key) => <span key={key}>{cells[key] ?? null}</span>)}</>);
    expect(html).toContain("ירק");
    expect(html).toContain("אין זנים");
  });
});
