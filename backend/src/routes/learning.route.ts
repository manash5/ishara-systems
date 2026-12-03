import { Router } from "express";
import { LeaderboardController, LearningController } from "../controllers/learning.controller";
import { authorizedMiddleware } from "../middleware/auth.middleware";

const learning = new LearningController();
const leaderboard = new LeaderboardController();

export const pathRoute = Router().use(authorizedMiddleware).get("/", learning.getPath);

export const lessonRoute = Router()
  .use(authorizedMiddleware)
  .get("/:id", learning.getLesson)
  .post("/:id/complete", learning.completeLesson);

export const progressRoute = Router().use(authorizedMiddleware).post("/sync", learning.syncProgress);

export const leaderboardRoute = Router().use(authorizedMiddleware).get("/weekly", leaderboard.weekly);
