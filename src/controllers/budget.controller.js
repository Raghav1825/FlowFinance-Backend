import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Budget } from "../models/budget.model.js";
import { Category } from "../models/category.model.js";
import { Transaction } from "../models/transaction.model.js";

// Helper function to calculate date range for budget periods
const getDateRangeForPeriod = (period) => {
    const now = new Date();
    let startDate;
    let endDate;

    if (period === "weekly") {
        const day = now.getDay();
        const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday start
        startDate = new Date(now.getFullYear(), now.getMonth(), diff, 0, 0, 0, 0);
        endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + 6);
        endDate.setHours(23, 59, 59, 999);
    } else if (period === "yearly") {
        startDate = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    } else {
        // default: 'monthly'
        startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    }

    return { startDate, endDate };
};

const createBudget = asyncHandler(async (req, res) => {
    const { category_id, amountLimit, period = "monthly" } = req.body;

    if (!category_id) {
        throw new ApiError(400, "category_id is required");
    }

    if (!mongoose.isValidObjectId(category_id)) {
        throw new ApiError(400, "Invalid category_id");
    }

    if (amountLimit === undefined || amountLimit === null || isNaN(amountLimit) || Number(amountLimit) <= 0) {
        throw new ApiError(400, "amountLimit is required and must be a positive number");
    }

    const normalizedPeriod = period.toLowerCase();
    if (!["monthly", "weekly", "yearly"].includes(normalizedPeriod)) {
        throw new ApiError(400, "period must be one of: monthly, weekly, yearly");
    }

    // Verify category exists and belongs to the user or is a system category
    const category = await Category.findOne({
        _id: category_id,
        $or: [
            { user_id: req.user._id },
            { user_id: null },
            { user_id: { $exists: false } }
        ]
    });

    if (!category) {
        throw new ApiError(404, "Category not found");
    }

    // Check if budget for this category and period already exists for the user
    const existingBudget = await Budget.findOne({
        user_id: req.user._id,
        category_id,
        period: normalizedPeriod
    });

    if (existingBudget) {
        throw new ApiError(409, `A ${normalizedPeriod} budget for this category already exists`);
    }

    const budget = await Budget.create({
        user_id: req.user._id,
        category_id,
        amountLimit: Number(amountLimit),
        period: normalizedPeriod
    });

    const populatedBudget = await Budget.findById(budget._id).populate(
        "category_id",
        "categoryName type icon color"
    );

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Budget created successfully",
                populatedBudget
            )
        );
});

// @desc    Get all budgets for current user with spending progress
// @route   GET /api/v1/budgets/get-budgets
// @access  Private
const getBudgets = asyncHandler(async (req, res) => {
    const { period, category_id } = req.query;

    const filter = { user_id: req.user._id };

    if (period) {
        const normalizedPeriod = period.toLowerCase();
        if (!["monthly", "weekly", "yearly"].includes(normalizedPeriod)) {
            throw new ApiError(400, "period must be one of: monthly, weekly, yearly");
        }
        filter.period = normalizedPeriod;
    }

    if (category_id) {
        if (!mongoose.isValidObjectId(category_id)) {
            throw new ApiError(400, "Invalid category_id");
        }
        filter.category_id = category_id;
    }

    const budgets = await Budget.find(filter)
        .populate("category_id", "categoryName type icon color")
        .sort({ createdAt: -1 });

    // Calculate real-time spending for each budget within its current period
    const budgetsWithProgress = await Promise.all(
        budgets.map(async (budget) => {
            const { startDate, endDate } = getDateRangeForPeriod(budget.period);

            const categoryId = budget.category_id?._id || budget.category_id;

            const spendingAggregation = await Transaction.aggregate([
                {
                    $match: {
                        user_id: new mongoose.Types.ObjectId(req.user._id),
                        category_id: new mongoose.Types.ObjectId(categoryId),
                        type: "expense",
                        $or: [
                            { date: { $gte: startDate, $lte: endDate } },
                            { date: { $exists: false }, createdAt: { $gte: startDate, $lte: endDate } }
                        ]
                    }
                },
                {
                    $group: {
                        _id: null,
                        totalSpent: { $sum: "$amount" }
                    }
                }
            ]);

            const spentAmount = spendingAggregation[0]?.totalSpent || 0;
            const remainingAmount = Math.max(0, budget.amountLimit - spentAmount);
            const percentageUsed = budget.amountLimit > 0
                ? Number(((spentAmount / budget.amountLimit) * 100).toFixed(2))
                : 0;

            return {
                ...budget.toObject(),
                spentAmount,
                remainingAmount,
                percentageUsed,
                isOverBudget: spentAmount > budget.amountLimit,
                periodStartDate: startDate,
                periodEndDate: endDate
            };
        })
    );

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Budgets fetched successfully",
                budgetsWithProgress
            )
        );
});

