import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  Lock,
  LogOut,
  Send,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  CardItem,
  PaginatedTransactionsResponse,
  SubAccountItem,
  TransactionItem,
  UserProfile,
} from '../types.ts';
import { BrandLogoMark } from './BrandLogoMark.tsx';

interface DelegatePortalViewProps {
  token: string;
  user: UserProfile;
  onSignOut: () => void;
}

export function DelegatePortalView({ token, user, onSignOut }: DelegatePortalViewProps) {
  const [subAccount, setSubAccount] = useState<SubAccountItem | null>(null);
  const [cards, setCards] = useState<CardItem[]>([]);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [payeeName, setPayeeName] = useState('');
  const [payeeRef, setPayeeRef] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadDelegateData = useCallback(async () => {
    setLoading(true);
    try {
      const [subsRes, cardsRes, txRes] = await Promise.all([
        apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token }),
        apiRequest<{ cards: CardItem[] }>('/api/cards', { token }),
        apiRequest<PaginatedTransactionsResponse>('/api/transactions?limit=25', { token }),
      ]);
      setSubAccount(subsRes.subAccounts[0] || null);
      setCards(cardsRes.cards);
      setTransactions(txRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sub-account.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadDelegateData();
  }, [loadDelegateData]);

  const handlePay = async (e: FormEvent) => {
    e.preventDefault();
    if (!subAccount) return;
    setError(null);
    setToast(null);
    if (!/^\d+$/.test(amountInput.trim()) || Number(amountInput.trim()) <= 0) {
      setError('Enter a valid positive PKR amount.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/payments', {
        method: 'POST',
        token,
        body: {
          sourceType: 'sub_account',
          sourceId: subAccount.id,
          payeeName: payeeName.trim(),
          payeeReference: payeeRef.trim() || undefined,
          amount: Number(amountInput.trim()),
          description: note.trim() || undefined,
        },
      });
      setToast(`Payment of PKR ${Number(amountInput).toLocaleString('en-US')} sent to ${payeeName.trim()}.`);
      setPayeeName('');
      setPayeeRef('');
      setAmountInput('');
      setNote('');
      await loadDelegateData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col">
      <header className="h-16 bg-[#131A22] border-b border-[#222C38] px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogoMark />
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-100 truncate">
              PocketWise Lite · Delegate Access
            </div>
            <div className="text-xs text-slate-400 truncate">
              Signed in as {user.name} ({user.email})
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#0F141B] border border-[#263240] rounded-lg cursor-pointer shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-6 space-y-6">
        <div className="p-3.5 bg-[#131A22] border border-[#222C38] rounded-xl flex items-center gap-2.5 text-xs text-slate-300">
          <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            Scoped Session: Access is restricted exclusively to your assigned sub-account. The owner&apos;s main account, envelopes, and other sub-accounts are hidden and blocked on the server.
          </span>
        </div>

        {toast && (
          <div className="px-4 py-3 rounded-xl bg-emerald-950/60 border border-emerald-500/35 text-xs text-emerald-200">
            {toast}
          </div>
        )}
        {error && (
          <div role="alert" className="px-4 py-3 rounded-xl bg-red-950/50 border border-red-500/35 text-xs text-red-300">
            {error}
          </div>
        )}

        {loading && !subAccount ? (
          <div className="h-44 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
        ) : subAccount ? (
          <>
            <section className="bg-[#131A22] border border-[#222C38] rounded-xl p-6 grid grid-cols-1 md:grid-cols-3 gap-5">
              <div>
                <div className="text-xs text-slate-400">Assigned Sub-Account</div>
                <div className="mt-1 text-lg font-semibold text-slate-100">{subAccount.name}</div>
                <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                  {subAccount.subAccountNumber}
                </div>
                <div
                  className={`mt-1 text-xs font-medium capitalize ${
                    subAccount.status === 'active' ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {subAccount.status.replace(/_/g, ' ')}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Available Balance</div>
                <div className="mt-1 font-mono text-3xl font-bold text-emerald-400 tabular-nums">
                  {formatPKR(subAccount.balance)}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Credits Received</span>
                  <span className="font-mono text-emerald-400 tabular-nums">
                    +{formatPKR(subAccount.totalIncome)}
                  </span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Total Spendings</span>
                  <span className="font-mono text-red-400 tabular-nums">
                    -{formatPKR(subAccount.totalSpending)}
                  </span>
                </div>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Scoped Direct Payment Form */}
              <form
                onSubmit={handlePay}
                className="lg:col-span-6 bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Send className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-base font-semibold text-slate-100">Make Payment</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Payee</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={payeeName}
                      onChange={(e) => setPayeeName(e.target.value)}
                      placeholder="Merchant or Recipient"
                      className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Reference (Optional)</label>
                    <input
                      type="text"
                      maxLength={40}
                      value={payeeRef}
                      onChange={(e) => setPayeeRef(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Amount (PKR)</label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Note</label>
                    <input
                      type="text"
                      maxLength={200}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting || subAccount.status !== 'active'}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {submitting ? 'Sending...' : 'Send Payment'}
                </button>
              </form>

              {/* Scoped Cards */}
              <section className="lg:col-span-6 bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-base font-semibold text-slate-100">Sub-Account Cards</h2>
                </div>
                {cards.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No cards have been issued for this sub-account yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {cards.map((c) => (
                      <div
                        key={c.id}
                        className="p-3.5 bg-[#0F141B] border border-[#222C38] rounded-lg flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-mono text-sm font-semibold text-slate-100">
                            {c.maskedNumber}
                          </div>
                          <div className="text-xs text-slate-400">
                            {c.brand} · Exp {c.expiry} · {c.cardholderName}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium capitalize ${
                            c.status === 'active' ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {c.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Scoped Activity */}
            <section className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
              <h2 className="text-base font-semibold text-slate-100">Sub-Account Activity</h2>
              {transactions.length === 0 ? (
                <p className="text-xs text-slate-400">No transactions yet for this sub-account.</p>
              ) : (
                <div className="divide-y divide-[#1C2530]">
                  {transactions.map((tx) => {
                    const isCredit = tx.type === 'income' || tx.type === 'allocation' || tx.type === 'transfer';
                    return (
                      <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isCredit ? (
                            <ArrowDownLeft className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4 text-red-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="font-medium text-slate-100 truncate">{tx.description}</div>
                            <div className="text-slate-400 font-mono">
                              {new Date(tx.createdAt).toLocaleString()}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums whitespace-nowrap ${
                            isCredit ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {isCredit ? '+' : '-'}
                          {formatPKR(tx.amount)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
