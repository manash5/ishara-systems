import { localDate } from "../../domain/calendar";
import { effectiveStreak } from "../../domain/progress-rules";
import type { ListUsersQueryDto, UpdateUserDto } from "../../dtos/admin.dto";
import { HttpException } from "../../exceptions/http-exception";
import type { Profile } from "../../models";
import { CompletionPgRepository, type ICompletionRepository } from "../../repository/completion.repository";
import { type IProfileRepository, ProfilePgRepository } from "../../repository/profile.repository";
import { type ISessionRepository, SessionPgRepository } from "../../repository/session.repository";
import type { AdminUserDetail, AdminUserSummary } from "../../types/admin.types";
import type { RequestUser } from "../../types/profile.types";
import type { PaginationMeta } from "../../utils/api-response";
import { AuthService } from "../auth.service";

function summary(p: Profile, now: Date): AdminUserSummary {
  return {
    id: p.id,
    email: p.email,
    displayName: p.displayName,
    role: p.role,
    joinedAt: p.createdAt.toISOString(),
    suspended: p.disabledAt !== null,
    onboardingDone: p.onboardingCompletedAt !== null,
    totalXp: p.totalXp,
    // What the learner sees: 0 once a day was missed.
    currentStreak: effectiveStreak(p, localDate(now, p.timezone)),
    lastLessonDate: p.lastLessonDate,
  };
}

export class AdminUserService {
  constructor(
    private readonly profiles: IProfileRepository = new ProfilePgRepository(),
    private readonly sessions: ISessionRepository = new SessionPgRepository(),
    private readonly completions: ICompletionRepository = new CompletionPgRepository(),
    private readonly auth: AuthService = new AuthService(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(q: ListUsersQueryDto): Promise<{ data: AdminUserSummary[]; meta: PaginationMeta }> {
    const { data, total } = await this.profiles.search(q.page, q.limit, q);
    return {
      data: data.map((p) => summary(p, this.clock())),
      meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
    };
  }

  async get(id: string): Promise<AdminUserDetail> {
    const p = await this.require(id);
    const [sessions, recent] = await Promise.all([
      this.sessions.listActive(id),
      this.completions.recentForUser(id, 20),
    ]);
    return {
      ...summary(p, this.clock()),
      suspendedAt: p.disabledAt?.toISOString() ?? null,
      dailyGoalMinutes: p.dailyGoalMinutes,
      dominantHand: p.dominantHand,
      timezone: p.timezone,
      hearts: p.hearts,
      longestStreak: p.longestStreak,
      sessions: sessions.map((s) => ({
        id: s.id,
        deviceLabel: s.deviceLabel,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
      })),
      recentCompletions: recent.map((c) => ({ ...c, completedAt: c.completedAt.toISOString() })),
    };
  }

  /** Promote/demote, suspend/restore. Suspending signs the account out everywhere. Admins can't change themselves. */
  async update(admin: RequestUser, id: string, dto: UpdateUserDto): Promise<AdminUserDetail> {
    await this.require(id);
    if (id === admin.id) throw new HttpException(422, "You can't change your own role or suspend yourself");
    const now = this.clock();
    await this.profiles.update(id, {
      ...(dto.role !== undefined ? { role: dto.role } : {}),
      ...(dto.disabled !== undefined ? { disabledAt: dto.disabled ? now : null } : {}),
    });
    if (dto.disabled) await this.sessions.revokeAll(id, now);
    return this.get(id);
  }

  async revokeSessions(id: string): Promise<number> {
    await this.require(id);
    return this.sessions.revokeAll(id, this.clock());
  }

  async delete(admin: RequestUser, id: string): Promise<void> {
    await this.require(id);
    if (id === admin.id) throw new HttpException(422, "You can't delete your own account here");
    await this.auth.deleteUserAccount(id);
  }

  private async require(id: string): Promise<Profile> {
    const p = await this.profiles.findById(id);
    if (!p) throw new HttpException(404, "User not found");
    return p;
  }
}
