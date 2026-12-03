import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { UserSessionType } from "../types/session.types";
import type { Equal, Expect } from "../utils/type-assert";
import { profiles } from "./profile.model";
import { timestamps } from "./timestamps";

export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    deviceLabel: text().notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("user_sessions_user_idx").on(t.userId)],
).enableRLS();

export type UserSession = typeof userSessions.$inferSelect;
export type NewUserSession = typeof userSessions.$inferInsert;

export type _UserSessionRowMatchesSchema = Expect<Equal<UserSession, UserSessionType>>;
