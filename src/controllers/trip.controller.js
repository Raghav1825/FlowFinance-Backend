import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { Trip } from "../models/trip.model.js";
import { Transaction } from "../models/transaction.model.js";
import { Settlement } from "../models/settlement.model.js";
import { Category } from "../models/category.model.js";
import { User } from "../models/user.model.js";
import { simplifyDebts } from "../utils/simplifyDebts.js";

// Helper to resolve a member identifier (either MongoDB ObjectId or email) into a user ID string
const resolveMemberId = async (identifier) => {
    if (typeof identifier !== "string" || !identifier.trim()) {
        throw new ApiError(400, "Each member must be a valid email or user ID");
    }

    const value = identifier.trim();

    if (value.includes("@")) {
        const user = await User.findOne({ email: value.toLowerCase() }).select("_id");
        if (!user) {
            throw new ApiError(404, `No registered user found with email: ${value}`);
        }
        return user._id.toString();
    }

    if (!mongoose.isValidObjectId(value)) {
        throw new ApiError(400, `Invalid member ID or email: ${value}`);
    }

    const user = await User.findById(value).select("_id");
    if (!user) {
        throw new ApiError(404, `No registered user found with ID: ${value}`);
    }
    return user._id.toString();
};

const VALID_TRIP_STATUSES = ["planned", "ongoing", "completed", "cancelled"];
const VALID_SPLIT_TYPES = ["EQUAL", "EXACT", "PERCENTAGE"];

// Helper to verify whether a user is the trip admin or a listed member
const isTripMember = (trip, userId) => {
    const uid = userId.toString();
    const adminId = (trip.admin?._id || trip.admin)?.toString();
    if (adminId === uid) return true;

    return (trip.members || []).some(
        (member) => (member?._id || member).toString() === uid
    );
};


const createTrip = asyncHandler(async (req, res) => {
    const {
        tripName,
        location,
        tripBudget,
        startDate,
        endDate,
        status = "planned",
        coverImage,
        members = []
    } = req.body;

    if (!tripName || !tripName.trim()) {
        throw new ApiError(400, "tripName is required");
    }

    if (!location || !location.trim()) {
        throw new ApiError(400, "location is required");
    }

    if (tripBudget === undefined || tripBudget === null || isNaN(tripBudget) || Number(tripBudget) <= 0) {
        throw new ApiError(400, "tripBudget is required and must be a positive number");
    }

    if (!startDate) {
        throw new ApiError(400, "startDate is required");
    }

    const parsedStartDate = new Date(startDate);
    if (isNaN(parsedStartDate.getTime())) {
        throw new ApiError(400, "Invalid startDate format");
    }

    let parsedEndDate;
    if (endDate !== undefined && endDate !== null && endDate !== "") {
        parsedEndDate = new Date(endDate);
        if (isNaN(parsedEndDate.getTime())) {
            throw new ApiError(400, "Invalid endDate format");
        }
        if (parsedEndDate < parsedStartDate) {
            throw new ApiError(400, "endDate cannot be before startDate");
        }
    }

    const normalizedStatus = status.toLowerCase();
    if (!VALID_TRIP_STATUSES.includes(normalizedStatus)) {
        throw new ApiError(
            400,
            `status must be one of: ${VALID_TRIP_STATUSES.join(", ")}`
        );
    }

    if (!Array.isArray(members)) {
        throw new ApiError(400, "members must be an array of emails or user IDs");
    }

    // Resolve emails/IDs, deduplicate, and always include the creator (req.user._id)
    const memberIdSet = new Set([req.user._id.toString()]);
    for (const member of members) {
        const resolvedId = await resolveMemberId(member);
        memberIdSet.add(resolvedId);
    }

    const trip = await Trip.create({
        admin: req.user._id,
        tripName: tripName.trim(),
        location: location.trim(),
        tripBudget: Number(tripBudget),
        startDate: parsedStartDate,
        endDate: parsedEndDate || undefined,
        status: normalizedStatus,
        coverImage: coverImage?.trim() || undefined,
        members: Array.from(memberIdSet)
    });

    const populatedTrip = await Trip.findById(trip._id)
        .populate("admin", "fullName email")
        .populate("members", "fullName email");

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Trip created successfully",
                populatedTrip
            )
        );
});


