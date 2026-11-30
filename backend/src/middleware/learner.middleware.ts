import type { NextFunction, Request, Response } from "express";
import { DEMO_LEARNER } from "../config/demo-learner";
import { ProfileService } from "../services/profile.service";
import "../types/express.types";

const profileService = new ProfileService();

/**
 * Stand-in for `authorizedMiddleware` while auth isn't built (AUTH_MODE=dev, refused in production
 * by config/constant.ts): every request acts for the one demo learner, whose profile is created on
 * first use. Routes use it exactly where the real auth middleware will go.
 */
export async function devLearnerMiddleware(req: Request, _res: Response, next: NextFunction) {
  const profile = await profileService.getOrCreate(DEMO_LEARNER);
  req.user = { id: profile.id, email: profile.email };
  next();
}
