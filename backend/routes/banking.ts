import crypto from 'crypto';
import { Router } from 'express';
import { Int32, ObjectId } from 'mongodb';
import type { ClientSession } from 'mongodb';
import {
  asCleanString,
  hashPassword,
  parsePositiveIntPKR,
  requireAuth,
  requireCustomerOrDelegate,
  requireDatabase,
  requireOwner,
} from '../auth.ts';
import {
  fromBsonInt,
  getAccountsCollection,
  getAutomationRulesCollection,
  getCardsCollection,
  getServiceRequestsCollection,
  getSubAccountsCollection,
  getTransactionsCollection,
  getUsersCollection,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';
import type {
  AutomationRuleDoc,
  CardDoc,
  ServiceRequestDoc,
  SubAccountDoc,
  TransactionDoc,
} from '../../database/db.ts';

const router = Router();
router.use(requireDatabase, requireAuth);

function computeNextRunDate(scheduleDay: number, fromDate = new Date()): Date {
  const year = fromDate.getUTCFullYear();
  const month = fromDate.getUTCMonth();
  const currentDay = fromDate.getUTCDate();
  if (currentDay <= scheduleDay) {
    return new Date(Date.UTC(year, month, scheduleDay, 0, 0, 0, 0));
  }
  return new Date(Date.UTC(year, month + 1, scheduleDay, 0, 0, 0, 0));
}

function advanceOneMonth(scheduleDay: number, fromDate = new Date()): Date {
  const year = fromDate.getUTCFullYear();
  const month = fromDate.getUTCMonth();
  return new Date(Date.UTC(year, month + 1, scheduleDay, 0, 0, 0, 0));
}

export interface ResolvedRecipientAccount {
  scope: 'main' | 'sub_account';
  recipientUserId: ObjectId;
  recipientName: string;
  recipientAccountNumber: string;
  subAccountId: ObjectId | null;
  subAccountName: string | null;
  status: string;
}

export async function resolveRecipientByAccountNumber(
  rawNumber: string
): Promise<ResolvedRecipientAccount | null> {
  const cleaned = rawNumber.replace(/\s+/g, '').trim();
  if (/^\d{14}$/.test(cleaned)) {
    const targetUser = await getUsersCollection().findOne(
      { accountNumber: cleaned, role: 'user' },
      { projection: { name: 1, accountNumber: 1, accountStatus: 1 } }
    );
    if (!targetUser || !targetUser._id) return null;
    return {
      scope: 'main',
      recipientUserId: targetUser._id,
      recipientName: targetUser.name,
      recipientAccountNumber: cleaned,
      subAccountId: null,
      subAccountName: null,
      status: targetUser.accountStatus || 'active',
    };
  }
  if (/^\d{16}$/.test(cleaned)) {
    const targetSub = await getSubAccountsCollection().findOne({ subAccountNumber: cleaned });
    if (!targetSub || !targetSub._id) return null;
    const owner = await getUsersCollection().findOne(
      { _id: targetSub.userId, role: 'user' },
      { projection: { name: 1, accountStatus: 1 } }
    );
    if (!owner) return null;
    const effectiveStatus =
      owner.accountStatus === 'disabled' ? 'disabled' : targetSub.status;
    return {
      scope: 'sub_account',
      recipientUserId: targetSub.userId,
      recipientName: owner.name,
      recipientAccountNumber: cleaned,
      subAccountId: targetSub._id,
      subAccountName: targetSub.name,
      status: effectiveStatus,
    };
  }
  return null;
}

export async function creditResolvedRecipient(params: {
  recipient: ResolvedRecipientAccount;
  amount: number;
  senderName: string;
  senderAccountNumber: string;
  description: string;
  categoryName?: string;
  session?: ClientSession;
}): Promise<{ destinationLabel: string }> {
  const { recipient, amount, senderName, senderAccountNumber, description, categoryName, session } =
    params;
  const opts = session ? { session } : {};
  const users = getUsersCollection();
  const subs = getSubAccountsCollection();
  const envs = getAccountsCollection();
  const txCol = getTransactionsCollection();

  if (recipient.scope === 'sub_account' && recipient.subAccountId) {
    const updatedSub = await subs.findOneAndUpdate(
      { _id: recipient.subAccountId, status: 'active' },
      { $inc: { balance: toBsonInt(amount) } },
      { ...opts, returnDocument: 'after' }
    );
    if (!updatedSub) throw new Error('RECIPIENT_INACTIVE');

    await users.updateOne(
      { _id: recipient.recipientUserId, accountStatus: { $ne: 'disabled' } },
      { $inc: { totalBalance: toBsonInt(amount) } },
      opts
    );

    const destLabel = `${recipient.recipientName} · ${updatedSub.name} (${recipient.recipientAccountNumber})`;
    await txCol.insertOne(
      {
        userId: recipient.recipientUserId,
        type: 'income',
        amount: toBsonInt(amount),
        fromAccountId: null,
        toAccountId: updatedSub._id!,
        subAccountId: updatedSub._id!,
        senderAccountNumber,
        fromAccountName: `${senderName} (${senderAccountNumber})`,
        toAccountName: updatedSub.name,
        categoryName: categoryName || 'Account Transfer',
        description,
        isBulkSeed: false,
        createdAt: new Date(),
      },
      opts
    );
    return { destinationLabel: destLabel };
  }

  // Main 14-digit account — check if recipient has an active income_route rule for this sender
  const matchingRule = senderAccountNumber
    ? await getAutomationRulesCollection().findOne(
        {
          userId: recipient.recipientUserId,
          kind: 'income_route',
          active: true,
          senderAccountNumber,
        },
        opts
      )
    : null;

  let routedName: string | null = null;
  let routedToId: ObjectId | null = null;
  let routedSubId: ObjectId | null = null;

  if (matchingRule && matchingRule.targetId) {
    if (matchingRule.targetKind === 'sub_account') {
      const subTarget = await subs.findOneAndUpdate(
        { _id: matchingRule.targetId, userId: recipient.recipientUserId, status: 'active' },
        { $inc: { balance: toBsonInt(amount) } },
        { ...opts, returnDocument: 'after' }
      );
      if (subTarget) {
        await users.updateOne(
          { _id: recipient.recipientUserId },
          { $inc: { totalBalance: toBsonInt(amount) } },
          opts
        );
        routedName = subTarget.name;
        routedToId = subTarget._id!;
        routedSubId = subTarget._id!;
      }
    } else if (matchingRule.targetKind === 'envelope') {
      const envTarget = await envs.findOneAndUpdate(
        { _id: matchingRule.targetId, userId: recipient.recipientUserId },
        { $inc: { balance: toBsonInt(amount) } },
        { ...opts, returnDocument: 'after' }
      );
      if (envTarget) {
        await users.updateOne(
          { _id: recipient.recipientUserId },
          { $inc: { totalBalance: toBsonInt(amount) } },
          opts
        );
        routedName = envTarget.name;
        routedToId = envTarget._id!;
      }
    }
  }

  if (!routedName) {
    const updatedUser = await users.findOneAndUpdate(
      { _id: recipient.recipientUserId, role: 'user', accountStatus: { $ne: 'disabled' } },
      { $inc: { totalBalance: toBsonInt(amount), unallocatedBalance: toBsonInt(amount) } },
      { ...opts, returnDocument: 'after' }
    );
    if (!updatedUser) throw new Error('RECIPIENT_INACTIVE');
  }

  await txCol.insertOne(
    {
      userId: recipient.recipientUserId,
      type: 'income',
      amount: toBsonInt(amount),
      fromAccountId: null,
      toAccountId: routedToId,
      ...(routedSubId ? { subAccountId: routedSubId } : {}),
      senderAccountNumber,
      fromAccountName: `${senderName} (${senderAccountNumber})`,
      toAccountName: routedName || 'Main Account',
      categoryName: categoryName || 'Account Transfer',
      description: routedName ? `${description} (Auto-routed to ${routedName})` : description,
      isBulkSeed: false,
      createdAt: new Date(),
    },
    opts
  );

  return {
    destinationLabel: `${recipient.recipientName} (${recipient.recipientAccountNumber})`,
  };
}

export async function executeDueScheduledRules(userId: ObjectId): Promise<number> {
  const rulesCol = getAutomationRulesCollection();
  const now = new Date();
  const dueRules = await rulesCol
    .find({
      userId,
      kind: 'scheduled_transfer',
      active: true,
      nextRunAt: { $lte: now },
    })
    .toArray();

  let executedCount = 0;

  for (const rule of dueRules) {
    const amount = fromBsonInt(rule.amount);
    if (amount <= 0 || !rule._id) continue;

    try {
      await runInTransaction(async (session) => {
        const opts = session ? { session } : {};
        const users = getUsersCollection();
        const txCol = getTransactionsCollection();

        if (rule.targetKind === 'external_account' && rule.recipientAccountNumber) {
          const recipient = await resolveRecipientByAccountNumber(rule.recipientAccountNumber);
          if (!recipient || recipient.status !== 'active') {
            throw new Error('TARGET_UNAVAILABLE');
          }

          const senderDoc = await users.findOne(
            { _id: userId },
            { ...opts, projection: { name: 1, accountNumber: 1 } }
          );
          const walletRes = await users.findOneAndUpdate(
            {
              _id: userId,
              unallocatedBalance: { $gte: toBsonInt(amount) },
              totalBalance: { $gte: toBsonInt(amount) },
            },
            { $inc: { unallocatedBalance: toBsonInt(-amount), totalBalance: toBsonInt(-amount) } },
            { ...opts, returnDocument: 'after' }
          );
          if (!walletRes) throw new Error('INSUFFICIENT_UNALLOCATED');

          const { destinationLabel } = await creditResolvedRecipient({
            recipient,
            amount,
            senderName: senderDoc?.name || 'PocketWise Customer',
            senderAccountNumber: senderDoc?.accountNumber || '',
            description: `Scheduled transfer "${rule.label}"`,
            categoryName: 'Scheduled Transfer',
            session,
          });

          await txCol.insertOne(
            {
              userId,
              type: 'payment',
              amount: toBsonInt(amount),
              fromAccountId: null,
              toAccountId: null,
              fromAccountName: 'Main Account (Scheduled)',
              toAccountName: destinationLabel,
              categoryName: 'Scheduled Transfer',
              description: `Scheduled transfer "${rule.label}" to ${destinationLabel}`,
              isBulkSeed: false,
              createdAt: new Date(),
            },
            opts
          );
        } else {
          const walletRes = await users.findOneAndUpdate(
            { _id: userId, unallocatedBalance: { $gte: toBsonInt(amount) } },
            { $inc: { unallocatedBalance: toBsonInt(-amount) } },
            { ...opts, returnDocument: 'after' }
          );
          if (!walletRes) {
            throw new Error('INSUFFICIENT_UNALLOCATED');
          }

          if (rule.targetKind === 'sub_account' && rule.targetId) {
            const subRes = await getSubAccountsCollection().findOneAndUpdate(
              { _id: rule.targetId, userId, status: 'active' },
              { $inc: { balance: toBsonInt(amount) } },
              { ...opts, returnDocument: 'after' }
            );
            if (!subRes) {
              if (!session) {
                await users.updateOne(
                  { _id: userId },
                  { $inc: { unallocatedBalance: toBsonInt(amount) } }
                );
              }
              throw new Error('TARGET_UNAVAILABLE');
            }

            await txCol.insertOne(
              {
                userId,
                type: 'allocation',
                amount: toBsonInt(amount),
                fromAccountId: null,
                toAccountId: subRes._id!,
                subAccountId: subRes._id!,
                fromAccountName: 'Main Account (Scheduled)',
                toAccountName: subRes.name,
                categoryName: subRes.name,
                description: `Scheduled rule "${rule.label}"`,
                isBulkSeed: false,
                createdAt: new Date(),
              },
              opts
            );
          } else if (rule.targetId) {
            const envRes = await getAccountsCollection().findOneAndUpdate(
              { _id: rule.targetId, userId },
              { $inc: { balance: toBsonInt(amount) } },
              { ...opts, returnDocument: 'after' }
            );
            if (!envRes) {
              if (!session) {
                await users.updateOne(
                  { _id: userId },
                  { $inc: { unallocatedBalance: toBsonInt(amount) } }
                );
              }
              throw new Error('TARGET_UNAVAILABLE');
            }

            await txCol.insertOne(
              {
                userId,
                type: 'allocation',
                amount: toBsonInt(amount),
                fromAccountId: null,
                toAccountId: envRes._id!,
                fromAccountName: 'Main Account (Scheduled)',
                toAccountName: envRes.name,
                categoryName: envRes.name,
                description: `Scheduled rule "${rule.label}"`,
                isBulkSeed: false,
                createdAt: new Date(),
              },
              opts
            );
          }
        }

        const scheduleDay = fromBsonInt(rule.scheduleDay) || 1;
        await rulesCol.updateOne(
          { _id: rule._id },
          {
            $set: {
              lastRunAt: new Date(),
              nextRunAt: advanceOneMonth(scheduleDay, new Date()),
            },
          },
          opts
        );
      });
      executedCount += 1;
    } catch {
      // Skip individual rule failure (e.g., insufficient balance) without blocking dashboard load
    }
  }

  return executedCount;
}

async function generateUniqueSubAccountNumber16(mainAccountNumber: string): Promise<string> {
  const prefix12 = mainAccountNumber.replace(/\D/g, '').slice(0, 12).padEnd(12, '0');
  const subCol = getSubAccountsCollection();
  for (let attempt = 0; attempt < 30; attempt++) {
    const suffix4 = String(crypto.randomInt(1000, 10000));
    const candidate = `${prefix12}${suffix4}`;
    const existing = await subCol.findOne(
      { subAccountNumber: candidate },
      { projection: { _id: 1 } }
    );
    if (!existing) return candidate;
  }
  throw new Error('Unable to allocate unique 16-digit sub-account number.');
}

function serializeSubAccount(
  doc: SubAccountDoc,
  metrics?: { totalIncome: number; totalSpending: number }
) {
  return {
    id: doc._id!.toHexString(),
    name: doc.name,
    subAccountNumber: doc.subAccountNumber,
    balance: fromBsonInt(doc.balance),
    status: doc.status,
    delegate: doc.delegate
      ? {
          name: doc.delegate.name,
          email: doc.delegate.email,
          active: doc.delegate.active,
          createdAt: doc.delegate.createdAt.toISOString(),
        }
      : null,
    totalIncome: metrics?.totalIncome ?? 0,
    totalSpending: metrics?.totalSpending ?? 0,
    createdAt: doc.createdAt.toISOString(),
  };
}

function serializeCard(doc: CardDoc, subAccountMap?: Map<string, SubAccountDoc>) {
  const sub = doc.subAccountId ? subAccountMap?.get(doc.subAccountId.toHexString()) : undefined;
  return {
    id: doc._id!.toHexString(),
    scopeType: doc.scopeType,
    subAccountId: doc.subAccountId ? doc.subAccountId.toHexString() : null,
    accountLabel:
      doc.scopeType === 'main'
        ? 'Main Account'
        : sub
          ? `${sub.name} (${sub.subAccountNumber})`
          : 'Sub-account',
    cardholderName: doc.cardholderName,
    brand: doc.brand,
    maskedNumber: doc.maskedNumber,
    last4: doc.last4,
    expiry: doc.expiry,
    status: doc.status,
    createdAt: doc.createdAt.toISOString(),
  };
}

function serializeAutomationRule(doc: AutomationRuleDoc) {
  return {
    id: doc._id!.toHexString(),
    kind: doc.kind,
    label: doc.label,
    senderAccountNumber: doc.senderAccountNumber,
    recipientAccountNumber: doc.recipientAccountNumber ?? null,
    recipientScope: doc.recipientScope ?? null,
    scheduleDay:
      doc.scheduleDay !== null && doc.scheduleDay !== undefined ? fromBsonInt(doc.scheduleDay) : null,
    nextRunAt: doc.nextRunAt ? doc.nextRunAt.toISOString() : null,
    targetKind: doc.targetKind,
    targetId: doc.targetId ? doc.targetId.toHexString() : '',
    targetName: doc.targetName,
    amount: doc.amount !== null && doc.amount !== undefined ? fromBsonInt(doc.amount) : null,
    active: doc.active,
    lastRunAt: doc.lastRunAt ? doc.lastRunAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

// =============================================================================
// SUB-ACCOUNTS ROUTES
// =============================================================================

router.get('/sub-accounts', requireCustomerOrDelegate, async (req, res) => {
  const user = req.user!;
  try {
    const subCol = getSubAccountsCollection();
    const txCol = getTransactionsCollection();

    const filter =
      user.role === 'delegate' && user.delegateSubAccountId
        ? { _id: new ObjectId(user.delegateSubAccountId), userId: user._id }
        : { userId: user._id };

    const docs = await subCol.find(filter).sort({ createdAt: 1 }).toArray();
    const subIds = docs.map((d) => d._id!);

    const metricsMap = new Map<string, { totalIncome: number; totalSpending: number }>();
    if (subIds.length > 0) {
      const aggRows = await txCol
        .aggregate([
          {
            $match: {
              userId: user._id,
              $or: [
                { subAccountId: { $in: subIds } },
                { toAccountId: { $in: subIds } },
                { fromAccountId: { $in: subIds } },
              ],
            },
          },
        ])
        .toArray();

      for (const row of aggRows) {
        const amt = fromBsonInt(row.amount);
        const type = row.type as string;
        const toHex = row.toAccountId ? (row.toAccountId as ObjectId).toHexString() : null;
        const fromHex = row.fromAccountId ? (row.fromAccountId as ObjectId).toHexString() : null;
        const subHex = row.subAccountId ? (row.subAccountId as ObjectId).toHexString() : null;

        if (type === 'income' || type === 'allocation' || type === 'transfer') {
          const creditId = toHex || subHex;
          if (creditId) {
            const cur = metricsMap.get(creditId) || { totalIncome: 0, totalSpending: 0 };
            cur.totalIncome += amt;
            metricsMap.set(creditId, cur);
          }
        }
        if (type === 'expense' || type === 'payment') {
          const debitId = fromHex || subHex;
          if (debitId) {
            const cur = metricsMap.get(debitId) || { totalIncome: 0, totalSpending: 0 };
            cur.totalSpending += amt;
            metricsMap.set(debitId, cur);
          }
        }
      }
    }

    const activeCount = docs.filter((d) => d.status !== 'permanently_disabled').length;

    res.json({
      membershipTier: user.membershipTier,
      subAccountLimit: user.subAccountLimit,
      activeCount,
      mainAccountNumber: user.role === 'delegate' ? null : user.accountNumber,
      subAccounts: docs.map((d) => serializeSubAccount(d, metricsMap.get(d._id!.toHexString()))),
    });
  } catch (err) {
    console.error('[SubAccounts] list error:', err);
    res.status(500).json({ error: 'Failed to load sub-accounts.' });
  }
});

router.post('/sub-accounts', requireOwner, async (req, res) => {
  const user = req.user!;
  const name = asCleanString(req.body?.name, 60);
  if (!name) {
    res.status(400).json({ error: 'Sub-account name is required (max 60 characters).' });
    return;
  }

  try {
    const subCol = getSubAccountsCollection();
    const activeCount = await subCol.countDocuments({
      userId: user._id,
      status: { $ne: 'permanently_disabled' },
    });

    if (activeCount >= user.subAccountLimit) {
      res.status(403).json({
        error: `${user.membershipTier} membership allows up to ${user.subAccountLimit} sub-account${user.subAccountLimit === 1 ? '' : 's'}. Apply for a higher membership tier in your Profile to open more.`,
      });
      return;
    }

    const subAccountNumber = await generateUniqueSubAccountNumber16(user.accountNumber);
    const now = new Date();
    const doc: SubAccountDoc = {
      userId: user._id,
      name,
      subAccountNumber,
      balance: toBsonInt(0),
      status: 'active',
      delegate: null,
      createdAt: now,
    };

    const insertRes = await subCol.insertOne(doc);
    res.status(201).json({
      subAccount: serializeSubAccount({ ...doc, _id: insertRes.insertedId }),
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 11000) {
      res.status(409).json({ error: `A sub-account named "${name}" already exists.` });
      return;
    }
    console.error('[SubAccounts] create error:', err);
    res.status(500).json({ error: 'Failed to create sub-account.' });
  }
});

router.post('/sub-accounts/:id/fund', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  const subId = new ObjectId(req.params.id);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const description = asCleanString(req.body?.description, 240) || 'Sub-account allocation';

  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }

  try {
    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const users = getUsersCollection();
      const subs = getSubAccountsCollection();
      const txCol = getTransactionsCollection();

      const wallet = await users.findOneAndUpdate(
        { _id: user._id, unallocatedBalance: { $gte: toBsonInt(amount) } },
        { $inc: { unallocatedBalance: toBsonInt(-amount) } },
        { ...opts, returnDocument: 'after' }
      );
      if (!wallet) throw new Error('INSUFFICIENT_UNALLOCATED');

      const subRes = await subs.findOneAndUpdate(
        { _id: subId, userId: user._id, status: 'active' },
        { $inc: { balance: toBsonInt(amount) } },
        { ...opts, returnDocument: 'after' }
      );
      if (!subRes) {
        if (!session) {
          await users.updateOne(
            { _id: user._id },
            { $inc: { unallocatedBalance: toBsonInt(amount) } }
          );
        }
        const exists = await subs.findOne({ _id: subId, userId: user._id });
        throw new Error(exists ? 'SUB_ACCOUNT_DISABLED' : 'SUB_ACCOUNT_NOT_FOUND');
      }

      await txCol.insertOne(
        {
          userId: user._id,
          type: 'allocation',
          amount: toBsonInt(amount),
          fromAccountId: null,
          toAccountId: subId,
          subAccountId: subId,
          fromAccountName: 'Main Account',
          toAccountName: subRes.name,
          categoryName: subRes.name,
          description,
          isBulkSeed: false,
          createdAt: new Date(),
        },
        opts
      );
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_UNALLOCATED') {
      res.status(400).json({ error: 'Insufficient unallocated balance in your main account.' });
      return;
    }
    if (msg === 'SUB_ACCOUNT_DISABLED') {
      res.status(400).json({ error: 'Sub-account must be active to receive funds.' });
      return;
    }
    if (msg === 'SUB_ACCOUNT_NOT_FOUND') {
      res.status(404).json({ error: 'Sub-account not found.' });
      return;
    }
    console.error('[SubAccounts] fund error:', err);
    res.status(500).json({ error: 'Failed to fund sub-account.' });
  }
});

router.post('/sub-accounts/:id/transfer', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid source sub-account ID.' });
    return;
  }
  const fromSubId = new ObjectId(req.params.id);
  const targetRaw = asCleanString(req.body?.toTargetId, 64);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const rawDescription = asCleanString(req.body?.description, 240);

  if (!targetRaw) {
    res.status(400).json({ error: 'Destination is required.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }

  const isMain = targetRaw === 'main';
  if (!isMain && !ObjectId.isValid(targetRaw)) {
    res.status(400).json({ error: 'Invalid destination sub-account.' });
    return;
  }
  if (!isMain && targetRaw === req.params.id) {
    res.status(400).json({ error: 'Source and destination sub-accounts must differ.' });
    return;
  }

  try {
    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const subs = getSubAccountsCollection();
      const users = getUsersCollection();
      const txCol = getTransactionsCollection();

      const fromSub = await subs.findOneAndUpdate(
        { _id: fromSubId, userId: user._id, status: 'active', balance: { $gte: toBsonInt(amount) } },
        { $inc: { balance: toBsonInt(-amount) } },
        { ...opts, returnDocument: 'after' }
      );
      if (!fromSub) {
        const exists = await subs.findOne({ _id: fromSubId, userId: user._id }, opts);
        if (!exists) throw new Error('SUB_NOT_FOUND');
        if (exists.status !== 'active') throw new Error('SUB_DISABLED');
        throw new Error('INSUFFICIENT_SUB_BALANCE');
      }

      if (isMain) {
        await users.updateOne(
          { _id: user._id },
          { $inc: { unallocatedBalance: toBsonInt(amount) } },
          opts
        );
        await txCol.insertOne(
          {
            userId: user._id,
            type: 'reclaim',
            amount: toBsonInt(amount),
            fromAccountId: fromSubId,
            toAccountId: null,
            subAccountId: fromSubId,
            fromAccountName: fromSub.name,
            toAccountName: 'Main Account',
            categoryName: fromSub.name,
            description: rawDescription || `Returned from ${fromSub.name} to Main Account`,
            isBulkSeed: false,
            createdAt: new Date(),
          },
          opts
        );
      } else {
        const toSubId = new ObjectId(targetRaw);
        const toSub = await subs.findOneAndUpdate(
          { _id: toSubId, userId: user._id, status: 'active' },
          { $inc: { balance: toBsonInt(amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!toSub) {
          if (!session) {
            await subs.updateOne(
              { _id: fromSubId, userId: user._id },
              { $inc: { balance: toBsonInt(amount) } }
            );
          }
          throw new Error('DEST_UNAVAILABLE');
        }
        await txCol.insertOne(
          {
            userId: user._id,
            type: 'transfer',
            amount: toBsonInt(amount),
            fromAccountId: fromSubId,
            toAccountId: toSubId,
            subAccountId: fromSubId,
            fromAccountName: fromSub.name,
            toAccountName: toSub.name,
            categoryName: `${fromSub.name} → ${toSub.name}`,
            description: rawDescription || `Transfer from ${fromSub.name} to ${toSub.name}`,
            isBulkSeed: false,
            createdAt: new Date(),
          },
          opts
        );
      }
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_SUB_BALANCE') {
      res.status(400).json({ error: 'Insufficient balance in source sub-account.' });
      return;
    }
    if (msg === 'SUB_DISABLED' || msg === 'DEST_UNAVAILABLE') {
      res.status(400).json({ error: 'Both source and destination sub-accounts must be active.' });
      return;
    }
    if (msg === 'SUB_NOT_FOUND') {
      res.status(404).json({ error: 'Sub-account not found.' });
      return;
    }
    console.error('[SubAccounts] transfer error:', err);
    res.status(500).json({ error: 'Sub-account transfer failed.' });
  }
});

router.patch('/sub-accounts/:id/toggle-freeze', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  const subId = new ObjectId(req.params.id);

  try {
    const subs = getSubAccountsCollection();
    const doc = await subs.findOne({ _id: subId, userId: user._id });
    if (!doc) {
      res.status(404).json({ error: 'Sub-account not found.' });
      return;
    }
    if (doc.status === 'permanently_disabled' || doc.status === 'pending_permanent_disable') {
      res.status(400).json({
        error: 'Cannot toggle temporary status while permanent disablement is pending or complete.',
      });
      return;
    }

    const nextStatus = doc.status === 'active' ? 'temporarily_disabled' : 'active';
    await subs.updateOne({ _id: subId }, { $set: { status: nextStatus } });
    res.json({ id: req.params.id, status: nextStatus });
  } catch (err) {
    console.error('[SubAccounts] freeze toggle error:', err);
    res.status(500).json({ error: 'Failed to update sub-account status.' });
  }
});

router.post('/sub-accounts/:id/request-permanent-disable', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  const subId = new ObjectId(req.params.id);
  const reason = asCleanString(req.body?.reason, 300) || 'Customer requested permanent sub-account closure';

  try {
    const subs = getSubAccountsCollection();
    const subDoc = await subs.findOne({ _id: subId, userId: user._id });
    if (!subDoc) {
      res.status(404).json({ error: 'Sub-account not found.' });
      return;
    }
    if (subDoc.status === 'permanently_disabled' || subDoc.status === 'pending_permanent_disable') {
      res.status(409).json({ error: 'Permanent disablement is already pending or complete.' });
      return;
    }

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      await subs.updateOne(
        { _id: subId },
        { $set: { status: 'pending_permanent_disable' } },
        opts
      );

      const reqDoc: ServiceRequestDoc = {
        userId: user._id,
        userEmail: user.email,
        userName: user.name,
        requestType: 'disable_sub_account',
        targetId: subId,
        targetLabel: `${subDoc.name} (${subDoc.subAccountNumber})`,
        requestedTier: null,
        proposedMonthlyIncomePKR: null,
        reason,
        status: 'pending',
        adminNote: null,
        createdAt: new Date(),
        resolvedAt: null,
      };
      await getServiceRequestsCollection().insertOne(reqDoc, opts);
    });

    res.status(201).json({ id: req.params.id, status: 'pending_permanent_disable' });
  } catch (err) {
    console.error('[SubAccounts] request permanent disable error:', err);
    res.status(500).json({ error: 'Failed to request permanent sub-account closure.' });
  }
});

