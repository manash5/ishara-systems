import { canOpen, lessonStates } from "../../src/domain/lesson-states";
import {
  applyStreak,
  completionTimeProblem,
  effectiveStreak,
  lessonAccuracy,
  lessonXp,
} from "../../src/domain/progress-rules";
import { isoWeekNumber } from "../../src/services/leaderboard.service";

describe("XP", () => {
  test("lesson reward + 5 only for a perfect lesson", () => {
    expect(lessonXp(10, 0)).toBe(15);
    expect(lessonXp(10, 1)).toBe(10);
  });

  test("accuracy is the share right first time, never negative", () => {
    expect(lessonAccuracy(10, 0)).toBe(1);
    expect(lessonAccuracy(10, 3)).toBeCloseTo(0.7);
    expect(lessonAccuracy(4, 9)).toBe(0);
    expect(lessonAccuracy(0, 0)).toBe(1);
  });
});

describe("streak", () => {
  const none = { currentStreak: 0, longestStreak: 0, lastLessonDate: null };

  test("the first lesson ever starts a 1-day streak", () => {
    expect(applyStreak(none, "2026-11-30")).toEqual({
      currentStreak: 1,
      longestStreak: 1,
      lastLessonDate: "2026-11-30",
      extended: true,
    });
  });

  test("a lesson the next day extends it; longest follows", () => {
    const s = applyStreak({ currentStreak: 4, longestStreak: 4, lastLessonDate: "2026-11-29" }, "2026-11-30");
    expect(s).toMatchObject({ currentStreak: 5, longestStreak: 5, extended: true });
  });

  test("a second lesson the same day changes nothing", () => {
    const s = applyStreak({ currentStreak: 5, longestStreak: 9, lastLessonDate: "2026-11-30" }, "2026-11-30");
    expect(s).toMatchObject({ currentStreak: 5, longestStreak: 9, lastLessonDate: "2026-11-30", extended: false });
  });

  test("a missed day restarts at 1 but keeps the longest", () => {
    const s = applyStreak({ currentStreak: 5, longestStreak: 9, lastLessonDate: "2026-11-27" }, "2026-11-30");
    expect(s).toMatchObject({ currentStreak: 1, longestStreak: 9, extended: true });
  });

  test("an older offline completion never moves the streak backwards", () => {
    const s = applyStreak({ currentStreak: 3, longestStreak: 3, lastLessonDate: "2026-11-30" }, "2026-11-28");
    expect(s).toMatchObject({ currentStreak: 3, lastLessonDate: "2026-11-30", extended: false });
  });
});

describe("effective streak (what the learner sees today)", () => {
  const s = (lastLessonDate: string | null) => ({ currentStreak: 7, lastLessonDate });
  test("a lesson today or yesterday keeps the streak", () => {
    expect(effectiveStreak(s("2026-12-04"), "2026-12-04")).toBe(7);
    expect(effectiveStreak(s("2026-12-03"), "2026-12-04")).toBe(7);
  });
  test("a missed day breaks it to 0", () => {
    expect(effectiveStreak(s("2026-12-02"), "2026-12-04")).toBe(0);
    expect(effectiveStreak(s("2026-11-01"), "2026-12-04")).toBe(0);
  });
  test("across a month and a year boundary", () => {
    expect(effectiveStreak(s("2026-11-30"), "2026-12-01")).toBe(7);
    expect(effectiveStreak(s("2026-12-31"), "2027-01-01")).toBe(7);
    expect(effectiveStreak(s("2026-12-30"), "2027-01-01")).toBe(0);
  });
  test("never practised is 0", () => {
    expect(effectiveStreak(s(null), "2026-12-04")).toBe(0);
  });
});

describe("completion time", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  test("accepts now, a few minutes of clock skew, and up to 7 days ago", () => {
    expect(completionTimeProblem(now, now)).toBeNull();
    expect(completionTimeProblem(new Date("2026-11-30T12:04:00Z"), now)).toBeNull();
    expect(completionTimeProblem(new Date("2026-11-23T12:01:00Z"), now)).toBeNull();
  });
  test("rejects the future and older than 7 days", () => {
    expect(completionTimeProblem(new Date("2026-11-30T13:00:00Z"), now)).toMatch(/future/);
    expect(completionTimeProblem(new Date("2026-11-23T11:00:00Z"), now)).toMatch(/7 days/);
  });
});

describe("lesson states", () => {
  test("completed stay completed, the first open one is current, the rest locked", () => {
    const states = lessonStates(["a", "b", "c", "d"], new Set(["a"]));
    expect([...states.values()]).toEqual(["completed", "current", "locked", "locked"]);
    expect(canOpen(states.get("a"))).toBe(true);
    expect(canOpen(states.get("b"))).toBe(true);
    expect(canOpen(states.get("c"))).toBe(false);
  });

  test("a lesson completed out of order (offline sync) still counts", () => {
    const states = lessonStates(["a", "b", "c"], new Set(["a", "c"]));
    expect([...states.values()]).toEqual(["completed", "current", "completed"]);
  });

  test("everything completed: no current lesson", () => {
    expect([...lessonStates(["a"], new Set(["a"])).values()]).toEqual(["completed"]);
  });
});

describe("ISO week number", () => {
  test.each([
    ["2026-11-30", 49],
    ["2026-01-01", 1],
    ["2027-01-01", 53], // Friday → week 53 of 2026
    ["2024-12-30", 1], // Monday → week 1 of 2025
  ])("%s → week %i", (date, week) => {
    expect(isoWeekNumber(date)).toBe(week);
  });
});
