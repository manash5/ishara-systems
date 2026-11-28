import { z } from "zod";
import { SignSchema } from "../types/sign.types";

/**
 * One entry of backend/content/signs.json. id/timestamps come from the DB, and the media paths are filled by the
 * seed from backend/content/media/<slug>/, so none of them may appear in the file. Unknown fields are rejected.
 */
export const SignContentDto = SignSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  animationPath: true,
  posterPath: true,
  videoPath: true,
})
  .partial()
  .required({ slug: true, kind: true, category: true, meaningEn: true, source: true })
  .strict();
export type SignContentDto = z.infer<typeof SignContentDto>;

/** The whole backend/content/signs.json file: `{ "signs": [...] }` with unique slugs. */
export const SignsContentFileDto = z
  .strictObject({ signs: z.array(SignContentDto) })
  .superRefine(({ signs }, ctx) => {
    const firstIndex = new Map<string, number>();
    signs.forEach((sign, index) => {
      const seen = firstIndex.get(sign.slug);
      if (seen === undefined) {
        firstIndex.set(sign.slug, index);
      } else {
        ctx.addIssue({
          code: "custom",
          path: ["signs", index, "slug"],
          message: `Duplicate slug "${sign.slug}" (first used at signs[${seen}])`,
        });
      }
    });
  });
export type SignsContentFileDto = z.infer<typeof SignsContentFileDto>;
