import mongoose , {Schema} from "mongoose";

const otpSchema = new Schema(
    {
        user_id:{
            type:Schema.Types.ObjectId,
            ref:"User",
            required:true
        },
        otp:{
            type:String,
            required:true
        },
        expire_time:{
            type:Date,
            required:true
        },
        purpose:{
            type:String,
            enum:['email_verification', 'password_reset'],
            default:'password_reset'
        }
    },
    {timestamps:true}
);

export const OTP = mongoose.model("OTP", otpSchema);
