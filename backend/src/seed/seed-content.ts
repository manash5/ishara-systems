import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getTableColumns, sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { SignsContentFileDto, type SignContentDto } from "../dtos/sign-content.dto";
import { SIGN_BUCKET } from "../config/storage";
import type * as schema from "../models";
import { signs, type NewSign } from "../models";

// NOTE: no import of config/constant.ts or database/db.ts here — they read env / exit the process.
// The caller injects the db and storage so tests can use PGlite and a fake bucket.

export { SIGN_BUCKET };
export const CACHE_CONTROL = "31536000";

export type SeedDb = PgDatabase<any, typeof schema>;

export interface StorageUploadError {
  message: string;
  statusCode?: string | number;
  status?: number;
}

export interface StorageLike {
  from(bucket: string): {
    upload(
      key: string,
      body: Buffer,
      options: { contentType: string; upsert: boolean; cacheControl: string },
    ): PromiseLike<{ error: StorageUploadError | null }>;
  };
}

type MediaField = "animationPath" | "posterPath" | "videoPath";
type MediaPaths = Record<MediaField, string | null>;

const MEDIA_FILES: ReadonlyArray<{
  field: MediaField;
  name: string;
  ext: string;
  contentType: string;
}> = [
  { field: "animationPath", name: "animation", ext: "webp", contentType: "image/webp" },
  { field: "posterPath", name: "poster", ext: "webp", contentType: "image/webp" },
  { field: "videoPath", name: "video", ext: "mp4", contentType: "video/mp4" },
];

export interface SeedOptions {
  db: SeedDb;
  storage: StorageLike;
  /** Folder holding signs.json and media/<slug>/… (backend/content). */
  contentDir: string;
  bucket?: string;
  log?: (line: string) => void;
}

export interface SeedResult {
  seeded: number;
  keys: Record<string, MediaPaths>;
}

function isAlreadyExists(error: StorageUploadError): boolean {
  const code = String(error.statusCode ?? error.status ?? "");
  return code === "409" || /already exists|duplicate/i.test(error.message);
}

async function readIfExists(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export function contentKey(slug: string, name: string, ext: string, file: Buffer): string {
  const hash = createHash("sha256").update(file).digest("hex").slice(0, 10);
  return `signs/${slug}/${name}-${hash}.${ext}`;
}

const camelToSnake = (s: string) => s.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);

export async function seedContent(opts: SeedOptions): Promise<SeedResult> {
  const { db, storage, contentDir } = opts;
  const bucket = opts.bucket ?? SIGN_BUCKET;
  const log = opts.log ?? (() => {});

  // 1. Validate first, so invalid content fails before any upload or write.
  const raw = JSON.parse(await readFile(path.join(contentDir, "signs.json"), "utf8"));
  const content = SignsContentFileDto.parse(raw);

  // 2. Upload media (sequential) and collect the keys.
  const rows: NewSign[] = [];
  const result: SeedResult = { seeded: 0, keys: {} };
  for (const sign of content.signs) {
    const paths: MediaPaths = { animationPath: null, posterPath: null, videoPath: null };
    const marks: string[] = [];
    for (const media of MEDIA_FILES) {
      const label = media.name;
      const file = await readIfExists(path.join(contentDir, "media", sign.slug, `${media.name}.${media.ext}`));
      if (!file) {
        marks.push(`${label} ✗`);
        continue;
      }
      const key = contentKey(sign.slug, media.name, media.ext, file);
      const { error } = await storage
        .from(bucket)
        .upload(key, file, { contentType: media.contentType, upsert: false, cacheControl: CACHE_CONTROL });
      if (error && !isAlreadyExists(error)) {
        throw new Error(`Upload of ${key} failed: ${error.message}`);
      }
      paths[media.field] = key;
      marks.push(`${label} ✓`);
    }
    log(`${sign.slug.padEnd(4)} ${marks.join("  ")}`);
    result.keys[sign.slug] = paths;
    rows.push(toRow(sign, paths));
  }

  // 3. Upsert everything in one transaction (id, createdAt and slug are never overwritten).
  const { id: _id, createdAt: _created, slug: _slug, ...updatable } = getTableColumns(signs);
  const set = Object.fromEntries(
    Object.keys(updatable).map((k) => [k, sql.raw(`excluded."${camelToSnake(k)}"`)]),
  );
  await db.transaction(async (tx) => {
    if (rows.length === 0) return;
    await tx
      .insert(signs)
      .values(rows)
      .onConflictDoUpdate({ target: signs.slug, set: { ...set, updatedAt: new Date() } });
  });

  result.seeded = rows.length;
  log(`Seeded ${rows.length} signs`);
  return result;
}

function toRow(s: SignContentDto, paths: MediaPaths): NewSign {
  return {
    slug: s.slug,
    kind: s.kind,
    category: s.category,
    letterGroup: s.letterGroup ?? null,
    glyph: s.glyph ?? null,
    meaningEn: s.meaningEn,
    meaningNe: s.meaningNe ?? null,
    howTo: s.howTo ?? null,
    recognitionMethod: s.recognitionMethod ?? "none",
    recognitionKey: s.recognitionKey ?? null,
    source: s.source,
    attribution: s.attribution ?? null,
    verification: s.verification ?? "placeholder",
    sortOrder: s.sortOrder ?? 0,
    isPublished: s.isPublished ?? false,
    ...paths,
  };
}