router.post('/sub-accounts/:id/delegate', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  const subId = new ObjectId(req.params.id);
  const delegateName = asCleanString(req.body?.name, 80);
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!delegateName) {
    res.status(400).json({ error: 'Delegate name is required.' });
    return;
  }
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Valid delegate email address is required.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Delegate password must be 6 to 128 characters.' });
    return;
  }

  const delegateEmail = rawEmail.toLowerCase();

  try {
    const subs = getSubAccountsCollection();
    const subDoc = await subs.findOne({ _id: subId, userId: user._id });
    if (!subDoc) {
      res.status(404).json({ error: 'Sub-account not found.' });
      return;
    }
    if (subDoc.status === 'permanently_disabled') {
      res.status(400).json({ error: 'Cannot assign delegate access to a closed sub-account.' });
      return;
    }

    const userConflict = await getUsersCollection().findOne(
      { email: delegateEmail },
      { projection: { _id: 1 } }
    );
    if (userConflict) {
      res.status(409).json({
        error: 'This email belongs to a main customer account. Use a dedicated delegate email.',
      });
      return;
    }

    const otherDelegateConflict = await subs.findOne(
      { 'delegate.email': delegateEmail, _id: { $ne: subId } },
      { projection: { _id: 1 } }
    );
    if (otherDelegateConflict) {
      res.status(409).json({
        error: 'This delegate email is already assigned to another sub-account.',
      });
      return;
    }

    const passwordHash = await hashPassword(password);
    const now = new Date();
    await subs.updateOne(
      { _id: subId },
      {
        $set: {
          delegate: {
            name: delegateName,
            email: delegateEmail,
            passwordHash,
            active: true,
            createdAt: now,
          },
        },
      }
    );

    res.status(201).json({
      delegate: {
        name: delegateName,
        email: delegateEmail,
        active: true,
        createdAt: now.toISOString(),
      },
    });
  } catch (err) {
    console.error('[SubAccounts] delegate assign error:', err);
    res.status(500).json({ error: 'Failed to assign delegate access.' });
  }
});

