// ============================================================================
// PocketWise Lite — MongoDB Shell (mongosh) Atlas Demonstration Script
// ============================================================================
//
// PURPOSE:
//   Companion mongosh script demonstrating PocketWise Lite's MongoDB features
//   directly against MongoDB Atlas. Production application routes continue to
//   use the official MongoDB Node.js driver in TypeScript (backend/routes/*.ts
//   and database/*.ts); this script is strictly a repeatable demonstration tool.
//
// ATLAS PREREQUISITES:
//   1. A MongoDB Atlas cluster (M0/M2/M5 or dedicated replica set/sharded
//      cluster — replica set topology is required for multi-document ACID
//      transactions in Section 5).
//   2. Atlas Security -> Network Access configured for your client IP.
//   3. An Atlas database user with readWrite privileges on the isolated demo
//      database "pocketwise_lite_demo" (or readWriteAnyDatabase).
//
// HOW TO RUN (replace placeholders; never commit real credentials):
//   mongosh "mongodb+srv://<username>@<cluster>.mongodb.net/" --file database/mongodb_queries.js
//   (mongosh will prompt securely for the password when omitted from the URI.)
//
// SAFETY & REPEATABILITY:
//   - Writes ONLY to an isolated database named "pocketwise_lite_demo".
//   - Never modifies or deletes documents in the production "pocketwise_lite"
//     database.
//   - Resets its own demo collections at startup so every run is idempotent
//     and prevents duplicate 10,000-row inserts.
// ============================================================================

const DEMO_DB_NAME = "pocketwise_lite_demo";
const demoDb = db.getSiblingDB(DEMO_DB_NAME);

print("====================================================================");
print("PocketWise Lite — MongoDB Atlas mongosh Demonstration");
print("Isolated Demo Database:", DEMO_DB_NAME);
print("====================================================================");

// Guardrail: never allow accidental reset of a non-demo database name.
if (DEMO_DB_NAME !== "pocketwise_lite_demo") {
  throw new Error("Refusing to reset a non-demo database.");
}

// Clean only our isolated demo collections so repeated runs stay idempotent.
["users", "virtual_accounts", "transactions"].forEach((colName) => {
  if (demoDb.getCollectionNames().includes(colName)) {
    demoDb.getCollection(colName).drop();
  }
});

// ----------------------------------------------------------------------------
// 1. JSON Schema Validation ($jsonSchema aligned with database/schemas.ts)
//    Required fields, BSON types, enums, and numeric/string bounds.
// ----------------------------------------------------------------------------
print("\n[1] Creating schema-validated collections (users, virtual_accounts, transactions)...");

demoDb.createCollection("users", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: [
        "name",
        "email",
        "passwordHash",
        "role",
        "totalBalance",
        "unallocatedBalance",
        "createdAt",
      ],
      additionalProperties: true,
      properties: {
        name: { bsonType: "string", minLength: 1, maxLength: 120 },
        email: { bsonType: "string", minLength: 3, maxLength: 254 },
        passwordHash: { bsonType: "string", minLength: 10, maxLength: 512 },
        role: { enum: ["user", "admin"] },
        adminRoleLabel: { bsonType: ["string", "null"] },
        adminScopes: { bsonType: "array" },
        accountNumber: { bsonType: "string", minLength: 14, maxLength: 14 },
        monthlyIncomePKR: { bsonType: ["int", "long"], minimum: 0, maximum: 100000000000 },
        membershipTier: { enum: ["Basic", "Classic/Gold", "Platinum", "Private"] },
        accountStatus: { enum: ["active", "pending_disable", "disabled"] },
        totalBalance: { bsonType: ["int", "long"], minimum: 0, maximum: 100000000000 },
        unallocatedBalance: { bsonType: ["int", "long"], minimum: 0, maximum: 100000000000 },
        createdAt: { bsonType: "date" },
      },
    },
  },
  validationLevel: "strict",
  validationAction: "error",
});

