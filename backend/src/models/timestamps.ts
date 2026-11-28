import { timestamp } from "drizzle-orm/pg-core";

/** Shared created_at / updated_at columns. updatedAt is refreshed by Drizzle on every update (app-side, no trigger). */
export const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};
