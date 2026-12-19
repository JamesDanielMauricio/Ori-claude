// A spinning ring for work in flight: a save, a file being read, a
// suggestion being worked out. Beside the words that say what is happening,
// never instead of them: the words change by a few characters and are easy
// to miss, a moving ring is plain proof the click registered. It takes the
// colour of the text around it (`border-current`), so it sits on a filled
// button and on a muted line alike. The spin is globals.css's `spin-loop`.
//
// `small` is for the inline reminder links in a table row, the rest are
// buttons and status lines.
export function Spinner({ size = "default" }: { size?: "default" | "small" }) {
  return (
    <span
      // The words beside it say what is happening; the ring adds nothing for
      // a screen reader.
      aria-hidden
      className={`animate-spin-loop ${size === "small" ? "h-3 w-3" : "h-3.5 w-3.5"} rounded-full border-2 border-current border-t-transparent`}
    />
  );
}
