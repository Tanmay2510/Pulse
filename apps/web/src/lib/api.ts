/**
 * The website's single way of talking to the backend (always through the gateway at /api).
 *
 * Sessions:
 *  - the ACCESS token (15 min) lives only in memory, and is sent as `Authorization: Bearer …`
 *  - the REFRESH token (30 days) is kept in storage, and used to get a new access token
 *  - if a request gets 401, we refresh once and retry it; if refreshing fails, the session is over
 */

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

interface Session {
  user: User;
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
}

/** An error from the API, in our standard shape: { error: { code, message, details } }. */
export class ApiError extends Error {
  override name = "ApiError";
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Where the refresh token is kept between visits. */
export interface RefreshTokenStore {
  get(): string | null;
  set(token: string | null): void;
}

export interface ApiClientOptions {
  refreshStore: RefreshTokenStore;
  /** Called when the server says the session is over (refresh token rejected). */
  onSessionLost?: () => void;
  /** Replaceable in tests. */
  fetch?: typeof fetch;
  baseUrl?: string;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** Send the access token (default true). */
  auth?: boolean;
}

function friendlyStatus(status: number): string {
  if (status === 502 || status === 503) return "The server is having trouble right now. Please try again shortly.";
  if (status === 404) return "Not found.";
  return "Something went wrong. Please try again.";
}

export function createApiClient(options: ApiClientOptions) {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const base = options.baseUrl ?? "";
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;

  function send(path: string, method: string, body: unknown, withAuth: boolean): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (withAuth && accessToken) headers.authorization = `Bearer ${accessToken}`;
    return doFetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function parse<T>(res: Response): Promise<T> {
    const text = res.status === 204 ? "" : await res.text();
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }
    if (!res.ok) {
      const error = (data as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
      throw new ApiError(
        res.status,
        error?.code ?? `HTTP_${res.status}`,
        error?.message ?? friendlyStatus(res.status),
        error?.details,
      );
    }
    return data as T;
  }

  async function doRefresh(): Promise<boolean> {
    const refreshToken = options.refreshStore.get();
    if (!refreshToken) return false;
    let res: Response;
    try {
      res = await send("/api/auth/refresh", "POST", { refreshToken }, false);
    } catch {
      return false; // offline: keep the session and try again later
    }
    if (res.ok) {
      const data = (await res.json()) as Omit<Session, "user">;
      accessToken = data.accessToken;
      options.refreshStore.set(data.refreshToken);
      return true;
    }
    if (res.status === 401) {
      accessToken = null;
      options.refreshStore.set(null);
      options.onSessionLost?.();
    }
    return false;
  }

  /** Gets a new access token. Many callers at once share ONE refresh request. */
  function refreshSession(): Promise<boolean> {
    if (!refreshing) {
      refreshing = doRefresh().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  async function request<T>(path: string, { method = "GET", body, auth = true }: RequestOptions = {}): Promise<T> {
    let res: Response;
    try {
      res = await send(path, method, body, auth);
      if (res.status === 401 && auth && options.refreshStore.get() && (await refreshSession())) {
        res = await send(path, method, body, auth);
      }
    } catch {
      throw new ApiError(0, "NETWORK", "Can't reach Earth Pulse. Check your internet connection.");
    }
    return parse<T>(res);
  }

  function adopt(session: Session): User {
    accessToken = session.accessToken;
    options.refreshStore.set(session.refreshToken);
    return session.user;
  }

  return {
    request,
    refreshSession,
    getAccessToken: () => accessToken,
    hasRefreshToken: () => options.refreshStore.get() !== null,

    async register(name: string, email: string, password: string): Promise<User> {
      return adopt(
        await request<Session>("/api/auth/register", { method: "POST", body: { name, email, password }, auth: false }),
      );
    },

    async login(email: string, password: string): Promise<User> {
      return adopt(await request<Session>("/api/auth/login", { method: "POST", body: { email, password }, auth: false }));
    },

    async me(): Promise<User> {
      return (await request<{ user: User }>("/api/auth/me")).user;
    },

    /** Ends the session on the server (best effort) and forgets it here. */
    async logout(): Promise<void> {
      const refreshToken = options.refreshStore.get() ?? undefined;
      try {
        await send("/api/auth/logout", "POST", { refreshToken }, true);
      } catch {
        // Offline: we still forget the session locally.
      } finally {
        accessToken = null;
        options.refreshStore.set(null);
      }
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
