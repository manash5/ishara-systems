import { z } from "zod";
import { SLUG_PATTERN, SignCategorySchema, SignKindSchema } from "../types/sign.types";
import { PaginationQueryDto } from "./common.dto";

export const ListSignsQueryDto = PaginationQueryDto.extend({
  kind: SignKindSchema.optional(),
  category: SignCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListSignsQueryDto = z.infer<typeof ListSignsQueryDto>;

export const SlugParamDto = z.object({
  slug: z.string().regex(SLUG_PATTERN, "Invalid slug"),
});
export type SlugParamDto = z.infer<typeof SlugParamDto>;
