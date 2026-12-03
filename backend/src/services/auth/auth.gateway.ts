import { createClient, type AuthError, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";
import { env } from "../../config/constant";
import { getSupabaseAdmin } from "../../config/supabase.client";

/** A Supabase Auth session as the API needs it. */
export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  /** The `session_id` claim: the id of our `user_sessions` row. */
  sessionId: string;
  user: { id: string; email: string; displayName: string | null };
}

export type AuthFailure =
  | "invalid_credentials"
  | "email_not_confirmed"
  | "invalid_code"
  | "weak_password"
  | "invalid_token"
  | "rate_limited"
  | "unavailable";

/** A Supabase Auth refusal, reduced to what the API distinguishes. */
export class AuthGatewayError extends Error {
  constructor(
    public readonly failure: AuthFailure,
    message: string,
  ) {
    super(message);
    this.name = "AuthGatewayError";
  }
}

/** Everything the API asks of Supabase Auth. Tests replace it; nothing else imports Supabase Auth. */
export interface AuthGateway {
  /** Creates the user and emails a 6-digit code. `alreadyRegistered` when the email already has a verified account. */
  signUp(email: string, password: string, displayName: string): Promise<{ alreadyRegistered: boolean }>;
  verifySignupCode(email: string, code: string): Promise<AuthSession>;
  resendSignupCode(email: string): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<AuthSession>;
  signInWithGoogle(idToken: string): Promise<AuthSession>;
  refresh(refreshToken: string): Promise<AuthSession>;
  /** Ends the Supabase session of [accessToken] (its refresh token stops working). Never throws. */
  signOut(accessToken: string): Promise<void>;
  sendPasswordResetCode(email: string): Promise<void>;
  /** Checks the emailed recovery code, sets the new password and returns a fresh session. */
  resetPassword(email: string, code: string, newPassword: string): Promise<AuthSession>;
  deleteUser(userId: string): Promise<void>;
}

/** Supabase error code → failure. https://supabase.com/docs/guides/auth/debugging/error-codes */
export function toFailure(error: AuthError): AuthFailure {
  switch (error.code) {
    case "invalid_credentials":
    case "user_not_found":
      return "invalid_credentials";
    case "email_not_confirmed":
      return "email_not_confirmed";
    case "otp_expired":
    case "otp_disabled":
      return "invalid_code";
    case "weak_password":
      return "weak_password";
    case "refresh_token_not_found":
    case "refresh_token_already_used":
    case "session_not_found":
    case "session_expired":
    case "bad_jwt":
    case "user_banned":
      return "invalid_token";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
    case "over_sms_send_rate_limit":
      return "rate_limited";
  }
  if (error.status === 429) return "rate_limited";
  if (error.status !== undefined && error.status >= 500) return "unavailable";
  return "invalid_token";
}

function fail(error: AuthError): never {
  throw new AuthGatewayError(toFailure(error), error.message);
}

/** The `session_id` claim of a Supabase access token (already issued by Supabase, so not re-verified here). */
export function sessionIdOf(accessToken: string): string {
  const part = accessToken.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { session_id?: unknown };
  if (typeof claims.session_id !== "string") throw new AuthGatewayError("unavailable", "Access token has no session_id");
  return claims.session_id;
}

function displayNameOf(user: User): string | null {
  const m = user.user_metadata ?? {};
  for (const key of ["display_name", "full_name", "name"]) {
    if (typeof m[key] === "string" && m[key].trim()) return m[key].trim();
  }
  return null;
}

export function toAuthSession(session: Session | null, user: User | null): AuthSession {
  if (!session || !user?.email) throw new AuthGatewayError("unavailable", "Supabase returned no session");
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: new Date((session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in) * 1000),
    sessionId: sessionIdOf(session.access_token),
    user: { id: user.id, email: user.email, displayName: displayNameOf(user) },
  };
}

export class SupabaseAuthGateway implements AuthGateway {
  /** A fresh client per call: a client that signs in keeps that session, which must never leak between learners. */
  private client(): SupabaseClient {
    return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }

  async signUp(email: string, password: string, displayName: string) {
    const { data, error } = await this.client().auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error) {
      if (error.code === "user_already_exists" || error.code === "email_exists") return { alreadyRegistered: true };
      fail(error);
    }
    // With email confirmation on, Supabase answers a verified address with a user that has no identities.
    return { alreadyRegistered: (data.user?.identities?.length ?? 0) === 0 };
  }

  async verifySignupCode(email: string, code: string) {
    const { data, error } = await this.client().auth.verifyOtp({ email, token: code, type: "email" });
    if (error) fail(error);
    return toAuthSession(data.session, data.user);
  }

  async resendSignupCode(email: string) {
    const { error } = await this.client().auth.resend({ type: "signup", email });
    if (error) fail(error);
  }

  async signInWithPassword(email: string, password: string) {
    const { data, error } = await this.client().auth.signInWithPassword({ email, password });
    if (error) fail(error);
    return toAuthSession(data.session, data.user);
  }

  async signInWithGoogle(idToken: string) {
    const { data, error } = await this.client().auth.signInWithIdToken({ provider: "google", token: idToken });
    if (error) fail(error);
    return toAuthSession(data.session, data.user);
  }

  async refresh(refreshToken: string) {
    const { data, error } = await this.client().auth.refreshSession({ refresh_token: refreshToken });
    if (error) fail(error);
    return toAuthSession(data.session, data.user);
  }

  async signOut(accessToken: string) {
    try {
      await getSupabaseAdmin().auth.admin.signOut(accessToken, "local");
    } catch (err) {
      // Our user_sessions row is already revoked, which is what every request checks.
      console.warn("Supabase signOut failed", err instanceof Error ? err.message : err);
    }
  }

  async sendPasswordResetCode(email: string) {
    const { error } = await this.client().auth.resetPasswordForEmail(email);
    if (error) fail(error);
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    const { data, error } = await this.client().auth.verifyOtp({ email, token: code, type: "recovery" });
    if (error) fail(error);
    const session = toAuthSession(data.session, data.user);
    const { error: updateError } = await getSupabaseAdmin().auth.admin.updateUserById(session.user.id, {
      password: newPassword,
    });
    if (updateError) fail(updateError);
    return session;
  }

  async deleteUser(userId: string) {
    const { error } = await getSupabaseAdmin().auth.admin.deleteUser(userId);
    if (error && error.status !== 404) fail(error);
  }
}

let gateway: AuthGateway | null = null;

export function getAuthGateway(): AuthGateway {
  gateway ??= new SupabaseAuthGateway();
  return gateway;
}
