import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createLogger, createServiceApp, notFound, requireInternal, requireUser, type HealthCheck } from "../src";

const logger = createLogger("test", "silent", false);
const TOKEN = "internal-secret-1234567890";
let server: Server | undefined;

/** Starts an app on a random free port and returns its base URL. */
async function serve(checks: Record<string, HealthCheck> = {}) {
  const app = createServiceApp({
    service: "test-service",
    logger,
    checks,
    routes: (app) => {
      app.post("/things", (req, res) => {
        const body = z.object({ name: z.string().min(2) }).parse(req.body);
        res.status(201).json({ thing: body });
      });
      app.get("/missing", () => {
        throw notFound("That thing does not exist");
      });
      app.get("/crash", async () => {
        throw new Error("secret internal detail");
      });
      app.get("/me", requireInternal(TOKEN), requireUser, (req, res) => {
        res.json({ userId: req.userId });
      });
    },
  });
  server = createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe("GET /health", () => {
  it("is 200 ok when every check passes", async () => {
    const base = await serve({ mongo: async () => {}, redis: async () => {} });
    const res = await fetch(`${base}/health`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      service: "test-service",
      checks: { mongo: "ok", redis: "ok" },
    });
  });

  it("is 503 degraded and names the failing dependency", async () => {
    const base = await serve({
      mongo: async () => {},
      kafka: async () => {
        throw new Error("broker unreachable");
      },
    });
    const res = await fetch(`${base}/health`);
    const body = (await res.json()) as { status: string; checks: Record<string, string> };

    expect(res.status).toBe(503);
    expect(body.status).toBe("degraded");
    expect(body.checks.kafka).toBe("error: broker unreachable");
  });
});

describe("error responses", () => {
  it("turns validation problems into 400 VALIDATION_FAILED", async () => {
    const base = await serve();
    const res = await fetch(`${base}/things`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    const body = (await res.json()) as { error: { code: string; details: Array<{ path: string }> } };

    expect(res.status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.details[0]?.path).toBe("name");
  });

  it("rejects a body that isn't JSON", async () => {
    const base = await serve();
    const res = await fetch(`${base}/things`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    expect(res.status).toBe(400);
  });

  it("uses the status and code of an AppError", async () => {
    const base = await serve();
    const res = await fetch(`${base}/missing`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "That thing does not exist" } });
  });

  it("hides details of unexpected errors behind a 500", async () => {
    const base = await serve();
    const res = await fetch(`${base}/crash`);
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain("secret internal detail");
  });

  it("answers unknown routes with 404", async () => {
    const base = await serve();
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });
});

describe("requireInternal + requireUser", () => {
  it("blocks calls without the right internal token", async () => {
    const base = await serve();
    expect((await fetch(`${base}/me`, { headers: { "x-user-id": "u1" } })).status).toBe(401);
    expect(
      (await fetch(`${base}/me`, { headers: { "x-internal-token": "wrong", "x-user-id": "u1" } })).status,
    ).toBe(401);
  });

  it("passes the user id through when the token is right", async () => {
    const base = await serve();
    const res = await fetch(`${base}/me`, { headers: { "x-internal-token": TOKEN, "x-user-id": "u1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: "u1" });
  });
});
