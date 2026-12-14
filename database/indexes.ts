import type { Db } from 'mongodb';
import type {
  AutomationRuleDoc,
  CardDoc,
  InvoiceDoc,
  ServiceRequestDoc,
  SubAccountDoc,
  SupportTicketDoc,
  TransactionDoc,
  UserDoc,
  VirtualAccountDoc,
} from './schemas.ts';

/**
 * Creates all required single-field and compound indexes for PocketWise Lite.
 */
export async function ensureIndexes(database: Db): Promise<void> {
  // 1. Users collection indexes
  const users = database.collection<UserDoc>('users');
  await users.createIndex({ email: 1 }, { unique: true, name: 'idx_users_email_unique' });
  await users.createIndex(
    { accountNumber: 1 },
    { unique: true, sparse: true, name: 'idx_users_accountNumber_unique' }
  );
  await users.createIndex({ role: 1 }, { name: 'idx_users_role' });

  // 2. Envelopes (virtual_accounts) collection indexes
  const accounts = database.collection<VirtualAccountDoc>('virtual_accounts');
  await accounts.createIndex({ userId: 1 }, { name: 'idx_accounts_userId' });
  await accounts.createIndex(
    { userId: 1, name: 1 },
    { unique: true, name: 'idx_accounts_userId_name_unique' }
  );

  // 3. Sub-accounts collection indexes (16-digit number + delegate email uniqueness)
  const subAccounts = database.collection<SubAccountDoc>('sub_accounts');
  await subAccounts.createIndex({ userId: 1 }, { name: 'idx_subAccounts_userId' });
  await subAccounts.createIndex(
    { subAccountNumber: 1 },
    { unique: true, name: 'idx_subAccounts_number_unique' }
  );
  await subAccounts.createIndex(
    { userId: 1, name: 1 },
    { unique: true, name: 'idx_subAccounts_userId_name_unique' }
  );
  await subAccounts.createIndex(
    { 'delegate.email': 1 },
    { unique: true, sparse: true, name: 'idx_subAccounts_delegateEmail_unique' }
  );

  // 4. Cards collection indexes
  const cards = database.collection<CardDoc>('cards');
  await cards.createIndex({ userId: 1, createdAt: -1 }, { name: 'idx_cards_userId_createdAt' });
  await cards.createIndex({ userId: 1, subAccountId: 1 }, { name: 'idx_cards_userId_subAccountId' });

  // 5. Automation rules collection indexes
  const rules = database.collection<AutomationRuleDoc>('automation_rules');
  await rules.createIndex({ userId: 1, kind: 1 }, { name: 'idx_rules_userId_kind' });
  await rules.createIndex(
    { userId: 1, senderAccountNumber: 1 },
    { name: 'idx_rules_userId_senderAccount' }
  );

  // 6. Service requests collection indexes
  const requests = database.collection<ServiceRequestDoc>('service_requests');
  await requests.createIndex({ status: 1, createdAt: -1 }, { name: 'idx_requests_status_createdAt' });
  await requests.createIndex({ userId: 1, createdAt: -1 }, { name: 'idx_requests_userId_createdAt' });

  // 7. Invoices collection indexes
  const invoices = database.collection<InvoiceDoc>('invoices');
  await invoices.createIndex(
    { invoiceNumber: 1 },
    { unique: true, name: 'idx_invoices_number_unique' }
  );
  await invoices.createIndex({ issuerUserId: 1, createdAt: -1 }, { name: 'idx_invoices_issuer_createdAt' });
  await invoices.createIndex({ recipientUserId: 1, createdAt: -1 }, { name: 'idx_invoices_recipientUser_createdAt' });
  await invoices.createIndex({ recipientEmail: 1, createdAt: -1 }, { name: 'idx_invoices_recipientEmail_createdAt' });
  await invoices.createIndex(
    { recipientAccountNumber: 1, createdAt: -1 },
    { name: 'idx_invoices_recipientAccount_createdAt' }
  );

  // 8. Support tickets collection indexes
  const tickets = database.collection<SupportTicketDoc>('support_tickets');
  await tickets.createIndex(
    { ticketNumber: 1 },
    { unique: true, name: 'idx_tickets_number_unique' }
  );
  await tickets.createIndex({ userId: 1, createdAt: -1 }, { name: 'idx_tickets_userId_createdAt' });
  await tickets.createIndex({ status: 1, createdAt: -1 }, { name: 'idx_tickets_status_createdAt' });

  // 9. Transactions collection indexes
  const transactions = database.collection<TransactionDoc>('transactions');
  await transactions.createIndex({ userId: 1 }, { name: 'idx_tx_userId' });
  await transactions.createIndex(
    { userId: 1, createdAt: -1 },
    { name: 'idx_tx_userId_createdAt_desc' }
  );
  await transactions.createIndex(
    { userId: 1, type: 1, categoryName: 1 },
    { name: 'idx_tx_userId_type_category' }
  );
  await transactions.createIndex(
    { userId: 1, fromAccountId: 1, createdAt: -1 },
    { name: 'idx_tx_userId_fromAccount_createdAt' }
  );
  await transactions.createIndex(
    { userId: 1, toAccountId: 1, createdAt: -1 },
    { name: 'idx_tx_userId_toAccount_createdAt' }
  );
  await transactions.createIndex(
    { subAccountId: 1, createdAt: -1 },
    { name: 'idx_tx_subAccountId_createdAt' }
  );
}
