import mongoose from "mongoose";
import { GoogleGenAI, Type } from "@google/genai";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Insight } from "../models/insight.model.js";
import { Transaction } from "../models/transaction.model.js";
import { Budget } from "../models/budget.model.js";
import { Goal } from "../models/goal.model.js";

const VALID_REQUEST_TYPES = ["Monthly", "Goal", "Weekly"];
const VALID_SCHEMA_INSIGHT_TYPES = [
    "BudgetWarning",
    "GoalMilestone",
    "TripSummary",
    "Anomaly",
    "GeneralAdvice"
];

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

// Cooldown between AI insight generations (in hours).
// Default: 24 hours. Set INSIGHT_COOLDOWN_HOURS=0 in .env to disable during testing.
const INSIGHT_COOLDOWN_HOURS = Number(process.env.INSIGHT_COOLDOWN_HOURS ?? 24);

// Helper to get the date window for Monthly (last 30 days) or Weekly (last 7 days)
const getDateWindow = (requestType) => {
    const endDate = new Date();
    const startDate = new Date();
    const days = requestType === "Weekly" ? 7 : 30;
    startDate.setDate(endDate.getDate() - days);
    startDate.setHours(0, 0, 0, 0);
    return { startDate, endDate, days };
};

// @desc    Fetch saved insight cards for the authenticated user
// @route   GET /api/v1/insights
// @access  Private
const getInsights = asyncHandler(async (req, res) => {
    const { insightType, limit = 5 } = req.query;

    const filter = { user_id: req.user._id };

    if (insightType) {
        if (!VALID_SCHEMA_INSIGHT_TYPES.includes(insightType)) {
            throw new ApiError(
                400,
                `insightType must be one of: ${VALID_SCHEMA_INSIGHT_TYPES.join(", ")}`
            );
        }
        filter.insightType = insightType;
    }

    const parsedLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 5));

    const insights = await Insight.find(filter)
        .sort({ createdAt: -1 })
        .limit(parsedLimit)
        .lean();

    // Safely attach goal details for GoalMilestone insights that have a reference_id
    const goalIds = insights
        .filter((item) => item.insightType === "GoalMilestone" && item.reference_id)
        .map((item) => item.reference_id);

    if (goalIds.length > 0) {
        const goals = await Goal.find({
            _id: { $in: goalIds },
            user_id: req.user._id
        })
            .select("goalName targetAmount currentTotal targetDate status")
            .lean();

        const goalMap = new Map(goals.map((g) => [g._id.toString(), g]));

        for (const item of insights) {
            if (item.insightType === "GoalMilestone" && item.reference_id) {
                const matchedGoal = goalMap.get(item.reference_id.toString());
                if (matchedGoal) {
                    item.reference_id = matchedGoal;
                }
            }
        }
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Insights fetched successfully",
                insights
            )
        );
});

