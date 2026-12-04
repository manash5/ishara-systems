// Shapes of the backend's /api/v1 responses the portal uses (see docs/api.md → Admin).

export type Role = "learner" | "admin";
export type Verification = "placeholder" | "checked_against_ndfn" | "deaf_reviewed";

export interface Profile {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  user: Profile;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Paged<T> {
  data: T[];
  meta: PageMeta;
}

export interface AdminStats {
  learners: { total: number; suspended: number; admins: number; newLast7Days: number; activeLast7Days: number };
  liveSessions: number;
  completions: { last7Days: number; last30Days: number };
  daily: { day: string; xp: number; lessons: number; learners: number }[];
  topLessons: { lessonId: string; title: string; completions: number }[];
  signsByVerification: Record<Verification, number>;
  content: Record<"units" | "lessons" | "signs", { total: number; published: number }>;
}

export interface UserSummary {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  joinedAt: string;
  suspended: boolean;
  onboardingDone: boolean;
  totalXp: number;
  currentStreak: number;
  lastLessonDate: string | null;
}

export interface UserDetail extends UserSummary {
  suspendedAt: string | null;
  dailyGoalMinutes: number;
  dominantHand: string;
  timezone: string;
  hearts: number;
  longestStreak: number;
  sessions: { id: string; deviceLabel: string; createdAt: string; lastSeenAt: string }[];
  recentCompletions: {
    lessonId: string;
    lessonTitle: string;
    completedAt: string;
    xpAwarded: number;
    mistakes: number;
    accuracy: number;
    durationSeconds: number;
  }[];
}

export interface AdminSign {
  id: string;
  slug: string;
  kind: "letter" | "word";
  category: string;
  letterGroup: string | null;
  glyph: string | null;
  meaningEn: string;
  meaningNe: string | null;
  howTo: string | null;
  recognitionMethod: string;
  verification: Verification;
  attribution: string | null;
  animationUrl: string | null;
  posterUrl: string | null;
  source: string;
  sortOrder: number;
  isPublished: boolean;
  updatedAt: string;
}

/** `PATCH /admin/signs/:id` body ("" clears a nullable field). */
export interface SignPatch {
  meaningEn?: string;
  meaningNe?: string | null;
  howTo?: string | null;
  attribution?: string | null;
  verification?: Verification;
  isPublished?: boolean;
}

export const UNIT_COLORS = ["teal", "mint", "lavender", "lime"] as const;
export type UnitColor = (typeof UNIT_COLORS)[number];
export const SIGN_CATEGORIES = ["vowel", "consonant"] as const;
export const VERIFICATIONS: Verification[] = ["placeholder", "checked_against_ndfn", "deaf_reviewed"];

export interface OutlineLesson {
  id: string;
  unitId: string;
  position: number;
  title: string;
  kind: string;
  xpReward: number;
  minutes: number;
  isPublished: boolean;
  newSignCount: number;
  distinctSignCount: number;
  exerciseCount: number;
}

export interface OutlineUnit {
  id: string;
  position: number;
  title: string;
  subtitle: string | null;
  color: UnitColor;
  isPublished: boolean;
  lessons: OutlineLesson[];
}

export interface AdminExercise {
  id: string;
  position: number;
  type: string;
  sign: { id: string; slug: string; meaningEn: string } | null;
  payload: Record<string, unknown>;
}
