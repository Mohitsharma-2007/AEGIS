import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  Clock,
  Database,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  ListTodo,
  Loader2,
  Mic,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import type { KnowledgeEdge, MemoryItem } from '../../shared/types.js';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api.js';

type MemorySectionTab =
  | 'notes'
  | 'user'
  | 'working'
  | 'task'
  | 'conversation'
  | 'knowledge'
  | 'temporal'
  | 'tools'
  | 'graph';

interface PracticalFact {
  id: string;
  memoryType: string;
  factKey?: string;
  title: string;
  content: string;
  sourceType: string;
  sourceId: string;
  confidence: number;
  validFrom?: string;
  validTo?: string | null;
  supersededBy?: string | null;
  derivedOnly?: boolean;
  untrusted?: boolean;
  citation?: string;
  createdAt?: string;
}

interface PracticalPrefs {
  voiceMemoryOptIn: boolean;
  retentionDays: number;
}

export interface UnifiedMemoryProps {
  memories?: MemoryItem[];
  edges?: KnowledgeEdge[];
  memoryStats?: {
    totalMemories: number;
    embeddedCount: number;
    upgraded256Count: number;
    embeddingDimension: number;
    ftsIndexedCount: number;
    knowledgeEdgesCount: number;
  } | null;
  onRefreshLegacy?: (query?: string, tier?: 'all' | 'long' | 'short') => Promise<void>;
}

