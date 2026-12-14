import crypto from 'crypto';
import { Router } from 'express';
import { Int32, ObjectId } from 'mongodb';
import {
  asCleanString,
  parsePositiveIntPKR,
  requireAuth,
  requireDatabase,
  requireOwner,
} from '../auth.ts';
import {
  creditResolvedRecipient,
  resolveRecipientByAccountNumber,
} from './banking.ts';
import {
  fromBsonInt,
  getAccountsCollection,
  getInvoicesCollection,
  getSubAccountsCollection,
  getTransactionsCollection,
  getUsersCollection,
  runInTransaction,
  toBsonInt,
} from '../../database/db.ts';
import type { InvoiceDoc, InvoiceLineItemDoc, InvoiceStatus } from '../../database/db.ts';

const router = Router();
router.use('/invoices', requireDatabase, requireAuth, requireOwner);

function serializeInvoice(doc: InvoiceDoc) {
  const now = Date.now();
  const effectiveStatus: InvoiceStatus =
    doc.status === 'sent' && doc.dueDate.getTime() < now ? 'overdue' : doc.status;

  return {
    id: doc._id!.toHexString(),
    invoiceNumber: doc.invoiceNumber,
    issuerUserId: doc.issuerUserId.toHexString(),
    issuerName: doc.issuerName,
    issuerEmail: doc.issuerEmail,
    issuerAccountNumber: doc.issuerAccountNumber,
    recipientName: doc.recipientName,
    recipientEmail: doc.recipientEmail,
    recipientAccountNumber: doc.recipientAccountNumber,
    recipientUserId: doc.recipientUserId ? doc.recipientUserId.toHexString() : null,
    items: doc.items.map((item) => ({
      description: item.description,
      quantity: fromBsonInt(item.quantity),
      unitPricePKR: fromBsonInt(item.unitPricePKR),
    })),
    totalAmount: fromBsonInt(doc.totalAmount),
    note: doc.note,
    dueDate: doc.dueDate.toISOString(),
    status: effectiveStatus,
    paidSourceLabel: doc.paidSourceLabel,
    paidAt: doc.paidAt ? doc.paidAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

async function generateInvoiceNumber(): Promise<string> {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const col = getInvoicesCollection();
  for (let i = 0; i < 15; i++) {
    const suffix = String(crypto.randomInt(1000, 10000));
    const candidate = `INV-${datePart}-${suffix}`;
    const exists = await col.findOne({ invoiceNumber: candidate }, { projection: { _id: 1 } });
    if (!exists) return candidate;
  }
  return `INV-${datePart}-${Date.now().toString().slice(-5)}`;
}

router.get('/invoices', async (req, res) => {
  const user = req.user!;
  try {
    const col = getInvoicesCollection();
    const [issuedDocs, receivedDocs] = await Promise.all([
      col.find({ issuerUserId: user._id }).sort({ createdAt: -1 }).limit(100).toArray(),
      col
        .find({
          issuerUserId: { $ne: user._id },
          $or: [{ recipientUserId: user._id }, { recipientEmail: user.email }],
          status: { $in: ['sent', 'paid', 'overdue'] },
        })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
    ]);

    res.json({
      issued: issuedDocs.map(serializeInvoice),
      received: receivedDocs.map(serializeInvoice),
    });
  } catch (err) {
    console.error('[Invoices] list error:', err);
    res.status(500).json({ error: 'Failed to load invoices.' });
  }
});

router.post('/invoices', async (req, res) => {
  const user = req.user!;
  const recipientName = asCleanString(req.body?.recipientName, 120);
  const rawRecipientEmail = asCleanString(req.body?.recipientEmail, 254);
  const recipientAccountNumber =
    asCleanString(req.body?.recipientAccountNumber, 32)?.replace(/\s+/g, '') || null;
  const note = asCleanString(req.body?.note, 400) || '';
  const dueDateRaw = asCleanString(req.body?.dueDate, 40);
  const sendNow = Boolean(req.body?.sendNow);
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

  if (!recipientName) {
    res.status(400).json({ error: 'Recipient name is required.' });
    return;
  }

  let recipientEmail: string | null = null;
  if (rawRecipientEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawRecipientEmail)) {
      res.status(400).json({ error: 'Recipient email address is invalid.' });
      return;
    }
    recipientEmail = rawRecipientEmail.toLowerCase();
  }

  if (recipientAccountNumber && !/^\d{14}$|^\d{16}$/.test(recipientAccountNumber)) {
    res.status(400).json({
      error: 'Recipient PocketWise account number must be 14 digits (main) or 16 digits (sub-account).',
    });
    return;
  }

  if (!dueDateRaw) {
    res.status(400).json({ error: 'Invoice due date is required.' });
    return;
  }
  const dueDate = new Date(dueDateRaw);
  if (Number.isNaN(dueDate.getTime())) {
    res.status(400).json({ error: 'Invalid due date.' });
    return;
  }
  dueDate.setUTCHours(23, 59, 59, 999);

  if (rawItems.length === 0 || rawItems.length > 25) {
    res.status(400).json({ error: 'Add between 1 and 25 invoice line items.' });
    return;
  }

  const parsedItems: InvoiceLineItemDoc[] = [];
  let totalAmount = 0;

  for (const row of rawItems) {
    const desc = asCleanString((row as Record<string, unknown>)?.description, 160);
    const qty = Number((row as Record<string, unknown>)?.quantity);
    const unitPrice = parsePositiveIntPKR((row as Record<string, unknown>)?.unitPricePKR);
    if (!desc || !Number.isSafeInteger(qty) || qty < 1 || qty > 10000 || unitPrice === null) {
      res.status(400).json({
        error: 'Each line item requires a description, integer quantity (1–10,000), and positive integer PKR price.',
      });
      return;
    }
    parsedItems.push({
      description: desc,
      quantity: new Int32(qty),
      unitPricePKR: toBsonInt(unitPrice),
    });
    totalAmount += qty * unitPrice;
  }

  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0 || totalAmount > 100_000_000_000) {
    res.status(400).json({ error: 'Invoice total exceeds allowed PKR bounds.' });
    return;
  }

  try {
    let recipientUserId: ObjectId | null = null;
    if (recipientAccountNumber) {
      const resolved = await resolveRecipientByAccountNumber(recipientAccountNumber);
      if (!resolved) {
        res.status(404).json({
          error: 'No PocketWise account matches that 14-digit or 16-digit account number.',
        });
        return;
      }
      if (resolved.recipientUserId.equals(user._id)) {
        res.status(400).json({ error: 'You cannot issue an invoice to your own account.' });
        return;
      }
      recipientUserId = resolved.recipientUserId;
    } else if (recipientEmail) {
      const targetUser = await getUsersCollection().findOne(
        { email: recipientEmail, role: 'user' },
        { projection: { _id: 1 } }
      );
      if (targetUser?._id) {
        if (targetUser._id.equals(user._id)) {
          res.status(400).json({ error: 'You cannot issue an invoice to your own email.' });
          return;
        }
        recipientUserId = targetUser._id;
      }
    }

    const invoiceNumber = await generateInvoiceNumber();
    const doc: InvoiceDoc = {
      invoiceNumber,
      issuerUserId: user._id,
      issuerName: user.name,
      issuerEmail: user.email,
      issuerAccountNumber: user.accountNumber,
      recipientName,
      recipientEmail,
      recipientAccountNumber,
      recipientUserId,
      items: parsedItems,
      totalAmount: toBsonInt(totalAmount),
      note,
      dueDate,
      status: sendNow ? 'sent' : 'draft',
      paidByUserId: null,
      paidSourceLabel: null,
      paidAt: null,
      createdAt: new Date(),
    };

    const ins = await getInvoicesCollection().insertOne(doc);
    res.status(201).json({ invoice: serializeInvoice({ ...doc, _id: ins.insertedId }) });
  } catch (err) {
    console.error('[Invoices] create error:', err);
    res.status(500).json({ error: 'Failed to create invoice.' });
  }
});

