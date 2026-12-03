import type { Request, Response } from "express";
import { ListAdminSignsQueryDto, UpdateLessonDto, UpdateSignDto, UpdateUnitDto } from "../../dtos/admin.dto";
import { IdParamDto } from "../../dtos/common.dto";
import { AdminContentService } from "../../services/admin/admin-content.service";
import { ApiResponseHelper } from "../../utils/api-response";

const adminContentService = new AdminContentService();

export class AdminContentController {
  listSigns = async (req: Request, res: Response) => {
    const query = ListAdminSignsQueryDto.parse(req.query);
    const { data, meta } = await adminContentService.listSigns(query);
    return ApiResponseHelper.success(res, data, 200, "Signs fetched successfully", meta);
  };

  getSign = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const sign = await adminContentService.getSign(id);
    return ApiResponseHelper.success(res, sign, 200, "Sign fetched successfully");
  };

  updateSign = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const dto = UpdateSignDto.parse(req.body ?? {});
    const sign = await adminContentService.updateSign(id, dto);
    return ApiResponseHelper.success(res, sign, 200, "Sign updated successfully");
  };

  outline = async (_req: Request, res: Response) => {
    const units = await adminContentService.outline();
    return ApiResponseHelper.success(res, units, 200, "Curriculum fetched successfully");
  };

  updateUnit = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const dto = UpdateUnitDto.parse(req.body ?? {});
    const unit = await adminContentService.updateUnit(id, dto);
    return ApiResponseHelper.success(res, unit, 200, "Unit updated successfully");
  };

  updateLesson = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const dto = UpdateLessonDto.parse(req.body ?? {});
    const lesson = await adminContentService.updateLesson(id, dto);
    return ApiResponseHelper.success(res, lesson, 200, "Lesson updated successfully");
  };

  exercises = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const exercises = await adminContentService.exercises(id);
    return ApiResponseHelper.success(res, exercises, 200, "Exercises fetched successfully");
  };
}
