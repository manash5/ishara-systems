import { z } from "zod";
import { DailyGoalMinutesSchema, HandSchema, TimezoneSchema } from "../types/profile.types";

/** `PUT /me`: any of these; fields left out don't change. */
export const UpdateProfileDto = z
  .strictObject({
    displayName: z.string().trim().min(1).max(60),
    dailyGoalMinutes: DailyGoalMinutesSchema,
    dominantHand: HandSchema,
    timezone: TimezoneSchema,
  })
  .partial();
export type UpdateProfileDto = z.infer<typeof UpdateProfileDto>;

/** `POST /me/onboarding`. */
export const OnboardingDto = z.strictObject({
  dailyGoalMinutes: DailyGoalMinutesSchema,
  dominantHand: HandSchema,
  timezone: TimezoneSchema,
});
export type OnboardingDto = z.infer<typeof OnboardingDto>;
