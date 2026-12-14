import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ArrowUpRight, CheckCircle2, Send } from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  AccountLookupResult,
  PaginatedTransactionsResponse,
  SubAccountItem,
  TransactionItem,
  VirtualAccount,
} from '../types.ts';

interface PaymentViewProps {
  token: string;
  unallocatedBalance: number;
  envelopes: VirtualAccount[];
  onDataMutated: () => void;
  onToast: (msg: string) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

export function PaymentView({
  token,
  unallocatedBalance,
  envelopes,
  onDataMutated,
  onToast,
  onProcessingChange,
}: PaymentViewProps) {
  const [mode, setMode] = useState<'merchant' | 'account_transfer'>('merchant');
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [recentPayments, setRecentPayments] = useState<TransactionItem[]>([]);
  const [sourceType, setSourceType] = useState<'main' | 'sub_account' | 'envelope'>('main');
  const [sourceId, setSourceId] = useState('');

  // Merchant payment fields
  const [payeeName, setPayeeName] = useState('');
  const [payeeReference, setPayeeReference] = useState('');

  // Account-to-account transfer fields (14-digit main or 16-digit sub)
  const [recipientAccountNumber, setRecipientAccountNumber] = useState('');
  const [lookupResult, setLookupResult] = useState<AccountLookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [amountInput, setAmountInput] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadContext = useCallback(async () => {
    try {
      const [subsRes, txRes] = await Promise.all([
        apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token }),
        apiRequest<PaginatedTransactionsResponse>('/api/transactions?type=payment&limit=8', {
          token,
        }),
      ]);
      const activeSubs = subsRes.subAccounts.filter((s) => s.status === 'active');
      setSubAccounts(activeSubs);
      setRecentPayments(txRes.items);
    } catch {
      // Ignore background refresh error
    }
  }, [token]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (mode !== 'account_transfer') return;
    const cleaned = recipientAccountNumber.replace(/\s+/g, '').trim();
    if (!/^\d{14}$|^\d{16}$/.test(cleaned)) {
      setLookupResult(null);
      setLookupError(null);
      return;
    }
    let cancelled = false;
    setLookupLoading(true);
    setLookupError(null);
    apiRequest<AccountLookupResult>(`/api/accounts/lookup?number=${encodeURIComponent(cleaned)}`, {
      token,
    })
      .then((res) => {
        if (!cancelled) {
          setLookupResult(res);
          setLookupError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLookupResult(null);
          setLookupError(err instanceof Error ? err.message : 'Account not found.');
        }
      })
      .finally(() => {
        if (!cancelled) setLookupLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mode, recipientAccountNumber, token]);

  const activeAvailable =
    sourceType === 'main'
      ? unallocatedBalance
      : sourceType === 'sub_account'
        ? subAccounts.find((s) => s.id === sourceId)?.balance ?? 0
        : envelopes.find((e) => e.id === sourceId)?.balance ?? 0;

