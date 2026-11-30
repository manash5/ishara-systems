import { Router } from "express";
import { SignController } from "../controllers/sign.controller";

const router = Router();
const signController = new SignController();

// Public for now. When auth lands, add here: router.use(authorizedMiddleware);

router.get("/", signController.listSigns);
router.get("/:slug", signController.getSign);

export default router;
