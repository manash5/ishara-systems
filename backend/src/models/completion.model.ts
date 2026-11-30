import { boolean, index, integer, pgTable, real, timestamp, uuid } from "drizzle-orm/pg-core";
import type { LessonCompletionType } from "../types/completion.types";
import type { Equal, Expect } from "../utils/type-assert";
import { lessons } from "./curriculum.model";
import { profiles } from "./profile.model";
import { timestamps } from "./timestamps";

export const lessonCompletions = pgTable(
  "lesson_completions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    clientEventId: uuid().notNull().unique(),
    completedAt: timestamp({ withTimezone: true }).notNull(),
    mistakes: integer().notNull(),
    durationSeconds: integer().notNull(),
    accuracy: real().notNull(),
    xpAwarded: integer().notNull(),
    heartsLost: integer().notNull(),
    streakExtended: boolean().notNull(),
    streakDays: integer().notNull(),
    heartsAfter: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    index("lesson_completions_user_idx").on(t.userId),
    index("lesson_completions_lesson_idx").on(t.lessonId),
  ],
).enableRLS();

export type LessonCompletion = typeof lessonCompletions.$inferSelect;
export type NewLessonCompletion = typeof lessonCompletions.$inferInsert;

export type _LessonCompletionRowMatchesSchema = Expect<Equal<LessonCompletion, LessonCompletionType>>;
