import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Int32, ObjectId } from 'mongodb';
import {
  DEFAULT_MONGODB_DB_NAME,
  connectToMongo,
  formatMongoConnectionError,
  getConfiguredDbName,
  getConfiguredMongoUri,
  getDbStatus,
  maskUriForDisplay,
  validateAtlasUri,
} from '../database/db.ts';
import { requireAdmin } from '../backend/auth.ts';
import type { TransactionDoc } from '../database/schemas.ts';
import { TRANSACTION_LIST_PROJECTION, serializeTransaction } from '../backend/routes/ledger.ts';

test('all administrator accounts pass admin authorization equally', () => {
  const guard = requireAdmin;
  const response = {
    statusCode: 0,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };

  for (const user of [
    { role: 'admin', adminScopes: ['complaints'] },
    { role: 'admin', adminScopes: [] },
  ]) {
    let nextCalled = false;
    guard({ user } as never, response as never, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(response.statusCode, 0);
  }

  let nextCalled = false;
  guard(
    { user: { role: 'user' } } as never,
    response as never,
    () => {
      nextCalled = true;
    }
  );

  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
});

test('first-admin setup reuses an existing bootstrap lock without aborting transactions', () => {
  const authRoutePath = path.resolve(process.cwd(), 'backend/routes/auth.ts');
  const authRoute = fs.readFileSync(authRoutePath, 'utf8');
  const setupStart = authRoute.indexOf("router.post('/admin-setup'");
  const setupEnd = authRoute.indexOf("router.post('/login'", setupStart);
  const adminSetupRoute = authRoute.slice(setupStart, setupEnd);

  assert.notEqual(setupStart, -1);
  assert.notEqual(setupEnd, -1);
  assert.match(adminSetupRoute, /locks\.updateOne\([\s\S]*?\{ \.\.\.opts, upsert: true \}\s*\)/);
  assert.doesNotMatch(adminSetupRoute, /locks\.insertOne\(/);
});

test('Atlas config: requires MONGODB_URI and ignores LOCAL_MONGODB_URI fallback', () => {
  const env = {
    LOCAL_MONGODB_URI: 'mongodb://127.0.0.1:27017',
    LOCAL_MONGODB_DB_NAME: 'local_db',
  } as NodeJS.ProcessEnv;

  assert.equal(getConfiguredMongoUri(env), null);
  assert.equal(getConfiguredDbName(env), DEFAULT_MONGODB_DB_NAME);
  assert.equal(getConfiguredDbName({ MONGODB_DB_NAME: 'custom_atlas_db' }), 'custom_atlas_db');
});

test('Atlas config: validates Atlas URIs and rejects missing, malformed, and local URIs', () => {
  const missing = validateAtlasUri(null);
  assert.equal(missing.valid, false);
  assert.match(missing.error ?? '', /MONGODB_URI is not configured/i);

  const localIp = validateAtlasUri('mongodb://127.0.0.1:27017/pocketwise_lite');
  assert.equal(localIp.valid, false);
  assert.match(localIp.error ?? '', /Local MongoDB targets/i);

  const localHost = validateAtlasUri('mongodb://localhost:27017');
  assert.equal(localHost.valid, false);
  assert.match(localHost.error ?? '', /Local MongoDB targets/i);

  const badScheme = validateAtlasUri('https://cluster0.example.mongodb.net/');
  assert.equal(badScheme.valid, false);
  assert.match(badScheme.error ?? '', /Invalid MONGODB_URI format/i);

  const atlasUri =
    'mongodb+srv://demoUser:demoPass@cluster0.example.mongodb.net/?retryWrites=true&w=majority';
  const valid = validateAtlasUri(atlasUri);
  assert.equal(valid.valid, true);
  assert.equal(valid.uri, atlasUri);
  assert.equal(valid.error, null);
  assert.equal(maskUriForDisplay(atlasUri), 'mongodb+srv://***@cluster0.example.mongodb.net/');
  assert.equal(maskUriForDisplay(null), 'Not configured (MONGODB_URI required)');
});

test('Atlas config: connectToMongo fails cleanly without network call when MONGODB_URI is absent', async () => {
  const prevUri = process.env.MONGODB_URI;
  const prevDb = process.env.MONGODB_DB_NAME;
  delete process.env.MONGODB_URI;
  delete process.env.MONGODB_DB_NAME;

  try {
    const result = await connectToMongo();
    assert.equal(result, null);
    const status = getDbStatus();
    assert.equal(status.connected, false);
    assert.equal(status.dbName, 'pocketwise_lite');
    assert.equal(status.uriTarget, 'Not configured (MONGODB_URI required)');
    assert.match(status.error ?? '', /MONGODB_URI is not configured/i);
  } finally {
    if (prevUri !== undefined) process.env.MONGODB_URI = prevUri;
    if (prevDb !== undefined) process.env.MONGODB_DB_NAME = prevDb;
  }
});

test('Atlas error formatting provides clear Atlas guidance without localhost references', () => {
  const tlsMsg = formatMongoConnectionError('SSL alert number 80');
  assert.match(tlsMsg, /Network Access/i);
  assert.doesNotMatch(tlsMsg, /127\.0\.0\.1|localhost|Compass/i);

  const authMsg = formatMongoConnectionError('MongoServerError: bad auth : authentication failed');
  assert.match(authMsg, /Database Access/i);

  const dnsMsg = formatMongoConnectionError('querySrv ENOTFOUND _mongodb._tcp.example.mongodb.net');
  assert.match(dnsMsg, /Unable to reach MongoDB Atlas/i);
});

test('Transactions pagination projection covers every serializer field and excludes userId', () => {
  const projectedKeys = Object.keys(TRANSACTION_LIST_PROJECTION).sort();
  assert.deepEqual(projectedKeys, [
    '_id',
    'amount',
    'categoryName',
    'createdAt',
    'description',
    'fromAccountId',
    'fromAccountName',
    'isBulkSeed',
    'senderAccountNumber',
    'subAccountId',
    'toAccountId',
    'toAccountName',
    'type',
  ]);
  assert.equal('userId' in TRANSACTION_LIST_PROJECTION, false);

  const txId = new ObjectId();
  const fromId = new ObjectId();
  const createdAt = new Date('2026-01-15T10:30:00.000Z');

  // Construct a document containing ONLY the projected fields (no userId)
  const projectedDoc = {
    _id: txId,
    type: 'expense',
    amount: new Int32(1250),
    fromAccountId: fromId,
    toAccountId: null,
    subAccountId: null,
    senderAccountNumber: null,
    fromAccountName: 'Food',
    toAccountName: 'Grocery Store',
    categoryName: 'Food',
    description: 'Weekly groceries',
    isBulkSeed: false,
    createdAt,
  } as unknown as TransactionDoc;

  assert.deepEqual(serializeTransaction(projectedDoc), {
    id: txId.toHexString(),
    type: 'expense',
    amount: 1250,
    fromAccountId: fromId.toHexString(),
    toAccountId: null,
    subAccountId: null,
    senderAccountNumber: null,
    fromAccountName: 'Food',
    toAccountName: 'Grocery Store',
    categoryName: 'Food',
    description: 'Weekly groceries',
    isBulkSeed: false,
    createdAt: '2026-01-15T10:30:00.000Z',
  });
});

test('database/mongodb_queries.js is syntactically valid, Atlas-safe, and aligned with all 8 demos', () => {
  const scriptPath = path.resolve(process.cwd(), 'database/mongodb_queries.js');
  const script = fs.readFileSync(scriptPath, 'utf8');

  // Verify valid JavaScript syntax without executing mongosh globals
  assert.doesNotThrow(() => new Function(script));

  // Must target isolated demo database and avoid local MongoDB or hardcoded passwords
  assert.match(script, /const DEMO_DB_NAME = "pocketwise_lite_demo";/);
  assert.doesNotMatch(script, /127\.0\.0\.1|localhost|ChangeMeStrongPassword!|ReadOnlyPass123!/);

  // Must align with app schema (including 'payment' type) and all required demonstrations
  assert.match(script, /"payment"/);
  assert.match(script, /validationLevel:\s*"strict"/);
  assert.match(script, /explain\("executionStats"\)/);
  assert.match(script, /\$lookup/);
  assert.match(script, /session\.withTransaction\(/);
  assert.match(script, /\$gte:\s*NumberInt\(1000\)/);
  assert.match(script, /TRANSACTION_LIST_PROJECTION/);
  assert.match(script, /passwordPrompt\(\)/);
});
