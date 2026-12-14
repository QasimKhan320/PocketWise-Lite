import { Router } from 'express';
import {
  asCleanString,
  hashPassword,
  parseNonNegativeIntPKR,
  requireAuth,
  requireDatabase,
  requireOwner,
  serializeAuthenticatedUser,
  verifyPassword,
} from '../auth.ts';
import {
  fromBsonInt,
  getServiceRequestsCollection,
  getSubAccountsCollection,
  getUsersCollection,
  MEMBERSHIP_TIER_ORDER,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';
import type { MembershipTier, ServiceRequestDoc } from '../../database/db.ts';

const router = Router();
router.use(requireDatabase, requireAuth);

function serializeServiceRequest(doc: ServiceRequestDoc) {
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

router.get('/profile', requireOwner, async (req, res) => {
  const user = req.user!;
  try {
    const [activeSubCount, requests] = await Promise.all([
      getSubAccountsCollection().countDocuments({
        userId: user._id,
        status: { $ne: 'permanently_disabled' },
      }),
      getServiceRequestsCollection()
        .find({ userId: user._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .toArray(),
    ]);

    res.json({
      profile: {
        ...serializeAuthenticatedUser(user),
        createdAt: user.createdAt.toISOString(),
        activeSubAccountsCount: activeSubCount,
      },
      requests: requests.map(serializeServiceRequest),
    });
  } catch (err) {
    console.error('[Profile] load error:', err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

router.patch('/profile/password', requireOwner, async (req, res) => {
  const user = req.user!;
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!currentPassword) {
    res.status(400).json({ error: 'Please enter your current password.' });
    return;
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
    return;
  }
  if (currentPassword === newPassword) {
    res.status(400).json({ error: 'New password must differ from your current password.' });
    return;
  }

  try {
    const users = getUsersCollection();
    const userDoc = await users.findOne({ _id: user._id });
    if (!userDoc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const valid = await verifyPassword(currentPassword, userDoc.passwordHash);
    if (!valid) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }

    const nextHash = await hashPassword(newPassword);
    await users.updateOne({ _id: user._id }, { $set: { passwordHash: nextHash } });

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    console.error('[Profile] password error:', err);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

router.post('/profile/requests/membership', requireOwner, async (req, res) => {
  const user = req.user!;
  const requestedTier = req.body?.requestedTier as MembershipTier;
  const proposedIncome = parseNonNegativeIntPKR(req.body?.proposedMonthlyIncomePKR);
  const reason = asCleanString(req.body?.reason, 300);

  if (!MEMBERSHIP_TIER_ORDER.includes(requestedTier)) {
    res.status(400).json({ error: 'Please select a valid membership tier.' });
    return;
  }

  const currentIdx = MEMBERSHIP_TIER_ORDER.indexOf(user.membershipTier);
  const requestedIdx = MEMBERSHIP_TIER_ORDER.indexOf(requestedTier);
  if (requestedIdx <= currentIdx) {
    res.status(400).json({
      error: `Requested tier must be higher than your current ${user.membershipTier} tier.`,
    });
    return;
  }
  if (proposedIncome === null) {
    res.status(400).json({ error: 'Please enter your updated monthly income in PKR.' });
    return;
  }
  if (!reason) {
    res.status(400).json({ error: 'Please provide a brief reason for your upgrade request.' });
    return;
  }

  try {
    const requestsCol = getServiceRequestsCollection();
    const existingPending = await requestsCol.findOne({
      userId: user._id,
      requestType: 'membership_upgrade',
      status: 'pending',
    });
    if (existingPending) {
      res.status(409).json({
        error: 'You already have a pending membership upgrade request awaiting admin review.',
      });
      return;
    }

    const doc: ServiceRequestDoc = {
      userId: user._id,
      userEmail: user.email,
      userName: user.name,
      requestType: 'membership_upgrade',
      targetId: user._id,
      targetLabel: `${user.membershipTier} → ${requestedTier}`,
      requestedTier,
      proposedMonthlyIncomePKR: toBsonInt(proposedIncome),
      reason,
      status: 'pending',
      adminNote: null,
      createdAt: new Date(),
      resolvedAt: null,
    };

    const insertRes = await requestsCol.insertOne(doc);
    res.status(201).json({
      request: serializeServiceRequest({ ...doc, _id: insertRes.insertedId }),
    });
  } catch (err) {
    console.error('[Profile] membership request error:', err);
    res.status(500).json({ error: 'Failed to submit membership upgrade request.' });
  }
});

router.post('/profile/requests/disable-account', requireOwner, async (req, res) => {
  const user = req.user!;
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const reason = asCleanString(req.body?.reason, 300);

  if (!password) {
    res.status(400).json({ error: 'Please confirm your password to request account disablement.' });
    return;
  }
  if (!reason) {
    res.status(400).json({ error: 'Please enter a reason for requesting account disablement.' });
    return;
  }

  try {
    const userDoc = await getUsersCollection().findOne({ _id: user._id });
    if (!userDoc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const valid = await verifyPassword(password, userDoc.passwordHash);
    if (!valid) {
      res.status(403).json({ error: 'Password confirmation failed.' });
      return;
    }

    const requestsCol = getServiceRequestsCollection();
    const existingPending = await requestsCol.findOne({
      userId: user._id,
      requestType: 'disable_main_account',
      status: 'pending',
    });
    if (existingPending) {
      res.status(409).json({
        error: 'An account disablement request is already pending administrator review.',
      });
      return;
    }

    let createdDoc: ServiceRequestDoc | null = null;
    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      await getUsersCollection().updateOne(
        { _id: user._id },
        { $set: { accountStatus: 'pending_disable' } },
        opts
      );

      const doc: ServiceRequestDoc = {
        userId: user._id,
        userEmail: user.email,
        userName: user.name,
        requestType: 'disable_main_account',
        targetId: user._id,
        targetLabel: `Account ${user.accountNumber}`,
        requestedTier: null,
        proposedMonthlyIncomePKR: null,
        reason,
        status: 'pending',
        adminNote: null,
        createdAt: new Date(),
        resolvedAt: null,
      };
      const ins = await requestsCol.insertOne(doc, opts);
      createdDoc = { ...doc, _id: ins.insertedId };
    });

    res.status(201).json({ request: serializeServiceRequest(createdDoc!) });
  } catch (err) {
    console.error('[Profile] disable-account request error:', err);
    res.status(500).json({ error: 'Failed to submit account disablement request.' });
  }
});

export default router;
