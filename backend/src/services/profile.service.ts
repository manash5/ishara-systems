import { effectiveStreak } from "../domain/progress-rules";
import { localDate, weekDays, weekdayIndex } from "../domain/calendar";
import { MAX_HEARTS, refillHearts } from "../domain/hearts";
import type { OnboardingDto, UpdateProfileDto } from "../dtos/profile.dto";
import { HttpException } from "../exceptions/http-exception";
import type { Profile } from "../models";
import { CompletionPgRepository } from "../repository/completion.repository";
import { type IProfileRepository, ProfilePgRepository } from "../repository/profile.repository";
import type { ProfileResponse } from "../types/profile.types";

/** How many signs the learner has learned (new signs of the lessons they completed). */
export type SignsLearnedCounter = (userId: string) => Promise<number>;

const completions = new CompletionPgRepository();
const countFromCompletions: SignsLearnedCounter = (userId) => completions.countSignsLearned(userId);

/** Slugs of the signs the learner has learned (same rule as [SignsLearnedCounter]). */
export type LearnedSignsLister = (userId: string) => Promise<string[]>;
const listFromCompletions: LearnedSignsLister = (userId) => completions.learnedSignSlugs(userId);

export class ProfileService {
  constructor(
    private readonly profileRepository: IProfileRepository = new ProfilePgRepository(),
    private readonly countSignsLearned: SignsLearnedCounter = countFromCompletions,
    private readonly clock: () => Date = () => new Date(),
    private readonly listLearnedSigns: LearnedSignsLister = listFromCompletions,
  ) {}

  /** The learner's profile, created on first sign-in (and for the demo learner in AUTH_MODE=dev). */
  async getOrCreate(user: { id: string; email: string; displayName?: string }): Promise<Profile> {
    return this.profileRepository.createIfMissing({
      id: user.id,
      email: user.email,
      displayName: user.displayName ?? user.email.split("@")[0],
    });
  }

  async getMe(userId: string): Promise<ProfileResponse> {
    return this.toResponse(await this.require(userId));
  }

  /** Slugs of the signs taught in the lessons the learner completed (Dictionary and Practice unlock these). */
  async learnedSigns(userId: string): Promise<{ slugs: string[] }> {
    await this.require(userId);
    return { slugs: await this.listLearnedSigns(userId) };
  }

  async update(userId: string, dto: UpdateProfileDto): Promise<ProfileResponse> {
    await this.require(userId);
    if (Object.keys(dto).length === 0) return this.getMe(userId);
    const row = await this.profileRepository.update(userId, dto);
    return this.toResponse(row ?? (await this.require(userId)));
  }

  async completeOnboarding(userId: string, dto: OnboardingDto): Promise<ProfileResponse> {
    await this.require(userId);
    const row = await this.profileRepository.update(userId, {
      ...dto,
      onboardingCompletedAt: this.clock(),
    });
    return this.toResponse(row ?? (await this.require(userId)));
  }

  /** `DELETE /me` in AUTH_MODE=dev: resets the shared demo learner instead of deleting an account. */
  async resetProgress(userId: string): Promise<void> {
    await this.require(userId);
    await this.profileRepository.deleteProgress(userId);
  }

  private async require(userId: string): Promise<Profile> {
    const row = await this.profileRepository.findById(userId);
    if (!row) throw new HttpException(404, "Profile not found");
    return row;
  }

  private async toResponse(p: Profile): Promise<ProfileResponse> {
    const now = this.clock();
    const today = localDate(now, p.timezone);
    const days = weekDays(today);
    const xpByDay = await this.profileRepository.dailyXp(p.id, days[0], days[6]);
    const weekXp = days.map((d) => xpByDay.get(d) ?? 0);
    const hearts = refillHearts({ hearts: p.hearts, heartsUpdatedAt: p.heartsUpdatedAt }, now);

    return {
      id: p.id,
      email: p.email,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      role: p.role,
      joinedAt: p.createdAt.toISOString(),
      onboardingDone: p.onboardingCompletedAt !== null,
      dailyGoalMinutes: p.dailyGoalMinutes,
      dominantHand: p.dominantHand,
      timezone: p.timezone,
      stats: {
        totalXp: p.totalXp,
        weeklyXp: weekXp.reduce((a, b) => a + b, 0),
        streakDays: effectiveStreak(p, today),
        longestStreakDays: p.longestStreak,
        streakActiveToday: p.lastLessonDate === today,
        lastStreakDate: p.lastLessonDate,
        hearts: hearts.hearts,
        maxHearts: MAX_HEARTS,
        heartsRefillAt: hearts.refillAt?.toISOString() ?? null,
        signsLearned: await this.countSignsLearned(p.id),
        // Camera detection is out of scope for now: no camera exercises are scored.
        cameraAccuracy: 0,
        weekStart: days[0],
        weekXp,
        todayIndex: weekdayIndex(today),
      },
    };
  }
}
