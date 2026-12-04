// API shapes for the Learn path, lessons, completion and the league (ishara-app docs/api-contract.md).
import type { LessonState } from "../domain/lesson-states";
import type { LessonKind, UnitColor } from "./curriculum.types";
import type { RecognitionMethod, SignResponse } from "./sign.types";

export interface LessonSummaryResponse {
  id: string;
  unitId: string;
  title: string;
  kind: LessonKind;
  state: LessonState;
  /** New signs the lesson teaches. */
  signCount: number;
  minutes: number;
}

export interface StopResponse {
  id: string;
  type: LessonKind;
  state: LessonState;
  title: string;
  lesson: LessonSummaryResponse | null;
}

export interface UnitResponse {
  id: string;
  number: number;
  title: string;
  color: UnitColor;
  /** New signs taught in this unit's completed lessons. */
  learnedCount: number;
  totalCount: number;
  stops: StopResponse[];
}

export interface PathResponse {
  units: UnitResponse[];
}

/** Every exercise names the sign it teaches/tests by id and slug; options carry slugs for their media. */
interface ExerciseBase {
  signId: string;
  signSlug: string;
}
export type ExerciseResponse =
  | (ExerciseBase & { type: "watch"; title: string; description: string | null; tip: string; verified: boolean })
  | (ExerciseBase & { type: "recognise"; options: string[]; optionSlugs: string[]; answerIndex: number })
  | (ExerciseBase & {
      type: "pickSign";
      meaning: string;
      optionSlugs: string[];
      answerIndex: number;
      optionCount: number;
    })
  | (ExerciseBase & { type: "matchPairs"; words: string[]; optionSlugs: string[]; videoOrder: number[] })
  | (ExerciseBase & {
      type: "balloonPop";
      /** The balloons' letters; [method] says how the app checks each (classifier, or dtw for movement letters). */
      letters: { slug: string; glyph: string; method: RecognitionMethod }[];
      durationSeconds: number;
      maxEscapes: number;
      passPops: number;
      /** Played instead when the learner can't use the camera. */
      fallback: RecogniseExerciseResponse;
    });

export type RecogniseExerciseResponse = ExerciseBase & {
  type: "recognise";
  options: string[];
  optionSlugs: string[];
  answerIndex: number;
};

export interface LessonResponse {
  lesson: LessonSummaryResponse;
  exercises: ExerciseResponse[];
  /** Every sign the exercises show, with signed media URLs (one signing call per request). */
  signs: SignResponse[];
}

export interface LessonResultResponse {
  lessonId: string;
  clientEventId: string;
  xpEarned: number;
  accuracy: number;
  durationSeconds: number;
  newSignCount: number;
  signs: SignResponse[];
  streakExtended: boolean;
  streakDays: number;
  hearts: number;
  completedAt: string;
}

export type SyncStatus = "applied" | "duplicate" | "rejected";

export interface SyncResultResponse {
  clientEventId: string;
  status: SyncStatus;
  message: string | null;
  result: LessonResultResponse | null;
}

export interface LeaderboardEntryResponse {
  rank: number;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  xp: number;
  isMe: boolean;
}

export interface LeaderboardResponse {
  leagueName: string;
  nextLeagueName: string;
  weekNumber: number;
  learnerCount: number;
  endsAt: string;
  promotionCount: number;
  xpToPromotion: number;
  entries: LeaderboardEntryResponse[];
}
