import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import { profiles, userSessions, type NewUserSession, type Profile, type UserSession } from "../models";

export interface SessionWithProfile {
  session: UserSession;
  profile: Profile;
}

export interface ISessionRepository {
  /** Inserts the session; a repeated id (same Supabase session) is left as it is. */
  create(data: NewUserSession, executor?: Executor): Promise<void>;
  findById(id: string): Promise<UserSession | null>;
  /** The session and its owner in one read (what every authenticated request needs). */
  findWithProfile(id: string): Promise<SessionWithProfile | null>;
  /** Live (not revoked) sessions of a user, most recently used first. */
  listActive(userId: string): Promise<UserSession[]>;
  touch(id: string, at: Date): Promise<void>;
  /** Revokes one of the user's live sessions; false if it isn't theirs or is already revoked. */
  revoke(userId: string, id: string, at: Date): Promise<boolean>;
  /** Revokes all live sessions of a user except [exceptId]; returns how many. */
  revokeAll(userId: string, at: Date, exceptId?: string, executor?: Executor): Promise<number>;
}

export class SessionPgRepository implements ISessionRepository {
  async create(data: NewUserSession, executor: Executor = getDb()) {
    await executor.insert(userSessions).values(data).onConflictDoNothing({ target: userSessions.id });
  }

  async findById(id: string) {
    const [row] = await getDb().select().from(userSessions).where(eq(userSessions.id, id)).limit(1);
    return row ?? null;
  }

  async findWithProfile(id: string) {
    const [row] = await getDb()
      .select({ session: userSessions, profile: profiles })
      .from(userSessions)
      .innerJoin(profiles, eq(profiles.id, userSessions.userId))
      .where(eq(userSessions.id, id))
      .limit(1);
    return row ?? null;
  }

  async listActive(userId: string) {
    return getDb()
      .select()
      .from(userSessions)
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .orderBy(desc(userSessions.lastSeenAt));
  }

  async touch(id: string, at: Date) {
    await getDb().update(userSessions).set({ lastSeenAt: at, updatedAt: at }).where(eq(userSessions.id, id));
  }

  async revoke(userId: string, id: string, at: Date) {
    const rows = await getDb()
      .update(userSessions)
      .set({ revokedAt: at, updatedAt: at })
      .where(and(eq(userSessions.id, id), eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id });
    return rows.length > 0;
  }

  async revokeAll(userId: string, at: Date, exceptId?: string, executor: Executor = getDb()) {
    const conds = [eq(userSessions.userId, userId), isNull(userSessions.revokedAt)];
    if (exceptId) conds.push(ne(userSessions.id, exceptId));
    const rows = await executor
      .update(userSessions)
      .set({ revokedAt: at, updatedAt: at })
      .where(and(...conds))
      .returning({ id: userSessions.id });
    return rows.length;
  }
}
