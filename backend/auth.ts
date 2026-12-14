import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import {
  ALL_ADMIN_SCOPES,
  computeMembershipTier,
  ensureMongoConnected,
  fromBsonInt,
  getDbStatus,
  getSubAccountsCollection,
  getSubAccountLimit,
  getUsersCollection,
  toBsonInt,
} from '../database/db.ts';
import type { AccountStatus, AdminScope, MembershipTier, UserDoc, UserRole } from '../database/db.ts';

/**
 * Authentication, Password Hashing (scrypt), Signed Bearer Tokens,
 * Scoped Delegate Guards, Input Validation, and RBAC Middleware.
 */

const SESSION_SIGNING_SECRET =
  (process.env.JWT_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export interface AuthenticatedUser {
  _id: ObjectId;
  id: string;
  name: string;
  email: string;
  role: UserRole;
  adminRoleLabel?: string | null;
  adminScopes?: AdminScope[];
  accountNumber: string;
  monthlyIncomePKR: number;
  membershipTier: MembershipTier;
  subAccountLimit: number;
  accountStatus: AccountStatus;
  delegateSubAccountId?: string;
  delegateSubAccountName?: string;
  totalBalance: number;
  unallocatedBalance: number;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derivedKey);
}

export function verifyPasscodeConstantTime(supplied: string, configured: string): boolean {
  const a = crypto.createHash('sha256').update(supplied).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

interface TokenPayload {
  sub: string;
  role: UserRole;
  delegateSubAccountId?: string;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signSessionToken(
  userId: string,
  role: UserRole,
  delegateSubAccountId?: string
): string {
  const payload: TokenPayload = {
    sub: userId,
    role,
    ...(delegateSubAccountId ? { delegateSubAccountId } : {}),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const segments = token.split('.');
  if (segments.length !== 2) return null;
  const [encodedPayload, signature] = segments;
  if (!encodedPayload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload)) as TokenPayload;
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function asCleanString(value: unknown, maxLength = 120): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return null;
  return trimmed;
}

export function parsePositiveIntPKR(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    return parsed;
  }
  return null;
}

export function parseNonNegativeIntPKR(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000_000) return null;
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 100_000_000_000) return null;
    return parsed;
  }
  return null;
}

export async function generateUniqueAccountNumber14(): Promise<string> {
  const users = getUsersCollection();
  for (let attempt = 0; attempt < 20; attempt++) {
    let digits = '10';
    for (let i = 0; i < 12; i++) {
      digits += String(crypto.randomInt(0, 10));
    }
    const existing = await users.findOne({ accountNumber: digits }, { projection: { _id: 1 } });
    if (!existing) return digits;
  }
  throw new Error('Unable to allocate unique 14-digit account number.');
}

export async function ensureUserBankingFields(userDoc: UserDoc): Promise<{
  accountNumber: string;
  monthlyIncomePKR: number;
  membershipTier: MembershipTier;
  accountStatus: AccountStatus;
}> {
  // Administrators do not hold personal customer accounts or sub-accounts
  if (userDoc.role === 'admin') {
    return {
      accountNumber: '',
      monthlyIncomePKR: 0,
      membershipTier: 'Basic',
      accountStatus: userDoc.accountStatus || 'active',
    };
  }

  const hasAcc = typeof userDoc.accountNumber === 'string' && /^\d{14}$/.test(userDoc.accountNumber);
  const hasIncome = userDoc.monthlyIncomePKR !== undefined && userDoc.monthlyIncomePKR !== null;
  const hasTier = Boolean(userDoc.membershipTier);
  const hasStatus = Boolean(userDoc.accountStatus);

  const accountNumber = hasAcc ? userDoc.accountNumber! : await generateUniqueAccountNumber14();
  const monthlyIncomePKR = hasIncome ? fromBsonInt(userDoc.monthlyIncomePKR) : 0;
  const membershipTier: MembershipTier = hasTier
    ? userDoc.membershipTier!
    : computeMembershipTier(monthlyIncomePKR);
  const accountStatus: AccountStatus = hasStatus ? userDoc.accountStatus! : 'active';

  if (!hasAcc || !hasIncome || !hasTier || !hasStatus) {
    await getUsersCollection().updateOne(
      { _id: userDoc._id },
      {
        $set: {
          accountNumber,
          monthlyIncomePKR: toBsonInt(monthlyIncomePKR),
          membershipTier,
          accountStatus,
        },
      }
    );
  }

  return { accountNumber, monthlyIncomePKR, membershipTier, accountStatus };
}

export function serializeAuthenticatedUser(u: AuthenticatedUser) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    ...(u.role === 'admin'
      ? {
          adminRoleLabel: u.adminRoleLabel || 'Super Admin',
          adminScopes: u.adminScopes && u.adminScopes.length > 0 ? u.adminScopes : ALL_ADMIN_SCOPES,
        }
      : {}),
    accountNumber: u.accountNumber,
    monthlyIncomePKR: u.monthlyIncomePKR,
    membershipTier: u.membershipTier,
    subAccountLimit: u.subAccountLimit,
    accountStatus: u.accountStatus,
    ...(u.delegateSubAccountId ? { delegateSubAccountId: u.delegateSubAccountId } : {}),
    ...(u.delegateSubAccountName ? { delegateSubAccountName: u.delegateSubAccountName } : {}),
    totalBalance: u.totalBalance,
    unallocatedBalance: u.unallocatedBalance,
  };
}