export const PracticalMemoryStudio: React.FC<UnifiedMemoryProps> = ({
  memories = [],
  edges = [],
  memoryStats = null,
  onRefreshLegacy,
}) => {
  const [activeTab, setActiveTab] = useState<MemorySectionTab>('notes');
  const [loading, setLoading] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [tierFilter, setTierFilter] = useState<'all' | 'long' | 'short'>('all');
  const [prefs, setPrefs] = useState<PracticalPrefs>({ voiceMemoryOptIn: false, retentionDays: 90 });
  const [working, setWorking] = useState<Array<{ id: string; source: string; text: string; at: string }>>([]);
  const [facts, setFacts] = useState<PracticalFact[]>([]);
  const [tasks, setTasks] = useState<Array<{ id: string; title: string; status: string; priority?: string; dueAt?: string }>>([]);

  // Single unified search bar
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [retrievalRes, setRetrievalRes] = useState<{
    scope?: string;
    results?: PracticalFact[];
    citations?: string[];
    candidateTools?: string[];
  } | null>(null);

  // Add note & inline edit
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newTier, setNewTier] = useState<'long' | 'short'>('long');
  const [newCat, setNewCat] = useState<MemoryItem['category']>('fact');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<{
        ok?: boolean;
        preferences?: PracticalPrefs;
        working?: Array<{ id: string; source: string; text: string; at: string }>;
        facts?: PracticalFact[];
        tasks?: Array<{ id: string; title: string; status: string; priority?: string; dueAt?: string }>;
      }>('/api/memory/practical/overview');
      if (res?.ok) {
        if (res.preferences) setPrefs(res.preferences);
        setWorking(Array.isArray(res.working) ? res.working : []);
        setFacts(Array.isArray(res.facts) ? res.facts : []);
        setTasks(Array.isArray(res.tasks) ? res.tasks : []);
      }
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const runUnifiedSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) {
      setRetrievalRes(null);
      await onRefreshLegacy?.('', tierFilter);
      return;
    }
    setSearching(true);
    try {
      const [delib] = await Promise.all([
        apiPost<{
          ok?: boolean;
          scope?: string;
          results?: PracticalFact[];
          citations?: string[];
          candidateTools?: string[];
        }>('/api/memory/practical/deliberate', { query: clean, includeSuperseded: true }).catch(() => null),
        onRefreshLegacy?.(clean, tierFilter),
      ]);
      if (delib?.ok) setRetrievalRes(delib);
    } finally {
      setSearching(false);
    }
  };

  const updatePrefs = async (next: Partial<PracticalPrefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    await apiPost('/api/memory/practical/preferences', merged).catch(() => {});
  };

  const handleSaveEdit = async (id: string) => {
    if (!editDraft.trim()) return;
    await apiPatch(`/api/memory/practical/fact/${encodeURIComponent(id)}`, { content: editDraft.trim() }).catch(() => {});
    setEditingId(null);
    setEditDraft('');
    await loadOverview();
  };

  const handleForget = async (id: string) => {
    await apiDelete(`/api/memory/practical/fact/${encodeURIComponent(id)}`).catch(() => {});
    await loadOverview();
  };

  const handleExport = async () => {
    const data = await apiGet<Record<string, unknown>>('/api/memory/practical/export').catch(() => null);
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-memory-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredFacts = facts.filter((f) => {
    if (activeTab === 'user') return f.memoryType === 'user' && !f.supersededBy;
    if (activeTab === 'conversation') return f.memoryType === 'conversation';
    if (activeTab === 'knowledge') return f.sourceType === 'document' || f.sourceType === 'image' || f.memoryType === 'knowledge';
    if (activeTab === 'tools') return f.memoryType === 'tool';
    if (activeTab === 'temporal') return Boolean(f.supersededBy) || f.memoryType === 'temporal';
    return false;
  });

  const tabs: Array<{ id: MemorySectionTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'notes', label: `Notes (${memories.length})`, icon: Brain },
    { id: 'user', label: 'User', icon: User },
    { id: 'working', label: 'Working', icon: Sparkles },
    { id: 'task', label: 'Tasks', icon: ListTodo },
    { id: 'knowledge', label: 'Knowledge', icon: FileText },
    { id: 'temporal', label: 'History', icon: History },
    { id: 'graph', label: `Graph (${edges.length})`, icon: Database },
    { id: 'tools', label: 'Tools', icon: Wrench },
  ];

  return (
    <div className="space-y-6 pb-10">
      {/* Clean Single Header (flat editorial layout, zero nested card walls) */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[20px] font-semibold tracking-tight text-[#f4f4f6]">Memory</h2>
            {memoryStats && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] font-mono text-[10px] text-[#9898a1]">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    memoryStats.totalMemories === 0 || memoryStats.upgraded256Count === memoryStats.totalMemories
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                />
                {memoryStats.embeddingDimension}d · {memoryStats.upgraded256Count}/{memoryStats.totalMemories} vec · {memoryStats.ftsIndexedCount} FTS5
              </span>
            )}
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9898a1]" />}
          </div>
          <p className="text-xs text-[#7c7c85] mt-1">
            Unified hybrid recall, durable user facts, temporal provenance, and short-term context.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141418] border border-white/[0.08] cursor-pointer text-[#d4d4dc] hover:border-white/[0.14] transition">
            <Mic className="w-3 h-3 text-[#d96b52]" />
            <span>Voice Memory</span>
            <input
              type="checkbox"
              checked={prefs.voiceMemoryOptIn}
              onChange={(e) => void updatePrefs({ voiceMemoryOptIn: e.target.checked })}
              className="accent-[#d96b52]"
            />
          </label>

          <select
            value={prefs.retentionDays}
            onChange={(e) => void updatePrefs({ retentionDays: Number(e.target.value) })}
            className="px-2.5 py-1.5 rounded-lg bg-[#141418] border border-white/[0.08] text-[#d4d4dc] outline-none"
            title="Retention window"
          >
            <option value={30}>30d retention</option>
            <option value={90}>90d retention</option>
            <option value={365}>365d retention</option>
          </select>

          <button
            type="button"
            onClick={async () => {
              await apiPost('/api/memories/cleanup', {});
              await onRefreshLegacy?.(query, tierFilter);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141418] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/30 text-[#9898a1] hover:text-rose-200 transition"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clean Noise</span>
          </button>

          <button
            type="button"
            disabled={reindexing}
            onClick={async () => {
              setReindexing(true);
              try {
                await apiPost('/api/memories/reindex', {});
                await Promise.all([loadOverview(), onRefreshLegacy?.(query, tierFilter)]);
              } finally {
                setReindexing(false);
              }
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141418] hover:bg-white/[0.06] border border-white/[0.08] text-[#9898a1] hover:text-[#ededef] disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3 h-3 ${reindexing ? 'animate-spin text-[#d96b52]' : ''}`} />
            <span>Reindex</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141418] hover:bg-white/[0.06] border border-white/[0.08] text-[#d4d4dc] transition"
          >
            <Download className="w-3 h-3" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* Single Unified Search Bar */}
      <form onSubmit={runUnifiedSearch} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#64646d] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search saved notes, semantic memories, or run 5-stage deliberate retrieval..."
            className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#131317] border border-white/[0.08] text-xs text-[#f4f4f6] placeholder-[#5f5f68] focus:outline-none focus:border-[#d96b52]/50"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setRetrievalRes(null);
                void onRefreshLegacy?.('', tierFilter);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64646d] hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching}
          className="px-4 py-2 rounded-xl bg-[#ededef] hover:bg-white text-[#0a0a0c] text-xs font-medium disabled:opacity-50 transition"
        >
          {searching ? 'Searching...' : 'Search'}
        </button>
      </form>

      {/* Search Retrieval Matches (only when user searched) */}
      {retrievalRes && (
        <div className="rounded-xl bg-[#131317] border border-[#d96b52]/30 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10.5px] text-[#f09b87]">
              Deliberate Scope: {retrievalRes.scope || 'mixed'} · Matches: {retrievalRes.results?.length ?? 0}
              {retrievalRes.candidateTools?.length ? ` · Tools: ${retrievalRes.candidateTools.join(', ')}` : ''}
            </span>
            <button type="button" onClick={() => setRetrievalRes(null)} className="text-[#64646d] hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {(retrievalRes.results || []).slice(0, 6).map((r) => (
            <div key={r.id} className="py-2 border-t border-white/[0.06] flex items-start justify-between gap-2">
              <div>
                <div className="font-medium text-[#f4f4f6]">{r.title}</div>
                <div className="text-[11px] text-[#9898a1]">{r.content}</div>
              </div>
              <span className="font-mono text-[10px] text-[#7c7c85] shrink-0">
                {r.sourceType} · {Math.round((r.confidence || 0.9) * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Sleek Underline Tab Bar */}
      <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] overflow-x-auto">
        <div className="flex items-center gap-1">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium border-b-2 -mb-px whitespace-nowrap transition ${
                activeTab === id
                  ? 'border-[#d96b52] text-[#f4f4f6]'
                  : 'border-transparent text-[#7c7c85] hover:text-[#d4d4dc]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${activeTab === id ? 'text-[#d96b52]' : 'text-[#64646d]'}`} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {activeTab === 'notes' && (
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 mb-1 rounded-lg bg-[#d96b52]/15 hover:bg-[#d96b52]/25 border border-[#d96b52]/35 text-[11px] font-medium text-[#f09b87] shrink-0 transition"
          >
            <Plus className="w-3 h-3" />
            <span>Add Note</span>
          </button>
        )}
      </div>

      {/* TAB: Saved Notes & Rules */}
      {activeTab === 'notes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#131317] border border-white/[0.07]">
              {(['all', 'long', 'short'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => {
                    setTierFilter(tier);
                    void onRefreshLegacy?.(query, tier);
                  }}
                  className={`px-3 py-1 rounded-md text-[11px] font-medium transition ${
                    tierFilter === tier ? 'bg-white/[0.09] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#d4d4dc]'
                  }`}
                >
                  {tier === 'all' ? 'All Tiers' : tier === 'long' ? 'Long-Term' : 'Short-Term'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                await apiPost('/api/memories/clear-short', {});
                await onRefreshLegacy?.(query, tierFilter);
              }}
              className="text-[11px] text-[#7c7c85] hover:text-rose-300 transition"
            >
              Clear Short-Term
            </button>
          </div>

          {showAddForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newTitle.trim() || !newContent.trim()) return;
                await apiPost('/api/memories', {
                  title: newTitle.trim(),
                  content: newContent.trim(),
                  tier: newTier,
                  category: newCat,
                  tags: ['manual'],
                });
                setNewTitle('');
                setNewContent('');
                setShowAddForm(false);
                await onRefreshLegacy?.(query, tierFilter);
              }}
              className="rounded-xl bg-[#131317] border border-white/[0.08] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Title"
                className="sm:col-span-3 px-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#ededef] placeholder-[#5f5f68] focus:outline-none"
              />
              <input
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Fact, rule, or preference..."
                className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#ededef] placeholder-[#5f5f68] focus:outline-none"
              />
              <select
                value={newTier}
                onChange={(e) => setNewTier(e.target.value as 'long' | 'short')}
                className="sm:col-span-1 px-2 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-[11px] text-[#9898a1]"
              >
                <option value="long">long</option>
                <option value="short">short</option>
              </select>
              <select
                value={newCat}
                onChange={(e) => setNewCat(e.target.value as MemoryItem['category'])}
                className="sm:col-span-1 px-2 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-[11px] text-[#9898a1]"
              >
                <option value="fact">fact</option>
                <option value="project">project</option>
                <option value="preference">pref</option>
                <option value="lesson">lesson</option>
              </select>
              <button
                type="submit"
                className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-xs font-medium text-white transition"
              >
                Save Note
              </button>
            </form>
          )}

          {memories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.08] py-12 text-center text-xs text-[#64646d]">
              No stored memories yet — click &ldquo;Add Note&rdquo; or ask Aegis to remember preferences or project facts.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
              {memories.map((m) => (
                <div key={m.id} className="py-3.5 flex items-start justify-between gap-4 hover:bg-white/[0.015] px-2 transition">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-[#f4f4f6]">{m.title}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                          m.tier === 'long'
                            ? 'bg-sky-500/10 text-sky-300 border border-sky-500/20'
                            : 'bg-white/[0.05] text-[#8c8c96] border border-white/[0.08]'
                        }`}
                      >
                        {m.tier}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.04] font-mono text-[10px] text-[#7c7c85]">
                        {m.category}
                      </span>
                      {typeof m.score === 'number' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 font-mono text-[10px] text-[#f09b87]">
                          score {m.score.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#9898a1] leading-relaxed whitespace-pre-wrap">{m.content}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[#5f5f68]">
                      {m.tags.map((tag) => (
                        <span key={tag}>#{tag}</span>
                      ))}
                      <span className="ml-auto">
                        {m.source} · {new Date(m.updatedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {m.tier === 'short' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiPost(`/api/memories/${m.id}/promote`, {});
                          await onRefreshLegacy?.(query, tierFilter);
                        }}
                        className="px-2 py-1 rounded bg-sky-500/10 hover:bg-sky-500/20 text-[10px] font-medium text-sky-300"
                      >
                        Promote
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await apiPatch(`/api/memories/${m.id}/pin`, { pinned: !m.pinned });
                        await onRefreshLegacy?.(query, tierFilter);
                      }}
                      className={`p-1.5 rounded-lg transition ${m.pinned ? 'text-[#d96b52]' : 'text-[#52525b] hover:text-[#ededef]'}`}
                      title={m.pinned ? 'Unpin' : 'Pin'}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiDelete(`/api/memories/${m.id}`);
                        await onRefreshLegacy?.(query, tierFilter);
                      }}
                      className="p-1.5 rounded-lg text-[#52525b] hover:text-rose-400 transition"
                      title="Delete memory"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: Knowledge Graph & Policy */}
      {activeTab === 'graph' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8c8c96]">Knowledge Graph ({edges.length})</h3>
            {edges.length === 0 ? (
              <div className="py-8 text-xs text-[#64646d] border-t border-white/[0.06]">No graph edges recorded yet.</div>
            ) : (
              <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06] text-xs font-mono max-h-80 overflow-y-auto">
                {edges.map((e) => (
                  <div key={e.id} className="py-2.5">
                    <span className="text-[#f4f4f6]">{e.sourceEntity}</span>{' '}
                    <span className="text-[#d96b52]">{e.relation}</span>{' '}
                    <span className="text-[#8c8c96]">{e.targetEntity}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-3 text-xs text-[#9898a1]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8c8c96]">Retention &amp; Isolation Policy</h3>
            <div className="py-2.5 border-t border-white/[0.06]">
              <div className="font-medium text-sky-300">Long-Term Memory</div>
              <p className="text-[11.5px] text-[#7c7c85] mt-0.5">
                Stores only explicit user preferences, project facts, and verified rules. Unrequested voice transcripts are never persisted.
              </p>
            </div>
            <div className="py-2.5 border-t border-b border-white/[0.06]">
              <div className="font-medium text-[#f09b87]">Short-Term &amp; Untrusted Isolation</div>
              <p className="text-[11.5px] text-[#7c7c85] mt-0.5">
                Active 24h session context auto-expires cleanly unless promoted; untrusted web/document provenance is explicitly badged.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TABS: Working, Tasks & 7-Type Practical Records */}
      {activeTab !== 'notes' && activeTab !== 'graph' && (
        <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
          {activeTab === 'working' ? (
            working.length === 0 ? (
              <div className="text-xs text-[#64646d] py-10 text-center">No active working-memory items.</div>
            ) : (
              working.map((w) => (
                <div key={w.id} className="py-3 text-xs px-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#7c7c85]">
                    <span>{w.source}</span>
                    <span>{w.at}</span>
                  </div>
                  <div className="text-[#e4e4e7] mt-1">{w.text}</div>
                </div>
              ))
            )
          ) : activeTab === 'task' ? (
            tasks.length === 0 ? (
              <div className="text-xs text-[#64646d] py-10 text-center">No practical tasks stored yet.</div>
            ) : (
              tasks.map((t) => (
                <div key={t.id} className="py-3 px-1 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#f4f4f6] font-medium">{t.title}</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white/[0.06] text-[#9898a1]">
                    {t.status}
                  </span>
                </div>
              ))
            )
          ) : filteredFacts.length === 0 ? (
            <div className="text-xs text-[#64646d] py-10 text-center">No entries in {activeTab} memory yet.</div>
          ) : (
            filteredFacts.map((f) => (
              <div key={f.id} className="py-3 px-1 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-[#f4f4f6] flex flex-wrap items-center gap-1.5">
                    <span>{f.title}</span>
                    {f.derivedOnly && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[9.5px] font-mono">
                        <Eye className="w-2.5 h-2.5" /> derivedOnly
                      </span>
                    )}
                    {f.untrusted && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9.5px] font-mono">
                        <ShieldAlert className="w-2.5 h-2.5" /> untrusted
                      </span>
                    )}
                    {f.supersededBy && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[9.5px] font-mono">
                        <AlertTriangle className="w-2.5 h-2.5" /> superseded
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(f.id);
                        setEditDraft(f.content);
                      }}
                      className="p-1 text-[#7c7c85] hover:text-white"
                      title="Edit fact"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleForget(f.id)}
                      className="p-1 text-[#7c7c85] hover:text-rose-300"
                      title="Forget"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {editingId === f.id ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      className="flex-1 px-2.5 py-1 rounded bg-[#141418] border border-white/[0.12] text-xs text-white"
                    />
                    <button type="button" onClick={() => void handleSaveEdit(f.id)} className="p-1 text-emerald-400">
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setEditingId(null)} className="p-1 text-[#7c7c85]">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-[#c4c4ce] leading-relaxed">{f.content}</p>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#64646d]">
                  <span>source: {f.sourceType} ({f.sourceId})</span>
                  <span>confidence: {Math.round((f.confidence || 0.9) * 100)}%</span>
                  {f.validFrom && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" /> valid {f.validFrom.slice(0, 10)}
                      {f.validTo ? ` → ${f.validTo.slice(0, 10)}` : ''}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
