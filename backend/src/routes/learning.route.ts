import { Router } from "express";
import { LeaderboardController, LearningController } from "../controllers/learning.controller";
import { devLearnerMiddleware } from "../middleware/learner.middleware";

const learning = new LearningController();
const leaderboard = new LeaderboardController();

// When auth lands, authorizedMiddleware replaces devLearnerMiddleware on each router.

export const pathRoute = Router().use(devLearnerMiddleware).get("/", learning.getPath);

export const lessonRoute = Router()
  .use(devLearnerMiddleware)
  .get("/:id", learning.getLesson)
  .post("/:id/complete", learning.completeLesson);

export const progressRoute = Router().use(devLearnerMiddleware).post("/sync", learning.syncProgress);

export const leaderboardRoute = Router().use(devLearnerMiddleware).get("/weekly", leaderboard.weekly);
