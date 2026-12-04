import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { dailyActivity, lessonCompletions, lessons, profiles, signs, units, userSessions } from "../src/models";
import { seedContent } from "../src/seed/seed-content";
import { seedCurriculum } from "../src/seed/seed-curriculum";
import { as, createTestUser, type TestUser } from "./helpers/auth";
import { fakeGateway } from "./helpers/fake-auth-gateway";
import { createTestDb, FakeStorage } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);
jest.mock("../src/services/auth/token-verifier", () => jest.requireActual("./helpers/auth").tokenVerifierModule);
jest.mock("../src/services/auth/auth.gateway", () => jest.requireActual("./helpers/fake-auth-gateway").authGatewayModule);

import app from "../src/app";

const ADMIN = "/api/v1/admin";
let test: Awaited<ReturnType<typeof createTestDb>>;
let contentDir: string;
let admin: TestUser;
let learner: TestUser;
const asAdmin = as(app, () => admin.header);
const asLearner = as(app, () => learner.header);

beforeAll(async () => {
  test = await createTestDb();
  state.db = test.db;
  contentDir = await mkdtemp(path.join(os.tmpdir(), "ishara-admin-"));
  for (const f of ["signs.json", "curriculum.json"]) {
    await writeFile(path.join(contentDir, f), await readFile(path.resolve(__dirname, "../content", f)));
  }
  await seedContent({ db: test.db, storage: new FakeStorage(), contentDir });
  await seedCurriculum({ db: test.db, contentDir });
});

afterAll(async () => {
  await rm(contentDir, { recursive: true, force: true });
  await test.close();
});

beforeEach(async () => {
  resetSigning();
  fakeGateway.reset();
  await test.db.delete(profiles);
  admin = await createTestUser({ role: "admin", email: "admin@ishara.test", displayName: "Admin" });
  learner = await createTestUser({ email: "asha@example.com", displayName: "Asha" });
});

describe("admin access", () => {
  // Every admin route (routes/admin/index.ts): 401 without a token, 403 for a learner, and nothing changes.
  const ID = "00000000-0000-4000-8000-000000000000";
  const ROUTES = [
    ["get", "/stats"],
    ["get", "/users"],
    ["get", `/users/${ID}`],
    ["patch", `/users/${ID}`],
    ["delete", `/users/${ID}`],
    ["delete", `/users/${ID}/sessions`],
    ["get", "/signs"],
    ["get", `/signs/${ID}`],
    ["patch", `/signs/${ID}`],
    ["get", "/curriculum"],
    ["patch", `/units/${ID}`],
    ["patch", `/lessons/${ID}`],
    ["get", `/lessons/${ID}/exercises`],
  ] as const;

  it.each(ROUTES)("%s %s: 401 without a token, 403 for a learner", async (method, p) => {
    expect((await request(app)[method](`${ADMIN}${p}`)).status).toBe(401);
    const res = await asLearner[method](`${ADMIN}${p}`).send({ role: "admin", disabled: true, title: "x" });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ success: false, message: "Admin access required" });
  });

  it("a learner can't promote themselves", async () => {
    await asLearner.patch(`${ADMIN}/users/${learner.id}`).send({ role: "admin" });
    const [row] = await test.db.select().from(profiles).where(eq(profiles.id, learner.id));
    expect(row.role).toBe("learner");
  });

  it("GET /me tells the portal the account is an admin", async () => {
    expect((await asAdmin.get("/api/v1/me")).body.data.role).toBe("admin");
  });
});

