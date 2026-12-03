import { and, count, desc, eq, gte, ilike, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import { dailyActivity, lessonCompletions, profiles, xpEvents, type NewProfile, type Profile } from "../models";
import type { ProfileRole } from "../types/profile.types";

export interface ProfileSearch {
  /** Matches email or display name (case-insensitive substring). */
  search?: string;
  role?: ProfileRole;
  status?: "active" | "suspended";
}

export interface IProfileRepository {
  findById(id: string, executor?: Executor): Promise<Profile | null>;
  /** Inserts [data] unless the id exists; returns the stored row either way. */
  createIfMissing(data: NewProfile, executor?: Executor): Promise<Profile>;
  update(id: string, data: Partial<NewProfile>, executor?: Executor): Promise<Profile | null>;
  /** XP per local day between [from] and [to] (inclusive, YYYY-MM-DD). */
  dailyXp(userId: string, from: string, to: string): Promise<Map<string, number>>;
  /** Admin user list, newest first. */
  search(page: number, limit: number, q: ProfileSearch): Promise<{ data: Profile[]; total: number }>;
  /** Deletes the profile; completions, XP, activity and sessions cascade. */
  delete(id: string, executor?: Executor): Promise<void>;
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

  async search(page: number, limit: number, q: ProfileSearch) {
    const conds: SQL[] = [];
    if (q.search) {
      const like = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(profiles.email, like), ilike(profiles.displayName, like))!);
    }
    if (q.role) conds.push(eq(profiles.role, q.role));
    if (q.status === "active") conds.push(isNull(profiles.disabledAt));
    if (q.status === "suspended") conds.push(isNotNull(profiles.disabledAt));
    const where = conds.length ? and(...conds) : undefined;

    const db = getDb();
    const [{ total }] = await db.select({ total: count() }).from(profiles).where(where);
    const data = await db
      .select()
      .from(profiles)
      .where(where)
      .orderBy(desc(profiles.createdAt), profiles.id)
      .limit(limit)
      .offset((page - 1) * limit);
    return { data, total };
  }

  async delete(id: string, executor: Executor = getDb()) {
    await executor.delete(profiles).where(eq(profiles.id, id));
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
