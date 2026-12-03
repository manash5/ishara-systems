import { DEMO_LEARNER } from "../config/demo-learner";
import { HttpException } from "../exceptions/http-exception";
import { type ISessionRepository, SessionPgRepository } from "../repository/session.repository";
import { AUTH_ERROR_CODES, AUTH_MESSAGES } from "../types/auth.types";
import type { RequestUser } from "../types/profile.types";
import type { SessionResponse } from "../types/session.types";
import { getTokenVerifier, type TokenVerifier, type VerifiedToken } from "./auth/token-verifier";
import { ProfileService } from "./profile.service";

/** lastSeenAt is written at most this often per session, so reads don't each cost a write. */
export const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export class SessionService {
  constructor(
    private readonly verifier: () => TokenVerifier = getTokenVerifier,
    private readonly sessions: ISessionRepository = new SessionPgRepository(),
    private readonly profiles: ProfileService = new ProfileService(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Who a Bearer token acts for: a valid token of a live session of an active account. */
  async authenticate(token: string): Promise<RequestUser> {
    let claims: VerifiedToken;
    try {
      claims = await this.verifier().verify(token);
    } catch {
      throw new HttpException(401, "Invalid or expired token");
    }
    const found = await this.sessions.findWithProfile(claims.sessionId);
    if (!found || found.session.revokedAt || found.session.userId !== claims.userId) {
      throw new HttpException(401, AUTH_MESSAGES.sessionEnded, AUTH_ERROR_CODES.sessionEnded);
    }
    const { session, profile } = found;
    if (profile.disabledAt) throw new HttpException(403, AUTH_MESSAGES.suspended, AUTH_ERROR_CODES.accountSuspended);

    const now = this.clock();
    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) await this.sessions.touch(session.id, now);
    return { id: profile.id, email: profile.email, role: profile.role, sessionId: session.id };
  }

  /** AUTH_MODE=dev: the shared demo learner (created on first use). */
  async demoLearner(): Promise<RequestUser> {
    const profile = await this.profiles.getOrCreate(DEMO_LEARNER);
    return { id: profile.id, email: profile.email, role: profile.role, sessionId: null };
  }

  async list(user: RequestUser): Promise<SessionResponse[]> {
    const rows = await this.sessions.listActive(user.id);
    return rows.map((s) => ({
      id: s.id,
      deviceLabel: s.deviceLabel,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      current: s.id === user.sessionId,
    }));
  }

  /** Signs one device out (404 if it isn't the learner's live session). */
  async revoke(user: RequestUser, sessionId: string): Promise<void> {
    const ok = await this.sessions.revoke(user.id, sessionId, this.clock());
    if (!ok) throw new HttpException(404, "Session not found");
  }

  /** Signs out every other device; returns how many. */
  async revokeOthers(user: RequestUser): Promise<number> {
    return this.sessions.revokeAll(user.id, this.clock(), user.sessionId ?? undefined);
  }
}
