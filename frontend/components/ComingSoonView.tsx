import { ArrowLeft, Clock, CreditCard, FileText, Layers, Send, TrendingUp, Wallet } from 'lucide-react';

export type ComingSoonSection = 'subaccounts' | 'cards' | 'payment' | 'invoicing' | 'trading';

interface ComingSoonViewProps {
  section: ComingSoonSection;
  onGoDashboard: () => void;
  onGoEnvelopes: () => void;
}

const SECTION_DETAILS: Record<
  ComingSoonSection,
  {
    title: string;
    subtitle: string;
    description: string;
    plannedCapabilities: string[];
    icon: typeof Layers;
  }
> = {
  subaccounts: {
    title: 'Sub-accounts',
    subtitle: 'Dedicated multi-tier ledger accounts',
    description:
      'Structured treasury sub-accounts for separating household, tax reserve, and recurring operating balances with automated routing rules.',
    plannedCapabilities: [
      'Dedicated IBAN / virtual routing numbers per sub-account',
      'Automated percentage splits on incoming deposits',
      'Per-account monthly balance thresholds and audit logs',
    ],
    icon: Layers,
  },
  cards: {
    title: 'Cards',
    subtitle: 'Virtual & physical spending cards',
    description:
      'Issue single-use or envelope-linked virtual cards with hard PKR spending caps enforced directly against your virtual envelope balances.',
    plannedCapabilities: [
      'Bind virtual cards directly to Food, Bills, or Travel envelopes',
      'Instant card freeze, merchant controls, and per-transaction limits',
      'Automatic real-time ledger deduction on card authorization',
    ],
    icon: CreditCard,
  },
  payment: {
    title: 'Payment',
    subtitle: 'Scheduled payouts & bill settlements',
    description:
      'Send outgoing bank transfers, utility bill payments, and recurring vendor settlements directly from designated spending envelopes.',
    plannedCapabilities: [
      'Recurring bill scheduling with envelope balance pre-checks',
      'Saved payee directory with verified account references',
      'Atomic transaction receipts linked to your ledger history',
    ],
    icon: Send,
  },
  invoicing: {
    title: 'Invoicing',
    subtitle: 'Client billing & receivable tracking',
    description:
      'Create itemized PKR invoices, track settlement status, and automatically credit paid invoices into your unallocated balance.',
    plannedCapabilities: [
      'Draft and send itemized client invoices with due-date tracking',
      'Automatic income recording upon invoice settlement',
      'Receivable aging summaries inside Spending Reports',
    ],
    icon: FileText,
  },
  trading: {
    title: 'Trading',
    subtitle: 'Treasury & savings allocation',
    description:
      'Allocate surplus unallocated funds into tracked treasury instruments and monitor performance alongside your cash ledger.',
    plannedCapabilities: [
      'Sweep idle unallocated PKR into liquid savings instruments',
      'Live valuation snapshots integrated with Your Assets',
      'Instant liquidation back into spending envelopes',
    ],
    icon: TrendingUp,
  },
};

export function ComingSoonView({ section, onGoDashboard, onGoEnvelopes }: ComingSoonViewProps) {
  const details = SECTION_DETAILS[section];
  const Icon = details.icon;

  return (
    <div className="max-w-2xl mx-auto py-8">
      <div className="bg-[#131A22] border border-[#222C38] rounded-xl p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-[#0F141B] border border-[#263240] flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5 text-emerald-400" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-slate-100">{details.title}</h2>
              <p className="text-sm text-slate-400">{details.subtitle}</p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 shrink-0">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Coming soon</span>
          </div>
        </div>

        <div className="p-4 bg-[#0F141B] border border-[#222C38] rounded-lg space-y-2">
          <div className="text-sm font-medium text-slate-100">
            Coming soon — scheduled for a future update
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">{details.description}</p>
        </div>

        <div className="space-y-2.5">
          <div className="text-xs font-medium text-slate-400">Planned capabilities</div>
          <ul className="space-y-2 text-sm text-slate-300">
            {details.plannedCapabilities.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-4 border-t border-[#222C38] flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onGoDashboard}
            className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Dashboard
          </button>
          <button
            type="button"
            onClick={onGoEnvelopes}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#18212C] border border-[#263240] hover:bg-[#1E2936] text-slate-100 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wallet className="w-3.5 h-3.5 text-emerald-400" />
            Manage Envelopes
          </button>
        </div>
      </div>
    </div>
  );
}
