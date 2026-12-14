export type UserRole = 'user' | 'admin' | 'delegate';
export type AdminScope = 'approvals' | 'customers' | 'complaints' | 'team' | 'diagnostics';

export const ADMIN_SCOPE_META: Array<{ id: AdminScope; label: string; description: string }> = [
  { id: 'approvals', label: 'Approvals Queue', description: 'Approve/reject tier upgrades & disable requests' },
  { id: 'customers', label: 'Customer Governance', description: 'View customers, sub-accounts, cards & freeze controls' },
  { id: 'complaints', label: 'Feedback & Complaints', description: 'Respond to and resolve customer tickets' },
  { id: 'team', label: 'Admin Team & Scopes', description: 'Create admins and configure module permissions' },
  { id: 'diagnostics', label: 'Database Inspector', description: 'MongoDB schema, indexes, explain & stress checks' },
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

export type DashboardPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  adminRoleLabel?: string;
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
  createdAt?: string;
  activeSubAccountsCount?: number;
}

export interface DbStatus {
  connected: boolean;
  uriTarget: string;
  dbName: string;
  schemaInitialized: boolean;
  supportsTransactions: boolean;
  topologyType: string;
  error: string | null;
}

export interface HealthResponse {
  status: 'ok' | 'awaiting_database';
  db: DbStatus;
}

export interface SetupStatus {
  hasAdmin: boolean;
  passcodeConfigured: boolean;
}

export interface VirtualAccount {
  id: string;
  name: string;
  balance: number;
  isDefault: boolean;
  createdAt: string;
}

export interface SubAccountDelegate {
  name: string;
  email: string;
  active: boolean;
  createdAt: string;
}

export interface SubAccountItem {
  id: string;
  name: string;
  subAccountNumber: string;
  balance: number;
  status: SubAccountStatus;
  delegate: SubAccountDelegate | null;
  totalIncome: number;
  totalSpending: number;
  createdAt: string;
}

export interface CardItem {
  id: string;
  scopeType: 'main' | 'sub_account';
  subAccountId: string | null;
  accountLabel: string;
  cardholderName: string;
  brand: 'Visa' | 'Mastercard';
  maskedNumber: string;
  last4: string;
  expiry: string;
  status: CardStatus;
  createdAt: string;
}

export interface AutomationRuleItem {
  id: string;
  kind: 'income_route' | 'scheduled_transfer';
  label: string;
  senderAccountNumber: string | null;
  recipientAccountNumber: string | null;
  recipientScope: 'main' | 'sub_account' | null;
  scheduleDay: number | null;
  nextRunAt: string | null;
  targetKind: 'sub_account' | 'envelope' | 'external_account';
  targetId: string;
  targetName: string;
  amount: number | null;
  active: boolean;
  lastRunAt: string | null;
  createdAt: string;
}

export interface AccountLookupResult {
  found: boolean;
  accountNumber: string;
  accountType: 'main' | 'sub_account';
  recipientName: string;
  subAccountName: string | null;
  status: string;
  isOwnAccount: boolean;
}

export interface ServiceRequestItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  requestType: ServiceRequestType;
  targetId: string | null;
  targetLabel: string | null;
  requestedTier: MembershipTier | null;
  proposedMonthlyIncomePKR: number | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled';

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPricePKR: number;
}

export interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  issuerUserId: string;
  issuerName: string;
  issuerEmail: string;
  issuerAccountNumber: string;
  recipientName: string;
  recipientEmail: string | null;
  recipientAccountNumber: string | null;
  recipientUserId: string | null;
  items: InvoiceLineItem[];
  totalAmount: number;
  note: string;
  dueDate: string;
  status: InvoiceStatus;
  paidSourceLabel: string | null;
  paidAt: string | null;
  createdAt: string;
}

export type SupportTicketKind = 'feedback' | 'complaint';
export type SupportTicketStatus = 'open' | 'in_review' | 'resolved' | 'closed';