demoDb.createCollection("virtual_accounts", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["userId", "name", "balance", "isDefault", "createdAt"],
      additionalProperties: true,
      properties: {
        userId: { bsonType: "objectId" },
        name: { bsonType: "string", minLength: 1, maxLength: 60 },
        balance: { bsonType: ["int", "long"], minimum: 0, maximum: 100000000000 },
        isDefault: { bsonType: "bool" },
        createdAt: { bsonType: "date" },
      },
    },
  },
  validationLevel: "strict",
  validationAction: "error",
});

demoDb.createCollection("transactions", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: [
        "userId",
        "type",
        "amount",
        "categoryName",
        "description",
        "isBulkSeed",
        "createdAt",
      ],
      additionalProperties: true,
      properties: {
        userId: { bsonType: "objectId" },
        type: { enum: ["income", "expense", "allocation", "transfer", "reclaim", "payment"] },
        amount: { bsonType: ["int", "long"], minimum: 1, maximum: 100000000000 },
        fromAccountId: { bsonType: ["objectId", "null"] },
        toAccountId: { bsonType: ["objectId", "null"] },
        subAccountId: { bsonType: ["objectId", "null"] },
        senderAccountNumber: { bsonType: ["string", "null"] },
        fromAccountName: { bsonType: ["string", "null"] },
        toAccountName: { bsonType: ["string", "null"] },
        categoryName: { bsonType: "string", minLength: 1, maxLength: 80 },
        description: { bsonType: "string", minLength: 0, maxLength: 240 },
        isBulkSeed: { bsonType: "bool" },
        createdAt: { bsonType: "date" },
      },
    },
  },
  validationLevel: "strict",
  validationAction: "error",
});

// Invalid insert probe (expected to fail with DocumentValidationFailure code 121):
try {
  demoDb.transactions.insertOne({
    userId: new ObjectId(),
    type: "invalid_operation",
    amount: NumberInt(-500),
    fromAccountId: null,
    toAccountId: null,
    fromAccountName: null,
    toAccountName: null,
    categoryName: "",
    description: "Schema validation rejection probe",
    isBulkSeed: false,
    createdAt: new ISODate(),
  });
  print("ERROR: Invalid document was unexpectedly accepted!");
} catch (err) {
  print("Schema Validation Rejected Invalid Insert (expected):", err.code, err.codeName, "-", err.message);
}

// ----------------------------------------------------------------------------
// 2. Indexes (Single-field + Compound + Unique, aligned with database/indexes.ts)
// ----------------------------------------------------------------------------
print("\n[2] Creating single-field, compound, and unique indexes...");

demoDb.users.createIndex({ email: 1 }, { unique: true, name: "idx_users_email_unique" });
demoDb.users.createIndex(
  { accountNumber: 1 },
  { unique: true, sparse: true, name: "idx_users_accountNumber_unique" }
);
demoDb.users.createIndex({ role: 1 }, { name: "idx_users_role" });

demoDb.virtual_accounts.createIndex({ userId: 1 }, { name: "idx_accounts_userId" });
demoDb.virtual_accounts.createIndex(
  { userId: 1, name: 1 },
  { unique: true, name: "idx_accounts_userId_name_unique" }
);

demoDb.transactions.createIndex({ userId: 1 }, { name: "idx_tx_userId" });
demoDb.transactions.createIndex(
  { userId: 1, createdAt: -1 },
  { name: "idx_tx_userId_createdAt_desc" }
);
demoDb.transactions.createIndex(
  { userId: 1, type: 1, categoryName: 1 },
  { name: "idx_tx_userId_type_category" }
);
demoDb.transactions.createIndex(
  { userId: 1, fromAccountId: 1, createdAt: -1 },
  { name: "idx_tx_userId_fromAccount_createdAt" }
);
demoDb.transactions.createIndex(
  { userId: 1, toAccountId: 1, createdAt: -1 },
  { name: "idx_tx_userId_toAccount_createdAt" }
);

print("Transactions indexes:", EJSON.stringify(demoDb.transactions.getIndexes().map((i) => i.name)));

// ----------------------------------------------------------------------------
// 3. Seed 10,000 BSON Documents (Requirement 8: Large Dataset + Pagination)
//    Mirrors backend/routes/admin.ts bulk-seed (2,500 cycles * 4 = 10,000 docs)
// ----------------------------------------------------------------------------
print("\n[3] Seeding demo user, 4 virtual accounts, and 10,000 BSON transactions...");