export async function requireDatabase(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  await ensureMongoConnected();
  const status = getDbStatus();
  if (!status.connected) {
    res.status(503).json({
      error:
        status.error ||
        `Unable to reach MongoDB Atlas (${status.uriTarget}). Verify MONGODB_URI and Atlas Network Access.`,
      dbStatus: status,
    });
    return;
  }
  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload || !ObjectId.isValid(payload.sub)) {
    res.status(401).json({ error: 'Invalid or expired session token. Please sign in again.' });
    return;
  }

  try {
    if (payload.role === 'delegate') {
      if (!payload.delegateSubAccountId || !ObjectId.isValid(payload.delegateSubAccountId)) {
        res.status(401).json({ error: 'Invalid delegate session scope.' });
        return;
      }

      const subDoc = await getSubAccountsCollection().findOne({
        _id: new ObjectId(payload.delegateSubAccountId),
      });
      if (
        !subDoc ||
        !subDoc.delegate ||
        !subDoc.delegate.active ||
        subDoc.status === 'permanently_disabled'
      ) {
        res.status(401).json({ error: 'Delegate access is no longer active.' });
        return;
      }

      const ownerDoc = await getUsersCollection().findOne(
        { _id: subDoc.userId },
        { projection: { accountStatus: 1 } }
      );
      if (!ownerDoc || ownerDoc.accountStatus === 'disabled') {
        res.status(403).json({ error: 'Parent account is disabled.' });
        return;
      }

      req.user = {
        _id: subDoc.userId,
        id: subDoc.userId.toHexString(),
        name: subDoc.delegate.name,
        email: subDoc.delegate.email,
        role: 'delegate',
        accountNumber: subDoc.subAccountNumber,
        monthlyIncomePKR: 0,
        membershipTier: 'Basic',
        subAccountLimit: 0,
        accountStatus: 'active',
        delegateSubAccountId: subDoc._id!.toHexString(),
        delegateSubAccountName: subDoc.name,
        totalBalance: fromBsonInt(subDoc.balance),
        unallocatedBalance: 0,
        createdAt: subDoc.delegate.createdAt,
      };
      next();
      return;
    }

    const userDoc = await getUsersCollection().findOne({ _id: new ObjectId(payload.sub) });
    if (!userDoc || !userDoc._id) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }

    const banking = await ensureUserBankingFields(userDoc);
    if (banking.accountStatus === 'disabled') {
      res.status(403).json({ error: 'This customer account has been disabled.' });
      return;
    }

    const adminScopes: AdminScope[] =
      userDoc.role === 'admin'
        ? Array.isArray(userDoc.adminScopes) && userDoc.adminScopes.length > 0
          ? userDoc.adminScopes
          : ALL_ADMIN_SCOPES
        : [];

    req.user = {
      _id: userDoc._id,
      id: userDoc._id.toHexString(),
      name: userDoc.name,
      email: userDoc.email,
      role: userDoc.role,
      adminRoleLabel: userDoc.role === 'admin' ? userDoc.adminRoleLabel || 'Super Admin' : null,
      ...(userDoc.role === 'admin' ? { adminScopes } : {}),
      accountNumber: banking.accountNumber,
      monthlyIncomePKR: banking.monthlyIncomePKR,
      membershipTier: banking.membershipTier,
      subAccountLimit: userDoc.role === 'admin' ? 0 : getSubAccountLimit(banking.membershipTier),
      accountStatus: banking.accountStatus,
      totalBalance: userDoc.role === 'admin' ? 0 : fromBsonInt(userDoc.totalBalance),
      unallocatedBalance: userDoc.role === 'admin' ? 0 : fromBsonInt(userDoc.unallocatedBalance),
      createdAt: userDoc.createdAt,
    };
    next();
  } catch (err) {
    console.error('[Auth] Middleware lookup error:', err);
    res.status(500).json({ error: 'Authentication check failed.' });
  }
}

export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role === 'delegate') {
    res.status(403).json({
      error: 'Forbidden: Delegates only have access to their assigned sub-account.',
    });
    return;
  }
  if (req.user.role === 'admin') {
    res.status(403).json({
      error: 'Forbidden: Administrators do not hold personal customer accounts.',
    });
    return;
  }
  next();
}

export function requireCustomerOrDelegate(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role === 'admin') {
    res.status(403).json({
      error: 'Forbidden: Administrators use the Admin Portal rather than customer banking routes.',
    });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({
      error: 'Forbidden: Administrator role required for this operation.',
      requiredRole: 'admin',
      currentRole: req.user.role,
    });
    return;
  }
  next();
}

export function requireAdminScope(scope: AdminScope) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || req.user.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Administrator role required.' });
      return;
    }
    const scopes = req.user.adminScopes ?? [];
    if (!scopes.includes(scope)) {
      res.status(403).json({
        error: `Forbidden: Your admin role lacks "${scope}" permission scope.`,
        requiredScope: scope,
      });
      return;
    }
    next();
  };
}
