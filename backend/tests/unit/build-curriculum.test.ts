import { readFileSync } from "node:fs";
import path from "node:path";
import { balancedChunks, buildCurriculum } from "../../src/content/build-curriculum";
import { uuidV5 } from "../../src/utils/uuid-v5";
import { CurriculumFileDto, referencedSlugs } from "../../src/dtos/curriculum-content.dto";
import { SignsContentFileDto } from "../../src/dtos/sign-content.dto";

const contentDir = path.resolve(__dirname, "../../content");
const signs = SignsContentFileDto.parse(JSON.parse(readFileSync(path.join(contentDir, "signs.json"), "utf8"))).signs;
const letters = signs.filter((s) => s.kind === "letter");

describe("balancedChunks", () => {
  test.each([
    [13, [4, 3, 3, 3]],
    [5, [3, 2]],
    [8, [4, 4]],
    [3, [3]],
    [4, [4]],
  ])("%i items → %j", (n, sizes) => {
    const items = Array.from({ length: n }, (_, i) => i);
    const chunks = balancedChunks(items, 4);
    expect(chunks.map((c) => c.length)).toEqual(sizes);
    expect(chunks.flat()).toEqual(items);
  });
});

describe("buildCurriculum (from the real signs.json)", () => {
  const curriculum = CurriculumFileDto.parse(buildCurriculum(signs));
  const allLessons = curriculum.units.flatMap((u) => u.lessons);

  test("is valid against the curriculum schema", () => {
    expect(curriculum.units.length).toBe(8);
  });

  test("teaches every one of the 49 letters exactly once as new (watch), in chart order", () => {
    const taught = allLessons.flatMap((l) => l.exercises.filter((e) => e.type === "watch").map((e) => e.sign));
    expect(taught).toHaveLength(49);
    expect(new Set(taught).size).toBe(49);
    expect(taught).toEqual([...letters].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).map((s) => s.slug));
  });

  test("units follow the chart: Vowels first, Conjuncts last, each ending in a review", () => {
    const kinds = new Set(["lesson", "checkpoint"]);
    expect(curriculum.units.map((u) => u.title)).toEqual([
      "Vowels",
      "क-वर्ग",
      "च-वर्ग",
      "ट-वर्ग",
      "त-वर्ग",
      "प-वर्ग",
      "य–व · श–ह",
      "Conjuncts",
    ]);
    for (const u of curriculum.units) {
      expect(u.lessons.at(-1)!.kind).toBe("review");
      expect(u.lessons.slice(0, -1).every((l) => kinds.has(l.kind))).toBe(true);
      expect(u.lessons.map((l) => l.position)).toEqual(u.lessons.map((_, i) => i + 1));
    }
  });

  test("a Balloon Pop checkpoint follows every 3rd lesson, with the letters those 3 lessons taught", () => {
    let since: string[] = [];
    let normal = 0;
    let checkpoints = 0;
    for (const l of allLessons) {
      if (l.kind === "lesson") {
        normal++;
        since.push(...l.exercises.filter((e) => e.type === "watch").map((e) => e.sign));
      } else if (l.kind === "checkpoint") {
        checkpoints++;
        expect(normal % 3).toBe(0);
        expect(l).toMatchObject({ title: "Balloon Pop", xpReward: 20, minutes: 2 });
        expect(l.exercises).toHaveLength(1);
        const [e] = l.exercises;
        const p = e.payload as { optionSlugs: string[]; passPops: number; fallback: { optionSlugs: string[]; answerIndex: number } };
        expect(e.type).toBe("balloon_pop");
        expect([...p.optionSlugs].sort()).toEqual([...since].sort());
        expect(p.optionSlugs.length).toBeGreaterThanOrEqual(3);
        expect(p.fallback.optionSlugs[p.fallback.answerIndex]).toBe(e.sign);
        expect(p.optionSlugs).toContain(e.sign);
        since = [];
      }
    }
    expect(checkpoints).toBe(Math.floor(normal / 3));
  });

  test("lesson ids don't depend on the checkpoints (completions stay linked)", () => {
    const vowels1 = allLessons.find((l) => l.title === "अ आ इ ई")!;
    expect(vowels1.id).toBe(uuidV5("lesson:vowels:1"));
  });

  test("lessons teach at most 4 new letters and have at most 14 steps", () => {
    for (const l of allLessons) {
      expect(l.exercises.filter((e) => e.type === "watch").length).toBeLessThanOrEqual(4);
      expect(l.exercises.length).toBeLessThanOrEqual(14);
    }
  });

  test("every answer is the tested sign, and options are distinct letters", () => {
    for (const e of allLessons.flatMap((l) => l.exercises)) {
      const p = e.payload as { optionSlugs?: string[]; answerIndex?: number };
      if (e.type === "recognise" || e.type === "pick_sign") {
        expect(p.optionSlugs![p.answerIndex!]).toBe(e.sign);
        expect(new Set(p.optionSlugs).size).toBe(p.optionSlugs!.length);
      }
    }
  });

  test("a lesson only tests letters already taught (in that lesson or earlier)", () => {
    const taught = new Set<string>();
    for (const l of allLessons) {
      l.exercises.filter((e) => e.type === "watch").forEach((e) => taught.add(e.sign));
      for (const e of l.exercises) {
        expect(taught.has(e.sign)).toBe(true);
      }
    }
  });

  test("references only real signs", () => {
    const slugs = new Set(signs.map((s) => s.slug));
    for (const s of referencedSlugs(curriculum)) expect(slugs.has(s)).toBe(true);
  });

  test("never invents NSL sign descriptions", () => {
    for (const e of allLessons.flatMap((l) => l.exercises).filter((x) => x.type === "watch")) {
      expect(e.payload).toMatchObject({ description: null, verified: false });
    }
  });

  test("is deterministic (ids and shuffles never change between runs)", () => {
    expect(buildCurriculum(signs)).toEqual(buildCurriculum(signs));
  });

  test("the committed content/curriculum.json is up to date", () => {
    const committed = JSON.parse(readFileSync(path.join(contentDir, "curriculum.json"), "utf8"));
    expect(committed).toEqual(JSON.parse(JSON.stringify(curriculum)));
  });
});
