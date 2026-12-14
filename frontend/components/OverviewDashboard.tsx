import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  PlusCircle,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { formatPKR } from '../api.ts';
import {
  BalanceSeriesPoint,
  DashboardData,
  DashboardPeriod,
  TransactionItem,
} from '../types.ts';
import { ModalKind } from './ActionModal.tsx';

interface OverviewDashboardProps {
  data: DashboardData | null;
  loading: boolean;
  period: DashboardPeriod;
  onPeriodChange: (period: DashboardPeriod) => void;
  onOpenModal: (modal: ModalKind) => void;
  onViewAllTransactions: () => void;
  onManageEnvelopes: () => void;
}

const PERIOD_OPTIONS: Array<{ id: DashboardPeriod; label: string }> = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
];

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatCompactPKR(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function TxBadgeIcon({ type }: { type: TransactionItem['type'] }) {
  if (type === 'income' || type === 'reclaim') {
    return (
      <div className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
        <ArrowDownLeft className="w-4 h-4 text-emerald-400" aria-hidden="true" />
      </div>
    );
  }
  if (type === 'expense' || type === 'payment') {
    return (
      <div className="w-9 h-9 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-center shrink-0">
        <ArrowUpRight className="w-4 h-4 text-red-400" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className="w-9 h-9 rounded-lg bg-[#0F141B] border border-[#263240] flex items-center justify-center shrink-0">
      <ArrowLeftRight className="w-4 h-4 text-slate-300" aria-hidden="true" />
    </div>
  );
}

interface AssetsChartProps {
  points: BalanceSeriesPoint[];
  onRecordIncome: () => void;
}

function AssetsTrajectoryChart({ points, onRecordIncome }: AssetsChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (points.length === 0) return null;

    const width = 620;
    const height = 240;
    const padLeft = 52;
    const padRight = 16;
    const padTop = 22;
    const padBottom = 34;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const balances = points.map((p) => p.balance);
    const minVal = Math.min(...balances);
    const maxVal = Math.max(...balances);
    const range = maxVal - minVal;
    const maxFlow = Math.max(
      1,
      ...points.map((p) => Math.max(p.income || 0, p.spending || 0))
    );

    const coords = points.map((pt, i) => {
      const x =
        points.length === 1
          ? padLeft + plotW / 2
          : padLeft + (i / (points.length - 1)) * plotW;
      const ratio = range === 0 ? 0.55 : (pt.balance - minVal) / range;
      const y = padTop + (1 - ratio) * (plotH * 0.85);
      const incBarH = pt.income > 0 ? Math.max(4, (pt.income / maxFlow) * (plotH * 0.24)) : 0;
      const spendBarH =
        pt.spending > 0 ? Math.max(4, (pt.spending / maxFlow) * (plotH * 0.24)) : 0;
      return { x, y, incBarH, spendBarH, pt };
    });

    const linePath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const baseY = height - padBottom;
    const areaPath =
      coords.length > 1
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
        : '';

    const yTicks = [
      { value: maxVal, y: padTop },
      { value: Math.round((maxVal + minVal) / 2), y: padTop + plotH * 0.425 },
      { value: minVal, y: padTop + plotH * 0.85 },
    ];

    return { width, height, padLeft, padRight, padBottom, baseY, coords, linePath, areaPath, yTicks };
  }, [points]);

  if (!chart) {
    return (
      <div className="h-56 flex flex-col items-center justify-center text-center px-4">
        <p className="text-sm text-slate-400">
          No balance movements yet. Record income to plot your asset trajectory.
        </p>
        <button
          type="button"
          onClick={onRecordIncome}
          className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Record First Income
        </button>
      </div>
    );
  }

  const activeIdx =
    hoveredIdx !== null && chart.coords[hoveredIdx] ? hoveredIdx : chart.coords.length - 1;
  const activeCoord = chart.coords[activeIdx];
  const tooltipOnLeft = activeCoord.x > chart.width * 0.6;
  const labelStride = Math.max(1, Math.ceil(chart.coords.length / 6));

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        className="w-full h-60 overflow-visible select-none"
        role="img"
        aria-label="Dynamic balance and cashflow trajectory chart"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <linearGradient id="pocketwiseMintArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal Gridlines & Y-Axis Ticks */}
        {chart.yTicks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={chart.padLeft}
              x2={chart.width - chart.padRight}
              y1={tick.y}
              y2={tick.y}
              stroke="#1E2732"
              strokeWidth={1}
              strokeDasharray="3 4"
            />
            <text
              x={chart.padLeft - 8}
              y={tick.y + 3}
              textAnchor="end"
              className="fill-slate-500 font-mono text-[10px]"
            >
              {formatCompactPKR(tick.value)}
            </text>
          </g>
        ))}

        {/* Baseline axis */}
        <line
          x1={chart.padLeft}
          x2={chart.width - chart.padRight}
          y1={chart.baseY}
          y2={chart.baseY}
          stroke="#222C38"
          strokeWidth={1}
        />

        {/* Income vs Spending Mini-bars per bucket */}
        {chart.coords.map((c, idx) => (
          <g key={`bars-${idx}`}>
            {c.incBarH > 0 && (
              <rect
                x={c.x - 4.5}
                y={chart.baseY - c.incBarH}
                width={4}
                height={c.incBarH}
                rx={1.5}
                fill="#10B981"
                fillOpacity={0.5}
              />
            )}
            {c.spendBarH > 0 && (
              <rect
                x={c.x + 0.5}
                y={chart.baseY - c.spendBarH}
                width={4}
                height={c.spendBarH}
                rx={1.5}
                fill="#EF4444"
                fillOpacity={0.5}
              />
            )}
          </g>
        ))}

        {chart.areaPath && <path d={chart.areaPath} fill="url(#pocketwiseMintArea)" />}

        <path
          d={chart.linePath}
          fill="none"
          stroke="#10B981"
          strokeWidth={2.35}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Active vertical guide */}
        <line
          x1={activeCoord.x}
          x2={activeCoord.x}
          y1={14}
          y2={chart.baseY}
          stroke="#2A3746"
          strokeWidth={1}
          strokeDasharray="3 3"
        />

        {/* X-Axis Labels */}
        {chart.coords.map((c, idx) => {
          const showLabel = idx % labelStride === 0 || idx === chart.coords.length - 1;
          if (!showLabel) return null;
          return (
            <text
              key={`xlab-${idx}`}
              x={c.x}
              y={chart.height - 10}
              textAnchor="middle"
              className={`font-mono text-[10px] ${
                idx === activeIdx ? 'fill-emerald-400 font-semibold' : 'fill-slate-500'
              }`}
            >
              {c.pt.label || ''}
            </text>
          );
        })}

        {/* Active point marker */}
        <circle cx={activeCoord.x} cy={activeCoord.y} r={7} fill="#10B981" fillOpacity={0.22} />
        <circle
          cx={activeCoord.x}
          cy={activeCoord.y}
          r={4}
          fill="#10B981"
          stroke="#0B0F14"
          strokeWidth={2}
        />

        {/* Interactive hit targets per point */}
        {chart.coords.map((c, idx) => (
          <rect
            key={`${c.pt.timestamp}-${idx}`}
            x={c.x - 14}
            y={10}
            width={28}
            height={chart.baseY - 10}
            fill="transparent"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredIdx(idx)}
            onFocus={() => setHoveredIdx(idx)}
            tabIndex={0}
            aria-label={`${c.pt.label}: ${formatPKR(c.pt.balance)}`}
          />
        ))}
      </svg>

      {/* Rich Floating Callout Tooltip */}
      <div
        className="pointer-events-none absolute top-2 bg-[#0F141B]/95 border border-[#263240] rounded-lg px-3 py-2 shadow-xl min-w-[175px]"
        style={{
          left: tooltipOnLeft ? 'auto' : `${Math.min(68, Math.max(9, (activeCoord.x / chart.width) * 100))}%`,
          right: tooltipOnLeft
            ? `${Math.min(68, Math.max(4, ((chart.width - activeCoord.x) / chart.width) * 100))}%`
            : 'auto',
        }}
      >
        <div className="text-[11px] font-mono text-slate-400 tabular-nums">
          {activeCoord.pt.label}
        </div>
        <div className="text-sm font-mono font-semibold text-slate-100 tabular-nums">
          {formatPKR(activeCoord.pt.balance)}
        </div>
        <div className="mt-1 flex items-center gap-3 text-[11px] font-mono tabular-nums">
          <span className="text-emerald-400">+{formatCompactPKR(activeCoord.pt.income)}</span>
          <span className="text-red-400">-{formatCompactPKR(activeCoord.pt.spending)}</span>
        </div>
      </div>
    </div>
  );
}

