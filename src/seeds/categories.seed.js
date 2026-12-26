import dotenv from "dotenv";
import mongoose from "mongoose";
import connectDB from "../db/index.js";
import { Category } from "../models/category.model.js";

dotenv.config({ path: "./.env" });

const defaultCategories = [
    // Expense categories
    { categoryName: "Food", type: "expense", icon: "utensils", color: "#F6C8B6" },
    { categoryName: "Travel", type: "expense", icon: "plane", color: "#DCD6BE" },
    { categoryName: "Shopping", type: "expense", icon: "shopping-bag", color: "#F3D9B1" },
    { categoryName: "Bills", type: "expense", icon: "receipt-text", color: "#E0D1BE" },
    { categoryName: "Health", type: "expense", icon: "heart-pulse", color: "#F7CFC2" },
    { categoryName: "Entertainment", type: "expense", icon: "tv", color: "#E8C9CE" },
    { categoryName: "Education", type: "expense", icon: "graduation-cap", color: "#DBD1D3" },
    { categoryName: "Subscriptions", type: "expense", icon: "repeat", color: "#F3D9B1" },
    { categoryName: "Fuel", type: "expense", icon: "fuel", color: "#F6C8B6" },
    { categoryName: "Investments", type: "expense", icon: "trending-up-down", color: "#DCD6BE" },
    { categoryName: "Miscellaneous", type: "expense", icon: "ellipsis", color: "#DFCFC6" },

    // Income categories
    { categoryName: "Investments", type: "income", icon: "trending-up-down", color: "#DCD6BE" },
    { categoryName: "Salary", type: "income", icon: "wallet", color: "#D6D8BE" }
];

const seedDefaultCategories = async () => {
    try {
        await connectDB();

        let insertedCount = 0;
        let skippedCount = 0;

        for (const cat of defaultCategories) {
            const existing = await Category.findOne({
                categoryName: cat.categoryName,
                type: cat.type,
                user_id: null
            });

            if (existing) {
                skippedCount++;
                continue;
            }

            await Category.create({
                ...cat,
                user_id: null
            });
            insertedCount++;
        }

        console.log(
            `Default categories seed complete: ${insertedCount} inserted, ${skippedCount} already existed.`
        );
    } catch (error) {
        console.error("Failed to seed default categories:", error);
        process.exitCode = 1;
    } finally {
        await mongoose.connection.close();
    }
};

seedDefaultCategories();
