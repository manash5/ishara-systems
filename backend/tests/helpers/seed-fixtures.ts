import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../../src/models";
import type { StorageLike } from "../../src/seed/seed-content";

export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema, casing: "snake_case" });
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
  return { db, close: () => client.close() };
}

/** In-memory bucket: a repeated key answers like Supabase does (409 "already exists"). */
export class FakeStorage implements StorageLike {
  readonly objects = new Map<string, Buffer>();
  /** Every upload() call, including ones answered with 409. */
  readonly attempts: string[] = [];
  failWith: { message: string; statusCode?: string } | null = null;

  from() {
    return {
      upload: async (key: string, body: Buffer) => {
        this.attempts.push(key);
        if (this.failWith) return { error: this.failWith };
        if (this.objects.has(key)) {
          return { error: { message: "The resource already exists", statusCode: "409" } };
        }
        this.objects.set(key, body);
        return { error: null };
      },
    };
  }
}

export interface FixtureSign {
  slug: string;
  sortOrder: number;
}

export async function createContentDir(signs: FixtureSign[], extra?: Record<string, unknown>[]) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ishara-seed-"));
  const entries = [
    ...signs.map((s) => ({
      slug: s.slug,
      kind: "letter",
      category: "vowel",
      letterGroup: "vowel",
      glyph: "अ",
      meaningEn: s.slug,
      source: "nsl23",
      sortOrder: s.sortOrder,
      isPublished: true,
    })),
    ...(extra ?? []),
  ];
  await writeFile(path.join(dir, "signs.json"), JSON.stringify({ signs: entries }));
  return {
    dir,
    cleanup: () => rm(dir, { recursive: true, force: true }),
    async writeMedia(slug: string, name: string, ext: string, content: string) {
      await mkdir(path.join(dir, "media", slug), { recursive: true });
      await writeFile(path.join(dir, "media", slug, `${name}.${ext}`), content);
    },
  };
}
