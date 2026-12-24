import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import {
    getInsights,
    generateInsight,
    deleteInsight
} from "../controllers/insight.controller.js";

const router = Router();

// Protect all insight routes with JWT authentication
router.use(verifyJWT);

router.route("/").get(getInsights);
router.route("/generate").post(generateInsight);
router.route("/:insightId").delete(deleteInsight);

export default router;