  const parsedAmount = /^\d+$/.test(amountInput.trim()) ? Number(amountInput.trim()) : null;
  const exceedsBalance = parsedAmount !== null && parsedAmount > activeAvailable;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!parsedAmount || parsedAmount <= 0) {
      setError('Enter a valid positive integer PKR amount.');
      return;
    }
    if (exceedsBalance) {
      setError('Amount exceeds the selected source balance.');
      return;
    }

    setSubmitting(true);
    onProcessingChange?.(
      true,
      mode === 'account_transfer' ? 'Sending account transfer...' : 'Processing payment...'
    );

    try {
      if (mode === 'merchant') {
        await apiRequest('/api/payments', {
          method: 'POST',
          token,
          body: {
            sourceType,
            sourceId: sourceType === 'main' ? undefined : sourceId,
            payeeName: payeeName.trim(),
            payeeReference: payeeReference.trim() || undefined,
            amount: parsedAmount,
            description: note.trim() || undefined,
          },
        });
        onToast(`Sent PKR ${parsedAmount.toLocaleString('en-US')} to ${payeeName.trim()}.`);
        setPayeeName('');
        setPayeeReference('');
      } else {
        const cleaned = recipientAccountNumber.replace(/\s+/g, '').trim();
        await apiRequest('/api/transfers/account', {
          method: 'POST',
          token,
          body: {
            sourceType,
            sourceId: sourceType === 'main' ? undefined : sourceId,
            recipientAccountNumber: cleaned,
            amount: parsedAmount,
            description: note.trim() || undefined,
          },
        });
        onToast(
          `Transferred PKR ${parsedAmount.toLocaleString('en-US')} to ${
            lookupResult?.recipientName || cleaned
          }.`
        );
        setRecipientAccountNumber('');
        setLookupResult(null);
      }

      setAmountInput('');
      setNote('');
      await loadContext();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transaction failed.');
    } finally {
      setSubmitting(false);
      onProcessingChange?.(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-7 bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {mode === 'merchant' ? (
              <Send className="w-5 h-5 text-emerald-400" />
            ) : (
              <ArrowLeftRight className="w-5 h-5 text-emerald-400" />
            )}
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                {mode === 'merchant' ? 'Pay Merchant or Bill' : 'Send Money to Account'}
              </h2>
              <p className="text-xs text-slate-400">
                {mode === 'merchant'
                  ? 'Pay merchants or utility bills directly from Main Account, Sub-account, or Envelope.'
                  : 'Transfer PKR instantly to any 14-digit Main Account or 16-digit Sub-account number.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0F141B] border border-[#222C38] rounded-lg self-start">
            <button
              type="button"
              onClick={() => {
                setMode('merchant');
                setError(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                mode === 'merchant' ? 'bg-[#1D2733] text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Merchant / Bill
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('account_transfer');
                setError(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                mode === 'account_transfer'
                  ? 'bg-[#1D2733] text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Send to Account #
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="pay-src-type" className="block text-xs font-medium text-slate-300 mb-1.5">
              Source Account Type
            </label>
            <select
              id="pay-src-type"
              value={sourceType}
              onChange={(e) => {
                const nextType = e.target.value as 'main' | 'sub_account' | 'envelope';
                setSourceType(nextType);
                if (nextType === 'sub_account') setSourceId(subAccounts[0]?.id || '');
                else if (nextType === 'envelope') setSourceId(envelopes[0]?.id || '');
                else setSourceId('');
              }}
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            >
              <option value="main">Main Account ({formatPKR(unallocatedBalance)})</option>
              <option value="sub_account" disabled={subAccounts.length === 0}>
                Sub-account ({subAccounts.length} active)
              </option>
              <option value="envelope" disabled={envelopes.length === 0}>
                Virtual Envelope ({envelopes.length})
              </option>
            </select>
          </div>

          {sourceType !== 'main' && (
            <div>
              <label htmlFor="pay-src-id" className="block text-xs font-medium text-slate-300 mb-1.5">
                Select {sourceType === 'sub_account' ? 'Sub-Account' : 'Envelope'}
              </label>
              <select
                id="pay-src-id"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                required
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              >
                {(sourceType === 'sub_account' ? subAccounts : envelopes).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({formatPKR(item.balance)})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {mode === 'merchant' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pay-payee" className="block text-xs font-medium text-slate-300 mb-1.5">
                Payee / Merchant Name
              </label>
              <input
                id="pay-payee"
                type="text"
                required
                maxLength={80}
                value={payeeName}
                onChange={(e) => setPayeeName(e.target.value)}
                placeholder="e.g. K-Electric or Daraz"
                className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-300 mb-1.5">
                Payee Account / Bill Ref (Optional)
              </label>
              <input
                id="pay-ref"
                type="text"
                maxLength={40}
                value={payeeReference}
                onChange={(e) => setPayeeReference(e.target.value)}
                placeholder="e.g. KE-992104"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label htmlFor="pay-recipient-acc" className="block text-xs font-medium text-slate-300 mb-1.5">
                Recipient 14-Digit Main or 16-Digit Sub-account Number
              </label>
              <input
                id="pay-recipient-acc"
                type="text"
                required
                maxLength={20}
                value={recipientAccountNumber}
                onChange={(e) => setRecipientAccountNumber(e.target.value)}
                placeholder="Enter 14-digit main or 16-digit sub-account number"
                className="w-full px-3.5 py-2 text-sm font-mono tracking-wide bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
              />
            </div>

            {lookupLoading && (
              <div className="text-xs text-slate-400">Looking up account number...</div>
            )}
            {lookupError && (
              <div className="px-3 py-2 rounded-lg bg-red-950/40 border border-red-500/30 text-xs text-red-300">
                {lookupError}
              </div>
            )}
            {lookupResult && (
              <div className="px-3.5 py-2.5 rounded-lg bg-emerald-950/35 border border-emerald-500/35 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div className="text-xs truncate">
                    <span className="font-semibold text-slate-100">{lookupResult.recipientName}</span>
                    {lookupResult.subAccountName && (
                      <span className="text-emerald-300"> · {lookupResult.subAccountName}</span>
                    )}
                    <div className="text-[11px] font-mono text-slate-400">
                      {lookupResult.accountType === 'sub_account'
                        ? '16-Digit Sub-account'
                        : '14-Digit Main Account'}{' '}
                      · Status: {lookupResult.status}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="pay-amount" className="font-medium text-slate-300">
                Amount (Integer PKR)
              </label>
              <span className="font-mono text-slate-400 tabular-nums">
                Avail: {formatPKR(activeAvailable)}
              </span>
            </div>
            <input
              id="pay-amount"
              type="number"
              min={1}
              step={1}
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="pay-note" className="block text-xs font-medium text-slate-300 mb-1.5">
              Note (Optional)
            </label>
            <input
              id="pay-note"
              type="text"
              maxLength={180}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={mode === 'merchant' ? 'Monthly utility bill' : 'Family support or invoice'}
              className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>
        </div>

        {parsedAmount !== null && (
          <div className="pt-3 border-t border-[#1E2732] flex items-center justify-between text-xs">
            <span className="text-slate-400">Remaining source balance after transfer</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                exceedsBalance ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {exceedsBalance ? 'Insufficient funds' : formatPKR(activeAvailable - parsedAmount)}
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={
            submitting ||
            exceedsBalance ||
            (mode === 'account_transfer' && (!lookupResult || lookupResult.status !== 'active'))
          }
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          {submitting
            ? 'Processing...'
            : mode === 'merchant'
              ? 'Send Payment'
              : 'Confirm Account Transfer'}
        </button>
      </form>

      {/* Recent Payments & Account Transfers */}
      <section className="lg:col-span-5 bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-4">
        <h3 className="text-base font-semibold text-slate-100 pb-3 border-b border-[#1E2732]">
          Recent Payments &amp; Transfers
        </h3>
        {recentPayments.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">No payments or transfers recorded yet.</p>
        ) : (
          <div className="divide-y divide-[#1C2530]">
            {recentPayments.map((tx) => (
              <div key={tx.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-center shrink-0">
                    <ArrowUpRight className="w-3.5 h-3.5 text-red-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">{tx.description}</div>
                    <div className="text-[11px] text-slate-400 truncate">From {tx.fromAccountName}</div>
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-red-400 tabular-nums whitespace-nowrap shrink-0">
                  -{formatPKR(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
