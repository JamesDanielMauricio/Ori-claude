import { useState } from "react";

import { Icon, type IconName } from "@/components/ui/icon";
import { LogoMark } from "@/components/ui/logo-mark";
import { useAuth } from "@/lib/auth-context";

import { AlertsBell } from "./alerts-bell";
import { BusinessDayPanel } from "./business-day-panel";
import { MenuToggleButton } from "./menu-toggle-button";
import { NavLink } from "./nav-link";
import { SettingsTogglesButton } from "./settings-toggles-button";
import { SignOutButton } from "./sign-out-button";
import { Skeleton } from "../ui/skeleton";

// The `side_bar_v2` equivalent — rebuilt, not ported. The source mounted
// all of these as tabs inside one page; switching between them was
// the single largest documented performance problem in the app (a full
// condition sweep across 142 elements and up to 16 nested repeating groups
// per tab switch — see the "Performance Issues" findings, Issue 2). Here
// each row is a real route: this sidebar lives in the route group's layout
// and therefore never remounts on navigation, while each destination is
// its own page that fetches only its own data. That combination is the
// fix, not a CSS tweak — R8.
// Split into the same two visual groups as the source sidebar: day-to-day
// operational screens with no heading, then a labelled "ניהול מערכת" group
// for the reference/admin screens.
const OPERATIONAL_NAV: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/backoffice/shop", label: "ניהול חנות", icon: "cart" },
  // Directly under the day's own screen, because it is a view OF that day:
  // the catalog narrowed to the products growers actually have stock of on
  // whichever trading day the picker above is pointing at. It sits here
  // rather than beside "מוצרים" down in ניהול מערכת for the same reason
  // "מלאי מגדלים" does — what it lists changes every day, so it is operational
  // work on today, not reference-data upkeep.
  { href: "/backoffice/picked-products", label: "מוצרים שנקטפו", icon: "calendar" },
  // Acting on behalf of a grower/customer sits right before the arrangement
  // screens rather than down in "ניהול מערכת": both are day-to-day work on
  // TODAY's picking and ordering, not reference-data upkeep, and they are
  // literally the two inputs "סידור" matches against — so a distributor
  // chasing a grower's missing pallets or a customer's stalled order finds
  // that one click above the screen where the mismatch actually shows up.
  { href: "/backoffice/distributor-grower", label: "מלאי מגדלים", icon: "leaf" },
  { href: "/backoffice/distributor-customer", label: "הזמנות", icon: "briefcase" },
  // Read-only: the two screens above it set against each other — every
  // product's stock beside what was ordered of it, most still to sell first.
  // Right under them because it is what they add up to, and above "סידור"
  // because it is checked through the morning, while orders are still coming
  // in, long before anything is arranged.
  { href: "/backoffice/stock-vs-orders", label: "מלאי מול הזמנות", icon: "columns" },
  // The same day, two ways round. "סידור" is the board — one grower's lot at
  // a time, worked down the customer list. "סידור לפי מוצרים" is the grid —
  // every product against every customer at once. Named for what each is
  // organised BY, because that is the only thing that decides which one a
  // distributor wants; the route is still /new-arrangement, where the
  // one-record-at-a-time wizard the grid replaced used to live.
  { href: "/backoffice/arrangement", label: "סידור", icon: "clipboard" },
  { href: "/backoffice/new-arrangement", label: "סידור לפי מוצרים", icon: "package" },
  // The same day once more, by customer: every customer's arranged lines,
  // read-only. The source app's "סידור לפי לקוח"; the route kept the path of
  // the "היסטוריית הזמנות" screen it replaced, so old links still open it.
  { href: "/backoffice/order-history", label: "סידור לפי לקוח", icon: "clock" },
];

const SYSTEM_NAV: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/backoffice/products", label: "מוצרים", icon: "package" },
  { href: "/backoffice/growers", label: "מגדלים", icon: "sprout" },
  { href: "/backoffice/customers", label: "לקוחות", icon: "users" },
  { href: "/backoffice/transporters", label: "מובילים", icon: "truck" },
  { href: "/backoffice/users", label: "משתמשים", icon: "user" },
  { href: "/backoffice/notification-deliveries", label: "הודעות WhatsApp", icon: "bell" },
];