const sampleUserId = new ObjectId();
const now = new Date();

demoDb.users.insertOne({
  _id: sampleUserId,
  name: "Atlas Demo User",
  email: "atlas.demo@pocketwise.example",
  // Non-login synthetic placeholder hash (satisfies minLength: 10 schema rule; never a real credential)
  passwordHash: "demo_non_login_placeholder_hash_value",
  role: "user",
  accountNumber: "10000000000001",
  monthlyIncomePKR: NumberInt(150000),
  membershipTier: "Classic/Gold",
  accountStatus: "active",
  totalBalance: NumberInt(500000),
  unallocatedBalance: NumberInt(0),
  createdAt: now,
});

const accountSpecs = ["Food", "Bills", "Transport", "Savings"].map((name) => ({
  _id: new ObjectId(),
  userId: sampleUserId,
  name,
  balance: NumberInt(125000),
  isDefault: true,
  createdAt: now,
}));
demoDb.virtual_accounts.insertMany(accountSpecs);

const cycleCount = 2500; // 2,500 * 4 = 10,000 documents
const bulkDocs = [];
const baseTimeMs = now.getTime() - cycleCount * 60 * 1000;

for (let i = 0; i < cycleCount; i++) {
  const acc = accountSpecs[i % accountSpecs.length];
  const t0 = new Date(baseTimeMs + i * 60000);
  const t1 = new Date(baseTimeMs + i * 60000 + 10000);
  const t2 = new Date(baseTimeMs + i * 60000 + 20000);
  const t3 = new Date(baseTimeMs + i * 60000 + 30000);

  bulkDocs.push(
    {
      userId: sampleUserId,
      type: "income",
      amount: NumberInt(1000),
      fromAccountId: null,
      toAccountId: null,
      fromAccountName: "Salary / Demo Seed",
      toAccountName: "Unallocated Wallet",
      categoryName: "Income",
      description: "Demo cycle #" + (i + 1) + " income",
      isBulkSeed: true,
      createdAt: t0,
    },
    {
      userId: sampleUserId,
      type: "allocation",
      amount: NumberInt(1000),
      fromAccountId: null,
      toAccountId: acc._id,
      fromAccountName: "Unallocated Wallet",
      toAccountName: acc.name,
      categoryName: acc.name,
      description: "Demo cycle #" + (i + 1) + " allocation",
      isBulkSeed: true,
      createdAt: t1,
    },
    {
      userId: sampleUserId,
      type: "expense",
      amount: NumberInt(400),
      fromAccountId: acc._id,
      toAccountId: null,
      fromAccountName: acc.name,
      toAccountName: "Merchant / Expense",
      categoryName: acc.name,
      description: "Demo cycle #" + (i + 1) + " expense A",
      isBulkSeed: true,
      createdAt: t2,
    },
    {
      userId: sampleUserId,
      type: "expense",
      amount: NumberInt(400),
      fromAccountId: acc._id,
      toAccountId: null,
      fromAccountName: acc.name,
      toAccountName: "Merchant / Expense",
      categoryName: acc.name,
      description: "Demo cycle #" + (i + 1) + " expense B",
      isBulkSeed: true,
      createdAt: t3,
    }
  );
}

const seedStart = Date.now();
demoDb.transactions.insertMany(bulkDocs.slice(0, 5000), { ordered: false });
demoDb.transactions.insertMany(bulkDocs.slice(5000), { ordered: false });
const totalSeeded = demoDb.transactions.countDocuments({ userId: sampleUserId });
print("Inserted transactions:", totalSeeded, "in", Date.now() - seedStart, "ms");

// Paginated retrieval with explicit projection (aligned with GET /api/transactions):
const TRANSACTION_LIST_PROJECTION = {
  _id: 1,
  type: 1,
  amount: 1,
  fromAccountId: 1,
  toAccountId: 1,
  subAccountId: 1,
  senderAccountNumber: 1,
  fromAccountName: 1,
  toAccountName: 1,
  categoryName: 1,
  description: 1,
  isBulkSeed: 1,
  createdAt: 1,
};

