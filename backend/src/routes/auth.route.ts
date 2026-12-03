import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../config/constant";
import { AuthController } from "../controllers/auth.controller";
import { authorizedMiddleware } from "../middleware/auth.middleware";
import { ApiResponseHelper } from "../utils/api-response";

const router = Router();
const authController = new AuthController();

/** Credential and code endpoints: AUTH_RATE_LIMIT requests per minute per IP (brute-force / email-bombing guard). */
const strict = rateLimit({
  windowMs: 60_000,
  limit: env.AUTH_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => ApiResponseHelper.error(res, 429, "Too many attempts. Wait a minute and try again."),
});

// Public: everything a signed-out learner needs.
router.post("/register", strict, authController.register);
router.post("/verify-email", strict, authController.verifyEmail);
router.post("/resend-verification", strict, authController.resendVerification);
router.post("/login", strict, authController.login);
router.post("/google", strict, authController.google);
router.post("/forgot-password", strict, authController.forgotPassword);
router.post("/reset-password", strict, authController.resetPassword);
router.post("/refresh", authController.refresh);

// Needs the session it ends.
router.post("/logout", authorizedMiddleware, authController.logout);

export default router;
