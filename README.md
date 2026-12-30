# FlowFinance - Backend API

REST API backend for **FlowFinance**, a personal finance and group expense management web application. It supports multi-account tracking, category-based budgets, savings goals, trip-based shared expenses with debt simplification, automated email notifications, and AI-powered financial insights.

## Features

- **Authentication & User Management:** Email/password registration with email OTP verification (TTL-indexed), password reset via OTP, Google OAuth sign-in, JWT access/refresh token authentication, and user preferences (currency and notification toggles).
- **Multi-Account Tracking:** Create and manage multiple financial accounts (`bank`, `cash`, `card`, `wallet`) with automatic balance syncing on income, expense, and transfer transactions.
- **Categories & Transactions:** Shared default categories plus custom user categories, full transaction CRUD, date-range slot queries, dashboard statistics via MongoDB aggregation pipelines, and receipt image uploads using Multer and Cloudinary.
- **Budgets & Savings Goals:** Weekly, monthly, and yearly category budgets with real-time spending progress, plus savings goals with contribution tracking, auto-updating completion status, and milestone alerts.
- **Trips & Splitwise-Style Expense Splitting:** Create trips and invite members by email or user ID. Split expenses using `EQUAL`, `EXACT`, or `PERCENTAGE` methods calculated in integer minor units to prevent floating-point rounding errors. Net balances and simplified repayments are computed using a greedy debt simplification algorithm, with settlements tracked separately and protected against overpayments and unauthorized recording.
- **AI Financial Insights:** Integrates the Google Gemini API (`@google/genai`) with structured JSON output to generate personalized `Monthly`, `Weekly`, and `Goal` insights. Includes a configurable cooldown window and a 24-hour TTL index for automatic cleanup.
- **Automated Notifications:** Event-driven emails for budget warnings (80% / 100%) and goal milestones (50% / 75% / 100%), along with a `node-cron` weekly summary job.
- **Consistent API Responses:** Standardized JSON responses and a global error-handling middleware returning structured JSON errors instead of default HTML pages.

## Tech Stack

- **Runtime & Framework:** Node.js (ES Modules), Express.js
- **Database:** MongoDB, Mongoose
- **Authentication:** JWT (`jsonwebtoken`), `bcrypt`, `google-auth-library`
- **File Uploads:** Multer, Cloudinary
- **AI & Email:** Google Gemini API (`@google/genai`), Nodemailer
- **Scheduling:** `node-cron`

## Project Structure

```text
src/
  controllers/   # Request handlers for each module
  db/            # MongoDB connection setup
  jobs/          # Scheduled cron jobs (weekly summary)
  middlewares/   # JWT auth and Multer upload middlewares
  models/        # Mongoose schemas (User, Account, Category, Budget, Goal, Transaction, Trip, Settlement, Insight, OTP)
  routes/        # Express route definitions
  seeds/         # Default categories seed script
  services/      # Notification and email trigger logic
  utils/         # ApiError, ApiResponse, asyncHandler, Cloudinary, Nodemailer, simplifyDebts
  app.js         # Express app configuration, routes, and global error handler
  server.js      # Entry point (DB connection, server startup, cron job initialization)
```

## API Endpoints Overview

All protected routes require a valid JWT access token via cookie (`accessToken`) or `Authorization: Bearer <token>` header.

| Module | Base Path | Key Endpoints |
| :--- | :--- | :--- |
| **Users** | `/api/v1/users` | `POST /register`, `POST /verify-email`, `POST /resend-verification-otp`, `POST /login`, `POST /logout`, `POST /refresh-token`, `POST /forgot-password`, `POST /reset-password`, `GET /current-user`, `PATCH /update-profile`, `PATCH /update-preferences`, `DELETE /delete-account` |
| **Accounts** | `/api/v1/accounts` | `POST /create-account`, `GET /get-accounts`, `GET /get-account/:accountId`, `PATCH /update-account/:accountId`, `DELETE /delete-account/:accountId` |
| **Categories** | `/api/v1/categories` | `POST /create-category`, `GET /get-categories`, `GET /get-category/:categoryId`, `PATCH /update-category/:categoryId`, `DELETE /delete-category/:categoryId` |
| **Budgets** | `/api/v1/budgets` | `POST /create-budget`, `GET /get-budgets`, `GET /get-budget/:budgetId`, `PATCH /update-budget/:budgetId`, `DELETE /delete-budget/:budgetId` |
| **Goals** | `/api/v1/goals` | `POST /create-goal`, `GET /get-goals`, `GET /get-goal/:goalId`, `POST /contribute-goal/:goalId`, `PATCH /update-goal/:goalId`, `DELETE /delete-goal/:goalId` |
| **Transactions** | `/api/v1/transactions` | `POST /add-transaction`, `GET /get-transactions`, `GET /get-transactions-in-slot`, `GET /get-dashboard-stats`, `GET /get-transaction/:transactionId`, `PATCH /update-transaction/:transactionId`, `DELETE /delete-transaction/:transactionId`, `POST /upload-receipt/:transactionId`, `DELETE /delete-receipt/:transactionId` |
| **Trips & Split** | `/api/v1/trips` | `POST /`, `GET /`, `POST /:tripId/members`, `GET /:tripId/transactions`, `POST /:tripId/expenses`, `GET /:tripId/balances`, `POST /:tripId/settle` |
| **Insights** | `/api/v1/insights` | `GET /`, `POST /generate`, `DELETE /:insightId` |
