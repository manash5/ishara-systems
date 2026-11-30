import type { Request, Response } from "express";
import { OnboardingDto, UpdateProfileDto } from "../dtos/profile.dto";
import { ProfileService } from "../services/profile.service";
import "../types/express.types";
import { ApiResponseHelper } from "../utils/api-response";

const profileService = new ProfileService();

export class ProfileController {
  getMe = async (req: Request, res: Response) => {
    const profile = await profileService.getMe(req.user!.id);
    return ApiResponseHelper.success(res, profile, 200, "Profile fetched successfully");
  };

  updateMe = async (req: Request, res: Response) => {
    const dto = UpdateProfileDto.parse(req.body ?? {});
    const profile = await profileService.update(req.user!.id, dto);
    return ApiResponseHelper.success(res, profile, 200, "Profile updated");
  };

  submitOnboarding = async (req: Request, res: Response) => {
    const dto = OnboardingDto.parse(req.body ?? {});
    const profile = await profileService.completeOnboarding(req.user!.id, dto);
    return ApiResponseHelper.success(res, profile, 200, "Onboarding saved");
  };

  deleteMe = async (req: Request, res: Response) => {
    await profileService.resetProgress(req.user!.id);
    return ApiResponseHelper.success(res, null, 200, "Account deleted");
  };
}
