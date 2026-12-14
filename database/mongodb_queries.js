// ============================================================================
// PocketWise Lite — Native MongoDB Shell (mongosh / MongoDB Compass) Script
// Target: mongodb://127.0.0.1:27017/pocketwise_lite
// Demonstrates all 8 requirements using pure BSON types and MongoDB commands.
// ============================================================================

use("pocketwise_lite");

// ----------------------------------------------------------------------------
// 1. JSON Schema Validation ($jsonSchema with required, bsonType, min/max)
// ----------------------------------------------------------------------------
db.createCollection("transactions", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["userId", "type", "amount", "categoryName", "description", "isBulkSeed", "createdAt"],
      properties: {
        userId: { bsonType: "objectId" },
        type: { enum: ["income", "expense", "allocation", "transfer", "reclaim"] },
        amount: { bsonType: ["int", "long"], minimum: 1, maximum: 100000000000 },
        fromAccountId: { bsonType: ["objectId", "null"] },
        toAccountId: { bsonType: ["objectId", "null"] },
        categoryName: { bsonType: "string", minLength: 1, maxLength: 80 },
        description: { bsonType: "string", minLength: 0, maxLength: 240 },
        isBulkSeed: { bsonType: "bool" },
        createdAt: { bsonType: "date" }
      }
    }
  },
  validationLevel: "strict",
  validationAction: "error"
});

// Invalid insert probe (expected to fail with DocumentValidationFailure code 121):
try {
  db.transactions.insertOne({
    userId: new ObjectId(),
    type: "invalid_type",
    amount: NumberInt(-500),
    categoryName: "",
    description: "Invalid test",
    isBulkSeed: false,
    createdAt: new ISODate()
  });
} catch (err) {
  print("Schema Validation Rejected Insert:", err.message);
}

// ----------------------------------------------------------------------------
// 2. Indexes (Single-field + Compound + Unique)
// ----------------------------------------------------------------------------
db.users.createIndex({ email: 1 }, { unique: true, name: "idx_users_email_unique" });
db.virtual_accounts.createIndex({ userId: 1 }, { name: "idx_accounts_userId" });
db.virtual_accounts.createIndex({ userId: 1, name: 1 }, { unique: true, name: "idx_accounts_userId_name_unique" });
db.transactions.createIndex({ userId: 1 }, { name: "idx_tx_userId" });
db.transactions.createIndex({ userId: 1, createdAt: -1 }, { name: "idx_tx_userId_createdAt_desc" });

// ----------------------------------------------------------------------------
// 3. Query Optimization (.explain("executionStats") before & after index)
// ----------------------------------------------------------------------------
const sampleUserId = new ObjectId();
const sampleAccountId = new ObjectId();

// Seed 10,000 BSON documents (Requirement 8: Large Data insertMany)
const bulkDocs = [];
for (let i = 0; i < 10000; i++) {
  bulkDocs.push({
    userId: sampleUserId,
    type: i % 2 === 0 ? "expense" : "income",
    amount: NumberInt(400 + (i % 500)),
    fromAccountId: i % 2 === 0 ? sampleAccountId : null,
    toAccountId: null,
    categoryName: i % 2 === 0 ? "Food" : "Income",
    description: "BSON bulk row #" + i,
    isBulkSeed: true,
    createdAt: new ISODate()
  });
}
db.transactions.insertMany(bulkDocs, { ordered: false });

// BEFORE adding { userId: 1, amount: -1 } index:
const beforeStats = db.transactions
  .find({ userId: sampleUserId, amount: { $gte: NumberInt(400) } })
  .hint({ $natural: 1 })
  .sort({ amount: -1 })
  .limit(20)
  .explain("executionStats");
print("Before Index -> docsExamined:", beforeStats.executionStats.totalDocsExamined,
      "timeMs:", beforeStats.executionStats.executionTimeMillis);

// Add compound index:
db.transactions.createIndex({ userId: 1, amount: -1 }, { name: "idx_tx_userId_amount_desc" });

// AFTER adding index:
const afterStats = db.transactions
  .find({ userId: sampleUserId, amount: { $gte: NumberInt(400) } })
  .hint("idx_tx_userId_amount_desc")
  .sort({ amount: -1 })
  .limit(20)
  .explain("executionStats");
print("After Index -> docsExamined:", afterStats.executionStats.totalDocsExamined,
      "timeMs:", afterStats.executionStats.executionTimeMillis);

// Paginated retrieval using skip/limit:
db.transactions
  .find({ userId: sampleUserId })
  .sort({ createdAt: -1 })
  .skip(0)
  .limit(20)
  .toArray();

// ----------------------------------------------------------------------------
// 4. Aggregation Pipeline ($match, $group, $lookup, $project, $sort)
// ----------------------------------------------------------------------------
db.transactions.aggregate([
  { $match: { userId: sampleUserId, type: "expense" } },
  {
    $group: {
      _id: { categoryName: "$categoryName", accountId: "$fromAccountId" },
      totalSpent: { $sum: "$amount" },
      transactionCount: { $sum: 1 },
      avgSpend: { $avg: "$amount" }
    }
  },
  {
    $lookup: {
      from: "virtual_accounts",
      localField: "_id.accountId",
      foreignField: "_id",
      as: "accountDoc"
    }
  },
  {
    $project: {
      _id: 0,
      category: "$_id.categoryName",
      totalSpent: 1,
      transactionCount: 1,
      avgSpend: 1,
      currentAccountBalance: { $ifNull: [{ $arrayElemAt: ["$accountDoc.balance", 0] }, null] }
    }
  },
  { $sort: { totalSpent: -1 } }
]).toArray();

// ----------------------------------------------------------------------------
// 5. Multi-Document Transaction with Rollback (Requires replica set / rs0)
// ----------------------------------------------------------------------------
// const session = db.getMongo().startSession();
// session.withTransaction(() => {
//   const sDb = session.getDatabase("pocketwise_lite");
//   sDb.users.updateOne({ _id: sampleUserId }, { $inc: { totalBalance: NumberInt(1000) } });
//   sDb.transactions.insertOne({ userId: sampleUserId, type: "income", amount: NumberInt(-1) }); // triggers rollback
// });

// ----------------------------------------------------------------------------
// 6. Concurrency Protection (Atomic conditional update with $gte guard)
// ----------------------------------------------------------------------------
db.virtual_accounts.updateOne(
  { _id: sampleAccountId, userId: sampleUserId, balance: { $gte: NumberInt(500) } },
  { $inc: { balance: NumberInt(-500) } }
);

// ----------------------------------------------------------------------------
// 7. Bonus: MongoDB Read-Only Role User
// ----------------------------------------------------------------------------
// Run once as admin in mongosh to create a read-only database user:
// db.createUser({
//   user: "pocketwise_readonly",
//   pwd: "ChangeMeStrongPassword!",
//   roles: [{ role: "read", db: "pocketwise_lite" }]
// });
