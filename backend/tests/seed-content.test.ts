import { asc, eq } from "drizzle-orm";
import { signs } from "../src/models";
import { seedContent } from "../src/seed/seed-content";
import { createContentDir, createTestDb, FakeStorage } from "./helpers/seed-fixtures";

type Db = Awaited<ReturnType<typeof createTestDb>>;
type Content = Awaited<ReturnType<typeof createContentDir>>;

const SLUGS = [
  { slug: "a", sortOrder: 1 },
  { slug: "aa", sortOrder: 2 },
  { slug: "ka", sortOrder: 3 },
];

describe("seedContent", () => {
  let test: Db;
  let content: Content;
  let storage: FakeStorage;

  beforeEach(async () => {
    test = await createTestDb();
    storage = new FakeStorage();
  });

  afterEach(async () => {
    await content?.cleanup();
    await test.close();
  });

  async function fillMedia(slugs = SLUGS) {
    for (const { slug } of slugs) {
      await content.writeMedia(slug, "animation", "webp", `anim-${slug}`);
      await content.writeMedia(slug, "poster", "webp", `poster-${slug}`);
      await content.writeMedia(slug, "video", "mp4", `video-${slug}`);
    }
  }

  const run = () => seedContent({ db: test.db, storage, contentDir: content.dir });

  it("seeding twice leaves exactly N rows and stores each object key once", async () => {
    content = await createContentDir(SLUGS);
    await fillMedia();

    await run();
    const stored = storage.objects.size;
    expect(stored).toBe(SLUGS.length * 3);
    const before = await test.db.select().from(signs).orderBy(asc(signs.sortOrder));

    await run();
    const after = await test.db.select().from(signs).orderBy(asc(signs.sortOrder));

    expect(after).toHaveLength(SLUGS.length);
    expect(storage.objects.size).toBe(stored); // nothing new stored
    expect(new Set(storage.objects.keys()).size).toBe(stored);
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id)); // rows updated in place
    expect(after.map((r) => r.animationPath)).toEqual(before.map((r) => r.animationPath));
    expect(after[0].animationPath).toMatch(/^signs\/a\/animation-[0-9a-f]{10}\.webp$/);
    expect(after[0].posterPath).toMatch(/^signs\/a\/poster-[0-9a-f]{10}\.webp$/);
    expect(after[0].videoPath).toMatch(/^signs\/a\/video-[0-9a-f]{10}\.mp4$/);
    expect(after[0].updatedAt.getTime()).toBeGreaterThanOrEqual(before[0].updatedAt.getTime());
    expect(after[0].createdAt.getTime()).toBe(before[0].createdAt.getTime());
  });

  it("a missing media file gives a null path", async () => {
    content = await createContentDir(SLUGS);
    await fillMedia();
    await content.writeMedia("zz", "animation", "webp", "x"); // unrelated folder is ignored
    const { rm } = await import("node:fs/promises");
    await rm(`${content.dir}/media/aa/poster.webp`);

    await run();

    const [aa] = await test.db.select().from(signs).where(eq(signs.slug, "aa"));
    expect(aa.posterPath).toBeNull();
    expect(aa.animationPath).not.toBeNull();
    expect(aa.videoPath).not.toBeNull();
  });

  it("a changed file gets a new key and the row follows it", async () => {
    content = await createContentDir(SLUGS);
    await fillMedia();
    await run();
    const [first] = await test.db.select().from(signs).where(eq(signs.slug, "ka"));

    await content.writeMedia("ka", "animation", "webp", "anim-ka-CHANGED");
    await run();
    const [second] = await test.db.select().from(signs).where(eq(signs.slug, "ka"));

    expect(second.animationPath).not.toBe(first.animationPath);
    expect(storage.objects.has(second.animationPath!)).toBe(true);
    expect(second.posterPath).toBe(first.posterPath); // untouched files keep their key
    expect(await test.db.select().from(signs)).toHaveLength(SLUGS.length);
  });

  it("invalid content (duplicate slug) fails before anything is written", async () => {
    content = await createContentDir(SLUGS, [
      { slug: "a", kind: "letter", category: "vowel", meaningEn: "dup", source: "nsl23" },
    ]);
    await fillMedia();

    await expect(run()).rejects.toThrow(/Duplicate slug/);

    expect(storage.attempts).toHaveLength(0);
    expect(await test.db.select().from(signs)).toHaveLength(0);
  });

  it("a storage error other than 'already exists' aborts and writes no rows", async () => {
    content = await createContentDir(SLUGS);
    await fillMedia();
    storage.failWith = { message: "Bucket not found", statusCode: "404" };

    await expect(run()).rejects.toThrow(/Bucket not found/);

    expect(await test.db.select().from(signs)).toHaveLength(0);
  });
});