router.post('/invoices/:id/send', async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  const invoiceId = new ObjectId(req.params.id);

  try {
    const col = getInvoicesCollection();
    const doc = await col.findOne({ _id: invoiceId, issuerUserId: user._id });
    if (!doc) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (doc.status !== 'draft') {
      res.status(400).json({ error: 'Only draft invoices can be sent.' });
      return;
    }

    let recipientUserId = doc.recipientUserId;
    if (!recipientUserId && doc.recipientAccountNumber) {
      const resolved = await resolveRecipientByAccountNumber(doc.recipientAccountNumber);
      recipientUserId = resolved?.recipientUserId ?? null;
    } else if (!recipientUserId && doc.recipientEmail) {
      const targetUser = await getUsersCollection().findOne(
        { email: doc.recipientEmail, role: 'user' },
        { projection: { _id: 1 } }
      );
      recipientUserId = targetUser?._id ?? null;
    }

    const updated = await col.findOneAndUpdate(
      { _id: invoiceId, issuerUserId: user._id, status: 'draft' },
      { $set: { status: 'sent', recipientUserId } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(409).json({ error: 'Invoice could not be sent.' });
      return;
    }

    res.json({ invoice: serializeInvoice(updated) });
  } catch (err) {
    console.error('[Invoices] send error:', err);
    res.status(500).json({ error: 'Failed to send invoice.' });
  }
});

