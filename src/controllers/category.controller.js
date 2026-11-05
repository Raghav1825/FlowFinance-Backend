import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Category } from "../models/category.model.js";
import { Transaction } from "../models/transaction.model.js";
import { Budget } from "../models/budget.model.js";

const createCategory = asyncHandler(async (req, res) => {
    const { categoryName, type, icon, color } = req.body;

    if (!categoryName || !categoryName.trim()) {
        throw new ApiError(400, "categoryName is required");
    }

    if (!type || !["income", "expense"].includes(type.toLowerCase())) {
        throw new ApiError(400, "type is required and must be either 'income' or 'expense'");
    }

    const trimmedName = categoryName.trim();
    const normalizedType = type.toLowerCase();

    // Check if category already exists for this user (or as a default/system category) with the same type and name
    const existingCategory = await Category.findOne({
        categoryName: { $regex: new RegExp(`^${trimmedName}$`, "i") },
        type: normalizedType,
        $or: [
            { user_id: req.user._id },
            { user_id: null },
            { user_id: { $exists: false } }
        ]
    });

    if (existingCategory) {
        throw new ApiError(409, `Category '${trimmedName}' for type '${normalizedType}' already exists`);
    }

    const category = await Category.create({
        categoryName: trimmedName,
        type: normalizedType,
        icon: icon?.trim() || "",
        color: color?.trim() || "",
        user_id: req.user._id
    });

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Category created successfully",
                category
            )
        );
});

const getCategories = asyncHandler(async (req, res) => {
    const { type, search } = req.query;

    const filter = {
        $or: [
            { user_id: req.user._id },
            { user_id: null },
            { user_id: { $exists: false } }
        ]
    };

    if (type) {
        const normalizedType = type.toLowerCase();
        if (!["income", "expense"].includes(normalizedType)) {
            throw new ApiError(400, "type must be either 'income' or 'expense'");
        }
        filter.type = normalizedType;
    }

    if (search && search.trim()) {
        filter.categoryName = { $regex: search.trim(), $options: "i" };
    }

    const categories = await Category.find(filter).sort({ categoryName: 1 });

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Categories fetched successfully",
                categories
            )
        );
});

const getCategoryById = asyncHandler(async (req, res) => {
    const { categoryId } = req.params;

    if (!mongoose.isValidObjectId(categoryId)) {
        throw new ApiError(400, "Invalid category ID");
    }

    const category = await Category.findOne({
        _id: categoryId,
        $or: [
            { user_id: req.user._id },
            { user_id: null },
            { user_id: { $exists: false } }
        ]
    });

    if (!category) {
        throw new ApiError(404, "Category not found");
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Category fetched successfully",
                category
            )
        );
});

const updateCategory = asyncHandler(async (req, res) => {
    const { categoryId } = req.params;
    const { categoryName, type, icon, color } = req.body;

    if (!mongoose.isValidObjectId(categoryId)) {
        throw new ApiError(400, "Invalid category ID");
    }

    const category = await Category.findById(categoryId);

    if (!category) {
        throw new ApiError(404, "Category not found");
    }

    // Only allow updating user's custom categories (not system/default categories or other users')
    if (!category.user_id || category.user_id.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You do not have permission to update this category");
    }

    const updates = {};

    if (type !== undefined) {
        const normalizedType = type.toLowerCase();
        if (!["income", "expense"].includes(normalizedType)) {
            throw new ApiError(400, "type must be either 'income' or 'expense'");
        }
        updates.type = normalizedType;
    }

    if (categoryName !== undefined) {
        if (!categoryName.trim()) {
            throw new ApiError(400, "categoryName cannot be empty");
        }
        updates.categoryName = categoryName.trim();
    }

    if (icon !== undefined) {
        updates.icon = icon.trim();
    }

    if (color !== undefined) {
        updates.color = color.trim();
    }

    // Check duplicate if name or type is being updated
    const targetName = updates.categoryName || category.categoryName;
    const targetType = updates.type || category.type;

    if (updates.categoryName || updates.type) {
        const existingCategory = await Category.findOne({
            _id: { $ne: categoryId },
            categoryName: { $regex: new RegExp(`^${targetName}$`, "i") },
            type: targetType,
            $or: [
                { user_id: req.user._id },
                { user_id: null },
                { user_id: { $exists: false } }
            ]
        });

        if (existingCategory) {
            throw new ApiError(409, `Category '${targetName}' for type '${targetType}' already exists`);
        }
    }

    Object.assign(category, updates);
    const updatedCategory = await category.save();

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Category updated successfully",
                updatedCategory
            )
        );
});

const deleteCategory = asyncHandler(async (req, res) => {
    const { categoryId } = req.params;

    if (!mongoose.isValidObjectId(categoryId)) {
        throw new ApiError(400, "Invalid category ID");
    }

    const category = await Category.findById(categoryId);

    if (!category) {
        throw new ApiError(404, "Category not found");
    }

    // Only allow deleting user's own custom categories
    if (!category.user_id || category.user_id.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You do not have permission to delete this category");
    }

    // Safety checks: ensure category is not linked to existing transactions or budgets
    const isUsedInTransaction = await Transaction.exists({ category_id: categoryId });
    if (isUsedInTransaction) {
        throw new ApiError(400, "Cannot delete category as it is currently associated with transactions");
    }

    const isUsedInBudget = await Budget.exists({ category_id: categoryId });
    if (isUsedInBudget) {
        throw new ApiError(400, "Cannot delete category as it is currently associated with budgets");
    }

    await Category.findByIdAndDelete(categoryId);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Category deleted successfully",
                {}
            )
        );
});

export {
    createCategory,
    getCategories,
    getCategoryById,
    updateCategory,
    deleteCategory
};
