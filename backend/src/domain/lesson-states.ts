// Which lessons a learner can open (Learn path). Pure: no DB, no Express.

export type LessonState = "locked" | "available" | "current" | "completed";

/**
 * Lessons unlock in order: completed ones stay completed, the first not-yet-completed lesson is
 * "current", and the rest are "locked". [orderedLessonIds] runs across all units, first to last.
 */
export function lessonStates(orderedLessonIds: readonly string[], completed: ReadonlySet<string>): Map<string, LessonState> {
  const states = new Map<string, LessonState>();
  let currentFound = false;
  for (const id of orderedLessonIds) {
    if (completed.has(id)) {
      states.set(id, "completed");
    } else if (!currentFound) {
      states.set(id, "current");
      currentFound = true;
    } else {
      states.set(id, "locked");
    }
  }
  return states;
}

/** A lesson can be opened when it's completed (practice again) or current. */
export function canOpen(state: LessonState | undefined): boolean {
  return state === "completed" || state === "current" || state === "available";
}
