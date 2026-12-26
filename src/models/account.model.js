import mongoose, { Schema } from "mongoose";

const accountSchema = new Schema(
    {
        user_id: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        accountName: {
            type: String,
            required: true,
            trim: true
        },
        type: {
            type: String,
            enum: ["bank", "cash", "card", "wallet"],
            default: "bank"
        },
        balance: {
            type: Number,
            default: 0
        },
        icon: {
            type: String,
            trim: true
        },
        color: {
            type: String,
            trim: true
        }
    },
    { timestamps: true }
);

export const Account = mongoose.model("Account", accountSchema);
