import { NavLink } from "react-router";
import { Tooltip } from "radix-ui";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Logo } from "../components/Logo";
import { cn } from "../lib/cn";
import { useMediaQuery, useStoredBoolean } from "../lib/hooks";
import { NAV_ITEMS, type NavItem } from "./nav";

/**
 * Left navigation for tablets and desktops (hidden on phones, which get BottomTabs instead).
 *  - tablet (768–1023 px): a slim icon rail with tooltips
 *  - desktop (≥ 1024 px): icons + labels, collapsible to the rail (remembered in this browser)
 */
export function Sidebar() {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [collapsed, setCollapsed] = useStoredBoolean("ep-sidebar-collapsed", false);
  const expanded = isDesktop && !collapsed;

  return (
    <nav
      aria-label="Main"
      className={cn(
        "hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 motion-reduce:transition-none md:flex",
        expanded ? "w-56" : "w-16",
      )}
    >
      <div className={cn("flex h-14 items-center gap-2.5 border-b border-border", expanded ? "px-4" : "justify-center")}>
        <Logo />
        {expanded && <span className="truncate font-semibold tracking-tight">Earth Pulse</span>}
      </div>

      <ul className="flex flex-1 flex-col gap-1 p-2">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <SidebarLink item={item} expanded={expanded} />
          </li>
        ))}
      </ul>

      {isDesktop && (
        <div className={cn("border-t border-border p-2", !expanded && "flex justify-center")}>
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg"
          >
            {collapsed ? <PanelLeftOpen size={18} aria-hidden /> : <PanelLeftClose size={18} aria-hidden />}
            {expanded && <span>Collapse</span>}
          </button>
        </div>
      )}
    </nav>
  );
}

function SidebarLink({ item, expanded }: { item: NavItem; expanded: boolean }) {
  const Icon = item.icon;
  // NavLink marks the current page with aria-current="page", so the active style hangs off that.
  // (A plain string className is needed here: the tooltip wrapper can't merge NavLink's function form.)
  const link = (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      aria-label={expanded ? undefined : item.label}
      className={cn(
        "flex h-10 items-center gap-3 rounded-lg text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg",
        "aria-[current=page]:bg-accent/15 aria-[current=page]:font-medium aria-[current=page]:text-accent",
        "aria-[current=page]:hover:bg-accent/20 aria-[current=page]:hover:text-accent",
        expanded ? "px-3" : "justify-center",
      )}
    >
      <Icon size={20} aria-hidden />
      {expanded && <span className="truncate">{item.label}</span>}
    </NavLink>
  );

  if (expanded) return link;
  // In the slim rail, labels aren't visible, so show them as tooltips on hover/focus.
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{link}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={8}
          className="z-50 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-xs text-fg shadow-lg"
        >
          {item.label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
