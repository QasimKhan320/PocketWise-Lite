import { FormEvent, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, ArrowUp, MessageSquare, RotateCcw, X } from 'lucide-react';
import { apiRequest } from '../api.ts';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface ChatbotSidebarProps {
  token: string;
  open: boolean;
  onClose: () => void;
}

const STARTER_PROMPTS = [
  'Summarize my current balances',
  'Where am I spending the most?',
  'Suggest how to allocate my unallocated PKR',
];

export function ChatbotSidebar({ token, open, onClose }: ChatbotSidebarProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: 'Ask me about your PKR balances, virtual envelopes, recent transactions, or how to allocate unallocated funds.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setError(null);
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const historyPayload = messages
      .filter((m) => m.id !== 'welcome')
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const res = await apiRequest<{ reply: string }>('/api/chat', {
        method: 'POST',
        token,
        body: {
          message: trimmed,
          history: historyPayload,
        },
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `m_${Date.now()}`,
          role: 'model',
          text: res.reply,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Budget Advisor.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleClear = () => {
    setError(null);
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        text: 'Conversation cleared. Ask anything about your PocketWise PKR ledger.',
      },
    ]);
  };

  if (!open) return null;

  const panelContent = (
    <div className="flex flex-col h-full bg-[#131A22] border-l border-[#222C38]">
      {/* Header */}
      <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-[#222C38] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="text-sm font-semibold text-slate-100 truncate">Budget Advisor</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleClear}
            title="Clear conversation"
            aria-label="Clear conversation"
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#1A232E] rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close Budget Advisor"
            aria-label="Close Budget Advisor"
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#1A232E] rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Starter Prompt Suggestions */}
      {messages.length <= 1 && (
        <div className="px-4 pt-4 pb-2 space-y-1.5 border-b border-[#1E2732]">
          <div className="text-xs font-medium text-slate-400 mb-2">Suggested questions</div>
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={sending}
              onClick={() => void sendMessage(prompt)}
              className="w-full text-left px-3 py-2 text-xs text-slate-300 hover:text-slate-100 bg-[#0F141B] hover:bg-[#18212C] border border-[#222C38] rounded-lg transition-colors duration-150 cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#0F141B] border border-[#222C38] text-slate-200'
              }`}
            >
              {msg.text}
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex justify-start">
            <div className="bg-[#0F141B] border border-[#222C38] text-slate-400 rounded-xl px-3.5 py-2.5 text-xs">
              Analyzing your PKR ledger...
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="px-3 py-2.5 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="p-3.5 border-t border-[#222C38] bg-[#0F141B]">
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            maxLength={1500}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Ask about balances or spending..."
            aria-label="Message Budget Advisor"
            className="flex-1 resize-none px-3 py-2 text-xs bg-[#131A22] border border-[#263240] rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="p-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 rounded-lg transition-colors duration-150 shrink-0 cursor-pointer"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );

  return (
    <>
      {/* Desktop Docked Right Sidebar */}
      <aside
        aria-label="Budget Advisor Chatbot"
        className="hidden lg:block lg:w-80 xl:w-96 lg:shrink-0 sticky top-0 h-screen"
      >
        {panelContent}
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 bg-black/60"
          onClick={onClose}
        />
        <motion.aside
          initial={{ x: 340 }}
          animate={{ x: 0 }}
          exit={{ x: 340 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          aria-label="Budget Advisor Chatbot"
          className="relative w-80 max-w-full h-full z-10"
        >
          {panelContent}
        </motion.aside>
      </div>
    </>
  );
}
