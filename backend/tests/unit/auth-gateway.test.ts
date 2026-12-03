import { AuthError } from "@supabase/supabase-js";
import { sessionIdOf, toFailure } from "../../src/services/auth/auth.gateway";

jest.mock("../../src/config/supabase.client", () => ({ getSupabaseAdmin: () => ({}) }));

function err(code: string | undefined, status?: number) {
  const e = new AuthError("x", status, code);
  return e;
}

describe("toFailure (Supabase error code → API failure)", () => {
  it.each([
    ["invalid_credentials", "invalid_credentials"],
    ["email_not_confirmed", "email_not_confirmed"],
    ["otp_expired", "invalid_code"],
    ["weak_password", "weak_password"],
    ["refresh_token_already_used", "invalid_token"],
    ["session_not_found", "invalid_token"],
    ["over_email_send_rate_limit", "rate_limited"],
  ])("%s → %s", (code, failure) => {
    expect(toFailure(err(code, 400))).toBe(failure);
  });

  it("falls back on the HTTP status", () => {
    expect(toFailure(err(undefined, 429))).toBe("rate_limited");
    expect(toFailure(err(undefined, 502))).toBe("unavailable");
    expect(toFailure(err(undefined, 400))).toBe("invalid_token");
  });
});

describe("sessionIdOf", () => {
  const jwt = (claims: object) =>
    ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");

  it("reads the session_id claim", () => {
    expect(sessionIdOf(jwt({ sub: "u", session_id: "s-1" }))).toBe("s-1");
  });

  it("throws when the claim is missing", () => {
    expect(() => sessionIdOf(jwt({ sub: "u" }))).toThrow("session_id");
  });
});
