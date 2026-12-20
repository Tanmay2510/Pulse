import { Outlet, useLocation } from "react-router";
import { AlertsLive } from "../alerts/api";
import { ApprovalsLive } from "../briefings/api";
import { useAuth } from "../auth/AuthProvider";
import { Logo } from "../components/Logo";
import { BottomTabs } from "./BottomTabs";
import { ConnectionIndicator } from "./ConnectionIndicator";
import { Sidebar } from "./Sidebar";
import { NotificationBell, ThemeToggle, UserMenu } from "./TopBarControls";
import { titleForPath } from "./nav";

/**
 * The frame around every main page:
 *   phone   -> top bar + content + bottom tabs
 *   tablet  -> icon rail + top bar + content
 *   desktop -> sidebar + top bar + content
 */
export function AppShell() {
  const { pathname } = useLocation();
  const title = titleForPath(pathname);
  const { state } = useAuth();

  return (
    <div className="flex h-dvh overflow-hidden bg-bg text-fg">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-fg"
      >
        Skip to content
      </a>

      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface/80 px-3 backdrop-blur sm:px-4">
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <Logo size={26} />
            <span className="truncate font-semibold tracking-tight max-[359px]:sr-only">Earth Pulse</span>
          </div>
          <p className="hidden truncate text-sm font-medium text-muted md:block">{title}</p>

          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <ConnectionIndicator />
            <NotificationBell />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>

        <main
          id="main"
          tabIndex={-1}
          className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-[calc(4.5rem+env(safe-area-inset-bottom))] outline-none md:pb-0"
        >
          <Outlet />
        </main>
      </div>

      <BottomTabs />
      {/* Live alerts: toasts, bell count and place badges (F7). */}
      {state.status === "authenticated" && (
        <>
          <AlertsLive />
          <ApprovalsLive />
        </>
      )}
    </div>
  );
}