export function OverviewDashboard({
  data,
  loading,
  period,
  onPeriodChange,
  onOpenModal,
  onViewAllTransactions,
  onManageEnvelopes,
}: OverviewDashboardProps) {
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const quickMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!quickMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (quickMenuRef.current && !quickMenuRef.current.contains(e.target as Node)) {
        setQuickMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [quickMenuOpen]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-20 bg-[#131A22] border border-[#222C38] rounded-xl p-5 animate-pulse" />
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[0, 1].map((i) => (
                <div key={i} className="h-32 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
              ))}
            </div>
            <div className="h-72 bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
          </div>
          <div className="xl:col-span-5 h-[430px] bg-[#131A22] border border-[#222C38] rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { balances, summary, periodMetrics, balanceSeries, accounts, recentTransactions } = data;

  const groupedTransactions: Array<{ dateLabel: string; items: TransactionItem[] }> = [];
  for (const tx of recentTransactions) {
    const label = formatDateHeading(tx.createdAt);
    const existingGroup = groupedTransactions.find((g) => g.dateLabel === label);
    if (existingGroup) {
      existingGroup.items.push(tx);
    } else {
      groupedTransactions.push({ dateLabel: label, items: [tx] });
    }
  }

  const spendVsIncomePct =
    summary.totalIncome > 0 ? Math.round((summary.totalExpense / summary.totalIncome) * 100) : 0;
  const allocatedSharePct =
    balances.totalBalance > 0
      ? Math.round((balances.allocatedBalance / balances.totalBalance) * 100)
      : 0;

  return (
    <div className="space-y-7">
      {/* Top Hero Balance Strip */}
      <section
        aria-label="Total balance summary"
        className="flex flex-col sm:flex-row sm:items-end justify-between gap-4"
      >
        <div>
          <div className="font-mono text-3xl sm:text-[2.65rem] leading-none font-bold text-slate-100 tabular-nums tracking-tight">
            {formatPKR(balances.totalBalance)}
          </div>
          <p className="mt-2 text-sm text-slate-400">
            Total balance from all accounts{' '}
            <span className="font-mono font-semibold text-emerald-400">PKR</span>
            {balances.invariantValid && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {allocatedSharePct}% allocated
                </span>
              </>
            )}
          </p>
        </div>

        <div className="relative self-start sm:self-auto" ref={quickMenuRef}>
          <button
            type="button"
            onClick={() => setQuickMenuOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-200 hover:text-emerald-300 bg-[#131A22] border border-[#222C38] hover:border-[#324052] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4 text-emerald-400" />
            <span>Open an envelope or deposit</span>
          </button>

          {quickMenuOpen && (
            <div className="absolute right-0 mt-2 w-56 bg-[#131A22] border border-[#263240] rounded-xl shadow-2xl p-1.5 z-30">
              <button
                type="button"
                onClick={() => {
                  setQuickMenuOpen(false);
                  onOpenModal({ kind: 'income' });
                }}
                className="w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-[#18212C] rounded-lg transition-colors cursor-pointer"
              >
                Record Income Deposit
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickMenuOpen(false);
                  onOpenModal({ kind: 'create-account' });
                }}
                className="w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-[#18212C] rounded-lg transition-colors cursor-pointer"
              >
                Create Virtual Envelope
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Main Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-6">
          {/* Dynamic Income & Spendings KPI Pair */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">Income</span>
                <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              </div>
              <div className="font-mono text-2xl font-semibold text-slate-100 tabular-nums tracking-tight">
                {formatPKR(summary.totalIncome)}
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400 font-mono tabular-nums">
                  {summary.incomeCount.toLocaleString('en-US')}{' '}
                  {summary.incomeCount === 1 ? 'Transaction' : 'Transactions'}
                </span>
                <span className="font-mono font-medium text-emerald-400 tabular-nums">
                  {summary.incomeDeltaPct !== null
                    ? `${summary.incomeDeltaPct >= 0 ? '+' : ''}${summary.incomeDeltaPct}%`
                    : summary.incomeCount > 0
                      ? 'Recorded'
                      : '0%'}
                </span>
              </div>
            </div>

            <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">Spendings</span>
                <TrendingDown className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
              </div>
              <div className="font-mono text-2xl font-semibold text-slate-100 tabular-nums tracking-tight">
                {formatPKR(summary.totalExpense)}
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400 font-mono tabular-nums">
                  {summary.expenseCount.toLocaleString('en-US')}{' '}
                  {summary.expenseCount === 1 ? 'Transaction' : 'Transactions'}
                </span>
                <span className="font-mono font-medium text-red-400 tabular-nums">
                  {summary.expenseDeltaPct !== null
                    ? `${summary.expenseDeltaPct >= 0 ? '+' : ''}${summary.expenseDeltaPct}%`
                    : summary.totalIncome > 0
                      ? `${spendVsIncomePct}% of income`
                      : '0%'}
                </span>
              </div>
            </div>
          </div>

          {/* Your Assets Chart Card with Daily | Weekly | Monthly | Yearly selector */}
          <section
            aria-label="Your assets trajectory"
            className="bg-[#131A22] border border-[#222C38] rounded-xl p-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Your Assets</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                  <span className="text-emerald-400">
                    In: {formatPKR(periodMetrics?.income ?? 0)}
                  </span>
                  <span className="text-red-400">
                    Out: {formatPKR(periodMetrics?.spending ?? 0)}
                  </span>
                  <span className="text-slate-400">
                    Net: {(periodMetrics?.net ?? 0) >= 0 ? '+' : ''}
                    {formatPKR(periodMetrics?.net ?? 0)}
                  </span>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Chart timeframe"
                className="flex items-center gap-1 p-1 bg-[#0F141B] border border-[#222C38] rounded-lg self-start sm:self-auto"
              >
                {PERIOD_OPTIONS.map((opt) => {
                  const active = period === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onPeriodChange(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#1D2733] text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <AssetsTrajectoryChart
              points={balanceSeries}
              onRecordIncome={() => onOpenModal({ kind: 'income' })}
            />

            <div className="mt-4 pt-4 border-t border-[#1E2732] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-100 truncate">
                    {accounts.length} {accounts.length === 1 ? 'Envelope' : 'Envelopes'} &amp;{' '}
                    {balances.subAccountsCount}{' '}
                    {balances.subAccountsCount === 1 ? 'Sub-account' : 'Sub-accounts'}
                  </div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums">
                    Allocated: {formatPKR(balances.allocatedBalance)} (Subs:{' '}
                    {formatPKR(balances.subAccountsBalance)})
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-4">
                <div className="text-left sm:text-right">
                  <div className="font-mono text-base font-semibold text-emerald-400 tabular-nums">
                    {formatPKR(balances.unallocatedBalance)}
                  </div>
                  <div className="text-xs text-slate-400">Unallocated balance</div>
                </div>
                <button
                  type="button"
                  onClick={onManageEnvelopes}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Envelopes &rarr;
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: Latest Transactions Feed */}
        <section
          aria-label="Latest transactions"
          className="xl:col-span-5 bg-[#131A22] border border-[#222C38] rounded-xl p-5"
        >
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#1E2732]">
            <h2 className="text-base font-semibold text-slate-100">Latest transactions</h2>
            <button
              type="button"
              onClick={onViewAllTransactions}
              aria-label="Open full transaction ledger"
              title="Open full transaction ledger"
              className="p-1.5 text-slate-400 hover:text-emerald-400 hover:bg-[#18212C] rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>

          {groupedTransactions.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm text-slate-400">
                No transactions recorded yet. Record income to see live activity here.
              </p>
              <button
                type="button"
                onClick={() => onOpenModal({ kind: 'income' })}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Record First Income
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {groupedTransactions.map((group) => (
                <div key={group.dateLabel} className="space-y-2.5">
                  <div className="text-xs font-medium text-slate-400">{group.dateLabel}</div>
                  <div className="divide-y divide-[#1C2530]">
                    {group.items.map((tx) => {
                      const title =
                        tx.description ||
                        (tx.fromAccountName && tx.toAccountName
                          ? `${tx.fromAccountName} → ${tx.toAccountName}`
                          : tx.categoryName);
                      const subtitle = `${formatShortTime(tx.createdAt)} · ${tx.categoryName}`;

                      return (
                        <div
                          key={tx.id}
                          className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <TxBadgeIcon type={tx.type} />
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-100 truncate">
                                {title}
                              </div>
                              <div className="text-xs text-slate-400 truncate font-mono tabular-nums">
                                {subtitle}
                              </div>
                            </div>
                          </div>

                          <div
                            className={`font-mono text-sm font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                              tx.type === 'income' || tx.type === 'reclaim'
                                ? 'text-emerald-400'
                                : tx.type === 'expense' || tx.type === 'payment'
                                  ? 'text-red-400'
                                  : 'text-slate-200'
                            }`}
                          >
                            {tx.type === 'income' || tx.type === 'reclaim'
                              ? '+ '
                              : tx.type === 'expense' || tx.type === 'payment'
                                ? '- '
                                : ''}
                            {formatPKR(tx.amount)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
