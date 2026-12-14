import { MongoClient } from 'mongodb';
import type { ClientSession, Collection, Db } from 'mongodb';
import { ensureIndexes } from './indexes.ts';
import { ensureSchemas } from './schemas.ts';
import type {
  AutomationRuleDoc,
  CardDoc,
  InvoiceDoc,
  ServiceRequestDoc,
  SubAccountDoc,
  SupportTicketDoc,
  SystemLockDoc,
  TransactionDoc,
  UserDoc,
  VirtualAccountDoc,
} from './schemas.ts';

/**
 * PocketWise Lite — MongoDB Atlas Connection Manager
 *
 * Requires `MONGODB_URI` pointing to a MongoDB Atlas deployment (e.g. `mongodb+srv://...`).
 * Local MongoDB fallbacks (`localhost` / `127.0.0.1`) are intentionally unsupported.
 * Automatically detects whether the connected Atlas deployment supports multi-document
 * ACID sessions (replica set / sharded cluster), enforces strict JSON Schema validation,
 * and ensures all required single-field, compound, and unique indexes exist.
 */

export const DEFAULT_MONGODB_DB_NAME = 'pocketwise_lite';
const UNCONFIGURED_URI_LABEL = 'Not configured (MONGODB_URI required)';
const LOCAL_HOST_PATTERN = /(^|@|,|\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/|$|\?|,)/i;

let client: MongoClient | null = null;
let db: Db | null = null;
let lastConnectionError: string | null = null;
let schemaInitialized = false;
let supportsTransactions = false;
let topologyType: 'replicaSet' | 'standalone' | 'sharded' | 'unknown' = 'unknown';
let connectingPromise: Promise<Db | null> | null = null;
let lastAttemptAt = 0;

export interface DbStatus {
  connected: boolean;
  uriTarget: string;
  dbName: string;
  schemaInitialized: boolean;
  supportsTransactions: boolean;
  topologyType: string;
  error: string | null;
}

export interface AtlasUriValidationResult {
  valid: boolean;
  uri: string | null;
  error: string | null;
}

function readCleanEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  return (env[name] || '').trim().replace(/^["']|["']$/g, '').trim();
}

export function getConfiguredMongoUri(env: NodeJS.ProcessEnv = process.env): string | null {
  const envUri = readCleanEnv('MONGODB_URI', env);
  return envUri.length > 0 ? envUri : null;
}

export function getConfiguredDbName(env: NodeJS.ProcessEnv = process.env): string {
  return readCleanEnv('MONGODB_DB_NAME', env) || DEFAULT_MONGODB_DB_NAME;
}

export function validateAtlasUri(rawUri: string | null): AtlasUriValidationResult {
  if (!rawUri) {
    return {
      valid: false,
      uri: null,
      error:
        'MONGODB_URI is not configured. Set MONGODB_URI to your MongoDB Atlas connection string (mongodb+srv://...) in your environment or Settings > Secrets.',
    };
  }

  if (!/^mongodb(\+srv)?:\/\//i.test(rawUri)) {
    return {
      valid: false,
      uri: null,
      error:
        'Invalid MONGODB_URI format. Provide a valid MongoDB Atlas connection string starting with mongodb+srv:// (or mongodb:// for an Atlas seed list).',
    };
  }

  if (LOCAL_HOST_PATTERN.test(rawUri)) {
    return {
      valid: false,
      uri: null,
      error:
        'Local MongoDB targets (localhost / 127.0.0.1) are not supported. Configure MONGODB_URI with a MongoDB Atlas cluster URI (mongodb+srv://...).',
    };
  }

  return { valid: true, uri: rawUri, error: null };
}

export function maskUriForDisplay(uri: string | null): string {
  if (!uri) {
    return UNCONFIGURED_URI_LABEL;
  }
  try {
    const withoutCreds = uri.replace(/\/\/[^/@]+@/, '//***@');
    return withoutCreds.split('?')[0];
  } catch {
    return UNCONFIGURED_URI_LABEL;
  }
}

export function getDbStatus(): DbStatus {
  const uri = getConfiguredMongoUri();
  const dbName = getConfiguredDbName();
  const validation = validateAtlasUri(uri);
  return {
    connected: Boolean(db),
    uriTarget: maskUriForDisplay(uri),
    dbName,
    schemaInitialized,
    supportsTransactions,
    topologyType,
    error: lastConnectionError ?? (db ? null : validation.error),
  };
}

export function isTransactionsSupported(): boolean {
  return supportsTransactions;
}

export function formatMongoConnectionError(rawMessage: string): string {
  const trimmed = rawMessage.trim();
  if (
    trimmed.includes('tlsv1 alert internal error') ||
    trimmed.includes('SSL alert number 80')
  ) {
    return `${trimmed} — MongoDB Atlas rejected the TLS handshake (SSL Alert 80). In MongoDB Atlas, go to Security -> Network Access, ensure your IP or 0.0.0.0/0 is active, verify the cluster is not paused, wait ~30 seconds, and retry.`;
  }
  if (
    /authentication failed|bad auth|auth failed/i.test(trimmed)
  ) {
    return `${trimmed} — MongoDB Atlas authentication failed. Verify the database username, password (URL-encoded if it contains special characters), and Database Access permissions in MongoDB Atlas.`;
  }
  if (
    /ENOTFOUND|querySrv|ECONNREFUSED|Server selection timed out/i.test(trimmed)
  ) {
    return `${trimmed} — Unable to reach MongoDB Atlas. Confirm your MONGODB_URI hostname, verify the Atlas cluster is active, and check Security -> Network Access.`;
  }
  return trimmed;
}

/**
 * Connects to MongoDB Atlas using `MONGODB_URI`, detects cluster topology/transaction
 * support, enforces JSON Schema validation, and creates single-field/compound/unique indexes.
 */
export async function connectToMongo(): Promise<Db | null> {
  if (db) {
    return db;
  }
  if (connectingPromise) {
    return connectingPromise;
  }

  const rawUri = getConfiguredMongoUri();
  const validation = validateAtlasUri(rawUri);
  const dbName = getConfiguredDbName();

  if (!validation.valid || !validation.uri) {
    lastAttemptAt = Date.now();
    lastConnectionError = validation.error;
    db = null;
    client = null;
    schemaInitialized = false;
    supportsTransactions = false;
    topologyType = 'unknown';
    console.error('[MongoDB Atlas] Configuration error:', validation.error);
    return null;
  }

  const uri = validation.uri;

  const attemptConnect = async (useIpv4Only: boolean): Promise<Db> => {
    const nextClient = new MongoClient(uri, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 8000,
      ...(useIpv4Only ? { family: 4, autoSelectFamily: false } : {}),
    });

    try {
      await nextClient.connect();
      const database = nextClient.db(dbName);
      await database.command({ ping: 1 });

      // Detect whether multi-document MongoDB sessions/transactions are supported
      try {
        const hello = await database.admin().command({ hello: 1 });
        if (hello.setName) {
          supportsTransactions = true;
          topologyType = 'replicaSet';
        } else if (hello.msg === 'isdbgrid') {
          supportsTransactions = true;
          topologyType = 'sharded';
        } else {
          supportsTransactions = false;
          topologyType = 'standalone';
        }
      } catch {
        supportsTransactions = false;
        topologyType = 'unknown';
      }

      await ensureSchemas(database);
      await ensureIndexes(database);
      schemaInitialized = true;

      client = nextClient;
      db = database;
      return database;
    } catch (err) {
      await nextClient.close().catch(() => {});
      throw err;
    }
  };

  lastAttemptAt = Date.now();
  connectingPromise = (async () => {
    try {
      await attemptConnect(false);
      lastConnectionError = null;
      console.log(
        `[MongoDB Atlas] Connected to "${dbName}" (${topologyType}, tx=${supportsTransactions}) at ${maskUriForDisplay(uri)}`
      );
      return db;
    } catch (firstErr) {
      try {
        await attemptConnect(true);
        lastConnectionError = null;
        console.log(
          `[MongoDB Atlas] Connected to "${dbName}" via IPv4 (${topologyType}, tx=${supportsTransactions})`
        );
        return db;
      } catch (secondErr) {
        const rawMessage =
          secondErr instanceof Error
            ? secondErr.message
            : firstErr instanceof Error
              ? firstErr.message
              : 'Unknown MongoDB Atlas connection error';
        lastConnectionError = formatMongoConnectionError(rawMessage);
        db = null;
        client = null;
        schemaInitialized = false;
        supportsTransactions = false;
        topologyType = 'unknown';
        console.error('[MongoDB Atlas] Connection failed:', lastConnectionError);
        return null;
      }
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}

export async function ensureMongoConnected(): Promise<boolean> {
  if (db) return true;
  if (Date.now() - lastAttemptAt < 4000 && !connectingPromise) {
    return false;
  }
  const connectedDb = await connectToMongo();
  return Boolean(connectedDb);
}

/**
 * Executes a multi-document operation inside a MongoDB ClientSession transaction
 * when connected to a transaction-capable Atlas deployment (replica set or sharded cluster),
 * or falls back to sequential operations with single-document atomic conditional guards
 * when transactions are not supported by the current deployment.
 */
export async function runInTransaction<T>(
  work: (session?: ClientSession) => Promise<T>
): Promise<T> {
  if (!supportsTransactions) {
    return work(undefined);
  }

  const session = getMongoClient().startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export function getMongoClient(): MongoClient {
  if (!client) {
    throw new Error('MongoDB Atlas client is not connected.');
  }
  return client;
}

export function getDb(): Db {
  if (!db) {
    throw new Error('MongoDB Atlas database is not connected.');
  }
  return db;
}

export function getUsersCollection(): Collection<UserDoc> {
  return getDb().collection<UserDoc>('users');
}

export function getAccountsCollection(): Collection<VirtualAccountDoc> {
  return getDb().collection<VirtualAccountDoc>('virtual_accounts');
}

export function getSubAccountsCollection(): Collection<SubAccountDoc> {
  return getDb().collection<SubAccountDoc>('sub_accounts');
}

export function getCardsCollection(): Collection<CardDoc> {
  return getDb().collection<CardDoc>('cards');
}

export function getAutomationRulesCollection(): Collection<AutomationRuleDoc> {
  return getDb().collection<AutomationRuleDoc>('automation_rules');
}

export function getServiceRequestsCollection(): Collection<ServiceRequestDoc> {
  return getDb().collection<ServiceRequestDoc>('service_requests');
}

export function getInvoicesCollection(): Collection<InvoiceDoc> {
  return getDb().collection<InvoiceDoc>('invoices');
}

export function getSupportTicketsCollection(): Collection<SupportTicketDoc> {
  return getDb().collection<SupportTicketDoc>('support_tickets');
}

export function getTransactionsCollection(): Collection<TransactionDoc> {
  return getDb().collection<TransactionDoc>('transactions');
}

export function getSystemLocksCollection(): Collection<SystemLockDoc> {
  return getDb().collection<SystemLockDoc>('system_locks');
}

export * from './schemas.ts';
