import { type AnyColumn, count, countDistinct, desc, eq, gte, isNotNull, sql, sum } from "drizzle-orm";
import { getDb } from "../database/db";
import { dailyActivity, lessonCompletions, lessons, profiles, signs, units, userSessions } from "../models";
import type { VerificationStatus } from "../types/sign.types";

export interface DayActivityRow {
  day: string;
  xp: number;
  lessons: number;
  learners: number;
}

export interface TopLessonRow {
  lessonId: string;
  title: string;
  completions: number;
}

/** Read-only aggregates for the admin dashboard. */
export interface IStatsRepository {
  learnerCounts(since: Date): Promise<{ total: number; suspended: number; newSince: number; admins: number }>;
  /** Learners with at least one active day on or after [fromDay] (YYYY-MM-DD). */
  activeLearners(fromDay: string): Promise<number>;
  completionsSince(since: Date): Promise<number>;
  liveSessions(): Promise<number>;
  dailyActivity(fromDay: string): Promise<DayActivityRow[]>;
  topLessons(since: Date, limit: number): Promise<TopLessonRow[]>;
  signsByVerification(): Promise<Record<VerificationStatus, number>>;
  contentCounts(): Promise<{
    units: { total: number; published: number };
    lessons: { total: number; published: number };
    signs: { total: number; published: number };
  }>;
}

const n = (v: unknown) => Number(v ?? 0);
const publishedCount = (col: AnyColumn) => sql<number>`count(*) filter (where ${col})::int`;

export class StatsPgRepository implements IStatsRepository {
  async learnerCounts(since: Date) {
    const [row] = await getDb()
      .select({
        total: count(),
        suspended: sql<number>`count(*) filter (where ${isNotNull(profiles.disabledAt)})::int`,
        newSince: sql<number>`count(*) filter (where ${gte(profiles.createdAt, since)})::int`,
        admins: sql<number>`count(*) filter (where ${eq(profiles.role, "admin")})::int`,
      })
      .from(profiles);
    return { total: n(row?.total), suspended: n(row?.suspended), newSince: n(row?.newSince), admins: n(row?.admins) };
  }

  async activeLearners(fromDay: string) {
    const [row] = await getDb()
      .select({ n: countDistinct(dailyActivity.userId) })
      .from(dailyActivity)
      .where(gte(dailyActivity.activityDate, fromDay));
    return n(row?.n);
  }

  async completionsSince(since: Date) {
    const [row] = await getDb()
      .select({ n: count() })
      .from(lessonCompletions)
      .where(gte(lessonCompletions.completedAt, since));
    return n(row?.n);
  }

  async liveSessions() {
    const [row] = await getDb()
      .select({ n: count() })
      .from(userSessions)
      .where(sql`${userSessions.revokedAt} is null`);
    return n(row?.n);
  }

  async dailyActivity(fromDay: string) {
    const rows = await getDb()
      .select({
        day: dailyActivity.activityDate,
        xp: sum(dailyActivity.xp),
        lessons: sum(dailyActivity.lessonsCompleted),
        learners: countDistinct(dailyActivity.userId),
      })
      .from(dailyActivity)
      .where(gte(dailyActivity.activityDate, fromDay))
      .groupBy(dailyActivity.activityDate)
      .orderBy(dailyActivity.activityDate);
    return rows.map((r) => ({ day: r.day, xp: n(r.xp), lessons: n(r.lessons), learners: n(r.learners) }));
  }

  async topLessons(since: Date, limit: number) {
    const rows = await getDb()
      .select({ lessonId: lessons.id, title: lessons.title, completions: count(lessonCompletions.id) })
      .from(lessonCompletions)
      .innerJoin(lessons, eq(lessons.id, lessonCompletions.lessonId))
      .where(gte(lessonCompletions.completedAt, since))
      .groupBy(lessons.id, lessons.title)
      .orderBy(desc(count(lessonCompletions.id)), lessons.title)
      .limit(limit);
    return rows.map((r) => ({ ...r, completions: n(r.completions) }));
  }

  async signsByVerification() {
    const rows = await getDb()
      .select({ status: signs.verification, n: count() })
      .from(signs)
      .groupBy(signs.verification);
    const out: Record<VerificationStatus, number> = { placeholder: 0, checked_against_ndfn: 0, deaf_reviewed: 0 };
    for (const r of rows) out[r.status] = n(r.n);
    return out;
  }

  async contentCounts() {
    const db = getDb();
    const [u] = await db.select({ total: count(), published: publishedCount(units.isPublished) }).from(units);
    const [l] = await db.select({ total: count(), published: publishedCount(lessons.isPublished) }).from(lessons);
    const [s] = await db.select({ total: count(), published: publishedCount(signs.isPublished) }).from(signs);
    const pair = (r?: { total: unknown; published: unknown }) => ({ total: n(r?.total), published: n(r?.published) });
    return { units: pair(u), lessons: pair(l), signs: pair(s) };
  }
}
