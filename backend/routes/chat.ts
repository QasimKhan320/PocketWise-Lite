import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { asCleanString, requireAuth, requireDatabase, requireOwner } from '../auth.ts';
import {
  fromBsonInt,
  getAccountsCollection,
  getTransactionsCollection,
} from '../../database/db.ts';

const router = Router();
router.use(requireDatabase, requireAuth);

interface ChatHistoryTurn {
  role: 'user' | 'model';
  text: string;
}

function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
}

function sanitizeHistory(raw: unknown): ChatHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ChatHistoryTurn[] = [];
  for (const item of raw.slice(-16)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { role?: unknown; text?: unknown };
    if (obj.role !== 'user' && obj.role !== 'model') continue;
    const text = asCleanString(obj.text, 2000);
    if (!text) continue;
    cleaned.push({ role: obj.role, text });
  }
  return cleaned;
}

router.post('/chat', requireOwner, async (req, res) => {
  const user = req.user!;
  const message = asCleanString(req.body?.message, 1500);
  if (!message) {
    res.status(400).json({ error: 'Please enter a message (max 1500 characters).' });
    return;
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Set GEMINI_API_KEY in your environment or Settings > Secrets.',
    });
    return;
  }

  const history = sanitizeHistory(req.body?.history);

  try {
    // Load live MongoDB financial context for the signed-in user
    const [accountDocs, recentTxDocs, spendingRows] = await Promise.all([
      getAccountsCollection().find({ userId: user._id }).sort({ createdAt: 1 }).toArray(),
      getTransactionsCollection()
        .find({ userId: user._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray(),
      getTransactionsCollection()
        .aggregate([
          { $match: { userId: user._id, type: 'expense' } },
          {
            $group: {
              _id: '$categoryName',
              totalSpent: { $sum: '$amount' },
              count: { $sum: 1 },
            },
          },
          { $sort: { totalSpent: -1 as const } },
          { $limit: 8 },
        ])
        .toArray(),
    ]);

    const accountsSummary = accountDocs.map((a) => ({
      name: a.name,
      balancePKR: fromBsonInt(a.balance),
      isDefault: Boolean(a.isDefault),
    }));
    const allocatedBalance = accountsSummary.reduce((sum, a) => sum + a.balancePKR, 0);

    const recentSummary = recentTxDocs.map((tx) => ({
      type: tx.type,
      amountPKR: fromBsonInt(tx.amount),
      category: tx.categoryName,
      from: tx.fromAccountName,
      to: tx.toAccountName,
      description: tx.description,
      date: tx.createdAt.toISOString().slice(0, 10),
    }));

    const spendingSummary = spendingRows.map((row) => ({
      category: String(row._id),
      totalSpentPKR: fromBsonInt(row.totalSpent),
      transactions: Number(row.count || 0),
    }));

    const systemInstruction = [
      'You are PocketWise Advisor, a concise, practical personal budgeting assistant inside PocketWise Lite.',
      'All currency amounts are strictly integer Pakistani Rupees (PKR). Never invent numbers that are not in the user context below.',
      'Explain clearly and briefly using plain text (no HTML). Use bullet points when helpful.',
      `Current signed-in user: ${user.name} (role: ${user.role}).`,
      `Balances -> Total: PKR ${user.totalBalance.toLocaleString('en-US')}, Unallocated: PKR ${user.unallocatedBalance.toLocaleString('en-US')}, Allocated across virtual accounts: PKR ${allocatedBalance.toLocaleString('en-US')}.`,
      `Virtual accounts: ${JSON.stringify(accountsSummary)}`,
      `Top expense categories: ${JSON.stringify(spendingSummary)}`,
      `Recent transactions (newest first): ${JSON.stringify(recentSummary)}`,
    ].join('\n');

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const contents = [
      ...history.map((turn) => ({
        role: turn.role,
        parts: [{ text: turn.text }],
      })),
      {
        role: 'user' as const,
        parts: [{ text: message }],
      },
    ];

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
      },
    });

    const reply = (response.text || '').trim();
    if (!reply) {
      res.status(502).json({ error: 'Assistant returned an empty response.' });
      return;
    }

    res.json({ reply });
  } catch (err: unknown) {
    console.error('[Chat] Gemini API error:', err);
    const errObj = err as { status?: number; message?: string };
    const status = typeof errObj?.status === 'number' ? errObj.status : 502;
    const rawMsg = errObj?.message || 'Unable to generate a response right now.';

    if (status === 400 || status === 401 || status === 403 || rawMsg.includes('API_KEY_INVALID')) {
      res.status(status === 400 ? 400 : 403).json({
        error:
          'Gemini API rejected the configured server key. Check GEMINI_API_KEY in your environment or Settings > Secrets.',
      });
      return;
    }
    if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({
        error: 'Gemini API rate limit or quota reached. Please try again shortly.',
      });
      return;
    }

    res.status(502).json({ error: rawMsg });
  }
});

export default router;
