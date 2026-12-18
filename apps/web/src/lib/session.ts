import { createApiClient } from "./api";
import { storage } from "./storage";

const REFRESH_KEY = "ep-refresh";
const sessionLostListeners = new Set<() => void>();

/** The one API client the whole app shares. */
export const api = createApiClient({
  refreshStore: {
    get: () => storage.get(REFRESH_KEY),
    set: (token) => (token ? storage.set(REFRESH_KEY, token) : storage.remove(REFRESH_KEY)),
  },
  onSessionLost: () => sessionLostListeners.forEach((listener) => listener()),
});

/** Be told when the server ends the session (e.g. the refresh token expired). */
export function onSessionLost(listener: () => void): () => void {
  sessionLostListeners.add(listener);
  return () => sessionLostListeners.delete(listener);
}
