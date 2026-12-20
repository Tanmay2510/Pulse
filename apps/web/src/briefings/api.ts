import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";

export type BriefingStatus = "queued" | "running" | "done" | "failed" | "skipped";

/** An AI risk briefing ("Briefing" in docs/API_CONTRACTS.md). */
export interface Briefing {
  id: string;
  placeId: string;
  placeName: string;
  alertIds: string[];
  eventIds: string[];
  alerts: Array<{ title: string; category: string; severity: string; distanceKm: number; bearing: string; time: string; eventId: string }>;
  severity: string;
  status: BriefingStatus;
  progress: Array<{ at: string; label: string }>;
  report: string | null;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  read: boolean;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
}

export interface BriefingFilters {
  placeId: string;
  severity: string;
  unread: boolean;
}

const LIST_KEY = ["briefings", "list"] as const;

export function useBriefings(filters: BriefingFilters) {
  const q = new URLSearchParams({ limit: "30" });
  if (filters.placeId) q.set("placeId", filters.placeId);
  if (filters.severity) q.set("severity", filters.severity);
  if (filters.unread) q.set("unread", "true");
  return useQuery({
    queryKey: [...LIST_KEY, filters],
    queryFn: () => api.request<{ briefings: Briefing[]; aiEnabled: boolean }>(`/api/briefings?${q}`),
  });
}

export function useMarkBriefingRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.request(`/api/briefings/${id}/read`, { method: "POST" }),
    onMutate: (id) => {
      queryClient.setQueriesData<{ briefings: Briefing[]; aiEnabled: boolean }>({ queryKey: LIST_KEY }, (old) =>
        old ? { ...old, briefings: old.briefings.map((b) => (b.id === id ? { ...b, read: true } : b)) } : old,
      );
    },
  });
}

/** Pure: applies one live progress message to a list of briefings. */
export function applyProgress(
  list: Briefing[],
  msg: { briefingId: string; status: BriefingStatus; label: string; at: string },
): Briefing[] {
  return list.map((b) =>
    b.id === msg.briefingId
      ? { ...b, status: msg.status, progress: b.progress.some((p) => p.at === msg.at && p.label === msg.label) ? b.progress : [...b.progress, { at: msg.at, label: msg.label }] }
      : b,
  );
}

/**
 * Live updates while the Briefings page is open: progress steps appear as the agent works,
 * and the finished report is fetched when it's ready.
 */
export function useBriefingsLive() {
  const queryClient = useQueryClient();
  const onProgress = useCallback(
    (msg: { briefingId: string; status: BriefingStatus; label: string; at: string }) => {
      let known = false;
      queryClient.setQueriesData<{ briefings: Briefing[]; aiEnabled: boolean }>({ queryKey: LIST_KEY }, (old) => {
        if (!old) return old;
        known ||= old.briefings.some((b) => b.id === msg.briefingId);
        return { ...old, briefings: applyProgress(old.briefings, msg) };
      });
      // New briefing, a status change, or new alerts joined: refetch (cheap) so severity/counts stay right.
      if (!known || msg.status !== "running" || msg.label === "Reading the alerts…" || msg.label === "Resuming where it stopped…") {
        void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      }
    },
    [queryClient],
  );
  useLiveEvent("briefing:progress", onProgress);
}

/** Your alerts for one event (to show "Read the briefing" on Live Earth). */
export function useEventAlerts(eventId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["alerts", "event", eventId],
    queryFn: async () =>
      (await api.request<{ alerts: Array<{ id: string; briefingId?: string; placeName: string }> }>(`/api/alerts?eventId=${encodeURIComponent(eventId!)}&limit=5`)).alerts,
    enabled: enabled && Boolean(eventId),
    staleTime: 60_000,
  });
}
