import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { DEMO_LEARNER } from "../src/config/demo-learner";
import { dailyActivity, lessonCompletions, profiles, signs, xpEvents } from "../src/models";
import { seedContent } from "../src/seed/seed-content";
import { seedCurriculum } from "../src/seed/seed-curriculum";
import { as, createTestUser, type TestUser } from "./helpers/auth";
import { createTestDb, FakeStorage } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);
jest.mock("../src/services/auth/token-verifier", () => jest.requireActual("./helpers/auth").tokenVerifierModule);
jest.mock("../src/services/auth/auth.gateway", () => jest.requireActual("./helpers/fake-auth-gateway").authGatewayModule);

import app from "../src/app";

let demo: TestUser;
const learner = as(app, () => demo.header);

const realContent = path.resolve(__dirname, "../content");
let test: Awaited<ReturnType<typeof createTestDb>>;
let contentDir: string;

interface Stop {
  id: string;
  state: string;
  type: string;
  lesson: { id: string; state: string; signCount: number } | null;
}
interface Unit {
  title: string;
  learnedCount: number;
  totalCount: number;
  stops: Stop[];
}

beforeAll(async () => {
  test = await createTestDb();
  state.db = test.db;
  contentDir = await mkdtemp(path.join(os.tmpdir(), "ishara-learning-"));
  for (const f of ["signs.json", "curriculum.json"]) {
    await writeFile(path.join(contentDir, f), await readFile(path.join(realContent, f)));
  }
  await seedContent({ db: test.db, storage: new FakeStorage(), contentDir });
  await seedCurriculum({ db: test.db, contentDir });
  // Give every sign media keys so the responses carry signed URLs.
  for (const s of await test.db.select().from(signs)) {
    await test.db
      .update(signs)
      .set({
        animationPath: `signs/${s.slug}/animation-0000000000.webp`,
        posterPath: `signs/${s.slug}/poster-0000000000.webp`,
        videoPath: `signs/${s.slug}/video-0000000000.mp4`,
      })
      .where(eq(signs.id, s.id));
  }
});

afterAll(async () => {
  await rm(contentDir, { recursive: true, force: true });
  await test.close();
});

beforeEach(async () => {
  resetSigning();
  await test.db.delete(lessonCompletions);
  await test.db.delete(xpEvents);
  await test.db.delete(dailyActivity);
  await test.db.delete(profiles);
  demo = await createTestUser({ id: DEMO_LEARNER.id, email: DEMO_LEARNER.email, displayName: DEMO_LEARNER.displayName });
});

async function path0(): Promise<Unit[]> {
  const res = await learner.get("/api/v1/path");
  expect(res.status).toBe(200);
  return res.body.data.units;
}

const complete = (lessonId: string, body: Record<string, unknown> = {}) =>
  learner
    .post(`/api/v1/lessons/${lessonId}/complete`)
    .send({
      clientEventId: randomUUID(),
      mistakes: 0,
      durationSeconds: 120,
      completedAt: new Date().toISOString(),
      ...body,
    });

describe("GET /api/v1/path", () => {
  it("lists the 8 letter units in chart order; only the first lesson is open", async () => {
    const units = await path0();

    expect(units.map((u) => u.title)).toEqual([
      "Vowels",
      "क-वर्ग",
      "च-वर्ग",
      "ट-वर्ग",
      "त-वर्ग",
      "प-वर्ग",
      "य–व · श–ह",
      "Conjuncts",
    ]);
    expect(units.reduce((n, u) => n + u.totalCount, 0)).toBe(49);
    const stops = units.flatMap((u) => u.stops);
    expect(stops).toHaveLength(30);
    // A checkpoint after every 3 lessons; it counts its balloon letters.
    const checkpoint = units[0].stops[3];
    expect(checkpoint).toMatchObject({ type: "checkpoint", title: "Balloon Pop", state: "locked" });
    expect(checkpoint.lesson!.signCount).toBe(10);
    expect(stops[0].state).toBe("current");
    expect(stops.slice(1).every((s) => s.state === "locked")).toBe(true);
    expect(stops[0].lesson).toMatchObject({ signCount: 4, state: "current" });
    expect(units[0].stops.at(-1)!.type).toBe("review");
    // A review counts the signs it practises (not 0).
    expect(units[0].stops.at(-1)!.lesson!.signCount).toBeGreaterThan(0);
  });
});

