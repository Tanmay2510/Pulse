import type { ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "../../components/Logo";
import { ThemeToggle } from "../../layout/TopBarControls";

/** Full-screen, centred card for the login and register pages. */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col bg-bg text-fg">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(59_130_246/0.18),transparent_60%)]"
      />
      <header className="relative flex items-center justify-between px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-2 rounded-lg font-semibold tracking-tight">
          <Logo />
          Earth Pulse
        </Link>
        <ThemeToggle />
      </header>
      <main className="relative flex flex-1 items-start justify-center px-4 pt-6 pb-12 sm:items-center sm:pt-0">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-xl shadow-black/10 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}
