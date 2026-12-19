import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { DropdownMenu, Popover } from "radix-ui";
import { Bell, CheckCheck, LogIn, LogOut, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthProvider";
import { IconButton } from "../components/IconButton";
import { useTheme } from "../theme/ThemeProvider";
import { useNotificationActions, useNotifications, useUnreadCount } from "../alerts/api";
import { relativeTime } from "../earth/format";

const menuPanel =
  "z-50 min-w-56 rounded-xl border border-border bg-surface p-1.5 text-sm text-fg shadow-xl shadow-black/20";

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <IconButton aria-label={`Switch to ${next} theme`} onClick={toggle}>
      {theme === "dark" ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </IconButton>
  );
}

/**
 * The bell: a live unread count, and a list of your latest notifications.
 * Opening an entry marks it read; "Mark all read" clears the count.
 */
export function NotificationBell() {
  const { state } = useAuth();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const unread = useUnreadCount();
  const list = useNotifications(open);
  const { markAllRead, markRead } = useNotificationActions();
  const count = state.status === "authenticated" ? (unread.data ?? 0) : 0;
  const label = count ? `Notifications, ${count} unread` : "Notifications";

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton aria-label={label} className="relative">
          <Bell size={18} aria-hidden />
          {count > 0 && (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white"
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} className={`${menuPanel} w-[min(22rem,calc(100vw-1.5rem))] p-0`}>
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <p className="font-medium">Notifications</p>
            {state.status === "authenticated" && count > 0 && (
              <button
                type="button"
                onClick={() => markAllRead.mutate()}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-accent hover:bg-surface-2"
              >
                <CheckCheck size={14} aria-hidden /> Mark all read
              </button>
            )}
          </div>
          {state.status !== "authenticated" ? (
            <p className="p-4 text-muted">
              <Link to="/login" className="font-medium text-accent underline-offset-2 hover:underline">
                Log in
              </Link>{" "}
              to get alerts about the places you care about.
            </p>
          ) : list.isPending ? (
            <p className="p-4 text-muted" aria-busy="true">Loading…</p>
          ) : list.isError ? (
            <p role="alert" className="p-4 text-danger">Couldn't load notifications.</p>
          ) : list.data.length === 0 ? (
            <p className="p-4 text-muted">
              You're all caught up. When something happens near{" "}
              <Link to="/places" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => setOpen(false)}>
                your places
              </Link>
              , it shows up here.
            </p>
          ) : (
            <ul className="max-h-96 overflow-y-auto p-1.5" aria-label="Latest notifications">
              {list.data.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.read) markRead.mutate(n.id);
                      setOpen(false);
                      navigate(n.link);
                    }}
                    className="flex w-full gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-surface-2"
                  >
                    <span
                      aria-hidden
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-rose-500"}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${n.read ? "text-muted" : "font-medium"}`}>{n.title}</span>
                      <span className="block truncate text-xs text-muted">{n.body}</span>
                      <span className="block text-xs text-muted/80">{relativeTime(n.createdAt)}</span>
                    </span>
                    {!n.read && <span className="sr-only">(unread)</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

export function UserMenu() {
  const { state, logout } = useAuth();

  if (state.status === "loading") {
    return <div className="size-9 animate-pulse rounded-full bg-surface-2 motion-reduce:animate-none" aria-hidden />;
  }

  if (state.status === "anonymous") {
    return (
      <Link
        to="/login"
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-accent px-3 text-sm font-medium text-accent-fg hover:opacity-90"
      >
        <LogIn size={16} aria-hidden />
        <span className="hidden sm:inline">Log in</span>
        <span className="sr-only sm:hidden">Log in</span>
      </Link>
    );
  }

  const { user } = state;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/20 text-sm font-semibold text-accent hover:bg-accent/30"
        >
          {initials(user.name)}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={menuPanel}>
          <DropdownMenu.Label className="px-2.5 py-2">
            <p className="truncate font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            onSelect={async () => {
              await logout();
              toast.success("You're logged out. See you soon!");
            }}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-surface-2"
          >
            <LogOut size={16} aria-hidden />
            Log out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
