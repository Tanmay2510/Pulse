import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/session";
import { addPlace, draftPlace, patchPlace, removePlace, replacePlace, restorePlace } from "./list";
import type { GeocodeResult, Place, PlaceInput } from "./types";

export const PLACES_KEY = ["places"] as const;

/** The logged-in user's places. */
export function usePlaces(enabled = true) {
  return useQuery({
    queryKey: PLACES_KEY,
    queryFn: async () => (await api.request<{ places: Place[] }>("/api/places")).places,
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Create / edit / delete / restore, all OPTIMISTIC: the list changes on screen at once, and if the
 * server says no, the old list comes back and a toast explains why.
 */
export function usePlaceMutations() {
  const queryClient = useQueryClient();
  const snapshot = async () => {
    await queryClient.cancelQueries({ queryKey: PLACES_KEY }); // don't let a refetch overwrite our change
    return queryClient.getQueryData<Place[]>(PLACES_KEY) ?? [];
  };
  const set = (updater: (list: Place[]) => Place[]) =>
    queryClient.setQueryData<Place[]>(PLACES_KEY, (old) => updater(old ?? []));
  const rollback = (previous: Place[] | undefined, what: string) => (error: Error) => {
    if (previous) queryClient.setQueryData(PLACES_KEY, previous);
    toast.error(`Couldn't ${what}`, { description: error.message });
  };

  const create = useMutation({
    mutationFn: (input: PlaceInput) => api.request<{ place: Place }>("/api/places", { method: "POST", body: input }),
    onMutate: async (input) => {
      const previous = await snapshot();
      const tempId = `temp-${Date.now()}`;
      set((list) => addPlace(list, draftPlace(input, tempId)));
      return { previous, tempId };
    },
    onSuccess: ({ place }, _input, ctx) => set((list) => replacePlace(list, ctx!.tempId, place)),
    onError: (error, _input, ctx) => rollback(ctx?.previous, "add the place")(error),
  });

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<PlaceInput> }) =>
      api.request<{ place: Place }>(`/api/places/${id}`, { method: "PATCH", body: patch }),
    onMutate: async ({ id, patch }) => {
      const previous = await snapshot();
      set((list) => patchPlace(list, id, patch));
      return { previous };
    },
    onSuccess: ({ place }) => set((list) => replacePlace(list, place.id, place)),
    onError: (error, _vars, ctx) => rollback(ctx?.previous, "save your changes")(error),
  });

  const restore = useMutation({
    mutationFn: (place: Place) => api.request<{ place: Place }>(`/api/places/${place.id}/restore`, { method: "POST" }),
    onMutate: async (place) => {
      const previous = await snapshot();
      set((list) => restorePlace(list, place));
      return { previous };
    },
    onSuccess: ({ place }) => set((list) => replacePlace(list, place.id, place)),
    onError: (error, _place, ctx) => rollback(ctx?.previous, "bring the place back")(error),
  });

  const remove = useMutation({
    mutationFn: (place: Place) => api.request<{ place: Place }>(`/api/places/${place.id}`, { method: "DELETE" }),
    onMutate: async (place) => {
      const previous = await snapshot();
      set((list) => removePlace(list, place.id));
      // Undo for 6 seconds: it calls "restore" on the server.
      toast(`Removed “${place.name}”`, {
        duration: 6000,
        action: { label: "Undo", onClick: () => restore.mutate(place) },
      });
      return { previous };
    },
    onError: (error, _place, ctx) => rollback(ctx?.previous, "remove the place")(error),
  });

  return { create, update, remove, restore };
}

/** Waits until the value stops changing for `ms` (so we don't search on every keystroke). */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Place-name search (Open-Meteo through our places-service), 250 ms after typing stops. */
export function useGeocode(query: string) {
  const q = useDebounced(query.trim(), 250);
  const result = useQuery({
    queryKey: ["geocode", q.toLowerCase()],
    queryFn: async () =>
      (await api.request<{ results: GeocodeResult[] }>(`/api/geocode?q=${encodeURIComponent(q)}`)).results,
    enabled: q.length >= 2,
    staleTime: 24 * 60 * 60_000,
  });
  return { ...result, debouncing: q !== query.trim() };
}
