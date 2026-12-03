import { Router } from "express";
import { AdminContentController } from "../../controllers/admin/admin-content.controller";
import { AdminStatsController } from "../../controllers/admin/admin-stats.controller";
import { AdminUserController } from "../../controllers/admin/admin-user.controller";
import { adminMiddleware, authorizedMiddleware } from "../../middleware/auth.middleware";

const router = Router();
const users = new AdminUserController();
const content = new AdminContentController();
const stats = new AdminStatsController();

// Everything under /api/v1/admin: a live session of an admin account.
router.use(authorizedMiddleware, adminMiddleware);

router.get("/stats", stats.overview);

router.get("/users", users.list);
router.get("/users/:id", users.get);
router.patch("/users/:id", users.update);
router.delete("/users/:id", users.delete);
router.delete("/users/:id/sessions", users.revokeSessions);

router.get("/signs", content.listSigns);
router.get("/signs/:id", content.getSign);
router.patch("/signs/:id", content.updateSign);

router.get("/curriculum", content.outline);
router.patch("/units/:id", content.updateUnit);
router.patch("/lessons/:id", content.updateLesson);
router.get("/lessons/:id/exercises", content.exercises);

export default router;
