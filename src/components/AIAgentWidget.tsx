import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface AgentActionRecord {
  tool: string;
  label: string;
  ok: boolean;
  summary: string;
  route?: string;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'model';
  text: string;
  actionsTaken?: AgentActionRecord[];
  suggestedRoute?: string | null;
  isError?: boolean;
}

function renderFormattedText(text: string): React.ReactNode {
  const renderInline = (content: string) => {
    const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, pIdx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={pIdx} className="font-semibold text-slate-900">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={pIdx}
            className="px-1 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={pIdx}>{part}</React.Fragment>;
    });
  };

  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      blocks.push(<div key={`sp-${i}`} className="h-1" />);
      i++;
      continue;
    }

    // Parse Markdown table blocks safely into React <table> JSX
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        tableLines.push(lines[i].trim());
        i++;
      }
      const parseRow = (rowLine: string) =>
        rowLine
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim());

      const isDivider = (rowLine: string) => /^\|[\s:-]+(\|[\s:-]+)*\|$/.test(rowLine);
      const headerCells = tableLines.length > 0 ? parseRow(tableLines[0]) : [];
      const bodyStart = tableLines.length > 1 && isDivider(tableLines[1]) ? 2 : 1;
      const bodyRows = tableLines.slice(bodyStart).filter((l) => !isDivider(l)).map(parseRow);

      blocks.push(
        <div key={`tbl-${i}`} className="overflow-x-auto my-1.5 border border-slate-200 rounded-lg">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                {headerCells.map((cell, cIdx) => (
                  <th key={cIdx} className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b last:border-b-0 border-slate-100">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2 py-1.5 text-slate-700 whitespace-nowrap">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      blocks.push(
        <p key={`h-${i}`} className="font-semibold text-slate-900 pt-1">
          {renderInline(trimmed.replace(/^#{1,3}\s+/, ''))}
        </p>
      );
      i++;
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push(
        <div key={`li-${i}`} className="flex items-start gap-2 pl-1">
          <span className="text-slate-400 mt-1 text-[10px]">•</span>
          <span className="flex-1">{renderInline(trimmed.slice(2))}</span>
        </div>
      );
      i++;
      continue;
    }

    blocks.push(<p key={`p-${i}`}>{renderInline(lines[i])}</p>);
    i++;
  }

  return <div className="space-y-1.5 leading-relaxed">{blocks}</div>;
}

export const AIAgentWidget: React.FC<{
  currentPath: string;
  onNavigate: (path: string) => void;
}> = ({ currentPath, onNavigate }) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener('cablenet:open-ai', handler);
    return () => window.removeEventListener('cablenet:open-ai', handler);
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  if (!user) return null;

  const isOwner = user.role === 'OWNER';

  const quickPrompts = isOwner
    ? [
        "Show today's live summary and total dues",
        'Show area-wise billing and dues report',
        'Check open WhatsApp support tickets & renewals',
        'Check worker collections and monthly accounts status',
      ]
    : [
        'Show my collection summary today',
        'Show area-wise pending dues breakdown',
        'How do I record a split or partial UPI payment?',
        'Search customer Kiruthiga',
      ];

  const sendMessage = async (textToSend?: string) => {
    const msg = (textToSend ?? input).trim();
    if (!msg || busy) return;

    const userEntry: ChatEntry = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: msg,
    };

    const historyPayload = messages
      .filter((m) => !m.isError)
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userEntry]);
    if (!textToSend) setInput('');
    setBusy(true);

    try {
      const res = await apiFetch<{
        reply: string;
        actionsTaken?: AgentActionRecord[];
        suggestedRoute?: string | null;
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: msg,
          currentPath,
          history: historyPayload,
        }),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: res.reply,
          actionsTaken: res.actionsTaken || [],
          suggestedRoute: res.suggestedRoute || null,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'model',
          text: err instanceof Error ? err.message : 'Unable to reach AI Assistant.',
          isError: true,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Floating launcher button */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`no-print fixed right-5 z-40 inline-flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white shadow-lg border border-slate-700 text-xs font-semibold transition-colors cursor-pointer ${
            user.role === 'WORKER' ? 'bottom-20 lg:bottom-5' : 'bottom-5'
          }`}
          aria-label="Open CableNet AI Assistant"
        >
          <Sparkles className="w-4 h-4 text-blue-400" />
          <span>AI Assistant</span>
        </button>
      )}

      {/* Slide-over Assistant Drawer */}
      {open && (
        <div className="no-print fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => setOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            {/* Header */}
            <div className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 text-blue-400" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold leading-tight truncate">CableNet AI Assistant</h2>
                  <p className="text-[11px] text-slate-300 truncate">
                    {isOwner ? 'Full Owner Access · Ask or Execute Anything' : 'Worker Assistant · Search, Dues & Collections'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMessages([])}
                    title="Clear conversation"
                    className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Close assistant"
                  className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Messages Area */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50">
              {messages.length === 0 && (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                    <p className="text-xs font-semibold text-slate-900">
                      Hi {user.fullName}, how can I help today?
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {isOwner
                        ? 'Ask any question about CableNet Manager or instruct me to search customers, check dues, record payments, add/update subscribers, generate monthly bills, apply discounts, send WhatsApp alerts, prepare closings, or create backups.'
                        : 'Ask me any billing or workflow question, search customers by name or box number, check pending area dues, or record Cash/UPI collections.'}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider px-1">
                      Suggested Prompts
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {quickPrompts.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => sendMessage(q)}
                          className="text-left px-3 py-2.5 bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 rounded-lg text-xs text-slate-700 font-medium transition-colors cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs ${
                      m.role === 'user'
                        ? 'bg-blue-700 text-white'
                        : m.isError
                        ? 'bg-red-50 border border-red-200 text-red-700'
                        : 'bg-white border border-slate-200 text-slate-700 shadow-xs'
                    }`}
                  >
                    {m.role === 'user' ? (
                      <p className="whitespace-pre-wrap">{m.text}</p>
                    ) : m.isError ? (
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{m.text}</span>
                      </div>
                    ) : (
                      renderFormattedText(m.text)
                    )}
                  </div>

                  {m.actionsTaken && m.actionsTaken.length > 0 && (
                    <div className="mt-2 max-w-[90%] space-y-1">
                      {m.actionsTaken.map((act, idx) => (
                        <div
                          key={`${m.id}-act-${idx}`}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                            act.ok
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="font-semibold truncate">{act.label}</span>
                            <span className="text-slate-600 truncate">· {act.summary}</span>
                          </div>
                          {act.route && (
                            <button
                              type="button"
                              onClick={() => onNavigate(act.route!)}
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline shrink-0 cursor-pointer"
                            >
                              Open <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {m.suggestedRoute && (!m.actionsTaken || !m.actionsTaken.some((a) => a.route === m.suggestedRoute)) && (
                    <button
                      type="button"
                      onClick={() => onNavigate(m.suggestedRoute!)}
                      className="mt-1.5 inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px] font-semibold text-blue-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Open {m.suggestedRoute} <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}

              {busy && (
                <div className="flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 w-fit">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                  <span>Thinking &amp; checking live data...</span>
                </div>
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="p-3 bg-white border-t border-slate-200 flex items-end gap-2 shrink-0"
            >
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Ask a question or give a command..."
                className="flex-1 resize-none px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 max-h-28"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="p-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg cursor-pointer shrink-0"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
