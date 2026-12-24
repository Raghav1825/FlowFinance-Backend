import nodemailer from "nodemailer";
const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
    },
});

export const sendOtpEmail = async (toEmail, otp, purpose = "password_reset") => {
    const isVerification = purpose === "email_verification";
    const subject = isVerification
        ? "Verify Your Email - FlowFinance"
        : "Your Password Reset OTP";
    const introText = isVerification
        ? "Welcome to FlowFinance! Use the OTP below to verify your email address and complete registration:"
        : "You requested a password reset code. Use the OTP below to complete the verification:";

    const mailOptions = {
        from: `"FlowFinance" <${process.env.EMAIL_USER}>`,
        to: toEmail,
        subject,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                <h2 style="color: #4F46E5; margin-bottom: 8px;">FlowFinance</h2>
                <p style="color: #475569; font-size: 15px;">${introText}</p>
                <div style="background: #f1f5f9; padding: 14px; text-align: center; border-radius: 6px; margin: 20px 0;">
                    <span style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #1e293b;">${otp}</span>
                </div>
                <p style="color: #64748b; font-size: 13px;">This code will expire in 10 minutes. If you did not request this, please ignore this email.</p>
            </div>
        `,
    };

    return await transporter.sendMail(mailOptions);
};