import { and, countDistinct, desc, eq, gte, inArray, sql, sum } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import {
  dailyActivity,
  lessonCompletions,
  lessonExercises,
  profiles,
  xpEvents,
  type LessonCompletion,
  type NewLessonCompletion,
} from "../models";

export interface WeeklyXpRow {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  xp: number;
}

/** Lesson completions and the progress they write (XP events, daily activity). */
export interface ICompletionRepository {
  completedLessonIds(userId: string): Promise<Set<string>>;
  findByClientEventId(clientEventId: string, executor?: Executor): Promise<LessonCompletion | null>;
  /** Inserts the completion unless its clientEventId exists; null means it already did. */
  insertIfNew(row: NewLessonCompletion, executor?: Executor): Promise<LessonCompletion | null>;
  addXpEvent(userId: string, amount: number, lessonId: string, earnedAt: Date, executor?: Executor): Promise<void>;
  /** Adds [xp] and one lesson to the learner's local day. */
  addDailyActivity(userId: string, day: string, xp: number, executor?: Executor): Promise<void>;
  /** Distinct signs taught as new in the lessons the learner completed. */
  countSignsLearned(userId: string): Promise<number>;
  /** XP per learner earned since [from] (every profile, including 0 XP), most XP first. */
  weeklyXp(from: Date): Promise<WeeklyXpRow[]>;
  deleteForUser(userId: string, executor?: Executor): Promise<void>;
}

export class CompletionPgRepository implements ICompletionRepository {
  async completedLessonIds(userId: string) {
    const rows = await getDb()
      .selectDistinct({ lessonId: lessonCompletions.lessonId })
      .from(lessonCompletions)
      .where(eq(lessonCompletions.userId, userId));
    return new Set(rows.map((r) => r.lessonId));
  }

  async findByClientEventId(clientEventId: string, executor: Executor = getDb()) {
    const [row] = await executor
      .select()
      .from(lessonCompletions)
      .where(eq(lessonCompletions.clientEventId, clientEventId))
      .limit(1);
    return row ?? null;
  }

  async insertIfNew(row: NewLessonCompletion, executor: Executor = getDb()) {
    const [inserted] = await executor
      .insert(lessonCompletions)
      .values(row)
      .onConflictDoNothing({ target: lessonCompletions.clientEventId })
      .returning();
    return inserted ?? null;
  }

  async addXpEvent(userId: string, amount: number, lessonId: string, earnedAt: Date, executor: Executor = getDb()) {
    await executor.insert(xpEvents).values({ userId, amount, source: "lesson", sourceId: lessonId, earnedAt });
  }

  async addDailyActivity(userId: string, day: string, xp: number, executor: Executor = getDb()) {
    await executor
      .insert(dailyActivity)
      .values({ userId, activityDate: day, xp, lessonsCompleted: 1 })
      .onConflictDoUpdate({
        target: [dailyActivity.userId, dailyActivity.activityDate],
        set: {
          xp: sql`${dailyActivity.xp} + ${xp}`,
          lessonsCompleted: sql`${dailyActivity.lessonsCompleted} + 1`,
          updatedAt: new Date(),
        },
      });
  }

  async countSignsLearned(userId: string) {
    const completed = getDb()
      .selectDistinct({ lessonId: lessonCompletions.lessonId })
      .from(lessonCompletions)
      .where(eq(lessonCompletions.userId, userId));
    const [row] = await getDb()
      .select({ n: countDistinct(lessonExercises.signId) })
      .from(lessonExercises)
      .where(and(eq(lessonExercises.type, "watch"), inArray(lessonExercises.lessonId, completed)));
    return row?.n ?? 0;
  }

  async weeklyXp(from: Date) {
    const earned = getDb()
      .select({ userId: xpEvents.userId, xp: sum(xpEvents.amount).as("xp") })
      .from(xpEvents)
      .where(gte(xpEvents.earnedAt, from))
      .groupBy(xpEvents.userId)
      .as("earned");
    const rows = await getDb()
      .select({
        userId: profiles.id,
        displayName: profiles.displayName,
        avatarUrl: profiles.avatarUrl,
        xp: sql<number>`coalesce(${earned.xp}, 0)::int`,
      })
      .from(profiles)
      .leftJoin(earned, eq(earned.userId, profiles.id))
      .orderBy(desc(sql`coalesce(${earned.xp}, 0)`), profiles.displayName);
    return rows.map((r) => ({ ...r, xp: Number(r.xp) }));
  }

  async deleteForUser(userId: string, executor: Executor = getDb()) {
    await executor.delete(lessonCompletions).where(eq(lessonCompletions.userId, userId));
  }
}
