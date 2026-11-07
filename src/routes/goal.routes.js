import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import {
    createGoal,
    getGoals,
    getGoalById,
    contributeToGoal,
    updateGoal,
    deleteGoal
} from "../controllers/goal.controller.js";

const router = Router();

// Secured routes (separated named endpoints matching project style)
router.route("/create-goal").post(verifyJWT, createGoal);
router.route("/get-goals").get(verifyJWT, getGoals);
router.route("/get-goal/:goalId").get(verifyJWT, getGoalById);
router.route("/contribute-goal/:goalId").post(verifyJWT, contributeToGoal);
router.route("/update-goal/:goalId").patch(verifyJWT, updateGoal);
router.route("/delete-goal/:goalId").delete(verifyJWT, deleteGoal);



export default router;

