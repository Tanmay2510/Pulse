import { useCallback, useState, useSyncExternalStore } from "react";
import { storage } from "./storage";

/** True while a CSS media query matches, e.g. useMediaQuery("(min-width: 1024px)"). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** A true/false setting remembered in this browser (e.g. "sidebar collapsed"). */
export function useStoredBoolean(key: string, initial: boolean): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState<boolean>(() => {
    const saved = storage.get(key);
    return saved === null ? initial : saved === "true";
  });
  const update = useCallback(
    (next: boolean) => {
      setValue(next);
      storage.set(key, String(next));
    },
    [key],
  );
  return [value, update];
}
