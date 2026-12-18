import { Link } from "react-router";
import { DropdownMenu, Popover } from "radix-ui";
import { Bell, LogIn, LogOut, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthProvider";
import { IconButton } from "../components/IconButton";
import { useTheme } from "../theme/ThemeProvider";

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

/** The bell. Real alerts arrive in F7; for now it explains what will appear here. */
export function NotificationBell() {
  const { state } = useAuth();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <IconButton aria-label="Notifications">
          <Bell size={18} aria-hidden />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className={`${menuPanel} w-72 p-4`}>
          <p className="font-medium">Notifications</p>
          {state.status === "authenticated" ? (
            <p className="mt-1 text-muted">You're all caught up. Alerts about your places will show up here.</p>
          ) : (
            <p className="mt-1 text-muted">
              <Link to="/login" className="font-medium text-accent underline-offset-2 hover:underline">
                Log in
              </Link>{" "}
              to get alerts about the places you care about.
            </p>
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
