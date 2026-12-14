import 'dotenv/config';
import crypto from 'crypto';
import { ObjectId } from 'mongodb';
import {
  connectToMongo,
  getAccountsCollection,
  getDbStatus,
  getMongoClient,
  getTransactionsCollection,
  getUsersCollection,
  runInTransaction,
  toBsonInt,
} from './db.ts';
import type { TransactionDoc } from './db.ts';

/**
 * MongoDB Atlas BSON Bulk Seed Script (10,000+ documents)
 *
 * Usage:
 *   MONGODB_URI="mongodb+srv://..." npm run seed
 *
 * Connects to MongoDB Atlas via MONGODB_URI (database defaults to pocketwise_lite or
 * MONGODB_DB_NAME), creates a demo user if not present, initializes removable default
 * virtual accounts, and inserts 10,000 BSON-typed transaction documents using
 * insertMany({ ordered: false }).
 */

async function hashPasswordForSeed(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
  return `${salt}:${key.toString('hex')}`;
}

async function main() {
  const db = await connectToMongo();
  if (!db) {
    const status = getDbStatus();
    console.error(
      status.error ||
        'Cannot connect to MongoDB Atlas. Set MONGODB_URI to your Atlas cluster URI and verify Network Access.'
    );
    process.exit(1);
  }

  const usersCol = getUsersCollection();
  const accountsCol = getAccountsCollection();
  const txCol = getTransactionsCollection();

  const targetEmail = (process.env.SEED_USER_EMAIL || 'demo@pocketwise.local').toLowerCase();
  let user = await usersCol.findOne({ email: targetEmail });

  if (!user) {
    const seedPassword = crypto.randomBytes(12).toString('hex');
    const passwordHash = await hashPasswordForSeed(seedPassword);
    const now = new Date();
    const userId = new ObjectId();

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      await usersCol.insertOne(
        {
          _id: userId,
          name: 'PocketWise Seed User',
          email: targetEmail,
          passwordHash,
          role: 'user',
          totalBalance: toBsonInt(0),
          unallocatedBalance: toBsonInt(0),
          createdAt: now,
        },
        opts
      );

      await accountsCol.insertMany(
        ['Food', 'Bills', 'Transport', 'Savings'].map((name) => ({
          userId,
          name,
          balance: toBsonInt(0),
          isDefault: true,
          createdAt: now,
        })),
        opts
      );
    });

    user = await usersCol.findOne({ _id: userId });
  }

  if (!user || !user._id) {
    throw new Error('Failed to resolve seed user.');
  }

  let accounts = await accountsCol.find({ userId: user._id }).toArray();
  if (accounts.length === 0) {
    const now = new Date();
    await accountsCol.insertMany(
      ['Food', 'Bills', 'Transport', 'Savings'].map((name) => ({
        userId: user._id!,
        name,
        balance: toBsonInt(0),
        isDefault: true,
        createdAt: now,
      }))
    );
    accounts = await accountsCol.find({ userId: user._id }).toArray();
  }

  const cycleCount = 2500; // 2,500 * 4 = 10,000 documents
  const docs: TransactionDoc[] = [];
  const accountDeltas = new Map<string, number>();
  for (const acc of accounts) {
    accountDeltas.set(acc._id!.toHexString(), 0);
  }

  const baseTime = Date.now() - cycleCount * 60 * 1000;

  for (let i = 0; i < cycleCount; i++) {
    const acc = accounts[i % accounts.length];
    const accHex = acc._id!.toHexString();
    const t0 = new Date(baseTime + i * 60000);
    const t1 = new Date(baseTime + i * 60000 + 10000);
    const t2 = new Date(baseTime + i * 60000 + 20000);
    const t3 = new Date(baseTime + i * 60000 + 30000);

    docs.push(
      {
        userId: user._id,
        type: 'income',
        amount: toBsonInt(1000),
        fromAccountId: null,
        toAccountId: null,
        fromAccountName: 'Seed Income',
        toAccountName: 'Unallocated Wallet',
        categoryName: 'Income',
        description: `Seed cycle #${i + 1} income`,
        isBulkSeed: true,
        createdAt: t0,
      },
      {
        userId: user._id,
        type: 'allocation',
        amount: toBsonInt(1000),
        fromAccountId: null,
        toAccountId: acc._id!,
        fromAccountName: 'Unallocated Wallet',
        toAccountName: acc.name,
        categoryName: acc.name,
        description: `Seed cycle #${i + 1} allocation`,
        isBulkSeed: true,
        createdAt: t1,
      },
      {
        userId: user._id,
        type: 'expense',
        amount: toBsonInt(400),
        fromAccountId: acc._id!,
        toAccountId: null,
        fromAccountName: acc.name,
        toAccountName: 'Merchant / Expense',
        categoryName: acc.name,
        description: `Seed cycle #${i + 1} expense A`,
        isBulkSeed: true,
        createdAt: t2,
      },
      {
        userId: user._id,
        type: 'expense',
        amount: toBsonInt(400),
        fromAccountId: acc._id!,
        toAccountId: null,
        fromAccountName: acc.name,
        toAccountName: 'Merchant / Expense',
        categoryName: acc.name,
        description: `Seed cycle #${i + 1} expense B`,
        isBulkSeed: true,
        createdAt: t3,
      }
    );

    accountDeltas.set(accHex, (accountDeltas.get(accHex) || 0) + 200);
  }

  const startedAt = performance.now();
  const [r1, r2] = await Promise.all([
    txCol.insertMany(docs.slice(0, 5000), { ordered: false }),
    txCol.insertMany(docs.slice(5000), { ordered: false }),
  ]);

  const totalNetIncrease = cycleCount * 200;
  await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    await usersCol.updateOne(
      { _id: user!._id },
      { $inc: { totalBalance: toBsonInt(totalNetIncrease) } },
      opts
    );

    for (const [accHex, delta] of accountDeltas.entries()) {
      if (delta !== 0) {
        await accountsCol.updateOne(
          { _id: new ObjectId(accHex), userId: user!._id },
          { $inc: { balance: toBsonInt(delta) } },
          opts
        );
      }
    }
  });

  const elapsedMs = (performance.now() - startedAt).toFixed(2);
  console.log(
    `[Seed] Inserted ${r1.insertedCount + r2.insertedCount} BSON transactions for ${targetEmail} in ${elapsedMs} ms.`
  );

  await getMongoClient().close();
}

main().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
