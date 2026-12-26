import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import {
    createAccount,
    getAccounts,
    getAccountById,
    updateAccount,
    deleteAccount
} from "../controllers/account.controller.js";

const router = Router();

// Secured routes (separated named endpoints matching project style)
router.route("/create-account").post(verifyJWT, createAccount);
router.route("/get-accounts").get(verifyJWT, getAccounts);
router.route("/get-account/:accountId").get(verifyJWT, getAccountById);
router.route("/update-account/:accountId").patch(verifyJWT, updateAccount);
router.route("/delete-account/:accountId").delete(verifyJWT, deleteAccount);


export default router;
