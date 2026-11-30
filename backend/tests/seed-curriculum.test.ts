import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { lessonExercises, lessons, signs, units } from "../src/models";
import { seedContent } from "../src/seed/seed-content";
import { seedCurriculum } from "../src/seed/seed-curriculum";
import { createTestDb, FakeStorage } from "./helpers/seed-fixtures";

const realContent = path.resolve(__dirname, "../content");

describe("seedCurriculum", () => {
  let test: Awaited<ReturnType<typeof createTestDb>>;
  let dir: string;

  beforeEach(async () => {
    test = await createTestDb();
    // The real signs (no media needed: missing files just give null paths).
    dir = await mkdtemp(path.join(os.tmpdir(), "ishara-curriculum-"));
    await writeFile(path.join(dir, "signs.json"), await readFile(path.join(realContent, "signs.json")));
    await writeFile(path.join(dir, "curriculum.json"), await readFile(path.join(realContent, "curriculum.json")));
    await seedContent({ db: test.db, storage: new FakeStorage(), contentDir: dir });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await test.close();
  });

  it("loads every unit, lesson and exercise, linked to the signs", async () => {
    const result = await seedCurriculum({ db: test.db, contentDir: dir });

    expect(result).toMatchObject({ units: 8, lessons: 25, unpublishedLessons: 0 });
    expect(await test.db.select().from(units)).toHaveLength(8);
    expect(await test.db.select().from(lessons)).toHaveLength(25);
    expect(await test.db.select().from(lessonExercises)).toHaveLength(result.exercises);

    const [ka] = await test.db.select().from(signs).where(eq(signs.slug, "ka"));
    const kaExercises = await test.db.select().from(lessonExercises).where(eq(lessonExercises.signId, ka.id));
    expect(kaExercises.length).toBeGreaterThan(0);
  });

  it("is idempotent: seeding twice leaves the same rows", async () => {
    const first = await seedCurriculum({ db: test.db, contentDir: dir });
    const ids = (await test.db.select({ id: lessonExercises.id }).from(lessonExercises)).map((r) => r.id).sort();

    const second = await seedCurriculum({ db: test.db, contentDir: dir });

    expect(second).toEqual(first);
    const again = (await test.db.select({ id: lessonExercises.id }).from(lessonExercises)).map((r) => r.id).sort();
    expect(again).toEqual(ids);
    expect(await test.db.select().from(lessons)).toHaveLength(25);
  });

  it("a lesson removed from the file is unpublished, not deleted", async () => {
    await seedCurriculum({ db: test.db, contentDir: dir });
    const file = JSON.parse(await readFile(path.join(dir, "curriculum.json"), "utf8"));
    const removed = file.units[0].lessons.pop();
    await writeFile(path.join(dir, "curriculum.json"), JSON.stringify(file));

    const result = await seedCurriculum({ db: test.db, contentDir: dir });

    expect(result.unpublishedLessons).toBe(1);
    const [row] = await test.db.select().from(lessons).where(eq(lessons.id, removed.id));
    expect(row.isPublished).toBe(false);
  });

  it("an unknown sign slug fails before anything is written", async () => {
    const file = JSON.parse(await readFile(path.join(dir, "curriculum.json"), "utf8"));
    file.units[0].lessons[0].exercises[0].sign = "not_a_sign";
    await writeFile(path.join(dir, "curriculum.json"), JSON.stringify(file));

    await expect(seedCurriculum({ db: test.db, contentDir: dir })).rejects.toThrow(/not_a_sign/);
    expect(await test.db.select().from(units)).toHaveLength(0);
  });

  it("an invalid exercise payload is rejected by the schema", async () => {
    const file = JSON.parse(await readFile(path.join(dir, "curriculum.json"), "utf8"));
    const recognise = file.units[0].lessons[0].exercises.find((e: { type: string }) => e.type === "recognise");
    recognise.payload.answerIndex = 9;
    await writeFile(path.join(dir, "curriculum.json"), JSON.stringify(file));

    await expect(seedCurriculum({ db: test.db, contentDir: dir })).rejects.toThrow();
    expect(await test.db.select().from(lessons)).toHaveLength(0);
  });
});