// The icon leads the row (inline-start, so the right in RTL) and the label
// follows. Previously the icon trailed at the far edge with the label pushed
// away from it, which left the eleven rows with no common vertical line to
// scan down — the icons now form that line.
function BackofficeNavLink({ href, label, icon }: { href: string; label: string; icon: IconName }) {
  return (
    <NavLink href={href}>
      {/* The icon scales up a hair on hover. It's a 2px change on an 18px
          glyph — not readable as movement, but enough that the row feels
          responsive under the pointer rather than merely tinted. */}
      <Icon
        name={icon}
        className="h-[18px] w-[18px] shrink-0 transition-transform duration-200 group-hover:scale-110"
      />
      <span className="truncate">{label}</span>
    </NavLink>
  );
}

// The identity block is boxed rather than bare, so "who am I signed in as"
// reads as a distinct object from the brand above it and the day controls
// below — three unrelated things that were previously three undifferentiated
// rows of text.
//
// `bell` is opt-out because the narrow presentation puts AlertsBell in its
// header bar instead, where it stays reachable without opening the menu.
function IdentityBlock({ bell = true }: { bell?: boolean }) {
  const { profile, loading } = useAuth();

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-muted px-3 py-2.5 ring-1 ring-inset ring-border">
      {loading ? (
        <Skeleton className="h-10 w-full" />
      ) : (
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{profile?.displayName}</p>
          {/* Wraps to a second line instead of truncating — same change, and
              same reason, as RoleShell's copy of this block: the rail is
              w-64, so once the bell and the padding are taken out this line
              gets ~82px and a real company name ("א.ש. שמאי סחר ושיווק
              בע\"מ", 123px) was cut mid-word. Capped at two lines so a long
              name can't push the nav down the rail. */}
          {profile?.companyName && (
            <p className="line-clamp-2 break-words text-xs text-ink-muted">
              {profile.companyName}
            </p>
          )}
        </div>
      )}
      {bell && <AlertsBell />}
    </div>
  );
}