router.patch('/sub-accounts/:id/delegate/toggle', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  const subId = new ObjectId(req.params.id);

  try {
    const subs = getSubAccountsCollection();
    const doc = await subs.findOne({ _id: subId, userId: user._id });
    if (!doc || !doc.delegate) {
      res.status(404).json({ error: 'Delegate access is not configured on this sub-account.' });
      return;
    }
    const nextActive = !doc.delegate.active;
    await subs.updateOne({ _id: subId }, { $set: { 'delegate.active': nextActive } });
    res.json({ active: nextActive });
  } catch (err) {
    console.error('[SubAccounts] delegate toggle error:', err);
    res.status(500).json({ error: 'Failed to update delegate status.' });
  }
});

router.delete('/sub-accounts/:id/delegate', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  try {
    await getSubAccountsCollection().updateOne(
      { _id: new ObjectId(req.params.id), userId: user._id },
      { $unset: { delegate: '' } }
    );
    res.json({ removed: true });
  } catch (err) {
    console.error('[SubAccounts] delegate delete error:', err);
    res.status(500).json({ error: 'Failed to revoke delegate access.' });
  }
});

// =============================================================================
// CARDS ROUTES
// =============================================================================

router.get('/cards', requireCustomerOrDelegate, async (req, res) => {
  const user = req.user!;
  try {
    const cardsCol = getCardsCollection();
    const subCol = getSubAccountsCollection();

    const cardFilter =
      user.role === 'delegate' && user.delegateSubAccountId
        ? {
            userId: user._id,
            scopeType: 'sub_account' as const,
            subAccountId: new ObjectId(user.delegateSubAccountId),
          }
        : { userId: user._id };

    const [cards, subs] = await Promise.all([
      cardsCol.find(cardFilter).sort({ createdAt: -1 }).toArray(),
      subCol.find({ userId: user._id }).toArray(),
    ]);

    const subMap = new Map(subs.map((s) => [s._id!.toHexString(), s]));
    res.json({
      cards: cards.map((c) => serializeCard(c, subMap)),
    });
  } catch (err) {
    console.error('[Cards] list error:', err);
    res.status(500).json({ error: 'Failed to load cards.' });
  }
});

