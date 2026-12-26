import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Goal } from "../models/goal.model.js";
import { Transaction } from "../models/transaction.model.js";
import { Category } from "../models/category.model.js";
import { checkGoalMilestone } from "../services/notification.service.js";

// Helper function to format goal with progress details
const formatGoalWithProgress = (goal) => {
    const goalObj = goal.toObject ? goal.toObject() : goal;
    const currentTotal = goalObj.currentTotal || 0;
    const targetAmount = goalObj.targetAmount || 0;

    const remainingAmount = Math.max(0, targetAmount - currentTotal);
    const progressPercentage = targetAmount > 0
        ? Math.min(100, Number(((currentTotal / targetAmount) * 100).toFixed(2)))
        : 0;

    return {
        ...goalObj,
        remainingAmount,
        progressPercentage,
        isCompleted: currentTotal >= targetAmount
    };
};

const createGoal = asyncHandler(async (req, res) => {
    const { goalName, targetAmount, description, targetDate, icon, currentTotal = 0 } = req.body;

    if (!goalName || !goalName.trim()) {
        throw new ApiError(400, "goalName is required");
    }

    if (targetAmount === undefined || targetAmount === null || isNaN(targetAmount) || Number(targetAmount) <= 0) {
        throw new ApiError(400, "targetAmount is required and must be a positive number");
    }

    const trimmedName = goalName.trim();
    const parsedTargetAmount = Number(targetAmount);
    const parsedCurrentTotal = Math.max(0, Number(currentTotal) || 0);

    // Prevent duplicate in-progress goal with same name for the user
    const existingGoal = await Goal.findOne({
        user_id: req.user._id,
        goalName: { $regex: new RegExp(`^${trimmedName}$`, "i") },
        status: "in_progress"
    });

    if (existingGoal) {
        throw new ApiError(409, `An active goal with the name '${trimmedName}' already exists`);
    }

    const status = parsedCurrentTotal >= parsedTargetAmount ? "completed" : "in_progress";

    const goal = await Goal.create({
        user_id: req.user._id,
        goalName: trimmedName,
        targetAmount: parsedTargetAmount,
        currentTotal: parsedCurrentTotal,
        description: description?.trim() || "",
        targetDate: targetDate ? new Date(targetDate) : undefined,
        icon: icon?.trim() || "",
        status
    });

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Goal created successfully",
                formatGoalWithProgress(goal)
            )
        );
});

const getGoals = asyncHandler(async (req, res) => {
    const { status, search } = req.query;

    const filter = { user_id: req.user._id };

    if (status) {
        const normalizedStatus = status.toLowerCase();
        if (!["in_progress", "completed", "cancelled"].includes(normalizedStatus)) {
            throw new ApiError(400, "status must be 'in_progress', 'completed', or 'cancelled'");
        }
        filter.status = normalizedStatus;
    }

    if (search && search.trim()) {
        filter.goalName = { $regex: search.trim(), $options: "i" };
    }

    const goals = await Goal.find(filter).sort({ createdAt: -1 });

    const goalsWithProgress = goals.map(formatGoalWithProgress);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Goals fetched successfully",
                goalsWithProgress
            )
        );
});


const getGoalById = asyncHandler(async (req, res) => {
    const { goalId } = req.params;

    if (!mongoose.isValidObjectId(goalId)) {
        throw new ApiError(400, "Invalid goal ID");
    }

    const goal = await Goal.findOne({
        _id: goalId,
        user_id: req.user._id
    });

    if (!goal) {
        throw new ApiError(404, "Goal not found");
    }

    // Retrieve transactions linked to this goal
    const linkedTransactions = await Transaction.find({
        goal_id: goalId,
        user_id: req.user._id
    })
        .populate("category_id", "categoryName type icon color")
        .sort({ createdAt: -1 });

    const goalWithProgress = {
        ...formatGoalWithProgress(goal),
        contributions: linkedTransactions
    };

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Goal fetched successfully",
                goalWithProgress
            )
        );
});


