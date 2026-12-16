# PocketWise Lite — MongoDB Atlas Demonstration Guide

This guide walks an instructor or evaluator through configuring MongoDB Atlas and verifying all eight MongoDB requirements implemented in PocketWise Lite.

---

## Architecture Note: MongoDB MQL / `mongosh` vs. Official TypeScript Driver

MongoDB does not have a separate application programming language. Applications communicate with MongoDB using a language driver that sends **MongoDB Query Language (MQL)** documents, commands, and aggregation pipelines over the wire in BSON format:

- **Production Application (`database/*.ts`, `backend/routes/*.ts`):** Uses the official **`mongodb` Node.js driver** in TypeScript (`MongoClient`, `Int32`, `Long`, `ObjectId`, `ClientSession`, `collection.find()`, `collection.aggregate()`, `collection.findOneAndUpdate()`, `collection.insertMany()`).
- **Shell Demonstration Script (`database/mongodb_queries.js`):** A standalone **`mongosh`** JavaScript companion script that mirrors the application's schemas, indexes, queries, aggregation, transaction rollback, and concurrency guard against an isolated demo database (`pocketwise_lite_demo`). It is provided for direct shell inspection and never replaces the production TypeScript routes.

---

## 1. MongoDB Atlas Configuration

PocketWise Lite supports **MongoDB Atlas only** (`localhost` / `127.0.0.1` fallbacks are intentionally rejected).

### Required Environment Variables