// Every destination, in its two groups. Shared verbatim by both
// presentations so a new screen is added in one place.
function NavGroups() {
  return (
    <div className="space-y-6">
      <ul className="space-y-0.5">
        {OPERATIONAL_NAV.map((item) => (
          <li key={item.href}>
            <BackofficeNavLink {...item} />
          </li>
        ))}
      </ul>

      <div>
        {/* The group label gets a hairline rule trailing off to the inline
            end, so it separates the two nav groups on its own instead of
            needing a full divider row above it. */}
        <p className="mb-2 flex items-center gap-2.5 px-3 text-xs font-semibold tracking-[0.08em] text-ink-subtle">
          <span className="shrink-0">ניהול מערכת</span>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </p>
        <ul className="space-y-0.5">
          {SYSTEM_NAV.map((item) => (
            <li key={item.href}>
              <BackofficeNavLink {...item} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// Reads identity the same way RoleShell does (useAuth(), backed by
// onAuthStateChange) — one client-side pattern for "who's signed in and
// what do we call them," not a second one specific to Backoffice.
//
// Two presentations, the same split RoleShell already draws for the grower
// and customer shells: a top strip with a hamburger below `md`, the
// persistent rail above it. The rail is a fixed `w-64`, so on a ~400px phone
// it took roughly 60% of the screen and left the content column near 150px
// wide — every backoffice screen was technically reachable and none of them
// were usable. Nothing here is desktop-only by intent (the PRD never says
// so), and the two oversight screens in particular — "מלאי מגדלים" and
// "הזמנות" — are exactly what a distributor reaches for while away from a desk.
export function BackofficeNav() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      {/* Narrow viewports. Header and the menu it opens are one sticky unit,
          so the menu can't scroll away from the button that opened it. */}
      <div
        data-surface="rail"
        className="sticky top-0 z-30 bg-surface text-ink shadow-raised md:hidden"
      >
        <header className="flex items-center justify-between gap-2 px-4 py-2.5">
          {/* `sm`: the height of the bell and menu button beside it. */}
          <LogoMark size="sm" />
          <div className="flex shrink-0 items-center gap-0.5">
            <AlertsBell />
            <MenuToggleButton open={menuOpen} setOpen={setMenuOpen} />
          </div>
        </header>

        {/* Mounted only while open, which also keeps BusinessDayPanel — a
            component with real lifecycle mutations behind it — from running a
            second copy of itself on every backoffice screen.
            Capped and scrollable: the nav rows plus the day panel are taller
            than a phone, and a menu that pushes its own sign-out button off
            the bottom of the screen is the one row that has to stay
            reachable. */}
        {menuOpen && (
          <div className="animate-rise-in max-h-[75dvh] overflow-y-auto border-t border-border px-3 py-3">
            <div className="mb-3">
              <IdentityBlock bell={false} />
            </div>

            {/* Bleeds past the menu's own padding so the panel keeps the
                full-width banding it has in the rail. */}
            <div className="-mx-3 mb-3">
              <BusinessDayPanel />
            </div>

            <nav aria-label="ניווט מערכת" onClick={() => setMenuOpen(false)}>
              <NavGroups />
            </nav>

            <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3">
              <SettingsTogglesButton />
              <SignOutButton />
            </div>
          </div>
        )}
      </div>

      <DesktopRail />
    </>
  );
}

function DesktopRail() {
  return (
    // Pinned to the viewport instead of stretching with the page: with
    // `h-full` a long screen (the products table, order history) dragged the
    // sidebar down with it, so the nav — and the day-lifecycle controls
    // inside it — scrolled out of reach. Now the rail owns the viewport
    // height and its own middle section is what scrolls.
    <nav
      aria-label="ניווט מערכת"
      // `data-surface="rail"` re-points the color tokens to the sidebar's
      // palette — light or dark, following the theme — for this whole subtree
      // (see globals.css). Everything below — the day panel's buttons, the
      // alerts bell, sign-out, the nav rows — picks that up without knowing
      // anything about it.
      data-surface="rail"
      // `border-e`: a hairline on the edge that faces the content — see the
      // same note in RoleShell.
      //
      // `overflow-y-auto overflow-x-hidden`: the rail is exactly one screen
      // tall, and the logo, the day panel and the footer around the nav list
      // add up to ~515px of fixed height. On a screen shorter than that (a
      // phone held sideways is ~390px — it is wider than `md`, so it gets this
      // rail rather than the phone menu) they could not shrink, so everything
      // past the bottom edge — settings, sign-out — was cut off with no way to
      // scroll to it. Now whatever does not fit scrolls. Where it all fits
      // there is nothing to scroll and nothing changes.
      className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto overflow-x-hidden border-e border-border bg-surface text-ink md:flex"
    >
      <div className="px-5 pb-4 pt-5">
        {/* Centred: with no name beside it, the logo reads as the rail's
            heading. RoleShell's sidebar centres it the same way. */}
        <div className="mb-4 flex justify-center">
          <LogoMark size="md" />
        </div>
        <IdentityBlock />
      </div>

      <BusinessDayPanel />

      {/* `flex-1 overflow-y-auto` is what lets the nav list take the room left
          over and scroll inside it — right on a tall screen, where that is a
          generous window. On a short one it is the problem: the fixed blocks
          above and below take their room first and this list, allowed to
          shrink to nothing, got none, so no destination was reachable at all
          (measured: all twelve links gone below ~520px). At 600px and under
          it keeps its natural height instead and the rail scrolls as one list;
          one scroller, not a small one inside another. (`md:` because the rail
          only exists from `md` up; below that this whole nav is `hidden`.) */}
      <div className="flex-1 overflow-y-auto px-3 py-4 md:[@media(max-height:37.5rem)]:flex-none">
        <NavGroups />
      </div>

      {/* Settings and sign-out share the footer: both act on this browser/
          account rather than taking you anywhere, so neither belongs among
          the nav rows. */}
      <div className="flex flex-col gap-3 border-t border-border px-5 py-4">
        <SettingsTogglesButton />
        <SignOutButton />
      </div>
    </nav>
  );
}
