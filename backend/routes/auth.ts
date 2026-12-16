import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import {
  asCleanString,
  ensureUserBankingFields,
  generateUniqueAccountNumber14,
  hashPassword,
  parseNonNegativeIntPKR,
  requireAuth,
  requireDatabase,
  requireOwner,
  serializeAuthenticatedUser,
  signSessionToken,
  verifyPasscodeConstantTime,
  verifyPassword,
} from '../auth.ts';
import {
  computeMembershipTier,
  fromBsonInt,
  getAccountsCollection,
  getSubAccountLimit,
  getSubAccountsCollection,
  getSystemLocksCollection,
  getUsersCollection,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';

const router = Router();
router.use(requireDatabase);

const DEFAULT_ACCOUNT_NAMES = ['Food', 'Bills', 'Transport', 'Savings'];
const ADMIN_RECOVERY_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_RECOVERY_MAX_ATTEMPTS = 5;
const adminRecoveryAttempts = new Map<string, { attempts: number; resetAt: number }>();

function readAdminPasscode(): string {
  return (process.env.ADMIN_SETUP_PASSCODE || '').trim().replace(/^["']|["']$/g, '').trim();
}

function readAdminRecoveryPasscode(): string {
  const passcode = (process.env.ADMIN_RECOVERY_PASSCODE || '').trim();
  return passcode.length >= 32 ? passcode : '';
}

function limitAdminRecoveryAttempts(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  for (const [ip, bucket] of adminRecoveryAttempts) {
    if (bucket.resetAt <= now) adminRecoveryAttempts.delete(ip);
  }

  const key = req.ip || 'unknown';
  let bucket = adminRecoveryAttempts.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { attempts: 0, resetAt: now + ADMIN_RECOVERY_WINDOW_MS };
    adminRecoveryAttempts.set(key, bucket);
  }

  if (bucket.attempts >= ADMIN_RECOVERY_MAX_ATTEMPTS) {
    res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
    res.status(429).json({ error: 'Too many recovery attempts. Try again later.' });
    return;
  }

  bucket.attempts += 1;
  next();
}

router.get('/setup-status', async (_req, res) => {
  try {
    const adminCount = await getUsersCollection().countDocuments({ role: 'admin' });
    const passcodeConfigured = readAdminPasscode().length > 0;
    res.json({
      hasAdmin: adminCount > 0,
      passcodeConfigured,
      recoveryConfigured: readAdminRecoveryPasscode().length > 0,
    });
  } catch (err) {
    console.error('[Auth] setup-status error:', err);
    res.status(500).json({ error: 'Unable to check setup status.' });
  }
});

router.post('/admin-recovery', limitAdminRecoveryAttempts, async (req, res) => {
  const configuredPasscode = readAdminRecoveryPasscode();
  if (!configuredPasscode) {
    res.status(503).json({
      error: 'Admin recovery is unavailable. Configure a recovery passcode of at least 32 characters.',
    });
    return;
  }

  const name = asCleanString(req.body?.name, 100);
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const suppliedPasscode =
    typeof req.body?.recoveryPasscode === 'string' ? req.body.recoveryPasscode.trim() : '';

  if (!name || !rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Enter a valid administrator name and email address.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }
  if (!suppliedPasscode || !verifyPasscodeConstantTime(suppliedPasscode, configuredPasscode)) {
    res.status(401).json({ error: 'Invalid administrator recovery credentials.' });
    return;
  }

  const email = rawEmail.toLowerCase();

  try {
    const delegateConflict = await getSubAccountsCollection().findOne(
      { 'delegate.email': email },
      { projection: { _id: 1 } }
    );
    if (delegateConflict) {
      res.status(409).json({ error: 'An account already uses this email address.' });
      return;
    }

    const now = new Date();
    const adminRoleLabel = 'Super Admin';
    const passwordHash = await hashPassword(password);
    const insertResult = await getUsersCollection().insertOne({
      name,
      email,
      passwordHash,
      role: 'admin',
      adminRoleLabel,
      accountStatus: 'active',
      totalBalance: toBsonInt(0),
      unallocatedBalance: toBsonInt(0),
      createdAt: now,
    });
    const id = insertResult.insertedId.toHexString();

    res.status(201).json({
      token: signSessionToken(id, 'admin'),
      user: {
        id,
        name,
        email,
        role: 'admin',
        adminRoleLabel,
        accountNumber: '',
        monthlyIncomePKR: 0,
        membershipTier: 'Basic',
        subAccountLimit: 0,
        accountStatus: 'active',
        totalBalance: 0,
        unallocatedBalance: 0,
      },
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 11000) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }
    console.error('[Auth] admin-recovery error:', err);
    res.status(500).json({ error: 'Failed to create a recovery administrator account.' });
  }
});

/**
 * Customer sign-up (strictly customer accounts with 14-digit number and default envelopes).
 */
router.post('/register', async (req, res) => {
  const name = asCleanString(req.body?.name, 100);
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const monthlyIncomePKR = parseNonNegativeIntPKR(req.body?.monthlyIncomePKR);

  if (!name) {
    res.status(400).json({ error: 'Please enter your full name.' });
    return;
  }
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }
  if (monthlyIncomePKR === null) {
    res.status(400).json({
      error: 'Please enter your monthly income in integer PKR (0 or greater).',
    });
    return;
  }

  const email = rawEmail.toLowerCase();

  // Prevent collision with existing delegate emails
  const delegateConflict = await getSubAccountsCollection().findOne(
    { 'delegate.email': email },
    { projection: { _id: 1 } }
  );
  if (delegateConflict) {
    res.status(409).json({ error: 'This email is already assigned to a sub-account delegate login.' });
    return;
  }

  const membershipTier = computeMembershipTier(monthlyIncomePKR);
  const subAccountLimit = getSubAccountLimit(membershipTier);
  const accountNumber = await generateUniqueAccountNumber14();
  const passwordHash = await hashPassword(password);

  try {
    let createdUserId = new ObjectId();

    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const users = getUsersCollection();
      const accounts = getAccountsCollection();

      const now = new Date();
      const insertUserResult = await users.insertOne(
        {
          _id: createdUserId,
          name,
          email,
          passwordHash,
          role: 'user',
          accountNumber,
          monthlyIncomePKR: toBsonInt(monthlyIncomePKR),
          membershipTier,
          accountStatus: 'active',
          totalBalance: toBsonInt(0),
          unallocatedBalance: toBsonInt(0),
          createdAt: now,
        },
        sessionOpts
      );
      createdUserId = insertUserResult.insertedId;

      const defaultAccounts = DEFAULT_ACCOUNT_NAMES.map((accName) => ({
        userId: createdUserId,
        name: accName,
        balance: toBsonInt(0),
        isDefault: true,
        createdAt: now,
      }));
      await accounts.insertMany(defaultAccounts, sessionOpts);
    });

    const token = signSessionToken(createdUserId.toHexString(), 'user');
    res.status(201).json({
      token,
      user: {
        id: createdUserId.toHexString(),
        name,
        email,
        role: 'user',
        accountNumber,
        monthlyIncomePKR,
        membershipTier,
        subAccountLimit,
        accountStatus: 'active',
        totalBalance: 0,
        unallocatedBalance: 0,
      },
    });
  } catch (err: unknown) {
    const mongoErr = err as { code?: number; message?: string };
    if (mongoErr?.code === 11000) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('[Auth] Register error:', err);
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

/**
 * First-admin bootstrap endpoint triggered from "Login as Admin" when no admin exists yet.
 * Creates a pure administrator profile with zero personal customer accounts or sub-accounts.
 */
router.post('/admin-setup', async (req, res) => {
  const name = asCleanString(req.body?.name, 100);
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const roleLabel = asCleanString(req.body?.role, 60) || 'Super Admin';
  const adminPasscode = typeof req.body?.adminPasscode === 'string' ? req.body.adminPasscode.trim() : '';

  if (!name) {
    res.status(400).json({ error: 'Please enter the administrator name.' });
    return;
  }
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Please enter a valid administrator email address.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    return;
  }

  const configuredPasscode = readAdminPasscode();
  if (configuredPasscode.length > 0) {
    if (!adminPasscode || !verifyPasscodeConstantTime(adminPasscode, configuredPasscode)) {
      res.status(403).json({ error: 'Invalid admin setup passcode.' });
      return;
    }
  }

  const email = rawEmail.toLowerCase();
  const passwordHash = await hashPassword(password);
  try {
    let createdAdminId = new ObjectId();

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const users = getUsersCollection();
      const locks = getSystemLocksCollection();

      const existingAdmins = await users.countDocuments({ role: 'admin' }, opts);
      if (existingAdmins > 0) {
        throw new Error('ADMIN_ALREADY_EXISTS');
      }

      const existingEmail = await users.findOne({ email }, { ...opts, projection: { _id: 1 } });
      if (existingEmail) {
        throw new Error('EMAIL_IN_USE');
      }

      await locks.updateOne(
        { _id: 'first_admin_claim' },
        {
          $set: {
            claimedByUserId: createdAdminId,
            claimedAt: new Date(),
          },
        },
        { ...opts, upsert: true }
      );

      const ins = await users.insertOne(
        {
          _id: createdAdminId,
          name,
          email,
          passwordHash,
          role: 'admin',
          adminRoleLabel: roleLabel,
          accountStatus: 'active',
          totalBalance: toBsonInt(0),
          unallocatedBalance: toBsonInt(0),
          createdAt: new Date(),
        },
        opts
      );
      createdAdminId = ins.insertedId;
    });

    const token = signSessionToken(createdAdminId.toHexString(), 'admin');
    res.status(201).json({
      token,
      user: {
        id: createdAdminId.toHexString(),
        name,
        email,
        role: 'admin',
        adminRoleLabel: roleLabel,
        accountNumber: '',
        monthlyIncomePKR: 0,
        membershipTier: 'Basic',
        subAccountLimit: 0,
        accountStatus: 'active',
        totalBalance: 0,
        unallocatedBalance: 0,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    const code = (err as { code?: number })?.code;
    if (msg === 'ADMIN_ALREADY_EXISTS' || code === 11000) {
      res.status(409).json({
        error: 'An administrator account already exists. Please sign in with admin credentials.',
      });
      return;
    }
    if (msg === 'EMAIL_IN_USE') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('[Auth] admin-setup error:', err);
    res.status(500).json({ error: 'Failed to create administrator account.' });
  }
});

router.post('/login', async (req, res) => {
  const rawEmail = asCleanString(req.body?.email, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const portal = req.body?.portal === 'admin' ? 'admin' : req.body?.portal === 'customer' ? 'customer' : null;

  if (!rawEmail || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const email = rawEmail.toLowerCase();

  try {
    const userDoc = await getUsersCollection().findOne({ email });
    if (userDoc && userDoc._id) {
      const valid = await verifyPassword(password, userDoc.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (portal === 'admin' && userDoc.role !== 'admin') {
        res.status(403).json({
          error: 'This account is a customer account. Please sign in through the customer portal.',
        });
        return;
      }
      if (portal === 'customer' && userDoc.role === 'admin') {
        res.status(403).json({
          error: 'Administrator accounts must sign in using the "Login as Admin" option.',
        });
        return;
      }

      const banking = await ensureUserBankingFields(userDoc);
      if (banking.accountStatus === 'disabled') {
        res.status(403).json({
          error: 'This account has been disabled by an administrator.',
        });
        return;
      }

      const token = signSessionToken(userDoc._id.toHexString(), userDoc.role);
      res.json({
        token,
        user: {
          id: userDoc._id.toHexString(),
          name: userDoc.name,
          email: userDoc.email,
          role: userDoc.role,
          ...(userDoc.role === 'admin'
            ? {
                adminRoleLabel: userDoc.adminRoleLabel || 'Super Admin',
              }
            : {}),
          accountNumber: banking.accountNumber,
          monthlyIncomePKR: banking.monthlyIncomePKR,
          membershipTier: banking.membershipTier,
          subAccountLimit: userDoc.role === 'admin' ? 0 : getSubAccountLimit(banking.membershipTier),
          accountStatus: banking.accountStatus,
          totalBalance: userDoc.role === 'admin' ? 0 : fromBsonInt(userDoc.totalBalance),
          unallocatedBalance: userDoc.role === 'admin' ? 0 : fromBsonInt(userDoc.unallocatedBalance),
        },
      });
      return;
    }

    if (portal === 'admin') {
      res.status(401).json({ error: 'Invalid administrator email or password.' });
      return;
    }

    // Check scoped delegate credentials on sub_accounts
    const subDoc = await getSubAccountsCollection().findOne({ 'delegate.email': email });
    if (!subDoc || !subDoc._id || !subDoc.delegate) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const validDelegate = await verifyPassword(password, subDoc.delegate.passwordHash);
    if (!validDelegate) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!subDoc.delegate.active || subDoc.status === 'permanently_disabled') {
      res.status(403).json({ error: 'This delegate sub-account access has been revoked or closed.' });
      return;
    }

    const ownerDoc = await getUsersCollection().findOne(
      { _id: subDoc.userId },
      { projection: { accountStatus: 1 } }
    );
    if (!ownerDoc || ownerDoc.accountStatus === 'disabled') {
      res.status(403).json({ error: 'Parent customer account is disabled.' });
      return;
    }

    const token = signSessionToken(
      subDoc.userId.toHexString(),
      'delegate',
      subDoc._id.toHexString()
    );
    res.json({
      token,
      user: {
        id: subDoc.userId.toHexString(),
        name: subDoc.delegate.name,
        email: subDoc.delegate.email,
        role: 'delegate',
        accountNumber: subDoc.subAccountNumber,
        monthlyIncomePKR: 0,
        membershipTier: 'Basic',
        subAccountLimit: 0,
        accountStatus: 'active',
        delegateSubAccountId: subDoc._id.toHexString(),
        delegateSubAccountName: subDoc.name,
        totalBalance: fromBsonInt(subDoc.balance),
        unallocatedBalance: 0,
      },
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Sign in failed.' });
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({
    user: serializeAuthenticatedUser(req.user!),
  });
});

router.post('/claim-admin', requireAuth, requireOwner, async (req, res) => {
  const currentUser = req.user!;
  const configuredPasscode = readAdminPasscode();
  const suppliedPasscode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

  if (configuredPasscode.length > 0) {
    if (!suppliedPasscode || !verifyPasscodeConstantTime(suppliedPasscode, configuredPasscode)) {
      res.status(403).json({ error: 'Invalid admin setup passcode.' });
      return;
    }
  }

  try {
    await runInTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const users = getUsersCollection();
      const locks = getSystemLocksCollection();

      if (!configuredPasscode) {
        const adminCount = await users.countDocuments({ role: 'admin' }, sessionOpts);
        if (adminCount > 0) {
          throw new Error('ADMIN_ALREADY_CLAIMED');
        }
        await locks.insertOne(
          {
            _id: 'first_admin_claim',
            claimedByUserId: currentUser._id,
            claimedAt: new Date(),
          },
          sessionOpts
        );
      }

      await users.updateOne(
        { _id: currentUser._id },
        {
          $set: {
            role: 'admin',
            adminRoleLabel: 'Super Admin',
          },
        },
        sessionOpts
      );
    });

    const token = signSessionToken(currentUser.id, 'admin');
    res.json({
      token,
      user: serializeAuthenticatedUser({
        ...currentUser,
        role: 'admin',
        adminRoleLabel: 'Super Admin',
      }),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    const code = (err as { code?: number })?.code;
    if (msg === 'ADMIN_ALREADY_CLAIMED' || code === 11000) {
      res.status(409).json({
        error: 'Admin role has already been claimed. Ask an existing admin to promote your account.',
      });
      return;
    }
    console.error('[Auth] claim-admin error:', err);
    res.status(500).json({ error: 'Failed to claim admin role.' });
  }
});

export default router;
