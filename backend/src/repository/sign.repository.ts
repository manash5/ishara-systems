import { and, asc, count, eq, ilike, or, type SQL } from "drizzle-orm";
import { getDb, type Executor } from "../database/db";
import { signs, type NewSign, type Sign } from "../models";
import type { SignCategory, SignKind, VerificationStatus } from "../types/sign.types";

export interface SignFilters {
  kind?: SignKind;
  category?: SignCategory;
}

export interface AdminSignFilters extends SignFilters {
  verification?: VerificationStatus;
  /** Slug or English meaning (case-insensitive substring). */
  search?: string;
}

/** Learner reads see only published signs; the admin methods see every sign. */
export interface ISignRepository {
  findPublished(page: number, limit: number, filters: SignFilters): Promise<{ data: Sign[]; total: number }>;
  findPublishedBySlug(slug: string): Promise<Sign | null>;
  findAll(page: number, limit: number, filters: AdminSignFilters): Promise<{ data: Sign[]; total: number }>;
  findById(id: string): Promise<Sign | null>;
  update(id: string, data: Partial<NewSign>): Promise<Sign | null>;
}

export class SignPgRepository implements ISignRepository {
  async findPublished(page: number, limit: number, filters: SignFilters, executor: Executor = getDb()) {
    const conds: SQL[] = [eq(signs.isPublished, true)];
    if (filters.kind) conds.push(eq(signs.kind, filters.kind));
    if (filters.category) conds.push(eq(signs.category, filters.category));
    const where = and(...conds);

    const [{ total }] = await executor.select({ total: count() }).from(signs).where(where);
    const data = await executor
      .select()
      .from(signs)
      .where(where)
      .orderBy(asc(signs.kind), asc(signs.sortOrder), asc(signs.slug))
      .limit(limit)
      .offset((page - 1) * limit);
    return { data, total };
  }

  async findPublishedBySlug(slug: string, executor: Executor = getDb()) {
    const [row] = await executor
      .select()
      .from(signs)
      .where(and(eq(signs.slug, slug), eq(signs.isPublished, true)))
      .limit(1);
    return row ?? null;
  }

  async findAll(page: number, limit: number, filters: AdminSignFilters, executor: Executor = getDb()) {
    const conds: SQL[] = [];
    if (filters.kind) conds.push(eq(signs.kind, filters.kind));
    if (filters.category) conds.push(eq(signs.category, filters.category));
    if (filters.verification) conds.push(eq(signs.verification, filters.verification));
    if (filters.search) {
      const like = `%${filters.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(or(ilike(signs.slug, like), ilike(signs.meaningEn, like))!);
    }
    const where = conds.length ? and(...conds) : undefined;

    const [{ total }] = await executor.select({ total: count() }).from(signs).where(where);
    const data = await executor
      .select()
      .from(signs)
      .where(where)
      .orderBy(asc(signs.kind), asc(signs.sortOrder), asc(signs.slug))
      .limit(limit)
      .offset((page - 1) * limit);
    return { data, total };
  }

  async findById(id: string, executor: Executor = getDb()) {
    const [row] = await executor.select().from(signs).where(eq(signs.id, id)).limit(1);
    return row ?? null;
  }

  async update(id: string, data: Partial<NewSign>, executor: Executor = getDb()) {
    const [row] = await executor
      .update(signs)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(signs.id, id))
      .returning();
    return row ?? null;
  }
}
