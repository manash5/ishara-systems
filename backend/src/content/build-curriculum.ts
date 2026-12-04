import type { CurriculumFileDto, ExerciseContentDto, LessonContentDto, UnitContentDto } from "../dtos/curriculum-content.dto";
import type { SignContentDto } from "../dtos/sign-content.dto";
import { BALLOON_POP } from "../types/curriculum.types";
import {
  CHECKPOINT_EVERY,
  CHECKPOINT_MINUTES,
  CHECKPOINT_TITLE,
  CHECKPOINT_XP,
  UNIT_COLORS,
  UNIT_PLAN,
  WATCH_TIP,
  type LetterGroupKey,
} from "./curriculum-plan";
import { uuidV5 } from "../utils/uuid-v5";

// Builds backend/content/curriculum.json from signs.json, so lessons always match the published letters.
// Deterministic: ids are UUID v5 of stable names and every shuffle uses a seeded RNG.

const NEW_PER_LESSON = 4;
const REVIEW_RECOGNISE = 8;
const REVIEW_PICK = 4;

/** Small seeded PRNG (mulberry32) so the generated file never changes between runs. */
function rng(seedText: string): () => number {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Splits [items] into ceil(n / max) chunks whose sizes differ by at most one. */
export function balancedChunks<T>(items: readonly T[], max: number): T[][] {
  if (items.length === 0) return [];
  const k = Math.ceil(items.length / max);
  const base = Math.floor(items.length / k);
  const extra = items.length % k;
  const chunks: T[][] = [];
  let i = 0;
  for (let c = 0; c < k; c++) {
    const size = base + (c < extra ? 1 : 0);
    chunks.push(items.slice(i, i + size));
    i += size;
  }
  return chunks;
}

/** What a learner reads for a letter: the glyph and its romanisation, e.g. "क  ka". */
export function letterLabel(s: Pick<SignContentDto, "glyph" | "meaningEn">): string {
  return s.glyph ? `${s.glyph}  ${s.meaningEn}` : s.meaningEn;
}

/**
 * Three distractors for [answer]: the lesson's other letters first, then earlier letters of the
 * unit, then earlier units (similar shapes are better practice), picked with [random].
 */
function distractors(
  answer: SignContentDto,
  tiers: SignContentDto[][],
  random: () => number,
  count = 3,
): SignContentDto[] {
  const picked: SignContentDto[] = [];
  for (const tier of tiers) {
    const candidates = shuffle(
      tier.filter((s) => s.slug !== answer.slug && !picked.some((p) => p.slug === s.slug)),
      random,
    );
    picked.push(...candidates.slice(0, count - picked.length));
    if (picked.length === count) break;
  }
  if (picked.length < count) throw new Error(`Not enough letters for distractors of ${answer.slug}`);
  return picked;
}

class LessonBuilder {
  private readonly exercises: ExerciseContentDto[] = [];

  constructor(
    private readonly lessonKey: string,
    readonly random: () => number,
  ) {}

  private add(type: ExerciseContentDto["type"], sign: string, payload: Record<string, unknown>) {
    const position = this.exercises.length + 1;
    this.exercises.push({ id: uuidV5(`exercise:${this.lessonKey}:${position}`), type, sign, payload });
  }

  watch(s: SignContentDto) {
    this.add("watch", s.slug, { title: letterLabel(s), description: null, tip: WATCH_TIP, verified: false });
  }

  recognise(s: SignContentDto, others: SignContentDto[]) {
    const options = shuffle([s, ...others], this.random);
    this.add("recognise", s.slug, {
      options: options.map(letterLabel),
      optionSlugs: options.map((o) => o.slug),
      answerIndex: options.findIndex((o) => o.slug === s.slug),
    });
  }

  pickSign(s: SignContentDto, others: SignContentDto[]) {
    const options = shuffle([s, ...others], this.random);
    this.add("pick_sign", s.slug, {
      meaning: letterLabel(s),
      optionSlugs: options.map((o) => o.slug),
      answerIndex: options.findIndex((o) => o.slug === s.slug),
    });
  }

  /** The camera checkpoint: balloons carry [letters]; the fallback recognises the first of them. */
  balloonPop(letters: SignContentDto[], tiers: SignContentDto[][]) {
    const [answer] = letters;
    const options = shuffle([answer, ...distractors(answer, tiers, this.random)], this.random);
    this.add("balloon_pop", answer.slug, {
      optionSlugs: letters.map((s) => s.slug),
      durationSeconds: BALLOON_POP.durationSeconds,
      maxEscapes: BALLOON_POP.maxEscapes,
      passPops: BALLOON_POP.passPops,
      fallback: {
        options: options.map(letterLabel),
        optionSlugs: options.map((o) => o.slug),
        answerIndex: options.findIndex((o) => o.slug === answer.slug),
      },
    });
  }

  matchPairs(group: SignContentDto[]) {
    const order = shuffle(
      group.map((_, i) => i),
      this.random,
    );
    this.add("match_pairs", group[0].slug, {
      words: group.map(letterLabel),
      optionSlugs: group.map((s) => s.slug),
      videoOrder: order,
    });
  }

  build(): ExerciseContentDto[] {
    return this.exercises;
  }
}

export function buildCurriculum(allSigns: readonly SignContentDto[]): CurriculumFileDto {
  const letters = allSigns
    .filter((s) => s.kind === "letter" && s.isPublished !== false)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  const units: UnitContentDto[] = [];
  const learned: SignContentDto[] = []; // letters taught in earlier units
  let normalLessons = 0; // along the whole path, for the checkpoints
  let sinceCheckpoint: SignContentDto[] = []; // letters taught since the last checkpoint

  UNIT_PLAN.forEach((plan, ui) => {
    const unitLetters = letters.filter((s) => plan.groups.includes(s.letterGroup as LetterGroupKey));
    if (unitLetters.length === 0) return;

    const lessons: LessonContentDto[] = [];
    const taughtInUnit: SignContentDto[] = [];

    balancedChunks(unitLetters, NEW_PER_LESSON).forEach((chunk, li) => {
      const key = `${plan.key}:${li + 1}`;
      const b = new LessonBuilder(key, rng(key));
      // Distractors also from upcoming unit letters when the very first lesson has too few.
      const tiers = [chunk, taughtInUnit, [...learned].reverse(), unitLetters];
      for (const s of chunk) b.watch(s);
      for (const s of shuffle(chunk, b.random)) b.recognise(s, distractors(s, tiers, b.random));
      for (const s of shuffle(chunk, b.random)) b.pickSign(s, distractors(s, tiers, b.random));
      if (chunk.length >= 2) b.matchPairs(shuffle(chunk, b.random).slice(0, 3));
      lessons.push({
        id: uuidV5(`lesson:${key}`),
        position: lessons.length + 1,
        title: chunk.map((s) => s.glyph ?? s.meaningEn).join(" "),
        kind: "lesson",
        xpReward: 10,
        minutes: 5,
        exercises: b.build(),
      });
      taughtInUnit.push(...chunk);

      normalLessons++;
      sinceCheckpoint.push(...chunk);
      if (normalLessons % CHECKPOINT_EVERY === 0) {
        const n = normalLessons / CHECKPOINT_EVERY;
        const cpKey = `${plan.key}:checkpoint:${n}`;
        const cp = new LessonBuilder(cpKey, rng(cpKey));
        const letters = shuffle(sinceCheckpoint, cp.random).slice(0, BALLOON_POP.maxLetters);
        cp.balloonPop(letters, [sinceCheckpoint, taughtInUnit, [...learned].reverse()]);
        lessons.push({
          id: uuidV5(`lesson:${cpKey}`),
          position: lessons.length + 1,
          title: CHECKPOINT_TITLE,
          kind: "checkpoint",
          xpReward: CHECKPOINT_XP,
          minutes: CHECKPOINT_MINUTES,
          exercises: cp.build(),
        });
        sinceCheckpoint = [];
      }
    });

    // Review (at most 14 steps): up to 8 letters to recognise, up to 4 to pick, and up to 2 match-pairs.
    const reviewKey = `${plan.key}:review`;
    const r = new LessonBuilder(reviewKey, rng(reviewKey));
    const tiers = [unitLetters, [...learned].reverse()];
    for (const s of shuffle(unitLetters, r.random).slice(0, REVIEW_RECOGNISE)) {
      r.recognise(s, distractors(s, tiers, r.random));
    }
    for (const s of shuffle(unitLetters, r.random).slice(0, REVIEW_PICK)) {
      r.pickSign(s, distractors(s, tiers, r.random));
    }
    for (const group of balancedChunks(shuffle(unitLetters, r.random), 3).slice(0, 2)) {
      if (group.length >= 2) r.matchPairs(group);
    }
    lessons.push({
      id: uuidV5(`lesson:${reviewKey}`),
      position: lessons.length + 1,
      title: `Review: ${plan.title}`,
      kind: "review",
      xpReward: 10,
      minutes: 5,
      exercises: r.build(),
    });

    units.push({
      id: uuidV5(`unit:${plan.key}`),
      position: units.length + 1,
      title: plan.title,
      subtitle: unitLetters.map((s) => s.glyph ?? s.meaningEn).join(" "),
      color: UNIT_COLORS[ui % UNIT_COLORS.length],
      published: true,
      lessons,
    });
    learned.push(...unitLetters);
  });

  return { units };
}
