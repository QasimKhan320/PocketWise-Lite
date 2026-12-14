import { Int32, Long, ObjectId } from 'mongodb';
import type { Db } from 'mongodb';

/**
 * PocketWise Lite — Database Document Types, Membership Helpers,
 * Admin Scopes, BSON Integer Helpers & Strict JSON Schema Validation
 */

export type UserRole = 'user' | 'admin' | 'delegate';
export type AdminScope = 'approvals' | 'customers' | 'complaints' | 'team' | 'diagnostics';

export const ALL_ADMIN_SCOPES: AdminScope[] = [
  'approvals',
  'customers',
  'complaints',
  'team',
  'diagnostics',
];

export const ADMIN_ROLE_PRESETS: Record<string, AdminScope[]> = {
  'Super Admin': ['approvals', 'customers', 'complaints', 'team', 'diagnostics'],
  'Operations Admin': ['approvals', 'customers', 'complaints'],
  'Support & Complaints Admin': ['complaints', 'customers'],
  'Compliance Auditor': ['customers', 'approvals', 'diagnostics'],
};

export type MembershipTier = 'Basic' | 'Classic/Gold' | 'Platinum' | 'Private';
export type AccountStatus = 'active' | 'pending_disable' | 'disabled';
export type SubAccountStatus =
  | 'active'
  | 'temporarily_disabled'
  | 'pending_permanent_disable'
  | 'permanently_disabled';
export type CardStatus =
  | 'active'
  | 'temporarily_disabled'
  | 'pending_permanent_disable'
  | 'permanently_disabled';
export type ServiceRequestType =
  | 'membership_upgrade'
  | 'disable_main_account'
  | 'disable_sub_account'
  | 'disable_card';

export const MEMBERSHIP_SUB_ACCOUNT_LIMITS: Record<MembershipTier, number> = {
  Basic: 1,
  'Classic/Gold': 3,
  Platinum: 6,
  Private: 10,
};

export const MEMBERSHIP_TIER_ORDER: MembershipTier[] = [
  'Basic',
  'Classic/Gold',
  'Platinum',
  'Private',
];

export function computeMembershipTier(monthlyIncomePKR: number): MembershipTier {
  if (monthlyIncomePKR > 350_000) return 'Private';
  if (monthlyIncomePKR > 180_000) return 'Platinum';
  if (monthlyIncomePKR > 80_000) return 'Classic/Gold';
  return 'Basic';
}

export function getSubAccountLimit(tier: MembershipTier): number {
  return MEMBERSHIP_SUB_ACCOUNT_LIMITS[tier] ?? 1;
}

export interface UserDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: 'user' | 'admin';
  adminRoleLabel?: string | null;
  adminScopes?: AdminScope[];
  accountNumber?: string;
  monthlyIncomePKR?: number | Int32 | Long;
  membershipTier?: MembershipTier;
  accountStatus?: AccountStatus;
  totalBalance: number | Int32 | Long;
  unallocatedBalance: number | Int32 | Long;
  createdAt: Date;
}

export interface VirtualAccountDoc {
  _id?: ObjectId;
  userId: ObjectId;
  name: string;
  balance: number | Int32 | Long;
  isDefault: boolean;
  createdAt: Date;
}

export interface SubAccountDelegateInfo {
  name: string;
  email: string;
  passwordHash: string;
  active: boolean;
  createdAt: Date;
}

export interface SubAccountDoc {
  _id?: ObjectId;
  userId: ObjectId;
  name: string;
  subAccountNumber: string; // 16 digits: owner's first 12 digits + 4 unique digits
  balance: number | Int32 | Long;
  status: SubAccountStatus;
  delegate?: SubAccountDelegateInfo | null;
  createdAt: Date;
}

export interface CardDoc {
  _id?: ObjectId;
  userId: ObjectId;
  scopeType: 'main' | 'sub_account';
  subAccountId: ObjectId | null;
  cardholderName: string;
  brand: 'Visa' | 'Mastercard';
  maskedNumber: string;
  last4: string;
  expiry: string;
  status: CardStatus;
  createdAt: Date;
}

