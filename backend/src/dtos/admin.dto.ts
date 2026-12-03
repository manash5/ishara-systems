import { z } from "zod";
import { UnitColorSchema } from "../types/curriculum.types";
import { ProfileRoleSchema } from "../types/profile.types";
import { SignCategorySchema, SignKindSchema, VerificationStatusSchema } from "../types/sign.types";
import { PaginationQueryDto } from "./common.dto";

const Search = z.string().trim().min(1).max(100).optional();
const NullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === "" ? null : v));

export const ListUsersQueryDto = PaginationQueryDto.extend({
  search: Search,
  role: ProfileRoleSchema.optional(),
  status: z.enum(["active", "suspended"]).optional(),
});
export type ListUsersQueryDto = z.infer<typeof ListUsersQueryDto>;

/** `PATCH /admin/users/:id`: promote/demote and suspend/restore. */
export const UpdateUserDto = z
  .strictObject({ role: ProfileRoleSchema, disabled: z.boolean() })
  .partial()
  .refine((d) => d.role !== undefined || d.disabled !== undefined, { message: "Send role or disabled" });
export type UpdateUserDto = z.infer<typeof UpdateUserDto>;

export const ListAdminSignsQueryDto = PaginationQueryDto.extend({
  search: Search,
  kind: SignKindSchema.optional(),
  category: SignCategorySchema.optional(),
  verification: VerificationStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListAdminSignsQueryDto = z.infer<typeof ListAdminSignsQueryDto>;

/** `PATCH /admin/signs/:id`. howTo is only ever text checked against the NDFN NSL dictionary. */
export const UpdateSignDto = z
  .strictObject({
    meaningEn: z.string().trim().min(1).max(80),
    meaningNe: NullableText(80),
    howTo: NullableText(2000),
    attribution: NullableText(300),
    verification: VerificationStatusSchema,
    isPublished: z.boolean(),
  })
  .partial();
export type UpdateSignDto = z.infer<typeof UpdateSignDto>;

export const UpdateUnitDto = z
  .strictObject({
    title: z.string().trim().min(1).max(80),
    subtitle: NullableText(120),
    color: UnitColorSchema,
    isPublished: z.boolean(),
  })
  .partial();
export type UpdateUnitDto = z.infer<typeof UpdateUnitDto>;

export const UpdateLessonDto = z
  .strictObject({
    title: z.string().trim().min(1).max(80),
    xpReward: z.number().int().min(0).max(100),
    minutes: z.number().int().min(1).max(60),
    isPublished: z.boolean(),
  })
  .partial();
export type UpdateLessonDto = z.infer<typeof UpdateLessonDto>;
