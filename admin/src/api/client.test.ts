import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminSession, authHeader, fail, mockFetch, ok } from "../test/fetch-mock";
import { api, ApiError, query, tokens } from "./client";

describe("api client", () => {
  beforeEach(() => tokens.save(adminSession(1)));
  afterEach(() => {
    tokens.clear();
    vi.unstubAllGlobals();
  });

  it("sends the access token and returns data", async () => {
    const fetch = mockFetch((url, init) => (url.endsWith("/admin/stats") && authHeader(init) === "Bearer access-1" ? ok({ n: 1 }) : undefined));
    expect(await api.get("/admin/stats")).toEqual({ n: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("on 401 refreshes once for concurrent calls, then retries each", async () => {
    let refreshes = 0;
    const fetch = mockFetch((url, init) => {
      if (url.endsWith("/auth/refresh")) {
        refreshes++;
        return ok(adminSession(2));
      }
      return authHeader(init) === "Bearer access-2" ? ok("fresh") : fail(401, "expired", "SESSION_ENDED");
    });
    const results = await Promise.all([api.get("/a"), api.get("/b"), api.get("/c")]);
    expect(results).toEqual(["fresh", "fresh", "fresh"]);
    expect(refreshes).toBe(1);
    expect(tokens.access).toBe("access-2");
    expect(tokens.refresh).toBe("refresh-2");
    expect(fetch).toHaveBeenCalledTimes(7);
  });

  it("a refused refresh clears the tokens and signs out", async () => {
    const cleared = vi.fn();
    const off = tokens.onCleared(cleared);
    mockFetch((url) => (url.endsWith("/auth/refresh") ? fail(401, "Your session has ended.") : fail(401, "expired")));
    await expect(api.get("/admin/stats")).rejects.toMatchObject({ status: 401 });
    expect(tokens.refresh).toBeNull();
    expect(cleared).toHaveBeenCalled();
    off();
  });

  it("errors carry the API message, status and code", async () => {
    mockFetch(() => fail(422, "A verified sign needs a how-to.", "HOW_TO_REQUIRED"));
    const err = await api.patch("/admin/signs/x", { verification: "deaf_reviewed" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, message: "A verified sign needs a how-to.", code: "HOW_TO_REQUIRED" });
  });

  it("logout revokes the session even when the access token has expired", async () => {
    const calls: string[] = [];
    mockFetch((url, init) => {
      calls.push(`${url.split("/api/v1")[1]} ${authHeader(init)}`);
      if (url.endsWith("/auth/refresh")) return ok(adminSession(2));
      return authHeader(init) === "Bearer access-2" ? ok(null) : fail(401, "expired");
    });
    await api.logout();
    expect(calls).toEqual(["/auth/logout Bearer access-1", "/auth/refresh null", "/auth/logout Bearer access-2"]);
    expect(tokens.refresh).toBeNull();
  });

  it("query() keeps only filled values", () => {
    expect(query({ a: 1, b: "", c: undefined, d: "x y" })).toBe("?a=1&d=x+y");
    expect(query({})).toBe("");
  });
});
