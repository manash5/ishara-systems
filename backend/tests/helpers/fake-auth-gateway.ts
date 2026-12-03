// In-memory Supabase Auth for route tests: the real AuthService runs against it.
import { randomUUID } from "node:crypto";
import type { AuthGateway, AuthSession } from "../../src/services/auth/auth.gateway";
import { testToken } from "./auth";

// The real module (this file is loaded from its jest.mock factory, so a plain import would recurse).
type GatewayModule = typeof import("../../src/services/auth/auth.gateway");
const actual = jest.requireActual<GatewayModule>("../../src/services/auth/auth.gateway");
const { AuthGatewayError } = actual;
type AuthGatewayError = InstanceType<typeof AuthGatewayError>;

export const VALID_CODE = "123456";

interface FakeUser {
  id: string;
  email: string;
  password: string;
  displayName: string | null;
  confirmed: boolean;
}

export class FakeAuthGateway implements AuthGateway {
  users = new Map<string, FakeUser>();
  /** refresh token → { userId, sessionId }; rotated on refresh. */
  refreshTokens = new Map<string, { userId: string; sessionId: string }>();
  sentCodes: { type: "signup" | "recovery"; email: string }[] = [];
  signedOut: string[] = [];
  deleted: string[] = [];
  googleUser: { id: string; email: string; displayName: string } | null = null;
  /** Makes the next call throw this failure. */
  failNext: AuthGatewayError | null = null;

  reset() {
    this.users.clear();
    this.refreshTokens.clear();
    this.sentCodes = [];
    this.signedOut = [];
    this.deleted = [];
    this.googleUser = null;
    this.failNext = null;
  }

  /** A confirmed account (as if it had signed up and verified earlier). */
  addUser(email: string, password: string, opts: { id?: string; confirmed?: boolean; displayName?: string } = {}) {
    const user = {
      id: opts.id ?? randomUUID(),
      email,
      password,
      displayName: opts.displayName ?? null,
      confirmed: opts.confirmed ?? true,
    };
    this.users.set(email, user);
    return user;
  }

  private check() {
    const f = this.failNext;
    this.failNext = null;
    if (f) throw f;
  }

  private issue(user: { id: string; email: string; displayName: string | null }, sessionId: string = randomUUID()): AuthSession {
    const refreshToken = `refresh-${randomUUID()}`;
    this.refreshTokens.set(refreshToken, { userId: user.id, sessionId });
    return {
      accessToken: testToken(user.id, sessionId),
      refreshToken,
      expiresAt: new Date(Date.now() + 3600_000),
      sessionId,
      user: { id: user.id, email: user.email, displayName: user.displayName },
    };
  }

  async signUp(email: string, password: string, displayName: string) {
    this.check();
    const existing = this.users.get(email);
    if (existing?.confirmed) return { alreadyRegistered: true };
    this.users.set(email, { id: existing?.id ?? randomUUID(), email, password, displayName, confirmed: false });
    this.sentCodes.push({ type: "signup", email });
    return { alreadyRegistered: false };
  }

  async verifySignupCode(email: string, code: string) {
    this.check();
    const user = this.users.get(email);
    if (!user || code !== VALID_CODE) throw new AuthGatewayError("invalid_code", "Token has expired or is invalid");
    user.confirmed = true;
    return this.issue(user);
  }

  async resendSignupCode(email: string) {
    this.check();
    if (this.users.get(email)?.confirmed === false) this.sentCodes.push({ type: "signup", email });
  }

  async signInWithPassword(email: string, password: string) {
    this.check();
    const user = this.users.get(email);
    if (!user || user.password !== password) throw new AuthGatewayError("invalid_credentials", "Invalid login credentials");
    if (!user.confirmed) throw new AuthGatewayError("email_not_confirmed", "Email not confirmed");
    return this.issue(user);
  }

  async signInWithGoogle(idToken: string) {
    this.check();
    if (idToken !== "google-ok" || !this.googleUser) throw new AuthGatewayError("invalid_token", "Bad ID token");
    return this.issue(this.googleUser);
  }

  async refresh(refreshToken: string) {
    this.check();
    const entry = this.refreshTokens.get(refreshToken);
    if (!entry) throw new AuthGatewayError("invalid_token", "Invalid Refresh Token");
    this.refreshTokens.delete(refreshToken);
    const user = [...this.users.values()].find((u) => u.id === entry.userId) ?? {
      id: entry.userId,
      email: `${entry.userId}@test.local`,
      displayName: null,
    };
    return this.issue(user, entry.sessionId);
  }

  async signOut(accessToken: string) {
    this.signedOut.push(accessToken);
  }

  async sendPasswordResetCode(email: string) {
    this.check();
    if (this.users.has(email)) this.sentCodes.push({ type: "recovery", email });
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    this.check();
    const user = this.users.get(email);
    if (!user || code !== VALID_CODE) throw new AuthGatewayError("invalid_code", "Token has expired or is invalid");
    user.password = newPassword;
    user.confirmed = true;
    return this.issue(user);
  }

  async deleteUser(userId: string) {
    this.check();
    this.deleted.push(userId);
    for (const [email, u] of this.users) if (u.id === userId) this.users.delete(email);
  }
}

export const fakeGateway = new FakeAuthGateway();

export const authGatewayModule = { ...actual, getAuthGateway: () => fakeGateway };