// @desc    Generate a new personalized AI financial insight using Google Gemini
// @route   POST /api/v1/insights/generate
// @access  Private
const generateInsight = asyncHandler(async (req, res) => {
    const { insightType = "Monthly", goalId } = req.body;

    if (!VALID_REQUEST_TYPES.includes(insightType)) {
        throw new ApiError(
            400,
            `insightType must be one of: ${VALID_REQUEST_TYPES.join(", ")}`
        );
    }

    // ------------------------------------------------------------------
    // Cooldown Check — Return cached insight if within cooldown window
    // ------------------------------------------------------------------
    if (INSIGHT_COOLDOWN_HOURS > 0) {
        const cooldownMs = INSIGHT_COOLDOWN_HOURS * 60 * 60 * 1000;
        const cooldownSince = new Date(Date.now() - cooldownMs);

        const cooldownFilter = {
            user_id: req.user._id,
            createdAt: { $gte: cooldownSince }
        };

        if (insightType === "Goal") {
            if (!goalId || !mongoose.isValidObjectId(goalId)) {
                throw new ApiError(400, "A valid goalId is required for Goal insights");
            }
            cooldownFilter.insightType = "GoalMilestone";
            cooldownFilter.reference_id = goalId;
        } else {
            cooldownFilter.insightType = { $in: ["GeneralAdvice", "BudgetWarning"] };
        }

        const recentInsight = await Insight.findOne(cooldownFilter).sort({ createdAt: -1 });
        if (recentInsight) {
            const elapsedMs = Date.now() - new Date(recentInsight.createdAt).getTime();
            const remainingMs = Math.max(0, cooldownMs - elapsedMs);
            const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
            const remainingMinutes = Math.ceil((remainingMs % (60 * 60 * 1000)) / (60 * 1000));

            return res
                .status(200)
                .json(
                    new ApiResponse(
                        200,
                        `Showing cached insight. You can generate a new one in ${remainingHours}h ${remainingMinutes}m.`,
                        recentInsight
                    )
                );
        }
    }

    const userObjectId = new mongoose.Types.ObjectId(req.user._id);
    const currency = req.user.preferences?.currency || "USD";

    let financialContext = {};
    let storedInsightType = "GeneralAdvice";
    let referenceId = null;

    // ------------------------------------------------------------------
    // Step 1 — Gather Financial Context via MongoDB Aggregation
    // ------------------------------------------------------------------
    if (insightType === "Monthly" || insightType === "Weekly") {
        const { startDate, endDate, days } = getDateWindow(insightType);

        const [totalsAgg, categoryAgg, budgets] = await Promise.all([
            // Total income and expense (explicitly excluding 'transfer' from expense)
            Transaction.aggregate([
                {
                    $match: {
                        user_id: userObjectId,
                        date: { $gte: startDate, $lte: endDate },
                        type: { $in: ["income", "expense"] }
                    }
                },
                {
                    $group: {
                        _id: "$type",
                        total: { $sum: "$amount" },
                        count: { $sum: 1 }
                    }
                }
            ]),
            // Spending breakdown grouped by category
            Transaction.aggregate([
                {
                    $match: {
                        user_id: userObjectId,
                        date: { $gte: startDate, $lte: endDate },
                        type: "expense"
                    }
                },
                {
                    $group: {
                        _id: "$category_id",
                        totalSpent: { $sum: "$amount" },
                        transactionCount: { $sum: 1 }
                    }
                },
                {
                    $lookup: {
                        from: "categories",
                        localField: "_id",
                        foreignField: "_id",
                        as: "category"
                    }
                },
                {
                    $unwind: {
                        path: "$category",
                        preserveNullAndEmptyArrays: true
                    }
                },
                {
                    $project: {
                        category_id: "$_id",
                        categoryName: { $ifNull: ["$category.categoryName", "Uncategorized"] },
                        totalSpent: 1,
                        transactionCount: 1
                    }
                },
                { $sort: { totalSpent: -1 } }
            ]),
            // User budgets with category names
            Budget.find({ user_id: req.user._id })
                .populate("category_id", "categoryName")
                .lean()
        ]);

        let totalIncome = 0;
        let totalExpense = 0;
        let transactionCount = 0;

        for (const row of totalsAgg) {
            transactionCount += row.count;
            if (row._id === "income") totalIncome = row.total;
            else if (row._id === "expense") totalExpense = row.total;
        }

        // Step 2 — Handle insufficient data gracefully without calling the LLM
        if (transactionCount === 0) {
            return res
                .status(200)
                .json(
                    new ApiResponse(
                        200,
                        `Not enough transaction data in the last ${days} days to generate a ${insightType} insight. Add some income or expense transactions first.`,
                        null
                    )
                );
        }

        const spentByCategoryMap = new Map(
            categoryAgg.map((item) => [item.category_id.toString(), item.totalSpent])
        );

        let hasExceededBudget = false;
        const budgetComparisons = budgets.map((budget) => {
            const catId = (budget.category_id?._id || budget.category_id)?.toString();
            const spent = spentByCategoryMap.get(catId) || 0;
            const exceeded = spent > budget.amountLimit;
            if (exceeded) hasExceededBudget = true;

            return {
                categoryName: budget.category_id?.categoryName || "Unknown",
                period: budget.period,
                amountLimit: budget.amountLimit,
                spentInWindow: spent,
                remaining: Number((budget.amountLimit - spent).toFixed(2)),
                exceeded
            };
        });

        // Map to the existing Insight model enum
        storedInsightType = hasExceededBudget ? "BudgetWarning" : "GeneralAdvice";

        financialContext = {
            reportType: insightType,
            currency,
            windowDays: days,
            startDate: startDate.toISOString().split("T")[0],
            endDate: endDate.toISOString().split("T")[0],
            totalIncome: Number(totalIncome.toFixed(2)),
            totalExpense: Number(totalExpense.toFixed(2)),
            netCashFlow: Number((totalIncome - totalExpense).toFixed(2)),
            categoryBreakdown: categoryAgg.map((c) => ({
                categoryName: c.categoryName,
                totalSpent: Number(c.totalSpent.toFixed(2)),
                transactionCount: c.transactionCount
            })),
            budgetComparisons
        };
    } else if (insightType === "Goal") {
        if (!goalId || !mongoose.isValidObjectId(goalId)) {
            throw new ApiError(400, "A valid goalId is required for Goal insights");
        }

        const goal = await Goal.findOne({
            _id: goalId,
            user_id: req.user._id
        }).lean();

        if (!goal) {
            throw new ApiError(404, "Goal not found");
        }

        const { startDate, endDate } = getDateWindow("Monthly");

        const recentSavingsAgg = await Transaction.aggregate([
            {
                $match: {
                    user_id: userObjectId,
                    date: { $gte: startDate, $lte: endDate },
                    type: { $in: ["income", "expense"] }
                }
            },
            {
                $group: {
                    _id: "$type",
                    total: { $sum: "$amount" }
                }
            }
        ]);

        let monthlyIncome = 0;
        let monthlyExpense = 0;

        for (const row of recentSavingsAgg) {
            if (row._id === "income") monthlyIncome = row.total;
            else if (row._id === "expense") monthlyExpense = row.total;
        }

        const remainingAmount = Math.max(0, goal.targetAmount - (goal.currentTotal || 0));
        const progressPercentage =
            goal.targetAmount > 0
                ? Number((((goal.currentTotal || 0) / goal.targetAmount) * 100).toFixed(2))
                : 0;

        let daysLeft = null;
        if (goal.targetDate) {
            const msPerDay = 1000 * 60 * 60 * 24;
            daysLeft = Math.ceil((new Date(goal.targetDate).getTime() - Date.now()) / msPerDay);
        }

        storedInsightType = "GoalMilestone";
        referenceId = goal._id;

        financialContext = {
            reportType: "Goal",
            currency,
            goalName: goal.goalName,
            status: goal.status,
            targetAmount: goal.targetAmount,
            currentTotal: goal.currentTotal || 0,
            remainingAmount: Number(remainingAmount.toFixed(2)),
            progressPercentage,
            targetDate: goal.targetDate
                ? new Date(goal.targetDate).toISOString().split("T")[0]
                : null,
            daysLeft,
            recent30DayIncome: Number(monthlyIncome.toFixed(2)),
            recent30DayExpense: Number(monthlyExpense.toFixed(2)),
            recentMonthlyNetSavings: Number((monthlyIncome - monthlyExpense).toFixed(2))
        };
    }

    // ------------------------------------------------------------------
    // Step 3 — Call Google Gemini API (@google/genai) with Structured JSON
    // ------------------------------------------------------------------
    if (!process.env.GEMINI_API_KEY) {
        throw new ApiError(500, "GEMINI_API_KEY is not configured in environment variables");
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const systemInstruction = `You are a concise, practical personal finance coach.
Analyze the provided JSON financial summary (currency: ${currency}) and respond with:
- summaryText: 1-2 concise sentences summarizing the key pattern or trajectory using exact numbers and the currency code.
- adviceText: 1-2 actionable, specific sentences of financial advice tailored to the numbers.
Keep the tone supportive, clear, and free of jargon.`;

    let aiOutput;
    try {
        const response = await ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: `Financial Summary:\n${JSON.stringify(financialContext, null, 2)}`,
            config: {
                systemInstruction,
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        summaryText: {
                            type: Type.STRING,
                            description: "1-2 concise sentences summarizing the key pattern or trajectory with exact numbers."
                        },
                        adviceText: {
                            type: Type.STRING,
                            description: "1-2 actionable, specific sentences of financial advice."
                        }
                    },
                    required: ["summaryText", "adviceText"]
                }
            }
        });

        const rawText = response?.text;
        if (!rawText) {
            throw new Error("Empty response from Gemini API");
        }

        aiOutput = JSON.parse(rawText);

        if (!aiOutput?.summaryText || !aiOutput?.adviceText) {
            throw new Error("Gemini response missing required fields (summaryText, adviceText)");
        }
    } catch (error) {
        console.error("Gemini AI generation error:", error);

        let cleanMessage = "Failed to generate financial insight from AI service. Please try again later.";
        if (error?.message) {
            try {
                const parsed = JSON.parse(error.message);
                cleanMessage = parsed?.error?.message || cleanMessage;
            } catch {
                cleanMessage = error.message;
            }
        }

        throw new ApiError(502, cleanMessage);
    }

    // ------------------------------------------------------------------
    // Step 4 — Save & Return the Insight Document
    // ------------------------------------------------------------------
    const insight = await Insight.create({
        user_id: req.user._id,
        insightType: storedInsightType,
        reference_id: referenceId || undefined,
        summaryText: aiOutput.summaryText.trim(),
        adviceText: aiOutput.adviceText.trim()
    });

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Financial insight generated successfully",
                insight
            )
        );
});

// @desc    Delete/dismiss a saved insight card
// @route   DELETE /api/v1/insights/:insightId
// @access  Private
const deleteInsight = asyncHandler(async (req, res) => {
    const { insightId } = req.params;

    if (!mongoose.isValidObjectId(insightId)) {
        throw new ApiError(400, "Invalid insight ID");
    }

    const insight = await Insight.findOneAndDelete({
        _id: insightId,
        user_id: req.user._id
    });

    if (!insight) {
        throw new ApiError(404, "Insight not found");
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Insight deleted successfully",
                {}
            )
        );
});

export {
    getInsights,
    generateInsight,
    deleteInsight
};
