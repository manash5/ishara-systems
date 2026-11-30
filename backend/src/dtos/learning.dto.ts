import { z } from "zod";

export const LessonIdParamDto = z.object({ id: z.uuid("Invalid lesson id") });
export type LessonIdParamDto = z.infer<typeof LessonIdParamDto>;

/** `POST /lessons/:id/complete`. Camera mistakes never count as mistakes. */
export const CompleteLessonDto = z.strictObject({
  clientEventId: z.uuid(),
  mistakes: z.number().int().min(0).max(100),
  durationSeconds: z.number().int().min(0).max(24 * 60 * 60),
  completedAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
});
export type CompleteLessonDto = z.infer<typeof CompleteLessonDto>;

/** `POST /progress/sync`: the offline queue, oldest first. */
export const SyncProgressDto = z.strictObject({
  events: z
    .array(
      z.strictObject({
        clientEventId: z.uuid(),
        type: z.literal("lessonComplete"),
        lessonId: z.uuid(),
        mistakes: z.number().int().min(0).max(100),
        durationSeconds: z.number().int().min(0).max(24 * 60 * 60),
        completedAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
      }),
    )
    .min(1)
    .max(50),
});
export type SyncProgressDto = z.infer<typeof SyncProgressDto>;

export const LeaderboardQueryDto = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(50),
});
export type LeaderboardQueryDto = z.infer<typeof LeaderboardQueryDto>;