const getTrips = asyncHandler(async (req, res) => {
    const userObjectId = new mongoose.Types.ObjectId(req.user._id);

    const trips = await Trip.aggregate([
        {
            $match: {
                $or: [
                    { admin: userObjectId },
                    { members: userObjectId }
                ]
            }
        },
        {
            $lookup: {
                from: "transactions",
                localField: "_id",
                foreignField: "trip_id",
                as: "tripTransactions"
            }
        },
        {
            $lookup: {
                from: "users",
                localField: "members",
                foreignField: "_id",
                pipeline: [
                    { $project: { fullName: 1, email: 1 } }
                ],
                as: "members"
            }
        },
        {
            $lookup: {
                from: "users",
                localField: "admin",
                foreignField: "_id",
                pipeline: [
                    { $project: { fullName: 1, email: 1 } }
                ],
                as: "admin"
            }
        },
        {
            $unwind: {
                path: "$admin",
                preserveNullAndEmptyArrays: true
            }
        },
        {
            $addFields: {
                totalSpent: {
                    $sum: {
                        $map: {
                            input: {
                                $filter: {
                                    input: "$tripTransactions",
                                    as: "tx",
                                    cond: { $eq: ["$$tx.type", "expense"] }
                                }
                            },
                            as: "expenseTx",
                            in: "$$expenseTx.amount"
                        }
                    }
                }
            }
        },
        {
            $addFields: {
                remainingBudget: { $subtract: ["$tripBudget", "$totalSpent"] }
            }
        },
        {
            $project: {
                tripTransactions: 0
            }
        },
        {
            $sort: { createdAt: -1 }
        }
    ]);

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Trips fetched successfully",
                trips
            )
        );
});


