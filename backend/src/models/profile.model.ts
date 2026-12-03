import { date, integer, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { DEFAULT_TIMEZONE, HANDS, PROFILE_ROLES, type ProfileType } from "../types/profile.types";
import type { Equal, Expect } from "../utils/type-assert";
import { timestamps } from "./timestamps";

export const hand = pgEnum("hand", HANDS);
export const profileRole = pgEnum("profile_role", PROFILE_ROLES);

/** id = the auth user id (no FK to auth.users, so PGlite tests work). */
export const profiles = pgTable("profiles", {
  id: uuid().primaryKey(),
  email: text().notNull(),
  displayName: text().notNull(),
  avatarUrl: text(),
  role: profileRole().notNull().default("learner"),
  dominantHand: hand().notNull().default("right"),
  dailyGoalMinutes: integer().notNull().default(10),
  timezone: text().notNull().default(DEFAULT_TIMEZONE),
  hearts: integer().notNull().default(5),
  heartsUpdatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  currentStreak: integer().notNull().default(0),
  longestStreak: integer().notNull().default(0),
  lastLessonDate: date({ mode: "string" }),
  streakFreezes: integer().notNull().default(0),
  totalXp: integer().notNull().default(0),
  onboardingCompletedAt: timestamp({ withTimezone: true }),
  disabledAt: timestamp({ withTimezone: true }),
  ...timestamps,
}).enableRLS();

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;

// Fails to compile if the Drizzle row type drifts from the Zod ProfileSchema.
export type _ProfileRowMatchesSchema = Expect<Equal<Profile, ProfileType>>;
