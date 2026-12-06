import { Icon } from "@/components/ui/icon";

/**
 * The סידור screen's name search box: the growers column's חיפוש מגדל… and
 * the customers board's חיפוש לקוח… (James, 2026-12-06). One component, so the
 * two boxes look and behave alike.
 *
 * - Esc empties it, as does the browser's own × on a search box.
 * - `field-control` makes its text 16px on touch screens, so an iPhone doesn't
 *   zoom the page in when it's tapped (globals.css).
 */
export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The field's accessible name, e.g. "חיפוש מגדל". */
  label: string;
  placeholder: string;
  /** Extra classes for the wrapper, e.g. a width. */
  className?: string;
}) {
  return (
    <div className={className ? `relative ${className}` : "relative"}>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-ink-subtle"
      >
        <Icon name="search" className="h-4 w-4" />
      </span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onChange("");
        }}
        aria-label={label}
        placeholder={placeholder}
        className="field-control h-9 w-full rounded-md bg-surface ps-9 pe-3 text-sm text-ink shadow-card ring-1 ring-inset ring-border-strong outline-none transition-colors duration-150 placeholder:text-ink-subtle focus:ring-2 focus:ring-accent/40"
      />
    </div>
  );
}
