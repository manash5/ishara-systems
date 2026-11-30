import request from "supertest";
import { DEMO_LEARNER } from "../src/config/demo-learner";
import { dailyActivity, profiles, xpEvents } from "../src/models";
import { createTestDb } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);

import app from "../src/app";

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
});

describe(`GET ${API} (dev learner)`, () => {
  it("creates the demo learner on first use and returns the contract shape", async () => {
    const res = await request(app).get(API);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 200, success: true, message: "Profile fetched successfully" });
    expect(res.body.data).toMatchObject({
      id: DEMO_LEARNER.id,
      email: DEMO_LEARNER.email,
      displayName: DEMO_LEARNER.displayName,
      avatarUrl: null,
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
        "streakFreezes",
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

  it("is idempotent: a second request reuses the same profile", async () => {
    await request(app).get(API);
    await request(app).get(API);
    expect(await test.db.select().from(profiles)).toHaveLength(1);
  });

  it("weekXp and weeklyXp come from this week's daily activity", async () => {
    await request(app).get(API);
    const { body } = await request(app).get(API);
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

    const res = await request(app).get(API);

    const expected = [0, 0, 0, 0, 0, 0, 0];
    expected[other] += 15;
    expected[todayIndex] += 25;
    expect(res.body.data.stats.weekXp).toEqual(expected);
    expect(res.body.data.stats.weeklyXp).toBe(40);
  });

  it("refills hearts lazily and reports the next refill", async () => {
    await request(app).get(API);
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000);
    await test.db.update(profiles).set({ hearts: 2, heartsUpdatedAt: fiveHoursAgo });

    const res = await request(app).get(API);

    expect(res.body.data.stats.hearts).toBe(3);
    expect(new Date(res.body.data.stats.heartsRefillAt).getTime()).toBeGreaterThan(Date.now());
  });
});

describe(`PUT ${API}`, () => {
  it("updates only the fields sent", async () => {
    const res = await request(app).put(API).send({ displayName: " Manash ", dominantHand: "left" });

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
    const res = await request(app).put(API).send(body);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 400, success: false });
  });

  it("an empty body changes nothing", async () => {
    const res = await request(app).put(API).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.displayName).toBe(DEMO_LEARNER.displayName);
  });
});

describe(`POST ${API}/onboarding`, () => {
  it("saves the answers and marks onboarding done", async () => {
    const res = await request(app)
      .post(`${API}/onboarding`)
      .send({ dailyGoalMinutes: 15, dominantHand: "left", timezone: "Asia/Kathmandu" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Onboarding saved");
    expect(res.body.data).toMatchObject({ onboardingDone: true, dailyGoalMinutes: 15, dominantHand: "left" });
  });

  it("requires all three fields", async () => {
    const res = await request(app).post(`${API}/onboarding`).send({ dailyGoalMinutes: 15 });
    expect(res.status).toBe(400);
  });
});

describe(`DELETE ${API} (dev: resets the demo learner)`, () => {
  it("clears progress and onboarding but keeps the demo profile", async () => {
    await request(app)
      .post(`${API}/onboarding`)
      .send({ dailyGoalMinutes: 15, dominantHand: "right", timezone: "Asia/Kathmandu" });
    await test.db.update(profiles).set({ totalXp: 120, currentStreak: 3, hearts: 1 });
    await test.db.insert(xpEvents).values({
      userId: DEMO_LEARNER.id,
      amount: 15,
      source: "lesson",
      earnedAt: new Date(),
    });

    const res = await request(app).delete(API);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 200, success: true, message: "Account deleted", data: null });
    expect(await test.db.select().from(xpEvents)).toHaveLength(0);
    const me = await request(app).get(API);
    expect(me.body.data).toMatchObject({ onboardingDone: false });
    expect(me.body.data.stats).toMatchObject({ totalXp: 0, streakDays: 0, hearts: 5 });
  });
});
