import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Transaction } from "../models/transaction.model.js";
import { Category } from "../models/category.model.js";
import { Goal } from "../models/goal.model.js";
import { Account } from "../models/account.model.js";
import { uploadOnCloudinary, deleteOnCloudinary, removeLocalFile } from "../utils/cloudinary.js";
import { checkBudgetAlerts } from "../services/notification.service.js";

// Helper to apply (multiplier = 1) or revert (multiplier = -1) account balance changes
const applyAccountBalanceDelta = async ({ type, amount, account_id, toAccount_id }, multiplier = 1) => {
    const numericAmount = Number(amount);
    if (!numericAmount || (!account_id && !toAccount_id)) return;

    const ops = [];
    if (type === "income" && account_id) {
        ops.push(Account.findByIdAndUpdate(account_id, { $inc: { balance: numericAmount * multiplier } }));
    } else if (type === "expense" && account_id) {
        ops.push(Account.findByIdAndUpdate(account_id, { $inc: { balance: -numericAmount * multiplier } }));
    } else if (type === "transfer") {
        if (account_id) {
            ops.push(Account.findByIdAndUpdate(account_id, { $inc: { balance: -numericAmount * multiplier } }));
        }
        if (toAccount_id) {
            ops.push(Account.findByIdAndUpdate(toAccount_id, { $inc: { balance: numericAmount * multiplier } }));
        }
    }

    if (ops.length > 0) {
        await Promise.all(ops);
    }
};

const addTransaction = asyncHandler(async (req, res) => {
    const {
        type,
        amount,
        category_id,
        date,
        description,
        notes,
        goal_id,
        trip_id,
        paidBy,
        account_id,
        toAccount_id,
        splitType,
        splits
    } = req.body;

    const localFilePath = req.file?.path;

    // Helper to safely clean up uploaded file before throwing error
    const abortWithError = (statusCode, message) => {
        if (localFilePath) {
            removeLocalFile(localFilePath);
        }
        throw new ApiError(statusCode, message);
    };

    if (!type || !["income", "expense", "transfer"].includes(type.toLowerCase())) {
        abortWithError(400, "type is required and must be 'income', 'expense', or 'transfer'");
    }

    if (amount === undefined || amount === null || isNaN(amount) || Number(amount) <= 0) {
        abortWithError(400, "amount is required and must be a positive number");
    }

    if (!category_id) {
        abortWithError(400, "category_id is required");
    }

    if (!mongoose.isValidObjectId(category_id)) {
        abortWithError(400, "Invalid category_id");
    }

    // Parse and validate transaction date
    let transactionDate = new Date();
    if (date) {
        const parsedDate = new Date(date);
        if (isNaN(parsedDate.getTime())) {
            abortWithError(400, "Invalid transaction date format");
        }
        transactionDate = parsedDate;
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
        abortWithError(404, "Category not found");
    }

    // Verify goal if provided
    if (goal_id) {
        if (!mongoose.isValidObjectId(goal_id)) {
            abortWithError(400, "Invalid goal_id");
        }
        const goal = await Goal.findOne({
            _id: goal_id,
            user_id: req.user._id
        });
        if (!goal) {
            abortWithError(404, "Goal not found");
        }
    }

    // Parse splits if provided as JSON string (from multipart form-data)
    let parsedSplits = splits;
    if (typeof splits === "string") {
        try {
            parsedSplits = JSON.parse(splits);
        } catch {
            abortWithError(400, "Invalid JSON format for splits");
        }
    }

    // Verify optional accounts belong to the user
    if (account_id) {
        if (!mongoose.isValidObjectId(account_id)) {
            abortWithError(400, "Invalid account_id");
        }
        const account = await Account.findOne({ _id: account_id, user_id: req.user._id });
        if (!account) {
            abortWithError(404, "Account not found");
        }
    }

    if (toAccount_id) {
        if (!mongoose.isValidObjectId(toAccount_id)) {
            abortWithError(400, "Invalid toAccount_id");
        }
        if (account_id && account_id.toString() === toAccount_id.toString()) {
            abortWithError(400, "Source and destination accounts cannot be the same");
        }
        const toAccount = await Account.findOne({ _id: toAccount_id, user_id: req.user._id });
        if (!toAccount) {
            abortWithError(404, "Destination account not found");
        }
    }

    // Handle receipt/bill image upload to Cloudinary if provided
    let bill_image;
    if (localFilePath) {
        const uploadResult = await uploadOnCloudinary(localFilePath);
        if (!uploadResult?.secure_url) {
            abortWithError(500, "Failed to upload receipt image to Cloudinary");
        }
        bill_image = uploadResult.secure_url;
    }

    const transaction = await Transaction.create({
        user_id: req.user._id,
        type: type.toLowerCase(),
        amount: Number(amount),
        category_id,
        date: transactionDate,
        description: description?.trim() || "",
        notes: notes?.trim() || "",
        goal_id: goal_id || undefined,
        trip_id: trip_id || undefined,
        paidBy: paidBy || req.user._id,
        account_id: account_id || undefined,
        toAccount_id: toAccount_id || undefined,
        bill_image: bill_image || undefined,
        splitType: splitType || undefined,
        splits: Array.isArray(parsedSplits) ? parsedSplits : []
    });

    // Update linked account balance(s) if provided
    await applyAccountBalanceDelta({
        type: transaction.type,
        amount: transaction.amount,
        account_id: transaction.account_id,
        toAccount_id: transaction.toAccount_id
    }, 1);

    const populatedTransaction = await Transaction.findById(transaction._id)
        .populate("category_id", "categoryName type icon color")
        .populate("goal_id", "goalName targetAmount currentTotal")
        .populate("account_id", "accountName type icon color")
        .populate("toAccount_id", "accountName type icon color")
        .populate("paidBy", "fullName email");

    // Non-blocking budget alert check for expense transactions
    if (type.toLowerCase() === "expense") {
        checkBudgetAlerts(req.user, category_id).catch((err) =>
            console.error("Budget alert check failed:", err)
        );
    }

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Transaction added successfully",
                populatedTransaction
            )
        );
});

