// Auth for route tests. Tokens are "test-token:<userId>:<sessionId>"; the fake verifier below accepts exactly those,
// and the real middleware still checks the user_sessions row and the profile (revoked / suspended).
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import { profiles, userSessions } from "../../src/models";
import type { ProfileRole } from "../../src/types/profile.types";
import { state } from "./route-mocks";

export function testToken(userId: string, sessionId: string): string {
  return `test-token:${userId}:${sessionId}`;
}

/** Stands in for src/services/auth/token-verifier.ts (jose + Supabase JWKS). */
export const tokenVerifierModule = {
  getTokenVerifier: () => ({
    verify: async (token: string) => {
      const [prefix, userId, sessionId] = token.split(":");
      if (prefix !== "test-token" || !userId || !sessionId) throw new Error("invalid token");
      return { userId, email: `${userId}@test.local`, sessionId };
    },
  }),
};

export function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export interface TestUser {
  id: string;
  email: string;
  sessionId: string;
  token: string;
  header: Record<string, string>;
}

type Db = { insert: (t: unknown) => { values: (v: unknown) => Promise<unknown> } };

/** A verified account with one live session (what verify-email / login leave behind). */
export async function createTestUser(
  opts: { id?: string; email?: string; displayName?: string; role?: ProfileRole; disabled?: boolean } = {},
): Promise<TestUser> {
  const db = state.db as Db;
  const id = opts.id ?? randomUUID();
  const email = opts.email ?? `${id.slice(0, 8)}@test.local`;
  await db.insert(profiles).values({
    id,
    email,
    displayName: opts.displayName ?? email.split("@")[0],
    role: opts.role ?? "learner",
    disabledAt: opts.disabled ? new Date() : null,
  });
  const sessionId = randomUUID();
  await db.insert(userSessions).values({ id: sessionId, userId: id, deviceLabel: "Test device" });
  const token = testToken(id, sessionId);
  return { id, email, sessionId, token, header: authHeader(token) };
}

/** Supertest bound to a user: `as(user).get(url)` sends their Bearer token. */
export function as(app: Express, header: () => Record<string, string>) {
  return {
    get: (url: string) => request(app).get(url).set(header()),
    post: (url: string) => request(app).post(url).set(header()),
    put: (url: string) => request(app).put(url).set(header()),
    patch: (url: string) => request(app).patch(url).set(header()),
    delete: (url: string) => request(app).delete(url).set(header()),
  };
}
