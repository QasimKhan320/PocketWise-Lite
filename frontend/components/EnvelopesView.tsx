import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Plus,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatPKR } from '../api.ts';
import { DashboardData, VirtualAccount } from '../types.ts';
import { ModalKind } from './ActionModal.tsx';

interface EnvelopesViewProps {
  data: DashboardData | null;
  loading: boolean;
  onOpenModal: (modal: ModalKind) => void;
}

export function EnvelopesView({ data, loading, onOpenModal }: EnvelopesViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-32 bg-[#131A22] border border-[#222C38] rounded-xl p-5 animate-pulse">
              <div className="h-3 w-28 bg-[#1E2732] rounded" />
              <div className="mt-4 h-7 w-40 bg-[#1E2732] rounded" />
              <div className="mt-3 h-3 w-36 bg-[#18212C] rounded" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { balances, accounts } = data;
  const allocatedRatio =
    balances.totalBalance > 0
      ? Math.round((balances.allocatedBalance / balances.totalBalance) * 100)
      : 0;
  const unallocatedRatio = balances.totalBalance > 0 ? 100 - allocatedRatio : 0;

  return (
    <div className="space-y-8">
      {/* Balance Summary & Allocation Bar */}
      <section aria-label="Envelope balances" className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 flex flex-col justify-between">
            <div className="text-xs font-medium text-slate-400">Total Balance</div>
            <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold text-slate-100 tabular-nums tracking-tight">
              {formatPKR(balances.totalBalance)}
            </div>
            <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
              {balances.invariantValid && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              )}
              <span>
                {balances.invariantValid
                  ? 'Invariant verified: Unallocated + Allocated'
                  : 'Ledger check pending'}
              </span>
            </div>
          </div>

          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Unallocated Balance</span>
              {balances.totalBalance > 0 && (
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {unallocatedRatio}%
                </span>
              )}
            </div>
            <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold text-emerald-400 tabular-nums tracking-tight">
              {formatPKR(balances.unallocatedBalance)}
            </div>
            <div className="mt-3 text-xs text-slate-400">
              Available to assign into spending envelopes
            </div>
          </div>

          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">Allocated Balance</span>
              {balances.totalBalance > 0 && (
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {allocatedRatio}%
                </span>
              )}
            </div>
            <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold text-slate-100 tabular-nums tracking-tight">
              {formatPKR(balances.allocatedBalance)}
            </div>
            <div className="mt-3 text-xs text-slate-400 font-mono tabular-nums">
              Envelopes: {formatPKR(balances.envelopesBalance)} · Sub-accounts:{' '}
              {formatPKR(balances.subAccountsBalance)}
            </div>
          </div>
        </div>

        <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-300">Envelope Allocation Split</span>
              <span className="font-mono text-slate-400 tabular-nums">
                Allocated {allocatedRatio}% · Unallocated {unallocatedRatio}%
              </span>
            </div>
            <div className="h-2 w-full bg-[#0F141B] rounded-full overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{ width: `${allocatedRatio}%` }}
              />
              <div
                className="h-full bg-slate-600 transition-all duration-200"
                style={{ width: `${unallocatedRatio}%` }}
              />
            </div>
          </div>

          <div className="pt-3.5 border-t border-[#1E2732] flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenModal({ kind: 'income' })}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowDownLeft className="w-4 h-4" />
              Record Income
            </button>
            <button
              type="button"
              disabled={accounts.length === 0 || balances.unallocatedBalance <= 0}
              onClick={() => onOpenModal({ kind: 'allocate' })}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] disabled:opacity-40 text-slate-100 text-sm font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wallet className="w-4 h-4 text-emerald-400" />
              Allocate Funds
            </button>
            <button
              type="button"
              disabled={accounts.length === 0 || balances.allocatedBalance <= 0}
              onClick={() => onOpenModal({ kind: 'transfer' })}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] disabled:opacity-40 text-slate-100 text-sm font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4 text-slate-300" />
              Transfer
            </button>
            <button
              type="button"
              disabled={accounts.length === 0 || balances.allocatedBalance <= 0}
              onClick={() => onOpenModal({ kind: 'expense' })}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] disabled:opacity-40 text-slate-100 text-sm font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4 text-slate-300" />
              Record Expense
            </button>
          </div>
        </div>
      </section>

      {/* Envelopes Grid */}
      <section aria-label="Virtual envelopes">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Virtual Envelopes</h2>
            <p className="text-sm text-slate-400">
              Unlimited virtual budget partitions with no account numbers or cards (use Sub-accounts for 16-digit account numbers, cards, and delegate access).
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenModal({ kind: 'create-account' })}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-100 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4 text-emerald-400" />
            New Envelope
          </button>
        </div>

        {accounts.length === 0 ? (
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-10 text-center">
            <h3 className="text-base font-semibold text-slate-100">No virtual envelopes</h3>
            <p className="mt-1 text-sm text-slate-400 max-w-md mx-auto">
              Create a virtual envelope such as Food, Bills, or Savings to start allocating your PKR balance.
            </p>
            <button
              type="button"
              onClick={() => onOpenModal({ kind: 'create-account' })}
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create First Envelope
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {accounts.map((acc: VirtualAccount) => {
              const sharePct =
                balances.allocatedBalance > 0
                  ? Math.round((acc.balance / balances.allocatedBalance) * 100)
                  : 0;
              const isEmpty = acc.balance <= 0;

              return (
                <div
                  key={acc.id}
                  className="bg-[#131A22] border border-[#222C38] hover:border-[#324052] rounded-xl p-5 flex flex-col justify-between transition-colors duration-150"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-slate-100 truncate">
                          {acc.name}
                        </h3>
                        <div className="mt-0.5 text-xs text-slate-400">
                          {acc.isDefault ? 'Starter envelope' : 'Custom envelope'}
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono tabular-nums">
                            {isEmpty ? 'Empty (0 PKR)' : `${sharePct}% of allocated`}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenModal({ kind: 'delete-account', account: acc })}
                        title={`Remove ${acc.name}`}
                        aria-label={`Remove ${acc.name}`}
                        className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-950/50 rounded-lg transition-colors duration-150 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div
                      className={`mt-4 font-mono text-2xl font-semibold tabular-nums tracking-tight ${
                        isEmpty ? 'text-slate-500' : 'text-slate-100'
                      }`}
                    >
                      {formatPKR(acc.balance)}
                    </div>

                    <div className="mt-3 h-1.5 w-full bg-[#0F141B] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full transition-all duration-200"
                        style={{ width: `${Math.min(100, sharePct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-5 pt-3.5 border-t border-[#1E2732] flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isEmpty}
                      onClick={() => onOpenModal({ kind: 'expense', defaultAccountId: acc.id })}
                      className="flex-1 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0F141B] hover:bg-[#18212C] disabled:opacity-40 border border-[#263240] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Spend
                    </button>
                    <button
                      type="button"
                      disabled={isEmpty}
                      onClick={() => onOpenModal({ kind: 'transfer', defaultFromAccountId: acc.id })}
                      className="flex-1 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0F141B] hover:bg-[#18212C] disabled:opacity-40 border border-[#263240] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Transfer
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
