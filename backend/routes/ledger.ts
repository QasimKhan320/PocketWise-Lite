import { Router } from 'express';
import { ObjectId } from 'mongodb';
import type { Filter } from 'mongodb';
import {
  asCleanString,
  parsePositiveIntPKR,
  requireAuth,
  requireCustomerOrDelegate,
  requireDatabase,
  requireOwner,
} from '../auth.ts';
import { executeDueScheduledRules } from './banking.ts';
import {
  fromBsonInt,
  getAccountsCollection,
  getAutomationRulesCollection,
  getSubAccountsCollection,
  getTransactionsCollection,
  getUsersCollection,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';
import type { TransactionDoc, TransactionType } from '../../database/db.ts';

const router = Router();
router.use(requireDatabase, requireAuth);

type DashboardPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

function serializeAccount(doc: {
  _id?: ObjectId;
  name: string;
  balance: unknown;
  isDefault: boolean;
  createdAt: Date;
}) {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    balance: fromBsonInt(doc.balance),
    isDefault: Boolean(doc.isDefault),
    createdAt: doc.createdAt.toISOString(),
  };
}

export const TRANSACTION_LIST_PROJECTION = {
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
} as const;

export function serializeTransaction(doc: TransactionDoc) {
  return {
    id: doc._id!.toHexString(),
    type: doc.type,
    amount: fromBsonInt(doc.amount),
    fromAccountId: doc.fromAccountId ? doc.fromAccountId.toHexString() : null,
    toAccountId: doc.toAccountId ? doc.toAccountId.toHexString() : null,
    subAccountId: doc.subAccountId ? doc.subAccountId.toHexString() : null,
    senderAccountNumber: doc.senderAccountNumber ?? null,
    fromAccountName: doc.fromAccountName,
    toAccountName: doc.toAccountName,
    categoryName: doc.categoryName,
    description: doc.description,
    isBulkSeed: Boolean(doc.isBulkSeed),
    createdAt: doc.createdAt.toISOString(),
  };
}

interface TimeBucketSpec {
  key: string;
  label: string;
  timestamp: string;
}

function getIsoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function buildPeriodBuckets(period: DashboardPeriod, now = new Date()): {
  windowStart: Date;
  dateFormat: string;
  buckets: TimeBucketSpec[];
} {
  const buckets: TimeBucketSpec[] = [];

  if (period === 'daily') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 13, 0, 0, 0));
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i, 12, 0, 0));
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      buckets.push({ key, label, timestamp: d.toISOString() });
    }
    return { windowStart: start, dateFormat: '%Y-%m-%d', buckets };
  }

  if (period === 'weekly') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 11 * 7, 0, 0, 0));
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i * 7, 12, 0, 0));
      const key = getIsoWeekKey(d);
      const label = `Wk ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
      if (!buckets.some((b) => b.key === key)) {
        buckets.push({ key, label, timestamp: d.toISOString() });
      }
    }
    return { windowStart: start, dateFormat: '%G-W%V', buckets };
  }

  if (period === 'yearly') {
    const currentYear = now.getUTCFullYear();
    const start = new Date(Date.UTC(currentYear - 4, 0, 1, 0, 0, 0));
    for (let y = currentYear - 4; y <= currentYear; y++) {
      const d = new Date(Date.UTC(y, 6, 1, 12, 0, 0));
      buckets.push({ key: String(y), label: String(y), timestamp: d.toISOString() });
    }
    return { windowStart: start, dateFormat: '%Y', buckets };
  }

  // Monthly: last 12 months
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1, 0, 0, 0));
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15, 12, 0, 0));
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    buckets.push({ key, label, timestamp: d.toISOString() });
  }
  return { windowStart: start, dateFormat: '%Y-%m', buckets };
}

router.get('/dashboard', requireOwner, async (req, res) => {
  const user = req.user!;
  const rawPeriod = typeof req.query.period === 'string' ? req.query.period.trim().toLowerCase() : '';
  const period: DashboardPeriod =
    rawPeriod === 'daily' || rawPeriod === 'weekly' || rawPeriod === 'monthly' || rawPeriod === 'yearly'
      ? rawPeriod
      : 'monthly';

  try {
    await executeDueScheduledRules(user._id);

    const now = new Date();
    const nowMs = now.getTime();
    const thirtyDaysAgo = new Date(nowMs - 30 * 24 * 60 * 60 * 1000);
    const sixtyDaysAgo = new Date(nowMs - 60 * 24 * 60 * 60 * 1000);
    const { windowStart, dateFormat, buckets } = buildPeriodBuckets(period, now);

    const txCol = getTransactionsCollection();

    const [
      freshUserDoc,
      accountDocs,
      subAccountDocs,
      recentTxDocs,
      flowSummaryRows,
      bucketedRows,
    ] = await Promise.all([
      getUsersCollection().findOne(
        { _id: user._id },
        { projection: { totalBalance: 1, unallocatedBalance: 1 } }
      ),
      getAccountsCollection().find({ userId: user._id }).sort({ createdAt: 1 }).toArray(),
      getSubAccountsCollection()
        .find({ userId: user._id, status: { $ne: 'permanently_disabled' } })
        .toArray(),
      txCol.find({ userId: user._id }).sort({ createdAt: -1 }).limit(8).toArray(),
      txCol
        .aggregate([
          { $match: { userId: user._id, type: { $in: ['income', 'expense', 'payment'] } } },
          {
            $group: {
              _id: '$type',
              totalAmount: { $sum: '$amount' },
              count: { $sum: 1 },
              recent30d: {
                $sum: {
                  $cond: [{ $gte: ['$createdAt', thirtyDaysAgo] }, '$amount', 0],
                },
              },
              prev30d: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $gte: ['$createdAt', sixtyDaysAgo] },
                        { $lt: ['$createdAt', thirtyDaysAgo] },
                      ],
                    },
                    '$amount',
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),
      txCol
        .aggregate([
          {
            $match: {
              userId: user._id,
              type: { $in: ['income', 'expense', 'payment'] },
              createdAt: { $gte: windowStart },
            },
          },
          {
            $group: {
              _id: {
                bucket: { $dateToString: { format: dateFormat, date: '$createdAt' } },
              },
              income: {
                $sum: { $cond: [{ $eq: ['$type', 'income'] }, '$amount', 0] },
              },
              incomeCount: {
                $sum: { $cond: [{ $eq: ['$type', 'income'] }, 1, 0] },
              },
              spending: {
                $sum: { $cond: [{ $in: ['$type', ['expense', 'payment']] }, '$amount', 0] },
              },
              spendingCount: {
                $sum: { $cond: [{ $in: ['$type', ['expense', 'payment']] }, 1, 0] },
              },
            },
          },
          { $sort: { '_id.bucket': 1 as const } },
        ])
        .toArray(),
    ]);

    const totalBalance = freshUserDoc ? fromBsonInt(freshUserDoc.totalBalance) : user.totalBalance;
    const unallocatedBalance = freshUserDoc
      ? fromBsonInt(freshUserDoc.unallocatedBalance)
      : user.unallocatedBalance;

    const accounts = accountDocs.map(serializeAccount);
    const envelopesBalance = accounts.reduce((sum, acc) => sum + acc.balance, 0);
    const subAccountsBalance = subAccountDocs.reduce(
      (sum, sub) => sum + fromBsonInt(sub.balance),
      0
    );
    const allocatedBalance = envelopesBalance + subAccountsBalance;
    const invariantValid = totalBalance === unallocatedBalance + allocatedBalance;

    let totalIncome = 0;
    let incomeCount = 0;
    let incomeRecent30d = 0;
    let incomePrev30d = 0;
    let totalExpense = 0;
    let expenseCount = 0;
    let expenseRecent30d = 0;
    let expensePrev30d = 0;

    for (const row of flowSummaryRows) {
      if (row._id === 'income') {
        totalIncome = fromBsonInt(row.totalAmount);
        incomeCount = Number(row.count || 0);
        incomeRecent30d = fromBsonInt(row.recent30d);
        incomePrev30d = fromBsonInt(row.prev30d);
      } else if (row._id === 'expense' || row._id === 'payment') {
        totalExpense += fromBsonInt(row.totalAmount);
        expenseCount += Number(row.count || 0);
        expenseRecent30d += fromBsonInt(row.recent30d);
        expensePrev30d += fromBsonInt(row.prev30d);
      }
    }

    const computeDeltaPct = (recent: number, prev: number): number | null => {
      if (prev <= 0) return null;
      return Math.round(((recent - prev) / prev) * 100);
    };

    const bucketMap = new Map<
      string,
      { income: number; spending: number; incomeCount: number; spendingCount: number }
    >();
    let windowIncome = 0;
    let windowSpending = 0;
    let windowIncomeCount = 0;
    let windowSpendingCount = 0;

    for (const row of bucketedRows) {
      const bucketKey = String((row._id as { bucket?: string })?.bucket || '');
      const inc = fromBsonInt(row.income);
      const sp = fromBsonInt(row.spending);
      const incCnt = Number(row.incomeCount || 0);
      const spCnt = Number(row.spendingCount || 0);
      bucketMap.set(bucketKey, {
        income: inc,
        spending: sp,
        incomeCount: incCnt,
        spendingCount: spCnt,
      });
      windowIncome += inc;
      windowSpending += sp;
      windowIncomeCount += incCnt;
      windowSpendingCount += spCnt;
    }

    const windowNet = windowIncome - windowSpending;
    let runningBalance = Math.max(0, totalBalance - windowNet);
    const hasAnyHistory = totalIncome > 0 || totalExpense > 0 || totalBalance > 0;

    const balanceSeries = hasAnyHistory
      ? buckets.map((spec) => {
          const stats = bucketMap.get(spec.key) || {
            income: 0,
            spending: 0,
            incomeCount: 0,
            spendingCount: 0,
          };
          const delta = stats.income - stats.spending;
          runningBalance = Math.max(0, runningBalance + delta);
          const txType: 'baseline' | 'income' | 'expense' =
            delta > 0 ? 'income' : delta < 0 ? 'expense' : 'baseline';
          const description =
            stats.income > 0 && stats.spending > 0
              ? `+PKR ${stats.income.toLocaleString('en-US')} / -PKR ${stats.spending.toLocaleString('en-US')}`
              : stats.income > 0
                ? `${stats.incomeCount} income deposit${stats.incomeCount === 1 ? '' : 's'}`
                : stats.spending > 0
                  ? `${stats.spendingCount} spend/payment${stats.spendingCount === 1 ? '' : 's'}`
                  : 'No movement in period';

          return {
            label: spec.label,
            timestamp: spec.timestamp,
            balance: runningBalance,
            income: stats.income,
            spending: stats.spending,
            delta,
            txType,
            description,
          };
        })
      : [];

    res.json({
      period,
      periodMetrics: {
        income: windowIncome,
        incomeCount: windowIncomeCount,
        spending: windowSpending,
        spendingCount: windowSpendingCount,
        net: windowNet,
      },
      balances: {
        totalBalance,
        unallocatedBalance,
        allocatedBalance,
        envelopesBalance,
        subAccountsBalance,
        subAccountsCount: subAccountDocs.length,
        invariantValid,
      },
      summary: {
        totalIncome,
        incomeCount,
        incomeDeltaPct: computeDeltaPct(incomeRecent30d, incomePrev30d),
        totalExpense,
        expenseCount,
        expenseDeltaPct: computeDeltaPct(expenseRecent30d, expensePrev30d),
      },
      balanceSeries,
      accounts,
      recentTransactions: recentTxDocs.map(serializeTransaction),
    });
  } catch (err) {
    console.error('[Ledger] dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard summary.' });
  }
});

router.post('/accounts', requireOwner, async (req, res) => {
  const user = req.user!;
  const name = asCleanString(req.body?.name, 60);
  if (!name) {
    res.status(400).json({ error: 'Virtual account name is required (max 60 characters).' });
    return;
  }

  try {
    const now = new Date();
    const result = await getAccountsCollection().insertOne({
      userId: user._id,
      name,
      balance: toBsonInt(0),
      isDefault: false,
      createdAt: now,
    });

    res.status(201).json({
      account: {
        id: result.insertedId.toHexString(),
        name,
        balance: 0,
        isDefault: false,
        createdAt: now.toISOString(),
      },
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 11000) {
      res.status(409).json({ error: `A virtual account named "${name}" already exists.` });
      return;
    }
    console.error('[Ledger] create account error:', err);
    res.status(500).json({ error: 'Failed to create virtual account.' });
  }
});

router.delete('/accounts/:id', requireOwner, async (req, res) => {
  const user = req.user!;
  const rawId = req.params.id;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid virtual account ID.' });
    return;
  }

  const accountId = new ObjectId(rawId);

  try {
    let reclaimedAmount = 0;
    let deletedName = '';

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const accounts = getAccountsCollection();
      const users = getUsersCollection();
      const transactions = getTransactionsCollection();

      const deletedDoc = await accounts.findOneAndDelete(
        { _id: accountId, userId: user._id },
        sessionOpts
      );
      if (!deletedDoc) {
        throw new Error('ACCOUNT_NOT_FOUND');
      }

      deletedName = deletedDoc.name;
      reclaimedAmount = fromBsonInt(deletedDoc.balance);

      if (reclaimedAmount > 0) {
        await users.updateOne(
          { _id: user._id },
          { $inc: { unallocatedBalance: toBsonInt(reclaimedAmount) } },
          sessionOpts
        );

        await transactions.insertOne(
          {
            userId: user._id,
            type: 'reclaim',
            amount: toBsonInt(reclaimedAmount),
            fromAccountId: deletedDoc._id!,
            toAccountId: null,
            fromAccountName: deletedDoc.name,
            toAccountName: 'Unallocated Wallet',
            categoryName: deletedDoc.name,
            description: `Reclaimed PKR ${reclaimedAmount.toLocaleString('en-US')} upon closing "${deletedDoc.name}"`,
            isBulkSeed: false,
            createdAt: new Date(),
          },
          sessionOpts
        );
      }
    });

    res.json({
      deletedAccountId: rawId,
      deletedName,
      reclaimedAmount,
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'ACCOUNT_NOT_FOUND') {
      res.status(404).json({ error: 'Virtual account not found.' });
      return;
    }
    console.error('[Ledger] delete account error:', err);
    res.status(500).json({ error: 'Failed to remove virtual account.' });
  }
});

router.post('/ledger/income', requireOwner, async (req, res) => {
  const user = req.user!;
  const amount = parsePositiveIntPKR(req.body?.amount);
  const description = asCleanString(req.body?.description, 240) || 'Income deposit';
  const rawSender = asCleanString(req.body?.senderAccountNumber, 32);
  const senderAccountNumber = rawSender ? rawSender.replace(/\s+/g, '') : null;

  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }
  if (senderAccountNumber && !/^[A-Za-z0-9]{4,32}$/.test(senderAccountNumber)) {
    res.status(400).json({
      error: 'Sender account number must be 4 to 32 alphanumeric characters.',
    });
    return;
  }

  try {
    let createdTx: TransactionDoc | null = null;
    let routedTo: { targetKind: 'sub_account' | 'envelope'; targetName: string } | null = null;

    const matchingRule = senderAccountNumber
      ? await getAutomationRulesCollection().findOne({
          userId: user._id,
          kind: 'income_route',
          senderAccountNumber,
          active: true,
        })
      : null;

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const users = getUsersCollection();
      const transactions = getTransactionsCollection();
      const subs = getSubAccountsCollection();
      const envelopes = getAccountsCollection();
      const rules = getAutomationRulesCollection();

      let routedTargetId: ObjectId | null = null;
      let routedSubId: ObjectId | null = null;
      let routedTargetName: string | null = null;
      let routedKind: 'sub_account' | 'envelope' | null = null;

      if (matchingRule && matchingRule.targetId) {
        if (matchingRule.targetKind === 'sub_account') {
          const subRes = await subs.findOneAndUpdate(
            { _id: matchingRule.targetId, userId: user._id, status: 'active' },
            { $inc: { balance: toBsonInt(amount) } },
            { ...sessionOpts, returnDocument: 'after' }
          );
          if (subRes) {
            routedTargetId = subRes._id!;
            routedSubId = subRes._id!;
            routedTargetName = subRes.name;
            routedKind = 'sub_account';
          }
        } else if (matchingRule.targetKind === 'envelope') {
          const envRes = await envelopes.findOneAndUpdate(
            { _id: matchingRule.targetId, userId: user._id },
            { $inc: { balance: toBsonInt(amount) } },
            { ...sessionOpts, returnDocument: 'after' }
          );
          if (envRes) {
            routedTargetId = envRes._id!;
            routedTargetName = envRes.name;
            routedKind = 'envelope';
          }
        }
      }

      if (routedTargetId && routedTargetName && routedKind) {
        const updateRes = await users.updateOne(
          { _id: user._id },
          { $inc: { totalBalance: toBsonInt(amount) } },
          sessionOpts
        );
        if (updateRes.modifiedCount !== 1) {
          throw new Error('USER_NOT_FOUND');
        }

        await rules.updateOne(
          { _id: matchingRule!._id },
          { $set: { lastRunAt: new Date() } },
          sessionOpts
        );

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'income',
          amount: toBsonInt(amount),
          fromAccountId: null,
          toAccountId: routedTargetId,
          ...(routedSubId ? { subAccountId: routedSubId } : {}),
          senderAccountNumber,
          fromAccountName: `Sender ${senderAccountNumber}`,
          toAccountName: routedTargetName,
          categoryName: 'Automated Income',
          description: `${description} (Auto-routed to ${routedTargetName})`,
          isBulkSeed: false,
          createdAt: new Date(),
        };

        const insertRes = await transactions.insertOne(txDoc, sessionOpts);
        createdTx = { ...txDoc, _id: insertRes.insertedId };
        routedTo = { targetKind: routedKind, targetName: routedTargetName };
      } else {
        const updateRes = await users.updateOne(
          { _id: user._id },
          {
            $inc: {
              totalBalance: toBsonInt(amount),
              unallocatedBalance: toBsonInt(amount),
            },
          },
          sessionOpts
        );
        if (updateRes.modifiedCount !== 1) {
          throw new Error('USER_NOT_FOUND');
        }

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'income',
          amount: toBsonInt(amount),
          fromAccountId: null,
          toAccountId: null,
          ...(senderAccountNumber ? { senderAccountNumber } : {}),
          fromAccountName: senderAccountNumber ? `Sender ${senderAccountNumber}` : 'External Source',
          toAccountName: 'Unallocated Wallet',
          categoryName: 'Income',
          description,
          isBulkSeed: false,
          createdAt: new Date(),
        };

        const insertRes = await transactions.insertOne(txDoc, sessionOpts);
        createdTx = { ...txDoc, _id: insertRes.insertedId };
      }
    });

    res.status(201).json({
      transaction: serializeTransaction(createdTx!),
      routedTo,
    });
  } catch (err) {
    console.error('[Ledger] income error:', err);
    res.status(500).json({ error: 'Failed to record income.' });
  }
});

router.post('/ledger/allocate', requireOwner, async (req, res) => {
  const user = req.user!;
  const accountIdRaw = asCleanString(req.body?.accountId, 64);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const description = asCleanString(req.body?.description, 240) || 'Budget allocation';

  if (!accountIdRaw || !ObjectId.isValid(accountIdRaw)) {
    res.status(400).json({ error: 'Valid target virtual account is required.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }

  const accountId = new ObjectId(accountIdRaw);

  try {
    let createdTx: TransactionDoc | null = null;

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const users = getUsersCollection();
      const accounts = getAccountsCollection();
      const transactions = getTransactionsCollection();

      const walletRes = await users.findOneAndUpdate(
        { _id: user._id, unallocatedBalance: { $gte: toBsonInt(amount) } },
        { $inc: { unallocatedBalance: toBsonInt(-amount) } },
        { ...sessionOpts, returnDocument: 'after' }
      );
      if (!walletRes) {
        throw new Error('INSUFFICIENT_UNALLOCATED');
      }

      const accRes = await accounts.findOneAndUpdate(
        { _id: accountId, userId: user._id },
        { $inc: { balance: toBsonInt(amount) } },
        { ...sessionOpts, returnDocument: 'after' }
      );
      if (!accRes) {
        if (!session) {
          await users.updateOne(
            { _id: user._id },
            { $inc: { unallocatedBalance: toBsonInt(amount) } }
          );
        }
        throw new Error('ACCOUNT_NOT_FOUND');
      }

      const txDoc: TransactionDoc = {
        userId: user._id,
        type: 'allocation',
        amount: toBsonInt(amount),
        fromAccountId: null,
        toAccountId: accountId,
        fromAccountName: 'Unallocated Wallet',
        toAccountName: accRes.name,
        categoryName: accRes.name,
        description,
        isBulkSeed: false,
        createdAt: new Date(),
      };
      const insertRes = await transactions.insertOne(txDoc, sessionOpts);
      createdTx = { ...txDoc, _id: insertRes.insertedId };
    });

    res.status(201).json({ transaction: serializeTransaction(createdTx!) });
  } catch (err) {
    if (err instanceof Error && err.message === 'INSUFFICIENT_UNALLOCATED') {
      res.status(400).json({ error: 'Insufficient unallocated balance for this allocation.' });
      return;
    }
    if (err instanceof Error && err.message === 'ACCOUNT_NOT_FOUND') {
      res.status(404).json({ error: 'Target virtual account not found.' });
      return;
    }
    console.error('[Ledger] allocate error:', err);
    res.status(500).json({ error: 'Allocation failed.' });
  }
});

router.post('/ledger/transfer', requireOwner, async (req, res) => {
  const user = req.user!;
  const fromIdRaw = asCleanString(req.body?.fromAccountId, 64);
  const toIdRaw = asCleanString(req.body?.toAccountId, 64);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const rawDescription = asCleanString(req.body?.description, 240);

  const isUnallocate = toIdRaw === 'unallocated';

  if (!fromIdRaw || !ObjectId.isValid(fromIdRaw)) {
    res.status(400).json({ error: 'A valid source virtual account is required.' });
    return;
  }
  if (!toIdRaw || (!isUnallocate && !ObjectId.isValid(toIdRaw))) {
    res.status(400).json({
      error: 'A valid destination virtual account or Unallocated Balance is required.',
    });
    return;
  }
  if (!isUnallocate && fromIdRaw === toIdRaw) {
    res.status(400).json({ error: 'Source and destination accounts must be different.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }

  const fromId = new ObjectId(fromIdRaw);
  const toId = isUnallocate ? null : new ObjectId(toIdRaw);

  try {
    let createdTx: TransactionDoc | null = null;

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const accounts = getAccountsCollection();
      const users = getUsersCollection();
      const transactions = getTransactionsCollection();

      const fromAcc = await accounts.findOneAndUpdate(
        { _id: fromId, userId: user._id, balance: { $gte: toBsonInt(amount) } },
        { $inc: { balance: toBsonInt(-amount) } },
        { ...sessionOpts, returnDocument: 'after' }
      );
      if (!fromAcc) {
        const exists = await accounts.findOne({ _id: fromId, userId: user._id }, sessionOpts);
        throw new Error(exists ? 'INSUFFICIENT_SOURCE_BALANCE' : 'SOURCE_NOT_FOUND');
      }

      if (isUnallocate) {
        const walletRes = await users.findOneAndUpdate(
          { _id: user._id },
          { $inc: { unallocatedBalance: toBsonInt(amount) } },
          { ...sessionOpts, returnDocument: 'after' }
        );
        if (!walletRes) {
          if (!session) {
            await accounts.updateOne(
              { _id: fromId, userId: user._id },
              { $inc: { balance: toBsonInt(amount) } }
            );
          }
          throw new Error('USER_NOT_FOUND');
        }

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'reclaim',
          amount: toBsonInt(amount),
          fromAccountId: fromId,
          toAccountId: null,
          fromAccountName: fromAcc.name,
          toAccountName: 'Unallocated Wallet',
          categoryName: fromAcc.name,
          description: rawDescription || `Unallocated from ${fromAcc.name}`,
          isBulkSeed: false,
          createdAt: new Date(),
        };
        const insertRes = await transactions.insertOne(txDoc, sessionOpts);
        createdTx = { ...txDoc, _id: insertRes.insertedId };
      } else {
        const toAcc = await accounts.findOneAndUpdate(
          { _id: toId!, userId: user._id },
          { $inc: { balance: toBsonInt(amount) } },
          { ...sessionOpts, returnDocument: 'after' }
        );
        if (!toAcc) {
          if (!session) {
            await accounts.updateOne(
              { _id: fromId, userId: user._id },
              { $inc: { balance: toBsonInt(amount) } }
            );
          }
          throw new Error('DEST_NOT_FOUND');
        }

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'transfer',
          amount: toBsonInt(amount),
          fromAccountId: fromId,
          toAccountId: toId!,
          fromAccountName: fromAcc.name,
          toAccountName: toAcc.name,
          categoryName: `${fromAcc.name} → ${toAcc.name}`,
          description: rawDescription || 'Virtual account transfer',
          isBulkSeed: false,
          createdAt: new Date(),
        };
        const insertRes = await transactions.insertOne(txDoc, sessionOpts);
        createdTx = { ...txDoc, _id: insertRes.insertedId };
      }
    });

    res.status(201).json({ transaction: serializeTransaction(createdTx!) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'INSUFFICIENT_SOURCE_BALANCE') {
        res.status(400).json({ error: 'Insufficient balance in the source virtual account.' });
        return;
      }
      if (err.message === 'SOURCE_NOT_FOUND' || err.message === 'DEST_NOT_FOUND') {
        res.status(404).json({ error: 'One of the selected virtual accounts was not found.' });
        return;
      }
    }
    console.error('[Ledger] transfer error:', err);
    res.status(500).json({ error: 'Transfer failed.' });
  }
});

router.post('/ledger/expense', requireOwner, async (req, res) => {
  const user = req.user!;
  const accountIdRaw = asCleanString(req.body?.accountId, 64);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const description = asCleanString(req.body?.description, 240) || 'Expense payment';

  if (!accountIdRaw || !ObjectId.isValid(accountIdRaw)) {
    res.status(400).json({ error: 'Please select a valid virtual account.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Expense amount must be a positive integer in PKR.' });
    return;
  }

  const accountId = new ObjectId(accountIdRaw);

  try {
    let createdTx: TransactionDoc | null = null;

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const accounts = getAccountsCollection();
      const users = getUsersCollection();
      const transactions = getTransactionsCollection();

      const updatedAcc = await accounts.findOneAndUpdate(
        { _id: accountId, userId: user._id, balance: { $gte: toBsonInt(amount) } },
        { $inc: { balance: toBsonInt(-amount) } },
        { ...sessionOpts, returnDocument: 'after' }
      );
      if (!updatedAcc) {
        const exists = await accounts.findOne({ _id: accountId, userId: user._id }, sessionOpts);
        throw new Error(exists ? 'INSUFFICIENT_ACCOUNT_BALANCE' : 'ACCOUNT_NOT_FOUND');
      }

      const updatedUser = await users.findOneAndUpdate(
        { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
        { $inc: { totalBalance: toBsonInt(-amount) } },
        { ...sessionOpts, returnDocument: 'after' }
      );
      if (!updatedUser) {
        if (!session) {
          await accounts.updateOne(
            { _id: accountId, userId: user._id },
            { $inc: { balance: toBsonInt(amount) } }
          );
        }
        throw new Error('INSUFFICIENT_TOTAL_BALANCE');
      }

      const txDoc: TransactionDoc = {
        userId: user._id,
        type: 'expense',
        amount: toBsonInt(amount),
        fromAccountId: accountId,
        toAccountId: null,
        fromAccountName: updatedAcc.name,
        toAccountName: 'Merchant / Expense',
        categoryName: updatedAcc.name,
        description,
        isBulkSeed: false,
        createdAt: new Date(),
      };
      const insertRes = await transactions.insertOne(txDoc, sessionOpts);
      createdTx = { ...txDoc, _id: insertRes.insertedId };
    });

    res.status(201).json({ transaction: serializeTransaction(createdTx!) });
  } catch (err) {
    if (err instanceof Error) {
      if (
        err.message === 'INSUFFICIENT_ACCOUNT_BALANCE' ||
        err.message === 'INSUFFICIENT_TOTAL_BALANCE'
      ) {
        res.status(400).json({
          error:
            'Insufficient virtual account balance. You cannot spend more than the available PKR balance.',
        });
        return;
      }
      if (err.message === 'ACCOUNT_NOT_FOUND') {
        res.status(404).json({ error: 'Selected virtual account was not found.' });
        return;
      }
    }
    console.error('[Ledger] expense error:', err);
    res.status(500).json({ error: 'Failed to record expense.' });
  }
});

router.get('/transactions', requireCustomerOrDelegate, async (req, res) => {
  const user = req.user!;
  const pageRaw = Number(req.query.page || 1);
  const limitRaw = Number(req.query.limit || 20);
  const page = Number.isSafeInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const limit = Number.isSafeInteger(limitRaw) && limitRaw >= 1 && limitRaw <= 100 ? limitRaw : 20;
  const typeParam = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const accountIdParam = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : '';
  const searchParam = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const allowedTypes: TransactionType[] = [
    'income',
    'expense',
    'allocation',
    'transfer',
    'reclaim',
    'payment',
  ];
  const filter: Filter<TransactionDoc> = { userId: user._id };

  if (typeParam && allowedTypes.includes(typeParam as TransactionType)) {
    filter.type = typeParam as TransactionType;
  }

  if (user.role === 'delegate' && user.delegateSubAccountId) {
    const subObjId = new ObjectId(user.delegateSubAccountId);
    filter.$or = [{ subAccountId: subObjId }, { fromAccountId: subObjId }, { toAccountId: subObjId }];
  } else if (accountIdParam === 'main') {
    filter.$or = [
      { fromAccountId: null, subAccountId: null },
      { fromAccountId: null, subAccountId: { $exists: false } },
      { toAccountId: null, subAccountId: null },
      { toAccountId: null, subAccountId: { $exists: false } },
    ];
  } else if (accountIdParam && ObjectId.isValid(accountIdParam)) {
    const accObjId = new ObjectId(accountIdParam);
    filter.$or = [{ fromAccountId: accObjId }, { toAccountId: accObjId }, { subAccountId: accObjId }];
  }

  if (searchParam.length > 0 && searchParam.length <= 80) {
    const escaped = searchParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    const searchCond = [{ description: regex }, { categoryName: regex }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchCond }];
      delete filter.$or;
    } else {
      filter.$or = searchCond;
    }
  }

  try {
    const startedAt = performance.now();
    const skip = (page - 1) * limit;
    const collection = getTransactionsCollection();

    const [docs, total] = await Promise.all([
      collection
        .find(filter, { projection: TRANSACTION_LIST_PROJECTION })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    const queryDurationMs = Number((performance.now() - startedAt).toFixed(2));
    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.json({
      items: docs.map(serializeTransaction),
      page,
      limit,
      total,
      totalPages,
      queryDurationMs,
    });
  } catch (err) {
    console.error('[Ledger] transactions list error:', err);
    res.status(500).json({ error: 'Failed to retrieve transactions.' });
  }
});

router.get('/reports/spending', requireOwner, async (req, res) => {
  const user = req.user!;
  const rawRange = typeof req.query.range === 'string' ? req.query.range.trim().toLowerCase() : 'all';
  const rawScope = typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'all';
  const rawTxType =
    typeof req.query.txType === 'string' ? req.query.txType.trim().toLowerCase() : 'expenses';

  const range: '7d' | '30d' | '90d' | '1y' | 'all' =
    rawRange === '7d' || rawRange === '30d' || rawRange === '90d' || rawRange === '1y'
      ? rawRange
      : 'all';
  const scope: 'all' | 'main' | 'sub_accounts' | 'envelopes' =
    rawScope === 'main' || rawScope === 'sub_accounts' || rawScope === 'envelopes'
      ? rawScope
      : 'all';
  const txTypeFilter: 'expenses' | 'income' | 'all' =
    rawTxType === 'income' || rawTxType === 'all' ? rawTxType : 'expenses';

  const now = Date.now();
  let startDate: Date | null = null;
  if (range === '7d') startDate = new Date(now - 7 * 86400_000);
  else if (range === '30d') startDate = new Date(now - 30 * 86400_000);
  else if (range === '90d') startDate = new Date(now - 90 * 86400_000);
  else if (range === '1y') startDate = new Date(now - 365 * 86400_000);

  const baseMatch: Filter<TransactionDoc> = { userId: user._id };
  if (startDate) {
    baseMatch.createdAt = { $gte: startDate };
  }

  if (scope === 'sub_accounts') {
    baseMatch.subAccountId = { $ne: null };
  } else if (scope === 'main') {
    baseMatch.$and = [
      { $or: [{ subAccountId: null }, { subAccountId: { $exists: false } }] },
      { fromAccountId: null },
    ];
  } else if (scope === 'envelopes') {
    baseMatch.$and = [
      { $or: [{ subAccountId: null }, { subAccountId: { $exists: false } }] },
      { $or: [{ fromAccountId: { $ne: null } }, { toAccountId: { $ne: null } }] },
    ];
  }

  const categoryTypes: TransactionType[] =
    txTypeFilter === 'income'
      ? ['income']
      : txTypeFilter === 'all'
        ? ['income', 'expense', 'payment']
        : ['expense', 'payment'];

  const categoryPipeline = [
    { $match: { ...baseMatch, type: { $in: categoryTypes } } },
    {
      $group: {
        _id: { categoryName: '$categoryName', accountId: '$fromAccountId' },
        totalSpent: { $sum: '$amount' },
        transactionCount: { $sum: 1 },
        avgSpend: { $avg: '$amount' },
        maxSpend: { $max: '$amount' },
        lastTransactionAt: { $max: '$createdAt' },
      },
    },
    {
      $lookup: {
        from: 'virtual_accounts',
        localField: '_id.accountId',
        foreignField: '_id',
        as: 'accountDoc',
      },
    },
    {
      $project: {
        _id: 0,
        category: '$_id.categoryName',
        totalSpent: 1,
        transactionCount: 1,
        avgSpend: 1,
        maxSpend: 1,
        lastTransactionAt: 1,
        currentAccountBalance: {
          $ifNull: [{ $arrayElemAt: ['$accountDoc.balance', 0] }, null],
        },
        accountActive: { $gt: [{ $size: '$accountDoc' }, 0] },
      },
    },
    { $sort: { totalSpent: -1 as const } },
  ];

  const flowPipeline = [
    { $match: baseMatch },
    {
      $group: {
        _id: '$type',
        totalAmount: { $sum: '$amount' },
        count: { $sum: 1 },
      },
    },
    { $sort: { totalAmount: -1 as const } },
  ];

  const cashflowDateFormat = range === '7d' || range === '30d' ? '%Y-%m-%d' : '%Y-%m';
  const cashflowPipeline = [
    { $match: { ...baseMatch, type: { $in: ['income', 'expense', 'payment'] } } },
    {
      $group: {
        _id: { $dateToString: { format: cashflowDateFormat, date: '$createdAt' } },
        income: { $sum: { $cond: [{ $eq: ['$type', 'income'] }, '$amount', 0] } },
        spending: { $sum: { $cond: [{ $in: ['$type', ['expense', 'payment']] }, '$amount', 0] } },
      },
    },
    { $sort: { _id: 1 as const } },
    { $limit: 14 },
  ];

  try {
    const transactions = getTransactionsCollection();
    const [categoryRows, flowRows, cashflowRows] = await Promise.all([
      transactions.aggregate(categoryPipeline).toArray(),
      transactions.aggregate(flowPipeline).toArray(),
      transactions.aggregate(cashflowPipeline).toArray(),
    ]);

    const categories = categoryRows.map((row) => ({
      category: String(row.category),
      totalSpent: fromBsonInt(row.totalSpent),
      transactionCount: Number(row.transactionCount || 0),
      avgSpend: Math.round(Number(row.avgSpend || 0)),
      maxSpend: fromBsonInt(row.maxSpend),
      currentAccountBalance:
        row.currentAccountBalance !== null && row.currentAccountBalance !== undefined
          ? fromBsonInt(row.currentAccountBalance)
          : null,
      accountActive: Boolean(row.accountActive),
      lastTransactionAt: row.lastTransactionAt ? new Date(row.lastTransactionAt).toISOString() : null,
    }));

    const grandTotalSpent = categories.reduce((sum, item) => sum + item.totalSpent, 0);

    const summaryByType = flowRows.map((row) => ({
      type: String(row._id),
      totalAmount: fromBsonInt(row.totalAmount),
      count: Number(row.count || 0),
    }));

    const totalIncome =
      summaryByType.find((r) => r.type === 'income')?.totalAmount ?? 0;
    const totalSpending =
      (summaryByType.find((r) => r.type === 'expense')?.totalAmount ?? 0) +
      (summaryByType.find((r) => r.type === 'payment')?.totalAmount ?? 0);

    const cashflowSeries = cashflowRows.map((row) => ({
      label: String(row._id),
      income: fromBsonInt(row.income),
      spending: fromBsonInt(row.spending),
    }));

    res.json({
      filters: { range, scope, txType: txTypeFilter },
      categories,
      grandTotalSpent,
      totalIncome,
      totalSpending,
      summaryByType,
      cashflowSeries,
    });
  } catch (err) {
    console.error('[Ledger] spending report error:', err);
    res.status(500).json({ error: 'Failed to generate spending report.' });
  }
});

export default router;