describe("GET /api/v1/lessons/:id", () => {
  it("returns the exercises with slugs and every sign they show, signed in one call", async () => {
    const first = (await path0())[0].stops[0];
    resetSigning();

    const res = await learner.get(`/api/v1/lessons/${first.id}`);

    expect(res.status).toBe(200);
    const { lesson, exercises, signs: lessonSigns } = res.body.data;
    expect(lesson).toMatchObject({ id: first.id, state: "current", kind: "lesson" });
    expect(exercises.map((e: { type: string }) => e.type)).toEqual(
      expect.arrayContaining(["watch", "recognise", "pickSign", "matchPairs"]),
    );
    const watch = exercises.find((e: { type: string }) => e.type === "watch");
    expect(watch).toMatchObject({ signSlug: "a", title: "अ  a", description: null, verified: false });

    // Every slug any exercise mentions is in `signs`, with its signed animation.
    const slugs = new Set<string>(lessonSigns.map((s: { slug: string }) => s.slug));
    for (const e of exercises) {
      expect(slugs.has(e.signSlug)).toBe(true);
      for (const s of e.optionSlugs ?? []) expect(slugs.has(s)).toBe(true);
    }
    expect(lessonSigns[0].animationUrl).toMatch(/^https:\/\/signed\.test\/signs\//);
    expect(state.createSignedUrls).toHaveBeenCalledTimes(1);

    const pick = exercises.find((e: { type: string }) => e.type === "pickSign");
    expect(pick.optionSlugs[pick.answerIndex]).toBe(pick.signSlug);
    expect(pick.optionCount).toBe(pick.optionSlugs.length);
  });

  it("after 3 lessons the Balloon Pop checkpoint opens with its letters, methods and a recognise fallback", async () => {
    const stops = (await path0())[0].stops;
    for (const stop of stops.slice(0, 3)) expect((await complete(stop.id)).status).toBe(200);
    const checkpoint = (await path0())[0].stops[3];
    expect(checkpoint).toMatchObject({ type: "checkpoint", state: "current" });

    const res = await learner.get(`/api/v1/lessons/${checkpoint.id}`);

    expect(res.status).toBe(200);
    const { lesson, exercises, signs: lessonSigns } = res.body.data;
    expect(lesson).toMatchObject({ kind: "checkpoint", title: "Balloon Pop", signCount: 10 });
    expect(exercises).toHaveLength(1);
    const [game] = exercises;
    expect(game).toMatchObject({ type: "balloonPop", durationSeconds: 60, maxEscapes: 3, passPops: 8 });
    expect(game.letters).toHaveLength(10);
    const aa = game.letters.find((l: { slug: string }) => l.slug === "aa");
    expect(aa).toEqual({ slug: "aa", glyph: "आ", method: "dtw" });
    expect(game.letters.find((l: { slug: string }) => l.slug === "a")).toMatchObject({ method: "classifier" });
    expect(game.fallback).toMatchObject({ type: "recognise", signId: game.signId, signSlug: game.signSlug });
    expect(game.fallback.optionSlugs[game.fallback.answerIndex]).toBe(game.signSlug);
    // Every balloon and fallback letter has its media in `signs`.
    const slugs = new Set<string>(lessonSigns.map((s: { slug: string }) => s.slug));
    for (const l of game.letters) expect(slugs.has(l.slug)).toBe(true);
    for (const s of game.fallback.optionSlugs) expect(slugs.has(s)).toBe(true);

    // Completing it teaches no new signs but still awards its XP.
    const done = await complete(checkpoint.id);
    expect(done.body.data).toMatchObject({ newSignCount: 0, xpEarned: 25 });
  });

  it("a locked lesson is 404, an unknown one too, a malformed id is 400", async () => {
    const locked = (await path0())[0].stops[1];
    expect((await learner.get(`/api/v1/lessons/${locked.id}`)).status).toBe(404);
    expect((await learner.get(`/api/v1/lessons/${randomUUID()}`)).status).toBe(404);
    expect((await learner.get(`/api/v1/lessons/nope`)).status).toBe(400);
  });
});

describe("POST /api/v1/lessons/:id/complete", () => {
  it("awards XP (+5 perfect), starts the streak, records the day and unlocks the next lesson", async () => {
    const [first, second] = (await path0())[0].stops;
    const clientEventId = randomUUID();

    const res = await complete(first.id, { clientEventId });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Lesson completed");
    expect(res.body.data).toMatchObject({
      lessonId: first.id,
      clientEventId,
      xpEarned: 15,
      accuracy: 1,
      durationSeconds: 120,
      newSignCount: 4,
      streakExtended: true,
      streakDays: 1,
      hearts: 5,
    });
    expect(res.body.data.signs.map((s: { slug: string }) => s.slug)).toEqual(["a", "aa", "i", "ii"]);

    const me = (await learner.get("/api/v1/me")).body.data;
    expect(me.stats).toMatchObject({ totalXp: 15, weeklyXp: 15, streakDays: 1, signsLearned: 4 });

    const units = await path0();
    expect(units[0].stops[0].state).toBe("completed");
    expect(units[0].stops[1].id).toBe(second.id);
    expect(units[0].stops[1].state).toBe("current");
    expect(units[0].learnedCount).toBe(4);
  });

  it("mistakes cost hearts and the perfect bonus; accuracy drops", async () => {
    const first = (await path0())[0].stops[0];

    const res = await complete(first.id, { mistakes: 2 });

    expect(res.body.data).toMatchObject({ xpEarned: 10, hearts: 3 });
    expect(res.body.data.accuracy).toBeLessThan(1);
    const me = (await learner.get("/api/v1/me")).body.data;
    expect(me.stats.hearts).toBe(3);
    expect(me.stats.heartsRefillAt).not.toBeNull();
  });

  it("is idempotent on clientEventId: the replay returns the same result and awards nothing", async () => {
    const first = (await path0())[0].stops[0];
    const clientEventId = randomUUID();

    const a = await complete(first.id, { clientEventId });
    const b = await complete(first.id, { clientEventId });

    expect(b.status).toBe(200);
    expect(b.body.message).toBe("Already recorded");
    expect(b.body.data.xpEarned).toBe(a.body.data.xpEarned);
    expect(await test.db.select().from(lessonCompletions)).toHaveLength(1);
    expect(await test.db.select().from(xpEvents)).toHaveLength(1);
    const me = (await learner.get("/api/v1/me")).body.data;
    expect(me.stats.totalXp).toBe(15);
  });

  it("a second lesson the same day doesn't extend the streak again", async () => {
    const [first, second] = (await path0())[0].stops;
    await complete(first.id);
    const res = await complete(second.id);
    expect(res.body.data).toMatchObject({ streakExtended: false, streakDays: 1 });
    const [day] = await test.db.select().from(dailyActivity);
    expect(day).toMatchObject({ xp: 30, lessonsCompleted: 2 });
  });

  it.each([
    [{ completedAt: new Date(Date.now() + 3_600_000).toISOString() }, 422],
    [{ completedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() }, 422],
    [{ mistakes: -1 }, 400],
    [{ clientEventId: "x" }, 400],
  ])("rejects %j with %i", async (body, status) => {
    const first = (await path0())[0].stops[0];
    const res = await complete(first.id, body);
    expect(res.status).toBe(status);
    expect(res.body.success).toBe(false);
    expect(await test.db.select().from(lessonCompletions)).toHaveLength(0);
  });

  it("an unknown lesson is 404", async () => {
    await path0();
    expect((await complete(randomUUID())).status).toBe(404);
  });
});

describe("POST /api/v1/progress/sync", () => {
  it("applies queued completions oldest first; a repeat is a duplicate; a bad one is rejected", async () => {
    const [first, second] = (await path0())[0].stops;
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const e1 = randomUUID();
    const e2 = randomUUID();
    const e3 = randomUUID();

    const res = await learner
      .post("/api/v1/progress/sync")
      .send({
        events: [
          { clientEventId: e1, type: "lessonComplete", lessonId: first.id, mistakes: 0, durationSeconds: 90, completedAt: yesterday },
          { clientEventId: e1, type: "lessonComplete", lessonId: first.id, mistakes: 0, durationSeconds: 90, completedAt: yesterday },
          { clientEventId: e2, type: "lessonComplete", lessonId: randomUUID(), mistakes: 0, durationSeconds: 90, completedAt: yesterday },
          { clientEventId: e3, type: "lessonComplete", lessonId: second.id, mistakes: 1, durationSeconds: 90, completedAt: new Date().toISOString() },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Synced");
    const results = res.body.data.results;
    expect(results.map((r: { status: string }) => r.status)).toEqual(["applied", "duplicate", "rejected", "applied"]);
    expect(results[2]).toMatchObject({ clientEventId: e2, message: "Lesson not found", result: null });
    // Yesterday then today: a 2-day streak, each XP counted on its own day.
    expect(results[3].result).toMatchObject({ streakDays: 2, streakExtended: true });
    expect(await test.db.select().from(dailyActivity)).toHaveLength(2);
  });

  it("rejects more than 50 events", async () => {
    const events = Array.from({ length: 51 }, () => ({
      clientEventId: randomUUID(),
      type: "lessonComplete",
      lessonId: randomUUID(),
      mistakes: 0,
      durationSeconds: 1,
      completedAt: new Date().toISOString(),
    }));
    expect((await learner.post("/api/v1/progress/sync").send({ events })).status).toBe(400);
  });
});

describe("GET /api/v1/leaderboard/weekly", () => {
  it("ranks real learners by this week's XP; the caller is marked", async () => {
    const first = (await path0())[0].stops[0];
    await complete(first.id);

    const res = await learner.get("/api/v1/leaderboard/weekly");

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      leagueName: "Bronze",
      nextLeagueName: "Silver",
      learnerCount: 1,
      promotionCount: 1,
      xpToPromotion: 0,
    });
    expect(res.body.data.entries).toEqual([
      { rank: 1, userId: DEMO_LEARNER.id, displayName: DEMO_LEARNER.displayName, avatarUrl: null, xp: 15, isMe: true },
    ]);
    expect(new Date(res.body.data.endsAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("only real profiles appear (no invented learners)", async () => {
    await path0();
    await test.db.insert(profiles).values({ id: randomUUID(), email: "b@x.test", displayName: "Other learner" });
    const res = await learner.get("/api/v1/leaderboard/weekly?limit=1");
    expect(res.body.data.learnerCount).toBe(2);
    expect(res.body.data.entries.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.entries.some((e: { isMe: boolean }) => e.isMe)).toBe(true);
  });
});

describe("GET /api/v1/me/learned-signs", () => {
  it("returns 401 without a token", async () => {
    expect((await request(app).get("/api/v1/me/learned-signs")).status).toBe(401);
  });

  it("is empty for a new learner", async () => {
    const res = await learner.get("/api/v1/me/learned-signs");

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Learned signs fetched successfully");
    expect(res.body.data).toEqual({ slugs: [] });
  });

  it("lists the signs a completed lesson teaches, not its answer options", async () => {
    const [first] = (await path0())[0].stops;
    await complete(first.id);

    const res = await learner.get("/api/v1/me/learned-signs");

    expect(res.status).toBe(200);
    expect(res.body.data.slugs).toEqual(["a", "aa", "i", "ii"]);
    const me = (await learner.get("/api/v1/me")).body.data;
    expect(res.body.data.slugs).toHaveLength(me.stats.signsLearned);
  });
});
