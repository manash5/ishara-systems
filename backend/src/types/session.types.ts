import { z } from "zod";

/**
 * A signed-in device. id = the Supabase Auth `session_id` claim of its access tokens, so a token whose session row
 * is missing or revoked is refused even before it expires. No IP addresses, nothing from the camera.
 */
export const UserSessionSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  /** e.g. "Pixel 7 (Android 15)" (X-Device-Name) or a shortened User-Agent. */
  deviceLabel: z.string().max(120),
  lastSeenAt: z.date(),
  revokedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type UserSessionType = z.infer<typeof UserSessionSchema>;

/** What `GET /me/sessions` returns per device. */
export const SessionResponseSchema = z.object({
  id: z.uuid(),
  deviceLabel: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  current: z.boolean(),
});
export type SessionResponse = z.infer<typeof SessionResponseSchema>;
