import mongoose from "mongoose";
import { User } from "../models/user.model.js";
import { Budget } from "../models/budget.model.js";
import { Transaction } from "../models/transaction.model.js";
import { Insight } from "../models/insight.model.js";
import {
    sendBudgetAlertEmail,
    sendGoalMilestoneEmail,
    sendWeeklySummaryEmail
} from "../utils/sendMail.js";

// Helper to calculate start/end dates for a budget period
const getBudgetPeriodRange = (period) => {
    const now = new Date();
    let startDate;
    let endDate;

    if (period === "weekly") {
        const day = now.getDay();
        const diff = now.getDate() - day + (day === 0 ? -6 : 1);
        startDate = new Date(now.getFullYear(), now.getMonth(), diff, 0, 0, 0, 0);
        endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + 6);
        endDate.setHours(23, 59, 59, 999);
    } else if (period === "yearly") {
        startDate = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    } else {
        startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    }

    return { startDate, endDate };
};

// Triggered after adding an expense transaction
export const checkBudgetAlerts = async (user, categoryId) => {
    if (!user?.notification?.budgetAlerts || !categoryId) return;

    const budgets = await Budget.find({
        user_id: user._id,
        category_id: categoryId
    }).populate("category_id", "categoryName");

    if (budgets.length === 0) return;

    const userObjectId = new mongoose.Types.ObjectId(user._id);
    const categoryObjectId = new mongoose.Types.ObjectId(categoryId);

    for (const budget of budgets) {
        const { startDate, endDate } = getBudgetPeriodRange(budget.period);

        const agg = await Transaction.aggregate([
            {
                $match: {
                    user_id: userObjectId,
                    category_id: categoryObjectId,
                    type: "expense",
                    $or: [
                        { date: { $gte: startDate, $lte: endDate } },
                        { date: { $exists: false }, createdAt: { $gte: startDate, $lte: endDate } }
                    ]
                }
            },
            { $group: { _id: null, totalSpent: { $sum: "$amount" } } }
        ]);

        const spent = agg[0]?.totalSpent || 0;
        const limit = budget.amountLimit;
        if (limit <= 0) continue;

        const percentage = Number(((spent / limit) * 100).toFixed(1));
        if (percentage < 80) continue;

        // Avoid sending duplicate BudgetWarning alerts for the same budget in the same period
        const existingAlert = await Insight.findOne({
            user_id: user._id,
            insightType: "BudgetWarning",
            reference_id: budget._id,
            createdAt: { $gte: startDate, $lte: endDate }
        });

        // If already warned once, only send again if it newly exceeded 100%
        if (existingAlert && (percentage < 100 || existingAlert.summaryText.includes("exceeded"))) {
            continue;
        }

        const categoryName = budget.category_id?.categoryName || "this category";
        const exceeded = percentage >= 100;
        const summaryText = exceeded
            ? `You have exceeded your ${budget.period} ${categoryName} budget (${spent.toFixed(2)} of ${limit.toFixed(2)}, ${percentage}%).`
            : `You have used ${percentage}% of your ${budget.period} ${categoryName} budget (${spent.toFixed(2)} of ${limit.toFixed(2)}).`;
        const adviceText = exceeded
            ? `Consider pausing non-essential ${categoryName} spending until the next ${budget.period} cycle.`
            : `Keep an eye on upcoming ${categoryName} expenses to stay within your limit.`;

        await Insight.create({
            user_id: user._id,
            insightType: "BudgetWarning",
            reference_id: budget._id,
            summaryText,
            adviceText
        });

        await sendBudgetAlertEmail(user.email, {
            fullName: user.fullName,
            categoryName,
            period: budget.period,
            spent,
            limit,
            percentage
        });
    }
};

// Triggered after contributing to a goal
export const checkGoalMilestone = async (user, goal, previousTotal) => {
    if (!user?.notification?.goalMilestones || !goal?.targetAmount) return;

    const prevPct = (previousTotal / goal.targetAmount) * 100;
    const currPct = (goal.currentTotal / goal.targetAmount) * 100;

    // Pick the highest milestone newly crossed in this contribution
    const milestones = [100, 75, 50];
    const reachedMilestone = milestones.find((m) => prevPct < m && currPct >= m);
    if (!reachedMilestone) return;

    const summaryText =
        reachedMilestone === 100
            ? `Congratulations! You completed your goal "${goal.goalName}" (${goal.currentTotal.toFixed(2)} / ${goal.targetAmount.toFixed(2)}).`
            : `You reached ${reachedMilestone}% of your goal "${goal.goalName}" (${goal.currentTotal.toFixed(2)} / ${goal.targetAmount.toFixed(2)}).`;
    const adviceText =
        reachedMilestone === 100
            ? "Consider setting a new savings goal to keep your momentum going."
            : `Only ${(goal.targetAmount - goal.currentTotal).toFixed(2)} left to reach your target!`;

    await Insight.create({
        user_id: user._id,
        insightType: "GoalMilestone",
        reference_id: goal._id,
        summaryText,
        adviceText
    });

    await sendGoalMilestoneEmail(user.email, {
        fullName: user.fullName,
        goalName: goal.goalName,
        milestone: reachedMilestone,
        currentTotal: goal.currentTotal,
        targetAmount: goal.targetAmount
    });
};

// Executed by weekly cron job for all opted-in users
export const sendWeeklySummaries = async () => {
    const users = await User.find({
        "notification.weeklySummary": true,
        isEmailVerified: { $ne: false }
    }).select("fullName email");

    if (users.length === 0) return;

    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(endDate.getDate() - 7);
    startDate.setHours(0, 0, 0, 0);

    for (const user of users) {
        try {
            const userObjectId = new mongoose.Types.ObjectId(user._id);

            const [totalsAgg, topCatAgg] = await Promise.all([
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
                            totalSpent: { $sum: "$amount" }
                        }
                    },
                    { $sort: { totalSpent: -1 } },
                    { $limit: 1 },
                    {
                        $lookup: {
                            from: "categories",
                            localField: "_id",
                            foreignField: "_id",
                            as: "category"
                        }
                    },
                    { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } }
                ])
            ]);

            let totalIncome = 0;
            let totalExpense = 0;
            let txCount = 0;

            for (const row of totalsAgg) {
                txCount += row.count;
                if (row._id === "income") totalIncome = row.total;
                else if (row._id === "expense") totalExpense = row.total;
            }

            // Skip users with no activity this week
            if (txCount === 0) continue;

            const netSavings = totalIncome - totalExpense;
            const topCategory = topCatAgg[0]?.category?.categoryName
                ? `${topCatAgg[0].category.categoryName} (${topCatAgg[0].totalSpent.toFixed(2)})`
                : null;

            const summaryText = `This week you earned ${totalIncome.toFixed(2)} and spent ${totalExpense.toFixed(2)} (net: ${netSavings.toFixed(2)}).${topCategory ? ` Your top spending category was ${topCategory}.` : ""}`;
            const adviceText =
                netSavings >= 0
                    ? "Great job staying positive this week! Consider moving some of your surplus toward an active goal."
                    : "Your expenses exceeded your income this week. Review your top spending category to get back on track.";

            await Insight.create({
                user_id: user._id,
                insightType: "GeneralAdvice",
                summaryText,
                adviceText
            });

            await sendWeeklySummaryEmail(user.email, {
                fullName: user.fullName,
                totalIncome,
                totalExpense,
                netSavings,
                topCategory,
                summaryText,
                adviceText
            });
        } catch (error) {
            console.error(`Weekly summary failed for user ${user._id}:`, error);
        }
    }
};
