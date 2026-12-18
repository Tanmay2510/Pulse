import { Link } from "react-router";
import { ArrowRight, FileText, MapPin, Sparkles } from "lucide-react";
import { useAuth } from "../auth/AuthProvider";

const CARDS = [
  {
    to: "/places",
    icon: MapPin,
    title: "Watch your places",
    text: "Save home, family or a trip, with a circle around each.",
  },
  {
    to: "/briefings",
    icon: FileText,
    title: "Get AI briefings",
    text: "An AI analyst explains what an event means for your place.",
  },
  {
    to: "/ask",
    icon: Sparkles,
    title: "Ask anything",
    text: "\u201cWhy so many quakes near Japan today?\u201d",
  },
];

/** Placeholder for the Live Earth page. The real-time 3D globe replaces the sphere in F3. */
export function LiveEarthPage() {
  const { state } = useAuth();
  const name = state.status === "authenticated" ? state.user.name.split(" ")[0] : null;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col items-center px-4 py-10 sm:py-14">
      <div className="ep-sphere size-44 rounded-full sm:size-56" aria-hidden />
      <h1 className="mt-10 text-center text-3xl font-semibold tracking-tight sm:text-4xl">
        {name ? `Hello, ${name}.` : "The planet, live."}
      </h1>
      <p className="mt-3 max-w-xl text-center text-muted">
        Earthquakes, wildfires, storms and more will appear on a spinning 3D Earth here as they happen. The live globe
        arrives in F3.
      </p>

      <ul className="mt-10 grid w-full gap-3 sm:grid-cols-3">
        {CARDS.map(({ to, icon: Icon, title, text }) => (
          <li key={to}>
            <Link
              to={to}
              className="group flex h-full flex-col rounded-2xl border border-border bg-surface p-5 transition-colors hover:border-accent/60 hover:bg-surface-2"
            >
              <Icon size={22} className="text-accent" aria-hidden />
              <span className="mt-3 font-medium">{title}</span>
              <span className="mt-1 text-sm text-muted">{text}</span>
              <span className="mt-4 inline-flex items-center gap-1 text-sm text-accent">
                Open
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
