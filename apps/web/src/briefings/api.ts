import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";
import { PLACES_KEY } from "../places/api";

/** "waiting" (F10): the analyst paused to ask you something. */
export type BriefingStatus = "queued" | "running" | "waiting" | "done" | "failed" | "skipped";

/** A question the AI analyst asked before changing anything (F10). */
export interface Approval {
  toolCallId: string;
  name: "add_watched_place";
  input: { name: string; lat: number; lon: number; radius_km: number };
  /** Exactly what will happen on Approve, in plain words. */
  description: string;
  status: "pending" | "allowed" | "denied";
  result: string | null;
  placeId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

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
  approvals: Approval[];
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

/** Pure: shows an answer on its approval straight away (before the server confirms). */
export function applyDecision(list: Briefing[], toolCallId: string, status: Approval["status"], result: string | null = null): Briefing[] {
  return list.map((b) =>
    b.approvals?.some((a) => a.toolCallId === toolCallId)
      ? { ...b, approvals: b.approvals.map((a) => (a.toolCallId === toolCallId ? { ...a, status, result: result ?? a.result } : a)) }
      : b,
  );
}

/** F10: Approve or Deny. The server resumes the paused agent with the answer. */
export function useDecideApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ toolCallId, decision }: { toolCallId: string; decision: "allow" | "deny" }) =>
      api.request<{ approval: Approval }>(`/api/approvals/${encodeURIComponent(toolCallId)}`, { method: "POST", body: { decision } }),
    onSuccess: ({ approval }) => {
      queryClient.setQueriesData<{ briefings: Briefing[]; aiEnabled: boolean }>({ queryKey: LIST_KEY }, (old) =>
        old ? { ...old, briefings: applyDecision(old.briefings, approval.toolCallId, approval.status, approval.result) } : old,
      );
      if (approval.status === "allowed") {
        toast.success(approval.placeId ? `Added "${approval.input.name}" to My Places` : (approval.result ?? "Approved"));
        void queryClient.invalidateQueries({ queryKey: PLACES_KEY }); // the new place shows on the globe now
      } else {
        toast("Declined. Nothing was changed.");
      }
    },
    onError: (error: Error) => {
      toast.error(`Couldn't send your answer: ${error.message}`);
      void queryClient.invalidateQueries({ queryKey: LIST_KEY }); // maybe it was already answered elsewhere
    },
  });
}

/**
 * F10, mounted once in the app shell: a toast when the analyst asks for your OK (wherever you are),
 * and fresh places / briefings when an answer is applied (also from another tab or device).
 */
export function ApprovalsLive() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const onRequested = useCallback(
    (msg: { briefingId?: string; chatId?: string; description: string; input?: { name?: string } }) => {
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      // F11: questions can come from a chat too; "Review" opens wherever it was asked.
      const where = msg.chatId ? `/ask/${encodeURIComponent(msg.chatId)}` : msg.briefingId ? `/briefings?id=${encodeURIComponent(msg.briefingId)}` : null;
      if (msg.chatId && location.pathname === where) return; // the card is already on screen
      toast("The AI analyst asks for your OK", {
        description: msg.description,
        duration: 15_000,
        action: where ? { label: "Review", onClick: () => navigate(where) } : undefined,
      });
    },
    [queryClient, navigate],
  );
  const onResolved = useCallback(
    (msg: { decision: "allow" | "deny" }) => {
      void queryClient.invalidateQueries({ queryKey: LIST_KEY });
      if (msg.decision === "allow") void queryClient.invalidateQueries({ queryKey: PLACES_KEY });
    },
    [queryClient],
  );
  useLiveEvent("approval:requested", onRequested);
  useLiveEvent("approval:resolved", onResolved);
  return null;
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
