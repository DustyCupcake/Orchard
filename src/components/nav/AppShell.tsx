"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Eye, Warning } from "@phosphor-icons/react";
import CommunityLogo from "@/components/CommunityLogo";
import { NavIcon } from "./phosphor-icon-map";
import CycleSwitcher from "./CycleSwitcher";
import { GettingStartedBox, GettingStartedTopBarLink } from "./GettingStartedProgress";
import { forgetThisDevice } from "@/lib/push-client";
import FeedbackDialog from "./FeedbackDialog";
import {
  ALL_ITEMS,
  CALENDAR_ITEM,
  DASHBOARD_ITEM,
  NAV_GROUPS,
  isCycleScopedHref,
  isItemVisible,
  isNavGroupRenderable,
  type NavGroup,
  type NavItem,
} from "./nav-config";
import type { NavContext } from "@/lib/nav";
import type { CycleSubPath } from "./CycleSwitcher";
import { toggleFavoriteNavItem, endViewAsAction } from "@/app/(app)/nav-actions";

const COLLAPSE_KEY = "orchard.sidebar.collapsed";
const CLOSED_GROUPS_KEY = "orchard.sidebar.closedGroups";
// v2: the chosen open/closed state per group, not the closed set. See
// AppShell's groupOpenOverrides state for why the representation had to
// change rather than just the default.
const GROUP_OPEN_KEY = "orchard.sidebar.groupOpen.v2";
const PINNED_GROUP_KEY = "__pinned";

// Standalone icon-button chrome (collapse toggle, mobile open/close,
// logout) — the design conventions' "icon button" pattern: 36×36,
// bordered, radius-md.
const ICON_BUTTON =
  "flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:bg-[var(--neutral-100)] hover:text-[var(--text)]";

function GroupLabel({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={onToggle}
      aria-expanded={open}
      className="flex w-full items-center gap-1 px-2.5 pb-1 pt-2 text-[length:var(--text-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <NavIcon name="chevronDown" size={12} className={`shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />
      <span>{label}</span>
    </button>
  );
}

function NavLink({
  item,
  collapsed,
  active,
  badge,
  pinned,
  onTogglePin,
  showIcon = true,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
  badge?: number;
  pinned?: boolean;
  onTogglePin?: () => void;
  // false for a sub-item of a group whose own header already carries
  // the icon (see NavGroupBlock) — the row just indents instead.
  showIcon?: boolean;
}) {
  // The active/hover treatment lives on the <li> itself, not the
  // <Link>, so it paints the row's full width — including the pin
  // button's own slot — rather than stopping short of it. The pin
  // button keeps its own explicit muted color (overriding what it'd
  // otherwise inherit from an active li) and its own hover background,
  // so hovering it still reads as its own separate interaction area on
  // top of the row's color, not as a dead patch where the row color
  // stops.
  return (
    <li
      className={`group/navitem flex items-center rounded-[var(--radius-sm)] transition-colors ${
        active
          ? "bg-[var(--accent-1-soft)] font-medium text-[var(--accent-1)]"
          : "text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]"
      }`}
    >
      <Link
        href={item.href}
        title={collapsed ? item.label : undefined}
        className={`flex flex-1 items-center gap-3 py-2 text-[length:var(--text-body)] ${
          collapsed ? "justify-center px-2.5" : showIcon ? "px-2.5" : "pl-10 pr-2.5"
        }`}
      >
        {showIcon && (
          <span className="relative shrink-0">
            <NavIcon name={item.icon} weight={active ? "fill" : "regular"} />
            {Boolean(badge) && (
              <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[length:var(--text-nano)] font-semibold leading-none text-white">
                {badge}
              </span>
            )}
          </span>
        )}
        {!collapsed && <span className="truncate">{item.label}</span>}
      </Link>
      {!collapsed && onTogglePin && (
        <button
          onClick={onTogglePin}
          title={pinned ? "Unpin" : "Pin to top"}
          className={`mr-1 shrink-0 rounded-[var(--radius-sm)] p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-sunken)] hover:text-[var(--text)] ${
            pinned ? "opacity-100" : "opacity-0 group-hover/navitem:opacity-100"
          }`}
        >
          <NavIcon name="pin" weight={pinned ? "fill" : "regular"} size={14} className={pinned ? "text-[var(--warning)]" : ""} />
        </button>
      )}
    </li>
  );
}

