import { vi } from "vitest";
import type { Session } from "../api/types";

type Handler = (url: string, init: RequestInit) => { status: number; body: unknown } | undefined;

/** Replaces fetch with [handler]; unmatched calls answer 404. Returns the mock to inspect calls. */
export function mockFetch(handler: Handler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input.toString();
    const reply = handler(url, init) ?? { status: 404, body: { status: 404, success: false, message: "Not found" } };
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const ok = (data: unknown, meta?: unknown) => ({
  status: 200,
  body: { status: 200, success: true, message: "OK", data, ...(meta ? { meta } : {}) },
});

export const fail = (status: number, message: string, code?: string) => ({
  status,
  body: { status, success: false, message, ...(code ? { code } : {}) },
});

export const adminSession = (n = 1): Session => ({
  accessToken: `access-${n}`,
  refreshToken: `refresh-${n}`,
  expiresAt: "2026-12-10T00:00:00.000Z",
  user: { id: "admin-1", email: "admin@ishara.test", displayName: "Admin", role: "admin" },
});

export const authHeader = (init: RequestInit) => new Headers(init.headers).get("Authorization");
