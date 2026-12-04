/**
 * The one learner every request acts for while AUTH_MODE=dev (local development only; refused in production).
 * Fixed id, so the demo's progress survives restarts and re-seeds.
 */
export const DEMO_LEARNER = {
  id: "00000000-0000-4000-8000-0000000d3e01",
  email: "demo@ishara.local",
  displayName: "Demo learner",
} as const;
