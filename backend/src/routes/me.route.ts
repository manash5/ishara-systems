import { Router } from "express";
import { ProfileController } from "../controllers/profile.controller";
import { SessionController } from "../controllers/session.controller";
import { authorizedMiddleware } from "../middleware/auth.middleware";

const router = Router();
const profileController = new ProfileController();
const sessionController = new SessionController();

router.use(authorizedMiddleware);

router.get("/", profileController.getMe);
router.put("/", profileController.updateMe);
router.delete("/", profileController.deleteMe);
router.post("/onboarding", profileController.submitOnboarding);
router.get("/learned-signs", profileController.getLearnedSigns);

router.get("/sessions", sessionController.list);
router.post("/sessions/revoke-others", sessionController.revokeOthers);
router.delete("/sessions/:id", sessionController.revoke);

export default router;
