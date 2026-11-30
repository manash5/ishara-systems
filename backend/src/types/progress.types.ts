import { z } from "zod";

// Where XP came from (an xp_events row). Values shared with src/models/progress.model.ts.
export const XP_SOURCES = ["lesson"] as const;
export const XpSourceSchema = z.enum(XP_SOURCES);
export type XpSource = z.infer<typeof XpSourceSchema>;

/** Every XP award (the weekly league sums these). */
export const XpEventSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  amount: z.number().int(),
  source: XpSourceSchema,
  sourceId: z.uuid().nullable(),
  /** When the XP was earned (a synced offline completion keeps its own time). */
  earnedAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type XpEventType = z.infer<typeof XpEventSchema>;

/** XP and lessons per learner per local day (daily goal, week chart). */
export const DailyActivitySchema = z.object({
  userId: z.uuid(),
  /** YYYY-MM-DD in the learner's timezone. */
  activityDate: z.string(),
  xp: z.number().int().default(0),
  lessonsCompleted: z.number().int().default(0),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type DailyActivityType = z.infer<typeof DailyActivitySchema>;