const page1 = demoDb.transactions
  .find({ userId: sampleUserId }, TRANSACTION_LIST_PROJECTION)
  .sort({ createdAt: -1 })
  .skip(0)
  .limit(20)
  .toArray();
print("Paginated page 1 returned:", page1.length, "docs (projected keys:", Object.keys(page1[0]).join(", ") + ")");

// ----------------------------------------------------------------------------
// 4. Query Optimization (.explain("executionStats") Before & After Index)
//    Aligned with GET /api/admin/inspector/explain
// ----------------------------------------------------------------------------
print("\n[4] Running before/after .explain('executionStats') benchmark...");

const benchIndexName = "idx_tx_userId_amount_desc_bench";
const benchFilter = { userId: sampleUserId, amount: { $gte: NumberInt(400) } };

const beforeStats = demoDb.transactions
  .find(benchFilter)
  .hint({ $natural: 1 })
  .sort({ amount: -1 })
  .allowDiskUse(true)
  .limit(20)
  .explain("executionStats");

print(
  "BEFORE index (COLLSCAN) -> totalDocsExamined:",
  beforeStats.executionStats.totalDocsExamined,
  "| totalKeysExamined:",
  beforeStats.executionStats.totalKeysExamined,
  "| nReturned:",
  beforeStats.executionStats.nReturned,
  "| executionTimeMillis:",
  beforeStats.executionStats.executionTimeMillis
);

demoDb.transactions.createIndex({ userId: 1, amount: -1 }, { name: benchIndexName });

const afterStats = demoDb.transactions
  .find(benchFilter)
  .hint(benchIndexName)
  .sort({ amount: -1 })
  .limit(20)
  .explain("executionStats");

print(
  "AFTER index (IXSCAN)    -> totalDocsExamined:",
  afterStats.executionStats.totalDocsExamined,
  "| totalKeysExamined:",
  afterStats.executionStats.totalKeysExamined,
  "| nReturned:",
  afterStats.executionStats.nReturned,
  "| executionTimeMillis:",
  afterStats.executionStats.executionTimeMillis
);

// ----------------------------------------------------------------------------
// 5. Aggregation Pipeline ($match, $group, $lookup, $project, $sort)
//    Aligned with GET /api/admin/inspector/aggregation & GET /api/reports/spending
// ----------------------------------------------------------------------------
print("\n[5] Executing $match -> $group -> $lookup -> $project -> $sort aggregation...");

const aggResults = demoDb.transactions
  .aggregate([
    { $match: { userId: sampleUserId, type: "expense" } },
    {
      $group: {
        _id: { categoryName: "$categoryName", accountId: "$fromAccountId" },
        totalSpentPKR: { $sum: "$amount" },
        transactionCount: { $sum: 1 },
        averageSpendPKR: { $avg: "$amount" },
      },
    },
    {
      $lookup: {
        from: "virtual_accounts",
        localField: "_id.accountId",
        foreignField: "_id",
        as: "accountDoc",
      },
    },
    {
      $project: {
        _id: 0,
        category: "$_id.categoryName",
        totalSpentPKR: 1,
        transactionCount: 1,
        averageSpendPKR: 1,
        currentAccountBalancePKR: {
          $ifNull: [{ $arrayElemAt: ["$accountDoc.balance", 0] }, null],
        },
        accountActive: { $gt: [{ $size: "$accountDoc" }, 0] },
      },
    },
    { $sort: { totalSpentPKR: -1 } },
  ])
  .toArray();

print("Aggregation output:", EJSON.stringify(aggResults));

// ----------------------------------------------------------------------------
// 6. Multi-Document Transaction with Intentional Rollback
//    Aligned with POST /api/admin/inspector/test-session-rollback
//    Requires a transaction-capable Atlas deployment (replica set / sharded).
// ----------------------------------------------------------------------------
print("\n[6] Testing multi-document ACID transaction rollback...");

const helloInfo = demoDb.adminCommand({ hello: 1 });
const txSupported = Boolean(helloInfo.setName) || helloInfo.msg === "isdbgrid";

