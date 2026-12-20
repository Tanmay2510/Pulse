import { Link } from "react-router";
import { ChartColumn, Compass } from "lucide-react";
import { ComingSoon } from "../components/ComingSoon";

const linkButton =
  "inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2";

export function StatsPage() {
  return (
    <ComingSoon icon={ChartColumn} title="Stats" feature="F12">
      The biggest quakes of the day, event counts, data-source health, and a timeline that replays the last 24 hours.
    </ComingSoon>
  );
}

export function NotFoundPage() {
  return (
    <ComingSoon
      icon={Compass}
      title="This page doesn't exist"
      action={
        <Link to="/" className={linkButton}>
          Back to Live Earth
        </Link>
      }
    >
      The link may be broken, or the page may have moved.
    </ComingSoon>
  );
}
