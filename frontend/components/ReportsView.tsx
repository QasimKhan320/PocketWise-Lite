import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest, formatPKR } from '../api.ts';
import { SpendingReportResponse } from '../types.ts';

interface ReportsViewProps {
  token: string;
  refreshSignal: number;
}

const SEGMENT_HEX = ['#10B981', '#34D399', '#2DD4BF', '#94A3B8', '#475569'];
const SEGMENT_COLORS = [
  'bg-emerald-500',
  'bg-emerald-300',
  'bg-teal-400',
  'bg-slate-400',
  'bg-slate-600',
];

type RangeFilter = '7d' | '30d' | '90d' | '1y' | 'all';
type ScopeFilter = 'all' | 'main' | 'sub_accounts' | 'envelopes';
type TypeFilter = 'expenses' | 'income' | 'all';

function formatCompact(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
  return String(val);
}

export function ReportsView({ token, refreshSignal }: ReportsViewProps) {
  const [range, setRange] = useState<RangeFilter>('all');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [txType, setTxType] = useState<TypeFilter>('expenses');
  const [hoveredCat, setHoveredCat] = useState<string | null>(null);

  const [report, setReport] = useState<SpendingReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ range, scope, txType });
      const res = await apiRequest<SpendingReportResponse>(
        `/api/reports/spending?${params.toString()}`,
        { token }
      );
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load spending report.');
    } finally {
      setLoading(false);
    }
  }, [token, range, scope, txType]);

  useEffect(() => {
    void loadReport();
  }, [loadReport, refreshSignal]);

  const totalTxCount = report?.summaryByType.reduce((acc, row) => acc + row.count, 0) ?? 0;
  const topCategory = report?.categories[0] ?? null;

  // Compute SVG Donut arcs
  const donutSize = 190;
  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  const cashflowSeries = report?.cashflowSeries || [];
  const maxCashflow = Math.max(
    1,
    ...cashflowSeries.map((c) => Math.max(c.income, c.spending))
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Analytics &amp; Cashflow Reports</h2>
          <p className="text-sm text-slate-400">
            Visual breakdown of income, spending, and category distribution with real-time filters.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadReport()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-200 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0F141B] border border-[#222C38] rounded-lg">
          {(
            [
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: '90d', label: '90D' },
              { id: '1y', label: '1Y' },
              { id: 'all', label: 'All Time' },
            ] as Array<{ id: RangeFilter; label: string }>
          ).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRange(r.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                range === r.id ? 'bg-[#1D2733] text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by account scope"
            value={scope}
            onChange={(e) => setScope(e.target.value as ScopeFilter)}
            className="px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
          >
            <option value="all">All Accounts &amp; Envelopes</option>
            <option value="main">Main Account Only</option>
            <option value="sub_accounts">Sub-accounts Only</option>
            <option value="envelopes">Virtual Envelopes Only</option>
          </select>

          <select
            aria-label="Filter category breakdown type"
            value={txType}
            onChange={(e) => setTxType(e.target.value as TypeFilter)}
            className="px-3 py-1.5 text-xs bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
          >
            <option value="expenses">Expenses &amp; Payments</option>
            <option value="income">Income Streams</option>
            <option value="all">Combined Activity</option>
          </select>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/35 text-sm text-red-300">
          {error}
        </div>
      )}

      {loading && !report ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-24 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
            ))}
          </div>
          <div className="h-64 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
        </div>
      ) : report ? (
        <>
          {/* Summary Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
              <div className="text-xs font-medium text-slate-400">
                {txType === 'income' ? 'Filtered Income' : 'Filtered Total'}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                {formatPKR(report.grandTotalSpent)}
              </div>
            </div>
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
              <div className="text-xs font-medium text-slate-400">Top Category</div>
              <div className="mt-1.5 text-xl font-semibold text-slate-100 truncate">
                {topCategory ? topCategory.category : 'None'}
              </div>
              {topCategory && (
                <div className="mt-0.5 font-mono text-xs text-emerald-400 tabular-nums">
                  {formatPKR(topCategory.totalSpent)}
                </div>
              )}
            </div>
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
              <div className="text-xs font-medium text-slate-400">Period Income vs Out</div>
              <div className="mt-1.5 font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                +{formatPKR(report.totalIncome ?? 0)}
              </div>
              <div className="font-mono text-xs text-red-400 tabular-nums">
                -{formatPKR(report.totalSpending ?? 0)}
              </div>
            </div>
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5">
              <div className="text-xs font-medium text-slate-400">Matching Operations</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                {totalTxCount.toLocaleString('en-US')}
              </div>
            </div>
          </div>

          {/* Dual Analytics Charts Row: Category Donut + Income vs Spending Bars */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* SVG Donut Chart */}
            <section className="lg:col-span-5 bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100">Category Share</h3>
                <p className="text-xs text-slate-400">Hover a segment to inspect PKR share.</p>
              </div>

              {report.categories.length === 0 || report.grandTotalSpent <= 0 ? (
                <div className="h-52 flex items-center justify-center text-xs text-slate-400">
                  No category data in this filter range.
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row items-center gap-6">
                  <div className="relative shrink-0">
                    <svg
                      width={donutSize}
                      height={donutSize}
                      viewBox={`0 0 ${donutSize} ${donutSize}`}
                      className="-rotate-90"
                    >
                      <circle
                        cx={donutSize / 2}
                        cy={donutSize / 2}
                        r={radius}
                        fill="none"
                        stroke="#0F141B"
                        strokeWidth={22}
                      />
                      {report.categories.map((cat, idx) => {
                        const fraction = cat.totalSpent / report.grandTotalSpent;
                        const segLen = fraction * circumference;
                        const offset = -runningOffset;
                        runningOffset += segLen;
                        const isHovered = hoveredCat === cat.category;
                        return (
                          <circle
                            key={cat.category}
                            cx={donutSize / 2}
                            cy={donutSize / 2}
                            r={radius}
                            fill="none"
                            stroke={SEGMENT_HEX[idx % SEGMENT_HEX.length]}
                            strokeWidth={isHovered ? 26 : 22}
                            strokeDasharray={`${segLen} ${circumference}`}
                            strokeDashoffset={offset}
                            className="transition-all duration-150 cursor-pointer"
                            onMouseEnter={() => setHoveredCat(cat.category)}
                            onMouseLeave={() => setHoveredCat(null)}
                          />
                        );
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                      <span className="text-[11px] text-slate-400 truncate max-w-[100px]">
                        {hoveredCat || 'Total'}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-100 tabular-nums">
                        {formatCompact(
                          hoveredCat
                            ? report.categories.find((c) => c.category === hoveredCat)?.totalSpent ??
                                report.grandTotalSpent
                            : report.grandTotalSpent
                        )}{' '}
                        PKR
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 w-full space-y-2 max-h-48 overflow-y-auto pr-1">
                    {report.categories.map((cat, idx) => {
                      const pct = Math.round((cat.totalSpent / report.grandTotalSpent) * 100);
                      return (
                        <div
                          key={cat.category}
                          onMouseEnter={() => setHoveredCat(cat.category)}
                          onMouseLeave={() => setHoveredCat(null)}
                          className="flex items-center justify-between gap-2 text-xs py-1 cursor-default"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                                SEGMENT_COLORS[idx % SEGMENT_COLORS.length]
                              }`}
                            />
                            <span className="text-slate-200 truncate">{cat.category}</span>
                          </div>
                          <span className="font-mono text-slate-400 tabular-nums shrink-0">
                            {pct}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* SVG Income vs Spending Comparison Bar Chart */}
            <section className="lg:col-span-7 bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    Income vs. Spending Trend
                  </h3>
                  <p className="text-xs text-slate-400">
                    Side-by-side inflow and outflow across active periods.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Income
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-red-500" />
                    Spending
                  </span>
                </div>
              </div>

              {cashflowSeries.length === 0 ? (
                <div className="h-52 flex items-center justify-center text-xs text-slate-400">
                  Record income or expenses to see comparison bars.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <svg viewBox="0 0 560 210" className="w-full h-52 min-w-[360px]">
                    {[0.25, 0.5, 0.75, 1].map((r) => {
                      const y = 175 - r * 145;
                      return (
                        <g key={r}>
                          <line
                            x1={45}
                            x2={548}
                            y1={y}
                            y2={y}
                            stroke="#1E2732"
                            strokeDasharray="3 4"
                          />
                          <text
                            x={40}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-slate-500 font-mono text-[10px]"
                          >
                            {formatCompact(Math.round(maxCashflow * r))}
                          </text>
                        </g>
                      );
                    })}
                    <line x1={45} x2={548} y1={175} y2={175} stroke="#263240" />

                    {cashflowSeries.map((bucket, idx) => {
                      const slotW = (548 - 55) / cashflowSeries.length;
                      const cx = 55 + idx * slotW + slotW / 2;
                      const barW = Math.min(18, Math.max(6, slotW * 0.28));
                      const incH = bucket.income > 0 ? Math.max(3, (bucket.income / maxCashflow) * 145) : 0;
                      const spH = bucket.spending > 0 ? Math.max(3, (bucket.spending / maxCashflow) * 145) : 0;

                      return (
                        <g key={bucket.label}>
                          {incH > 0 && (
                            <rect
                              x={cx - barW - 1.5}
                              y={175 - incH}
                              width={barW}
                              height={incH}
                              rx={2}
                              fill="#10B981"
                            >
                              <title>{`${bucket.label} Income: ${formatPKR(bucket.income)}`}</title>
                            </rect>
                          )}
                          {spH > 0 && (
                            <rect
                              x={cx + 1.5}
                              y={175 - spH}
                              width={barW}
                              height={spH}
                              rx={2}
                              fill="#EF4444"
                            >
                              <title>{`${bucket.label} Spending: ${formatPKR(bucket.spending)}`}</title>
                            </rect>
                          )}
                          <text
                            x={cx}
                            y={195}
                            textAnchor="middle"
                            className="fill-slate-400 font-mono text-[10px]"
                          >
                            {bucket.label.length > 7 ? bucket.label.slice(5) : bucket.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </section>
          </div>

          {/* Detailed Category Progress Bars */}
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#222C38]">
              <div>
                <h3 className="text-base font-semibold text-slate-100">Category Detail Breakdown</h3>
                <p className="text-xs text-slate-400">
                  Sorted descending by total PKR volume for the active filters
                </p>
              </div>
              <div className="font-mono text-base font-semibold text-emerald-400 tabular-nums">
                Total: {formatPKR(report.grandTotalSpent)}
              </div>
            </div>

            {report.categories.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-400">
                No matching transactions in this filter view.
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                {report.categories.map((cat, idx) => {
                  const pct =
                    report.grandTotalSpent > 0
                      ? Math.round((cat.totalSpent / report.grandTotalSpent) * 100)
                      : 0;
                  return (
                    <div key={cat.category} className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-sm font-semibold text-slate-100">
                          {cat.category}
                          <span className="ml-2 font-normal text-xs text-slate-400 font-mono tabular-nums">
                            {cat.transactionCount} {cat.transactionCount === 1 ? 'tx' : 'txs'} · Avg{' '}
                            {formatPKR(cat.avgSpend)} · Max {formatPKR(cat.maxSpend)}
                            {cat.accountActive && cat.currentAccountBalance !== null
                              ? ` · Remaining ${formatPKR(cat.currentAccountBalance)}`
                              : ''}
                          </span>
                        </div>
                        <div className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                          {formatPKR(cat.totalSpent)} ({pct}%)
                        </div>
                      </div>
                      <div className="h-2 w-full bg-[#0F141B] rounded-full overflow-hidden">
                        <div
                          className={`h-full ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]} rounded-full transition-all duration-200`}
                          style={{ width: `${Math.max(2, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Operation Volume Summary */}
          <div className="bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-[#222C38]">
              <h3 className="text-base font-semibold text-slate-100">Ledger Flow Summary by Type</h3>
            </div>
            {report.summaryByType.length === 0 ? (
              <div className="p-6 text-sm text-slate-400">No ledger flows recorded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#222C38] bg-[#0F141B] text-xs font-medium text-slate-400">
                      <th className="py-2.5 px-6">Operation Type</th>
                      <th className="py-2.5 px-6 text-right">Transaction Count</th>
                      <th className="py-2.5 px-6 text-right">Total Volume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1C2530] text-sm">
                    {report.summaryByType.map((row) => (
                      <tr key={row.type} className="hover:bg-[#18212C]/70 transition-colors">
                        <td className="py-2.5 px-6 font-medium text-slate-100 capitalize">
                          {row.type}
                        </td>
                        <td className="py-2.5 px-6 text-right font-mono text-slate-300 tabular-nums">
                          {row.count.toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-6 text-right font-mono font-medium text-emerald-400 tabular-nums">
                          {formatPKR(row.totalAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
