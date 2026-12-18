import { Link } from "react-router";
import { ChartColumn, Compass, FileText, MapPin, MessageCircle } from "lucide-react";
import { ComingSoon } from "../components/ComingSoon";

const linkButton =
  "inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2";

export function PlacesPage() {
  return (
    <ComingSoon icon={MapPin} title="My Places" feature="F6">
      Save the places you care about (home, family, a trip), each with its own circle and alert rules.
    </ComingSoon>
  );
}

export function BriefingsPage() {
  return (
    <ComingSoon icon={FileText} title="Briefings" feature="F9">
      When something happens near one of your places, an AI analyst writes you a plain-language risk briefing here.
    </ComingSoon>
  );
}

export function AskPage() {
  return (
    <ComingSoon icon={MessageCircle} title="Ask Earth Pulse" feature="F11">
      Chat with the Earth analyst about any event or place. Places in its answers will fly the globe there.
    </ComingSoon>
  );
}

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
