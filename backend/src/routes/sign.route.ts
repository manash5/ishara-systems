import { Router } from "express";
import { SignController } from "../controllers/sign.controller";
import { authorizedMiddleware } from "../middleware/auth.middleware";

const router = Router();
const signController = new SignController();

// Learning content is for signed-in learners only.
router.use(authorizedMiddleware);

router.get("/", signController.listSigns);
router.get("/:slug", signController.getSign);

export default router;
