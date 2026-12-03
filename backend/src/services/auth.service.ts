import type {
  EmailDto,
  GoogleDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from "../dtos/auth.dto";
import { HttpException } from "../exceptions/http-exception";
import { type IProfileRepository, ProfilePgRepository } from "../repository/profile.repository";
import { type ISessionRepository, SessionPgRepository } from "../repository/session.repository";
import { AUTH_ERROR_CODES, AUTH_MESSAGES, type RegisterBody, type SessionBody } from "../types/auth.types";
import type { RequestUser } from "../types/profile.types";
import { type AuthFailure, type AuthGateway, AuthGatewayError, type AuthSession, getAuthGateway } from "./auth/auth.gateway";
import { ProfileService } from "./profile.service";

/** Turns a gateway refusal into the HTTP error the contract documents; [own] picks the status for this endpoint. */
function translate(err: unknown, own: Partial<Record<AuthFailure, HttpException>>): never {
  if (!(err instanceof AuthGatewayError)) throw err;
  const mine = own[err.failure];
  if (mine) throw mine;
  switch (err.failure) {
    case "rate_limited":
      throw new HttpException(429, AUTH_MESSAGES.rateLimited);
    case "weak_password":
      throw new HttpException(400, AUTH_MESSAGES.weakPassword);
    case "unavailable":
      console.error("Supabase Auth unavailable:", err.message);
      throw new HttpException(503, AUTH_MESSAGES.unavailable);
    default:
      throw new HttpException(401, AUTH_MESSAGES.sessionEnded, AUTH_ERROR_CODES.sessionEnded);
  }
}

/**
 * Accounts and sessions. Supabase Auth owns passwords, codes and tokens; this service owns who may use the API:
 * a session row per signed-in device (revocable), verified email, and suspension.
 */
export class AuthService {
  constructor(
    private readonly gateway: () => AuthGateway = getAuthGateway,
    private readonly sessions: ISessionRepository = new SessionPgRepository(),
    private readonly profiles: ProfileService = new ProfileService(),
    private readonly profileRepository: IProfileRepository = new ProfilePgRepository(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async register(dto: RegisterDto): Promise<RegisterBody> {
    let result: { alreadyRegistered: boolean };
    try {
      result = await this.gateway().signUp(dto.email, dto.password, dto.displayName);
    } catch (err) {
      translate(err, {});
    }
    if (result.alreadyRegistered) throw new HttpException(409, AUTH_MESSAGES.emailTaken);
    return { verificationRequired: true, email: dto.email };
  }

  async verifyEmail(dto: VerifyEmailDto, device: string): Promise<SessionBody> {
    let auth: AuthSession;
    try {
      auth = await this.gateway().verifySignupCode(dto.email, dto.code);
    } catch (err) {
      translate(err, {
        invalid_code: new HttpException(422, AUTH_MESSAGES.badCode),
        invalid_token: new HttpException(422, AUTH_MESSAGES.badCode),
        invalid_credentials: new HttpException(422, AUTH_MESSAGES.badCode),
      });
    }
    return this.startSession(auth, device);
  }

  /** Always succeeds (never reveals whether the address has an account), except when rate-limited. */
  async resendVerification(dto: EmailDto): Promise<void> {
    try {
      await this.gateway().resendSignupCode(dto.email);
    } catch (err) {
      if (err instanceof AuthGatewayError && err.failure === "rate_limited") translate(err, {});
      if (!(err instanceof AuthGatewayError)) throw err;
    }
  }

  async login(dto: LoginDto, device: string): Promise<SessionBody> {
    let auth: AuthSession;
    try {
      auth = await this.gateway().signInWithPassword(dto.email, dto.password);
    } catch (err) {
      if (err instanceof AuthGatewayError && err.failure === "email_not_confirmed") {
        // Send a fresh code so the verify screen has something to check.
        await this.gateway().resendSignupCode(dto.email).catch(() => undefined);
        throw new HttpException(403, AUTH_MESSAGES.emailNotVerified, AUTH_ERROR_CODES.emailNotVerified);
      }
      translate(err, {
        invalid_credentials: new HttpException(401, AUTH_MESSAGES.wrongCredentials),
        invalid_token: new HttpException(401, AUTH_MESSAGES.wrongCredentials),
      });
    }
    return this.startSession(auth, device);
  }

  async google(dto: GoogleDto, device: string): Promise<SessionBody> {
    let auth: AuthSession;
    try {
      auth = await this.gateway().signInWithGoogle(dto.idToken);
    } catch (err) {
      const refused = new HttpException(401, AUTH_MESSAGES.google);
      translate(err, { invalid_token: refused, invalid_credentials: refused, invalid_code: refused });
    }
    return this.startSession(auth, device);
  }

  /** Rotates the refresh token. A session revoked here (logout, another device, admin) can't be refreshed. */
  async refresh(dto: RefreshDto): Promise<SessionBody> {
    let auth: AuthSession;
    try {
      auth = await this.gateway().refresh(dto.refreshToken);
    } catch (err) {
      const ended = new HttpException(401, AUTH_MESSAGES.sessionEnded, AUTH_ERROR_CODES.sessionEnded);
      translate(err, { invalid_token: ended, invalid_credentials: ended, invalid_code: ended });
    }
    const found = await this.sessions.findWithProfile(auth.sessionId);
    if (!found || found.session.revokedAt || found.session.userId !== auth.user.id) {
      await this.gateway().signOut(auth.accessToken);
      throw new HttpException(401, AUTH_MESSAGES.sessionEnded, AUTH_ERROR_CODES.sessionEnded);
    }
    if (found.profile.disabledAt) {
      throw new HttpException(403, AUTH_MESSAGES.suspended, AUTH_ERROR_CODES.accountSuspended);
    }
    return this.toBody(auth);
  }

  async logout(user: RequestUser, accessToken: string): Promise<void> {
    if (user.sessionId) await this.sessions.revoke(user.id, user.sessionId, this.clock());
    await this.gateway().signOut(accessToken);
  }

  /** Always succeeds: it never reveals whether the address has an account. */
  async forgotPassword(dto: EmailDto): Promise<void> {
    try {
      await this.gateway().sendPasswordResetCode(dto.email);
    } catch (err) {
      if (!(err instanceof AuthGatewayError)) throw err;
      console.warn("Password reset email not sent:", err.failure);
    }
  }

  /** New password → this device gets a fresh session; every other device is signed out. */
  async resetPassword(dto: ResetPasswordDto, device: string): Promise<SessionBody> {
    let auth: AuthSession;
    try {
      auth = await this.gateway().resetPassword(dto.email, dto.code, dto.newPassword);
    } catch (err) {
      translate(err, {
        invalid_code: new HttpException(422, AUTH_MESSAGES.badCode),
        invalid_token: new HttpException(422, AUTH_MESSAGES.badCode),
        invalid_credentials: new HttpException(422, AUTH_MESSAGES.badCode),
      });
    }
    const body = await this.startSession(auth, device);
    await this.sessions.revokeAll(auth.user.id, this.clock(), auth.sessionId);
    return body;
  }

  /**
   * `DELETE /me`: the Supabase user, then the profile (progress and sessions cascade from it). The shared demo
   * learner of AUTH_MODE=dev (no session) is reset instead.
   */
  async deleteAccount(user: RequestUser): Promise<void> {
    if (user.sessionId === null) return this.profiles.resetProgress(user.id);
    await this.deleteUserAccount(user.id);
  }

  /** Deletes an account for good: the Supabase user, then the profile (used by `DELETE /me` and admins). */
  async deleteUserAccount(userId: string): Promise<void> {
    try {
      await this.gateway().deleteUser(userId);
    } catch (err) {
      translate(err, {});
    }
    await this.profileRepository.delete(userId);
  }

  private async startSession(auth: AuthSession, device: string): Promise<SessionBody> {
    const profile = await this.profiles.getOrCreate({
      id: auth.user.id,
      email: auth.user.email,
      displayName: auth.user.displayName ?? undefined,
    });
    if (profile.disabledAt) {
      await this.gateway().signOut(auth.accessToken);
      throw new HttpException(403, AUTH_MESSAGES.suspended, AUTH_ERROR_CODES.accountSuspended);
    }
    const now = this.clock();
    await this.sessions.create({ id: auth.sessionId, userId: profile.id, deviceLabel: device, lastSeenAt: now });
    return this.toBody(auth);
  }

  private async toBody(auth: AuthSession): Promise<SessionBody> {
    return {
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      expiresAt: auth.expiresAt.toISOString(),
      user: await this.profiles.getMe(auth.user.id),
    };
  }
}