if (!txSupported) {
  print(
    "Transactions not supported on this deployment topology. Connect to a transaction-capable MongoDB Atlas cluster (replica set or sharded cluster) to run the rollback test."
  );
} else {
  const balanceBefore = demoDb.users.findOne({ _id: sampleUserId }).totalBalance;
  const session = db.getMongo().startSession();
  try {
    session.withTransaction(() => {
      const sDb = session.getDatabase(DEMO_DB_NAME);
      // Step 1: Tentatively credit +10,000 PKR
      sDb.users.updateOne(
        { _id: sampleUserId },
        { $inc: { totalBalance: NumberInt(10000), unallocatedBalance: NumberInt(10000) } }
      );
      // Step 2: Intentionally fail $jsonSchema validation (negative amount) to force abort
      sDb.transactions.insertOne({
        userId: sampleUserId,
        type: "income",
        amount: NumberInt(-100),
        fromAccountId: null,
        toAccountId: null,
        fromAccountName: null,
        toAccountName: null,
        categoryName: "RollbackTest",
        description: "Intentional abort step",
        isBulkSeed: false,
        createdAt: new ISODate(),
      });
    });
  } catch (txErr) {
    print("Transaction aborted as expected:", txErr.message);
  } finally {
    session.endSession();
  }

  const balanceAfter = demoDb.users.findOne({ _id: sampleUserId }).totalBalance;
  print(
    "Rollback verification -> balanceBefore:",
    balanceBefore,
    "| balanceAfter:",
    balanceAfter,
    "| rolledBack:",
    balanceBefore === balanceAfter
  );
}

// ----------------------------------------------------------------------------
// 7. Concurrency Protection (Atomic Conditional Update with $gte Guard)
//    Aligned with POST /api/admin/inspector/test-concurrency
//    Note: mongosh executes sequentially; the TypeScript backend runs two
//    simultaneous Promise.all workers against this same atomic $gte guard.
// ----------------------------------------------------------------------------
print("\n[7] Demonstrating atomic conditional $gte double-spend guard...");

const probeAccountId = new ObjectId();
demoDb.virtual_accounts.insertOne({
  _id: probeAccountId,
  userId: sampleUserId,
  name: "ConcurrencyProbe",
  balance: NumberInt(1000),
  isDefault: false,
  createdAt: new ISODate(),
});

const spendAttempt1 = demoDb.virtual_accounts.updateOne(
  { _id: probeAccountId, userId: sampleUserId, balance: { $gte: NumberInt(1000) } },
  { $inc: { balance: NumberInt(-1000) } }
);
const spendAttempt2 = demoDb.virtual_accounts.updateOne(
  { _id: probeAccountId, userId: sampleUserId, balance: { $gte: NumberInt(1000) } },
  { $inc: { balance: NumberInt(-1000) } }
);
const finalProbeBalance = demoDb.virtual_accounts.findOne({ _id: probeAccountId }).balance;

print(
  "Attempt 1 modifiedCount:",
  spendAttempt1.modifiedCount,
  "| Attempt 2 modifiedCount:",
  spendAttempt2.modifiedCount,
  "| Final Balance:",
  finalProbeBalance
);

// ----------------------------------------------------------------------------
// 8. OPTIONAL PRIVILEGED SETUP: MongoDB Read-Only Role User
//    NOT executed automatically. Never store real passwords in source control.
//
//    Recommended on MongoDB Atlas:
//      Atlas UI -> Security -> Database Access -> Add New Database User
//      Authentication Method: Password (autogenerated or entered in Atlas UI)
//      Built-in / Specific Privileges: "read" on database "pocketwise_lite"
//
//    Alternative via mongosh (only when connected with userAdmin privileges;
//    passwordPrompt() interactively asks for a password without hard-coding):
//
//      const prodDb = db.getSiblingDB("pocketwise_lite");
//      prodDb.createUser({
//        user: "pocketwise_readonly",
//        pwd: passwordPrompt(),
//        roles: [{ role: "read", db: "pocketwise_lite" }]
//      });
// ----------------------------------------------------------------------------
print("\nDemonstration complete on isolated database:", DEMO_DB_NAME);