// @desc    Get single budget by ID with spending progress
// @route   GET /api/v1/budgets/get-budget/:budgetId
// @access  Private
const getBudgetById = asyncHandler(async (req, res) => {
    const { budgetId } = req.params;

    if (!mongoose.isValidObjectId(budgetId)) {
        throw new ApiError(400, "Invalid budget ID");
    }

    const budget = await Budget.findOne({
        _id: budgetId,
        user_id: req.user._id
    }).populate("category_id", "categoryName type icon color");

    if (!budget) {
        throw new ApiError(404, "Budget not found");
    }

    const { startDate, endDate } = getDateRangeForPeriod(budget.period);
    const categoryId = budget.category_id?._id || budget.category_id;

    const spendingAggregation = await Transaction.aggregate([
        {
            $match: {
                user_id: new mongoose.Types.ObjectId(req.user._id),
                category_id: new mongoose.Types.ObjectId(categoryId),
                type: "expense",
                $or: [
                    { date: { $gte: startDate, $lte: endDate } },
                    { date: { $exists: false }, createdAt: { $gte: startDate, $lte: endDate } }
                ]
            }
        },
        {
            $group: {
                _id: null,
                totalSpent: { $sum: "$amount" }
            }
        }
    ]);

    const spentAmount = spendingAggregation[0]?.totalSpent || 0;
    const remainingAmount = Math.max(0, budget.amountLimit - spentAmount);
    const percentageUsed = budget.amountLimit > 0
        ? Number(((spentAmount / budget.amountLimit) * 100).toFixed(2))
        : 0;

    const budgetWithProgress = {
        ...budget.toObject(),
        spentAmount,
        remainingAmount,
        percentageUsed,
        isOverBudget: spentAmount > budget.amountLimit,
        periodStartDate: startDate,
        periodEndDate: endDate
    };

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Budget fetched successfully",
                budgetWithProgress
            )
        );
});

// @desc    Update a budget
// @route   PATCH /api/v1/budgets/update-budget/:budgetId
// @access  Private
const updateBudget = asyncHandler(async (req, res) => {
    const { budgetId } = req.params;
    const { category_id, amountLimit, period } = req.body;

    if (!mongoose.isValidObjectId(budgetId)) {
        throw new ApiError(400, "Invalid budget ID");
    }

    const budget = await Budget.findOne({
        _id: budgetId,
        user_id: req.user._id
    });

    if (!budget) {
        throw new ApiError(404, "Budget not found");
    }

    const updates = {};

    if (amountLimit !== undefined) {
        if (isNaN(amountLimit) || Number(amountLimit) <= 0) {
            throw new ApiError(400, "amountLimit must be a positive number");
        }
        updates.amountLimit = Number(amountLimit);
    }

    if (period !== undefined) {
        const normalizedPeriod = period.toLowerCase();
        if (!["monthly", "weekly", "yearly"].includes(normalizedPeriod)) {
            throw new ApiError(400, "period must be one of: monthly, weekly, yearly");
        }
        updates.period = normalizedPeriod;
    }

    if (category_id !== undefined) {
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

        if (!category) {
            throw new ApiError(404, "Category not found");
        }

        updates.category_id = category_id;
    }

    // Check duplicate if category or period is changing
    const targetCategory = updates.category_id || budget.category_id;
    const targetPeriod = updates.period || budget.period;

    if (updates.category_id || updates.period) {
        const duplicateBudget = await Budget.findOne({
            _id: { $ne: budgetId },
            user_id: req.user._id,
            category_id: targetCategory,
            period: targetPeriod
        });

        if (duplicateBudget) {
            throw new ApiError(409, `A ${targetPeriod} budget for this category already exists`);
        }
    }

    Object.assign(budget, updates);
    await budget.save();

    const updatedBudget = await Budget.findById(budgetId).populate(
        "category_id",
        "categoryName type icon color"
    );

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Budget updated successfully",
                updatedBudget
            )
        );
});

// @desc    Delete a budget
// @route   DELETE /api/v1/budgets/delete-budget/:budgetId
// @access  Private
const deleteBudget = asyncHandler(async (req, res) => {
    const { budgetId } = req.params;

    if (!mongoose.isValidObjectId(budgetId)) {
        throw new ApiError(400, "Invalid budget ID");
    }

    const budget = await Budget.findOneAndDelete({
        _id: budgetId,
        user_id: req.user._id
    });

    if (!budget) {
        throw new ApiError(404, "Budget not found");
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Budget deleted successfully",
                {}
            )
        );
});

export {
    createBudget,
    getBudgets,
    getBudgetById,
    updateBudget,
    deleteBudget
};
