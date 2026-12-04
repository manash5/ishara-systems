import { UNIT_COLORS as COLORS } from "../types/curriculum.types";
import type { LETTER_GROUPS } from "../types/sign.types";

export type LetterGroupKey = (typeof LETTER_GROUPS)[number];

/** Unit colours cycle in this order along the roadmap. */
export const UNIT_COLORS = COLORS;

/**
 * The letter units, in teaching order: one per row of the Devanagari chart (the two short rows
 * य–व and श–ह share one unit). Changing a key changes the generated ids, so keep them stable.
 */
export const UNIT_PLAN: readonly { key: string; title: string; groups: readonly LetterGroupKey[] }[] = [
  { key: "vowels", title: "Vowels", groups: ["vowel"] },
  { key: "ka_varga", title: "क-वर्ग", groups: ["ka_varga"] },
  { key: "cha_varga", title: "च-वर्ग", groups: ["cha_varga"] },
  { key: "tta_varga", title: "ट-वर्ग", groups: ["tta_varga"] },
  { key: "ta_varga", title: "त-वर्ग", groups: ["ta_varga"] },
  { key: "pa_varga", title: "प-वर्ग", groups: ["pa_varga"] },
  { key: "ya_va_sha_ha", title: "य–व · श–ह", groups: ["ya_va", "sha_ha"] },
  { key: "conjuncts", title: "Conjuncts", groups: ["conjunct"] },
];

/**
 * A Balloon Pop camera checkpoint follows every [CHECKPOINT_EVERY] normal lessons (counted along the whole path,
 * reviews excluded) and uses the letters those lessons taught (docs/game-rules.md → Camera checkpoint).
 */
export const CHECKPOINT_EVERY = 3;
export const CHECKPOINT_TITLE = "Balloon Pop";
export const CHECKPOINT_XP = 20;
export const CHECKPOINT_MINUTES = 2;

/**
 * Shown under every "watch" exercise. About using the player only — never a description of the NSL
 * sign (those stay unverified placeholders until checked against the NDFN dictionary, CLAUDE.md).
 */
export const WATCH_TIP = "Watch the hand shape. Slow motion and the mirror button can help.";
