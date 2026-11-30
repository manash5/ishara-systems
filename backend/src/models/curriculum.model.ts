import { boolean, index, integer, jsonb, pgEnum, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import {
  EXERCISE_TYPES,
  LESSON_KINDS,
  UNIT_COLORS,
  type LessonExerciseType,
  type LessonType,
  type UnitType,
} from "../types/curriculum.types";
import type { Equal, Expect } from "../utils/type-assert";
import { signs } from "./sign.model";
import { timestamps } from "./timestamps";

export const unitColor = pgEnum("unit_color", UNIT_COLORS);
export const lessonKind = pgEnum("lesson_kind", LESSON_KINDS);
export const exerciseType = pgEnum("exercise_type", EXERCISE_TYPES);

export const units = pgTable("units", {
  id: uuid().primaryKey(),
  position: integer().notNull().unique(),
  title: text().notNull(),
  subtitle: text(),
  color: unitColor().notNull(),
  isPublished: boolean().notNull().default(false),
  ...timestamps,
}).enableRLS();

export const lessons = pgTable(
  "lessons",
  {
    id: uuid().primaryKey(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    title: text().notNull(),
    kind: lessonKind().notNull(),
    xpReward: integer().notNull().default(10),
    minutes: integer().notNull().default(5),
    isPublished: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [unique("lessons_unit_position_unique").on(t.unitId, t.position), index("lessons_unit_idx").on(t.unitId)],
).enableRLS();

export const lessonExercises = pgTable(
  "lesson_exercises",
  {
    id: uuid().primaryKey(),
    lessonId: uuid()
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    type: exerciseType().notNull(),
    signId: uuid()
      .notNull()
      .references(() => signs.id, { onDelete: "restrict" }),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    ...timestamps,
  },
  (t) => [
    unique("lesson_exercises_lesson_position_unique").on(t.lessonId, t.position),
    index("lesson_exercises_sign_idx").on(t.signId),
  ],
).enableRLS();

export type Unit = typeof units.$inferSelect;
export type NewUnit = typeof units.$inferInsert;
export type Lesson = typeof lessons.$inferSelect;
export type NewLesson = typeof lessons.$inferInsert;
export type LessonExercise = typeof lessonExercises.$inferSelect;
export type NewLessonExercise = typeof lessonExercises.$inferInsert;

export type _UnitRowMatchesSchema = Expect<Equal<Unit, UnitType>>;
export type _LessonRowMatchesSchema = Expect<Equal<Lesson, LessonType>>;
export type _LessonExerciseRowMatchesSchema = Expect<Equal<LessonExercise, LessonExerciseType>>;