router.post('/cards', requireOwner, async (req, res) => {
  const user = req.user!;
  const scopeType = req.body?.scopeType === 'sub_account' ? 'sub_account' : 'main';
  const subAccountIdRaw = asCleanString(req.body?.subAccountId, 64);
  const cardholderName = asCleanString(req.body?.cardholderName, 80) || user.name;
  const brand = req.body?.brand === 'Mastercard' ? 'Mastercard' : 'Visa';

  try {
    let subAccountId: ObjectId | null = null;
    const subs = await getSubAccountsCollection().find({ userId: user._id }).toArray();
    const subMap = new Map(subs.map((s) => [s._id!.toHexString(), s]));

    if (scopeType === 'sub_account') {
      if (!subAccountIdRaw || !ObjectId.isValid(subAccountIdRaw)) {
        res.status(400).json({ error: 'Please select a valid sub-account for this card.' });
        return;
      }
      const targetSub = subMap.get(subAccountIdRaw);
      if (!targetSub) {
        res.status(404).json({ error: 'Selected sub-account was not found.' });
        return;
      }
      if (targetSub.status !== 'active') {
        res.status(400).json({ error: 'Cards can only be issued for active sub-accounts.' });
        return;
      }
      subAccountId = targetSub._id!;
    }

    const binPrefix = brand === 'Visa' ? '4532' : '5412';
    const last4 = String(crypto.randomInt(1000, 10000));
    const maskedNumber = `${binPrefix} •••• •••• ${last4}`;
    const expYear = String((new Date().getUTCFullYear() + 4) % 100).padStart(2, '0');
    const expMonth = String(new Date().getUTCMonth() + 1).padStart(2, '0');
    const expiry = `${expMonth}/${expYear}`;

    const doc: CardDoc = {
      userId: user._id,
      scopeType,
      subAccountId,
      cardholderName,
      brand,
      maskedNumber,
      last4,
      expiry,
      status: 'active',
      createdAt: new Date(),
    };

    const ins = await getCardsCollection().insertOne(doc);
    res.status(201).json({
      card: serializeCard({ ...doc, _id: ins.insertedId }, subMap),
    });
  } catch (err) {
    console.error('[Cards] create error:', err);
    res.status(500).json({ error: 'Failed to issue card.' });
  }
});

