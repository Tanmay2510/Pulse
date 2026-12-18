import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthProvider";
import { api } from "../lib/session";

/**
 * The live connection: one Socket.IO connection (a WebSocket that stays open) to the gateway.
 * The server pushes events through it; nothing needs to refresh the page.
 */
export type LiveStatus = "connecting" | "live" | "reconnecting" | "offline";

interface LiveContextValue {
  status: LiveStatus;
  socket: Socket | null;
}

const LiveContext = createContext<LiveContextValue>({ status: "connecting", socket: null });

export function LiveProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const userId = state.status === "authenticated" ? state.user.id : null;
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [socket, setSocket] = useState<Socket | null>(null);

  useEffect(() => {
    if (state.status === "loading") return; // wait until we know who the user is

    const socket = io({
      path: "/socket.io",
      // Read the token on every (re)connect, so a refreshed token is used automatically.
      auth: (cb) => cb({ token: api.getAccessToken() ?? "" }),
      reconnectionDelayMax: 5000,
    });
    const notConnected = (): LiveStatus => (navigator.onLine ? "reconnecting" : "offline");

    setSocket(socket);
    setStatus(navigator.onLine ? "connecting" : "offline");

    socket.on("connect", () => setStatus("live"));
    socket.on("disconnect", (reason) => {
      if (reason !== "io client disconnect") setStatus(notConnected());
    });
    socket.io.on("reconnect_attempt", () => setStatus(notConnected()));
    socket.on("connect_error", async (error) => {
      setStatus(notConnected());
      // The gateway refused our token (probably expired): get a new one and try again.
      if (error.message === "UNAUTHORIZED") {
        await api.refreshSession();
        setTimeout(() => socket.connect(), 500);
      }
    });

    // A simple broadcast message, e.g. from `redis-cli publish live:global '{"event":"notice","data":{"message":"Hi"}}'`.
    socket.on("notice", (data: unknown) => {
      const message = (data as { message?: unknown } | null)?.message;
      if (typeof message === "string" && message.trim()) toast(message.slice(0, 300));
    });

    const goOffline = () => setStatus("offline");
    const goOnline = () => setStatus(socket.connected ? "live" : "reconnecting");
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);

    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
      socket.disconnect();
      setSocket(null);
    };
  }, [state.status, userId]);

  return <LiveContext.Provider value={{ status, socket }}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveContextValue {
  return useContext(LiveContext);
}

/** Run `handler` whenever the server pushes `event` (used by later features). */
export function useLiveEvent<T>(event: string, handler: (data: T) => void): void {
  const { socket } = useLive();
  useEffect(() => {
    if (!socket) return;
    socket.on(event, handler);
    return () => {
      socket.off(event, handler);
    };
  }, [socket, event, handler]);
}
