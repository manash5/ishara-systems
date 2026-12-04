import { z } from "zod";
import { SLUG_PATTERN } from "./sign.types";

// Single source of truth for curriculum enums: src/models/curriculum.model.ts builds pgEnums from these.
export const UNIT_COLORS = ["teal", "mint", "lavender", "lime"] as const;
export const LESSON_KINDS = ["lesson", "review", "chest", "checkpoint"] as const;
/**
 * Stored snake_case (DB convention); the API sends camelCase (contract: pickSign, matchPairs, balloonPop).
 * `sign_it` (greetings) is deferred past v1 and kept only so stored rows stay valid.
 */
export const EXERCISE_TYPES = [
  "watch",
  "recognise",
  "pick_sign",
  "match_pairs",
  "sign_it",
  "fingerspell",
  "balloon_pop",
] as const;

export const UnitColorSchema = z.enum(UNIT_COLORS);
export const LessonKindSchema = z.enum(LESSON_KINDS);
export const ExerciseTypeSchema = z.enum(EXERCISE_TYPES);
export type UnitColor = z.infer<typeof UnitColorSchema>;
export type LessonKind = z.infer<typeof LessonKindSchema>;
export type ExerciseType = z.infer<typeof ExerciseTypeSchema>;

const Slug = z.string().regex(SLUG_PATTERN);

// ── Rows ────────────────────────────────────────────────────────────────────

export const UnitSchema = z.object({
  id: z.uuid(),
  position: z.number().int(),
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  color: UnitColorSchema,
  isPublished: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type UnitType = z.infer<typeof UnitSchema>;

export const LessonSchema = z.object({
  id: z.uuid(),
  unitId: z.uuid(),
  position: z.number().int(),
  title: z.string().min(1),
  kind: LessonKindSchema,
  xpReward: z.number().int().default(10),
  minutes: z.number().int().default(5),
  isPublished: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type LessonType = z.infer<typeof LessonSchema>;

// ── Exercise payloads (lesson_exercises.payload, by type) ───────────────────
// Signs are referenced by slug; options carry the slugs whose media the app shows.
// No NSL sign descriptions here (CLAUDE.md): `description` stays null until verified.

export const WatchPayloadSchema = z.strictObject({
  title: z.string().min(1),
  description: z.string().nullable(),
  tip: z.string().min(1),
  verified: z.boolean(),
});

/** Animation → pick its letter from [options] (labels of [optionSlugs]). */
export const RecognisePayloadSchema = z
  .strictObject({
    options: z.array(z.string().min(1)).length(4),
    optionSlugs: z.array(Slug).length(4),
    answerIndex: z.number().int().min(0).max(3),
  })
  .refine((p) => new Set(p.optionSlugs).size === 4, { message: "recognise options must be distinct" });

/** [meaning] (the letter) → pick its animation from [optionSlugs]. */
export const PickSignPayloadSchema = z
  .strictObject({
    meaning: z.string().min(1),
    optionSlugs: z.array(Slug).min(2).max(4),
    answerIndex: z.number().int().min(0),
  })
  .refine((p) => p.answerIndex < p.optionSlugs.length, { message: "answerIndex out of range" })
  .refine((p) => new Set(p.optionSlugs).size === p.optionSlugs.length, { message: "pickSign options must be distinct" });

/** Match [words] to animations; [optionSlugs][i] is the sign of words[i]; videoOrder[row] = index into words. */
export const MatchPairsPayloadSchema = z
  .strictObject({
    words: z.array(z.string().min(1)).min(2).max(4),
    optionSlugs: z.array(Slug).min(2).max(4),
    videoOrder: z.array(z.number().int().min(0)),
  })
  .refine((p) => p.words.length === p.optionSlugs.length && p.videoOrder.length === p.words.length, {
    message: "matchPairs words, optionSlugs and videoOrder must have the same length",
  })
  .refine((p) => [...p.videoOrder].sort().join() === p.words.map((_, i) => i).join(), {
    message: "videoOrder must be a permutation of the word indexes",
  });

/** Balloon Pop rules (docs/game-rules.md → Camera checkpoint). */
export const BALLOON_POP = { durationSeconds: 60, maxEscapes: 3, passPops: 8, minLetters: 3, maxLetters: 12 } as const;

/**
 * Camera checkpoint game: balloons carrying [optionSlugs] letters rise over the camera; signing a visible letter pops
 * it. [fallback] is the recognise exercise used when the learner can't use the camera (its answer is the exercise's
 * sign).
 */
export const BalloonPopPayloadSchema = z
  .strictObject({
    optionSlugs: z.array(Slug).min(BALLOON_POP.minLetters).max(BALLOON_POP.maxLetters),
    durationSeconds: z.number().int().min(10).max(300),
    maxEscapes: z.number().int().min(1).max(10),
    passPops: z.number().int().min(1),
    fallback: RecognisePayloadSchema,
  })
  .refine((p) => new Set(p.optionSlugs).size === p.optionSlugs.length, { message: "balloonPop letters must be distinct" });

export const ExercisePayloadSchemas = {
  watch: WatchPayloadSchema,
  recognise: RecognisePayloadSchema,
  pick_sign: PickSignPayloadSchema,
  match_pairs: MatchPairsPayloadSchema,
  balloon_pop: BalloonPopPayloadSchema,
} as const;
export type AuthoredExerciseType = keyof typeof ExercisePayloadSchemas;

export const LessonExerciseSchema = z.object({
  id: z.uuid(),
  lessonId: z.uuid(),
  position: z.number().int(),
  type: ExerciseTypeSchema,
  /** The sign taught or tested. */
  signId: z.uuid(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type LessonExerciseType = z.infer<typeof LessonExerciseSchema>;
