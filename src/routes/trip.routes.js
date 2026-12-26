import { Router } from "express";
import { verifyJWT } from "../middlewares/auth.middleware.js";
import {
    createTrip,
    getTrips,
    addTripMember,
    getTripTransactions,
    splitExpense,
    getTripBalances,
    settleUp
} from "../controllers/trip.controller.js";

const router = Router();

// Protect all trip routes with JWT authentication
router.use(verifyJWT);

router.route("/")
    .post(createTrip)
    .get(getTrips);

router.route("/:tripId/members").post(addTripMember);
router.route("/:tripId/transactions").get(getTripTransactions);
router.route("/:tripId/expenses").post(splitExpense);
router.route("/:tripId/balances").get(getTripBalances);
router.route("/:tripId/settle").post(settleUp);

export default router;
