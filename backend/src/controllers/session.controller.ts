import type { Request, Response } from "express";
import { IdParamDto } from "../dtos/common.dto";
import { SessionService } from "../services/session.service";
import "../types/express.types";
import { ApiResponseHelper } from "../utils/api-response";

const sessionService = new SessionService();

export class SessionController {
  list = async (req: Request, res: Response) => {
    const sessions = await sessionService.list(req.user!);
    return ApiResponseHelper.success(res, sessions, 200, "Sessions fetched successfully");
  };

  revoke = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    await sessionService.revoke(req.user!, id);
    return ApiResponseHelper.success(res, null, 200, "Device signed out");
  };

  revokeOthers = async (req: Request, res: Response) => {
    const revoked = await sessionService.revokeOthers(req.user!);
    return ApiResponseHelper.success(res, { revoked }, 200, "Signed out of all other devices");
  };
}
