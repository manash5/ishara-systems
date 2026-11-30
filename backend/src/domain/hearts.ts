// Hearts (docs/game-rules.md): max 5; +1 every 4 h up to 5, computed lazily from heartsUpdatedAt.
// Pure: no DB, no Express.

export const MAX_HEARTS = 5;
export const HEART_REFILL_MS = 4 * 60 * 60 * 1000;

export interface HeartState {
  hearts: number;
  /** Start of the current refill period (only meaningful below max). */
  heartsUpdatedAt: Date;
}

export interface RefilledHearts extends HeartState {
  /** When the next heart arrives; null when full. */
  refillAt: Date | null;
}

/** [state] with every heart earned by [now] added. */
export function refillHearts(state: HeartState, now: Date): RefilledHearts {
  if (state.hearts >= MAX_HEARTS) {
    return { hearts: MAX_HEARTS, heartsUpdatedAt: state.heartsUpdatedAt, refillAt: null };
  }
  const elapsed = Math.max(0, now.getTime() - state.heartsUpdatedAt.getTime());
  const earned = Math.floor(elapsed / HEART_REFILL_MS);
  const hearts = Math.min(MAX_HEARTS, state.hearts + earned);
  if (hearts >= MAX_HEARTS) {
    return { hearts: MAX_HEARTS, heartsUpdatedAt: now, refillAt: null };
  }
  const heartsUpdatedAt = new Date(state.heartsUpdatedAt.getTime() + earned * HEART_REFILL_MS);
  return { hearts, heartsUpdatedAt, refillAt: new Date(heartsUpdatedAt.getTime() + HEART_REFILL_MS) };
}

/**
 * Hearts after losing [lost] (wrong non-camera answers) at [now]. Refills first; the refill clock
 * starts when the learner first drops below max.
 */
export function loseHearts(state: HeartState, lost: number, now: Date): RefilledHearts {
  const current = refillHearts(state, now);
  if (lost <= 0) return current;
  const hearts = Math.max(0, current.hearts - lost);
  const heartsUpdatedAt = current.hearts >= MAX_HEARTS ? now : current.heartsUpdatedAt;
  return { hearts, heartsUpdatedAt, refillAt: new Date(heartsUpdatedAt.getTime() + HEART_REFILL_MS) };
}
