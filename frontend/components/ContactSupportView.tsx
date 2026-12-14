import { FormEvent, useCallback, useEffect, useState } from 'react';
import { LifeBuoy, MessageSquarePlus, RefreshCw, Send } from 'lucide-react';
import { apiRequest } from '../api.ts';
import { SupportTicketItem, SupportTicketKind, SupportTicketStatus } from '../types.ts';

interface ContactSupportViewProps {
  token: string;
  onToast: (msg: string) => void;
  onProcessingChange?: (active: boolean, label?: string) => void;
}

const CATEGORIES = [
  'Account & Transfers',
  'Cards & Sub-accounts',
  'Invoicing & Payments',
  'Membership & Tier',
  'App Feedback & Suggestions',
  'Other',
];

function ticketStatusClass(status: SupportTicketStatus): string {
  if (status === 'resolved' || status === 'closed') return 'text-emerald-400';
  if (status === 'in_review') return 'text-amber-300';
  return 'text-slate-200';
}

export function ContactSupportView({
  token,
  onToast,
  onProcessingChange,
}: ContactSupportViewProps) {
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<SupportTicketKind>('feedback');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [priority, setPriority] = useState<'normal' | 'high'>('normal');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ tickets: SupportTicketItem[] }>('/api/support/tickets', {
        token,
      });
      setTickets(res.tickets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load messages.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    onProcessingChange?.(true, 'Sending to support team...');
    try {
      const res = await apiRequest<{ ticket: SupportTicketItem }>('/api/support/tickets', {
        method: 'POST',
        token,
        body: {
          kind,
          category,
          priority,
          referenceNumber: referenceNumber.trim() || undefined,
          subject: subject.trim(),
          message: message.trim(),
        },
      });
      onToast(
        `${kind === 'complaint' ? 'Complaint' : 'Feedback'} ${res.ticket.ticketNumber} submitted to our team.`
      );
      setSubject('');
      setMessage('');
      setReferenceNumber('');
      await loadTickets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit request.');
    } finally {
      setSubmitting(false);
      onProcessingChange?.(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-6 bg-[#131A22] border border-[#222C38] rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <LifeBuoy className="w-5 h-5 text-emerald-400" />
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Contact &amp; Support</h2>
            <p className="text-xs text-slate-400">
              Share product feedback or file a complaint with our operations team. You will receive updates directly here.
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-red-950/50 border border-red-500/35 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Submission Type</label>
            <div className="flex p-1 bg-[#0F141B] border border-[#263240] rounded-lg">
              {(['feedback', 'complaint'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                    kind === k ? 'bg-[#1D2733] text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'normal' | 'high')}
              className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            >
              <option value="normal">Normal</option>
              <option value="high">Urgent / High</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Invoice / Tx Ref (Optional)
            </label>
            <input
              type="text"
              maxLength={64}
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="e.g. INV-20261212-1042"
              className="w-full px-3.5 py-2 text-sm font-mono bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Subject</label>
          <input
            type="text"
            required
            minLength={2}
            maxLength={140}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Brief summary of your feedback or issue"
            className="w-full px-3.5 py-2 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Message</label>
          <textarea
            required
            minLength={5}
            maxLength={1500}
            rows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe what happened or what you would like us to improve..."
            className="w-full px-3.5 py-2.5 text-sm bg-[#0F141B] border border-[#263240] rounded-lg text-slate-100 resize-y"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 text-xs font-semibold rounded-lg cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          {submitting ? 'Submitting...' : `Submit ${kind === 'complaint' ? 'Complaint' : 'Feedback'}`}
        </button>
      </form>

      {/* Customer Ticket History & Admin Replies */}
      <section className="lg:col-span-6 bg-[#131A22] border border-[#222C38] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#222C38] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-slate-100">
              Your Requests ({tickets.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadTickets()}
            disabled={loading}
            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-slate-100 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loading && tickets.length === 0 ? (
          <div className="p-6 text-xs text-slate-400">Loading your tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No feedback or complaints submitted yet.
          </div>
        ) : (
          <div className="divide-y divide-[#1C2530]">
            {tickets.map((t) => (
              <div key={t.id} className="p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-mono text-slate-400">
                    {t.ticketNumber} · <span className="capitalize">{t.kind}</span> · {t.category}
                  </div>
                  <span className={`text-xs font-semibold capitalize ${ticketStatusClass(t.status)}`}>
                    {t.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-100">{t.subject}</div>
                <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">{t.message}</p>
                {t.referenceNumber && (
                  <div className="text-[11px] font-mono text-slate-400">Ref: {t.referenceNumber}</div>
                )}
                {t.adminReply && (
                  <div className="mt-2 p-3 bg-[#0F141B] border border-emerald-500/30 rounded-lg space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-400">
                      Support Response{t.resolvedByAdminName ? ` · ${t.resolvedByAdminName}` : ''}
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">{t.adminReply}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
