import { getDb, type Executor } from "../database/db";
import { localDate } from "../domain/calendar";
import { loseHearts } from "../domain/hearts";
import { canOpen, lessonStates, type LessonState } from "../domain/lesson-states";
import {
  applyStreak,
  completionTimeProblem,
  lessonAccuracy,
  lessonXp,
} from "../domain/progress-rules";
import type { CompleteLessonDto, SyncProgressDto } from "../dtos/learning.dto";
import { HttpException } from "../exceptions/http-exception";
import type { Lesson, LessonCompletion, LessonExercise, Sign } from "../models";
import { type ICompletionRepository, CompletionPgRepository } from "../repository/completion.repository";
import {
  type ICurriculumRepository,
  type OutlineLesson,
  CurriculumPgRepository,
} from "../repository/curriculum.repository";
import { type IProfileRepository, ProfilePgRepository } from "../repository/profile.repository";
import type {
  ExerciseResponse,
  LessonResponse,
  LessonResultResponse,
  LessonSummaryResponse,
  PathResponse,
  SyncResultResponse,
} from "../types/learning.types";
import type { SignResponse } from "../types/sign.types";
import { MediaService } from "./media.service";
import { toSignResponse } from "./sign.service";

/** Runs [work] in one transaction (the pool's, or a test's). */
export type TransactionRunner = <T>(work: (tx: Executor) => Promise<T>) => Promise<T>;
const pgTransaction: TransactionRunner = (work) => getDb().transaction((tx) => work(tx));

const mediaKeys = (s: Sign) => [s.animationPath, s.posterPath, s.videoPath];

