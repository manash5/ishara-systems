import { Router } from "express";
import { ProfileController } from "../controllers/profile.controller";
import { devLearnerMiddleware } from "../middleware/learner.middleware";

const router = Router();
const profileController = new ProfileController();

// When auth lands, authorizedMiddleware replaces this line.
router.use(devLearnerMiddleware);

router.get("/", profileController.getMe);
router.put("/", profileController.updateMe);
router.delete("/", profileController.deleteMe);
router.post("/onboarding", profileController.submitOnboarding);

export default router;
