// XP, streak and completion-time rules (docs/game-rules.md). Pure: no DB, no Express.
import { addDays } from "./calendar";

export const PERFECT_LESSON_BONUS = 5;
/** Offline completions older than this are rejected (422). */
export const MAX_COMPLETION_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Allowed clock skew between the phone and the server. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Lesson reward + 5 bonus for zero mistakes. */
export function lessonXp(xpReward: number, mistakes: number): number {
  return xpReward + (mistakes === 0 ? PERFECT_LESSON_BONUS : 0);
}

/** 0–1 share of [exerciseCount] answered right first time, given [mistakes]. */
export function lessonAccuracy(exerciseCount: number, mistakes: number): number {
  if (exerciseCount <= 0) return 1;
  return Math.max(0, exerciseCount - mistakes) / exerciseCount;
}

export interface StreakState {
  currentStreak: number;
  longestStreak: number;
  /** Local day (YYYY-MM-DD) of the last lesson, or null if none yet. */
  lastLessonDate: string | null;
}

export interface StreakUpdate extends StreakState {
  /** True when this lesson started or extended the streak (the app shows Streak 27). */
  extended: boolean;
}

/**
 * The first completed lesson of a local day extends the streak if the last lesson day was yesterday,
 * otherwise restarts it at 1. Later lessons that day change nothing. An older offline completion
 * (before the last lesson day) never moves the streak backwards.
 */
export function applyStreak(state: StreakState, day: string): StreakUpdate {
  const { currentStreak, longestStreak, lastLessonDate } = state;
  if (lastLessonDate !== null && day <= lastLessonDate) {
    return { ...state, extended: false };
  }
  const next = lastLessonDate !== null && addDays(lastLessonDate, 1) === day ? currentStreak + 1 : 1;
  return {
    currentStreak: next,
    longestStreak: Math.max(longestStreak, next),
    lastLessonDate: day,
    extended: true,
  };
}

/**
 * The streak as the learner sees it on local day [today]: the stored streak while it is still alive (the last
 * lesson was today or yesterday), else 0 — a missed day breaks it at once, not at the next lesson. Stored values
 * only change on completion ([applyStreak]).
 */
export function effectiveStreak(state: Pick<StreakState, "currentStreak" | "lastLessonDate">, today: string): number {
  const { currentStreak, lastLessonDate } = state;
  if (lastLessonDate === null) return 0;
  return lastLessonDate === today || addDays(lastLessonDate, 1) === today ? currentStreak : 0;
}

/** Why a completion time can't be accepted, or null if it's fine. */
export function completionTimeProblem(completedAt: Date, now: Date): string | null {
  if (completedAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) return "completedAt is in the future";
  if (completedAt.getTime() < now.getTime() - MAX_COMPLETION_AGE_MS) return "completedAt is older than 7 days";
  return null;
}