export class LessonService {
  constructor(
    private readonly curriculum: ICurriculumRepository = new CurriculumPgRepository(),
    private readonly completions: ICompletionRepository = new CompletionPgRepository(),
    private readonly profiles: IProfileRepository = new ProfilePgRepository(),
    private readonly media: MediaService = new MediaService(),
    private readonly transaction: TransactionRunner = pgTransaction,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  // ── GET /path ────────────────────────────────────────────────────────────

  async getPath(userId: string): Promise<PathResponse> {
    const outline = await this.curriculum.publishedOutline();
    const completed = await this.completions.completedLessonIds(userId);
    const states = lessonStates(
      outline.flatMap((u) => u.lessons.map((l) => l.id)),
      completed,
    );
    return {
      units: outline.map((u, i) => ({
        id: u.id,
        number: i + 1,
        title: u.title,
        color: u.color,
        learnedCount: u.lessons.filter((l) => completed.has(l.id)).reduce((n, l) => n + l.newSignCount, 0),
        totalCount: u.lessons.reduce((n, l) => n + l.newSignCount, 0),
        stops: u.lessons.map((l) => {
          const summary = toSummary(l, states.get(l.id) ?? "locked");
          return { id: l.id, type: l.kind, state: summary.state, title: l.title, lesson: summary };
        }),
      })),
    };
  }

  // ── GET /lessons/:id ─────────────────────────────────────────────────────

  async getLesson(userId: string, lessonId: string): Promise<LessonResponse> {
    const outline = await this.curriculum.publishedOutline();
    const lesson = outline.flatMap((u) => u.lessons).find((l) => l.id === lessonId);
    if (!lesson) throw new HttpException(404, "Lesson not found");
    const completed = await this.completions.completedLessonIds(userId);
    const state = lessonStates(
      outline.flatMap((u) => u.lessons.map((l) => l.id)),
      completed,
    ).get(lessonId);
    // A locked lesson is hidden (contract: 404).
    if (!canOpen(state)) throw new HttpException(404, "Lesson not found");

    const exercises = await this.curriculum.exercises(lessonId);
    const slugs = optionSlugsOf(exercises);
    const byId = new Map((await this.curriculum.signsByIds([...new Set(exercises.map((e) => e.signId))])).map((s) => [s.id, s]));
    for (const s of byId.values()) slugs.add(s.slug);
    const signs = await this.curriculum.signsBySlugs([...slugs]);
    const bySlug = new Map(signs.map((s) => [s.slug, s]));

    return {
      lesson: toSummary(lesson, state!),
      exercises: exercises.map((e) => toExerciseResponse(e, byId.get(e.signId)!, bySlug)),
      signs: await this.signed(signs),
    };
  }

  // ── POST /lessons/:id/complete ───────────────────────────────────────────

  /** Records a completion once per clientEventId; a replay returns the stored result. */
  async complete(
    userId: string,
    lessonId: string,
    dto: CompleteLessonDto,
  ): Promise<{ result: LessonResultResponse; replay: boolean }> {
    const lesson = await this.curriculum.findPublishedLesson(lessonId);
    if (!lesson) throw new HttpException(404, "Lesson not found");

    const existing = await this.completions.findByClientEventId(dto.clientEventId);
    if (existing) return { result: await this.replayOf(existing, userId, lessonId), replay: true };

    const now = this.clock();
    const problem = completionTimeProblem(dto.completedAt, now);
    if (problem) throw new HttpException(422, problem);

    const exerciseCount = (await this.curriculum.exercises(lessonId)).length;
    const outcome = await this.transaction(async (tx) => {
      const profile = await this.profiles.findById(userId, tx);
      if (!profile) throw new HttpException(404, "Profile not found");

      const xp = lessonXp(lesson.xpReward, dto.mistakes);
      const day = localDate(dto.completedAt, profile.timezone);
      const streak = applyStreak(
        {
          currentStreak: profile.currentStreak,
          longestStreak: profile.longestStreak,
          lastLessonDate: profile.lastLessonDate,
        },
        day,
      );
      const hearts = loseHearts({ hearts: profile.hearts, heartsUpdatedAt: profile.heartsUpdatedAt }, dto.mistakes, now);

      const inserted = await this.completions.insertIfNew(
        {
          userId,
          lessonId,
          clientEventId: dto.clientEventId,
          completedAt: dto.completedAt,
          mistakes: dto.mistakes,
          durationSeconds: dto.durationSeconds,
          accuracy: lessonAccuracy(exerciseCount, dto.mistakes),
          xpAwarded: xp,
          heartsLost: dto.mistakes,
          streakExtended: streak.extended,
          streakDays: streak.currentStreak,
          heartsAfter: hearts.hearts,
        },
        tx,
      );
      // Lost a race with the same clientEventId: nothing written, return the stored result.
      if (!inserted) return null;

      await this.completions.addXpEvent(userId, xp, lessonId, dto.completedAt, tx);
      await this.completions.addDailyActivity(userId, day, xp, tx);
      await this.profiles.update(
        userId,
        {
          totalXp: profile.totalXp + xp,
          currentStreak: streak.currentStreak,
          longestStreak: streak.longestStreak,
          lastLessonDate: streak.lastLessonDate,
          hearts: hearts.hearts,
          heartsUpdatedAt: hearts.heartsUpdatedAt,
        },
        tx,
      );
      return inserted;
    });

    if (!outcome) {
      const stored = await this.completions.findByClientEventId(dto.clientEventId);
      return { result: await this.replayOf(stored!, userId, lessonId), replay: true };
    }
    return { result: await this.resultOf(outcome, lesson), replay: false };
  }

  // ── POST /progress/sync ──────────────────────────────────────────────────

  /** Applies queued completions oldest first; a bad event is rejected, never retried. */
  async sync(userId: string, dto: SyncProgressDto): Promise<SyncResultResponse[]> {
    const results: SyncResultResponse[] = [];
    for (const e of dto.events) {
      try {
        const { result, replay } = await this.complete(userId, e.lessonId, e);
        results.push({ clientEventId: e.clientEventId, status: replay ? "duplicate" : "applied", message: null, result });
      } catch (err) {
        if (err instanceof HttpException && err.status < 500) {
          results.push({ clientEventId: e.clientEventId, status: "rejected", message: err.message, result: null });
        } else {
          throw err;
        }
      }
    }
    return results;
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private async replayOf(c: LessonCompletion, userId: string, lessonId: string) {
    // Another learner's event id, or the same id for a different lesson, is a conflict.
    if (c.userId !== userId || c.lessonId !== lessonId) {
      throw new HttpException(409, "clientEventId was already used for another completion");
    }
    const lesson = await this.curriculum.findPublishedLesson(lessonId);
    if (!lesson) throw new HttpException(404, "Lesson not found");
    return this.resultOf(c, lesson);
  }

  private async resultOf(c: LessonCompletion, lesson: Lesson): Promise<LessonResultResponse> {
    const newIds = await this.curriculum.newSignIds(lesson.id);
    const byId = new Map((await this.curriculum.signsByIds(newIds)).map((s) => [s.id, s]));
    const signs = newIds.map((id) => byId.get(id)).filter((s): s is Sign => s !== undefined);
    return {
      lessonId: lesson.id,
      clientEventId: c.clientEventId,
      xpEarned: c.xpAwarded,
      accuracy: c.accuracy,
      durationSeconds: c.durationSeconds,
      newSignCount: signs.length,
      signs: await this.signed(signs),
      streakExtended: c.streakExtended,
      streakDays: c.streakDays,
      hearts: c.heartsAfter,
      completedAt: c.completedAt.toISOString(),
    };
  }

  /** Signs with signed media URLs: one signing call for all of them. */
  private async signed(signs: Sign[]): Promise<SignResponse[]> {
    const urls = await this.media.signUrls(signs.flatMap(mediaKeys));
    return signs.map((s) => toSignResponse(s, urls));
  }
}

function toSummary(l: OutlineLesson, state: LessonState): LessonSummaryResponse {
  return {
    id: l.id,
    unitId: l.unitId,
    title: l.title,
    kind: l.kind,
    state,
    // A lesson counts the signs it teaches; a review, the signs it practises; a checkpoint, its balloon letters.
    signCount:
      l.kind === "review" ? l.distinctSignCount : l.kind === "checkpoint" ? l.checkpointLetterCount : l.newSignCount,
    minutes: l.minutes,
  };
}

const API_TYPES = {
  watch: "watch",
  recognise: "recognise",
  pick_sign: "pickSign",
  match_pairs: "matchPairs",
  balloon_pop: "balloonPop",
} as const;

/** Every sign slug the exercises show besides their own sign (options, balloon letters, fallbacks). */
export function optionSlugsOf(exercises: LessonExercise[]): Set<string> {
  const slugs = new Set<string>();
  for (const e of exercises) {
    const p = e.payload as { optionSlugs?: string[]; fallback?: { optionSlugs?: string[] } };
    for (const s of [...(p.optionSlugs ?? []), ...(p.fallback?.optionSlugs ?? [])]) slugs.add(s);
  }
  return slugs;
}

/**
 * A stored exercise in the API's camelCase shape, with the sign it teaches. [bySlug] holds the signs of
 * [optionSlugsOf] (Balloon Pop sends each letter's glyph and recognition method).
 */
export function toExerciseResponse(e: LessonExercise, sign: Sign, bySlug: ReadonlyMap<string, Sign>): ExerciseResponse {
  const type = API_TYPES[e.type as keyof typeof API_TYPES];
  if (!type) throw new Error(`Exercise type ${e.type} isn't served yet`);
  const base = { signId: sign.id, signSlug: sign.slug };
  const p = e.payload as Record<string, unknown>;
  switch (type) {
    case "watch":
      return {
        ...base,
        type,
        title: p.title as string,
        description: (p.description as string | null) ?? null,
        tip: p.tip as string,
        verified: Boolean(p.verified),
      };
    case "recognise":
      return {
        ...base,
        type,
        options: p.options as string[],
        optionSlugs: p.optionSlugs as string[],
        answerIndex: p.answerIndex as number,
      };
    case "pickSign": {
      const optionSlugs = p.optionSlugs as string[];
      return {
        ...base,
        type,
        meaning: p.meaning as string,
        optionSlugs,
        answerIndex: p.answerIndex as number,
        optionCount: optionSlugs.length,
      };
    }
    case "matchPairs":
      return {
        ...base,
        type,
        words: p.words as string[],
        optionSlugs: p.optionSlugs as string[],
        videoOrder: p.videoOrder as number[],
      };
    case "balloonPop": {
      const fallback = p.fallback as { options: string[]; optionSlugs: string[]; answerIndex: number };
      return {
        ...base,
        type,
        letters: (p.optionSlugs as string[]).map((slug) => {
          const s = bySlug.get(slug);
          if (!s) throw new Error(`Balloon Pop letter ${slug} is missing`);
          return { slug, glyph: s.glyph ?? s.meaningEn, method: s.recognitionMethod };
        }),
        durationSeconds: p.durationSeconds as number,
        maxEscapes: p.maxEscapes as number,
        passPops: p.passPops as number,
        fallback: { ...base, type: "recognise", ...fallback },
      };
    }
  }
}
