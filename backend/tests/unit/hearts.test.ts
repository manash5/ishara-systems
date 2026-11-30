import { HEART_REFILL_MS, MAX_HEARTS, loseHearts, refillHearts } from "../../src/domain/hearts";

const t0 = new Date("2026-11-30T06:00:00Z");
const at = (hours: number) => new Date(t0.getTime() + hours * 60 * 60 * 1000);

describe("hearts", () => {
  test("full hearts stay full and have no refill time", () => {
    expect(refillHearts({ hearts: 5, heartsUpdatedAt: t0 }, at(10))).toMatchObject({
      hearts: MAX_HEARTS,
      refillAt: null,
    });
  });

  test("+1 heart every 4 hours, keeping the partial period", () => {
    const r = refillHearts({ hearts: 2, heartsUpdatedAt: t0 }, at(9));
    expect(r.hearts).toBe(4);
    expect(r.heartsUpdatedAt).toEqual(at(8));
    expect(r.refillAt).toEqual(at(12));
  });

  test("before 4 hours nothing is added", () => {
    const r = refillHearts({ hearts: 3, heartsUpdatedAt: t0 }, at(3.99));
    expect(r.hearts).toBe(3);
    expect(r.refillAt).toEqual(new Date(t0.getTime() + HEART_REFILL_MS));
  });

  test("never more than the max", () => {
    expect(refillHearts({ hearts: 0, heartsUpdatedAt: t0 }, at(100))).toMatchObject({
      hearts: MAX_HEARTS,
      refillAt: null,
    });
  });

  test("losing from full starts the refill clock now", () => {
    const r = loseHearts({ hearts: 5, heartsUpdatedAt: t0 }, 2, at(1));
    expect(r.hearts).toBe(3);
    expect(r.heartsUpdatedAt).toEqual(at(1));
    expect(r.refillAt).toEqual(at(5));
  });

  test("losing below full keeps the running clock and never goes below 0", () => {
    const r = loseHearts({ hearts: 2, heartsUpdatedAt: t0 }, 5, at(1));
    expect(r.hearts).toBe(0);
    expect(r.heartsUpdatedAt).toEqual(t0);
  });

  test("losing nothing is just a refill", () => {
    expect(loseHearts({ hearts: 2, heartsUpdatedAt: t0 }, 0, at(4)).hearts).toBe(3);
  });
});