router.post('/invoices/:id/cancel', async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  const invoiceId = new ObjectId(req.params.id);

  try {
    const updated = await getInvoicesCollection().findOneAndUpdate(
      { _id: invoiceId, issuerUserId: user._id, status: { $in: ['draft', 'sent'] } },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'Draft or pending invoice not found.' });
      return;
    }
    res.json({ invoice: serializeInvoice(updated) });
  } catch (err) {
    console.error('[Invoices] cancel error:', err);
    res.status(500).json({ error: 'Failed to cancel invoice.' });
  }
});

router.post('/invoices/:id/mark-paid', async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  const invoiceId = new ObjectId(req.params.id);

  try {
    const now = new Date();
    const updated = await getInvoicesCollection().findOneAndUpdate(
      { _id: invoiceId, issuerUserId: user._id, status: { $in: ['sent', 'overdue'] } },
      {
        $set: {
          status: 'paid',
          paidSourceLabel: 'Marked Paid Externally',
          paidAt: now,
        },
      },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'Open sent invoice not found.' });
      return;
    }
    res.json({ invoice: serializeInvoice(updated) });
  } catch (err) {
    console.error('[Invoices] mark-paid error:', err);
    res.status(500).json({ error: 'Failed to mark invoice as paid.' });
  }
});

