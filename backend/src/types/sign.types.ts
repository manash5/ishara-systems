import { z } from "zod";

// Single source of truth for sign enums: src/models/sign.model.ts builds its pgEnums from these arrays.
export const SIGN_KINDS = ["letter", "word"] as const;
export const SIGN_CATEGORIES = ["vowel", "consonant", "greeting", "etiquette"] as const;
export const LETTER_GROUPS = [
  "vowel",
  "ka_varga",
  "cha_varga",
  "tta_varga",
  "ta_varga",
  "pa_varga",
  "ya_va",
  "sha_ha",
  "conjunct",
] as const;
export const RECOGNITION_METHODS = ["classifier", "dtw", "none"] as const;
export const MEDIA_SOURCES = ["nsl23", "self_recorded", "ndfn_licensed"] as const;
export const VERIFICATION_STATUSES = ["placeholder", "checked_against_ndfn", "deaf_reviewed"] as const;

export const SignKindSchema = z.enum(SIGN_KINDS);
export const SignCategorySchema = z.enum(SIGN_CATEGORIES);
export const LetterGroupSchema = z.enum(LETTER_GROUPS);
export const RecognitionMethodSchema = z.enum(RECOGNITION_METHODS);
export const MediaSourceSchema = z.enum(MEDIA_SOURCES);
export const VerificationStatusSchema = z.enum(VERIFICATION_STATUSES);

export type SignKind = z.infer<typeof SignKindSchema>;
export type SignCategory = z.infer<typeof SignCategorySchema>;
export type LetterGroup = z.infer<typeof LetterGroupSchema>;
export type RecognitionMethod = z.infer<typeof RecognitionMethodSchema>;
export type MediaSource = z.infer<typeof MediaSourceSchema>;
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const SLUG_PATTERN = /^[a-z0-9_]+$/;

export const SignSchema = z.object({
  id: z.uuid(),
  slug: z.string().regex(SLUG_PATTERN, "slug must match ^[a-z0-9_]+$"),
  kind: SignKindSchema,
  category: SignCategorySchema,
  letterGroup: LetterGroupSchema.nullable(),
  glyph: z.string().nullable(),
  meaningEn: z.string().min(1),
  meaningNe: z.string().nullable(),
  /** Unverified until checked against the NDFN NSL dictionary; never invented. */
  howTo: z.string().nullable(),
  /** Storage keys in the `sign-videos` bucket (not URLs); the API turns them into signed URLs. */
  animationPath: z.string().nullable(),
  posterPath: z.string().nullable(),
  videoPath: z.string().nullable(),
  recognitionMethod: RecognitionMethodSchema.default("none"),
  recognitionKey: z.string().nullable(),
  source: MediaSourceSchema,
  attribution: z.string().nullable(),
  verification: VerificationStatusSchema.default("placeholder"),
  sortOrder: z.number().int().default(0),
  isPublished: z.boolean().default(false),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type SignType = z.infer<typeof SignSchema>;

/** What the API returns for a sign: the public fields plus signed media URLs (never the storage keys). */
export const SignResponseSchema = SignSchema.pick({
  id: true,
  slug: true,
  kind: true,
  category: true,
  letterGroup: true,
  glyph: true,
  meaningEn: true,
  meaningNe: true,
  howTo: true,
  recognitionMethod: true,
  recognitionKey: true,
  verification: true,
  attribution: true,
}).extend({
  animationUrl: z.string().nullable(),
  posterUrl: z.string().nullable(),
  videoUrl: z.string().nullable(),
});

export type SignResponse = z.infer<typeof SignResponseSchema>;
