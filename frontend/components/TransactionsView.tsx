import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
} from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import {
  PaginatedTransactionsResponse,
  SubAccountItem,
  TransactionType,
  VirtualAccount,
} from '../types.ts';

interface TransactionsViewProps {
  token: string;
  accounts: VirtualAccount[];
  refreshSignal: number;
  initialSearch?: string;
}

const TYPE_OPTIONS: Array<{ value: '' | TransactionType; label: string }> = [
  { value: '', label: 'All Types' },
  { value: 'income', label: 'Income' },
  { value: 'allocation', label: 'Allocation' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'expense', label: 'Expense' },
  { value: 'payment', label: 'Payment' },
  { value: 'reclaim', label: 'Reclaim' },
];

function TxTypeIcon({ type }: { type: TransactionType }) {
  if (type === 'income' || type === 'reclaim') {
    return <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />;
  }
  if (type === 'expense' || type === 'payment') {
    return <ArrowUpRight className="w-3.5 h-3.5 text-red-400 shrink-0" aria-hidden="true" />;
  }
  return <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />;
}

export function TransactionsView({
  token,
  accounts,
  refreshSignal,
  initialSearch = '',
}: TransactionsViewProps) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [typeFilter, setTypeFilter] = useState<'' | TransactionType>('');
  const [accountFilter, setAccountFilter] = useState('');
  const [subAccounts, setSubAccounts] = useState<SubAccountItem[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [data, setData] = useState<PaginatedTransactionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSearch(initialSearch);
    setDebouncedSearch(initialSearch);
    setPage(1);
  }, [initialSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ subAccounts: SubAccountItem[] }>('/api/sub-accounts', { token })
      .then((res) => {
        if (!cancelled) {
          setSubAccounts(res.subAccounts);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, refreshSignal]);

  const loadTransactions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (typeFilter) params.set('type', typeFilter);
      if (accountFilter) params.set('accountId', accountFilter);
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());

      const res = await apiRequest<PaginatedTransactionsResponse>(
        `/api/transactions?${params.toString()}`,
        { token }
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load transactions.');
    } finally {
      setLoading(false);
    }
  }, [token, page, limit, typeFilter, accountFilter, debouncedSearch]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions, refreshSignal]);

  const hasActiveFilters = Boolean(typeFilter || accountFilter || search.trim());

  const handleResetFilters = () => {
    setTypeFilter('');
    setAccountFilter('');
    setSearch('');
    setDebouncedSearch('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Transaction Ledger</h2>
          <p className="text-sm text-slate-400">
            Filter dynamically across your Main Account, all Sub-accounts, and every Virtual Envelope.
          </p>
        </div>
        {data && (
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {data.total.toLocaleString('en-US')} total records · {data.queryDurationMs} ms
          </div>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0F141B] border border-[#222C38] rounded-lg w-fit">
          {TYPE_OPTIONS.map((opt) => {
            const active = typeFilter === opt.value;
            return (
              <button
                key={opt.value || 'all'}
                type="button"
                onClick={() => {
                  setTypeFilter(opt.value);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1D2733] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search description or category..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <select
            aria-label="Filter by account, sub-account, or envelope"
            value={accountFilter}
            onChange={(e) => {
              setAccountFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
          >
            <option value="">All Accounts</option>
            <option value="main">Main Account</option>
            {subAccounts.length > 0 && (
              <optgroup label="Sub-accounts">
                {subAccounts.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    Sub: {sub.name} (••{sub.subAccountNumber.slice(-4)})
                  </option>
                ))}
              </optgroup>
            )}
            {accounts.length > 0 && (
              <optgroup label="Virtual Envelopes">
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    Env: {acc.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <select
            aria-label="Rows per page"
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 font-mono tabular-nums"
          >
            <option value={15}>15 / page</option>
            <option value={20}>20 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Paginated Ledger Table */}
      <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 bg-[#18212C] rounded animate-pulse" />
            ))}
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-400">
              {hasActiveFilters
                ? 'No transactions match the current filters.'
                : 'No transactions have been recorded yet.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Category / Route</th>
                  <th className="py-2.5 px-4">Description</th>
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C2530] text-sm">
                {data.items.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#18212C]/70 transition-colors">
                    <td className="py-2.5 px-4 font-medium text-slate-200 capitalize whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <TxTypeIcon type={tx.type} />
                        {tx.type}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                      {tx.fromAccountName && tx.toAccountName
                        ? `${tx.fromAccountName} → ${tx.toAccountName}`
                        : tx.categoryName}
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 max-w-md truncate">
                      {tx.description}
                      {tx.isBulkSeed ? ' · Bulk Seed' : ''}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(tx.createdAt).toLocaleString()}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono font-medium text-right tabular-nums whitespace-nowrap ${
                        tx.type === 'income' || tx.type === 'reclaim'
                          ? 'text-emerald-400'
                          : tx.type === 'expense' || tx.type === 'payment'
                            ? 'text-red-400'
                            : 'text-slate-100'
                      }`}
                    >
                      {tx.type === 'income' || tx.type === 'reclaim'
                        ? '+'
                        : tx.type === 'expense' || tx.type === 'payment'
                          ? '-'
                          : ''}
                      {formatPKR(tx.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        {data && data.total > 0 && (
          <div className="px-4 py-3 border-t border-[#222C38] bg-[#0F141B] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
            <div className="font-mono tabular-nums">
              Page {data.page.toLocaleString('en-US')} of {data.totalPages.toLocaleString('en-US')} · Showing{' '}
              {data.items.length} of {data.total.toLocaleString('en-US')} entries
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage(1)}
                className="px-2.5 py-1.5 bg-[#131A22] border border-[#263240] rounded-md hover:bg-[#18212C] disabled:opacity-40 font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                First
              </button>
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#131A22] border border-[#263240] rounded-md hover:bg-[#18212C] disabled:opacity-40 font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={page >= data.totalPages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#131A22] border border-[#263240] rounded-md hover:bg-[#18212C] disabled:opacity-40 font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={page >= data.totalPages || loading}
                onClick={() => setPage(data.totalPages)}
                className="px-2.5 py-1.5 bg-[#131A22] border border-[#263240] rounded-md hover:bg-[#18212C] disabled:opacity-40 font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Last
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
