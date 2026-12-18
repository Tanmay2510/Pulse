import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./AuthProvider";

/** Wraps pages that need a logged-in user. Others are sent to /login and brought back afterwards. */
export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === "loading") {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6" aria-busy="true" aria-label="Loading">
        <div className="h-8 w-48 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
        <div className="h-32 animate-pulse rounded-2xl bg-surface-2 motion-reduce:animate-none" />
      </div>
    );
  }
  if (state.status === "anonymous") {
    const from = location.pathname + location.search;
    return <Navigate to={`/login?from=${encodeURIComponent(from)}`} replace />;
  }
  return <Outlet />;
}
