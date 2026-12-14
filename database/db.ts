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
 * PocketWise Lite — MongoDB Connection Manager
 *
 * Uses `MONGODB_URI` from environment/Secrets (such as MongoDB Atlas `mongodb+srv://...`)
 * when configured, and falls back to local MongoDB (`mongodb://127.0.0.1:27017`) for
 * local development and MongoDB Compass inspection. Automatically detects whether the
 * connected server is a replica set (multi-document ACID sessions enabled) or standalone
 * mongod (atomic single-document operations without transaction numbers).
 */

export const DEFAULT_LOCAL_MONGODB_URI = 'mongodb://127.0.0.1:27017';
export const DEFAULT_LOCAL_DB_NAME = 'pocketwise_lite';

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

function readCleanEnv(name: string): string {
  return (process.env[name] || '').trim().replace(/^["']|["']$/g, '').trim();
}

function getEffectiveUri(): string {
  const envUri = readCleanEnv('MONGODB_URI');
  if (envUri) {
    return envUri;
  }
  const localOverride = readCleanEnv('LOCAL_MONGODB_URI');
  if (localOverride) {
    return localOverride;
  }
  return DEFAULT_LOCAL_MONGODB_URI;
}

function getEffectiveDbName(): string {
  return (
    readCleanEnv('MONGODB_DB_NAME') ||
    readCleanEnv('LOCAL_MONGODB_DB_NAME') ||
    DEFAULT_LOCAL_DB_NAME
  );
}

function maskUriForDisplay(uri: string): string {
  try {
    const withoutCreds = uri.replace(/\/\/[^/@]+@/, '//***@');
    return withoutCreds.split('?')[0];
  } catch {
    return DEFAULT_LOCAL_MONGODB_URI;
  }
}

export function getDbStatus(): DbStatus {
  const uri = getEffectiveUri();
  const dbName = getEffectiveDbName();
  return {
    connected: Boolean(db),
    uriTarget: maskUriForDisplay(uri),
    dbName,
    schemaInitialized,
    supportsTransactions,
    topologyType,
    error: lastConnectionError,
  };
}

export function isTransactionsSupported(): boolean {
  return supportsTransactions;
}

function formatMongoConnectionError(rawMessage: string, uri: string): string {
  if (
    rawMessage.includes('tlsv1 alert internal error') ||
    rawMessage.includes('SSL alert number 80')
  ) {
    return `${rawMessage.trim()} — MongoDB Atlas rejected the TLS handshake (SSL Alert 80). In MongoDB Atlas, go to Security -> Network Access, add 0.0.0.0/0 (Allow Access from Anywhere), verify your cluster is not paused, wait ~30 seconds, and retry.`;
  }
  if (
    rawMessage.includes('ECONNREFUSED') &&
    (uri.includes('127.0.0.1') || uri.includes('localhost'))
  ) {
    return `${rawMessage.trim()} — Ensure your local MongoDB service is running on 127.0.0.1:27017 (accessible via MongoDB Compass).`;
  }
  return rawMessage.trim();
}

/**
 * Connects to MongoDB (`MONGODB_URI` if set, otherwise `127.0.0.1:27017`), detects topology,
 * enforces JSON Schema validation, and creates single/compound indexes.
 */
export async function connectToMongo(): Promise<Db | null> {
  if (db) {
    return db;
  }
  if (connectingPromise) {
    return connectingPromise;
  }

  const uri = getEffectiveUri();
  const dbName = getEffectiveDbName();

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
        `[MongoDB] Connected to "${dbName}" (${topologyType}, tx=${supportsTransactions}) at ${maskUriForDisplay(uri)}`
      );
      return db;
    } catch (firstErr) {
      try {
        await attemptConnect(true);
        lastConnectionError = null;
        console.log(
          `[MongoDB] Connected to "${dbName}" via IPv4 (${topologyType}, tx=${supportsTransactions})`
        );
        return db;
      } catch (secondErr) {
        const rawMessage =
          secondErr instanceof Error
            ? secondErr.message
            : firstErr instanceof Error
              ? firstErr.message
              : 'Unknown MongoDB connection error';
        lastConnectionError = formatMongoConnectionError(rawMessage, uri);
        db = null;
        client = null;
        schemaInitialized = false;
        console.error('[MongoDB] Connection failed:', lastConnectionError);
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
 * when connected to a replica set (or mongos), or runs sequentially with atomic
 * conditional updates on a standalone local mongod (127.0.0.1:27017).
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
    throw new Error('MongoDB client is not connected.');
  }
  return client;
}

export function getDb(): Db {
  if (!db) {
    throw new Error('MongoDB database is not connected.');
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