const getTransactions = asyncHandler(async (req, res) => {
    const {
        type,
        category_id,
        goal_id,
        trip_id,
        startDate,
        endDate,
        search,
        page = 1,
        limit = 20,
        sortBy = "date",
        sortOrder = "desc"
    } = req.query;

    const filter = { user_id: req.user._id };

    if (type && type.toLowerCase() !== "all") {
        const normalizedType = type.toLowerCase();
        if (!["income", "expense", "transfer"].includes(normalizedType)) {
            throw new ApiError(400, "type must be 'income', 'expense', 'transfer', or 'all'");
        }
        filter.type = normalizedType;
    }

    if (category_id && category_id.toLowerCase() !== "all") {
        if (!mongoose.isValidObjectId(category_id)) {
            throw new ApiError(400, "Invalid category_id");
        }
        filter.category_id = category_id;
    }

    if (goal_id && goal_id.toLowerCase() !== "all") {
        if (!mongoose.isValidObjectId(goal_id)) {
            throw new ApiError(400, "Invalid goal_id");
        }
        filter.goal_id = goal_id;
    }

    if (trip_id && trip_id.toLowerCase() !== "all") {
        if (!mongoose.isValidObjectId(trip_id)) {
            throw new ApiError(400, "Invalid trip_id");
        }
        filter.trip_id = trip_id;
    }

    // Filter by date range based on transaction date
    if (startDate || endDate) {
        filter.date = {};
        if (startDate) {
            const start = new Date(startDate);
            if (isNaN(start.getTime())) {
                throw new ApiError(400, "Invalid startDate format");
            }
            start.setHours(0, 0, 0, 0);
            filter.date.$gte = start;
        }
        if (endDate) {
            const end = new Date(endDate);
            if (isNaN(end.getTime())) {
                throw new ApiError(400, "Invalid endDate format");
            }
            end.setHours(23, 59, 59, 999);
            filter.date.$lte = end;
        }
    }

    // Search by description or notes
    if (search && search.trim()) {
        const searchRegex = { $regex: search.trim(), $options: "i" };
        filter.$or = [
            { description: searchRegex },
            { notes: searchRegex }
        ];
    }

    const pageNumber = Math.max(1, parseInt(page, 10));
    const pageSize = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const skip = (pageNumber - 1) * pageSize;
    const sortDirection = sortOrder.toLowerCase() === "asc" ? 1 : -1;

    const [transactions, totalCount] = await Promise.all([
        Transaction.find(filter)
            .populate("category_id", "categoryName type icon color")
            .populate("goal_id", "goalName targetAmount currentTotal")
            .populate("paidBy", "fullName email")
            .sort({ [sortBy]: sortDirection, createdAt: -1 })
            .skip(skip)
            .limit(pageSize),
        Transaction.countDocuments(filter)
    ]);

    const totalPages = Math.ceil(totalCount / pageSize);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Transactions fetched successfully",
                {
                    transactions,
                    pagination: {
                        page: pageNumber,
                        limit: pageSize,
                        totalCount,
                        totalPages,
                        hasNextPage: pageNumber < totalPages,
                        hasPrevPage: pageNumber > 1
                    }
                }
            )
        );
});