Configure these in your deployment environment (for example, AI Studio **Settings > Secrets** or a local `.env` file that is never committed to source control):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URI` | **Yes** | *(none)* | MongoDB Atlas connection string (`mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`). |
| `MONGODB_DB_NAME` | No | `pocketwise_lite` | Target database name on the Atlas cluster. |
| `ADMIN_SETUP_PASSCODE` | No | *(empty)* | Optional passcode required to bootstrap the first administrator account. |
| `ADMIN_RECOVERY_PASSCODE` | No | *(empty)* | Unique random passcode of at least 32 characters. Enables creating an additional full-access admin from the admin sign-in screen if existing admin credentials are unavailable. Keep it in server-side secrets and rotate it after use. |

### Atlas Prerequisites

1. **Cluster Topology:** Use an active (unpaused) MongoDB Atlas cluster (M0/M2/M5 or dedicated replica set / sharded cluster). Multi-document ACID transactions require a replica set or sharded cluster topology (standard on Atlas clusters).
2. **Network Access:** In Atlas **Security → Network Access**, allow the runtime's outbound IP (or `0.0.0.0/0` for ephemeral preview hosts).
3. **Database Access:** In Atlas **Security → Database Access**, create a database user with `readWrite` permissions on your target database (and on `pocketwise_lite_demo` if running `database/mongodb_queries.js`).

### Failure & Readiness Verification

- **Health endpoint:** `GET /api/health` returns `{ status: "ok", db: { connected: true, topologyType, supportsTransactions, schemaInitialized: true } }` when Atlas is connected.
- **Missing or unreachable URI:** If `MONGODB_URI` is unset, targets `localhost`/`127.0.0.1`, or Atlas is unreachable, the app displays the **Configure / Connect MongoDB Atlas** setup gate with the exact error reason and a **Retry Connection** button, and API routes respond with HTTP `503`.

---

## 2. Running the Isolated `mongosh` Script (Optional Shell Companion)

`database/mongodb_queries.js` writes **exclusively** to an isolated database named `pocketwise_lite_demo` and drops only its own three demo collections (`users`, `virtual_accounts`, `transactions`) on each run so it is safe, repeatable, and cannot modify real application data in `pocketwise_lite`.

```bash
mongosh "mongodb+srv://<username>@<cluster>.mongodb.net/" --file database/mongodb_queries.js
```

> Omitting the password from the URI causes `mongosh` to prompt securely without exposing credentials in shell history or source files.

---

## 3. Requirement-by-Requirement Verification

Before starting the UI walkthrough:
1. Open the app and sign in as an **Administrator** (via **Login as Admin** on the sign-in screen; if no admin exists yet, the screen presents First-Time Admin Setup).
2. In the Admin Portal left sidebar, open **MongoDB Diagnostics** (available to every administrator).

### Requirement 1 — JSON Schema Validation & Invalid Insert Rejection

- **Implementation:** `database/schemas.ts` (`COLLECTION_VALIDATORS` applied with `validationLevel: "strict"` and `validationAction: "error"` across 9 collections, enforcing `required`, `bsonType`, `enum`, `minLength`/`maxLength`, and `minimum`/`maximum` bounds).
- **UI Steps:** Admin Portal → **MongoDB Diagnostics** → **JSON Schema** tab → click **Run Validation Rejection Test**.
- **API Endpoints:**
  - `GET /api/admin/inspector/schemas` (lists live collection validators from Atlas)
  - `POST /api/admin/inspector/test-schema-validation` (attempts to insert `{ type: "invalid_operation", amount: -500, categoryName: "" }` into `transactions`)
- **`mongosh` Equivalent:** Section `[1]` in `database/mongodb_queries.js`.
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** — displays the active `$jsonSchema` definitions and live MongoDB rejection response.
  - Capture: Screenshot or JSON copy showing `rejected: true`, `mongoErrorCode: 121`, `mongoCodeName: "DocumentValidationFailure"`, and the validator rules for `transactions` / `users` / `virtual_accounts`.

---

### Requirement 2 — Single-Field, Compound, and Unique Indexes

- **Implementation:** `database/indexes.ts` (`ensureIndexes`), creating single-field (`{ userId: 1 }`, `{ role: 1 }`), compound (`{ userId: 1, createdAt: -1 }`, `{ userId: 1, type: 1, categoryName: 1 }`), and unique/sparse-unique (`{ email: 1 }`, `{ accountNumber: 1 }`, `{ userId: 1, name: 1 }`, `{ subAccountNumber: 1 }`, `{ 'delegate.email': 1 }`, `{ invoiceNumber: 1 }`, `{ ticketNumber: 1 }`) indexes.
- **UI Steps:** Admin Portal → **MongoDB Diagnostics** → **Indexes & Explain** tab → scroll to the per-collection index tables.
- **API Endpoint:** `GET /api/admin/inspector/indexes`
- **`mongosh` Equivalent:** Section `[2]` in `database/mongodb_queries.js` (`demoDb.transactions.getIndexes()`).
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** — live index metadata queried from Atlas via `.indexes()`.
  - Capture: Table showing index names, key specifications, and Single-field / Compound / Unique constraints across collections.

---

### Requirement 3 — Query Optimization with `.explain("executionStats")`

- **Implementation:** `backend/routes/admin.ts` (`GET /api/admin/inspector/explain`). Drops the benchmark compound index `{ userId: 1, amount: -1 }` if present, runs `.find({ userId, amount: { $gte: Int32(400) } }).hint({ $natural: 1 }).sort({ amount: -1 }).limit(20).explain("executionStats")`, creates `{ userId: 1, amount: -1 }`, and re-runs `.explain("executionStats")` using the new index.
- **UI Steps:**
  1. *(Recommended first)* Run **Requirement 8 (10k Bulk Insert)** so the admin user has at least 10,000 transaction documents to make the `COLLSCAN` vs. `IXSCAN` contrast clearly visible.
  2. Open **MongoDB Diagnostics** → **Indexes & Explain** tab → click **Run Before / After Explain**.
- **API Endpoint:** `GET /api/admin/inspector/explain`
- **`mongosh` Equivalent:** Section `[4]` in `database/mongodb_queries.js`.
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** — live `executionStats` returned directly from Atlas.
  - Capture: Side-by-side comparison of **Before Adding Index (`COLLSCAN`)** vs. **After Adding Index (`IXSCAN`)**, specifically recording `leafScanStage`, `indexUsed`, `totalDocsExamined`, `totalKeysExamined`, `nReturned`, and `executionTimeMillis` from your actual Atlas run.

---

### Requirement 4 — Aggregation Pipeline (`$match`, `$group`, `$lookup`, `$project`, `$sort`)

- **Implementation:**
  - Admin Diagnostics: `backend/routes/admin.ts` (`GET /api/admin/inspector/aggregation`) aggregates `transactions` with `$match`, `$group`, `$lookup` (joining `virtual_accounts`), `$project`, and `$sort`.
  - Customer Reports: `backend/routes/ledger.ts` (`GET /api/reports/spending`) runs three live aggregation pipelines (category breakdown with `$lookup` on `virtual_accounts`, transaction flow by type, and date-bucketed cashflow).
- **UI Steps:**
  - **Admin Diagnostics:** Admin Portal → **MongoDB Diagnostics** → **Aggregation** tab → click **Re-run Pipeline**.
  - **Customer Reports:** Sign in as a customer with recorded expenses → open **Reports** in the left sidebar → adjust time range / scope / type filters.
- **API Endpoints:** `GET /api/admin/inspector/aggregation` and `GET /api/reports/spending`
- **`mongosh` Equivalent:** Section `[5]` in `database/mongodb_queries.js`.
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** — displays the pipeline stages, execution duration, and joined output (or interactive charts in Customer Reports).
  - Capture: Pipeline JSON and live output showing `totalSpentPKR`, `transactionCount`, `averageSpendPKR`, and `currentAccountBalancePKR` joined from `virtual_accounts`.

---

### Requirement 5 — Multi-Document ACID Transactions & Intentional Rollback

- **Implementation:** `database/db.ts` (`runInTransaction`) and `backend/routes/admin.ts` (`POST /api/admin/inspector/test-session-rollback`).
- **Prerequisite:** Requires a **transaction-capable MongoDB Atlas deployment** (replica set or sharded cluster). If transactions are unavailable on the connected deployment, the endpoint reports `supportsTransactions: false` and explains why without modifying balances.
- **UI Steps:** Admin Portal → **MongoDB Diagnostics** → **Sessions & Concurrency** tab → click **Test Session Rollback**.
- **API Endpoint:** `POST /api/admin/inspector/test-session-rollback`
- **`mongosh` Equivalent:** Section `[6]` in `database/mongodb_queries.js`.
- **What Happens Live:**
  - Step 1 tentatively credits `+10,000 PKR` to the user document inside a `ClientSession` transaction.
  - Step 2 intentionally inserts a transaction with `amount: -100`, triggering `$jsonSchema` validation failure and aborting the transaction.
  - The server re-reads the user document and verifies `balanceBefore === balanceAfter`.
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** (requires a live, transaction-capable Atlas cluster to verify rollback).
  - Capture: `supportsTransactions`, `rolledBack`, `balanceBefore`, `balanceAfter`, and the Atlas `rollbackReason` error text from your live run.

---

### Requirement 6 — Atomic Conditional Updates for Concurrent Spends

- **Implementation:** `backend/routes/admin.ts` (`POST /api/admin/inspector/test-concurrency`) and production debit routes in `backend/routes/ledger.ts` / `backend/routes/banking.ts`, using conditional atomic filters `{ _id, userId, balance: { $gte: amount } }` with `$inc`.
- **UI Steps:** Admin Portal → **MongoDB Diagnostics** → **Sessions & Concurrency** tab → click **Run Concurrent Spend Test**.
- **API Endpoint:** `POST /api/admin/inspector/test-concurrency`
- **`mongosh` Equivalent:** Section `[7]` in `database/mongodb_queries.js` (sequential guard demonstration; parallel contention is exercised by `Promise.all` in the TypeScript backend).
- **What Happens Live:** Creates an isolated probe account funded with `PKR 1,000`, fires two simultaneous `Promise.all` spend workers each attempting to spend `PKR 1,000`, and cleans up the probe account afterward.
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** (requires a live Atlas connection).
  - Capture: Worker A vs. Worker B outcomes (`1 SUCCEEDED`, `1 REJECTED`), `finalProbeBalance: 0`, and `preventedDoubleSpend` status from your actual Atlas run.

---

### Requirement 7 — Application RBAC & Optional Atlas Read-Only Database Role

- **Application-Level RBAC (`backend/auth.ts`, `backend/routes/admin.ts`):**
  - Enforces role separation (`user`, `delegate`, `admin`) via `requireAuth`, `requireOwner`, `requireCustomerOrDelegate`, and `requireAdmin`. All administrator accounts have equal access to every admin module; customer/delegate accounts remain blocked from admin routes.
  - **UI Steps:** Admin Portal → **Admin Team** tab → add an administrator and verify both accounts can access the same admin modules.
  - **Forgotten admin credentials:** Configure `ADMIN_RECOVERY_PASSCODE` as a unique random server-side secret of at least 32 characters. From **Login as Admin**, choose **Forgot admin password? Create a recovery admin** to create an additional full-access admin without deleting or changing existing accounts. The endpoint is rate-limited per client IP in-process; deployments with multiple server instances should also enforce rate limits at the gateway.
  - **Customer vs. Admin Isolation:** Attempting to call `/api/admin/overview` with a customer token returns HTTP `403 Forbidden: Administrator role required`.
- **Optional MongoDB Atlas Read-Only Database Role (Privileged Setup — Not Automated):**
  - **Recommended in Atlas UI:** Open **MongoDB Atlas → Security → Database Access → Add New Database User**, choose Password authentication (never hard-code credentials in code), and grant the built-in **`read`** role scoped to `pocketwise_lite`.
  - **Alternative via `mongosh` (with `userAdmin` privileges):**
    ```javascript
    use("pocketwise_lite");
    db.createUser({
      user: "pocketwise_readonly",
      pwd: passwordPrompt(),
      roles: [{ role: "read", db: "pocketwise_lite" }]
    });
    ```
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** for application RBAC (admin navigation + HTTP `403` responses for non-admin users on protected endpoints). Optional screenshot of the read-only user in Atlas Database Access if configured.

---

### Requirement 8 — 10,000+ Seeded Documents & Projected Paginated Retrieval

- **Implementation:**
  - Bulk insertion: `backend/routes/admin.ts` (`POST /api/admin/inspector/bulk-seed`) and CLI script `database/seed.ts` (`npm run seed`) insert 10,000 BSON-typed documents (`2,500` cycles × 4 transactions) via `insertMany(..., { ordered: false })`.
  - Paginated retrieval with explicit projection: `backend/routes/ledger.ts` (`GET /api/transactions`) applies `TRANSACTION_LIST_PROJECTION` (returning only the 13 fields needed by `serializeTransaction` and omitting `userId`), combined with filters, `.sort({ createdAt: -1 })`, `.skip((page - 1) * limit)`, and `.limit(limit)`.
- **UI Steps:**
  - **Admin Diagnostics:** Admin Portal → **MongoDB Diagnostics** → **10k Bulk Insert** tab → click **Insert 10,000 Transactions** (inserts 10,000 rows for the signed-in admin and benchmarks page-1 projected retrieval).
  - **Customer Ledger Pagination:** Sign in as a customer (or inspect the seeded user's ledger) → open **Transactions** → test page navigation, page size, type/account filters, and search.
- **CLI Alternative (against an Atlas test database only):**
  ```bash
  MONGODB_URI="mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority" \
  MONGODB_DB_NAME="pocketwise_lite_demo" \
  npm run seed
  ```
- **Live Output & Evidence to Capture:**
  - Live output: **Yes** — displays `insertedCount` (`10,000`), `insertDurationMs`, `paginatedQueryMs`, and `totalUserTransactions`, plus paginated responses from `GET /api/transactions?page=1&limit=20`.
  - Capture: Bulk insert summary metrics from your actual Atlas run and paginated ledger view/response showing `page`, `limit`, `total`, `totalPages`, and `queryDurationMs`.

---

## Summary Checklist for Live Atlas Evaluation

| # | Requirement | Produces Live Output | Primary UI / Command |
| --- | --- | --- | --- |
| 1 | JSON Schema Validation & Rejection | Yes (Atlas required) | Diagnostics → **JSON Schema** → Run Validation Rejection Test |
| 2 | Single, Compound & Unique Indexes | Yes (Atlas required) | Diagnostics → **Indexes & Explain** (index tables) |
| 3 | `.explain("executionStats")` Benchmark | Yes (Atlas required) | Diagnostics → **Indexes & Explain** → Run Before / After Explain |
| 4 | Aggregation (`$match`/`$group`/`$lookup`/`$sort`) | Yes (Atlas required) | Diagnostics → **Aggregation** & Customer **Reports** |
| 5 | Multi-Document Transaction Rollback | Yes (transaction-capable Atlas cluster required) | Diagnostics → **Sessions & Concurrency** → Test Session Rollback |
| 6 | Atomic Conditional Concurrency Guard | Yes (Atlas required) | Diagnostics → **Sessions & Concurrency** → Run Concurrent Spend Test |
| 7 | Equal Admin Access + Optional Atlas Read-Only Role | Yes (App RBAC live; Atlas user optional) | Admin Portal → **Admin Team** + Atlas Database Access |
| 8 | 10,000+ Bulk Seed & Projected Pagination | Yes (Atlas required) | Diagnostics → **10k Bulk Insert** & Customer **Transactions** |
