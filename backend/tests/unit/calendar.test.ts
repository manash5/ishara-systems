import {
  addDays,
  localDate,
  startOfLocalDay,
  weekDays,
  weekStart,
  weekdayIndex,
} from "../../src/domain/calendar";

const KTM = "Asia/Kathmandu"; // UTC+05:45

describe("calendar", () => {
  test("localDate uses the learner's time zone (Kathmandu midnight is 18:15 UTC)", () => {
    expect(localDate(new Date("2026-11-30T18:14:00Z"), KTM)).toBe("2026-11-30");
    expect(localDate(new Date("2026-11-30T18:15:00Z"), KTM)).toBe("2026-12-01");
    expect(localDate(new Date("2026-11-30T23:00:00Z"), "UTC")).toBe("2026-11-30");
  });

  test("addDays crosses months and years", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });

  test("weeks start on Monday", () => {
    expect(weekdayIndex("2026-11-30")).toBe(0); // Monday
    expect(weekdayIndex("2026-12-06")).toBe(6); // Sunday
    expect(weekStart("2026-12-06")).toBe("2026-11-30");
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekDays("2026-12-02")).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  test("startOfLocalDay handles the +05:45 offset", () => {
    expect(startOfLocalDay("2026-11-30", KTM).toISOString()).toBe("2026-11-29T18:15:00.000Z");
    expect(startOfLocalDay("2026-11-30", "UTC").toISOString()).toBe("2026-11-30T00:00:00.000Z");
  });
});