router.patch('/cards/:id/toggle-freeze', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid card ID.' });
    return;
  }
  const cardId = new ObjectId(req.params.id);

  try {
    const cardsCol = getCardsCollection();
    const card = await cardsCol.findOne({ _id: cardId, userId: user._id });
    if (!card) {
      res.status(404).json({ error: 'Card not found.' });
      return;
    }
    if (card.status === 'permanently_disabled' || card.status === 'pending_permanent_disable') {
      res.status(400).json({
        error: 'Cannot freeze or unfreeze a card pending permanent disablement.',
      });
      return;
    }

    const nextStatus = card.status === 'active' ? 'temporarily_disabled' : 'active';
    await cardsCol.updateOne({ _id: cardId }, { $set: { status: nextStatus } });
    res.json({ id: req.params.id, status: nextStatus });
  } catch (err) {
    console.error('[Cards] toggle freeze error:', err);
    res.status(500).json({ error: 'Failed to update card status.' });
  }
});

router.post('/cards/:id/request-permanent-disable', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid card ID.' });
    return;
  }
  const cardId = new ObjectId(req.params.id);
  const reason = asCleanString(req.body?.reason, 300) || 'Customer requested permanent card cancellation';

  try {
    const cardsCol = getCardsCollection();
    const card = await cardsCol.findOne({ _id: cardId, userId: user._id });
    if (!card) {
      res.status(404).json({ error: 'Card not found.' });
      return;
    }
    if (card.status === 'permanently_disabled' || card.status === 'pending_permanent_disable') {
      res.status(409).json({ error: 'Card permanent cancellation is already pending or complete.' });
      return;
    }

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      await cardsCol.updateOne(
        { _id: cardId },
        { $set: { status: 'pending_permanent_disable' } },
        opts
      );

      await getServiceRequestsCollection().insertOne(
        {
          userId: user._id,
          userEmail: user.email,
          userName: user.name,
          requestType: 'disable_card',
          targetId: cardId,
          targetLabel: `${card.brand} ${card.maskedNumber}`,
          requestedTier: null,
          proposedMonthlyIncomePKR: null,
          reason,
          status: 'pending',
          adminNote: null,
          createdAt: new Date(),
          resolvedAt: null,
        },
        opts
      );
    });

    res.status(201).json({ id: req.params.id, status: 'pending_permanent_disable' });
  } catch (err) {
    console.error('[Cards] request permanent disable error:', err);
    res.status(500).json({ error: 'Failed to submit permanent card disablement request.' });
  }
});

// =============================================================================
// AUTOMATION ROUTES (Income Auto-Routing & Scheduled Allocations)
// =============================================================================

router.get('/automation', requireOwner, async (req, res) => {
  const user = req.user!;
  try {
    await executeDueScheduledRules(user._id);
    const rules = await getAutomationRulesCollection()
      .find({ userId: user._id })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ rules: rules.map(serializeAutomationRule) });
  } catch (err) {
    console.error('[Automation] list error:', err);
    res.status(500).json({ error: 'Failed to load automation rules.' });
  }
});

router.post('/automation/income-route', requireOwner, async (req, res) => {
  const user = req.user!;
  const label = asCleanString(req.body?.label, 100);
  const senderAccountNumber = asCleanString(req.body?.senderAccountNumber, 32)?.replace(/\s+/g, '');
  const targetKind = req.body?.targetKind === 'sub_account' ? 'sub_account' : 'envelope';
  const targetIdRaw = asCleanString(req.body?.targetId, 64);

  if (!label) {
    res.status(400).json({ error: 'Rule label is required.' });
    return;
  }
  if (!senderAccountNumber || !/^[A-Za-z0-9]{4,32}$/.test(senderAccountNumber)) {
    res.status(400).json({
      error: 'Enter a valid sender account number (4 to 32 alphanumeric digits).',
    });
    return;
  }
  if (!targetIdRaw || !ObjectId.isValid(targetIdRaw)) {
    res.status(400).json({ error: 'Please select a destination sub-account or envelope.' });
    return;
  }

  const targetId = new ObjectId(targetIdRaw);

  try {
    let targetName = '';
    if (targetKind === 'sub_account') {
      const sub = await getSubAccountsCollection().findOne({
        _id: targetId,
        userId: user._id,
        status: 'active',
      });
      if (!sub) {
        res.status(404).json({ error: 'Active sub-account target not found.' });
        return;
      }
      targetName = sub.name;
    } else {
      const env = await getAccountsCollection().findOne({ _id: targetId, userId: user._id });
      if (!env) {
        res.status(404).json({ error: 'Envelope target not found.' });
        return;
      }
      targetName = env.name;
    }

    const doc: AutomationRuleDoc = {
      userId: user._id,
      kind: 'income_route',
      label,
      senderAccountNumber,
      scheduleDay: null,
      nextRunAt: null,
      targetKind,
      targetId,
      targetName,
      amount: null,
      active: true,
      lastRunAt: null,
      createdAt: new Date(),
    };

    const ins = await getAutomationRulesCollection().insertOne(doc);
    res.status(201).json({ rule: serializeAutomationRule({ ...doc, _id: ins.insertedId }) });
  } catch (err) {
    console.error('[Automation] income-route create error:', err);
    res.status(500).json({ error: 'Failed to create income routing rule.' });
  }
});

