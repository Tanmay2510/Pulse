import type { Place, PlaceInput } from "./types";

/**
 * Pure helpers for "optimistic" updates: we change the list on screen straight away, before the
 * server answers, and put the old list back if the server says no.
 */

/** A stand-in place shown while the server is still creating the real one. */
export function draftPlace(input: PlaceInput, tempId: string, now: string = new Date().toISOString()): Place {
  return { ...input, id: tempId, userId: "me", createdAt: now, updatedAt: now };
}

export const isDraftId = (id: string) => id.startsWith("temp-");

export function addPlace(list: Place[], place: Place): Place[] {
  return [...list.filter((p) => p.id !== place.id), place];
}

/** Replaces one place (by id), e.g. the stand-in with the real one. Keeps the order. */
export function replacePlace(list: Place[], id: string, place: Place): Place[] {
  return list.map((p) => (p.id === id ? place : p));
}

export function patchPlace(list: Place[], id: string, patch: Partial<PlaceInput>): Place[] {
  return list.map((p) => (p.id === id ? { ...p, ...patch } : p));
}

export function removePlace(list: Place[], id: string): Place[] {
  return list.filter((p) => p.id !== id);
}

/** Puts a restored place back where it was (places are listed oldest first). */
export function restorePlace(list: Place[], place: Place): Place[] {
  return [...removePlace(list, place.id), place].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
