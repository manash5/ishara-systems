import request from "supertest";
import { DEMO_LEARNER } from "../src/config/demo-learner";
import { addDays, localDate } from "../src/domain/calendar";
import { eq } from "drizzle-orm";
import { dailyActivity, profiles, userSessions, xpEvents } from "../src/models";
import { as, createTestUser, type TestUser } from "./helpers/auth";
import { fakeGateway } from "./helpers/fake-auth-gateway";
import { createTestDb } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);
jest.mock("../src/services/auth/token-verifier", () => jest.requireActual("./helpers/auth").tokenVerifierModule);
jest.mock("../src/services/auth/auth.gateway", () => jest.requireActual("./helpers/fake-auth-gateway").authGatewayModule);

import app from "../src/app";

let demo: TestUser;
const learner = as(app, () => demo.header);

const API = "/api/v1/me";
let test: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  test = await createTestDb();
  state.db = test.db;
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  resetSigning();
  await test.db.delete(xpEvents);
  await test.db.delete(dailyActivity);
  await test.db.delete(profiles);
  fakeGateway.reset();
  demo = await createTestUser({ id: DEMO_LEARNER.id, email: DEMO_LEARNER.email, displayName: DEMO_LEARNER.displayName });
});

describe(`GET ${API}`, () => {
  it("returns 401 without a token, with a bad token, and for a revoked session", async () => {
    expect((await request(app).get(API)).status).toBe(401);
    expect((await request(app).get(API).set({ Authorization: "Bearer nope" })).status).toBe(401);
    await test.db.update(userSessions).set({ revokedAt: new Date() }).where(eq(userSessions.id, demo.sessionId));
    const res = await learner.get(API);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, code: "SESSION_ENDED" });
  });

  it("returns 403 ACCOUNT_SUSPENDED for a suspended account", async () => {
    await test.db.update(profiles).set({ disabledAt: new Date() }).where(eq(profiles.id, demo.id));
    const res = await learner.get(API);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_SUSPENDED");
  });

  it("returns the signed-in learner in the contract shape", async () => {
    const res = await learner.get(API);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 200, success: true, message: "Profile fetched successfully" });
    expect(res.body.data).toMatchObject({
      id: DEMO_LEARNER.id,
      email: DEMO_LEARNER.email,
      displayName: DEMO_LEARNER.displayName,
      avatarUrl: null,
      role: "learner",
      onboardingDone: false,
      dailyGoalMinutes: 10,
      dominantHand: "right",
      timezone: "Asia/Kathmandu",
    });
    expect(Object.keys(res.body.data.stats).sort()).toEqual(
      [
        "totalXp",
        "weeklyXp",
        "streakDays",
        "longestStreakDays",
        "streakActiveToday",
        "lastStreakDate",
        "hearts",
        "maxHearts",
        "heartsRefillAt",
        "signsLearned",
        "cameraAccuracy",
        "weekStart",
        "weekXp",
        "todayIndex",
      ].sort(),
    );
    expect(res.body.data.stats).toMatchObject({ totalXp: 0, hearts: 5, maxHearts: 5, heartsRefillAt: null });
    expect(res.body.data.stats.weekXp).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(await test.db.select().from(profiles)).toHaveLength(1);
  });

  it("weekXp and weeklyXp come from this week's daily activity", async () => {
    await learner.get(API);
    const { body } = await learner.get(API);
    const { weekStart, todayIndex } = body.data.stats as { weekStart: string; todayIndex: number };
    const day = (i: number) => {
      const d = new Date(`${weekStart}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    };
    // Another day of this week (today may itself be Monday).
    const other = todayIndex === 0 ? 1 : 0;
    await test.db.insert(dailyActivity).values([
      { userId: DEMO_LEARNER.id, activityDate: day(other), xp: 15, lessonsCompleted: 1 },
      { userId: DEMO_LEARNER.id, activityDate: day(todayIndex), xp: 25, lessonsCompleted: 2 },
      { userId: DEMO_LEARNER.id, activityDate: day(-1), xp: 99, lessonsCompleted: 5 }, // last week
    ]);

    const res = await learner.get(API);

    const expected = [0, 0, 0, 0, 0, 0, 0];
    expected[other] += 15;
    expected[todayIndex] += 25;
    expect(res.body.data.stats.weekXp).toEqual(expected);
    expect(res.body.data.stats.weeklyXp).toBe(40);
  });

  it("a missed day shows the streak as 0 at once; yesterday or today keeps it", async () => {
    await learner.get(API);
    const today = localDate(new Date(), "Asia/Kathmandu");
    const setLast = (lastLessonDate: string | null) =>
      test.db.update(profiles).set({ currentStreak: 12, longestStreak: 20, lastLessonDate });
    const stats = async () => (await learner.get(API)).body.data.stats;

    await setLast(today);
    expect(await stats()).toMatchObject({ streakDays: 12, streakActiveToday: true, lastStreakDate: today });

    await setLast(addDays(today, -1));
    expect(await stats()).toMatchObject({ streakDays: 12, streakActiveToday: false });

    await setLast(addDays(today, -2));
    expect(await stats()).toMatchObject({
      streakDays: 0,
      longestStreakDays: 20,
      streakActiveToday: false,
      lastStreakDate: addDays(today, -2),
    });

    await setLast(null);
    expect(await stats()).toMatchObject({ streakDays: 0, lastStreakDate: null });
  });

  it("refills hearts lazily and reports the next refill", async () => {
    await learner.get(API);
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000);
    await test.db.update(profiles).set({ hearts: 2, heartsUpdatedAt: fiveHoursAgo });

    const res = await learner.get(API);

    expect(res.body.data.stats.hearts).toBe(3);
    expect(new Date(res.body.data.stats.heartsRefillAt).getTime()).toBeGreaterThan(Date.now());
  });
});

describe(`PUT ${API}`, () => {
  it("updates only the fields sent", async () => {
    const res = await learner.put(API).send({ displayName: " Manash ", dominantHand: "left" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Profile updated");
    expect(res.body.data).toMatchObject({ displayName: "Manash", dominantHand: "left", dailyGoalMinutes: 10 });
  });

  it.each([
    [{ dailyGoalMinutes: 7 }],
    [{ dominantHand: "both" }],
    [{ timezone: "Mars/Olympus" }],
    [{ displayName: "" }],
    [{ email: "x@y.z" }],
  ])("returns 400 for %j", async (body) => {
    const res = await learner.put(API).send(body);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 400, success: false });
  });

  it("an empty body changes nothing", async () => {
    const res = await learner.put(API).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.displayName).toBe(DEMO_LEARNER.displayName);
  });
});

describe(`POST ${API}/onboarding`, () => {
  it("saves the answers and marks onboarding done", async () => {
    const res = await learner
      .post(`${API}/onboarding`)
      .send({ dailyGoalMinutes: 15, dominantHand: "left", timezone: "Asia/Kathmandu" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Onboarding saved");
    expect(res.body.data).toMatchObject({ onboardingDone: true, dailyGoalMinutes: 15, dominantHand: "left" });
  });

  it("requires all three fields", async () => {
    const res = await learner.post(`${API}/onboarding`).send({ dailyGoalMinutes: 15 });
    expect(res.status).toBe(400);
  });
});

describe(`DELETE ${API}`, () => {
  it("deletes the Supabase user and the profile; progress and sessions cascade", async () => {
    await test.db.insert(xpEvents).values({ userId: demo.id, amount: 15, source: "lesson", earnedAt: new Date() });

    const res = await learner.delete(API);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 200, success: true, message: "Account deleted", data: null });
    expect(fakeGateway.deleted).toEqual([demo.id]);
    expect(await test.db.select().from(profiles)).toHaveLength(0);
    expect(await test.db.select().from(xpEvents)).toHaveLength(0);
    expect(await test.db.select().from(userSessions)).toHaveLength(0);
    expect((await learner.get(API)).status).toBe(401);
  });
});

describe(`${API}/sessions`, () => {
  it("lists live devices and marks this one", async () => {
    await test.db.insert(userSessions).values([
      { id: "11111111-1111-4111-8111-111111111111", userId: demo.id, deviceLabel: "Old phone" },
      { id: "22222222-2222-4222-8222-222222222222", userId: demo.id, deviceLabel: "Gone", revokedAt: new Date() },
    ]);
    const other = await createTestUser();

    const res = await learner.get(`${API}/sessions`);

    expect(res.status).toBe(200);
    const ids = res.body.data.map((s: { id: string }) => s.id).sort();
    expect(ids).toEqual([demo.sessionId, "11111111-1111-4111-8111-111111111111"].sort());
    expect(res.body.data.find((s: { current: boolean }) => s.current).id).toBe(demo.sessionId);
    expect(ids).not.toContain(other.sessionId);
  });

  it("signs one device out; another learner's session is a 404", async () => {
    const otherDevice = "11111111-1111-4111-8111-111111111111";
    await test.db.insert(userSessions).values({ id: otherDevice, userId: demo.id, deviceLabel: "Old phone" });
    const stranger = await createTestUser();

    expect((await learner.delete(`${API}/sessions/${stranger.sessionId}`)).status).toBe(404);
    expect((await learner.delete(`${API}/sessions/nope`)).status).toBe(400);
    const res = await learner.delete(`${API}/sessions/${otherDevice}`);

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Device signed out");
    const [row] = await test.db.select().from(userSessions).where(eq(userSessions.id, otherDevice));
    expect(row.revokedAt).not.toBeNull();
    expect((await request(app).get(API).set({ Authorization: `Bearer test-token:${demo.id}:${otherDevice}` })).status).toBe(401);
    expect((await learner.get(API)).status).toBe(200);
  });

  it("revoke-others keeps only this device", async () => {
    await test.db.insert(userSessions).values([
      { id: "11111111-1111-4111-8111-111111111111", userId: demo.id, deviceLabel: "A" },
      { id: "33333333-3333-4333-8333-333333333333", userId: demo.id, deviceLabel: "B" },
    ]);

    const res = await learner.post(`${API}/sessions/revoke-others`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ revoked: 2 });
    const live = (await learner.get(`${API}/sessions`)).body.data;
    expect(live.map((s: { id: string }) => s.id)).toEqual([demo.sessionId]);
  });
});