router.post('/automation/scheduled', requireOwner, async (req, res) => {
  const user = req.user!;
  const label = asCleanString(req.body?.label, 100);
  const scheduleDay = Number(req.body?.scheduleDay);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const rawTargetKind = req.body?.targetKind;
  const targetKind: 'sub_account' | 'envelope' | 'external_account' =
    rawTargetKind === 'sub_account'
      ? 'sub_account'
      : rawTargetKind === 'external_account'
        ? 'external_account'
        : 'envelope';
  const targetIdRaw = asCleanString(req.body?.targetId, 64);
  const recipientAccountNumber = asCleanString(req.body?.recipientAccountNumber, 32)?.replace(/\s+/g, '') || '';

  if (!label) {
    res.status(400).json({ error: 'Rule label is required.' });
    return;
  }
  if (!Number.isSafeInteger(scheduleDay) || scheduleDay < 1 || scheduleDay > 28) {
    res.status(400).json({ error: 'Schedule day of month must be between 1 and 28.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Amount must be a positive integer in PKR.' });
    return;
  }

  try {
    let targetId: ObjectId | null = null;
    let targetName = '';
    let resolvedAccountNum: string | null = null;
    let recipientScope: 'main' | 'sub_account' | null = null;

    if (targetKind === 'external_account') {
      if (!/^\d{14}$|^\d{16}$/.test(recipientAccountNumber)) {
        res.status(400).json({
          error: 'Enter a valid 14-digit main account or 16-digit sub-account number.',
        });
        return;
      }
      if (recipientAccountNumber === user.accountNumber) {
        res.status(400).json({
          error: 'Cannot schedule an external transfer to your own main account.',
        });
        return;
      }
      const recipient = await resolveRecipientByAccountNumber(recipientAccountNumber);
      if (!recipient) {
        res.status(404).json({
          error: 'No PocketWise account matches that 14-digit or 16-digit number.',
        });
        return;
      }
      if (recipient.status !== 'active') {
        res.status(400).json({ error: 'Recipient account is currently disabled or frozen.' });
        return;
      }
      targetId = recipient.subAccountId || recipient.recipientUserId;
      targetName =
        recipient.scope === 'sub_account'
          ? `${recipient.recipientName} · ${recipient.subAccountName} (${recipientAccountNumber})`
          : `${recipient.recipientName} (${recipientAccountNumber})`;
      resolvedAccountNum = recipientAccountNumber;
      recipientScope = recipient.scope;
    } else {
      if (!targetIdRaw || !ObjectId.isValid(targetIdRaw)) {
        res.status(400).json({ error: 'Please select a valid target sub-account or envelope.' });
        return;
      }
      targetId = new ObjectId(targetIdRaw);
      if (targetKind === 'sub_account') {
        const sub = await getSubAccountsCollection().findOne({
          _id: targetId,
          userId: user._id,
          status: 'active',
        });
        if (!sub) {
          res.status(404).json({ error: 'Active sub-account target not found.' });
          return;
        }
        targetName = sub.name;
      } else {
        const env = await getAccountsCollection().findOne({ _id: targetId, userId: user._id });
        if (!env) {
          res.status(404).json({ error: 'Envelope target not found.' });
          return;
        }
        targetName = env.name;
      }
    }

    const doc: AutomationRuleDoc = {
      userId: user._id,
      kind: 'scheduled_transfer',
      label,
      senderAccountNumber: null,
      recipientAccountNumber: resolvedAccountNum,
      recipientScope,
      scheduleDay: new Int32(scheduleDay),
      nextRunAt: computeNextRunDate(scheduleDay),
      targetKind,
      targetId,
      targetName,
      amount: toBsonInt(amount),
      active: true,
      lastRunAt: null,
      createdAt: new Date(),
    };

    const ins = await getAutomationRulesCollection().insertOne(doc);
    res.status(201).json({ rule: serializeAutomationRule({ ...doc, _id: ins.insertedId }) });
  } catch (err) {
    console.error('[Automation] scheduled create error:', err);
    res.status(500).json({ error: 'Failed to create scheduled rule.' });
  }
});

router.patch('/automation/:id/toggle', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid automation rule ID.' });
    return;
  }
  const ruleId = new ObjectId(req.params.id);

  try {
    const col = getAutomationRulesCollection();
    const doc = await col.findOne({ _id: ruleId, userId: user._id });
    if (!doc) {
      res.status(404).json({ error: 'Automation rule not found.' });
      return;
    }
    const nextActive = !doc.active;
    await col.updateOne({ _id: ruleId }, { $set: { active: nextActive } });
    res.json({ id: req.params.id, active: nextActive });
  } catch (err) {
    console.error('[Automation] toggle error:', err);
    res.status(500).json({ error: 'Failed to toggle automation rule.' });
  }
});

router.post('/automation/:id/run-now', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid automation rule ID.' });
    return;
  }
  const ruleId = new ObjectId(req.params.id);

  try {
    const rulesCol = getAutomationRulesCollection();
    const rule = await rulesCol.findOne({ _id: ruleId, userId: user._id });
    if (!rule) {
      res.status(404).json({ error: 'Automation rule not found.' });
      return;
    }
    if (rule.kind !== 'scheduled_transfer') {
      res.status(400).json({ error: 'Only scheduled rules can be executed manually here.' });
      return;
    }
    const amount = fromBsonInt(rule.amount);
    if (amount <= 0) {
      res.status(400).json({ error: 'Invalid scheduled rule amount.' });
      return;
    }

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const users = getUsersCollection();
      const txCol = getTransactionsCollection();

      if (rule.targetKind === 'external_account' && rule.recipientAccountNumber) {
        const recipient = await resolveRecipientByAccountNumber(rule.recipientAccountNumber);
        if (!recipient || recipient.status !== 'active') {
          throw new Error('TARGET_UNAVAILABLE');
        }
        const wallet = await users.findOneAndUpdate(
          {
            _id: user._id,
            unallocatedBalance: { $gte: toBsonInt(amount) },
            totalBalance: { $gte: toBsonInt(amount) },
          },
          { $inc: { unallocatedBalance: toBsonInt(-amount), totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!wallet) throw new Error('INSUFFICIENT_UNALLOCATED');

        const { destinationLabel } = await creditResolvedRecipient({
          recipient,
          amount,
          senderName: user.name,
          senderAccountNumber: user.accountNumber,
          description: `Scheduled transfer executed: ${rule.label}`,
          categoryName: 'Scheduled Transfer',
          session,
        });

        await txCol.insertOne(
          {
            userId: user._id,
            type: 'payment',
            amount: toBsonInt(amount),
            fromAccountId: null,
            toAccountId: null,
            fromAccountName: 'Main Account (Scheduled)',
            toAccountName: destinationLabel,
            categoryName: 'Scheduled Transfer',
            description: `Scheduled transfer executed: ${rule.label} → ${destinationLabel}`,
            isBulkSeed: false,
            createdAt: new Date(),
          },
          opts
        );
      } else {
        const wallet = await users.findOneAndUpdate(
          { _id: user._id, unallocatedBalance: { $gte: toBsonInt(amount) } },
          { $inc: { unallocatedBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!wallet) throw new Error('INSUFFICIENT_UNALLOCATED');

        if (rule.targetKind === 'sub_account' && rule.targetId) {
          const sub = await getSubAccountsCollection().findOneAndUpdate(
            { _id: rule.targetId, userId: user._id, status: 'active' },
            { $inc: { balance: toBsonInt(amount) } },
            { ...opts, returnDocument: 'after' }
          );
          if (!sub) {
            if (!session) {
              await users.updateOne(
                { _id: user._id },
                { $inc: { unallocatedBalance: toBsonInt(amount) } }
              );
            }
            throw new Error('TARGET_UNAVAILABLE');
          }
          await txCol.insertOne(
            {
              userId: user._id,
              type: 'allocation',
              amount: toBsonInt(amount),
              fromAccountId: null,
              toAccountId: sub._id!,
              subAccountId: sub._id!,
              fromAccountName: 'Main Account (Scheduled)',
              toAccountName: sub.name,
              categoryName: sub.name,
              description: `Scheduled rule executed: ${rule.label}`,
              isBulkSeed: false,
              createdAt: new Date(),
            },
            opts
          );
        } else if (rule.targetId) {
          const env = await getAccountsCollection().findOneAndUpdate(
            { _id: rule.targetId, userId: user._id },
            { $inc: { balance: toBsonInt(amount) } },
            { ...opts, returnDocument: 'after' }
          );
          if (!env) {
            if (!session) {
              await users.updateOne(
                { _id: user._id },
                { $inc: { unallocatedBalance: toBsonInt(amount) } }
              );
            }
            throw new Error('TARGET_UNAVAILABLE');
          }
          await txCol.insertOne(
            {
              userId: user._id,
              type: 'allocation',
              amount: toBsonInt(amount),
              fromAccountId: null,
              toAccountId: env._id!,
              fromAccountName: 'Main Account (Scheduled)',
              toAccountName: env.name,
              categoryName: env.name,
              description: `Scheduled rule executed: ${rule.label}`,
              isBulkSeed: false,
              createdAt: new Date(),
            },
            opts
          );
        }
      }

      const scheduleDay = fromBsonInt(rule.scheduleDay) || 1;
      await rulesCol.updateOne(
        { _id: rule._id },
        {
          $set: {
            lastRunAt: new Date(),
            nextRunAt: advanceOneMonth(scheduleDay, new Date()),
          },
        },
        opts
      );
    });

    res.json({ executed: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_UNALLOCATED') {
      res.status(400).json({ error: 'Insufficient unallocated balance in your main account.' });
      return;
    }
    if (msg === 'TARGET_UNAVAILABLE' || msg === 'RECIPIENT_INACTIVE') {
      res.status(400).json({ error: 'Destination account, sub-account, or envelope is disabled or missing.' });
      return;
    }
    console.error('[Automation] run-now error:', err);
    res.status(500).json({ error: 'Failed to execute scheduled rule.' });
  }
});

router.delete('/automation/:id', requireOwner, async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid automation rule ID.' });
    return;
  }
  try {
    await getAutomationRulesCollection().deleteOne({
      _id: new ObjectId(req.params.id),
      userId: user._id,
    });
    res.json({ deleted: true });
  } catch (err) {
    console.error('[Automation] delete error:', err);
    res.status(500).json({ error: 'Failed to delete automation rule.' });
  }
});

