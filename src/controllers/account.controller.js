import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Account } from "../models/account.model.js";
import { Transaction } from "../models/transaction.model.js";

const VALID_ACCOUNT_TYPES = ["bank", "cash", "card", "wallet"];

// @desc    Create a new account (bank, cash, card, wallet)
// @route   POST /api/v1/accounts/create-account
// @access  Private
const createAccount = asyncHandler(async (req, res) => {
    const { accountName, type = "bank", balance = 0, icon, color } = req.body;

    if (!accountName || !accountName.trim()) {
        throw new ApiError(400, "accountName is required");
    }

    const normalizedType = type.toLowerCase();
    if (!VALID_ACCOUNT_TYPES.includes(normalizedType)) {
        throw new ApiError(
            400,
            `type must be one of: ${VALID_ACCOUNT_TYPES.join(", ")}`
        );
    }

    if (isNaN(balance)) {
        throw new ApiError(400, "balance must be a valid number");
    }

    const trimmedName = accountName.trim();

    // Prevent duplicate account names for the same user (case-insensitive)
    const existing = await Account.findOne({
        user_id: req.user._id,
        accountName: { $regex: new RegExp(`^${trimmedName}$`, "i") }
    });

    if (existing) {
        throw new ApiError(409, `Account '${trimmedName}' already exists`);
    }

    const account = await Account.create({
        user_id: req.user._id,
        accountName: trimmedName,
        type: normalizedType,
        balance: Number(balance),
        icon: icon?.trim() || "",
        color: color?.trim() || ""
    });

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Account created successfully",
                account
            )
        );
});

// @desc    Get all accounts for the authenticated user (with totalBalance)
// @route   GET /api/v1/accounts/get-accounts
// @access  Private
const getAccounts = asyncHandler(async (req, res) => {
    const { type } = req.query;

    const filter = { user_id: req.user._id };

    if (type && type.toLowerCase() !== "all") {
        const normalizedType = type.toLowerCase();
        if (!VALID_ACCOUNT_TYPES.includes(normalizedType)) {
            throw new ApiError(
                400,
                `type must be one of: ${VALID_ACCOUNT_TYPES.join(", ")}, all`
            );
        }
        filter.type = normalizedType;
    }

    const accounts = await Account.find(filter).sort({ createdAt: 1 });
    const totalBalance = accounts.reduce((sum, acc) => sum + (acc.balance || 0), 0);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Accounts fetched successfully",
                {
                    accounts,
                    totalBalance: Math.round(totalBalance * 100) / 100
                }
            )
        );
});

// @desc    Get single account by ID
// @route   GET /api/v1/accounts/get-account/:accountId
// @access  Private
const getAccountById = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        throw new ApiError(400, "Invalid account ID");
    }

    const account = await Account.findOne({
        _id: accountId,
        user_id: req.user._id
    });

    if (!account) {
        throw new ApiError(404, "Account not found");
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Account fetched successfully",
                account
            )
        );
});

// @desc    Update an account
// @route   PATCH /api/v1/accounts/update-account/:accountId
// @access  Private
const updateAccount = asyncHandler(async (req, res) => {
    const { accountId } = req.params;
    const { accountName, type, balance, icon, color } = req.body;

    if (!mongoose.isValidObjectId(accountId)) {
        throw new ApiError(400, "Invalid account ID");
    }

    const account = await Account.findOne({
        _id: accountId,
        user_id: req.user._id
    });

    if (!account) {
        throw new ApiError(404, "Account not found");
    }

    if (accountName !== undefined) {
        const trimmedName = accountName.trim();
        if (!trimmedName) {
            throw new ApiError(400, "accountName cannot be empty");
        }
        const duplicate = await Account.findOne({
            _id: { $ne: accountId },
            user_id: req.user._id,
            accountName: { $regex: new RegExp(`^${trimmedName}$`, "i") }
        });
        if (duplicate) {
            throw new ApiError(409, `Account '${trimmedName}' already exists`);
        }
        account.accountName = trimmedName;
    }

    if (type !== undefined) {
        const normalizedType = type.toLowerCase();
        if (!VALID_ACCOUNT_TYPES.includes(normalizedType)) {
            throw new ApiError(
                400,
                `type must be one of: ${VALID_ACCOUNT_TYPES.join(", ")}`
            );
        }
        account.type = normalizedType;
    }

    if (balance !== undefined) {
        if (isNaN(balance)) {
            throw new ApiError(400, "balance must be a valid number");
        }
        account.balance = Number(balance);
    }

    if (icon !== undefined) account.icon = icon.trim();
    if (color !== undefined) account.color = color.trim();

    await account.save();

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Account updated successfully",
                account
            )
        );
});

// @desc    Delete an account (if not used by any transaction)
// @route   DELETE /api/v1/accounts/delete-account/:accountId
// @access  Private
const deleteAccount = asyncHandler(async (req, res) => {
    const { accountId } = req.params;

    if (!mongoose.isValidObjectId(accountId)) {
        throw new ApiError(400, "Invalid account ID");
    }

    const account = await Account.findOne({
        _id: accountId,
        user_id: req.user._id
    });

    if (!account) {
        throw new ApiError(404, "Account not found");
    }

    const isUsed = await Transaction.exists({
        user_id: req.user._id,
        $or: [{ account_id: accountId }, { toAccount_id: accountId }]
    });

    if (isUsed) {
        throw new ApiError(
            400,
            "Cannot delete account as it is linked to existing transactions"
        );
    }

    await Account.findByIdAndDelete(accountId);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Account deleted successfully",
                {}
            )
        );
});

export {
    createAccount,
    getAccounts,
    getAccountById,
    updateAccount,
    deleteAccount
};