export interface AutomationRuleDoc {
  _id?: ObjectId;
  userId: ObjectId;
  kind: 'income_route' | 'scheduled_transfer';
  label: string;
  senderAccountNumber: string | null;
  recipientAccountNumber?: string | null;
  recipientScope?: 'main' | 'sub_account' | null;
  scheduleDay: number | Int32 | null;
  nextRunAt: Date | null;
  targetKind: 'sub_account' | 'envelope' | 'external_account';
  targetId: ObjectId | null;
  targetName: string;
  amount: number | Int32 | Long | null;
  active: boolean;
  lastRunAt: Date | null;
  createdAt: Date;
}

export interface ServiceRequestDoc {
  _id?: ObjectId;
  userId: ObjectId;
  userEmail: string;
  userName: string;
  requestType: ServiceRequestType;
  targetId: ObjectId | null;
  targetLabel: string | null;
  requestedTier: MembershipTier | null;
  proposedMonthlyIncomePKR: number | Int32 | Long | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled';

export interface InvoiceLineItemDoc {
  description: string;
  quantity: number | Int32;
  unitPricePKR: number | Int32 | Long;
}

export interface InvoiceDoc {
  _id?: ObjectId;
  invoiceNumber: string;
  issuerUserId: ObjectId;
  issuerName: string;
  issuerEmail: string;
  issuerAccountNumber: string;
  recipientName: string;
  recipientEmail: string | null;
  recipientAccountNumber: string | null;
  recipientUserId: ObjectId | null;
  items: InvoiceLineItemDoc[];
  totalAmount: number | Int32 | Long;
  note: string;
  dueDate: Date;
  status: InvoiceStatus;
  paidByUserId: ObjectId | null;
  paidSourceLabel: string | null;
  paidAt: Date | null;
  createdAt: Date;
}

export type SupportTicketKind = 'feedback' | 'complaint';
export type SupportTicketStatus = 'open' | 'in_review' | 'resolved' | 'closed';

export interface SupportTicketDoc {
  _id?: ObjectId;
  ticketNumber: string;
  userId: ObjectId;
  userName: string;
  userEmail: string;
  accountNumber: string;
  kind: SupportTicketKind;
  category: string;
  priority: 'normal' | 'high';
  subject: string;
  message: string;
  referenceNumber: string | null;
  status: SupportTicketStatus;
  adminReply: string | null;
  resolvedByAdminName: string | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

export type TransactionType =
  | 'income'
  | 'expense'
  | 'allocation'
  | 'transfer'
  | 'reclaim'
  | 'payment';

export interface TransactionDoc {
  _id?: ObjectId;
  userId: ObjectId;
  type: TransactionType;
  amount: number | Int32 | Long;
  fromAccountId: ObjectId | null;
  toAccountId: ObjectId | null;
  subAccountId?: ObjectId | null;
  senderAccountNumber?: string | null;
  fromAccountName: string | null;
  toAccountName: string | null;
  categoryName: string;
  description: string;
  isBulkSeed: boolean;
  createdAt: Date;
}

export interface SystemLockDoc {
  _id: string;
  claimedByUserId: ObjectId;
  claimedAt: Date;
}

export function toBsonInt(value: number): Int32 | Long {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Invalid integer PKR value: ${value}`);
  }
  if (value >= -2147483648 && value <= 2147483647) {
    return new Int32(value);
  }
  return Long.fromNumber(value);
}

export function fromBsonInt(value: unknown): number {
  if (typeof value === 'number') return Math.trunc(value);
  if (
    value &&
    typeof value === 'object' &&
    'toNumber' in value &&
    typeof (value as Long).toNumber === 'function'
  ) {
    return (value as Long).toNumber();
  }
  if (value && typeof value === 'object' && 'valueOf' in value) {
    return Number((value as Int32).valueOf());
  }
  return 0;
}

export const COLLECTION_VALIDATORS: Record<string, Record<string, unknown>> = {
  users: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'name',
        'email',
        'passwordHash',
        'role',
        'totalBalance',
        'unallocatedBalance',
        'createdAt',
      ],
      additionalProperties: true,
      properties: {
        name: { bsonType: 'string', minLength: 1, maxLength: 120 },
        email: { bsonType: 'string', minLength: 3, maxLength: 254 },
        passwordHash: { bsonType: 'string', minLength: 10, maxLength: 512 },
        role: { enum: ['user', 'admin'] },
        adminRoleLabel: { bsonType: ['string', 'null'] },
        adminScopes: { bsonType: 'array' },
        accountNumber: { bsonType: 'string', minLength: 14, maxLength: 14 },
        monthlyIncomePKR: { bsonType: ['int', 'long'], minimum: 0, maximum: 100000000000 },
        membershipTier: { enum: ['Basic', 'Classic/Gold', 'Platinum', 'Private'] },
        accountStatus: { enum: ['active', 'pending_disable', 'disabled'] },
        totalBalance: { bsonType: ['int', 'long'], minimum: 0, maximum: 100000000000 },
        unallocatedBalance: { bsonType: ['int', 'long'], minimum: 0, maximum: 100000000000 },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  virtual_accounts: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'name', 'balance', 'isDefault', 'createdAt'],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        name: { bsonType: 'string', minLength: 1, maxLength: 60 },
        balance: { bsonType: ['int', 'long'], minimum: 0, maximum: 100000000000 },
        isDefault: { bsonType: 'bool' },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  sub_accounts: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'name', 'subAccountNumber', 'balance', 'status', 'createdAt'],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        name: { bsonType: 'string', minLength: 1, maxLength: 60 },
        subAccountNumber: { bsonType: 'string', minLength: 16, maxLength: 16 },
        balance: { bsonType: ['int', 'long'], minimum: 0, maximum: 100000000000 },
        status: {
          enum: [
            'active',
            'temporarily_disabled',
            'pending_permanent_disable',
            'permanently_disabled',
          ],
        },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  cards: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'userId',
        'scopeType',
        'cardholderName',
        'brand',
        'maskedNumber',
        'last4',
        'expiry',
        'status',
        'createdAt',
      ],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        scopeType: { enum: ['main', 'sub_account'] },
        subAccountId: { bsonType: ['objectId', 'null'] },
        cardholderName: { bsonType: 'string', minLength: 1, maxLength: 80 },
        brand: { enum: ['Visa', 'Mastercard'] },
        maskedNumber: { bsonType: 'string', minLength: 12, maxLength: 32 },
        last4: { bsonType: 'string', minLength: 4, maxLength: 4 },
        expiry: { bsonType: 'string', minLength: 5, maxLength: 5 },
        status: {
          enum: [
            'active',
            'temporarily_disabled',
            'pending_permanent_disable',
            'permanently_disabled',
          ],
        },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  automation_rules: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'kind', 'label', 'targetKind', 'targetName', 'active', 'createdAt'],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        kind: { enum: ['income_route', 'scheduled_transfer'] },
        label: { bsonType: 'string', minLength: 1, maxLength: 100 },
        senderAccountNumber: { bsonType: ['string', 'null'] },
        recipientAccountNumber: { bsonType: ['string', 'null'] },
        recipientScope: { enum: ['main', 'sub_account', null] },
        scheduleDay: { bsonType: ['int', 'null'], minimum: 1, maximum: 28 },
        nextRunAt: { bsonType: ['date', 'null'] },
        targetKind: { enum: ['sub_account', 'envelope', 'external_account'] },
        targetId: { bsonType: ['objectId', 'null'] },
        targetName: { bsonType: 'string', minLength: 1, maxLength: 120 },
        amount: { bsonType: ['int', 'long', 'null'] },
        active: { bsonType: 'bool' },
        lastRunAt: { bsonType: ['date', 'null'] },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  service_requests: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'userEmail', 'userName', 'requestType', 'reason', 'status', 'createdAt'],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        userEmail: { bsonType: 'string', minLength: 3, maxLength: 254 },
        userName: { bsonType: 'string', minLength: 1, maxLength: 120 },
        requestType: {
          enum: [
            'membership_upgrade',
            'disable_main_account',
            'disable_sub_account',
            'disable_card',
          ],
        },
        targetId: { bsonType: ['objectId', 'null'] },
        targetLabel: { bsonType: ['string', 'null'] },
        requestedTier: { enum: ['Basic', 'Classic/Gold', 'Platinum', 'Private', null] },
        proposedMonthlyIncomePKR: { bsonType: ['int', 'long', 'null'] },
        reason: { bsonType: 'string', minLength: 1, maxLength: 300 },
        status: { enum: ['pending', 'approved', 'rejected'] },
        adminNote: { bsonType: ['string', 'null'] },
        createdAt: { bsonType: 'date' },
        resolvedAt: { bsonType: ['date', 'null'] },
      },
    },
  },
  invoices: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'invoiceNumber',
        'issuerUserId',
        'issuerName',
        'issuerEmail',
        'issuerAccountNumber',
        'recipientName',
        'items',
        'totalAmount',
        'dueDate',
        'status',
        'createdAt',
      ],
      additionalProperties: true,
      properties: {
        invoiceNumber: { bsonType: 'string', minLength: 4, maxLength: 32 },
        issuerUserId: { bsonType: 'objectId' },
        issuerName: { bsonType: 'string', minLength: 1, maxLength: 120 },
        issuerEmail: { bsonType: 'string', minLength: 3, maxLength: 254 },
        issuerAccountNumber: { bsonType: 'string', minLength: 14, maxLength: 16 },
        recipientName: { bsonType: 'string', minLength: 1, maxLength: 120 },
        recipientEmail: { bsonType: ['string', 'null'] },
        recipientAccountNumber: { bsonType: ['string', 'null'] },
        recipientUserId: { bsonType: ['objectId', 'null'] },
        items: { bsonType: 'array', minItems: 1, maxItems: 25 },
        totalAmount: { bsonType: ['int', 'long'], minimum: 1, maximum: 100000000000 },
        note: { bsonType: 'string', maxLength: 400 },
        dueDate: { bsonType: 'date' },
        status: { enum: ['draft', 'sent', 'paid', 'overdue', 'cancelled'] },
        paidByUserId: { bsonType: ['objectId', 'null'] },
        paidSourceLabel: { bsonType: ['string', 'null'] },
        paidAt: { bsonType: ['date', 'null'] },
        createdAt: { bsonType: 'date' },
      },
    },
  },
  support_tickets: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'ticketNumber',
        'userId',
        'userName',
        'userEmail',
        'accountNumber',
        'kind',
        'category',
        'priority',
        'subject',
        'message',
        'status',
        'createdAt',
        'updatedAt',
      ],
      additionalProperties: true,
      properties: {
        ticketNumber: { bsonType: 'string', minLength: 4, maxLength: 32 },
        userId: { bsonType: 'objectId' },
        userName: { bsonType: 'string', minLength: 1, maxLength: 120 },
        userEmail: { bsonType: 'string', minLength: 3, maxLength: 254 },
        accountNumber: { bsonType: 'string', minLength: 4, maxLength: 32 },
        kind: { enum: ['feedback', 'complaint'] },
        category: { bsonType: 'string', minLength: 1, maxLength: 80 },
        priority: { enum: ['normal', 'high'] },
        subject: { bsonType: 'string', minLength: 2, maxLength: 140 },
        message: { bsonType: 'string', minLength: 5, maxLength: 1500 },
        referenceNumber: { bsonType: ['string', 'null'] },
        status: { enum: ['open', 'in_review', 'resolved', 'closed'] },
        adminReply: { bsonType: ['string', 'null'] },
        assignedScope: { bsonType: ['string', 'null'] },
        resolvedByAdminName: { bsonType: ['string', 'null'] },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
        resolvedAt: { bsonType: ['date', 'null'] },
      },
    },
  },
  transactions: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'type', 'amount', 'categoryName', 'description', 'isBulkSeed', 'createdAt'],
      additionalProperties: true,
      properties: {
        userId: { bsonType: 'objectId' },
        type: { enum: ['income', 'expense', 'allocation', 'transfer', 'reclaim', 'payment'] },
        amount: { bsonType: ['int', 'long'], minimum: 1, maximum: 100000000000 },
        fromAccountId: { bsonType: ['objectId', 'null'] },
        toAccountId: { bsonType: ['objectId', 'null'] },
        subAccountId: { bsonType: ['objectId', 'null'] },
        senderAccountNumber: { bsonType: ['string', 'null'] },
        fromAccountName: { bsonType: ['string', 'null'] },
        toAccountName: { bsonType: ['string', 'null'] },
        categoryName: { bsonType: 'string', minLength: 1, maxLength: 80 },
        description: { bsonType: 'string', minLength: 0, maxLength: 240 },
        isBulkSeed: { bsonType: 'bool' },
        createdAt: { bsonType: 'date' },
      },
    },
  },
};

export async function ensureSchemas(database: Db): Promise<void> {
  const existingCollections = await database.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existingCollections.map((c) => c.name));

  for (const [name, validator] of Object.entries(COLLECTION_VALIDATORS)) {
    if (!existingNames.has(name)) {
      await database.createCollection(name, {
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      });
    } else {
      await database.command({
        collMod: name,
        validator,
        validationLevel: 'strict',
        validationAction: 'error',
      });
    }
  }
}
