import cron from "node-cron";
import { sendWeeklySummaries } from "../services/notification.service.js";

// Runs every Sunday at 9:00 AM server time
export const startWeeklySummaryJob = () => {
    cron.schedule("0 9 * * 0", async () => {
        console.log("[Cron] Running weekly summary notification job...");
        try {
            await sendWeeklySummaries();
            console.log("[Cron] Weekly summary job finished.");
        } catch (error) {
            console.error("[Cron] Weekly summary job error:", error);
        }
    });

    console.log("[Cron] Weekly summary job scheduled (Sundays at 09:00).");
};
