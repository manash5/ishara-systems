import { date, index, integer, pgEnum, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import {
  XP_SOURCES,
  type DailyActivityType,
  type XpEventType,
} from "../types/progress.types";
import type { Equal, Expect } from "../utils/type-assert";
import { profiles } from "./profile.model";
import { timestamps } from "./timestamps";

export const xpSource = pgEnum("xp_source", XP_SOURCES);

export const xpEvents = pgTable(
  "xp_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    amount: integer().notNull(),
    source: xpSource().notNull(),
    sourceId: uuid(),
    earnedAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("xp_events_user_earned_idx").on(t.userId, t.earnedAt)],
).enableRLS();

export const dailyActivity = pgTable(
  "daily_activity",
  {
    userId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    activityDate: date({ mode: "string" }).notNull(),
    xp: integer().notNull().default(0),
    lessonsCompleted: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.activityDate] })],
).enableRLS();

export type XpEvent = typeof xpEvents.$inferSelect;
export type NewXpEvent = typeof xpEvents.$inferInsert;
export type DailyActivity = typeof dailyActivity.$inferSelect;
export type NewDailyActivity = typeof dailyActivity.$inferInsert;

export type _XpEventRowMatchesSchema = Expect<Equal<XpEvent, XpEventType>>;
export type _DailyActivityRowMatchesSchema = Expect<Equal<DailyActivity, DailyActivityType>>;
