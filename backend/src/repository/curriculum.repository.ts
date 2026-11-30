import { and, asc, count, countDistinct, eq, inArray } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import {
  lessonExercises,
  lessons,
  signs,
  units,
  type Lesson,
  type LessonExercise,
  type Sign,
  type Unit,
} from "../models";

export interface OutlineLesson extends Lesson {
  /** New signs taught (watch exercises). */
  newSignCount: number;
  /** Different signs the lesson shows (what a review practises). */
  distinctSignCount: number;
  exerciseCount: number;
}

export interface OutlineUnit extends Unit {
  lessons: OutlineLesson[];
}

/** Published curriculum reads. Unpublished units/lessons are invisible to learners. */
export interface ICurriculumRepository {
  /** Published units → published lessons, both in roadmap order. */
  publishedOutline(): Promise<OutlineUnit[]>;
  findPublishedLesson(id: string, executor?: Executor): Promise<Lesson | null>;
  exercises(lessonId: string, executor?: Executor): Promise<LessonExercise[]>;
  /** Signs a lesson teaches as new (its watch exercises), in lesson order. */
  newSignIds(lessonId: string, executor?: Executor): Promise<string[]>;
  signsByIds(ids: string[]): Promise<Sign[]>;
  signsBySlugs(slugs: string[]): Promise<Sign[]>;
}

export class CurriculumPgRepository implements ICurriculumRepository {
  async publishedOutline() {
    const db = getDb();
    const unitRows = await db.select().from(units).where(eq(units.isPublished, true)).orderBy(asc(units.position));
    if (unitRows.length === 0) return [];
    const lessonRows = await db
      .select()
      .from(lessons)
      .where(and(eq(lessons.isPublished, true), inArray(lessons.unitId, unitRows.map((u) => u.id))))
      .orderBy(asc(lessons.position));
    const counts = await db
      .select({ lessonId: lessonExercises.lessonId, type: lessonExercises.type, n: count() })
      .from(lessonExercises)
      .where(inArray(lessonExercises.lessonId, lessonRows.map((l) => l.id)))
      .groupBy(lessonExercises.lessonId, lessonExercises.type);

    const distinct = await db
      .select({ lessonId: lessonExercises.lessonId, n: countDistinct(lessonExercises.signId) })
      .from(lessonExercises)
      .where(inArray(lessonExercises.lessonId, lessonRows.map((l) => l.id)))
      .groupBy(lessonExercises.lessonId);

    const empty = () => ({ newSignCount: 0, distinctSignCount: 0, exerciseCount: 0 });
    const stats = new Map<string, ReturnType<typeof empty>>();
    for (const c of counts) {
      const s = stats.get(c.lessonId) ?? empty();
      s.exerciseCount += c.n;
      if (c.type === "watch") s.newSignCount += c.n;
      stats.set(c.lessonId, s);
    }
    for (const d of distinct) {
      const s = stats.get(d.lessonId) ?? empty();
      s.distinctSignCount = d.n;
      stats.set(d.lessonId, s);
    }
    return unitRows.map((u) => ({
      ...u,
      lessons: lessonRows
        .filter((l) => l.unitId === u.id)
        .map((l) => ({ ...l, ...(stats.get(l.id) ?? empty()) })),
    }));
  }

  async findPublishedLesson(id: string, executor: Executor = getDb()) {
    const [row] = await executor
      .select({ lesson: lessons })
      .from(lessons)
      .innerJoin(units, eq(units.id, lessons.unitId))
      .where(and(eq(lessons.id, id), eq(lessons.isPublished, true), eq(units.isPublished, true)))
      .limit(1);
    return row?.lesson ?? null;
  }

  async exercises(lessonId: string, executor: Executor = getDb()) {
    return executor
      .select()
      .from(lessonExercises)
      .where(eq(lessonExercises.lessonId, lessonId))
      .orderBy(asc(lessonExercises.position));
  }

  async newSignIds(lessonId: string, executor: Executor = getDb()) {
    const rows = await executor
      .select({ signId: lessonExercises.signId })
      .from(lessonExercises)
      .where(and(eq(lessonExercises.lessonId, lessonId), eq(lessonExercises.type, "watch")))
      .orderBy(asc(lessonExercises.position));
    return rows.map((r) => r.signId);
  }

  async signsByIds(ids: string[]) {
    if (ids.length === 0) return [];
    return getDb().select().from(signs).where(inArray(signs.id, ids));
  }

  async signsBySlugs(slugs: string[]) {
    if (slugs.length === 0) return [];
    return getDb().select().from(signs).where(inArray(signs.slug, slugs));
  }
}