const contributeToGoal = asyncHandler(async (req, res) => {
    const { goalId } = req.params;
    const { amount, category_id, description, notes } = req.body;

    if (!mongoose.isValidObjectId(goalId)) {
        throw new ApiError(400, "Invalid goal ID");
    }

    if (amount === undefined || amount === null || isNaN(amount) || Number(amount) <= 0) {
        throw new ApiError(400, "amount is required and must be a positive number");
    }

    const goal = await Goal.findOne({
        _id: goalId,
        user_id: req.user._id
    });

    if (!goal) {
        throw new ApiError(404, "Goal not found");
    }

    if (goal.status === "cancelled") {
        throw new ApiError(400, "Cannot contribute to a cancelled goal");
    }

    const contributionAmount = Number(amount);
    const previousTotal = goal.currentTotal;
    goal.currentTotal += contributionAmount;

    if (goal.currentTotal >= goal.targetAmount) {
        goal.status = "completed";
    }

    await goal.save();

    // Non-blocking goal milestone notification check
    checkGoalMilestone(req.user, goal, previousTotal).catch((err) =>
        console.error("Goal milestone check failed:", err)
    );

    // If category_id is provided, automatically record a transaction for audit history
    let createdTransaction = null;
    if (category_id) {
        if (!mongoose.isValidObjectId(category_id)) {
            throw new ApiError(400, "Invalid category_id");
        }

        const category = await Category.findOne({
            _id: category_id,
            $or: [
                { user_id: req.user._id },
                { user_id: null },
                { user_id: { $exists: false } }
            ]
        });

        if (category) {
            createdTransaction = await Transaction.create({
                user_id: req.user._id,
                type: "expense",
                amount: contributionAmount,
                category_id,
                goal_id: goal._id,
                description: description?.trim() || `Contribution to ${goal.goalName}`,
                notes: notes?.trim() || ""
            });
        }
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Contribution recorded successfully",
                {
                    goal: formatGoalWithProgress(goal),
                    transaction: createdTransaction
                }
            )
        );
});


const updateGoal = asyncHandler(async (req, res) => {
    const { goalId } = req.params;
    const { goalName, description, targetAmount, targetDate, icon, status } = req.body;

    if (!mongoose.isValidObjectId(goalId)) {
        throw new ApiError(400, "Invalid goal ID");
    }

    const goal = await Goal.findOne({
        _id: goalId,
        user_id: req.user._id
    });

    if (!goal) {
        throw new ApiError(404, "Goal not found");
    }

    const updates = {};

    if (goalName !== undefined) {
        if (!goalName.trim()) {
            throw new ApiError(400, "goalName cannot be empty");
        }
        updates.goalName = goalName.trim();
    }

    if (targetAmount !== undefined) {
        if (isNaN(targetAmount) || Number(targetAmount) <= 0) {
            throw new ApiError(400, "targetAmount must be a positive number");
        }
        updates.targetAmount = Number(targetAmount);
    }

    if (description !== undefined) updates.description = description.trim();
    if (icon !== undefined) updates.icon = icon.trim();
    if (targetDate !== undefined) updates.targetDate = targetDate ? new Date(targetDate) : null;

    if (status !== undefined) {
        const normalizedStatus = status.toLowerCase();
        if (!["in_progress", "completed", "cancelled"].includes(normalizedStatus)) {
            throw new ApiError(400, "status must be 'in_progress', 'completed', or 'cancelled'");
        }
        updates.status = normalizedStatus;
    }

    // Auto-update status based on currentTotal vs finalTarget (unless manually cancelled or explicitly overridden)
    const finalTarget = updates.targetAmount || goal.targetAmount;
    if (!updates.status && goal.status !== "cancelled") {
        if (goal.currentTotal >= finalTarget) {
            updates.status = "completed";
        } else if (goal.status === "completed") {
            updates.status = "in_progress";
        }
    }

    Object.assign(goal, updates);
    await goal.save();

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Goal updated successfully",
                formatGoalWithProgress(goal)
            )
        );
});

const deleteGoal = asyncHandler(async (req, res) => {
    const { goalId } = req.params;

    if (!mongoose.isValidObjectId(goalId)) {
        throw new ApiError(400, "Invalid goal ID");
    }

    const goal = await Goal.findOne({
        _id: goalId,
        user_id: req.user._id
    });

    if (!goal) {
        throw new ApiError(404, "Goal not found");
    }

    // Safely unlink any transactions referencing this goal
    await Transaction.updateMany(
        { goal_id: goalId },
        { $unset: { goal_id: 1 } }
    );

    await Goal.findByIdAndDelete(goalId);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Goal deleted successfully",
                {}
            )
        );
});

export {
    createGoal,
    getGoals,
    getGoalById,
    contributeToGoal,
    updateGoal,
    deleteGoal
};
