import { Router } from 'express';
import { ObjectId } from 'mongodb';
import {
  asCleanString,
  hashPassword,
  requireAdmin,
  requireAdminScope,
  requireAuth,
  requireDatabase,
} from '../auth.ts';
import {
  ALL_ADMIN_SCOPES,
  fromBsonInt,
  getAccountsCollection,
  getAutomationRulesCollection,
  getCardsCollection,
  getDb,
  getInvoicesCollection,
  getMongoClient,
  getServiceRequestsCollection,
  getSubAccountsCollection,
  getSupportTicketsCollection,
  getTransactionsCollection,
  getUsersCollection,
  isTransactionsSupported,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';
import type {
  AdminScope,
  ServiceRequestDoc,
  SupportTicketDoc,
  SupportTicketStatus,
  TransactionDoc,
} from '../../database/db.ts';

const router = Router();
router.use(requireDatabase, requireAuth, requireAdmin);

function parseAdminScopes(raw: unknown): AdminScope[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<AdminScope>();
  for (const item of raw) {
    if (typeof item === 'string' && ALL_ADMIN_SCOPES.includes(item as AdminScope)) {
      valid.add(item as AdminScope);
    }
  }
  return Array.from(valid);
}

function serializeSupportTicket(doc: SupportTicketDoc) {
  return {
    id: doc._id!.toHexString(),
    ticketNumber: doc.ticketNumber,
    userId: doc.userId.toHexString(),
    userName: doc.userName,
    userEmail: doc.userEmail,
    accountNumber: doc.accountNumber,
    kind: doc.kind,
    category: doc.category,
    priority: doc.priority,
    subject: doc.subject,
    message: doc.message,
    referenceNumber: doc.referenceNumber,
    status: doc.status,
    adminReply: doc.adminReply,
    resolvedByAdminName: doc.resolvedByAdminName,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
  };
}

router.get('/overview', async (req, res) => {
  try {
    const usersCol = getUsersCollection();
    const accountsCol = getAccountsCollection();
    const subsCol = getSubAccountsCollection();
    const cardsCol = getCardsCollection();
    const txCol = getTransactionsCollection();
    const requestsCol = getServiceRequestsCollection();
    const ticketsCol = getSupportTicketsCollection();

    const [
      customerDocs,
      customersCount,
      adminsCount,
      subAccountsCount,
      cardsCount,
      accountsCount,
      transactionsCount,
      pendingRequestsCount,
      openTicketsCount,
    ] = await Promise.all([
      usersCol
        .find({ role: 'user' }, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
      usersCol.countDocuments({ role: 'user' }),
      usersCol.countDocuments({ role: 'admin' }),
      subsCol.countDocuments({ status: { $ne: 'permanently_disabled' } }),
      cardsCol.countDocuments({ status: { $ne: 'permanently_disabled' } }),
      accountsCol.countDocuments(),
      txCol.countDocuments(),
      requestsCol.countDocuments({ status: 'pending' }),
      ticketsCol.countDocuments({ status: { $in: ['open', 'in_review'] } }),
    ]);

    res.json({
      myRoleLabel: req.user?.adminRoleLabel || 'Super Admin',
      myScopes: req.user?.adminScopes || ALL_ADMIN_SCOPES,
      stats: {
        usersCount: customersCount,
        adminsCount,
        subAccountsCount,
        cardsCount,
        accountsCount,
        transactionsCount,
        pendingRequestsCount,
        openTicketsCount,
      },
      users: customerDocs.map((u) => ({
        id: u._id!.toHexString(),
        name: u.name,
        email: u.email,
        role: u.role,
        accountNumber: u.accountNumber || null,
        membershipTier: u.membershipTier || 'Basic',
        accountStatus: u.accountStatus || 'active',
        totalBalance: fromBsonInt(u.totalBalance),
        unallocatedBalance: fromBsonInt(u.unallocatedBalance),
        createdAt: u.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('[Admin] overview error:', err);
    res.status(500).json({ error: 'Failed to load admin overview.' });
  }
});

function serializeAdminRequest(doc: ServiceRequestDoc) {
  return {
    id: doc._id!.toHexString(),
    userId: doc.userId.toHexString(),
    userEmail: doc.userEmail,
    userName: doc.userName,
    requestType: doc.requestType,
    targetId: doc.targetId ? doc.targetId.toHexString() : null,
    targetLabel: doc.targetLabel,
    requestedTier: doc.requestedTier,
    proposedMonthlyIncomePKR:
      doc.proposedMonthlyIncomePKR !== null && doc.proposedMonthlyIncomePKR !== undefined
        ? fromBsonInt(doc.proposedMonthlyIncomePKR)
        : null,
    reason: doc.reason,
    status: doc.status,
    adminNote: doc.adminNote,
    createdAt: doc.createdAt.toISOString(),
    resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
  };
}

router.get('/requests', requireAdminScope('approvals'), async (_req, res) => {
  try {
    const docs = await getServiceRequestsCollection()
      .find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    // Surface pending requests first while keeping chronological order within each bucket
    docs.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    const pendingCount = docs.filter((d) => d.status === 'pending').length;
    res.json({
      pendingCount,
      requests: docs.map(serializeAdminRequest),
    });
  } catch (err) {
    console.error('[Admin] requests list error:', err);
    res.status(500).json({ error: 'Failed to load service requests.' });
  }
});

router.post('/requests/:id/resolve', requireAdminScope('approvals'), async (req, res) => {
  const rawId = req.params.id;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid request ID.' });
    return;
  }

  const action = req.body?.action === 'approve' ? 'approve' : req.body?.action === 'reject' ? 'reject' : null;
  const adminNote = asCleanString(req.body?.adminNote, 240);
  if (!action) {
    res.status(400).json({ error: 'Action must be "approve" or "reject".' });
    return;
  }

  const reqId = new ObjectId(rawId);

  try {
    let resolvedDoc: ServiceRequestDoc | null = null;

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const reqCol = getServiceRequestsCollection();
      const usersCol = getUsersCollection();
      const subsCol = getSubAccountsCollection();
      const cardsCol = getCardsCollection();
      const txCol = getTransactionsCollection();

      const reqDoc = await reqCol.findOne({ _id: reqId }, opts);
      if (!reqDoc) throw new Error('REQUEST_NOT_FOUND');
      if (reqDoc.status !== 'pending') throw new Error('REQUEST_ALREADY_RESOLVED');

      if (action === 'approve') {
        if (reqDoc.requestType === 'membership_upgrade' && reqDoc.requestedTier) {
          const updateFields: Record<string, unknown> = {
            membershipTier: reqDoc.requestedTier,
          };
          if (reqDoc.proposedMonthlyIncomePKR !== null && reqDoc.proposedMonthlyIncomePKR !== undefined) {
            updateFields.monthlyIncomePKR = toBsonInt(fromBsonInt(reqDoc.proposedMonthlyIncomePKR));
          }
          await usersCol.updateOne({ _id: reqDoc.userId }, { $set: updateFields }, opts);
        } else if (reqDoc.requestType === 'disable_main_account') {
          await usersCol.updateOne(
            { _id: reqDoc.userId },
            { $set: { accountStatus: 'disabled' } },
            opts
          );
        } else if (reqDoc.requestType === 'disable_sub_account' && reqDoc.targetId) {
          const subDoc = await subsCol.findOne(
            { _id: reqDoc.targetId, userId: reqDoc.userId },
            opts
          );
          if (subDoc) {
            const subBal = fromBsonInt(subDoc.balance);
            const subSet: Record<string, unknown> = {
              status: 'permanently_disabled',
              balance: toBsonInt(0),
            };
            if (subDoc.delegate) {
              subSet['delegate.active'] = false;
            }
            await subsCol.updateOne({ _id: subDoc._id }, { $set: subSet }, opts);

            await cardsCol.updateMany(
              { userId: reqDoc.userId, scopeType: 'sub_account', subAccountId: subDoc._id },
              { $set: { status: 'permanently_disabled' } },
              opts
            );

            if (subBal > 0) {
              await usersCol.updateOne(
                { _id: reqDoc.userId },
                { $inc: { unallocatedBalance: toBsonInt(subBal) } },
                opts
              );
              await txCol.insertOne(
                {
                  userId: reqDoc.userId,
                  type: 'reclaim',
                  amount: toBsonInt(subBal),
                  fromAccountId: subDoc._id!,
                  toAccountId: null,
                  subAccountId: subDoc._id!,
                  fromAccountName: subDoc.name,
                  toAccountName: 'Main Account',
                  categoryName: subDoc.name,
                  description: `Reclaimed PKR ${subBal.toLocaleString('en-US')} upon closing sub-account "${subDoc.name}"`,
                  isBulkSeed: false,
                  createdAt: new Date(),
                },
                opts
              );
            }
          }
        } else if (reqDoc.requestType === 'disable_card' && reqDoc.targetId) {
          await cardsCol.updateOne(
            { _id: reqDoc.targetId, userId: reqDoc.userId },
            { $set: { status: 'permanently_disabled' } },
            opts
          );
        }
      } else {
        // Reject: restore pending items back to active
        if (reqDoc.requestType === 'disable_main_account') {
          await usersCol.updateOne(
            { _id: reqDoc.userId, accountStatus: 'pending_disable' },
            { $set: { accountStatus: 'active' } },
            opts
          );
        } else if (reqDoc.requestType === 'disable_sub_account' && reqDoc.targetId) {
          await subsCol.updateOne(
            { _id: reqDoc.targetId, userId: reqDoc.userId, status: 'pending_permanent_disable' },
            { $set: { status: 'active' } },
            opts
          );
        } else if (reqDoc.requestType === 'disable_card' && reqDoc.targetId) {
          await cardsCol.updateOne(
            { _id: reqDoc.targetId, userId: reqDoc.userId, status: 'pending_permanent_disable' },
            { $set: { status: 'active' } },
            opts
          );
        }
      }

      const nextStatus = action === 'approve' ? 'approved' : 'rejected';
      const now = new Date();
      resolvedDoc = await reqCol.findOneAndUpdate(
        { _id: reqId },
        {
          $set: {
            status: nextStatus,
            adminNote: adminNote || (action === 'approve' ? 'Approved by Administrator' : 'Rejected by Administrator'),
            resolvedAt: now,
          },
        },
        { ...opts, returnDocument: 'after' }
      );
    });

    res.json({ request: serializeAdminRequest(resolvedDoc!) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'REQUEST_NOT_FOUND') {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    if (msg === 'REQUEST_ALREADY_RESOLVED') {
      res.status(409).json({ error: 'This service request has already been resolved.' });
      return;
    }
    console.error('[Admin] resolve request error:', err);
    res.status(500).json({ error: 'Failed to resolve service request.' });
  }
});

// --- Customer, Sub-Account & Card Governance (Scope: customers) ---

router.get('/customers', requireAdminScope('customers'), async (_req, res) => {
  try {
    const [customers, subAccounts, cards] = await Promise.all([
      getUsersCollection()
        .find({ role: 'user' }, { projection: { passwordHash: 0 } })
        .sort({ createdAt: -1 })
        .limit(150)
        .toArray(),
      getSubAccountsCollection()
        .find({}, { projection: { 'delegate.passwordHash': 0 } })
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray(),
      getCardsCollection().find({}).sort({ createdAt: -1 }).limit(300).toArray(),
    ]);

    const customerNameMap = new Map(customers.map((c) => [c._id!.toHexString(), c.name]));

    res.json({
      customers: customers.map((c) => {
        const cid = c._id!.toHexString();
        return {
          id: cid,
          name: c.name,
          email: c.email,
          accountNumber: c.accountNumber || '',
          monthlyIncomePKR: fromBsonInt(c.monthlyIncomePKR),
          membershipTier: c.membershipTier || 'Basic',
          accountStatus: c.accountStatus || 'active',
          totalBalance: fromBsonInt(c.totalBalance),
          unallocatedBalance: fromBsonInt(c.unallocatedBalance),
          subAccountsCount: subAccounts.filter(
            (s) => s.userId.toHexString() === cid && s.status !== 'permanently_disabled'
          ).length,
          cardsCount: cards.filter(
            (card) => card.userId.toHexString() === cid && card.status !== 'permanently_disabled'
          ).length,
          createdAt: c.createdAt.toISOString(),
        };
      }),
      subAccounts: subAccounts.map((s) => ({
        id: s._id!.toHexString(),
        userId: s.userId.toHexString(),
        ownerName: customerNameMap.get(s.userId.toHexString()) || 'Customer',
        name: s.name,
        subAccountNumber: s.subAccountNumber,
        balance: fromBsonInt(s.balance),
        status: s.status,
        delegateEmail: s.delegate?.email || null,
        createdAt: s.createdAt.toISOString(),
      })),
      cards: cards.map((card) => ({
        id: card._id!.toHexString(),
        userId: card.userId.toHexString(),
        ownerName: customerNameMap.get(card.userId.toHexString()) || 'Customer',
        scopeType: card.scopeType,
        cardholderName: card.cardholderName,
        brand: card.brand,
        maskedNumber: card.maskedNumber,
        expiry: card.expiry,
        status: card.status,
        createdAt: card.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('[Admin] customers list error:', err);
    res.status(500).json({ error: 'Failed to load customer accounts.' });
  }
});

router.patch('/customers/:id/status', requireAdminScope('customers'), async (req, res) => {
  const rawId = req.params.id;
  const nextStatus = req.body?.status;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  if (nextStatus !== 'active' && nextStatus !== 'disabled') {
    res.status(400).json({ error: 'Status must be "active" or "disabled".' });
    return;
  }

  try {
    const updated = await getUsersCollection().findOneAndUpdate(
      { _id: new ObjectId(rawId), role: 'user' },
      { $set: { accountStatus: nextStatus } },
      { returnDocument: 'after', projection: { passwordHash: 0 } }
    );
    if (!updated) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    res.json({ id: rawId, accountStatus: updated.accountStatus });
  } catch (err) {
    console.error('[Admin] customer status error:', err);
    res.status(500).json({ error: 'Failed to update customer account status.' });
  }
});

router.patch('/sub-accounts/:id/status', requireAdminScope('customers'), async (req, res) => {
  const rawId = req.params.id;
  const nextStatus = req.body?.status;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid sub-account ID.' });
    return;
  }
  if (nextStatus !== 'active' && nextStatus !== 'temporarily_disabled') {
    res.status(400).json({ error: 'Status must be "active" or "temporarily_disabled".' });
    return;
  }

  try {
    const updated = await getSubAccountsCollection().findOneAndUpdate(
      { _id: new ObjectId(rawId), status: { $ne: 'permanently_disabled' } },
      { $set: { status: nextStatus } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'Active or frozen sub-account not found.' });
      return;
    }
    res.json({ id: rawId, status: updated.status });
  } catch (err) {
    console.error('[Admin] sub-account status error:', err);
    res.status(500).json({ error: 'Failed to update sub-account status.' });
  }
});

router.patch('/cards/:id/status', requireAdminScope('customers'), async (req, res) => {
  const rawId = req.params.id;
  const nextStatus = req.body?.status;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid card ID.' });
    return;
  }
  if (nextStatus !== 'active' && nextStatus !== 'temporarily_disabled') {
    res.status(400).json({ error: 'Status must be "active" or "temporarily_disabled".' });
    return;
  }

  try {
    const updated = await getCardsCollection().findOneAndUpdate(
      { _id: new ObjectId(rawId), status: { $ne: 'permanently_disabled' } },
      { $set: { status: nextStatus } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'Card not found or already permanently closed.' });
      return;
    }
    res.json({ id: rawId, status: updated.status });
  } catch (err) {
    console.error('[Admin] card status error:', err);
    res.status(500).json({ error: 'Failed to update card status.' });
  }
});

// --- Customer Feedback & Complaints Desk (Scope: complaints) ---

router.get('/tickets', requireAdminScope('complaints'), async (req, res) => {
  const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const kindParam = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';

  const filter: Record<string, unknown> = {};
  if (['open', 'in_review', 'resolved', 'closed'].includes(statusParam)) {
    filter.status = statusParam;
  }
  if (kindParam === 'feedback' || kindParam === 'complaint') {
    filter.kind = kindParam;
  }

  try {
    const docs = await getSupportTicketsCollection()
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(150)
      .toArray();
    res.json({
      tickets: docs.map(serializeSupportTicket),
    });
  } catch (err) {
    console.error('[Admin] tickets list error:', err);
    res.status(500).json({ error: 'Failed to load customer feedback and complaints.' });
  }
});

router.patch('/tickets/:id', requireAdminScope('complaints'), async (req, res) => {
  const rawId = req.params.id;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }

  const nextStatus = req.body?.status as SupportTicketStatus;
  const adminReply = asCleanString(req.body?.adminReply, 1000);
  if (!['open', 'in_review', 'resolved', 'closed'].includes(nextStatus)) {
    res.status(400).json({ error: 'Invalid ticket status.' });
    return;
  }

  try {
    const now = new Date();
    const updateDoc: Record<string, unknown> = {
      status: nextStatus,
      updatedAt: now,
      resolvedByAdminName: req.user!.name,
    };
    if (adminReply) {
      updateDoc.adminReply = adminReply;
    }
    if (nextStatus === 'resolved' || nextStatus === 'closed') {
      updateDoc.resolvedAt = now;
    }

    const updated = await getSupportTicketsCollection().findOneAndUpdate(
      { _id: new ObjectId(rawId) },
      { $set: updateDoc },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    res.json({ ticket: serializeSupportTicket(updated) });
  } catch (err) {
    console.error('[Admin] ticket update error:', err);
    res.status(500).json({ error: 'Failed to update ticket.' });
  }
});

// --- Admin Team & Scoped Permissions Management (Scope: team) ---

router.get('/admins', requireAdminScope('team'), async (_req, res) => {
  try {
    const admins = await getUsersCollection()
      .find({ role: 'admin' }, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      admins: admins.map((a) => ({
        id: a._id!.toHexString(),
        name: a.name,
        email: a.email,
        adminRoleLabel: a.adminRoleLabel || 'Super Admin',
        adminScopes:
          Array.isArray(a.adminScopes) && a.adminScopes.length > 0 ? a.adminScopes : ALL_ADMIN_SCOPES,
        accountStatus: a.accountStatus || 'active',
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('[Admin] list admins error:', err);
    res.status(500).json({ error: 'Failed to load admin team.' });
  }
});

router.post('/admins', requireAdminScope('team'), async (req, res) => {
  const name = asCleanString(req.body?.name, 100);
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const adminRoleLabel = asCleanString(req.body?.adminRoleLabel, 60);
  const scopes = parseAdminScopes(req.body?.adminScopes);

  if (!name) {
    res.status(400).json({ error: 'Admin name is required.' });
    return;
  }
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Valid administrator email address is required.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }
  if (!adminRoleLabel) {
    res.status(400).json({ error: 'Admin role title is required.' });
    return;
  }
  if (scopes.length === 0) {
    res.status(400).json({ error: 'Select at least one permission scope for this administrator.' });
    return;
  }

  const email = rawEmail.toLowerCase();

  try {
    const delegateConflict = await getSubAccountsCollection().findOne(
      { 'delegate.email': email },
      { projection: { _id: 1 } }
    );
    if (delegateConflict) {
      res.status(409).json({ error: 'This email is already used by a delegate login.' });
      return;
    }

    const passwordHash = await hashPassword(password);
    const now = new Date();
    const doc = {
      name,
      email,
      passwordHash,
      role: 'admin' as const,
      adminRoleLabel,
      adminScopes: scopes,
      accountStatus: 'active' as const,
      totalBalance: toBsonInt(0),
      unallocatedBalance: toBsonInt(0),
      createdAt: now,
    };

    const ins = await getUsersCollection().insertOne(doc);
    res.status(201).json({
      admin: {
        id: ins.insertedId.toHexString(),
        name,
        email,
        adminRoleLabel,
        adminScopes: scopes,
        accountStatus: 'active',
        createdAt: now.toISOString(),
      },
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 11000) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('[Admin] create admin error:', err);
    res.status(500).json({ error: 'Failed to create administrator.' });
  }
});

router.patch('/admins/:id', requireAdminScope('team'), async (req, res) => {
  const rawId = req.params.id;
  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid admin ID.' });
    return;
  }
  const adminRoleLabel = asCleanString(req.body?.adminRoleLabel, 60);
  const scopes = parseAdminScopes(req.body?.adminScopes);
  if (!adminRoleLabel || scopes.length === 0) {
    res.status(400).json({ error: 'Role title and at least one permission scope are required.' });
    return;
  }

  const targetId = new ObjectId(rawId);

  try {
    const targetAdmin = await getUsersCollection().findOne({ _id: targetId, role: 'admin' });
    if (!targetAdmin) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    if (!scopes.includes('team')) {
      const otherTeamAdmins = await getUsersCollection().countDocuments({
        role: 'admin',
        _id: { $ne: targetId },
        $or: [{ adminScopes: 'team' }, { adminScopes: { $exists: false } }],
      });
      if (otherTeamAdmins === 0) {
        res.status(400).json({
          error: 'At least one administrator must retain the Team Management scope.',
        });
        return;
      }
    }

    await getUsersCollection().updateOne(
      { _id: targetId },
      { $set: { adminRoleLabel, adminScopes: scopes } }
    );
    res.json({
      admin: {
        id: rawId,
        name: targetAdmin.name,
        email: targetAdmin.email,
        adminRoleLabel,
        adminScopes: scopes,
        accountStatus: targetAdmin.accountStatus || 'active',
        createdAt: targetAdmin.createdAt.toISOString(),
      },
    });
  } catch (err) {
    console.error('[Admin] update admin scopes error:', err);
    res.status(500).json({ error: 'Failed to update administrator scopes.' });
  }
});

router.patch('/users/:id/role', requireAdminScope('team'), async (req, res) => {
  const rawId = req.params.id;
  const nextRole = req.body?.role;

  if (!ObjectId.isValid(rawId)) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  if (nextRole !== 'user' && nextRole !== 'admin') {
    res.status(400).json({ error: 'Role must be "user" or "admin".' });
    return;
  }

  const targetId = new ObjectId(rawId);
  const users = getUsersCollection();

  try {
    const targetUser = await users.findOne({ _id: targetId });
    if (!targetUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (targetUser.role === 'admin' && nextRole === 'user') {
      const adminCount = await users.countDocuments({ role: 'admin' });
      if (adminCount <= 1) {
        res.status(400).json({ error: 'Cannot demote the last remaining administrator.' });
        return;
      }
    }

    const updateSet: Record<string, unknown> = { role: nextRole as 'user' | 'admin' };
    if (nextRole === 'admin') {
      updateSet.adminRoleLabel = targetUser.adminRoleLabel || 'Operations Admin';
      updateSet.adminScopes =
        Array.isArray(targetUser.adminScopes) && targetUser.adminScopes.length > 0
          ? targetUser.adminScopes
          : ['approvals', 'customers', 'complaints'];
    }

    await users.updateOne({ _id: targetId }, { $set: updateSet });
    res.json({ id: rawId, role: nextRole });
  } catch (err) {
    console.error('[Admin] update role error:', err);
    res.status(500).json({ error: 'Failed to update user role.' });
  }
});

router.get('/inspector/schemas', requireAdminScope('diagnostics'), async (_req, res) => {
  try {
    const collections = await getDb().listCollections().toArray();
    const relevant = collections
      .filter((c) =>
        [
          'users',
          'virtual_accounts',
          'sub_accounts',
          'cards',
          'automation_rules',
          'service_requests',
          'invoices',
          'support_tickets',
          'transactions',
        ].includes(c.name)
      )
      .map((c) => {
        const opts =
          (
            c as {
              options?: {
                validator?: unknown;
                validationLevel?: string;
                validationAction?: string;
              };
            }
          ).options || {};
        return {
          collection: c.name,
          validationLevel: opts.validationLevel || 'strict',
          validationAction: opts.validationAction || 'error',
          validator: opts.validator || null,
        };
      });

    res.json({ schemas: relevant });
  } catch (err) {
    console.error('[Inspector] schemas error:', err);
    res.status(500).json({ error: 'Failed to read collection schemas.' });
  }
});

router.post('/inspector/test-schema-validation', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const invalidPayload = {
    userId: user._id,
    type: 'invalid_operation',
    amount: toBsonInt(-500),
    fromAccountId: null,
    toAccountId: null,
    fromAccountName: null,
    toAccountName: null,
    categoryName: '',
    description: 'Schema validation rejection probe',
    isBulkSeed: false,
    createdAt: new Date(),
  };

  try {
    await getTransactionsCollection().insertOne(invalidPayload as unknown as TransactionDoc);
    res.status(500).json({
      rejected: false,
      message: 'Unexpectedly inserted invalid document.',
    });
  } catch (err: unknown) {
    const mongoErr = err as { code?: number; codeName?: string; message?: string; errInfo?: unknown };
    res.json({
      rejected: true,
      attemptedDocument: {
        type: 'invalid_operation',
        amount: -500,
        categoryName: '',
      },
      mongoErrorCode: mongoErr.code || 121,
      mongoCodeName: mongoErr.codeName || 'DocumentValidationFailure',
      mongoMessage: mongoErr.message || 'Document failed validation',
      errInfo: mongoErr.errInfo || null,
    });
  }
});

router.get('/inspector/indexes', requireAdminScope('diagnostics'), async (_req, res) => {
  try {
    const [
      usersIdx,
      accountsIdx,
      subsIdx,
      cardsIdx,
      rulesIdx,
      reqsIdx,
      invoicesIdx,
      ticketsIdx,
      transactionsIdx,
    ] = await Promise.all([
      getUsersCollection().indexes(),
      getAccountsCollection().indexes(),
      getSubAccountsCollection().indexes(),
      getCardsCollection().indexes(),
      getAutomationRulesCollection().indexes(),
      getServiceRequestsCollection().indexes(),
      getInvoicesCollection().indexes(),
      getSupportTicketsCollection().indexes(),
      getTransactionsCollection().indexes(),
    ]);

    res.json({
      collections: [
        { name: 'users', indexes: usersIdx },
        { name: 'virtual_accounts', indexes: accountsIdx },
        { name: 'sub_accounts', indexes: subsIdx },
        { name: 'cards', indexes: cardsIdx },
        { name: 'automation_rules', indexes: rulesIdx },
        { name: 'service_requests', indexes: reqsIdx },
        { name: 'invoices', indexes: invoicesIdx },
        { name: 'support_tickets', indexes: ticketsIdx },
        { name: 'transactions', indexes: transactionsIdx },
      ],
    });
  } catch (err) {
    console.error('[Inspector] indexes error:', err);
    res.status(500).json({ error: 'Failed to inspect collection indexes.' });
  }
});

function summarizeExplain(rawExplain: Record<string, unknown>) {
  const stats = (rawExplain.executionStats || {}) as Record<string, unknown>;
  const queryPlanner = (rawExplain.queryPlanner || {}) as Record<string, unknown>;
  const winningPlan = (queryPlanner.winningPlan || {}) as Record<string, unknown>;
  const executionStages = (stats.executionStages || {}) as Record<string, unknown>;

  function findIndexName(node: unknown): string | null {
    if (!node || typeof node !== 'object') return null;
    const obj = node as Record<string, unknown>;
    if (typeof obj.indexName === 'string') return obj.indexName;
    if (obj.inputStage) return findIndexName(obj.inputStage);
    if (Array.isArray(obj.inputStages)) {
      for (const child of obj.inputStages) {
        const found = findIndexName(child);
        if (found) return found;
      }
    }
    return null;
  }

  function findLeafStage(node: unknown): string {
    if (!node || typeof node !== 'object') return 'UNKNOWN';
    const obj = node as Record<string, unknown>;
    if (obj.inputStage) return findLeafStage(obj.inputStage);
    return typeof obj.stage === 'string' ? obj.stage : 'UNKNOWN';
  }

  return {
    executionTimeMillis: Number(stats.executionTimeMillis ?? 0),
    nReturned: Number(stats.nReturned ?? 0),
    totalKeysExamined: Number(stats.totalKeysExamined ?? 0),
    totalDocsExamined: Number(stats.totalDocsExamined ?? 0),
    winningPlanStage: String(winningPlan.stage || executionStages.stage || 'UNKNOWN'),
    leafScanStage: findLeafStage(executionStages),
    indexUsed: findIndexName(winningPlan) || findIndexName(executionStages),
  };
}

router.get('/inspector/explain', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const txCol = getTransactionsCollection();
  const queryFilter = { userId: user._id, amount: { $gte: toBsonInt(400) } };
  const benchmarkIndexName = 'idx_tx_userId_amount_desc_bench';

  try {
    // 1. Before adding the compound index: ensure benchmark index is absent,
    // and compare using a single-field/unindexed sort path (forced COLLSCAN when unindexed).
    await txCol.dropIndex(benchmarkIndexName).catch(() => {});

    const beforeIndexExplain = await txCol
      .find(queryFilter)
      .hint({ $natural: 1 })
      .sort({ amount: -1 })
      .allowDiskUse(true)
      .limit(20)
      .explain('executionStats');

    // 2. Add the compound index { userId: 1, amount: -1 } and run the exact same query
    await txCol.createIndex(
      { userId: 1, amount: -1 },
      { name: benchmarkIndexName }
    );

    const afterIndexExplain = await txCol
      .find(queryFilter)
      .hint(benchmarkIndexName)
      .sort({ amount: -1 })
      .limit(20)
      .explain('executionStats');

    const totalUserTx = await txCol.countDocuments({ userId: user._id });

    res.json({
      queryDescription:
        'db.transactions.find({ userId, amount: { $gte: NumberInt(400) } }).sort({ amount: -1 }).limit(20)',
      indexAdded: '{ userId: 1, amount: -1 }',
      totalDocumentsForUser: totalUserTx,
      beforeIndexPlan: summarizeExplain(beforeIndexExplain as Record<string, unknown>),
      afterIndexPlan: summarizeExplain(afterIndexExplain as Record<string, unknown>),
    });
  } catch (err) {
    console.error('[Inspector] explain error:', err);
    res.status(500).json({ error: 'Failed to execute explain() query plan analysis.' });
  }
});

router.get('/inspector/aggregation', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const pipeline = [
    { $match: { userId: user._id, type: 'expense' } },
    {
      $group: {
        _id: { categoryName: '$categoryName', accountId: '$fromAccountId' },
        totalSpentPKR: { $sum: '$amount' },
        transactionCount: { $sum: 1 },
        averageSpendPKR: { $avg: '$amount' },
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
        totalSpentPKR: 1,
        transactionCount: 1,
        averageSpendPKR: 1,
        currentAccountBalancePKR: {
          $ifNull: [{ $arrayElemAt: ['$accountDoc.balance', 0] }, null],
        },
        accountActive: { $gt: [{ $size: '$accountDoc' }, 0] },
      },
    },
    { $sort: { totalSpentPKR: -1 as const } },
  ];

  try {
    const startedAt = performance.now();
    const results = await getTransactionsCollection().aggregate(pipeline).toArray();
    const durationMs = Number((performance.now() - startedAt).toFixed(2));

    res.json({
      durationMs,
      pipelineDisplay: [
        { $match: { userId: `ObjectId("${user.id}")`, type: 'expense' } },
        {
          $group: {
            _id: { categoryName: '$categoryName', accountId: '$fromAccountId' },
            totalSpentPKR: { $sum: '$amount' },
            transactionCount: { $sum: 1 },
            averageSpendPKR: { $avg: '$amount' },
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
            totalSpentPKR: 1,
            transactionCount: 1,
            averageSpendPKR: 1,
            currentAccountBalancePKR: {
              $ifNull: [{ $arrayElemAt: ['$accountDoc.balance', 0] }, null],
            },
            accountActive: { $gt: [{ $size: '$accountDoc' }, 0] },
          },
        },
        { $sort: { totalSpentPKR: -1 } },
      ],
      results: results.map((r) => ({
        category: String(r.category),
        totalSpentPKR: fromBsonInt(r.totalSpentPKR),
        transactionCount: Number(r.transactionCount || 0),
        averageSpendPKR: Math.round(Number(r.averageSpendPKR || 0)),
        currentAccountBalancePKR:
          r.currentAccountBalancePKR !== null && r.currentAccountBalancePKR !== undefined
            ? fromBsonInt(r.currentAccountBalancePKR)
            : null,
        accountActive: Boolean(r.accountActive),
      })),
    });
  } catch (err) {
    console.error('[Inspector] aggregation error:', err);
    res.status(500).json({ error: 'Failed to execute aggregation pipeline.' });
  }
});

router.post('/inspector/test-session-rollback', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const users = getUsersCollection();
  const transactions = getTransactionsCollection();

  const beforeDoc = await users.findOne({ _id: user._id });
  const balanceBefore = fromBsonInt(beforeDoc?.totalBalance);

  if (!isTransactionsSupported()) {
    res.json({
      supportsTransactions: false,
      rolledBack: false,
      balanceBefore,
      balanceAfter: balanceBefore,
      tentativeCreditAttempted: 0,
      rollbackReason:
        'Connected deployment does not report replica set or sharded transaction support. Multi-document MongoDB sessions require a transaction-capable MongoDB Atlas deployment (replica set or sharded cluster). Single-document atomic $gte guards remain active.',
    });
    return;
  }

  const session = getMongoClient().startSession();
  let rollbackReason = '';

  try {
    await session.withTransaction(async () => {
      await users.updateOne(
        { _id: user._id },
        { $inc: { totalBalance: toBsonInt(10000), unallocatedBalance: toBsonInt(10000) } },
        { session }
      );

      await transactions.insertOne(
        {
          userId: user._id,
          type: 'income',
          amount: toBsonInt(-100),
          fromAccountId: null,
          toAccountId: null,
          fromAccountName: null,
          toAccountName: null,
          categoryName: 'RollbackTest',
          description: 'Intentional abort step',
          isBulkSeed: false,
          createdAt: new Date(),
        },
        { session }
      );
    });
  } catch (err: unknown) {
    rollbackReason = err instanceof Error ? err.message : 'Transaction aborted by MongoDB';
  } finally {
    await session.endSession();
  }

  const afterDoc = await users.findOne({ _id: user._id });
  const balanceAfter = fromBsonInt(afterDoc?.totalBalance);

  res.json({
    supportsTransactions: true,
    rolledBack: balanceBefore === balanceAfter,
    balanceBefore,
    balanceAfter,
    tentativeCreditAttempted: 10000,
    rollbackReason,
  });
});

router.post('/inspector/test-concurrency', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const accounts = getAccountsCollection();
  const users = getUsersCollection();
  const transactions = getTransactionsCollection();

  const probeName = `ConcurrencyProbe_${Date.now()}`;
  const probeAmount = 1000;
  let probeAccountId: ObjectId | null = null;

  try {
    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const accRes = await accounts.insertOne(
        {
          userId: user._id,
          name: probeName,
          balance: toBsonInt(probeAmount),
          isDefault: false,
          createdAt: new Date(),
        },
        sessionOpts
      );
      probeAccountId = accRes.insertedId;
      await users.updateOne(
        { _id: user._id },
        { $inc: { totalBalance: toBsonInt(probeAmount) } },
        sessionOpts
      );
    });

    const attemptSpend = async (workerLabel: string) => {
      try {
        await runInTransaction(async (session) => {
          const sessionOpts = session ? { session } : {};
          const updatedAcc = await accounts.findOneAndUpdate(
            {
              _id: probeAccountId!,
              userId: user._id,
              balance: { $gte: toBsonInt(probeAmount) },
            },
            { $inc: { balance: toBsonInt(-probeAmount) } },
            { ...sessionOpts, returnDocument: 'after' }
          );

          if (!updatedAcc) {
            throw new Error('INSUFFICIENT_FUNDS_ATOMIC_GUARD');
          }

          await users.updateOne(
            { _id: user._id, totalBalance: { $gte: toBsonInt(probeAmount) } },
            { $inc: { totalBalance: toBsonInt(-probeAmount) } },
            sessionOpts
          );

          await transactions.insertOne(
            {
              userId: user._id,
              type: 'expense',
              amount: toBsonInt(probeAmount),
              fromAccountId: probeAccountId!,
              toAccountId: null,
              fromAccountName: probeName,
              toAccountName: 'Concurrency Probe',
              categoryName: probeName,
              description: `${workerLabel} won atomic $gte lock`,
              isBulkSeed: false,
              createdAt: new Date(),
            },
            sessionOpts
          );
        });
        return {
          worker: workerLabel,
          status: 'SUCCEEDED',
          reason: 'Acquired atomic balance >= 1000 PKR',
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Write conflict / insufficient balance';
        return { worker: workerLabel, status: 'REJECTED', reason: msg };
      }
    };

    const [workerA, workerB] = await Promise.all([
      attemptSpend('Worker A'),
      attemptSpend('Worker B'),
    ]);

    const finalProbeDoc = await accounts.findOne({ _id: probeAccountId! });
    const finalProbeBalance = fromBsonInt(finalProbeDoc?.balance);

    if (finalProbeBalance === 0) {
      await accounts.deleteOne({ _id: probeAccountId! });
    } else {
      await runInTransaction(async (session) => {
        const sessionOpts = session ? { session } : {};
        await accounts.deleteOne({ _id: probeAccountId! }, sessionOpts);
        await users.updateOne(
          { _id: user._id },
          { $inc: { totalBalance: toBsonInt(-finalProbeBalance) } },
          sessionOpts
        );
      });
    }

    const succeededCount = [workerA, workerB].filter((w) => w.status === 'SUCCEEDED').length;
    res.json({
      initialProbeBalance: probeAmount,
      attemptedSpendPerWorker: probeAmount,
      finalProbeBalance,
      succeededCount,
      preventedDoubleSpend: succeededCount === 1 && finalProbeBalance === 0,
      results: [workerA, workerB],
    });
  } catch (err) {
    console.error('[Inspector] concurrency test error:', err);
    res.status(500).json({ error: 'Concurrency simulation failed.' });
  }
});

router.post('/inspector/bulk-seed', requireAdminScope('diagnostics'), async (req, res) => {
  const user = req.user!;
  const accountsCol = getAccountsCollection();
  const usersCol = getUsersCollection();
  const txCol = getTransactionsCollection();

  try {
    let accounts = await accountsCol.find({ userId: user._id }).toArray();
    if (accounts.length === 0) {
      const now = new Date();
      const defaults = ['Food', 'Bills', 'Transport', 'Savings'].map((name) => ({
        userId: user._id,
        name,
        balance: toBsonInt(0),
        isDefault: true,
        createdAt: now,
      }));
      await accountsCol.insertMany(defaults);
      accounts = await accountsCol.find({ userId: user._id }).toArray();
    }

    const cycleCount = 2500;
    const docs: TransactionDoc[] = [];
    const accountDeltas = new Map<string, number>();
    for (const acc of accounts) {
      accountDeltas.set(acc._id!.toHexString(), 0);
    }

    const baseTime = Date.now() - cycleCount * 60 * 1000;

    for (let i = 0; i < cycleCount; i++) {
      const acc = accounts[i % accounts.length];
      const accIdHex = acc._id!.toHexString();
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
          fromAccountName: 'Salary / Bulk Seed',
          toAccountName: 'Unallocated Wallet',
          categoryName: 'Income',
          description: `Bulk cycle #${i + 1} income`,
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
          description: `Bulk cycle #${i + 1} allocation`,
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
          description: `Bulk cycle #${i + 1} expense A`,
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
          description: `Bulk cycle #${i + 1} expense B`,
          isBulkSeed: true,
          createdAt: t3,
        }
      );

      accountDeltas.set(accIdHex, (accountDeltas.get(accIdHex) || 0) + 200);
    }

    const totalNetIncrease = cycleCount * 200;
    const insertStart = performance.now();

    const firstHalf = docs.slice(0, 5000);
    const secondHalf = docs.slice(5000);
    const [res1, res2] = await Promise.all([
      txCol.insertMany(firstHalf, { ordered: false }),
      txCol.insertMany(secondHalf, { ordered: false }),
    ]);

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      await usersCol.updateOne(
        { _id: user._id },
        { $inc: { totalBalance: toBsonInt(totalNetIncrease) } },
        sessionOpts
      );

      for (const [accIdHex, delta] of accountDeltas.entries()) {
        if (delta !== 0) {
          await accountsCol.updateOne(
            { _id: new ObjectId(accIdHex), userId: user._id },
            { $inc: { balance: toBsonInt(delta) } },
            sessionOpts
          );
        }
      }
    });

    const insertDurationMs = Number((performance.now() - insertStart).toFixed(2));

    const pageStart = performance.now();
    const [pageItems, totalUserTransactions] = await Promise.all([
      txCol
        .find(
          { userId: user._id },
          {
            projection: {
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
            },
          }
        )
        .sort({ createdAt: -1 })
        .skip(0)
        .limit(20)
        .toArray(),
      txCol.countDocuments({ userId: user._id }),
    ]);
    const paginatedQueryMs = Number((performance.now() - pageStart).toFixed(2));

    res.status(201).json({
      insertedCount: res1.insertedCount + res2.insertedCount,
      netBalanceAddedPKR: totalNetIncrease,
      insertDurationMs,
      paginatedQueryMs,
      paginatedSampleSize: pageItems.length,
      totalUserTransactions,
    });
  } catch (err) {
    console.error('[Inspector] bulk-seed error:', err);
    res.status(500).json({ error: 'Failed to execute 10,000-row bulk insertion.' });
  }
});

export default router;
