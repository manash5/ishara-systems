import type { ProfileRole } from "./profile.types";
import type { SessionResponse } from "./session.types";
import type { SignResponse, VerificationStatus } from "./sign.types";

/** A row of the admin user list. */
export interface AdminUserSummary {
  id: string;
  email: string;
  displayName: string;
  role: ProfileRole;
  joinedAt: string;
  suspended: boolean;
  onboardingDone: boolean;
  totalXp: number;
  currentStreak: number;
  lastLessonDate: string | null;
}

export interface AdminUserDetail extends AdminUserSummary {
  suspendedAt: string | null;
  dailyGoalMinutes: number;
  dominantHand: string;
  timezone: string;
  hearts: number;
  longestStreak: number;
  sessions: Omit<SessionResponse, "current">[];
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

/** A sign as admins see it: the learner shape plus publishing fields. */
export interface AdminSign extends SignResponse {
  source: string;
  sortOrder: number;
  isPublished: boolean;
  updatedAt: string;
}

export interface AdminStats {
  learners: { total: number; suspended: number; admins: number; newLast7Days: number; activeLast7Days: number };
  liveSessions: number;
  completions: { last7Days: number; last30Days: number };
  /** One entry per day for the last 30 days (oldest first, zero-filled). */
  daily: { day: string; xp: number; lessons: number; learners: number }[];
  topLessons: { lessonId: string; title: string; completions: number }[];
  signsByVerification: Record<VerificationStatus, number>;
  content: {
    units: { total: number; published: number };
    lessons: { total: number; published: number };
    signs: { total: number; published: number };
  };
}
