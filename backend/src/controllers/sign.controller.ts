import type { Request, Response } from "express";
import { ListSignsQueryDto, SlugParamDto } from "../dtos/sign.dto";
import { SignService } from "../services/sign.service";
import { ApiResponseHelper } from "../utils/api-response";

const signService = new SignService();

export class SignController {
  listSigns = async (req: Request, res: Response) => {
    const query = ListSignsQueryDto.parse(req.query);
    const { data, meta } = await signService.listSigns(query);
    return ApiResponseHelper.success(res, data, 200, "Signs fetched successfully", meta);
  };

  getSign = async (req: Request, res: Response) => {
    const { slug } = SlugParamDto.parse(req.params);
    const sign = await signService.getSign(slug);
    return ApiResponseHelper.success(res, sign, 200, "Sign fetched successfully");
  };
}
