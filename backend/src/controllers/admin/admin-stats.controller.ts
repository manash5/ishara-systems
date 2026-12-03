import type { Request, Response } from "express";
import { AdminStatsService } from "../../services/admin/admin-stats.service";
import { ApiResponseHelper } from "../../utils/api-response";

const adminStatsService = new AdminStatsService();

export class AdminStatsController {
  overview = async (_req: Request, res: Response) => {
    const stats = await adminStatsService.overview();
    return ApiResponseHelper.success(res, stats, 200, "Stats fetched successfully");
  };
}