const getTransactionInSlot = asyncHandler(async (req, res) => {
    const { startDate, endDate, type, category_id } = req.query;

    if (!startDate || !endDate) {
        throw new ApiError(400, "Both startDate and endDate are required");
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime())) {
        throw new ApiError(400, "Invalid startDate format");
    }

    if (isNaN(end.getTime())) {
        throw new ApiError(400, "Invalid endDate format");
    }

    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);

    if (start > end) {
        throw new ApiError(400, "startDate cannot be after endDate");
    }

    const filter = {
        user_id: req.user._id,
        date: { $gte: start, $lte: end }
    };

    if (type && type.toLowerCase() !== "all") {
        const normalizedType = type.toLowerCase();
        if (!["income", "expense", "transfer"].includes(normalizedType)) {
            throw new ApiError(400, "type must be 'income', 'expense', 'transfer', or 'all'");
        }
        filter.type = normalizedType;
    }

    if (category_id && category_id.toLowerCase() !== "all") {
        if (!mongoose.isValidObjectId(category_id)) {
            throw new ApiError(400, "Invalid category_id");
        }
        filter.category_id = category_id;
    }

    const transactions = await Transaction.find(filter)
        .populate("category_id", "categoryName type icon color")
        .populate("goal_id", "goalName targetAmount currentTotal")
        .populate("paidBy", "fullName email")
        .sort({ date: -1, createdAt: -1 });

    // Calculate totals and net balance for this date slot
    let totalIncome = 0;
    let totalExpense = 0;
    let totalTransfer = 0;

    transactions.forEach((tx) => {
        if (tx.type === "income") totalIncome += tx.amount;
        else if (tx.type === "expense") totalExpense += tx.amount;
        else if (tx.type === "transfer") totalTransfer += tx.amount;
    });

    const netBalance = totalIncome - totalExpense;

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Transactions in slot fetched successfully",
                {
                    slot: {
                        startDate: start,
                        endDate: end
                    },
                    summary: {
                        totalCount: transactions.length,
                        totalIncome,
                        totalExpense,
                        totalTransfer,
                        netBalance
                    },
                    transactions
                }
            )
        );
});

const getDashboardStats = asyncHandler(async (req, res) => {
    const { startDate, endDate } = req.query;

    const matchStage = {
        user_id: new mongoose.Types.ObjectId(req.user._id)
    };

    if (startDate || endDate) {
        matchStage.date = {};
        if (startDate) {
            const start = new Date(startDate);
            start.setHours(0, 0, 0, 0);
            matchStage.date.$gte = start;
        }
        if (endDate) {
            const end = new Date(endDate);
            end.setHours(23, 59, 59, 999);
            matchStage.date.$lte = end;
        }
    } else {
        // Default to current calendar month
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        matchStage.date = { $gte: startOfMonth, $lte: endOfMonth };
    }

    // Aggregate totals for income and expense
    const totalsAggregation = await Transaction.aggregate([
        { $match: matchStage },
        {
            $group: {
                _id: "$type",
                total: { $sum: "$amount" },
                count: { $sum: 1 }
            }
        }
    ]);

    let totalIncome = 0;
    let totalExpense = 0;
    let totalTransfer = 0;

    totalsAggregation.forEach((item) => {
        if (item._id === "income") totalIncome = item.total;
        else if (item._id === "expense") totalExpense = item.total;
        else if (item._id === "transfer") totalTransfer = item.total;
    });

    const netSavings = totalIncome - totalExpense;

    // Breakdown of expenses by category
    const categoryBreakdown = await Transaction.aggregate([
        {
            $match: {
                ...matchStage,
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
        { $unwind: "$category" },
        {
            $project: {
                _id: 1,
                categoryName: "$category.categoryName",
                icon: "$category.icon",
                color: "$category.color",
                totalSpent: 1,
                transactionCount: 1,
                percentage: {
                    $cond: [
                        { $eq: [totalExpense, 0] },
                        0,
                        { $round: [{ $multiply: [{ $divide: ["$totalSpent", totalExpense] }, 100] }, 2] }
                    ]
                }
            }
        },
        { $sort: { totalSpent: -1 } }
    ]);

    // Recent 5 transactions sorted by transaction date
    const recentTransactions = await Transaction.find({ user_id: req.user._id })
        .populate("category_id", "categoryName type icon color")
        .sort({ date: -1, createdAt: -1 })
        .limit(5);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Dashboard stats fetched successfully",
                {
                    summary: {
                        totalIncome,
                        totalExpense,
                        totalTransfer,
                        netSavings
                    },
                    categoryBreakdown,
                    recentTransactions
                }
            )
        );
});

