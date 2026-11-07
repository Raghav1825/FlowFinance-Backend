import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import { upload } from "../middlewares/multer.middleware.js";
import {
    addTransaction,
    getTransactions,
    getTransactionInSlot,
    getDashboardStats,
    getTransactionById,
    updateTransaction,
    deleteTransaction,
    uploadTransactionReceipt,
    deleteTransactionReceipt
} from "../controllers/transaction.controller.js";

const router = Router();

// Secured routes (separated named endpoints matching project style)
router.route("/add-transaction").post(verifyJWT, upload.single("bill_image"), addTransaction);
router.route("/get-transactions").get(verifyJWT, getTransactions);
router.route("/get-transactions-in-slot").get(verifyJWT, getTransactionInSlot);
router.route("/get-dashboard-stats").get(verifyJWT, getDashboardStats);
router.route("/get-transaction/:transactionId").get(verifyJWT, getTransactionById);
router.route("/update-transaction/:transactionId").patch(verifyJWT, updateTransaction);
router.route("/delete-transaction/:transactionId").delete(verifyJWT, deleteTransaction);

// Receipt image routes
router.route("/upload-receipt/:transactionId").post(verifyJWT, upload.single("bill_image"), uploadTransactionReceipt);
router.route("/delete-receipt/:transactionId").delete(verifyJWT, deleteTransactionReceipt);


export default router;

