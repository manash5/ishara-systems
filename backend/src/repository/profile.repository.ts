import { and, eq, gte, lte, sql } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import { dailyActivity, lessonCompletions, profiles, xpEvents, type NewProfile, type Profile } from "../models";

export interface IProfileRepository {
  findById(id: string, executor?: Executor): Promise<Profile | null>;
  /** Inserts [data] unless the id exists; returns the stored row either way. */
  createIfMissing(data: NewProfile, executor?: Executor): Promise<Profile>;
  update(id: string, data: Partial<NewProfile>, executor?: Executor): Promise<Profile | null>;
  /** XP per local day between [from] and [to] (inclusive, YYYY-MM-DD). */
  dailyXp(userId: string, from: string, to: string): Promise<Map<string, number>>;
  /** Deletes the learner's completions, XP and activity (dev reset). */
  deleteProgress(userId: string, executor?: Executor): Promise<void>;
}

export class ProfilePgRepository implements IProfileRepository {
  async findById(id: string, executor: Executor = getDb()) {
    const [row] = await executor.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    return row ?? null;
  }

  async createIfMissing(data: NewProfile, executor: Executor = getDb()) {
    await executor.insert(profiles).values(data).onConflictDoNothing({ target: profiles.id });
    const row = await this.findById(data.id, executor);
    if (!row) throw new Error(`Profile ${data.id} could not be created`);
    return row;
  }

  async update(id: string, data: Partial<NewProfile>, executor: Executor = getDb()) {
    const [row] = await executor
      .update(profiles)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(profiles.id, id))
      .returning();
    return row ?? null;
  }

  async dailyXp(userId: string, from: string, to: string) {
    const rows = await getDb()
      .select({ day: dailyActivity.activityDate, xp: dailyActivity.xp })
      .from(dailyActivity)
      .where(
        and(
          eq(dailyActivity.userId, userId),
          gte(dailyActivity.activityDate, from),
          lte(dailyActivity.activityDate, to),
        ),
      );
    return new Map(rows.map((r) => [r.day, r.xp]));
  }

  async deleteProgress(userId: string, executor: Executor = getDb()) {
    await executor.delete(lessonCompletions).where(eq(lessonCompletions.userId, userId));
    await executor.delete(xpEvents).where(eq(xpEvents.userId, userId));
    await executor.delete(dailyActivity).where(eq(dailyActivity.userId, userId));
    // Keeps the row (the demo learner) but clears the totals.
    await executor
      .update(profiles)
      .set({
        hearts: 5,
        heartsUpdatedAt: sql`now()`,
        currentStreak: 0,
        longestStreak: 0,
        lastLessonDate: null,
        streakFreezes: 0,
        totalXp: 0,
        onboardingCompletedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(profiles.id, userId));
  }
}
