import type { NextFunction, Request, Response } from "express";
import { env } from "../config/constant";
import { HttpException } from "../exceptions/http-exception";
import { SessionService } from "../services/session.service";
import "../types/express.types";

const sessionService = new SessionService();

/** The Bearer token of a request, or null. */
export function bearerToken(req: Request): string | null {
  const header = req.get("authorization");
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

/**
 * Every protected route. Needs a valid Supabase access token whose session is still live in `user_sessions` and
 * whose account isn't suspended; sets `req.user`. AUTH_MODE=dev (never production): the shared demo learner.
 */
export async function authorizedMiddleware(req: Request, _res: Response, next: NextFunction) {
  if (env.AUTH_MODE === "dev") {
    req.user = await sessionService.demoLearner();
    return next();
  }
  const token = bearerToken(req);
  if (!token) throw new HttpException(401, "Authentication required");
  req.user = await sessionService.authenticate(token);
  next();
}

/** After authorizedMiddleware: admins only. */
export function adminMiddleware(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") throw new HttpException(403, "Admin access required");
  next();
}
