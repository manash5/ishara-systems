import { boolean, integer, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";
import {
  LETTER_GROUPS,
  MEDIA_SOURCES,
  RECOGNITION_METHODS,
  SIGN_CATEGORIES,
  SIGN_KINDS,
  VERIFICATION_STATUSES,
  type SignType,
} from "../types/sign.types";
import type { Equal, Expect } from "../utils/type-assert";
import { timestamps } from "./timestamps";

export const signKind = pgEnum("sign_kind", SIGN_KINDS);
export const signCategory = pgEnum("sign_category", SIGN_CATEGORIES);
export const letterGroup = pgEnum("letter_group", LETTER_GROUPS);
export const recognitionMethod = pgEnum("recognition_method", RECOGNITION_METHODS);
export const mediaSource = pgEnum("media_source", MEDIA_SOURCES);
export const verificationStatus = pgEnum("verification_status", VERIFICATION_STATUSES);

export const signs = pgTable("signs", {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  kind: signKind().notNull(),
  category: signCategory().notNull(),
  letterGroup: letterGroup(),
  glyph: text(),
  meaningEn: text().notNull(),
  meaningNe: text(),
  howTo: text(),
  animationPath: text(),
  posterPath: text(),
  videoPath: text(),
  recognitionMethod: recognitionMethod().notNull().default("none"),
  recognitionKey: text(),
  source: mediaSource().notNull(),
  attribution: text(),
  verification: verificationStatus().notNull().default("placeholder"),
  sortOrder: integer().notNull().default(0),
  isPublished: boolean().notNull().default(false),
  ...timestamps,
}).enableRLS();

export type Sign = typeof signs.$inferSelect;
export type NewSign = typeof signs.$inferInsert;

// Fails to compile if the Drizzle row type drifts from the Zod SignSchema.
export type _SignRowMatchesSchema = Expect<Equal<Sign, SignType>>;
