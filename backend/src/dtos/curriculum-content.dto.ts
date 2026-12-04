import { z } from "zod";
import {
  ExercisePayloadSchemas,
  LessonKindSchema,
  UnitColorSchema,
  type AuthoredExerciseType,
} from "../types/curriculum.types";
import { SLUG_PATTERN } from "../types/sign.types";

const AUTHORED_TYPES = Object.keys(ExercisePayloadSchemas) as [AuthoredExerciseType, ...AuthoredExerciseType[]];

/** One exercise in backend/content/curriculum.json; [payload] is checked against its type's schema. */
export const ExerciseContentDto = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(AUTHORED_TYPES),
    /** Slug of the sign taught or tested. */
    sign: z.string().regex(SLUG_PATTERN),
    payload: z.record(z.string(), z.unknown()),
  })
  .superRefine((e, ctx) => {
    const parsed = ExercisePayloadSchemas[e.type].safeParse(e.payload);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", path: ["payload", ...issue.path], message: issue.message });
      }
    }
  });
export type ExerciseContentDto = z.infer<typeof ExerciseContentDto>;

export const LessonContentDto = z.strictObject({
  id: z.uuid(),
  position: z.number().int().min(1),
  title: z.string().min(1),
  kind: LessonKindSchema.extract(["lesson", "review", "checkpoint"]),
  xpReward: z.number().int().min(0).default(10),
  minutes: z.number().int().min(1).default(5),
  exercises: z.array(ExerciseContentDto).min(1),
});
export type LessonContentDto = z.infer<typeof LessonContentDto>;

export const UnitContentDto = z.strictObject({
  id: z.uuid(),
  position: z.number().int().min(1),
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  color: UnitColorSchema,
  published: z.boolean(),
  lessons: z.array(LessonContentDto).min(1),
});
export type UnitContentDto = z.infer<typeof UnitContentDto>;

/** backend/content/curriculum.json: unique ids, unique unit positions, unique lesson positions per unit. */
export const CurriculumFileDto = z.strictObject({ units: z.array(UnitContentDto) }).superRefine(({ units }, ctx) => {
  const ids = new Set<string>();
  const seen = (id: string, path: (string | number)[]) => {
    if (ids.has(id)) ctx.addIssue({ code: "custom", path, message: `Duplicate id ${id}` });
    ids.add(id);
  };
  const unitPositions = new Set<number>();
  units.forEach((u, ui) => {
    seen(u.id, ["units", ui, "id"]);
    if (unitPositions.has(u.position)) {
      ctx.addIssue({ code: "custom", path: ["units", ui, "position"], message: `Duplicate unit position ${u.position}` });
    }
    unitPositions.add(u.position);
    const lessonPositions = new Set<number>();
    u.lessons.forEach((l, li) => {
      seen(l.id, ["units", ui, "lessons", li, "id"]);
      if (lessonPositions.has(l.position)) {
        ctx.addIssue({
          code: "custom",
          path: ["units", ui, "lessons", li, "position"],
          message: `Duplicate lesson position ${l.position}`,
        });
      }
      lessonPositions.add(l.position);
      l.exercises.forEach((e, ei) => seen(e.id, ["units", ui, "lessons", li, "exercises", ei, "id"]));
    });
  });
});
export type CurriculumFileDto = z.infer<typeof CurriculumFileDto>;

/** Every sign slug the curriculum references (the seed checks they all exist). */
export function referencedSlugs(file: CurriculumFileDto): Set<string> {
  const slugs = new Set<string>();
  for (const u of file.units) {
    for (const l of u.lessons) {
      for (const e of l.exercises) {
        slugs.add(e.sign);
        const p = e.payload as { optionSlugs?: string[]; fallback?: { optionSlugs?: string[] } };
        for (const s of [...(p.optionSlugs ?? []), ...(p.fallback?.optionSlugs ?? [])]) slugs.add(s);
      }
    }
  }
  return slugs;
}
