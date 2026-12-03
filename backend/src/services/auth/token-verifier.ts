import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from "jose";
import { env } from "../../config/constant";

/** What a valid Supabase access token tells us. */
export interface VerifiedToken {
  userId: string;
  email: string;
  sessionId: string;
}

export interface TokenVerifier {
  /** Throws if the token is malformed, expired, not signed by our Supabase project or not a user session. */
  verify(token: string): Promise<VerifiedToken>;
}

/**
 * Verifies Supabase access tokens locally: asymmetric keys via the project's JWKS (cached by jose), or the legacy
 * HS256 secret when SUPABASE_JWT_SECRET is set and the token says HS256.
 */
export class JoseTokenVerifier implements TokenVerifier {
  private readonly issuer = `${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1`;
  private readonly jwks = createRemoteJWKSet(new URL(`${this.issuer}/.well-known/jwks.json`));
  private readonly secret = env.SUPABASE_JWT_SECRET ? new TextEncoder().encode(env.SUPABASE_JWT_SECRET) : null;

  async verify(token: string): Promise<VerifiedToken> {
    const options = { issuer: this.issuer, audience: "authenticated" };
    const { alg } = decodeProtectedHeader(token);
    const { payload } =
      alg === "HS256" && this.secret ? await jwtVerify(token, this.secret, options) : await jwtVerify(token, this.jwks, options);
    return toVerified(payload);
  }
}

function toVerified(payload: JWTPayload): VerifiedToken {
  const { sub, email, session_id: sessionId } = payload as JWTPayload & { email?: unknown; session_id?: unknown };
  if (typeof sub !== "string" || typeof sessionId !== "string" || typeof email !== "string") {
    throw new Error("Access token is missing sub, email or session_id");
  }
  return { userId: sub, email, sessionId };
}

let verifier: TokenVerifier | null = null;

export function getTokenVerifier(): TokenVerifier {
  verifier ??= new JoseTokenVerifier();
  return verifier;
}
