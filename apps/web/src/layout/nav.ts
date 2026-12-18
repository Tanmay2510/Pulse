import { ChartColumn, Earth, FileText, MapPin, MessageCircle, type LucideIcon } from "lucide-react";

export interface NavItem {
  to: string;
  /** Full name (sidebar, page title). */
  label: string;
  /** Short name (phone tab bar). */
  short: string;
  icon: LucideIcon;
  /** Needs a logged-in user. */
  private: boolean;
}

/** The five main pages, in the order they appear in every navigation bar. */
export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Live Earth", short: "Earth", icon: Earth, private: false },
  { to: "/places", label: "My Places", short: "Places", icon: MapPin, private: true },
  { to: "/briefings", label: "Briefings", short: "Briefings", icon: FileText, private: true },
  { to: "/ask", label: "Ask Earth Pulse", short: "Ask", icon: MessageCircle, private: true },
  { to: "/stats", label: "Stats", short: "Stats", icon: ChartColumn, private: false },
];

export function titleForPath(pathname: string): string {
  const item = NAV_ITEMS.find((nav) => (nav.to === "/" ? pathname === "/" : pathname.startsWith(nav.to)));
  return item?.label ?? "Earth Pulse";
}
