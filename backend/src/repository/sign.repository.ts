import { and, asc, count, eq, type SQL } from "drizzle-orm";
import { getDb, type Database } from "../database/db";
import { signs, type Sign } from "../models";
import type { SignCategory, SignKind } from "../types/sign.types";

export interface SignFilters {
  kind?: SignKind;
  category?: SignCategory;
}

/** Reads only published signs: unpublished content is never visible to the API. */
export interface ISignRepository {
  findPublished(page: number, limit: number, filters: SignFilters): Promise<{ data: Sign[]; total: number }>;
  findPublishedBySlug(slug: string): Promise<Sign | null>;
}

export class SignPgRepository implements ISignRepository {
  async findPublished(page: number, limit: number, filters: SignFilters, executor: Database = getDb()) {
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

  async findPublishedBySlug(slug: string, executor: Database = getDb()) {
    const [row] = await executor
      .select()
      .from(signs)
      .where(and(eq(signs.slug, slug), eq(signs.isPublished, true)))
      .limit(1);
    return row ?? null;
  }
}
