import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";
import { NATURAL_CATEGORIES } from "./categories";
import { isNewArrival, mergeEvent, mergeNatural } from "./data";
import type { ApiEvent, EventsResponse } from "./types";

export const QUAKES_KEY = ["events", "quakes", "7d"] as const;
export const NATURAL_KEY = ["events", "natural", "open"] as const;

/**
 * The page's data, loaded once and then kept up to date by the live connection:
 *   quakes:  the last 7 days of earthquakes
 *   natural: open NASA EONET events (wildfires, storms…) updated in the last 30 days (F5)
 * Every `event:upserted` the server pushes is merged straight into the right cached list,
 * so the page never needs to refetch. `onArrival` is told about brand-new events.
 */
export function useEarthEvents(onArrival: (event: ApiEvent) => void) {
  const queryClient = useQueryClient();
  const onArrivalRef = useRef(onArrival);
  useEffect(() => {
    onArrivalRef.current = onArrival;
  }, [onArrival]);

  const quakes = useQuery({
    queryKey: QUAKES_KEY,
    queryFn: () => api.request<EventsResponse>("/api/events?window=7d&categories=earthquakes&limit=5000", { auth: false }),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000, // a safety net in case a live message was missed
  });

  const natural = useQuery({
    queryKey: NATURAL_KEY,
    queryFn: () =>
      api.request<EventsResponse>(
        `/api/events?window=30d&by=updated&status=open&limit=2000&categories=${NATURAL_CATEGORIES.join(",")}`,
        { auth: false },
      ),
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });

  const handleUpsert = useCallback(
    (incoming: ApiEvent) => {
      if (!incoming?.id || !incoming.location?.coordinates) return;
      let arrived = false;
      if (incoming.category === "earthquakes") {
        queryClient.setQueryData<EventsResponse>(QUAKES_KEY, (old) => {
          if (!old) return old;
          arrived = isNewArrival(old.events, incoming);
          return { ...old, events: mergeEvent(old.events, incoming) };
        });
      } else {
        queryClient.setQueryData<EventsResponse>(NATURAL_KEY, (old) => {
          if (!old) return old;
          arrived = incoming.status === "open" && isNewArrival(old.events, incoming);
          return { ...old, events: mergeNatural(old.events, incoming) };
        });
      }
      // Keep an open details panel up to date too (e.g. a storm's path growing).
      queryClient.setQueryData(["event", incoming.id], incoming);
      if (arrived) onArrivalRef.current(incoming);
    },
    [queryClient],
  );
  useLiveEvent<ApiEvent>("event:upserted", handleUpsert);

  return { quakes, natural };
}

/** One event by id (for links to events outside the loaded lists or current filters). */
export function useEvent(id: string | null, known: ApiEvent | undefined) {
  return useQuery({
    queryKey: ["event", id],
    // Sent with your login (if any): private weather events (F8) only open for their place's owner.
    queryFn: async () => (await api.request<{ event: ApiEvent }>(`/api/events/${encodeURIComponent(id!)}`)).event,
    enabled: Boolean(id) && !known,
    staleTime: 60_000,
  });
}