const getTransactionById = asyncHandler(async (req, res) => {
    const { transactionId } = req.params;

    if (!mongoose.isValidObjectId(transactionId)) {
        throw new ApiError(400, "Invalid transaction ID");
    }

    const transaction = await Transaction.findOne({
        _id: transactionId,
        user_id: req.user._id
    })
        .populate("category_id", "categoryName type icon color")
        .populate("goal_id", "goalName targetAmount currentTotal")
        .populate("account_id", "accountName type icon color")
        .populate("toAccount_id", "accountName type icon color")
        .populate("paidBy", "fullName email")
        .populate("splits.user_id", "fullName email");

    if (!transaction) {
        throw new ApiError(404, "Transaction not found");
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Transaction fetched successfully",
                transaction
            )
        );
});

const updateTransaction = asyncHandler(async (req, res) => {
    const { transactionId } = req.params;
    const {
        type,
        amount,
        category_id,
        date,
        description,
        notes,
        goal_id,
        trip_id,
        paidBy,
        account_id,
        toAccount_id,
        splitType,
        splits
    } = req.body;

    if (!mongoose.isValidObjectId(transactionId)) {
        throw new ApiError(400, "Invalid transaction ID");
    }

    const transaction = await Transaction.findOne({
        _id: transactionId,
        user_id: req.user._id
    });

    if (!transaction) {
        throw new ApiError(404, "Transaction not found");
    }

    const updates = {};

    if (type !== undefined) {
        const normalizedType = type.toLowerCase();
        if (!["income", "expense", "transfer"].includes(normalizedType)) {
            throw new ApiError(400, "type must be 'income', 'expense', or 'transfer'");
        }
        updates.type = normalizedType;
    }

    if (amount !== undefined) {
        if (isNaN(amount) || Number(amount) <= 0) {
            throw new ApiError(400, "amount must be a positive number");
        }
        updates.amount = Number(amount);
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

    if (date !== undefined) {
        const parsedDate = new Date(date);
        if (isNaN(parsedDate.getTime())) {
            throw new ApiError(400, "Invalid transaction date format");
        }
        updates.date = parsedDate;
    }

    if (goal_id !== undefined) {
        if (goal_id === null || goal_id === "") {
            updates.goal_id = null;
        } else {
            if (!mongoose.isValidObjectId(goal_id)) {
                throw new ApiError(400, "Invalid goal_id");
            }
            const goal = await Goal.findOne({ _id: goal_id, user_id: req.user._id });
            if (!goal) {
                throw new ApiError(404, "Goal not found");
            }
            updates.goal_id = goal_id;
        }
    }

    if (description !== undefined) updates.description = description.trim();
    if (notes !== undefined) updates.notes = notes.trim();
    if (trip_id !== undefined) updates.trip_id = trip_id || null;
    if (paidBy !== undefined) updates.paidBy = paidBy;
    if (splitType !== undefined) updates.splitType = splitType;

    if (splits !== undefined) {
        let parsedSplits = splits;
        if (typeof splits === "string") {
            try {
                parsedSplits = JSON.parse(splits);
            } catch {
                throw new ApiError(400, "Invalid JSON format for splits");
            }
        }
        updates.splits = Array.isArray(parsedSplits) ? parsedSplits : [];
    }

    if (account_id !== undefined) {
        if (account_id === null || account_id === "") {
            updates.account_id = null;
        } else {
            if (!mongoose.isValidObjectId(account_id)) {
                throw new ApiError(400, "Invalid account_id");
            }
            const account = await Account.findOne({ _id: account_id, user_id: req.user._id });
            if (!account) {
                throw new ApiError(404, "Account not found");
            }
            updates.account_id = account_id;
        }
    }

    if (toAccount_id !== undefined) {
        if (toAccount_id === null || toAccount_id === "") {
            updates.toAccount_id = null;
        } else {
            if (!mongoose.isValidObjectId(toAccount_id)) {
                throw new ApiError(400, "Invalid toAccount_id");
            }
            const toAccount = await Account.findOne({ _id: toAccount_id, user_id: req.user._id });
            if (!toAccount) {
                throw new ApiError(404, "Destination account not found");
            }
            updates.toAccount_id = toAccount_id;
        }
    }

    const oldBalanceSnapshot = {
        type: transaction.type,
        amount: transaction.amount,
        account_id: transaction.account_id,
        toAccount_id: transaction.toAccount_id
    };

    Object.assign(transaction, updates);
    await transaction.save();

    // Revert old account balance effect and apply the updated effect
    await applyAccountBalanceDelta(oldBalanceSnapshot, -1);
    await applyAccountBalanceDelta({
        type: transaction.type,
        amount: transaction.amount,
        account_id: transaction.account_id,
        toAccount_id: transaction.toAccount_id
    }, 1);

    const updatedTransaction = await Transaction.findById(transactionId)
        .populate("category_id", "categoryName type icon color")
        .populate("goal_id", "goalName targetAmount currentTotal")
        .populate("account_id", "accountName type icon color")
        .populate("toAccount_id", "accountName type icon color")
        .populate("paidBy", "fullName email");

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Transaction updated successfully",
                updatedTransaction
            )
        );
});

