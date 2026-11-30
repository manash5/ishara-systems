import type { Request, Response } from "express";
import { CompleteLessonDto, LeaderboardQueryDto, LessonIdParamDto, SyncProgressDto } from "../dtos/learning.dto";
import { LeaderboardService } from "../services/leaderboard.service";
import { LessonService } from "../services/lesson.service";
import "../types/express.types";
import { ApiResponseHelper } from "../utils/api-response";

const lessonService = new LessonService();
const leaderboardService = new LeaderboardService();

/** Learn path, lessons, completion and offline sync. */
export class LearningController {
  getPath = async (req: Request, res: Response) => {
    const path = await lessonService.getPath(req.user!.id);
    return ApiResponseHelper.success(res, path, 200, "Path fetched successfully");
  };

  getLesson = async (req: Request, res: Response) => {
    const { id } = LessonIdParamDto.parse(req.params);
    const lesson = await lessonService.getLesson(req.user!.id, id);
    return ApiResponseHelper.success(res, lesson, 200, "Lesson fetched successfully");
  };

  completeLesson = async (req: Request, res: Response) => {
    const { id } = LessonIdParamDto.parse(req.params);
    const dto = CompleteLessonDto.parse(req.body ?? {});
    const { result, replay } = await lessonService.complete(req.user!.id, id, dto);
    return ApiResponseHelper.success(res, result, 200, replay ? "Already recorded" : "Lesson completed");
  };

  syncProgress = async (req: Request, res: Response) => {
    const dto = SyncProgressDto.parse(req.body ?? {});
    const results = await lessonService.sync(req.user!.id, dto);
    return ApiResponseHelper.success(res, { results }, 200, "Synced");
  };
}

export class LeaderboardController {
  weekly = async (req: Request, res: Response) => {
    const { limit } = LeaderboardQueryDto.parse(req.query);
    const board = await leaderboardService.weekly(req.user!.id, limit);
    return ApiResponseHelper.success(res, board, 200, "Leaderboard fetched successfully");
  };
}
