import { clsx, type ClassValue } from "clsx";

/** Joins CSS class names, skipping empty/false ones: cn("a", isOn && "b") -> "a b". */
export function cn(...values: ClassValue[]): string {
  return clsx(values);
}
