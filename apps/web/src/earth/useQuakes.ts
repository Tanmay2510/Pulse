import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";
import { isNewArrival, mergeEvent } from "./data";
import type { ApiEvent, EventsResponse } from "./types";

export const QUAKES_KEY = ["events", "7d"] as const;

/**
 * The last 7 days of events, loaded once (one request), then kept up to date by the live
 * connection: every `event:upserted` the server pushes is merged straight into the cached list,
 * so the page never needs to refetch. `onArrival` is told about brand-new quakes (for ripples).
 */
export function useQuakes(onArrival: (event: ApiEvent) => void) {
  const queryClient = useQueryClient();
  const onArrivalRef = useRef(onArrival);
  useEffect(() => {
    onArrivalRef.current = onArrival;
  }, [onArrival]);

  const query = useQuery({
    queryKey: QUAKES_KEY,
    queryFn: () => api.request<EventsResponse>("/api/events?window=7d&limit=5000", { auth: false }),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000, // a safety net in case a live message was missed
  });

  const handleUpsert = useCallback(
    (incoming: ApiEvent) => {
      if (!incoming?.id || !incoming.location?.coordinates) return;
      let arrived = false;
      queryClient.setQueryData<EventsResponse>(QUAKES_KEY, (old) => {
        if (!old) return old;
        arrived = isNewArrival(old.events, incoming);
        return { ...old, events: mergeEvent(old.events, incoming) };
      });
      if (arrived) onArrivalRef.current(incoming);
    },
    [queryClient],
  );
  useLiveEvent<ApiEvent>("event:upserted", handleUpsert);

  return query;
}

/** One event by id (for links to quakes outside the loaded week or current filters). */
export function useEvent(id: string | null, known: ApiEvent | undefined) {
  return useQuery({
    queryKey: ["event", id],
    queryFn: async () => (await api.request<{ event: ApiEvent }>(`/api/events/${encodeURIComponent(id!)}`, { auth: false })).event,
    enabled: Boolean(id) && !known,
    staleTime: 60_000,
  });
}