const getTripTransactions = asyncHandler(async (req, res) => {
    const { tripId } = req.params;
    const { page = 1, limit = 20 } = req.query;

    if (!mongoose.isValidObjectId(tripId)) {
        throw new ApiError(400, "Invalid trip ID");
    }

    const trip = await Trip.findById(tripId);
    if (!trip) {
        throw new ApiError(404, "Trip not found");
    }

    if (!isTripMember(trip, req.user._id)) {
        throw new ApiError(403, "You are not a member of this trip");
    }

    const pageNumber = Math.max(1, parseInt(page, 10) || 1);
    const pageSize = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
    const skip = (pageNumber - 1) * pageSize;

    const filter = { trip_id: tripId };

    const [transactions, totalCount] = await Promise.all([
        Transaction.find(filter)
            .populate("category_id", "categoryName type icon color")
            .populate("paidBy", "fullName email")
            .populate("splits.user_id", "fullName email")
            .sort({ date: -1, createdAt: -1 })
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
                "Trip transactions fetched successfully",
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


const splitExpense = asyncHandler(async (req, res) => {
    const { tripId } = req.params;
    const {
        amount,
        category_id,
        description,
        notes,
        date,
        paidBy,
        splitType,
        splits
    } = req.body;

    if (!mongoose.isValidObjectId(tripId)) {
        throw new ApiError(400, "Invalid trip ID");
    }

    const trip = await Trip.findById(tripId);
    if (!trip) {
        throw new ApiError(404, "Trip not found");
    }

    if (!isTripMember(trip, req.user._id)) {
        throw new ApiError(403, "You are not a member of this trip");
    }

    // Validate core expense fields
    if (amount === undefined || amount === null || isNaN(amount) || Number(amount) <= 0) {
        throw new ApiError(400, "amount is required and must be a positive number");
    }

    if (!category_id || !mongoose.isValidObjectId(category_id)) {
        throw new ApiError(400, "A valid category_id is required");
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

    if (!description || !description.trim()) {
        throw new ApiError(400, "description is required");
    }

    const normalizedSplitType = splitType ? splitType.toUpperCase() : "";
    if (!VALID_SPLIT_TYPES.includes(normalizedSplitType)) {
        throw new ApiError(
            400,
            `splitType is required and must be one of: ${VALID_SPLIT_TYPES.join(", ")}`
        );
    }

    // Validate payer is a valid member of the trip
    const payerId = paidBy || req.user._id;
    if (!mongoose.isValidObjectId(payerId)) {
        throw new ApiError(400, "Invalid paidBy user ID");
    }

    if (!isTripMember(trip, payerId)) {
        throw new ApiError(400, "paidBy user must be a member of the trip");
    }

    // Validate splits participants
    if (!Array.isArray(splits) || splits.length === 0) {
        throw new ApiError(400, "splits must be a non-empty array of participants");
    }

    const seenParticipants = new Set();
    for (const entry of splits) {
        if (!entry?.user_id || !mongoose.isValidObjectId(entry.user_id)) {
            throw new ApiError(400, "Each split entry must contain a valid user_id");
        }
        if (!isTripMember(trip, entry.user_id)) {
            throw new ApiError(400, `User ${entry.user_id} is not a member of this trip`);
        }
        const participantId = entry.user_id.toString();
        if (seenParticipants.has(participantId)) {
            throw new ApiError(400, `Duplicate participant in splits: ${participantId}`);
        }
        seenParticipants.add(participantId);
    }

    // Validate optional transaction date
    let transactionDate = new Date();
    if (date !== undefined && date !== null && date !== "") {
        const parsedDate = new Date(date);
        if (isNaN(parsedDate.getTime())) {
            throw new ApiError(400, "Invalid date format");
        }
        transactionDate = parsedDate;
    }

    // Compute exact splits using integer minor units (cents) to avoid floating-point drift
    const numericAmount = Number(amount);
    const totalCents = Math.round(numericAmount * 100);
    let calculatedSplits = [];

    if (normalizedSplitType === "EQUAL") {
        const count = splits.length;
        const baseShareCents = Math.floor(totalCents / count);
        const remainderCents = totalCents - baseShareCents * count;

        calculatedSplits = splits.map((entry, index) => ({
            user_id: entry.user_id,
            amountOwed: (baseShareCents + (index === 0 ? remainderCents : 0)) / 100
        }));
    } else if (normalizedSplitType === "EXACT") {
        let sumCents = 0;

        calculatedSplits = splits.map((entry) => {
            if (
                entry.amountOwed === undefined ||
                entry.amountOwed === null ||
                isNaN(entry.amountOwed) ||
                Number(entry.amountOwed) < 0
            ) {
                throw new ApiError(400, "Each EXACT split must have a valid non-negative amountOwed");
            }
            const entryCents = Math.round(Number(entry.amountOwed) * 100);
            sumCents += entryCents;
            return {
                user_id: entry.user_id,
                amountOwed: entryCents / 100
            };
        });

        if (Math.abs(sumCents - totalCents) > 1) {
            throw new ApiError(
                400,
                `EXACT split amounts (${(sumCents / 100).toFixed(2)}) must equal total amount (${numericAmount.toFixed(2)})`
            );
        }
    } else if (normalizedSplitType === "PERCENTAGE") {
        let percentageSum = 0;
        let allocatedCents = 0;

        const rawShares = splits.map((entry) => {
            if (
                entry.percentage === undefined ||
                entry.percentage === null ||
                isNaN(entry.percentage) ||
                Number(entry.percentage) < 0
            ) {
                throw new ApiError(400, "Each PERCENTAGE split must have a valid non-negative percentage");
            }
            const pct = Number(entry.percentage);
            percentageSum += pct;
            const shareCents = Math.round((pct / 100) * totalCents);
            allocatedCents += shareCents;
            return { user_id: entry.user_id, shareCents };
        });

        if (Math.abs(percentageSum - 100) > 0.01) {
            throw new ApiError(
                400,
                `PERCENTAGE splits must sum to 100 (received ${percentageSum.toFixed(2)})`
            );
        }

        // Adjust the first entry for any rounding remainder so total matches exactly
        const remainderCents = totalCents - allocatedCents;
        calculatedSplits = rawShares.map((item, index) => ({
            user_id: item.user_id,
            amountOwed: (item.shareCents + (index === 0 ? remainderCents : 0)) / 100
        }));
    }

    const transaction = await Transaction.create({
        user_id: req.user._id,
        type: "expense",
        amount: totalCents / 100,
        category_id,
        description: description.trim(),
        notes: notes?.trim() || "",
        date: transactionDate,
        trip_id: tripId,
        paidBy: payerId,
        splitType: normalizedSplitType,
        splits: calculatedSplits
    });

    const populatedTransaction = await Transaction.findById(transaction._id)
        .populate("category_id", "categoryName type icon color")
        .populate("paidBy", "fullName email")
        .populate("splits.user_id", "fullName email");

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Trip expense added and split successfully",
                populatedTransaction
            )
        );
});


const getTripBalances = asyncHandler(async (req, res) => {
    const { tripId } = req.params;

    if (!mongoose.isValidObjectId(tripId)) {
        throw new ApiError(400, "Invalid trip ID");
    }

    const trip = await Trip.findById(tripId)
        .populate("admin", "fullName email")
        .populate("members", "fullName email");

    if (!trip) {
        throw new ApiError(404, "Trip not found");
    }

    if (!isTripMember(trip, req.user._id)) {
        throw new ApiError(403, "You are not a member of this trip");
    }

    const tripObjectId = new mongoose.Types.ObjectId(tripId);

    // Build member lookup map and initialize balances in cents to prevent floating-point drift
    const memberInfoMap = new Map();
    const balanceCentsMap = new Map();

    const registerMember = (userDoc) => {
        if (!userDoc) return;
        const id = (userDoc._id || userDoc).toString();
        if (!memberInfoMap.has(id)) {
            memberInfoMap.set(id, {
                _id: id,
                fullName: userDoc.fullName || "",
                email: userDoc.email || ""
            });
        }
        if (!balanceCentsMap.has(id)) {
            balanceCentsMap.set(id, 0);
        }
    };

    registerMember(trip.admin);
    (trip.members || []).forEach(registerMember);

    // Parallel MongoDB aggregations across transactions and completed settlements
    const [paidCredits, splitDebits, settlementCredits, settlementDebits] = await Promise.all([
        // Each transaction credits paidBy with +amount
        Transaction.aggregate([
            {
                $match: {
                    trip_id: tripObjectId,
                    paidBy: { $ne: null }
                }
            },
            {
                $group: {
                    _id: "$paidBy",
                    totalPaid: { $sum: "$amount" }
                }
            }
        ]),
        // Each transaction debits every split participant with -amountOwed
        Transaction.aggregate([
            { $match: { trip_id: tripObjectId } },
            { $unwind: "$splits" },
            {
                $group: {
                    _id: "$splits.user_id",
                    totalOwed: { $sum: "$splits.amountOwed" }
                }
            }
        ]),
        // Each completed settlement credits paidBy with +amount
        Settlement.aggregate([
            {
                $match: {
                    trip_id: tripObjectId,
                    status: "COMPLETED"
                }
            },
            {
                $group: {
                    _id: "$paidBy",
                    totalPaid: { $sum: "$amount" }
                }
            }
        ]),
        // Each completed settlement debits paidTo with -amount
        Settlement.aggregate([
            {
                $match: {
                    trip_id: tripObjectId,
                    status: "COMPLETED"
                }
            },
            {
                $group: {
                    _id: "$paidTo",
                    totalReceived: { $sum: "$amount" }
                }
            }
        ])
    ]);

    const addCents = (userId, deltaAmount) => {
        if (!userId) return;
        const id = userId.toString();
        const current = balanceCentsMap.get(id) || 0;
        balanceCentsMap.set(id, current + Math.round(Number(deltaAmount) * 100));
    };

    paidCredits.forEach((item) => addCents(item._id, item.totalPaid));
    splitDebits.forEach((item) => addCents(item._id, -item.totalOwed));
    settlementCredits.forEach((item) => addCents(item._id, item.totalPaid));
    settlementDebits.forEach((item) => addCents(item._id, -item.totalReceived));

    // Build plain balance map for simplifyDebts and populated array for API response
    const rawNetBalances = {};
    const netBalances = [];

    for (const [userId, cents] of balanceCentsMap.entries()) {
        const balance = cents / 100;
        rawNetBalances[userId] = balance;
        netBalances.push({
            user: memberInfoMap.get(userId) || { _id: userId, fullName: "", email: "" },
            balance
        });
    }

    const simplifiedRaw = simplifyDebts(rawNetBalances);
    const simplifiedSettlements = simplifiedRaw.map((entry) => ({
        from: memberInfoMap.get(entry.from) || { _id: entry.from, fullName: "", email: "" },
        to: memberInfoMap.get(entry.to) || { _id: entry.to, fullName: "", email: "" },
        amount: entry.amount
    }));

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Trip balances fetched successfully",
                {
                    netBalances,
                    simplifiedSettlements
                }
            )
        );
});


const settleUp = asyncHandler(async (req, res) => {
    const { tripId } = req.params;
    const { paidBy, paidTo, amount } = req.body;

    if (!mongoose.isValidObjectId(tripId)) {
        throw new ApiError(400, "Invalid trip ID");
    }

    const trip = await Trip.findById(tripId);
    if (!trip) {
        throw new ApiError(404, "Trip not found");
    }

    if (!isTripMember(trip, req.user._id)) {
        throw new ApiError(403, "You are not a member of this trip");
    }

    if (!paidBy || !mongoose.isValidObjectId(paidBy)) {
        throw new ApiError(400, "A valid paidBy user ID is required");
    }

    if (!paidTo || !mongoose.isValidObjectId(paidTo)) {
        throw new ApiError(400, "A valid paidTo user ID is required");
    }

    if (paidBy.toString() === paidTo.toString()) {
        throw new ApiError(400, "paidBy and paidTo cannot be the same user");
    }

    if (!isTripMember(trip, paidBy) || !isTripMember(trip, paidTo)) {
        throw new ApiError(400, "Both paidBy and paidTo must be members of the trip");
    }

    const currentUserId = req.user._id.toString();
    if (currentUserId !== paidBy.toString() && currentUserId !== paidTo.toString()) {
        throw new ApiError(403, "Only the payer (paidBy) or receiver (paidTo) can record this settlement");
    }

    if (amount === undefined || amount === null || isNaN(amount) || Number(amount) <= 0) {
        throw new ApiError(400, "amount is required and must be a positive number");
    }

    // Prevent overpayments by checking current net balances for payer and receiver
    const tripObjectId = new mongoose.Types.ObjectId(tripId);
    const [paidCredits, splitDebits, settlementCredits, settlementDebits] = await Promise.all([
        Transaction.aggregate([
            { $match: { trip_id: tripObjectId, paidBy: { $ne: null } } },
            { $group: { _id: "$paidBy", totalPaid: { $sum: "$amount" } } }
        ]),
        Transaction.aggregate([
            { $match: { trip_id: tripObjectId } },
            { $unwind: "$splits" },
            { $group: { _id: "$splits.user_id", totalOwed: { $sum: "$splits.amountOwed" } } }
        ]),
        Settlement.aggregate([
            { $match: { trip_id: tripObjectId, status: "COMPLETED" } },
            { $group: { _id: "$paidBy", totalPaid: { $sum: "$amount" } } }
        ]),
        Settlement.aggregate([
            { $match: { trip_id: tripObjectId, status: "COMPLETED" } },
            { $group: { _id: "$paidTo", totalReceived: { $sum: "$amount" } } }
        ])
    ]);

    const balancesCents = new Map();
    const addCents = (uid, delta) => {
        if (!uid) return;
        const id = uid.toString();
        balancesCents.set(id, (balancesCents.get(id) || 0) + Math.round(Number(delta) * 100));
    };

    paidCredits.forEach((item) => addCents(item._id, item.totalPaid));
    splitDebits.forEach((item) => addCents(item._id, -item.totalOwed));
    settlementCredits.forEach((item) => addCents(item._id, item.totalPaid));
    settlementDebits.forEach((item) => addCents(item._id, -item.totalReceived));

    const payerBalanceCents = balancesCents.get(paidBy.toString()) || 0;
    const receiverBalanceCents = balancesCents.get(paidTo.toString()) || 0;

    if (payerBalanceCents >= 0) {
        throw new ApiError(400, "Payer does not owe any money in this trip");
    }

    if (receiverBalanceCents <= 0) {
        throw new ApiError(400, "Receiver is not owed any money in this trip");
    }

    const maxAllowedCents = Math.min(Math.abs(payerBalanceCents), receiverBalanceCents);
    const settlementCents = Math.round(Number(amount) * 100);

    if (settlementCents > maxAllowedCents) {
        throw new ApiError(
            400,
            `Settlement amount (${(settlementCents / 100).toFixed(2)}) exceeds the maximum owed amount (${(maxAllowedCents / 100).toFixed(2)})`
        );
    }

    const settlement = await Settlement.create({
        trip_id: tripId,
        paidBy,
        paidTo,
        amount: settlementCents / 100,
        status: "COMPLETED"
    });

    const populatedSettlement = await Settlement.findById(settlement._id)
        .populate("paidBy", "fullName email")
        .populate("paidTo", "fullName email");

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                "Settlement recorded successfully",
                populatedSettlement
            )
        );
});

