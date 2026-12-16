import { describe, expect, it } from "vitest";

import { composeLineNote, splitLineNote } from "./line-note";

// The line popup's comment box and grower choice, kept in one comment
// (client's request, 2026-12-16: comment and grower in the same popup).
const growers = ["חוות הגליל", "משק כהן"];

describe("splitLineNote", () => {
  it("shows the customer's words in the box and the preference as the choice", () => {
    expect(splitLineNote("דחוף · מגדל מועדף: משק כהן", growers)).toEqual({
      text: "דחוף",
      choice: "משק כהן",
    });
  });

  it("starts on ללא העדפה when the comment names no grower", () => {
    expect(splitLineNote("דחוף", growers)).toEqual({ text: "דחוף", choice: null });
  });

  it("chooses nothing when the comment names a grower who is not in stock today", () => {
    expect(splitLineNote("מגדל מועדף: משק לוי", growers)).toEqual({ text: "", choice: undefined });
  });

  it("leaves the whole comment in the box when the product has no growers to choose from", () => {
    expect(splitLineNote("דחוף · מגדל מועדף: משק כהן", [])).toEqual({
      text: "דחוף · מגדל מועדף: משק כהן",
      choice: null,
    });
  });
});

describe("composeLineNote", () => {
  it("gives back the comment exactly as it was when nothing changed", () => {
    const original = "מגדל מועדף: משק כהן · דחוף";
    const { text, choice } = splitLineNote(original, growers);
    expect(composeLineNote(original, growers, text, choice)).toBe(original);
  });

  it("writes the chosen grower beside the customer's words", () => {
    expect(composeLineNote("", growers, "דחוף", "חוות הגליל")).toBe(
      "דחוף · מגדל מועדף: חוות הגליל",
    );
  });

  it("replaces the earlier grower", () => {
    expect(composeLineNote("דחוף · מגדל מועדף: משק כהן", growers, "דחוף", "חוות הגליל")).toBe(
      "דחוף · מגדל מועדף: חוות הגליל",
    );
  });

  it("removes the preference on ללא העדפה, keeping the words", () => {
    expect(composeLineNote("דחוף · מגדל מועדף: משק כהן", growers, "דחוף", null)).toBe("דחוף");
  });

  it("keeps the new words with an unchanged grower", () => {
    expect(composeLineNote("דחוף · מגדל מועדף: משק כהן", growers, "בבוקר", "משק כהן")).toBe(
      "בבוקר · מגדל מועדף: משק כהן",
    );
  });

  it("keeps a grower who is not in stock today until another is chosen", () => {
    expect(composeLineNote("מגדל מועדף: משק לוי", growers, "דחוף", undefined)).toBe(
      "דחוף · מגדל מועדף: משק לוי",
    );
  });

  it("is the box's text alone when the product has no growers to choose from", () => {
    expect(composeLineNote("ישן", [], "חדש", null)).toBe("חדש");
  });
});
