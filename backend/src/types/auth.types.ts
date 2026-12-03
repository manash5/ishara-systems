import type { ProfileResponse } from "./profile.types";

/** Contract → Session: returned by verify-email, login, google, refresh and reset-password. */
export interface SessionBody {
  accessToken: string;
  refreshToken: string;
  /** Access-token expiry (ISO-8601). */
  expiresAt: string;
  user: ProfileResponse;
}

/** Contract → `POST /auth/register` 201. No tokens until the email is verified. */
export interface RegisterBody {
  verificationRequired: true;
  email: string;
}

/** Machine-readable `code`s in error responses. */
export const AUTH_ERROR_CODES = {
  emailNotVerified: "EMAIL_NOT_VERIFIED",
  accountSuspended: "ACCOUNT_SUSPENDED",
  sessionEnded: "SESSION_ENDED",
} as const;

/** User-facing auth messages (contract wording). */
export const AUTH_MESSAGES = {
  emailTaken: "An account with this email already exists.",
  wrongCredentials: "Wrong email or password.",
  emailNotVerified: "Verify your email to continue. We’ve sent you a new code.",
  badCode: "That code is invalid or has expired.",
  google: "We couldn’t sign you in with Google. Try again.",
  sessionEnded: "Your session has ended. Please log in again.",
  suspended: "This account is suspended.",
  weakPassword: "Use at least 8 characters for your password.",
  rateLimited: "Too many attempts. Wait a minute and try again.",
  unavailable: "Sign-in is unavailable right now. Try again soon.",
} as const;