describe(`GET ${ADMIN}/stats`, () => {
  it("summarises learners, activity and content", async () => {
    const [lesson] = await test.db.select().from(lessons).limit(1);
    const today = new Date().toISOString().slice(0, 10);
    await test.db.insert(lessonCompletions).values({
      userId: learner.id,
      lessonId: lesson.id,
      clientEventId: "55555555-5555-4555-8555-555555555555",
      completedAt: new Date(),
      mistakes: 0,
      durationSeconds: 90,
      accuracy: 1,
      xpAwarded: 15,
      heartsLost: 0,
      streakExtended: true,
      streakDays: 1,
      heartsAfter: 5,
    });
    await test.db.insert(dailyActivity).values({ userId: learner.id, activityDate: today, xp: 15, lessonsCompleted: 1 });

    const res = await asAdmin.get(`${ADMIN}/stats`);

    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.learners).toMatchObject({ total: 2, admins: 1, suspended: 0, newLast7Days: 2, activeLast7Days: 1 });
    expect(d.liveSessions).toBe(2);
    expect(d.completions).toEqual({ last7Days: 1, last30Days: 1 });
    expect(d.daily).toHaveLength(30);
    expect(d.daily.at(-1)).toEqual({ day: today, xp: 15, lessons: 1, learners: 1 });
    expect(d.topLessons).toEqual([{ lessonId: lesson.id, title: lesson.title, completions: 1 }]);
    expect(d.signsByVerification.placeholder).toBe(49);
    expect(d.content.signs).toEqual({ total: 49, published: 49 });
  });
});

