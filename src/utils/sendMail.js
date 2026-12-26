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

export const sendBudgetAlertEmail = async (toEmail, { fullName, categoryName, period, spent, limit, percentage }) => {
    const isExceeded = spent >= limit;
    const statusLabel = isExceeded ? "Exceeded" : "Approaching Limit";
    const accentColor = isExceeded ? "#DC2626" : "#D97706";

    const mailOptions = {
        from: `"FlowFinance" <${process.env.EMAIL_USER}>`,
        to: toEmail,
        subject: `Budget Alert: ${categoryName} (${percentage}% used)`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                <h2 style="color: #4F46E5; margin-bottom: 4px;">FlowFinance</h2>
                <p style="color: ${accentColor}; font-weight: bold; margin-top: 0;">Budget ${statusLabel}</p>
                <p style="color: #475569; font-size: 15px;">Hi ${fullName || "there"}, your <strong>${period}</strong> budget for <strong>${categoryName}</strong> is now at <strong>${percentage}%</strong>.</p>
                <div style="background: #f8fafc; padding: 14px; border-radius: 6px; margin: 16px 0;">
                    <p style="margin: 4px 0; color: #1e293b;">Spent: <strong>${spent.toFixed(2)}</strong></p>
                    <p style="margin: 4px 0; color: #1e293b;">Limit: <strong>${limit.toFixed(2)}</strong></p>
                </div>
                <p style="color: #64748b; font-size: 13px;">You can manage your notification preferences anytime in FlowFinance settings.</p>
            </div>
        `,
    };

    return await transporter.sendMail(mailOptions);
};

export const sendGoalMilestoneEmail = async (toEmail, { fullName, goalName, milestone, currentTotal, targetAmount }) => {
    const isCompleted = milestone >= 100;
    const heading = isCompleted ? "Goal Completed!" : `Goal Milestone: ${milestone}% Reached!`;

    const mailOptions = {
        from: `"FlowFinance" <${process.env.EMAIL_USER}>`,
        to: toEmail,
        subject: `${heading} - ${goalName}`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                <h2 style="color: #4F46E5; margin-bottom: 4px;">FlowFinance</h2>
                <p style="color: #059669; font-weight: bold; margin-top: 0;">${heading}</p>
                <p style="color: #475569; font-size: 15px;">Great job ${fullName || "there"}! You've reached <strong>${milestone}%</strong> of your goal <strong>${goalName}</strong>.</p>
                <div style="background: #f8fafc; padding: 14px; border-radius: 6px; margin: 16px 0;">
                    <p style="margin: 4px 0; color: #1e293b;">Saved: <strong>${currentTotal.toFixed(2)}</strong></p>
                    <p style="margin: 4px 0; color: #1e293b;">Target: <strong>${targetAmount.toFixed(2)}</strong></p>
                </div>
                <p style="color: #64748b; font-size: 13px;">Keep up the momentum!</p>
            </div>
        `,
    };

    return await transporter.sendMail(mailOptions);
};

export const sendWeeklySummaryEmail = async (toEmail, { fullName, totalIncome, totalExpense, netSavings, topCategory, summaryText, adviceText }) => {
    const mailOptions = {
        from: `"FlowFinance" <${process.env.EMAIL_USER}>`,
        to: toEmail,
        subject: "Your Weekly Financial Summary - FlowFinance",
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
                <h2 style="color: #4F46E5; margin-bottom: 4px;">FlowFinance</h2>
                <p style="color: #334155; font-size: 15px;">Hi ${fullName || "there"}, here is your financial snapshot for the last 7 days:</p>
                <div style="background: #f8fafc; padding: 14px; border-radius: 6px; margin: 16px 0;">
                    <p style="margin: 4px 0; color: #059669;">Income: <strong>${totalIncome.toFixed(2)}</strong></p>
                    <p style="margin: 4px 0; color: #DC2626;">Expenses: <strong>${totalExpense.toFixed(2)}</strong></p>
                    <p style="margin: 4px 0; color: #1e293b;">Net Savings: <strong>${netSavings.toFixed(2)}</strong></p>
                    ${topCategory ? `<p style="margin: 4px 0; color: #475569;">Top Category: <strong>${topCategory}</strong></p>` : ""}
                </div>
                <p style="color: #334155; font-size: 14px;"><strong>Summary:</strong> ${summaryText}</p>
                <p style="color: #475569; font-size: 14px;"><strong>Tip:</strong> ${adviceText}</p>
                <p style="color: #64748b; font-size: 12px; margin-top: 18px;">You can turn off weekly summaries anytime in FlowFinance settings.</p>
            </div>
        `,
    };

    return await transporter.sendMail(mailOptions);
};