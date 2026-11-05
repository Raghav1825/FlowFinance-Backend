import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import {
    createCategory,
    getCategories,
    getCategoryById,
    updateCategory,
    deleteCategory,
} from "../controllers/category.controller.js";

const router = Router();

router.route("/create-category").post(verifyJWT, createCategory);
router.route("/get-categories").get(verifyJWT, getCategories);
router.route("/get-category/:categoryId").get(verifyJWT, getCategoryById);
router.route("/update-category/:categoryId").patch(verifyJWT, updateCategory);
router.route("/delete-category/:categoryId").delete(verifyJWT, deleteCategory);

export default router;
