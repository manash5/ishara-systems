import type { Request, Response } from "express";
import { ListUsersQueryDto, UpdateUserDto } from "../../dtos/admin.dto";
import { IdParamDto } from "../../dtos/common.dto";
import { AdminUserService } from "../../services/admin/admin-user.service";
import "../../types/express.types";
import { ApiResponseHelper } from "../../utils/api-response";

const adminUserService = new AdminUserService();

export class AdminUserController {
  list = async (req: Request, res: Response) => {
    const query = ListUsersQueryDto.parse(req.query);
    const { data, meta } = await adminUserService.list(query);
    return ApiResponseHelper.success(res, data, 200, "Users fetched successfully", meta);
  };

  get = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const user = await adminUserService.get(id);
    return ApiResponseHelper.success(res, user, 200, "User fetched successfully");
  };

  update = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const dto = UpdateUserDto.parse(req.body ?? {});
    const user = await adminUserService.update(req.user!, id, dto);
    return ApiResponseHelper.success(res, user, 200, "User updated successfully");
  };

  revokeSessions = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    const revoked = await adminUserService.revokeSessions(id);
    return ApiResponseHelper.success(res, { revoked }, 200, "User signed out of all devices");
  };

  delete = async (req: Request, res: Response) => {
    const { id } = IdParamDto.parse(req.params);
    await adminUserService.delete(req.user!, id);
    return ApiResponseHelper.success(res, null, 200, "User deleted successfully");
  };
}