export interface SupportTicketItem {
  id: string;
  ticketNumber: string;
  userId?: string;
  userName?: string;
  userEmail?: string;
  accountNumber?: string;
  kind: SupportTicketKind;
  category: string;
  priority: 'normal' | 'high';
  subject: string;
  message: string;
  referenceNumber: string | null;
  status: SupportTicketStatus;
  adminReply: string | null;
  resolvedByAdminName: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export type TransactionType =
  | 'income'
  | 'expense'
  | 'allocation'
  | 'transfer'
  | 'reclaim'
  | 'payment';

export interface TransactionItem {
  id: string;
  type: TransactionType;
  amount: number;
  fromAccountId: string | null;
  toAccountId: string | null;
  subAccountId?: string | null;
  senderAccountNumber?: string | null;
  fromAccountName: string | null;
  toAccountName: string | null;
  categoryName: string;
  description: string;
  isBulkSeed: boolean;
  createdAt: string;
}

export interface DashboardSummary {
  totalIncome: number;
  incomeCount: number;
  incomeDeltaPct: number | null;
  totalExpense: number;
  expenseCount: number;
  expenseDeltaPct: number | null;
}

export interface BalanceSeriesPoint {
  label: string;
  timestamp: string;
  balance: number;
  income: number;
  spending: number;
  delta: number;
  txType: 'baseline' | 'income' | 'expense';
  description: string;
}

export interface DashboardData {
  period: DashboardPeriod;
  periodMetrics: {
    income: number;
    incomeCount: number;
    spending: number;
    spendingCount: number;
    net: number;
  };
  balances: {
    totalBalance: number;
    unallocatedBalance: number;
    allocatedBalance: number;
    envelopesBalance: number;
    subAccountsBalance: number;
    subAccountsCount: number;
    invariantValid: boolean;
  };
  summary: DashboardSummary;
  balanceSeries: BalanceSeriesPoint[];
  accounts: VirtualAccount[];
  recentTransactions: TransactionItem[];
}

export interface PaginatedTransactionsResponse {
  items: TransactionItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  queryDurationMs: number;
}

export interface SpendingReportCategory {
  category: string;
  totalSpent: number;
  transactionCount: number;
  avgSpend: number;
  maxSpend: number;
  currentAccountBalance: number | null;
  accountActive: boolean;
  lastTransactionAt: string | null;
}

export interface SpendingReportResponse {
  filters?: {
    range: '7d' | '30d' | '90d' | '1y' | 'all';
    scope: 'all' | 'main' | 'sub_accounts' | 'envelopes';
    txType: 'expenses' | 'income' | 'all';
  };
  categories: SpendingReportCategory[];
  grandTotalSpent: number;
  totalIncome?: number;
  totalSpending?: number;
  summaryByType: Array<{
    type: string;
    totalAmount: number;
    count: number;
  }>;
  cashflowSeries?: Array<{
    label: string;
    income: number;
    spending: number;
  }>;
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  accountNumber: string | null;
  membershipTier: MembershipTier;
  accountStatus: AccountStatus;
  totalBalance: number;
  unallocatedBalance: number;
  createdAt: string;
}

export interface AdminOverviewResponse {
  myRoleLabel: string;
  myScopes: AdminScope[];
  stats: {
    usersCount: number;
    adminsCount: number;
    subAccountsCount: number;
    cardsCount: number;
    accountsCount: number;
    transactionsCount: number;
    pendingRequestsCount: number;
    openTicketsCount: number;
  };
  users: AdminUserSummary[];
}

export interface AdminCustomerSummary {
  id: string;
  name: string;
  email: string;
  accountNumber: string;
  monthlyIncomePKR: number;
  membershipTier: MembershipTier;
  accountStatus: AccountStatus;
  totalBalance: number;
  unallocatedBalance: number;
  subAccountsCount: number;
  cardsCount: number;
  createdAt: string;
}

export interface AdminSubAccountSummary {
  id: string;
  userId: string;
  ownerName: string;
  name: string;
  subAccountNumber: string;
  balance: number;
  status: SubAccountStatus;
  delegateEmail: string | null;
  createdAt: string;
}

export interface AdminCardSummary {
  id: string;
  userId: string;
  ownerName: string;
  scopeType: 'main' | 'sub_account';
  cardholderName: string;
  brand: 'Visa' | 'Mastercard';
  maskedNumber: string;
  expiry: string;
  status: CardStatus;
  createdAt: string;
}

export interface AdminTeamMember {
  id: string;
  name: string;
  email: string;
  adminRoleLabel: string;
  adminScopes: AdminScope[];
  accountStatus: AccountStatus;
  createdAt: string;
}

export interface ExplainSummary {
  executionTimeMillis: number;
  nReturned: number;
  totalKeysExamined: number;
  totalDocsExamined: number;
  winningPlanStage: string;
  leafScanStage: string;
  indexUsed: string | null;
}
