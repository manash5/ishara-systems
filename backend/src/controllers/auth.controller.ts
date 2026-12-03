import type { Request, Response } from "express";
import {
  EmailDto,
  GoogleDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from "../dtos/auth.dto";
import { bearerToken } from "../middleware/auth.middleware";
import { AuthService } from "../services/auth.service";
import "../types/express.types";
import { ApiResponseHelper } from "../utils/api-response";

const authService = new AuthService();

/** A short label for the signed-in device: the app's X-Device-Name, else a trimmed User-Agent. Never the IP. */
export function deviceLabel(req: Request): string {
  const raw = req.get("x-device-name") ?? req.get("user-agent") ?? "Unknown device";
  const clean = raw.replace(/[\r\n\t]/g, " ").trim();
  return (clean || "Unknown device").slice(0, 120);
}

export class AuthController {
  register = async (req: Request, res: Response) => {
    const dto = RegisterDto.parse(req.body ?? {});
    const data = await authService.register(dto);
    return ApiResponseHelper.success(res, data, 201, "Account created. Check your email for a 6-digit code.");
  };

  verifyEmail = async (req: Request, res: Response) => {
    const dto = VerifyEmailDto.parse(req.body ?? {});
    const session = await authService.verifyEmail(dto, deviceLabel(req));
    return ApiResponseHelper.success(res, session, 200, "Email verified");
  };

  resendVerification = async (req: Request, res: Response) => {
    const dto = EmailDto.parse(req.body ?? {});
    await authService.resendVerification(dto);
    return ApiResponseHelper.success(res, null, 200, "If that email needs verifying, we’ve sent a new code.");
  };

  login = async (req: Request, res: Response) => {
    const dto = LoginDto.parse(req.body ?? {});
    const session = await authService.login(dto, deviceLabel(req));
    return ApiResponseHelper.success(res, session, 200, "Signed in");
  };

  google = async (req: Request, res: Response) => {
    const dto = GoogleDto.parse(req.body ?? {});
    const session = await authService.google(dto, deviceLabel(req));
    return ApiResponseHelper.success(res, session, 200, "Signed in");
  };

  refresh = async (req: Request, res: Response) => {
    const dto = RefreshDto.parse(req.body ?? {});
    const session = await authService.refresh(dto);
    return ApiResponseHelper.success(res, session, 200, "Session refreshed");
  };

  logout = async (req: Request, res: Response) => {
    await authService.logout(req.user!, bearerToken(req) ?? "");
    return ApiResponseHelper.success(res, null, 200, "Signed out");
  };

  forgotPassword = async (req: Request, res: Response) => {
    const dto = EmailDto.parse(req.body ?? {});
    await authService.forgotPassword(dto);
    return ApiResponseHelper.success(res, null, 200, "If that email has an account, we’ve sent a reset code.");
  };

  resetPassword = async (req: Request, res: Response) => {
    const dto = ResetPasswordDto.parse(req.body ?? {});
    const session = await authService.resetPassword(dto, deviceLabel(req));
    return ApiResponseHelper.success(res, session, 200, "Password updated");
  };
}