// @desc    Add a member to an existing trip by email or user ID
// @route   POST /api/v1/trips/:tripId/members
// @access  Private
const addTripMember = asyncHandler(async (req, res) => {
    const { tripId } = req.params;
    const { email, user_id } = req.body;
    const identifier = email || user_id;

    if (!mongoose.isValidObjectId(tripId)) {
        throw new ApiError(400, "Invalid trip ID");
    }

    if (!identifier) {
        throw new ApiError(400, "email or user_id is required");
    }

    const trip = await Trip.findById(tripId);
    if (!trip) {
        throw new ApiError(404, "Trip not found");
    }

    if (!isTripMember(trip, req.user._id)) {
        throw new ApiError(403, "You are not a member of this trip");
    }

    const resolvedId = await resolveMemberId(identifier);

    if (isTripMember(trip, resolvedId)) {
        throw new ApiError(409, "User is already a member of this trip");
    }

    trip.members.push(resolvedId);
    await trip.save();

    const updatedTrip = await Trip.findById(tripId)
        .populate("admin", "fullName email")
        .populate("members", "fullName email");

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                "Member added to trip successfully",
                updatedTrip
            )
        );
});

export {
    createTrip,
    getTrips,
    addTripMember,
    getTripTransactions,
    splitExpense,
    getTripBalances,
    settleUp
};
