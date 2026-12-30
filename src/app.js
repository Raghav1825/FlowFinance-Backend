import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

const app = express();

app.use(cors({
    origin:process.env.CORS_ORIGIN,
    credentials:true
}));

app.use(express.json({limit:"16kb"}));
app.use(express.urlencoded({extended:true,limit:"16kb"}));
app.use(express.static("public"));
app.use(cookieParser());

//import routes
import userRouter from "./routes/user.routes.js";
import categoryRouter from "./routes/category.routes.js";
import budgetRouter from "./routes/budget.routes.js";
import transactionRouter from "./routes/transaction.routes.js";
import goalRouter from "./routes/goal.routes.js";
import tripRouter from "./routes/trip.routes.js";
import insightRouter from "./routes/insight.routes.js";
import accountRouter from "./routes/account.routes.js";

//routes declaration
app.use("/api/v1/users", userRouter);
app.use("/api/v1/categories", categoryRouter);
app.use("/api/v1/budgets", budgetRouter);
app.use("/api/v1/transactions", transactionRouter);
app.use("/api/v1/goals", goalRouter);
app.use("/api/v1/trips", tripRouter);
app.use("/api/v1/insights", insightRouter);
app.use("/api/v1/accounts", accountRouter);

// Global error-handling middleware (returns JSON instead of Express's default HTML)
app.use((err, req, res, next) => {
    const statusCode = err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    return res.status(statusCode).json({
        statusCode,
        data: null,
        message,
        success: false,
        errors: err.errors || []
    });
});

export { app }