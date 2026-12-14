import crypto from 'crypto';
import { Router } from 'express';
import {
  asCleanString,
  requireAuth,
  requireCustomerOrDelegate,
  requireDatabase,
} from '../auth.ts';
import { getSupportTicketsCollection } from '../../database/db.ts';
import type { SupportTicketDoc, SupportTicketKind } from '../../database/db.ts';

const router = Router();
router.use('/support', requireDatabase, requireAuth, requireCustomerOrDelegate);

function serializeTicket(doc: SupportTicketDoc) {
  return {
    id: doc._id!.toHexString(),
    ticketNumber: doc.ticketNumber,
    kind: doc.kind,
    category: doc.category,
    priority: doc.priority,
    subject: doc.subject,
    message: doc.message,
    referenceNumber: doc.referenceNumber,
    status: doc.status,
    adminReply: doc.adminReply,
    resolvedByAdminName: doc.resolvedByAdminName,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
  };
}

async function generateTicketNumber(): Promise<string> {
  const col = getSupportTicketsCollection();
  for (let i = 0; i < 15; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    const candidate = `PW-${code}`;
    const exists = await col.findOne({ ticketNumber: candidate }, { projection: { _id: 1 } });
    if (!exists) return candidate;
  }
  return `PW-${Date.now().toString().slice(-6)}`;
}

router.get('/support/tickets', async (req, res) => {
  const user = req.user!;
  try {
    const docs = await getSupportTicketsCollection()
      .find({ userId: user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();
    res.json({ tickets: docs.map(serializeTicket) });
  } catch (err) {
    console.error('[Support] list error:', err);
    res.status(500).json({ error: 'Failed to load your feedback and complaints.' });
  }
});

router.post('/support/tickets', async (req, res) => {
  const user = req.user!;
  const kind: SupportTicketKind = req.body?.kind === 'complaint' ? 'complaint' : 'feedback';
  const category = asCleanString(req.body?.category, 80) || 'General';
  const priority: 'normal' | 'high' = req.body?.priority === 'high' ? 'high' : 'normal';
  const subject = asCleanString(req.body?.subject, 140);
  const message = asCleanString(req.body?.message, 1500);
  const referenceNumber = asCleanString(req.body?.referenceNumber, 64);

  if (!subject || subject.length < 2) {
    res.status(400).json({ error: 'Please enter a short subject (at least 2 characters).' });
    return;
  }
  if (!message || message.length < 5) {
    res.status(400).json({ error: 'Please enter details (at least 5 characters).' });
    return;
  }

  try {
    const now = new Date();
    const ticketNumber = await generateTicketNumber();
    const doc: SupportTicketDoc = {
      ticketNumber,
      userId: user._id,
      userName: user.name,
      userEmail: user.email,
      accountNumber: user.accountNumber || 'Delegate',
      kind,
      category,
      priority,
      subject,
      message,
      referenceNumber,
      status: 'open',
      adminReply: null,
      resolvedByAdminName: null,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
    };

    const ins = await getSupportTicketsCollection().insertOne(doc);
    res.status(201).json({
      ticket: serializeTicket({ ...doc, _id: ins.insertedId }),
    });
  } catch (err) {
    console.error('[Support] create error:', err);
    res.status(500).json({ error: 'Failed to submit feedback or complaint.' });
  }
});

export default router;
