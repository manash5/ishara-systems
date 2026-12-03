import { z } from "zod";

export const PaginationQueryDto = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQueryDto = z.infer<typeof PaginationQueryDto>;

export const IdParamDto = z.object({ id: z.uuid("Invalid id") });
export type IdParamDto = z.infer<typeof IdParamDto>;