const deleteTransaction = asyncHandler(async (req, res) => {
    const { transactionId } = req.params;

    if (!mongoose.isValidObjectId(transactionId)) {
        throw new ApiError(400, "Invalid transaction ID");
    }

    const transaction = await Transaction.findOne({
        _id: transactionId,
        user_id: req.user._id
    });

    if (!transaction) {
        throw new ApiError(404, "Transaction not found");
    }

    // Clean up bill receipt image from Cloudinary if attached
    if (transaction.bill_image) {
        await deleteOnCloudinary(transaction.bill_image);
    }

    // Revert linked account balance(s) before deleting
    await applyAccountBalanceDelta({
        type: transaction.type,
        amount: transaction.amount,
        account_id: transaction.account_id,
        toAccount_id: transaction.toAccount_id
    }, -1);

    await Transaction.findByIdAndDelete(transactionId);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Transaction deleted successfully",
                {}
            )
        );
});

const uploadTransactionReceipt = asyncHandler(async (req, res) => {
    const { transactionId } = req.params;
    const localFilePath = req.file?.path;

    if (!localFilePath) {
        throw new ApiError(400, "Receipt image file is required");
    }

    if (!mongoose.isValidObjectId(transactionId)) {
        removeLocalFile(localFilePath);
        throw new ApiError(400, "Invalid transaction ID");
    }

    const transaction = await Transaction.findOne({
        _id: transactionId,
        user_id: req.user._id
    });

    if (!transaction) {
        removeLocalFile(localFilePath);
        throw new ApiError(404, "Transaction not found");
    }

    // If an existing image exists, delete it from Cloudinary first
    if (transaction.bill_image) {
        await deleteOnCloudinary(transaction.bill_image);
    }

    // Upload new image to Cloudinary
    const uploadResult = await uploadOnCloudinary(localFilePath);

    if (!uploadResult?.secure_url) {
        throw new ApiError(500, "Failed to upload receipt image to Cloudinary");
    }

    transaction.bill_image = uploadResult.secure_url;
    await transaction.save();

    const updatedTransaction = await Transaction.findById(transactionId)
        .populate("category_id", "categoryName type icon color");

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Receipt image uploaded successfully",
                updatedTransaction
            )
        );
});

const deleteTransactionReceipt = asyncHandler(async (req, res) => {
    const { transactionId } = req.params;

    if (!mongoose.isValidObjectId(transactionId)) {
        throw new ApiError(400, "Invalid transaction ID");
    }

    const transaction = await Transaction.findOne({
        _id: transactionId,
        user_id: req.user._id
    });

    if (!transaction) {
        throw new ApiError(404, "Transaction not found");
    }

    if (!transaction.bill_image) {
        throw new ApiError(400, "No receipt image attached to this transaction");
    }

    // Delete image from Cloudinary
    await deleteOnCloudinary(transaction.bill_image);

    transaction.bill_image = undefined;
    await transaction.save();

    const updatedTransaction = await Transaction.findById(transactionId)
        .populate("category_id", "categoryName type icon color");

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Receipt image deleted successfully",
                updatedTransaction
            )
        );
});

export {
    addTransaction,
    getTransactions,
    getTransactionInSlot,
    getDashboardStats,
    getTransactionById,
    updateTransaction,
    deleteTransaction,
    uploadTransactionReceipt,
    deleteTransactionReceipt
};
