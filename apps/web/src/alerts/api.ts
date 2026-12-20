import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthProvider";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";

/** An alert: an event that happened near one of your places ("Alert" in docs/API_CONTRACTS.md). */
export interface Alert {
  id: string;
  userId: string;
  placeId: string;
  placeName: string;
  eventId: string;
  event: {
    title: string;
    category: string;
    severity: string;
    magnitude?: number;
    magnitudeUnit?: string;
    time: string;
    location: { lon: number; lat: number };
    url?: string;
  };
  distanceKm: number;
  bearing: string;
  reason: "match" | "nearby-on-add";
  briefingId?: string;
  read: boolean;
  createdAt: string;
}

export interface Notification {
  id: string;
  kind: "alert" | "briefing" | "approval";
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: string;
}

export const ALERT_KEYS = {
  unread: ["notifications", "unread"] as const,
  notifications: ["notifications", "list"] as const,
  summary: ["alerts", "summary"] as const,
  forPlace: (placeId: string) => ["alerts", "place", placeId] as const,
};

/** "M5.2 quake 120 km NE of Pune" (same wording as the server). */
export function alertTitle(alert: Pick<Alert, "event" | "distanceKm" | "bearing" | "placeName">): string {
  if (alert.event.category === "weather" || alert.event.category === "airQuality") return alert.event.title; // measured AT the place
  const where = `${Math.round(alert.distanceKm)} km ${alert.bearing} of ${alert.placeName}`;
  if (alert.event.category === "earthquakes") {
    const m = alert.event.magnitude === undefined ? "M?" : `M${alert.event.magnitude.toFixed(1)}`;
    return `${m} quake ${where}`;
  }
  const kind: Record<string, string> = { wildfires: "Wildfire", severeStorms: "Storm", volcanoes: "Volcano", floods: "Flood" };
  return `${kind[alert.event.category] ?? "Event"} ${where}`;
}

const useSignedIn = () => useAuth().state.status === "authenticated";

export function useUnreadCount() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: ALERT_KEYS.unread,
    queryFn: async () => (await api.request<{ count: number }>("/api/notifications/unread-count")).count,
    enabled,
    staleTime: 60_000,
  });
}

export function useNotifications(enabled: boolean) {
  const signedInNow = useSignedIn();
  return useQuery({
    queryKey: ALERT_KEYS.notifications,
    queryFn: async () => (await api.request<{ notifications: Notification[] }>("/api/notifications?limit=20")).notifications,
    enabled: enabled && signedInNow,
  });
}

/** How many alerts each place had in the last 24 h (for the "All quiet / N alerts" badges). */
export function useAlertSummary() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: ALERT_KEYS.summary,
    queryFn: async () =>
      (await api.request<{ places: Record<string, { last24h: number; latestAt: string }> }>("/api/alerts/summary")).places,
    enabled,
    staleTime: 60_000,
  });
}

export function usePlaceAlerts(placeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ALERT_KEYS.forPlace(placeId),
    queryFn: async () => (await api.request<{ alerts: Alert[] }>(`/api/alerts?placeId=${encodeURIComponent(placeId)}&limit=10`)).alerts,
    enabled,
  });
}

export function useNotificationActions() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };
  const markAllRead = useMutation({
    mutationFn: () => api.request<{ updated: number }>("/api/notifications/read-all", { method: "POST" }),
    // Optimistic: the badge clears at once.
    onMutate: () => {
      queryClient.setQueryData(ALERT_KEYS.unread, 0);
      queryClient.setQueryData<Notification[]>(ALERT_KEYS.notifications, (list) => list?.map((n) => ({ ...n, read: true })));
    },
    onSettled: refresh,
  });
  const markRead = useMutation({
    mutationFn: (id: string) => api.request(`/api/notifications/${id}/read`, { method: "POST" }),
    onSettled: refresh,
  });
  return { markAllRead, markRead };
}

/**
 * Listens for live alerts while you're logged in (mounted once, in the app shell):
 * a toast with a "View" button, a fresh bell count, and fresh place badges.
 */
export function AlertsLive() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const onAlert = useCallback(
    (alert: Alert) => {
      if (!alert?.id) return;
      toast(alertTitle(alert), {
        description: alert.reason === "nearby-on-add" ? "Already happening near this place" : alert.event.title,
        action: { label: "View", onClick: () => navigate(`/?event=${encodeURIComponent(alert.eventId)}`) },
      });
      void queryClient.invalidateQueries({ queryKey: ["alerts"] });
    },
    [queryClient, navigate],
  );
  // A briefing finished: alerts now link to it.
  const onBriefingReady = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["alerts"] });
  }, [queryClient]);
  useLiveEvent("briefing:ready", onBriefingReady);

  const onNotification = useCallback(() => {
    queryClient.setQueryData<number>(ALERT_KEYS.unread, (n) => (n ?? 0) + 1);
    void queryClient.invalidateQueries({ queryKey: ALERT_KEYS.notifications });
  }, [queryClient]);

  useLiveEvent<Alert>("alert:created", onAlert);
  useLiveEvent("notification:new", onNotification);
  return null;
}