router.post('/invoices/:id/pay', async (req, res) => {
  const user = req.user!;
  if (!ObjectId.isValid(req.params.id)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }

  const invoiceId = new ObjectId(req.params.id);
  const sourceType = req.body?.sourceType as 'main' | 'sub_account' | 'envelope';
  const sourceIdRaw = asCleanString(req.body?.sourceId, 64);

  if (!['main', 'sub_account', 'envelope'].includes(sourceType)) {
    res.status(400).json({ error: 'Invalid payment source type.' });
    return;
  }
  if (
    (sourceType === 'sub_account' || sourceType === 'envelope') &&
    (!sourceIdRaw || !ObjectId.isValid(sourceIdRaw))
  ) {
    res.status(400).json({ error: 'Valid source sub-account or envelope is required.' });
    return;
  }

  try {
    let paidInvoice: InvoiceDoc | null = null;

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};
      const invoicesCol = getInvoicesCollection();
      const usersCol = getUsersCollection();
      const subsCol = getSubAccountsCollection();
      const envsCol = getAccountsCollection();
      const txCol = getTransactionsCollection();

      const invoice = await invoicesCol.findOne({ _id: invoiceId }, opts);
      if (!invoice) throw new Error('INVOICE_NOT_FOUND');

      if (invoice.issuerUserId.equals(user._id)) {
        throw new Error('SELF_INVOICE');
      }

      const isIntendedRecipient =
        (invoice.recipientUserId && invoice.recipientUserId.equals(user._id)) ||
        (invoice.recipientEmail && invoice.recipientEmail.toLowerCase() === user.email.toLowerCase());
      if (!isIntendedRecipient) {
        throw new Error('NOT_RECIPIENT');
      }

      if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
        throw new Error('INVOICE_NOT_PAYABLE');
      }

      const amount = fromBsonInt(invoice.totalAmount);
      const issuerRecipient = await resolveRecipientByAccountNumber(invoice.issuerAccountNumber);
      if (!issuerRecipient || issuerRecipient.status !== 'active') {
        throw new Error('ISSUER_UNAVAILABLE');
      }

      let fromAccountId: ObjectId | null = null;
      let subAccountId: ObjectId | null = null;
      let sourceLabel = 'Main Account';

      if (sourceType === 'main') {
        const updatedPayer = await usersCol.findOneAndUpdate(
          {
            _id: user._id,
            unallocatedBalance: { $gte: toBsonInt(amount) },
            totalBalance: { $gte: toBsonInt(amount) },
          },
          { $inc: { unallocatedBalance: toBsonInt(-amount), totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedPayer) throw new Error('INSUFFICIENT_BALANCE');
      } else if (sourceType === 'sub_account') {
        const sid = new ObjectId(sourceIdRaw!);
        const updatedSub = await subsCol.findOneAndUpdate(
          { _id: sid, userId: user._id, status: 'active', balance: { $gte: toBsonInt(amount) } },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedSub) {
          const exists = await subsCol.findOne({ _id: sid, userId: user._id }, opts);
          if (!exists) throw new Error('SOURCE_NOT_FOUND');
          if (exists.status !== 'active') throw new Error('SUB_ACCOUNT_FROZEN');
          throw new Error('INSUFFICIENT_BALANCE');
        }
        const updatedUser = await usersCol.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await subsCol.updateOne({ _id: sid }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_BALANCE');
        }
        fromAccountId = sid;
        subAccountId = sid;
        sourceLabel = `Sub-account: ${updatedSub.name}`;
      } else {
        const eid = new ObjectId(sourceIdRaw!);
        const updatedEnv = await envsCol.findOneAndUpdate(
          { _id: eid, userId: user._id, balance: { $gte: toBsonInt(amount) } },
          { $inc: { balance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedEnv) {
          const exists = await envsCol.findOne({ _id: eid, userId: user._id }, opts);
          throw new Error(exists ? 'INSUFFICIENT_BALANCE' : 'SOURCE_NOT_FOUND');
        }
        const updatedUser = await usersCol.findOneAndUpdate(
          { _id: user._id, totalBalance: { $gte: toBsonInt(amount) } },
          { $inc: { totalBalance: toBsonInt(-amount) } },
          { ...opts, returnDocument: 'after' }
        );
        if (!updatedUser) {
          if (!session) {
            await envsCol.updateOne({ _id: eid }, { $inc: { balance: toBsonInt(amount) } });
          }
          throw new Error('INSUFFICIENT_BALANCE');
        }
        fromAccountId = eid;
        sourceLabel = `Envelope: ${updatedEnv.name}`;
      }

      const now = new Date();
      const lockedInvoice = await invoicesCol.findOneAndUpdate(
        { _id: invoiceId, status: { $in: ['sent', 'overdue'] } },
        {
          $set: {
            status: 'paid',
            paidByUserId: user._id,
            paidSourceLabel: sourceLabel,
            paidAt: now,
          },
        },
        { ...opts, returnDocument: 'after' }
      );
      if (!lockedInvoice) {
        throw new Error('INVOICE_NOT_PAYABLE');
      }

      await creditResolvedRecipient({
        recipient: issuerRecipient,
        amount,
        senderName: user.name,
        senderAccountNumber: user.accountNumber,
        description: `Invoice ${invoice.invoiceNumber} settled by ${user.name}`,
        categoryName: 'Invoice Payment',
        session,
      });

      await txCol.insertOne(
        {
          userId: user._id,
          type: 'payment',
          amount: toBsonInt(amount),
          fromAccountId,
          toAccountId: null,
          ...(subAccountId ? { subAccountId } : {}),
          fromAccountName: sourceLabel,
          toAccountName: `${invoice.issuerName} (${invoice.invoiceNumber})`,
          categoryName: 'Invoice Payment',
          description: `Paid invoice ${invoice.invoiceNumber} to ${invoice.issuerName}`,
          isBulkSeed: false,
          createdAt: now,
        },
        opts
      );

      paidInvoice = lockedInvoice;
    });

    res.json({ invoice: serializeInvoice(paidInvoice!) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INVOICE_NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (msg === 'SELF_INVOICE' || msg === 'NOT_RECIPIENT') {
      res.status(403).json({ error: 'You are not authorized to pay this invoice.' });
      return;
    }
    if (msg === 'INVOICE_NOT_PAYABLE') {
      res.status(409).json({ error: 'This invoice has already been paid or cancelled.' });
      return;
    }
    if (msg === 'INSUFFICIENT_BALANCE') {
      res.status(400).json({ error: 'Insufficient PKR balance in selected source.' });
      return;
    }
    if (msg === 'SUB_ACCOUNT_FROZEN') {
      res.status(400).json({ error: 'Selected sub-account is disabled.' });
      return;
    }
    if (msg === 'ISSUER_UNAVAILABLE') {
      res.status(400).json({ error: 'Issuer account is currently inactive.' });
      return;
    }
    console.error('[Invoices] pay error:', err);
    res.status(500).json({ error: 'Failed to settle invoice.' });
  }
});

export default router;