function NavGroupBlock({
  group,
  collapsed,
  isActive,
  open,
  onToggleOpen,
  manualPinnedKeys,
  onTogglePin,
  badge,
}: {
  group: NavGroup;
  collapsed: boolean;
  isActive: (href: string) => boolean;
  open: boolean;
  onToggleOpen: () => void;
  manualPinnedKeys: string[];
  onTogglePin?: (key: string) => void;
  // Needs-you count for the group's header link — only the
  // Communication group carries one (the Communication side of the
  // two-center split; the task side rides the Dashboard item).
  badge?: number;
}) {
  if (collapsed) {
    const primaryHref = group.href ?? group.items[0].href;
    const groupActive = isActive(primaryHref) || group.items.some((item) => isActive(item.href));
    return (
      <ul className="space-y-0.5">
        <li>
          <Link
            href={primaryHref}
            title={group.label}
            className={`flex items-center justify-center rounded-[var(--radius-sm)] px-2.5 py-2 text-[length:var(--text-body)] transition-colors ${
              groupActive
                ? "bg-[var(--accent-1-soft)] text-[var(--accent-1)]"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]"
            }`}
          >
            <span className="relative shrink-0">
              <NavIcon name={group.icon} weight={groupActive ? "fill" : "regular"} />
              {Boolean(badge) && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[length:var(--text-nano)] font-semibold leading-none text-white">
                  {badge}
                </span>
              )}
            </span>
          </Link>
        </li>
      </ul>
    );
  }

  // Two header styles — see nav-config.ts's NavGroup.headerIsLink for
  // which groups use which and why.
  if (group.headerIsLink) {
    const groupHref = group.href ?? group.items[0].href;
    const groupActive = isActive(groupHref) || group.items.some((item) => isActive(item.href));
    return (
      <div>
        {/* Active/hover coloring lives on this wrapping div, not the
            Link, so it spans the full row including the chevron
            button's own slot — see NavLink's identical fix/comment
            above. */}
        <div
          className={`flex items-center rounded-[var(--radius-sm)] transition-colors ${
            groupActive
              ? "bg-[var(--accent-1-soft)] font-medium text-[var(--accent-1)]"
              : "text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]"
          }`}
        >
          <Link href={groupHref} className="flex flex-1 items-center gap-3 px-2.5 py-2 text-[length:var(--text-body)]">
            <span className="relative shrink-0">
              <NavIcon name={group.icon} weight={groupActive ? "fill" : "regular"} />
              {Boolean(badge) && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[length:var(--text-nano)] font-semibold leading-none text-white">
                  {badge}
                </span>
              )}
            </span>
            <span className="truncate">{group.label}</span>
          </Link>
          {group.items.length > 0 && (
            <button
              onClick={onToggleOpen}
              aria-expanded={open}
              aria-label={open ? `Collapse ${group.label}` : `Expand ${group.label}`}
              className="mr-1 shrink-0 rounded-[var(--radius-sm)] p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-sunken)] hover:text-[var(--text)]"
            >
              <NavIcon name="chevronDown" size={12} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
            </button>
          )}
        </div>
        {open && group.items.length > 0 && (
          // No pin toggle here — these items are lightweight views into
          // one domain, not individually meaningful destinations to
          // pin (see nav-config.ts's NavGroup.headerIsLink); pinning
          // stays a Modules-only affordance, below.
          <ul className="mt-0.5 space-y-0.5">
            {group.items.map((item) => (
              <NavLink key={item.key} item={item} collapsed={false} showIcon={false} active={isActive(item.href)} />
            ))}
          </ul>
        )}
      </div>
    );
  }

  // Plain toggle-only label, items keep their own icon — for a group
  // whose items are each a substantial, independently pinnable
  // destination (Modules), not lightweight views into one domain.
  return (
    <div>
      <GroupLabel label={group.label} open={open} onToggle={onToggleOpen} />
      {open && (
        <ul className="space-y-0.5">
          {group.items.map((item) => (
            <NavLink
              key={item.key}
              item={item}
              collapsed={false}
              active={isActive(item.href)}
              pinned={manualPinnedKeys.includes(item.key)}
              onTogglePin={onTogglePin ? () => onTogglePin(item.key) : undefined}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SidebarNavList({
  collapsed,
  visibleGroups,
  pinnedItems,
  communicationBadgeCount,
  communityBadgeCount,
  taskBadgeCount,
  isActive,
  groupOpenOverrides,
  onToggleGroup,
  manualPinnedKeys,
  onTogglePin,
}: {
  collapsed: boolean;
  visibleGroups: NavGroup[];
  pinnedItems: NavItem[];
  // The attention split across the three centers that carry a badge —
  // each reflects exactly its own center's outstanding items (see
  // nav-config.ts's group comments + src/lib/nav.ts):
  // communicationBadgeCount rides the Communication group's header link
  // (the Inbox), communityBadgeCount the Community group header (open
  // Assemblies you still owe an answer on), and taskBadgeCount the
  // Dashboard item (home of the task feed, plus any outstanding
  // required questions).
  communicationBadgeCount: number;
  communityBadgeCount: number;
  taskBadgeCount: number;
  isActive: (href: string) => boolean;
  // Explicit open/closed choices this member has made, keyed by group.
  // Absent = fall back to the group's own defaultOpen, so the shipped
  // default is data in nav-config rather than logic here.
  groupOpenOverrides: Record<string, boolean>;
  onToggleGroup: (key: string, group?: NavGroup) => void;
  manualPinnedKeys: string[];
  onTogglePin?: (key: string) => void;
}) {
  // Pinned items are drawn only from Modules (pinning is a Modules-only
  // affordance — see nav-config.ts's NavGroup.headerIsLink comment), so
  // "Pinned for you" renders right above the Modules group itself
  // rather than after every group — the curated shortcut sits next to
  // the thing it's a shortcut into, not buried below it.
  const modulesGroup = visibleGroups.find((g) => g.key === "modules");
  const otherGroups = visibleGroups.filter((g) => g.key !== "modules");

  function renderGroup(group: NavGroup) {
    // Each group's own header carries the badge for its own center:
    // Communication's is the Inbox, Community's is open Assemblies this
    // member still owes an answer to. Tasks and Modules have no needs-you
    // badge — task-side obligations ride the Dashboard item, and a
    // module is never "waiting on" anyone. See src/lib/nav.ts.
    const badge =
      group.key === "communication"
        ? communicationBadgeCount
        : group.key === "community"
          ? communityBadgeCount
          : undefined;
    return (
      <NavGroupBlock
        key={group.key}
        group={group}
        collapsed={collapsed}
        isActive={isActive}
        open={groupOpenOverrides[group.key] ?? group.defaultOpen ?? true}
        onToggleOpen={() => onToggleGroup(group.key, group)}
        manualPinnedKeys={manualPinnedKeys}
        onTogglePin={onTogglePin}
        badge={badge}
      />
    );
  }

  return (
    <nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      <ul className="space-y-0.5">
        <NavLink
          item={DASHBOARD_ITEM}
          collapsed={collapsed}
          active={isActive(DASHBOARD_ITEM.href)}
          badge={taskBadgeCount}
        />
        <NavLink item={CALENDAR_ITEM} collapsed={collapsed} active={isActive(CALENDAR_ITEM.href)} />
        {/* No Events row here on purpose — event management is reached
            from the view-scope switcher above, as "Manage events" in its
            own dropdown. See nav-config.ts. */}
      </ul>

      {otherGroups.map(renderGroup)}

      {pinnedItems.length > 0 && (
        <div>
          {!collapsed && (
            <GroupLabel
              label="Pinned for you"
              open={groupOpenOverrides[PINNED_GROUP_KEY] ?? true}
              // Pinned-for-you isn't a real nav-config group, so it has
              // no defaultOpen to read — it always starts open, and a
              // heading with nothing under it is just a wasted row.
              onToggle={() => onToggleGroup(PINNED_GROUP_KEY, undefined)}
            />
          )}
          {(collapsed || (groupOpenOverrides[PINNED_GROUP_KEY] ?? true)) && (
            <ul className="space-y-0.5">
              {pinnedItems.map((item) => (
                <NavLink key={item.key} item={item} collapsed={collapsed} active={isActive(item.href)} />
              ))}
            </ul>
          )}
        </div>
      )}

      {modulesGroup && renderGroup(modulesGroup)}
    </nav>
  );
}

function BrandMark({
  name,
  logoUrl,
  logoUrlDark,
}: {
  name: string;
  logoUrl: string | null;
  logoUrlDark: string | null;
}) {
  if (logoUrl || logoUrlDark) {
    return (
      <CommunityLogo
        name={name}
        logoUrl={logoUrl}
        logoUrlDark={logoUrlDark}
        className="h-7 w-auto max-w-[180px] shrink-0 rounded-[var(--radius-sm)] object-contain"
      />
    );
  }
  // Set in the display face, and the one place in the app where the
  // community's name is treated as a name rather than as a string in a
  // nav row. It's the app's own front door — the landing page, the login
  // screen, and the top of this sidebar all lead with it — and it was
  // previously an undifferentiated 14px Inter span identical to every
  // other piece of text in the rail.
  return (
    <span className="truncate font-[family-name:var(--font-display)] text-[length:var(--text-heading)] font-semibold leading-tight tracking-[var(--tracking-title)] text-[var(--text)]">
      {name}
    </span>
  );
}

function SidebarHeader({
  collapsed,
  variant,
  communityName,
  communityLogoUrl,
  communityLogoUrlDark,
  onToggleCollapsed,
  onCloseMobile,
}: {
  collapsed: boolean;
  variant: "desktop" | "mobile";
  communityName: string;
  communityLogoUrl: string | null;
  communityLogoUrlDark: string | null;
  onToggleCollapsed?: () => void;
  onCloseMobile?: () => void;
}) {
  return (
    <div className={`flex items-center border-b border-[var(--border)] px-3 py-3 ${collapsed ? "justify-center" : "justify-between"}`}>
      {!collapsed && (
        <BrandMark name={communityName} logoUrl={communityLogoUrl} logoUrlDark={communityLogoUrlDark} />
      )}
      {variant === "desktop" ? (
        <button onClick={onToggleCollapsed} className={ICON_BUTTON} aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
          <NavIcon name={collapsed ? "chevronRight" : "chevronLeft"} size={16} />
        </button>
      ) : (
        <button onClick={onCloseMobile} className={ICON_BUTTON} aria-label="Close menu">
          <NavIcon name="close" size={16} />
        </button>
      )}
    </div>
  );
}

function BugIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="8" y="6" width="8" height="14" rx="4" />
      <path d="M19 7l-3.75 2.5" />
      <path d="M5 7l3.75 2.5" />
      <path d="M20 13h-4" />
      <path d="M4 13h4" />
      <path d="M19 19l-3.75-2.5" />
      <path d="M5 19l3.75-2.5" />
      <path d="M9 6a3 3 0 0 1 6 0" />
    </svg>
  );
}

function UserBlock({ memberName, collapsed }: { memberName: string; collapsed: boolean }) {
  const initial = memberName.trim().charAt(0).toUpperCase() || "?";
  return (
    <div className="border-t border-[var(--border)] p-2">
      <div className={`flex items-center gap-2 rounded-[var(--radius-md)] px-1 py-1 ${collapsed ? "justify-center" : ""}`}>
        <Link
          href="/profile"
          title="Profile"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-1)] text-sm font-semibold text-[var(--accent-1-fg)]"
        >
          {initial}
        </Link>
        {!collapsed && (
          <Link href="/profile" className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text)] hover:underline">
            {memberName}
          </Link>
        )}
        <FeedbackDialog triggerClassName={ICON_BUTTON} icon={<BugIcon />} />
        <form
          action="/api/auth/logout"
          method="post"
          onSubmit={(e) => {
            // Forget this browser's push subscription before the session goes,
            // so a shared device isn't left delivering this member's
            // notifications. Time-boxed: logging out is never held up by it.
            const form = e.currentTarget;
            e.preventDefault();
            forgetThisDevice().finally(() => form.submit());
          }}
        >
          <button type="submit" title="Log out" className={ICON_BUTTON}>
            <NavIcon name="logout" size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}

export default function AppShell({ ctx, children }: { ctx: NavContext; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  // Explicit open/closed choices this member has made, per group. Key
  // absent = never touched = the group's own `defaultOpen` decides
  // (nav-config.ts).
  //
  // This replaced an earlier `closedGroups: Set<string>` whose default
  // was "everything open". The two aren't interchangeable: with a
  // closed-set you can only ever *add* to the closed list, so a group
  // that now defaults to closed could never be opened again — clicking
  // its chevron would have meant "close it" no matter what the user
  // wanted. Storing the chosen state directly (open or closed) rather
  // than the delta against a default is what makes a per-group default
  // possible at all.
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<Record<string, boolean>>({});

  // Restoring the saved sidebar state has to wait for the client: the server
  // render has no localStorage, so reading it in a state initializer would
  // hydrate differently from the HTML it was sent. This is the one place the
  // setState-in-effect rule is right in general and wrong here.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      if (window.localStorage.getItem(COLLAPSE_KEY) === "1") setCollapsed(true);
      const stored = window.localStorage.getItem(GROUP_OPEN_KEY);
      if (stored) setGroupOpenOverrides(JSON.parse(stored));
      // v1 stored the *closed* group keys. Converting rather than
      // discarding: an existing member who closed a group meant it, and
      // their sidebar shouldn't silently spring back open because the
      // storage format changed. Group keys themselves are unchanged, so
      // every stored entry maps across as { [key]: false }.
      const legacyClosed = window.localStorage.getItem(CLOSED_GROUPS_KEY);
      if (legacyClosed && !stored) {
        setGroupOpenOverrides(
          Object.fromEntries((JSON.parse(legacyClosed) as string[]).map((k) => [k, false])),
        );
      }
    } catch {
      // localStorage unavailable (private browsing, etc.) — fall back to
      // each group's own default.
    }
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      // ignore — nothing to persist to
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(GROUP_OPEN_KEY, JSON.stringify(groupOpenOverrides));
    } catch {
      // ignore — nothing to persist to
    }
  }, [groupOpenOverrides]);

  // Navigating closes the mobile drawer. Compared during render rather than
  // in an effect, so the drawer is already closed on the first paint of the
  // new page instead of one frame later.
  const [drawerPathname, setDrawerPathname] = useState(pathname);
  if (pathname !== drawerPathname) {
    setDrawerPathname(pathname);
    setMobileOpen(false);
  }

  // Phase 54 (View-as) — "disabled at the UI layer," applied once here
  // rather than wrapping every write form on every page individually:
  // every page already renders exactly as the viewed member would see
  // it (src/lib/view-as.ts's getViewingContext), including its forms —
  // this sweep is what keeps those forms visible-but-inert instead of
  // needing each page to know about View-as. A MutationObserver rather
  // than a one-shot query since Server Component content can still be
  // streaming in when this effect first runs. Only forms scoped under
  // <main> (never the sidebar or the banner's own "End View-as"
  // button) and never a plain GET form (this app's one read-only
  // filter form, on /participation, stays interactive). The real
  // guarantee is server-side (assertNotViewingAs, called from every
  // Server Action this phase touched) — this is the UX half of "and
  // re-checked/rejected server-side regardless."
  useEffect(() => {
    if (!ctx.viewAs) return;

    function disableWriteForms() {
      const main = document.querySelector("main");
      if (!main) return;
      main.querySelectorAll<HTMLFormElement>("form:not([method='get' i])").forEach((form) => {
        form.style.pointerEvents = "none";
        form.style.opacity = "0.55";
        form.setAttribute("aria-disabled", "true");
        form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"]').forEach(
          (el) => {
            el.disabled = true;
          },
        );
      });
    }

    disableWriteForms();
    const main = document.querySelector("main");
    const observer = main ? new MutationObserver(disableWriteForms) : null;
    observer?.observe(main!, { childList: true, subtree: true });
    return () => observer?.disconnect();
  }, [ctx.viewAs, pathname]);

  // Flips a group to the opposite of whatever it currently is, and
  // records the *result* as an explicit choice. Recording the choice
  // rather than the toggle direction is what lets a group default to
  // closed and still be opened by a click.
  function toggleGroup(key: string, group?: NavGroup) {
    setGroupOpenOverrides((prev) => {
      const current = prev[key] ?? group?.defaultOpen ?? true;
      return { ...prev, [key]: !current };
    });
  }

  async function togglePin(key: string) {
    await toggleFavoriteNavItem(key);
    router.refresh();
  }

  async function endViewAs() {
    await endViewAsAction();
    router.refresh();
  }

  // A cycle-scoped item's href is a redirect shim onto
  // /{cycleScope}{href}, so matching the bare href lights the row for
  // the length of the redirect and never again — see
  // isCycleScopedHref's comment. Strip the leading scope segment and
  // retry, so the row is lit on the page it actually leads to.
  function isActive(href: string) {
    if (pathname === href || pathname.startsWith(`${href}/`)) return true;
    if (!isCycleScopedHref(href)) return false;
    const withoutScope = pathname.replace(/^\/[^/]+/, "");
    return withoutScope === href || withoutScope.startsWith(`${href}/`);
  }

  // The cycle-switcher's own current scope, read straight out of the
  // URL when actually on a moved cycle-scoped page (docs/development-
  // plan.md's Phase 65 — /participation, /budget) — authoritative
  // display truth there, since the (app) layout sits above the
  // [cycleScope] segment and has no server-side way to see it.
  // Everywhere else falls back to ctx.cycleSwitcher.defaultScopeSegment
  // (server-resolved from Member.lastViewedCycleId).
  // Every page that actually lives under [cycleScope]. Coordination and
  // Escalation moved there in Phase 65 alongside Participation and
  // Budget; leaving them out of this match meant a coordinator who
  // picked a different event while reading the Coordination view got a
  // bare router.refresh() that couldn't change the page they were on,
  // because that page reads its own [cycleScope] segment, not the
  // member's remembered default.
  const cycleScopeMatch = /^\/([^/]+)\/(participation|budget|coordination|escalation)(?:\/|$)/.exec(pathname);
  const urlScope = cycleScopeMatch?.[1] ?? null;
  // null everywhere except the four pages actually under [cycleScope] —
  // see CycleSwitcher.tsx's own comment on why that matters for
  // selectScope's navigate-vs-refresh choice.
  const cycleSubPath: CycleSubPath | null = cycleScopeMatch
    ? (cycleScopeMatch[2] as CycleSubPath)
    : null;

  // Budget is hidden entirely with no cycle open at all to be scoped
  // to, rather than using the generic moduleKey-style visibility rule
  // on nav-config.ts's own NavItem shape, since this is the only item
  // this narrow.
  const isCycleGated = (item: NavItem) => item.key !== "budget" || ctx.cycleSwitcher.hasAnyOpenCycle;

  const pinnedItems = ctx.pinnedKeys
    .map((key) => ALL_ITEMS.find((item) => item.key === key))
    .filter((item): item is NavItem => item !== undefined)
    .filter((item) => isItemVisible(item, ctx) && isCycleGated(item));

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => isItemVisible(item, ctx) && isCycleGated(item)),
  })).filter(isNavGroupRenderable);

  const navListProps = {
    visibleGroups,
    pinnedItems,
    communicationBadgeCount: ctx.communicationBadgeCount,
    communityBadgeCount: ctx.communityBadgeCount,
    taskBadgeCount: ctx.taskBadgeCount,
    isActive,
    groupOpenOverrides,
    onToggleGroup: toggleGroup,
    manualPinnedKeys: ctx.manualPinnedKeys,
    // Pinning writes to the *real* member's own pinnedModuleKeys (see
    // nav-actions.ts's toggleFavoriteNavItem), but ctx here was built
    // against the View-as target — showing a pin toggle would silently
    // mutate the wrong member's preferences while looking like it
    // changed the viewed member's. Same "no writes while viewing as"
    // rule as everything else this phase touches, so the button just
    // doesn't render.
    onTogglePin: ctx.viewAs ? undefined : togglePin,
  };

  return (
    <>
      {/* The first thing a keyboard or screen-reader user reaches: past the
          sidebar's dozens of links straight to the page. Hidden until it has
          focus. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[var(--radius-md)] focus:bg-[var(--surface)] focus:px-4 focus:py-3 focus:font-semibold focus:text-[var(--accent-1)] focus:shadow-[var(--shadow-md)]"
      >
        Skip to content
      </a>
      <div className="fixed inset-x-0 top-0 z-30 flex h-14 items-center border-b border-[var(--border)] bg-[var(--surface)] px-3 md:hidden">
        <button onClick={() => setMobileOpen(true)} className="-ml-2 p-2 text-[var(--text-muted)]" aria-label="Open menu">
          <NavIcon name="menu" size={20} />
        </button>
        <span className="ml-2">
          <BrandMark
            name={ctx.communityName}
            logoUrl={ctx.communityLogoUrl}
            logoUrlDark={ctx.communityLogoUrlDark}
          />
        </span>
        {ctx.gettingStarted && <GettingStartedTopBarLink progress={ctx.gettingStarted} />}
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="flex h-full w-72 max-w-[85vw] flex-col bg-[var(--surface)]">
            <SidebarHeader
              collapsed={false}
              variant="mobile"
              communityName={ctx.communityName}
              communityLogoUrl={ctx.communityLogoUrl}
              communityLogoUrlDark={ctx.communityLogoUrlDark}
              onCloseMobile={() => setMobileOpen(false)}
            />
            <CycleSwitcher ctx={ctx.cycleSwitcher} urlScope={urlScope} subPath={cycleSubPath} collapsed={false} />
            {ctx.gettingStarted && <GettingStartedBox progress={ctx.gettingStarted} collapsed={false} />}
            <SidebarNavList collapsed={false} {...navListProps} />
            <UserBlock memberName={ctx.memberName} collapsed={false} />
          </div>
          <div className="flex-1 bg-black/30" aria-hidden="true" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div
        className={`fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-[width] duration-150 md:flex ${
          collapsed ? "w-16" : "w-64"
        }`}
      >
        <SidebarHeader
          collapsed={collapsed}
          variant="desktop"
          communityName={ctx.communityName}
          communityLogoUrl={ctx.communityLogoUrl}
          communityLogoUrlDark={ctx.communityLogoUrlDark}
          onToggleCollapsed={() => setCollapsed((v) => !v)}
        />
        <CycleSwitcher ctx={ctx.cycleSwitcher} urlScope={urlScope} subPath={cycleSubPath} collapsed={collapsed} />
        {ctx.gettingStarted && <GettingStartedBox progress={ctx.gettingStarted} collapsed={collapsed} />}
        <SidebarNavList collapsed={collapsed} {...navListProps} />
        <UserBlock memberName={ctx.memberName} collapsed={collapsed} />
      </div>

      <main
        id="main-content"
        tabIndex={-1}
        className={`bg-[var(--bg)] pt-14 focus:outline-none transition-[margin] duration-150 md:pt-0 ${collapsed ? "md:ml-16" : "md:ml-64"}`}
      >
        {ctx.viewAs && (
          <div className="flex flex-wrap items-center justify-center gap-2 border-b border-[var(--accent-1-border)] bg-[var(--accent-1-soft)] px-4 py-2 text-center text-sm text-[var(--accent-1)]">
            <Eye size={16} weight="regular" className="shrink-0" />
            <span>
              Viewing as <strong>{ctx.viewAs.targetName}</strong> — read-only. Every action below is
              disabled; this doesn&rsquo;t affect their real session.
            </span>
            <button
              onClick={endViewAs}
              className="rounded-[var(--radius-sm)] border border-[var(--accent-1-border)] bg-[var(--surface)] px-2 py-0.5 text-xs font-medium text-[var(--accent-1)] hover:bg-[var(--accent-1-softer)]"
            >
              End View-as
            </button>
          </div>
        )}
        {ctx.onsiteModeEnabled && (
          <div className="flex items-center justify-center gap-2 border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2 text-center text-sm text-[var(--warning)]">
            <Warning size={16} weight="regular" className="shrink-0" />
            <span>
              On-site mode is on — settings, branches, tiers, event types, starting a new event,
              Requirement changes, publishing the Programme, and Spatial-planning edits are all
              locked until it&rsquo;s turned off from Settings.
            </span>
          </div>
        )}
        {children}
      </main>
    </>
  );
}
