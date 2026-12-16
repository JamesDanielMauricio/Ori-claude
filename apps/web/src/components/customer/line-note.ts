// The line popup's two fields (LineNoteDialog) and the one comment they are
// kept in. The preferred grower lives in the line's comment as words —
// "מגדל מועדף: <name>" (preferred-grower.ts) — so the popup takes the comment
// apart when it opens and puts it back together on "אישור".

import {
  clearPreferredGrower,
  initialGrowerChoice,
  readPreferredGrower,
  setPreferredGrower,
} from "./preferred-grower";

export interface LineNote {
  // The customer's own words: the comment without the preference.
  text: string;
  // The grower chosen; null for "ללא העדפה"; undefined when the comment names
  // a grower who is not among today's (nothing is chosen until the customer
  // chooses, and the preference is kept as it was until then).
  choice: string | null | undefined;
}

// The comment as the popup shows it. `growers` are today's for the product,
// or empty when the order cannot name one — then the whole comment is the
// customer's words, a preference left in it from another day included.
export function splitLineNote(comment: string, growers: readonly string[]): LineNote {
  if (growers.length === 0) return { text: comment, choice: null };
  return {
    text: clearPreferredGrower(comment, growers),
    choice: initialGrowerChoice(comment, growers),
  };
}

// The comment the popup writes back. Nothing changed in it gives back the
// comment exactly as it was — taking it apart and joining it again may move
// the preference to the end, and an order is "changed" by any difference in
// a comment's text.
export function composeLineNote(
  original: string,
  growers: readonly string[],
  text: string,
  choice: string | null | undefined,
): string {
  if (growers.length === 0) return text;
  const before = splitLineNote(original, growers);
  if (text === before.text && choice === before.choice) return original;
  if (choice === undefined) {
    // Still the grower who is not in stock today: kept, beside the new words.
    const kept = readPreferredGrower(original, growers);
    return kept ? setPreferredGrower(text, kept, growers) : text;
  }
  if (choice === null) return clearPreferredGrower(text, growers);
  return setPreferredGrower(text, choice, growers);
}
