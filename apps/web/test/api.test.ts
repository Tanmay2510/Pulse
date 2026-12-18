import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "../src/lib/api";

/** A tiny fake server: each test describes how it answers. */
function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body?: unknown }) {
  return vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const { status, body } = handler(String(input), init);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function memoryStore(initial: string | null = null) {
  let value = initial;
  return { get: () => value, set: (t: string | null) => void (value = t) };
}

const session = {
  user: { id: "u1", name: "Asha", email: "a@example.com", createdAt: "2026-12-18T00:00:00.000Z" },
  accessToken: "access-1",
  accessTokenExpiresAt: "2026-12-18T00:15:00.000Z",
  refreshToken: "refresh-1",
};

describe("api client", () => {
  it("logs in, keeps the refresh token, and sends the access token afterwards", async () => {
    const store = memoryStore();
    const fetch = fakeFetch((url, init) => {
      if (url === "/api/auth/login") return { status: 200, body: session };
      const auth = (init.headers as Record<string, string>).authorization;
      return { status: 200, body: { user: session.user, seenAuth: auth } };
    });
    const api = createApiClient({ fetch, refreshStore: store });

    await api.login("a@example.com", "pw");
    const me = await api.request<{ seenAuth: string }>("/api/auth/me");

    expect(store.get()).toBe("refresh-1");
    expect(me.seenAuth).toBe("Bearer access-1");
  });

  it("on a 401, refreshes once and retries the request", async () => {
    let current = "expired";
    const fetch = fakeFetch((url, init) => {
      if (url === "/api/auth/refresh") {
        current = "fresh";
        return { status: 200, body: { accessToken: "fresh", refreshToken: "refresh-2" } };
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === `Bearer ${current}` && current === "fresh"
        ? { status: 200, body: { ok: true } }
        : { status: 401, body: { error: { code: "UNAUTHORIZED", message: "expired" } } };
    });
    const store = memoryStore("refresh-1");
    const api = createApiClient({ fetch, refreshStore: store });

    await expect(api.request("/api/thing")).resolves.toEqual({ ok: true });
    expect(store.get()).toBe("refresh-2");
  });

  it("shares ONE refresh between many requests that fail at the same time", async () => {
    let refreshCalls = 0;
    const fetch = fakeFetch((url, init) => {
      if (url === "/api/auth/refresh") {
        refreshCalls++;
        return { status: 200, body: { accessToken: "fresh", refreshToken: "refresh-2" } };
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === "Bearer fresh" ? { status: 200, body: { ok: true } } : { status: 401 };
    });
    const api = createApiClient({ fetch, refreshStore: memoryStore("refresh-1") });

    await Promise.all([api.request("/api/a"), api.request("/api/b"), api.request("/api/c")]);
    expect(refreshCalls).toBe(1);
  });

  it("ends the session when the refresh token is rejected", async () => {
    const onSessionLost = vi.fn();
    const store = memoryStore("old-refresh");
    const fetch = fakeFetch(() => ({ status: 401, body: { error: { code: "UNAUTHORIZED", message: "nope" } } }));
    const api = createApiClient({ fetch, refreshStore: store, onSessionLost });

    await expect(api.request("/api/thing")).rejects.toBeInstanceOf(ApiError);
    expect(onSessionLost).toHaveBeenCalledOnce();
    expect(store.get()).toBeNull();
  });

  it("turns error responses into ApiError with the server's code and message", async () => {
    const fetch = fakeFetch(() => ({
      status: 429,
      body: { error: { code: "RATE_LIMITED", message: "Too many requests.", details: { retryAfterSeconds: 30 } } },
    }));
    const api = createApiClient({ fetch, refreshStore: memoryStore() });

    const error = await api.login("a@example.com", "pw").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "RATE_LIMITED", message: "Too many requests." });
  });

  it("explains network failures in plain words", async () => {
    const failingFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    const api = createApiClient({ fetch: failingFetch, refreshStore: memoryStore() });

    await expect(api.request("/api/thing")).rejects.toMatchObject({ code: "NETWORK" });
  });

  it("logout forgets the session even if the server can't be reached", async () => {
    const store = memoryStore("refresh-1");
    const offlineFetch = vi.fn(async () => {
      throw new TypeError("offline");
    }) as unknown as typeof globalThis.fetch;
    const api = createApiClient({ fetch: offlineFetch, refreshStore: store });

    await api.logout();
    expect(store.get()).toBeNull();
    expect(api.getAccessToken()).toBeNull();
  });
});
