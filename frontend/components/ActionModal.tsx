import { FormEvent, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, Info, X } from 'lucide-react';
import { formatPKR } from '../api.ts';
import { VirtualAccount } from '../types.ts';

export type ModalKind =
  | { kind: 'create-account' }
  | { kind: 'income' }
  | { kind: 'allocate'; defaultAccountId?: string }
  | { kind: 'transfer'; defaultFromAccountId?: string }
  | { kind: 'expense'; defaultAccountId?: string }
  | { kind: 'delete-account'; account: VirtualAccount };

interface ActionModalProps {
  modal: ModalKind;
  accounts: VirtualAccount[];
  unallocatedBalance: number;
  onClose: () => void;
  onCreateAccount: (name: string) => Promise<void>;
  onRecordIncome: (amount: number, description: string, senderAccountNumber?: string) => Promise<void>;
  onAllocate: (accountId: string, amount: number, description: string) => Promise<void>;
  onTransfer: (fromAccountId: string, toAccountId: string, amount: number, description: string) => Promise<void>;
  onRecordExpense: (accountId: string, amount: number, description: string) => Promise<void>;
  onDeleteAccount: (accountId: string) => Promise<void>;
}

const PRESET_AMOUNTS = [500, 1000, 5000, 10000];

export function ActionModal({
  modal,
  accounts,
  unallocatedBalance,
  onClose,
  onCreateAccount,
  onRecordIncome,
  onAllocate,
  onTransfer,
  onRecordExpense,
  onDeleteAccount,
}: ActionModalProps) {
  const [name, setName] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [description, setDescription] = useState('');
  const [senderAccountNumber, setSenderAccountNumber] = useState('');
  const [accountId, setAccountId] = useState(
    modal.kind === 'allocate' || modal.kind === 'expense'
      ? modal.defaultAccountId || accounts[0]?.id || ''
      : accounts[0]?.id || ''
  );

  const initialFromId =
    modal.kind === 'transfer'
      ? modal.defaultFromAccountId ||
        accounts.find((a) => a.balance > 0)?.id ||
        accounts[0]?.id ||
        ''
      : accounts[0]?.id || '';

  const [fromAccountId, setFromAccountId] = useState(initialFromId);
  const [toAccountId, setToAccountId] = useState(
    modal.kind === 'transfer'
      ? accounts.find((a) => a.id !== initialFromId)?.id || 'unallocated'
      : accounts[1]?.id || 'unallocated'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const parseIntegerInput = (): number | null => {
    const trimmed = amountInput.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    return parsed;
  };

  const selectedAccount = accounts.find((a) => a.id === accountId);
  const selectedFromAccount = accounts.find((a) => a.id === fromAccountId);
  const selectedToAccount = accounts.find((a) => a.id === toAccountId);

  const availableLimit: number | null =
    modal.kind === 'allocate'
      ? unallocatedBalance
      : modal.kind === 'expense'
        ? selectedAccount?.balance ?? 0
        : modal.kind === 'transfer'
          ? selectedFromAccount?.balance ?? 0
          : null;

  const parsedAmount = parseIntegerInput();
  const exceedsLimit =
    parsedAmount !== null && availableLimit !== null && parsedAmount > availableLimit;

  const handleAddPreset = (delta: number) => {
    const current = parseIntegerInput() ?? 0;
    const next = current + delta;
    setAmountInput(String(next));
  };

  const handleUseMax = () => {
    if (availableLimit !== null && availableLimit > 0) {
      setAmountInput(String(availableLimit));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (modal.kind === 'create-account') {
        if (!name.trim()) {
          throw new Error('Please enter a virtual account name.');
        }
        await onCreateAccount(name.trim());
      } else if (modal.kind === 'delete-account') {
        await onDeleteAccount(modal.account.id);
      } else {
        if (parsedAmount === null) {
          throw new Error('Enter a valid whole-number PKR amount (e.g. 1500).');
        }

        if (modal.kind === 'income') {
          await onRecordIncome(
            parsedAmount,
            description.trim() || 'Income deposit',
            senderAccountNumber.trim() || undefined
          );
        } else if (modal.kind === 'allocate') {
          if (!accountId) throw new Error('Select a destination virtual account.');
          await onAllocate(accountId, parsedAmount, description.trim() || 'Budget allocation');
        } else if (modal.kind === 'transfer') {
          if (!fromAccountId || !toAccountId) {
            throw new Error('Select both source account and destination.');
          }
          if (fromAccountId === toAccountId) {
            throw new Error('Source and destination accounts must differ.');
          }
          const defaultNote =
            toAccountId === 'unallocated'
              ? `Unallocated from ${selectedFromAccount?.name || 'virtual account'}`
              : 'Virtual account transfer';
          await onTransfer(fromAccountId, toAccountId, parsedAmount, description.trim() || defaultNote);
        } else if (modal.kind === 'expense') {
          if (!accountId) throw new Error('Select a virtual account to spend from.');
          await onRecordExpense(accountId, parsedAmount, description.trim() || 'Expense payment');
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const titles: Record<ModalKind['kind'], string> = {
    'create-account': 'Create Virtual Account',
    income: 'Record Income',
    allocate: 'Allocate to Virtual Account',
    transfer: 'Transfer Funds',
    expense: 'Record Expense',
    'delete-account': 'Remove Virtual Account',
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 6 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-[#131A22] border border-[#263240] rounded-xl p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between pb-4 border-b border-[#222C38]">
          <h3 id="modal-title" className="text-base font-semibold text-slate-100">
            {titles[modal.kind]}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded-lg hover:bg-[#18212C] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {modal.kind === 'income' && (
            <div className="p-3 bg-[#0F141B] border border-emerald-500/25 rounded-lg flex items-start gap-2.5 text-xs text-slate-300 leading-relaxed">
              <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold text-slate-100">Demo environment:</span> Income
                entries are recorded manually here for testing and demonstration. Once deployed in
                production, incoming deposits can be captured automatically via linked bank feeds and
                payment webhooks.
              </div>
            </div>
          )}

          {modal.kind === 'create-account' && (
            <div>
              <label htmlFor="acc-name" className="block text-sm font-medium text-slate-300 mb-1.5">
                Account Name
              </label>
              <input
                id="acc-name"
                type="text"
                required
                autoFocus
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Healthcare, Education, Travel"
                className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <p className="mt-1.5 text-xs text-slate-400">
                New accounts start at PKR 0 and can be removed anytime.
              </p>
            </div>
          )}

          {modal.kind === 'delete-account' && (
            <div className="space-y-3 text-sm text-slate-300">
              <p>
                Remove virtual account <span className="font-semibold text-slate-100">{modal.account.name}</span>?
              </p>
              <div className="pt-3 border-t border-[#1E2732] text-xs text-slate-400 leading-relaxed">
                {modal.account.balance > 0 ? (
                  <span>
                    Its remaining balance of{' '}
                    <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                      {formatPKR(modal.account.balance)}
                    </span>{' '}
                    will be atomically returned to your Unallocated Balance and logged in transaction history.
                  </span>
                ) : (
                  <span>This account has a PKR 0 balance and will be removed cleanly.</span>
                )}
              </div>
            </div>
          )}

          {modal.kind === 'allocate' && (
            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <label htmlFor="alloc-account" className="text-sm font-medium text-slate-300">
                  Destination Virtual Account
                </label>
                <span className="font-mono tabular-nums">
                  Available: {formatPKR(unallocatedBalance)}
                </span>
              </div>
              <select
                id="alloc-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatPKR(acc.balance)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {modal.kind === 'expense' && (
            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <label htmlFor="exp-account" className="text-sm font-medium text-slate-300">
                  Spend From Virtual Account
                </label>
                {selectedAccount && (
                  <span className="font-mono tabular-nums">
                    Available: {formatPKR(selectedAccount.balance)}
                  </span>
                )}
              </div>
              <select
                id="exp-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatPKR(acc.balance)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {modal.kind === 'transfer' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                  <label htmlFor="tx-from" className="text-sm font-medium text-slate-300">
                    From Virtual Account
                  </label>
                  {selectedFromAccount && (
                    <span className="font-mono tabular-nums">
                      Available: {formatPKR(selectedFromAccount.balance)}
                    </span>
                  )}
                </div>
                <select
                  id="tx-from"
                  value={fromAccountId}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    setFromAccountId(nextFrom);
                    if (nextFrom === toAccountId) {
                      const alt = accounts.find((a) => a.id !== nextFrom);
                      setToAccountId(alt ? alt.id : 'unallocated');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatPKR(acc.balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="tx-to" className="block text-sm font-medium text-slate-300 mb-1.5">
                  To Destination (Sub-Account or Unallocated)
                </label>
                <select
                  id="tx-to"
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  <option value="unallocated">
                    Unallocated Balance ({formatPKR(unallocatedBalance)})
                  </option>
                  {accounts
                    .filter((acc) => acc.id !== fromAccountId)
                    .map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({formatPKR(acc.balance)})
                      </option>
                    ))}
                </select>
              </div>
            </div>
          )}

          {modal.kind !== 'create-account' && modal.kind !== 'delete-account' && (
            <>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="tx-amount" className="block text-sm font-medium text-slate-300">
                    Amount (Integer PKR)
                  </label>
                  {availableLimit !== null && availableLimit > 0 && (
                    <button
                      type="button"
                      onClick={handleUseMax}
                      className="text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Use max ({formatPKR(availableLimit)})
                    </button>
                  )}
                </div>
                <input
                  id="tx-amount"
                  type="number"
                  step={1}
                  min={1}
                  required
                  autoFocus
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="e.g., 2500"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {PRESET_AMOUNTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleAddPreset(preset)}
                      className="px-2.5 py-1 text-xs font-mono tabular-nums font-medium text-slate-300 bg-[#18212C] hover:bg-[#222E3D] border border-[#263240] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      +{preset.toLocaleString('en-US')}
                    </button>
                  ))}
                </div>
              </div>

              {modal.kind === 'income' && (
                <div>
                  <label htmlFor="tx-sender" className="block text-sm font-medium text-slate-300 mb-1.5">
                    Sender Account Number <span className="text-xs text-slate-500">(Optional)</span>
                  </label>
                  <input
                    id="tx-sender"
                    type="text"
                    maxLength={32}
                    value={senderAccountNumber}
                    onChange={(e) => setSenderAccountNumber(e.target.value)}
                    placeholder="e.g. PK88MEZN0001234567"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    If linked in Automation, incoming deposits from this sender route straight to that Sub-account or Envelope.
                  </p>
                </div>
              )}

              <div>
                <label htmlFor="tx-desc" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Note / Description
                </label>
                <input
                  id="tx-desc"
                  type="text"
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional reference note"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Live Balance Preview & Guard */}
              {parsedAmount !== null && (
                <div className="pt-3 border-t border-[#1E2732] text-xs space-y-1">
                  {exceedsLimit ? (
                    <div className="flex items-center gap-1.5 text-red-400 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="font-mono tabular-nums">
                        Exceeds available limit ({formatPKR(availableLimit ?? 0)})
                      </span>
                    </div>
                  ) : modal.kind === 'income' ? (
                    <div className="flex items-center justify-between text-slate-400">
                      <span>New unallocated balance</span>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                        {formatPKR(unallocatedBalance + parsedAmount)}
                      </span>
                    </div>
                  ) : modal.kind === 'allocate' && selectedAccount ? (
                    <div className="flex items-center justify-between text-slate-400">
                      <span>New {selectedAccount.name} balance</span>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                        {formatPKR(selectedAccount.balance + parsedAmount)}
                      </span>
                    </div>
                  ) : modal.kind === 'expense' && selectedAccount ? (
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Remaining in {selectedAccount.name}</span>
                      <span className="font-mono font-semibold text-slate-100 tabular-nums">
                        {formatPKR(selectedAccount.balance - parsedAmount)}
                      </span>
                    </div>
                  ) : modal.kind === 'transfer' &&
                    selectedFromAccount &&
                    (toAccountId === 'unallocated' || selectedToAccount) ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-slate-400">
                        <span>Remaining in {selectedFromAccount.name}</span>
                        <span className="font-mono font-semibold text-slate-100 tabular-nums">
                          {formatPKR(selectedFromAccount.balance - parsedAmount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-400">
                        <span>
                          {toAccountId === 'unallocated'
                            ? 'New Unallocated Balance'
                            : `New ${selectedToAccount!.name} balance`}
                        </span>
                        <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                          {formatPKR(
                            (toAccountId === 'unallocated'
                              ? unallocatedBalance
                              : selectedToAccount!.balance) + parsedAmount
                          )}
                        </span>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}

          <div className="pt-3 flex items-center justify-end gap-3 border-t border-[#222C38]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-300 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`px-4 py-2 text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer ${
                modal.kind === 'delete-account'
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
            >
              {submitting
                ? 'Saving...'
                : modal.kind === 'delete-account'
                  ? 'Remove Account'
                  : 'Confirm'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