describe(`${ADMIN}/users`, () => {
  it("lists and searches users with pagination meta", async () => {
    const all = await asAdmin.get(`${ADMIN}/users`);
    expect(all.status).toBe(200);
    expect(all.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });

    const found = await asAdmin.get(`${ADMIN}/users?search=ASHA`);
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0]).toMatchObject({ email: "asha@example.com", role: "learner", suspended: false });

    const admins = await asAdmin.get(`${ADMIN}/users?role=admin`);
    expect(admins.body.data.map((u: { id: string }) => u.id)).toEqual([admin.id]);
    expect((await asAdmin.get(`${ADMIN}/users?status=banned`)).status).toBe(400);
  });

  it("shows a user's detail with live sessions; 404 for unknown", async () => {
    const res = await asAdmin.get(`${ADMIN}/users/${learner.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: learner.id, suspended: false, recentCompletions: [] });
    expect(res.body.data.sessions.map((s: { id: string }) => s.id)).toEqual([learner.sessionId]);
    expect((await asAdmin.get(`${ADMIN}/users/66666666-6666-4666-8666-666666666666`)).status).toBe(404);
  });

  it("suspending signs the user out everywhere and blocks them; restoring lets them sign in again", async () => {
    const res = await asAdmin.patch(`${ADMIN}/users/${learner.id}`).send({ disabled: true });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ suspended: true, sessions: [] });
    expect((await asLearner.get("/api/v1/me")).status).toBe(401);
    const lb = await asAdmin.get("/api/v1/leaderboard/weekly");
    expect(lb.body.data.entries.map((e: { userId: string }) => e.userId)).not.toContain(learner.id);

    const restored = await asAdmin.patch(`${ADMIN}/users/${learner.id}`).send({ disabled: false });
    expect(restored.body.data.suspended).toBe(false);
  });

  it("shows the streak the learner sees: 0 after a missed day", async () => {
    await test.db
      .update(profiles)
      .set({ currentStreak: 9, lastLessonDate: "2020-01-01" })
      .where(eq(profiles.id, learner.id));
    const detail = await asAdmin.get(`${ADMIN}/users/${learner.id}`);
    expect(detail.body.data.currentStreak).toBe(0);
    expect(detail.body.data.lastLessonDate).toBe("2020-01-01");
    const list = await asAdmin.get(`${ADMIN}/users?search=${encodeURIComponent(learner.email)}`);
    expect(list.body.data[0].currentStreak).toBe(0);
  });

  it("promotes a learner to admin", async () => {
    const res = await asAdmin.patch(`${ADMIN}/users/${learner.id}`).send({ role: "admin" });
    expect(res.body.data.role).toBe("admin");
    expect((await asLearner.get(`${ADMIN}/stats`)).status).toBe(200);
  });

  it("an admin can't demote, suspend or delete themselves", async () => {
    expect((await asAdmin.patch(`${ADMIN}/users/${admin.id}`).send({ role: "learner" })).status).toBe(422);
    expect((await asAdmin.patch(`${ADMIN}/users/${admin.id}`).send({ disabled: true })).status).toBe(422);
    expect((await asAdmin.delete(`${ADMIN}/users/${admin.id}`)).status).toBe(422);
    expect((await asAdmin.patch(`${ADMIN}/users/${learner.id}`).send({})).status).toBe(400);
  });

  it("force sign-out revokes every session", async () => {
    const res = await asAdmin.delete(`${ADMIN}/users/${learner.id}/sessions`);
    expect(res.body.data).toEqual({ revoked: 1 });
    expect((await asLearner.get("/api/v1/me")).status).toBe(401);
  });

  it("deletes a user and their data", async () => {
    const res = await asAdmin.delete(`${ADMIN}/users/${learner.id}`);
    expect(res.status).toBe(200);
    expect(fakeGateway.deleted).toEqual([learner.id]);
    expect(await test.db.select().from(profiles).where(eq(profiles.id, learner.id))).toHaveLength(0);
    expect(await test.db.select().from(userSessions).where(eq(userSessions.userId, learner.id))).toHaveLength(0);
  });
});

describe(`${ADMIN}/signs`, () => {
  it("lists every sign with filters and publishing fields", async () => {
    const res = await asAdmin.get(`${ADMIN}/signs?search=ka&limit=5`);
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ isPublished: true, verification: "placeholder", source: "nsl23" });
    expect(res.body.data.every((s: { slug: string; meaningEn: string }) => /ka/i.test(s.slug + s.meaningEn))).toBe(true);
  });

  it("edits text and refuses a verified status without a how-to", async () => {
    const [sign] = await test.db.select().from(signs).where(eq(signs.slug, "ka"));

    const refused = await asAdmin.patch(`${ADMIN}/signs/${sign.id}`).send({ verification: "checked_against_ndfn" });
    expect(refused.status).toBe(422);

    const res = await asAdmin
      .patch(`${ADMIN}/signs/${sign.id}`)
      .send({ meaningNe: "क", howTo: "Step one\nStep two", verification: "checked_against_ndfn" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ meaningNe: "क", howTo: "Step one\nStep two", verification: "checked_against_ndfn" });

    expect((await asAdmin.patch(`${ADMIN}/signs/${sign.id}`).send({ slug: "x" })).status).toBe(400);
    expect((await asAdmin.patch(`${ADMIN}/signs/77777777-7777-4777-8777-777777777777`).send({})).status).toBe(404);
  });

  it("unpublishing hides the sign from learners", async () => {
    const [sign] = await test.db.select().from(signs).where(eq(signs.slug, "ka"));
    await asAdmin.patch(`${ADMIN}/signs/${sign.id}`).send({ isPublished: false });
    expect((await asLearner.get("/api/v1/signs/ka")).status).toBe(404);
    await asAdmin.patch(`${ADMIN}/signs/${sign.id}`).send({ isPublished: true });
  });
});

describe(`${ADMIN}/curriculum`, () => {
  it("returns every unit and lesson, published or not", async () => {
    const [u] = await test.db.select().from(units).limit(1);
    await test.db.update(units).set({ isPublished: false }).where(eq(units.id, u.id));

    const res = await asAdmin.get(`${ADMIN}/curriculum`);

    expect(res.status).toBe(200);
    const total = (await test.db.select().from(units)).length;
    expect(res.body.data).toHaveLength(total);
    expect(res.body.data[0].lessons[0]).toHaveProperty("exerciseCount");
    await test.db.update(units).set({ isPublished: true }).where(eq(units.id, u.id));
  });

  it("edits units and lessons and lists a lesson's exercises", async () => {
    const [u] = await test.db.select().from(units).limit(1);
    const [l] = await test.db.select().from(lessons).where(eq(lessons.unitId, u.id)).limit(1);

    const unit = await asAdmin.patch(`${ADMIN}/units/${u.id}`).send({ subtitle: "" });
    expect(unit.body.data.subtitle).toBeNull();

    const lesson = await asAdmin.patch(`${ADMIN}/lessons/${l.id}`).send({ xpReward: 20, title: "Hello" });
    expect(lesson.body.data).toMatchObject({ xpReward: 20, title: "Hello" });
    expect((await asAdmin.patch(`${ADMIN}/lessons/${l.id}`).send({ xpReward: 1000 })).status).toBe(400);

    const ex = await asAdmin.get(`${ADMIN}/lessons/${l.id}/exercises`);
    expect(ex.status).toBe(200);
    expect(ex.body.data[0]).toMatchObject({ position: expect.any(Number), sign: { slug: expect.any(String) } });
    expect((await asAdmin.get(`${ADMIN}/lessons/88888888-8888-4888-8888-888888888888/exercises`)).status).toBe(404);
  });
});