// =============================================================================
// PEER-TO-PEER ACCOUNT TRANSFERS (14-Digit Main & 16-Digit Sub-Accounts)
// =============================================================================

router.get('/accounts/lookup', requireOwner, async (req, res) => {
  const user = req.user!;
  const rawNumber = typeof req.query.number === 'string' ? req.query.number.replace(/\s+/g, '').trim() : '';

  if (!/^\d{14}$|^\d{16}$/.test(rawNumber)) {
    res.status(400).json({
      error: 'Enter a 14-digit main account number or 16-digit sub-account number.',
    });
    return;
  }

  try {
    const resolved = await resolveRecipientByAccountNumber(rawNumber);
    if (!resolved) {
      res.status(404).json({ found: false, error: 'No matching account number was found.' });
      return;
    }
    res.json({
      found: true,
      accountNumber: resolved.recipientAccountNumber,
      accountType: resolved.scope,
      recipientName: resolved.recipientName,
      subAccountName: resolved.subAccountName,
      status: resolved.status,
      isOwnAccount: resolved.recipientUserId.equals(user._id),
    });
  } catch (err) {
    console.error('[Transfers] lookup error:', err);
    res.status(500).json({ error: 'Failed to verify account number.' });
  }
});

router.post('/transfers/account', requireOwner, async (req, res) => {
  const user = req.user!;
  const sourceType = req.body?.sourceType as 'main' | 'sub_account' | 'envelope';
  const sourceIdRaw = asCleanString(req.body?.sourceId, 64);
  const recipientAccountNumber =
    asCleanString(req.body?.recipientAccountNumber, 32)?.replace(/\s+/g, '') || '';
  const amount = parsePositiveIntPKR(req.body?.amount);
  const note = asCleanString(req.body?.description, 180);

  if (!['main', 'sub_account', 'envelope'].includes(sourceType)) {
    res.status(400).json({ error: 'Invalid source account type.' });
    return;
  }
  if ((sourceType === 'sub_account' || sourceType === 'envelope') && (!sourceIdRaw || !ObjectId.isValid(sourceIdRaw))) {
    res.status(400).json({ error: 'Please select a valid source account or envelope.' });
    return;
  }
  if (!/^\d{14}$|^\d{16}$/.test(recipientAccountNumber)) {
    res.status(400).json({
      error: 'Enter a valid 14-digit main account or 16-digit sub-account number.',
    });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Transfer amount must be a positive integer in PKR.' });
    return;
  }
  if (sourceType === 'main' && recipientAccountNumber === user.accountNumber) {
    res.status(400).json({ error: 'Source and destination main accounts cannot be the same.' });
    return;
  }

  try {
    const recipient = await resolveRecipientByAccountNumber(recipientAccountNumber);
    if (!recipient) {
      res.status(404).json({ error: 'Destination account number does not exist.' });
      return;
    }
    if (recipient.status !== 'active') {
      res.status(400).json({ error: 'Destination account is currently disabled or frozen.' });
      return;
    }
    if (
      sourceType === 'sub_account' &&
      recipient.subAccountId &&
      sourceIdRaw === recipient.subAccountId.toHexString()
    ) {
      res.status(400).json({ error: 'Source and destination sub-accounts cannot be the same.' });
      return;
    }

    let createdTx: TransactionDoc | null = null;
    const txNote = note ? ` — ${note}` : '';

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const users = getUsersCollection();
      const subs = getSubAccountsCollection();
      const envs = getAccountsCollection();
      const txCol = getTransactionsCollection();

      let fromAccountId: ObjectId | null = null;
      let subAccountId: ObjectId | null = null;
      let fromAccountName = 'Main Account';

      if (sourceType === 'main') {
        const updatedUser = await users.findOneAndUpdate(
          {
            _id: user._id,
            unallocatedBalance: { $gte: toBsonInt(amount) },
            totalBalance: { $gte: toBsonInt(amount) },
          },
          { $inc: { unallocatedBalance: toBsonInt(-amount), totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) throw new Error('INSUFFICIENT_BALANCE');
      } else if (sourceType === 'sub_account') {
        const sid = new ObjectId(sourceIdRaw!);
        const updatedSub = await subs.findOneAndUpdate(
          { _id: sid, userId: user._id, status: 'active', balance: { $gte: toBsonInt(amount) } },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedSub) {
          const exists = await subs.findOne({ _id: sid, userId: user._id }, opts);
          if (!exists) throw new Error('SOURCE_NOT_FOUND');
          if (exists.status !== 'active') throw new Error('SUB_ACCOUNT_FROZEN');
          throw new Error('INSUFFICIENT_BALANCE');
        }
        const updatedUser = await users.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await subs.updateOne({ _id: sid }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_BALANCE');
        }
        fromAccountId = sid;
        subAccountId = sid;
        fromAccountName = updatedSub.name;
      } else {
        const eid = new ObjectId(sourceIdRaw!);
        const updatedEnv = await envs.findOneAndUpdate(
          { _id: eid, userId: user._id, balance: { $gte: toBsonInt(amount) } },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedEnv) {
          const exists = await envs.findOne({ _id: eid, userId: user._id }, opts);
          throw new Error(exists ? 'INSUFFICIENT_BALANCE' : 'SOURCE_NOT_FOUND');
        }
        const updatedUser = await users.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await envs.updateOne({ _id: eid }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_BALANCE');
        }
        fromAccountId = eid;
        fromAccountName = updatedEnv.name;
      }

      const { destinationLabel } = await creditResolvedRecipient({
        recipient,
        amount,
        senderName: user.name,
        senderAccountNumber: user.accountNumber,
        description: `Transfer from ${user.name}${txNote}`,
        categoryName: 'Account Transfer',
        session,
      });

      const senderTx: TransactionDoc = {
        userId: user._id,
        type: 'payment',
        amount: toBsonInt(amount),
        fromAccountId,
        toAccountId: null,
        ...(subAccountId ? { subAccountId } : {}),
        fromAccountName,
        toAccountName: destinationLabel,
        categoryName: 'Account Transfer',
        description: `Sent to ${destinationLabel}${txNote}`,
        isBulkSeed: false,
        createdAt: new Date(),
      };
      const ins = await txCol.insertOne(senderTx, opts);
      createdTx = { ...senderTx, _id: ins.insertedId };
    });

    res.status(201).json({
      transaction: {
        id: createdTx!._id!.toHexString(),
        type: createdTx!.type,
        amount: fromBsonInt(createdTx!.amount),
        fromAccountName: createdTx!.fromAccountName,
        toAccountName: createdTx!.toAccountName,
        categoryName: createdTx!.categoryName,
        description: createdTx!.description,
        createdAt: createdTx!.createdAt.toISOString(),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Insufficient balance in the selected source account.' });
      return;
    }
    if (msg === 'SUB_ACCOUNT_FROZEN') {
      res.status(400).json({ error: 'Selected sub-account is disabled.' });
      return;
    }
    if (msg === 'RECIPIENT_INACTIVE') {
      res.status(400).json({ error: 'Recipient account is currently disabled or frozen.' });
      return;
    }
    if (msg === 'SOURCE_NOT_FOUND') {
      res.status(404).json({ error: 'Selected source account was not found.' });
      return;
    }
    console.error('[Transfers] account transfer error:', err);
    res.status(500).json({ error: 'Account transfer failed.' });
  }
});

// =============================================================================
// DIRECT PAYMENTS ROUTE (Main Account, Sub-account, or Envelope; Owner or Scoped Delegate)
// =============================================================================

router.post('/payments', requireCustomerOrDelegate, async (req, res) => {
  const user = req.user!;
  const sourceType = req.body?.sourceType as 'main' | 'sub_account' | 'envelope';
  const sourceIdRaw = asCleanString(req.body?.sourceId, 64);
  const payeeName = asCleanString(req.body?.payeeName, 80);
  const payeeReference = asCleanString(req.body?.payeeReference, 40);
  const amount = parsePositiveIntPKR(req.body?.amount);
  const note = asCleanString(req.body?.description, 200);

  if (user.role === 'delegate') {
    if (sourceType !== 'sub_account' || sourceIdRaw !== user.delegateSubAccountId) {
      res.status(403).json({
        error: 'Delegates can only make payments from their assigned sub-account.',
      });
      return;
    }
  }

  if (!['main', 'sub_account', 'envelope'].includes(sourceType)) {
    res.status(400).json({ error: 'Invalid payment source type.' });
    return;
  }
  if ((sourceType === 'sub_account' || sourceType === 'envelope') && (!sourceIdRaw || !ObjectId.isValid(sourceIdRaw))) {
    res.status(400).json({ error: 'Valid source account ID is required.' });
    return;
  }
  if (!payeeName) {
    res.status(400).json({ error: 'Payee or merchant name is required.' });
    return;
  }
  if (amount === null) {
    res.status(400).json({ error: 'Payment amount must be a positive integer in PKR.' });
    return;
  }

  const descriptionText = note
    ? `Paid ${payeeName}${payeeReference ? ` (${payeeReference})` : ''} — ${note}`
    : `Paid ${payeeName}${payeeReference ? ` (${payeeReference})` : ''}`;

  try {
    let createdTx: TransactionDoc | null = null;

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const users = getUsersCollection();
      const subs = getSubAccountsCollection();
      const envs = getAccountsCollection();
      const txCol = getTransactionsCollection();

      if (sourceType === 'main') {
        const updatedUser = await users.findOneAndUpdate(
          {
            _id: user._id,
            unallocatedBalance: { $gte: toBsonInt(amount) },
            totalBalance: { $gte: toBsonInt(amount) },
          },
          {
            $inc: {
              unallocatedBalance: toBsonInt(-amount),
              totalBalance: toBsonInt(-amount),
            },
          },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) throw new Error('INSUFFICIENT_MAIN_BALANCE');

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'payment',
          amount: toBsonInt(amount),
          fromAccountId: null,
          toAccountId: null,
          fromAccountName: 'Main Account',
          toAccountName: payeeName,
          categoryName: 'Direct Payment',
          description: descriptionText,
          isBulkSeed: false,
          createdAt: new Date(),
        };
        const ins = await txCol.insertOne(txDoc, opts);
        createdTx = { ...txDoc, _id: ins.insertedId };
      } else if (sourceType === 'sub_account') {
        const subId = new ObjectId(sourceIdRaw!);
        const updatedSub = await subs.findOneAndUpdate(
          {
            _id: subId,
            userId: user._id,
            status: 'active',
            balance: { $gte: toBsonInt(amount) },
          },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedSub) {
          const exists = await subs.findOne({ _id: subId, userId: user._id }, opts);
          if (!exists) throw new Error('SOURCE_NOT_FOUND');
          if (exists.status !== 'active') throw new Error('SUB_ACCOUNT_FROZEN');
          throw new Error('INSUFFICIENT_SOURCE_BALANCE');
        }

        const updatedUser = await users.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await subs.updateOne({ _id: subId }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_SOURCE_BALANCE');
        }

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'payment',
          amount: toBsonInt(amount),
          fromAccountId: subId,
          toAccountId: null,
          subAccountId: subId,
          fromAccountName: updatedSub.name,
          toAccountName: payeeName,
          categoryName: updatedSub.name,
          description: descriptionText,
          isBulkSeed: false,
          createdAt: new Date(),
        };
        const ins = await txCol.insertOne(txDoc, opts);
        createdTx = { ...txDoc, _id: ins.insertedId };
      } else {
        const envId = new ObjectId(sourceIdRaw!);
        const updatedEnv = await envs.findOneAndUpdate(
          { _id: envId, userId: user._id, balance: { $gte: toBsonInt(amount) } },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedEnv) {
          const exists = await envs.findOne({ _id: envId, userId: user._id }, opts);
          throw new Error(exists ? 'INSUFFICIENT_SOURCE_BALANCE' : 'SOURCE_NOT_FOUND');
        }

        const updatedUser = await users.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await envs.updateOne({ _id: envId }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_SOURCE_BALANCE');
        }

        const txDoc: TransactionDoc = {
          userId: user._id,
          type: 'payment',
          amount: toBsonInt(amount),
          fromAccountId: envId,
          toAccountId: null,
          fromAccountName: updatedEnv.name,
          toAccountName: payeeName,
          categoryName: updatedEnv.name,
          description: descriptionText,
          isBulkSeed: false,
          createdAt: new Date(),
        };
        const ins = await txCol.insertOne(txDoc, opts);
        createdTx = { ...txDoc, _id: ins.insertedId };
      }
    });

    res.status(201).json({
      transaction: {
        id: createdTx!._id!.toHexString(),
        type: createdTx!.type,
        amount: fromBsonInt(createdTx!.amount),
        fromAccountName: createdTx!.fromAccountName,
        toAccountName: createdTx!.toAccountName,
        categoryName: createdTx!.categoryName,
        description: createdTx!.description,
        createdAt: createdTx!.createdAt.toISOString(),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_MAIN_BALANCE' || msg === 'INSUFFICIENT_SOURCE_BALANCE') {
      res.status(400).json({ error: 'Insufficient balance in the selected payment source.' });
      return;
    }
    if (msg === 'SUB_ACCOUNT_FROZEN') {
      res.status(400).json({ error: 'This sub-account is disabled and cannot process payments.' });
      return;
    }
    if (msg === 'SOURCE_NOT_FOUND') {
      res.status(404).json({ error: 'Selected payment source was not found.' });
      return;
    }
    console.error('[Payments] error:', err);
    res.status(500).json({ error: 'Payment failed.' });
  }
});

export default router;
