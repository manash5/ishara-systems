import { z } from "zod";

// Single source of truth for profile enums: src/models/profile.model.ts builds its pgEnums from these.
export const HANDS = ["left", "right"] as const;
export const PROFILE_ROLES = ["learner", "admin"] as const;
/** Onboarding 06 offers these daily goals (minutes). */
export const DAILY_GOAL_MINUTES = [5, 10, 15, 20] as const;

export const HandSchema = z.enum(HANDS);
export const ProfileRoleSchema = z.enum(PROFILE_ROLES);
export type Hand = z.infer<typeof HandSchema>;
export type ProfileRole = z.infer<typeof ProfileRoleSchema>;

export const DailyGoalMinutesSchema = z
  .number()
  .int()
  .refine((m) => (DAILY_GOAL_MINUTES as readonly number[]).includes(m), {
    message: `dailyGoalMinutes must be one of ${DAILY_GOAL_MINUTES.join(", ")}`,
  });

/** An IANA time zone the runtime knows, e.g. "Asia/Kathmandu". */
export const TimezoneSchema = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: "timezone must be an IANA time zone, e.g. Asia/Kathmandu" },
);

export const DEFAULT_TIMEZONE = "Asia/Kathmandu";

/** A learner's row. Streak/heart/XP totals are kept here and changed only by lesson completion. */
export const ProfileSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string().min(1),
  avatarUrl: z.string().nullable(),
  role: ProfileRoleSchema.default("learner"),
  dominantHand: HandSchema.default("right"),
  dailyGoalMinutes: z.number().int().default(10),
  timezone: z.string().default(DEFAULT_TIMEZONE),
  hearts: z.number().int().default(5),
  heartsUpdatedAt: z.date(),
  currentStreak: z.number().int().default(0),
  longestStreak: z.number().int().default(0),
  /** Local calendar day (YYYY-MM-DD in the learner's timezone) of the last completed lesson. */
  lastLessonDate: z.string().nullable(),
  streakFreezes: z.number().int().default(0),
  totalXp: z.number().int().default(0),
  onboardingCompletedAt: z.date().nullable(),
  /** Set when an admin suspends the account: every request and sign-in is refused. */
  disabledAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type ProfileType = z.infer<typeof ProfileSchema>;

/** `stats` in the API (ishara-app docs/api-contract.md → Stats). */
export const StatsResponseSchema = z.object({
  totalXp: z.number().int(),
  weeklyXp: z.number().int(),
  /** The streak today: 0 once a day was missed (game-rules.md → Streak). */
  streakDays: z.number().int(),
  longestStreakDays: z.number().int(),
  /** A lesson was completed today (local day), so the streak is safe. */
  streakActiveToday: z.boolean(),
  /** Local day (YYYY-MM-DD) of the last completed lesson, or null. */
  lastStreakDate: z.string().nullable(),
  hearts: z.number().int(),
  maxHearts: z.number().int(),
  heartsRefillAt: z.string().nullable(),
  signsLearned: z.number().int(),
  cameraAccuracy: z.number(),
  weekStart: z.string(),
  weekXp: z.array(z.number().int()).length(7),
  todayIndex: z.number().int().min(0).max(6),
});
export type StatsResponse = z.infer<typeof StatsResponseSchema>;

/** What `GET /me` returns (contract → Profile). */
export const ProfileResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  /** "admin" can use the admin portal; the app ignores it. */
  role: ProfileRoleSchema,
  joinedAt: z.string(),
  onboardingDone: z.boolean(),
  dailyGoalMinutes: z.number().int(),
  dominantHand: HandSchema,
  timezone: z.string(),
  stats: StatsResponseSchema,
});
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;

/** The account a request acts for (set by authorizedMiddleware). */
export interface RequestUser {
  id: string;
  email: string;
  role: ProfileRole;
  /** The `user_sessions` row the access token belongs to; null in AUTH_MODE=dev. */
  sessionId: string | null;
}
