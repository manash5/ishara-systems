import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray, notInArray } from "drizzle-orm";
import { CurriculumFileDto, referencedSlugs } from "../dtos/curriculum-content.dto";
import { lessonExercises, lessons, signs, units } from "../models";
import type { SeedDb } from "./seed-content";

// NOTE: like seed-content.ts, no import of config/constant.ts or database/db.ts (tests inject PGlite).

export interface CurriculumSeedResult {
  units: number;
  lessons: number;
  exercises: number;
  /** Units/lessons in the DB but no longer in the file: unpublished, never deleted (they may have progress). */
  unpublishedLessons: number;
}

/**
 * Loads backend/content/curriculum.json into units / lessons / lesson_exercises in one transaction.
 * Idempotent: rows are upserted by their fixed ids; each lesson's exercises are replaced.
 * Every referenced sign slug must already be seeded (`npm run seed:content` first).
 */
export async function seedCurriculum(opts: {
  db: SeedDb;
  contentDir: string;
  log?: (line: string) => void;
}): Promise<CurriculumSeedResult> {
  const log = opts.log ?? (() => {});
  const raw = JSON.parse(await readFile(path.join(opts.contentDir, "curriculum.json"), "utf8"));
  const file = CurriculumFileDto.parse(raw);

  const slugs = [...referencedSlugs(file)];
  const rows = await opts.db.select({ id: signs.id, slug: signs.slug }).from(signs).where(inArray(signs.slug, slugs));
  const signId = new Map(rows.map((r) => [r.slug, r.id]));
  const missing = slugs.filter((s) => !signId.has(s));
  if (missing.length > 0) {
    throw new Error(`curriculum.json references signs that aren't seeded: ${missing.join(", ")}`);
  }

  const result: CurriculumSeedResult = { units: 0, lessons: 0, exercises: 0, unpublishedLessons: 0 };
  await opts.db.transaction(async (tx) => {
    const now = new Date();
    for (const u of file.units) {
      const unitRow = {
        id: u.id,
        position: u.position,
        title: u.title,
        subtitle: u.subtitle,
        color: u.color,
        isPublished: u.published,
      };
      await tx
        .insert(units)
        .values(unitRow)
        .onConflictDoUpdate({ target: units.id, set: { ...unitRow, updatedAt: now } });
      result.units++;

      for (const l of u.lessons) {
        const lessonRow = {
          id: l.id,
          unitId: u.id,
          position: l.position,
          title: l.title,
          kind: l.kind,
          xpReward: l.xpReward,
          minutes: l.minutes,
          isPublished: u.published,
        };
        await tx
          .insert(lessons)
          .values(lessonRow)
          .onConflictDoUpdate({ target: lessons.id, set: { ...lessonRow, updatedAt: now } });
        result.lessons++;

        await tx.delete(lessonExercises).where(eq(lessonExercises.lessonId, l.id));
        await tx.insert(lessonExercises).values(
          l.exercises.map((e, i) => ({
            id: e.id,
            lessonId: l.id,
            position: i + 1,
            type: e.type,
            signId: signId.get(e.sign)!,
            payload: e.payload,
          })),
        );
        result.exercises += l.exercises.length;
      }
    }

    const keptLessonIds = file.units.flatMap((u) => u.lessons.map((l) => l.id));
    const keptUnitIds = file.units.map((u) => u.id);
    const gone = await tx
      .update(lessons)
      .set({ isPublished: false, updatedAt: now })
      .where(keptLessonIds.length ? notInArray(lessons.id, keptLessonIds) : undefined)
      .returning({ id: lessons.id });
    result.unpublishedLessons = gone.length;
    if (keptUnitIds.length) {
      await tx.update(units).set({ isPublished: false, updatedAt: now }).where(notInArray(units.id, keptUnitIds));
    }
  });

  log(
    `Seeded ${result.units} units, ${result.lessons} lessons, ${result.exercises} exercises` +
      (result.unpublishedLessons ? ` (${result.unpublishedLessons} old lessons unpublished)` : ""),
  );
  return result;
}
