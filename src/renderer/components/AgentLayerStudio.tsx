import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Laptop,
  Layers,
  Link2,
  ListTodo,
  Loader2,
  MessageSquare,
  Monitor,
  PanelRight,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AgentBotArchetype,
  AgentBotRecord,
  AgentMailMessage,
  AgentPerspective,
  AgentTaxSummary,
  BackgroundJobRecord,
  SubagentCharter,
  SubagentRun,
} from '../../shared/types.js';

export const PERSPECTIVES: Array<{ id: AgentPerspective; label: string; desc: string }> = [
  { id: 'operator', label: 'Operator', desc: 'Execution & reliability' },
  { id: 'skeptic', label: 'Skeptic', desc: 'Verification & edge cases' },
  { id: 'visionary', label: 'Visionary', desc: 'Architecture & strategy' },
  { id: 'customer', label: 'Customer', desc: 'Product & workflow clarity' },
  { id: 'finance', label: 'Finance', desc: 'Resource efficiency' },
  { id: 'zero-user-auto', label: 'Autonomous', desc: 'Scheduled background runs' },
];

interface BotChatMessage {
  id: string;
  botId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  imageDataUrl?: string;
  pending?: boolean;
  model?: string;
  runtime?: 'local_windows';
  createdAt: string;
}

interface BotApprovalCard {
  id: string;
  botId: string;
  botName: string;
  actionType: 'shell' | 'email' | 'browser' | 'azure_deploy' | 'file_write';
  title: string;
  detail: string;
  commandPreview: string;
  risk: 'low' | 'medium' | 'high';
  status: 'pending' | 'allow_once' | 'always_allow' | 'denied';
  createdAt: string;
}

interface BotRoutineConfig {
  botId: string;
  paused: boolean;
  runtime: 'local_windows';
  scheduleLabel: string;
  cronExpr: string;
  trustedActions: string[];
  botEmail: string;
  avatarColor: string;
}

interface InlineBotTodo {
  id: string;
  text: string;
  done: boolean;
  status: 'done' | 'running' | 'pending' | 'failed';
  fromJob?: boolean;
  progress?: number;
  objective?: string;
  currentAction?: string;
  output?: string | null;
}

interface VaultFileEntry {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  previewText?: string;
  createdAt?: string;
}

interface AgentBuildEntry {
  slug: string;
  title: string;
  objective?: string;
  botName?: string;
  previewUrl: string;
  createdAt?: string;
}

interface AgentLayerStudioProps {
  charters: SubagentCharter[];
  runs: SubagentRun[];
  mail: AgentMailMessage[];
  bots: AgentBotRecord[];
  jobs: BackgroundJobRecord[];
  tax: AgentTaxSummary | null;
  spawnAgentId: string;
  setSpawnAgentId: (id: string) => void;
  spawnObjective: string;
  setSpawnObjective: (q: string) => void;
  initialSelectedBotId?: string | null;
  activeWorkspaceThreadId?: string;
  activeWorkspaceThreadTitle?: string;
  onOpenWorkspaceThread?: () => Promise<void> | void;
  onSyncWorkspaceMessages?: () => Promise<void> | void;
  onSpawnSubagent: (agentId: string, objective: string, perspective: AgentPerspective) => Promise<void>;
  onCreateBot: (input: {
    name: string;
    parentAgentId: string;
    archetype: AgentBotArchetype;
    perspective: AgentPerspective;
    description: string;
    taxRatePct: number;
    intervalSec: number;
  }) => Promise<void>;
  onDeleteBot: (botId: string) => Promise<void>;
  onDispatchBackgroundJob: (input: {
    agentId: string;
    botId?: string | null;
    title: string;
    objective: string;
    perspective: AgentPerspective;
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenCloudSettings?: (section?: string) => void;
}

const DEFAULT_BOT: AgentBotRecord = {
  id: 'bot-aegis-pilot',
  name: 'Aegis',
  parentAgentId: 'operator',
  archetype: 'custom',
  perspective: 'operator',
  description: 'Unified Aegis agent with Build Harness, Notch status & shared Memory.',
  taxRatePct: 5,
  tokensUsed: 0,
  taxAccruedTokens: 0,
  status: 'active',
  intervalSec: 1800,
  lastAction: 'Ready',
  lastRunAt: null,
  createdAt: new Date().toISOString(),
};

const AVATAR_PALETTE = ['#d96b52', '#38bdf8', '#34d399', '#a78bfa', '#f59e0b'];

function extractBuildPreviewUrl(text: string): string | null {
  const m = text.match(/\/api\/agent-builds\/[a-zA-Z0-9_-]+\/index\.html/);
  return m ? m[0] : null;
}

function renderBotRichText(content: string, onOpenPreviewUrl?: (url: string) => void): React.ReactNode {
  const previewUrl = extractBuildPreviewUrl(content);
  const blocks = content.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2">
      {blocks.map((block, bi) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const inner = block.slice(3, -3);
          const nl = inner.indexOf('\n');
          const lang = nl !== -1 ? inner.slice(0, nl).trim() : 'code';
          const code = nl !== -1 ? inner.slice(nl + 1) : inner;
          return (
            <div key={bi} className="rounded-xl overflow-hidden border border-white/10 bg-[#0b0b0f] text-[11.5px] font-mono">
              <div className="flex items-center justify-between px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.07] text-[10px] text-[#9898a1]">
                <span>{lang || 'code'}</span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(code)}
                  className="hover:text-white transition"
                >
                  Copy
                </button>
              </div>
              <pre className="p-3 overflow-x-auto text-[#e4e4e7] leading-relaxed">{code}</pre>
            </div>
          );
        }
        return (
          <div key={bi} className="space-y-1">
            {block.split('\n').map((line, li) => {
              const parts = line.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|`[^`]+`)/g);
              return (
                <div key={li} className={line.trim() === '' ? 'h-1' : undefined}>
                  {parts.map((part, pi) => {
                    if (part.startsWith('***') && part.endsWith('***')) {
                      return (
                        <strong key={pi} className="font-semibold italic text-white">
                          {part.slice(3, -3)}
                        </strong>
                      );
                    }
                    if (part.startsWith('**') && part.endsWith('**')) {
                      return (
                        <strong key={pi} className="font-semibold text-white">
                          {part.slice(2, -2)}
                        </strong>
                      );
                    }
                    if (part.startsWith('`') && part.endsWith('`')) {
                      return (
                        <code key={pi} className="font-mono text-[11px] px-1 py-0.5 rounded bg-white/[0.09] text-sky-300">
                          {part.slice(1, -1)}
                        </code>
                      );
                    }
                    return <React.Fragment key={pi}>{part}</React.Fragment>;
                  })}
                </div>
              );
            })}
          </div>
        );
      })}
      {previewUrl && onOpenPreviewUrl && (
        <div className="pt-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenPreviewUrl(previewUrl)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-xs font-medium transition"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Open Live Build Preview</span>
          </button>
          <a
            href={previewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs text-[#d4d4dc] transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Pop Out</span>
          </a>
        </div>
      )}
    </div>
  );
}

export const AgentLayerStudio: React.FC<AgentLayerStudioProps> = ({
  charters,
  bots,
  jobs,
  spawnAgentId,
  initialSelectedBotId,
  activeWorkspaceThreadId,
  activeWorkspaceThreadTitle,
  onOpenWorkspaceThread,
  onSyncWorkspaceMessages,
  onCreateBot,
  onDeleteBot,
  onDispatchBackgroundJob,
  onRefresh,
  onOpenCloudSettings,
}) => {
  // Show ONLY active building agents or job-linked spawned agents — ZERO pre-seeded dummy agent at startup.
  const allBots = useMemo(
    () =>
      bots
        .filter(
          (b) =>
            b.status === 'active' ||
            jobs.some((j) => j.botId === b.id && (j.status === 'running' || j.status === 'queued')) ||
            (b.id !== DEFAULT_BOT.id && b.name !== 'Maus'),
        )
        .sort((a, b) => {
          const aRun = a.status === 'active' ? 1 : 0;
          const bRun = b.status === 'active' ? 1 : 0;
          return bRun - aRun;
        }),
    [bots, jobs],
  );
  const hasVisibleBot = allBots.length > 0;

  const [selectedBotId, setSelectedBotId] = useState<string>(initialSelectedBotId || allBots[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [botConfigs, setBotConfigs] = useState<Record<string, BotRoutineConfig>>({});
  const [approvals, setApprovals] = useState<BotApprovalCard[]>([]);
  const [messages, setMessages] = useState<BotChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachedImg, setAttachedImg] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState('');
  const [syncWorkspace, setSyncWorkspace] = useState(false);

  // Inline Todo-List Agent Tasks inside Chat
  const [todosOpen, setTodosOpen] = useState(true);
  const [expandedTodoId, setExpandedTodoId] = useState<string | null>(null);
  const [localTodos, setLocalTodos] = useState<InlineBotTodo[]>([]);
  const [quickTodoText, setQuickTodoText] = useState('');

  // Right-Side Clean Preview Drawer (Live Build / Desktop / Browser / Files)
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState<'build' | 'desktop' | 'browser' | 'files'>('build');
  const [agentBuilds, setAgentBuilds] = useState<AgentBuildEntry[]>([]);
  const [activeBuildUrl, setActiveBuildUrl] = useState<string>('');
  const [desktopShot, setDesktopShot] = useState<string>('');
  const [browserShot, setBrowserShot] = useState<string>('');
  const [browserTitle, setBrowserTitle] = useState<string>('No active page');
  const [browserUrl, setBrowserUrl] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [vaultFiles, setVaultFiles] = useState<VaultFileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<VaultFileEntry | null>(null);

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newParent, setNewParent] = useState(spawnAgentId || 'operator');
  const [newIdentityLabel, setNewIdentityLabel] = useState('Builder & Operator Agent');
  const [newArchetype, setNewArchetype] = useState<AgentBotArchetype>('coder');
  const [newPerspective, setNewPerspective] = useState<AgentPerspective>('operator');
  const [newDesc, setNewDesc] = useState('');

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialSelectedBotId && allBots.some((b) => b.id === initialSelectedBotId)) {
      setSelectedBotId(initialSelectedBotId);
    }
  }, [initialSelectedBotId, allBots]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const activeBot = allBots.find((b) => b.id === selectedBotId) || allBots[0] || DEFAULT_BOT;
  const activeCfg: BotRoutineConfig = botConfigs[activeBot.id] || {
    botId: activeBot.id,
    paused: false,
    runtime: 'local_windows',
    scheduleLabel: 'On demand',
    cronExpr: '',
    trustedActions: [],
    botEmail: '',
    avatarColor: '#d96b52',
  };

  const loadHub = useCallback(async () => {
    try {
      const res = await fetch('/api/agents/bot-hub').then((r) => r.json());
      if (res.ok) {
        setBotConfigs(res.botConfigs || {});
        setApprovals(res.approvals || []);
      }
    } catch {}
  }, []);

  const loadChat = useCallback(async (botId: string) => {
    try {
      const res = await fetch(`/api/agents/bots/${encodeURIComponent(botId)}/chat`).then((r) => r.json());
      if (res.ok) setMessages(res.messages || []);
    } catch {}
  }, []);

  const loadAgentBuilds = useCallback(async () => {
    try {
      const res = await fetch('/api/agent-builds').then((r) => r.json());
      if (res?.ok && Array.isArray(res.builds)) {
        setAgentBuilds(res.builds);
        if (!activeBuildUrl && res.builds[0]?.previewUrl) {
          setActiveBuildUrl(res.builds[0].previewUrl);
        }
      }
    } catch {}
  }, [activeBuildUrl]);

  const loadVaultFiles = useCallback(async () => {
    try {
      const res = await fetch('/api/files').then((r) => r.json());
      const files: VaultFileEntry[] = Array.isArray(res?.files) ? res.files : [];
      setVaultFiles(files);
      if (files.length > 0 && !selectedFile) setSelectedFile(files[0]);
    } catch {}
  }, [selectedFile]);

  const refreshDesktopPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const res = await fetch('/api/tools/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: 'desktop_screen_vision', args: { prompt: 'capture' } }),
      }).then((r) => r.json());
      const img = res?.result?.previewImage || res?.previewImage;
      if (img) setDesktopShot(img);
    } catch {}
    setPreviewLoading(false);
  }, []);

  const refreshBrowserPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const res = await fetch('/api/browser/state').then((r) => r.json());
      if (res?.screenshotDataUrl) setBrowserShot(res.screenshotDataUrl);
      if (res?.title) setBrowserTitle(res.title);
      if (res?.url) setBrowserUrl(res.url);
    } catch {}
    setPreviewLoading(false);
  }, []);

  useEffect(() => {
    void loadHub();
    void loadVaultFiles();
    void loadAgentBuilds();
  }, [loadHub, loadVaultFiles, loadAgentBuilds]);

  useEffect(() => {
    void loadChat(activeBot.id);
  }, [activeBot.id, loadChat]);

  // Light live poll while any job is running so completed background builds appear automatically
  const hasRunningJobs = useMemo(() => jobs.some((j) => j.status === 'running' || j.status === 'queued'), [jobs]);
  useEffect(() => {
    if (!hasRunningJobs) return;
    const iv = setInterval(() => {
      void onRefresh();
      void loadChat(activeBot.id);
      void loadAgentBuilds();
    }, 3000);
    return () => clearInterval(iv);
  }, [hasRunningJobs, onRefresh, loadChat, activeBot.id, loadAgentBuilds]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const patchBotConfig = async (patch: Partial<BotRoutineConfig>) => {
    const res = await fetch(`/api/agents/bots/${encodeURIComponent(activeBot.id)}/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((r) => r.json());
    if (res.ok && res.botConfigs) setBotConfigs(res.botConfigs);
  };

  const clearBotChatHistory = async () => {
    await fetch(`/api/agents/bots/${encodeURIComponent(activeBot.id)}/chat`, { method: 'DELETE' }).catch(() => {});
    setMessages([]);
    setLocalTodos([]);
    await onRefresh();
    flash('Cleared agent chat & completed tasks.');
  };

  const clearBackgroundTasks = async () => {
    await fetch(`/api/agents/background-jobs?botId=${encodeURIComponent(activeBot.id)}`, { method: 'DELETE' }).catch(() => {});
    setLocalTodos([]);
    await onRefresh();
    flash('Cleared background tasks.');
  };

  const botJobs = useMemo(
    () => jobs.filter((j) => j.botId === activeBot.id || j.agentId === activeBot.parentAgentId),
    [jobs, activeBot.id, activeBot.parentAgentId],
  );

  const mergedTodos = useMemo<InlineBotTodo[]>(() => {
    const jobTodos: InlineBotTodo[] = botJobs.slice(0, 12).map((j) => ({
      id: j.id,
      text: j.title,
      done: j.status === 'completed' || j.progress >= 100,
      status:
        j.status === 'completed' || j.progress >= 100
          ? 'done'
          : j.status === 'failed'
            ? 'failed'
            : j.status === 'running'
              ? 'running'
              : 'pending',
      progress: j.progress,
      fromJob: true,
      objective: j.objective,
      currentAction: j.currentAction,
      output: j.output,
    }));
    return [...localTodos, ...jobTodos];
  }, [botJobs, localTodos]);

  const deleteAgentBuild = async (slug: string) => {
    const res = await fetch(`/api/agent-builds/${encodeURIComponent(slug)}`, { method: 'DELETE' }).then((r) => r.json()).catch(() => null);
    if (res?.ok) {
      setAgentBuilds((prev) => prev.filter((b) => b.slug !== slug));
      if (activeBuildUrl.includes(`/api/agent-builds/${slug}/`)) {
        setActiveBuildUrl('');
        setPreviewOpen(false);
      }
      flash(`Deleted build ${slug}`);
    }
  };

  const clearAllAgentBuilds = async () => {
    const res = await fetch('/api/agent-builds', { method: 'DELETE' }).then((r) => r.json()).catch(() => null);
    if (res?.ok) {
      setAgentBuilds([]);
      setActiveBuildUrl('');
      setPreviewOpen(false);
      flash('Deleted all agent builds');
    }
  };

  const addTodoTask = async (taskText: string) => {
    const clean = taskText.trim();
    if (!clean) return;
    setQuickTodoText('');
    setLocalTodos((prev) => [{ id: `todo-${Date.now()}`, text: clean, done: false, status: 'running' }, ...prev]);
    // Spawn dedicated parallel agents tied to individual job IDs
    await fetch('/api/agents/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: clean }),
    }).catch(() => {});
    await onRefresh();
    flash(`Spawned parallel agents for: ${clean.slice(0, 44)}`);
  };

  const openBuildPreview = (url: string) => {
    setActiveBuildUrl(url);
    setPreviewTab('build');
    setPreviewOpen(true);
  };

  const sendMessage = async (override?: string) => {
    const content = (override ?? input).trim();
    const imgToSend = attachedImg;
    if ((!content && !imgToSend) || sending) return;
    if (!override) setInput('');
    setAttachedImg(null);

    const effectiveText = content || 'Inspect the attached image.';
    if (!hasVisibleBot && !imgToSend) {
      setSending(true);
      try {
        await addTodoTask(effectiveText);
      } finally {
        setSending(false);
      }
      return;
    }
    const optimisticUser: BotChatMessage = {
      id: `opt-u-${Date.now()}`,
      botId: activeBot.id,
      role: 'user',
      content: effectiveText,
      imageDataUrl: imgToSend || undefined,
      runtime: 'local_windows',
      createdAt: new Date().toISOString(),
    };
    const optimisticThink: BotChatMessage = {
      id: `opt-a-${Date.now()}`,
      botId: activeBot.id,
      role: 'assistant',
      content: `Running ${activeBot.name} on This PC…`,
      pending: true,
      runtime: 'local_windows',
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser, optimisticThink]);
    setSending(true);

    try {
      const res = await fetch(`/api/agents/bots/${encodeURIComponent(activeBot.id)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: effectiveText,
          botName: activeBot.name,
          perspective: activeBot.perspective,
          runtime: 'local_windows',
          imageDataUrl: imgToSend || undefined,
          workspaceThreadId: activeWorkspaceThreadId,
          syncToWorkspace: syncWorkspace,
        }),
      }).then((r) => r.json());

      if (res?.ok) {
        const nextMsgs: BotChatMessage[] = Array.isArray(res.messages) ? res.messages : [];
        setMessages(nextMsgs);
        if (res.approvals) setApprovals(res.approvals);
        if (res.botConfigs) setBotConfigs(res.botConfigs);

        const lastAsst = [...nextMsgs].reverse().find((m) => m.role === 'assistant');
        const foundBuild = lastAsst ? extractBuildPreviewUrl(lastAsst.content) : null;
        if (foundBuild) {
          openBuildPreview(foundBuild);
          void loadAgentBuilds();
        } else if (lastAsst?.imageDataUrl) {
          if (/\b(browser|chromium|url|http)/i.test(lastAsst.content)) {
            setBrowserShot(lastAsst.imageDataUrl);
            setPreviewTab('browser');
          } else {
            setDesktopShot(lastAsst.imageDataUrl);
            setPreviewTab('desktop');
          }
          setPreviewOpen(true);
        }
        if (syncWorkspace && onSyncWorkspaceMessages) {
          void onSyncWorkspaceMessages();
        }
      } else {
        setMessages((prev) => prev.filter((m) => !m.pending));
        flash(res?.error || 'Agent request failed.');
      }
    } catch {
      setMessages((prev) => prev.filter((m) => !m.pending));
      flash('Could not reach Aegis Agent endpoint.');
    } finally {
      setSending(false);
    }
  };

  const decideApproval = async (approvalId: string, decision: 'allow_once' | 'always_allow' | 'denied') => {
    const res = await fetch(`/api/agents/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    }).then((r) => r.json());
    if (res.ok) {
      setApprovals(res.approvals || []);
      setBotConfigs(res.botConfigs || {});
      if (res.messages) setMessages(res.messages);
    }
  };

  const filteredBots = allBots.filter((b) =>
    !searchQuery.trim() ? true : b.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );
  const botApprovals = approvals.filter((a) => a.botId === activeBot.id && a.status === 'pending');
  const completedCount = mergedTodos.filter((t) => t.done).length;

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#0e0e11] text-[#ededef] overflow-hidden" data-aegis-bot="unified-aegis-studio">
      {/* TOP AGENTS HEADER — Clean, Zero Aegis Code / Build Harness Tab Clutter */}
      <div className="h-[48px] px-4 border-b border-white/[0.07] bg-[#111115] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="inline-flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#d96b52]/15 border border-[#d96b52]/35 text-[#f09b87] flex items-center justify-center">
              <Bot className="w-3.5 h-3.5" />
            </div>
            <div>
              <span className="text-[13.5px] font-semibold tracking-tight text-[#f4f4f6]">Aegis Agents</span>
              <span className="ml-2 text-[11px] text-[#7c7c85]">JobID-tracked autonomous builds, site cloning &amp; tools</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {hasRunningJobs && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#d96b52]/15 border border-[#d96b52]/35 text-[11px] font-mono text-[#f09b87]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Active Job · Notch Synced</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.07] text-[11px] text-[#a1a1aa]">
            <Laptop className="w-3.5 h-3.5 text-[#d96b52]" />
            <span>Local PC</span>
          </span>
          {onOpenCloudSettings && (
            <button
              type="button"
              onClick={() => onOpenCloudSettings('providers')}
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.06] transition"
              title="Model Routing & Agent Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* UNIFIED AGENTS WORKSPACE (Backend Harness Tools run automatically under the hood) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* LEFT ROSTER — Agents + Live Background Builds + Workspace/Notch Sync */}
          <aside className="w-[252px] shrink-0 border-r border-white/[0.06] bg-[#101014] flex flex-col min-h-0">
            <div className="p-3 space-y-2.5 border-b border-white/[0.06]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8c8c96]">Agents</span>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-[11px] font-medium text-white transition"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64646d] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search agents..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.07] text-xs text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none focus:border-[#d96b52]/50"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-3">
              <div className="space-y-1">
                {filteredBots.length === 0 ? (
                  <div className="px-2.5 py-4 rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] text-center space-y-1">
                    <div className="text-[11.5px] font-medium text-[#b4b4be]">No active building agents</div>
                    <p className="text-[10.5px] text-[#64646d] leading-snug">
                      Run a task or parallel build to spawn dedicated job-tracked agents here.
                    </p>
                  </div>
                ) : (
                  filteredBots.map((b, idx) => {
                    const cfg = botConfigs[b.id];
                    const selected = b.id === activeBot.id;
                    const paused = Boolean(cfg?.paused);
                    const pendingCount = approvals.filter((a) => a.botId === b.id && a.status === 'pending').length;
                    const botLatestJob = jobs.find((j) => j.botId === b.id);
                    const isBuilding = b.status === 'active' || botLatestJob?.status === 'running';
                    const color = cfg?.avatarColor || AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                    return (
                      <div
                        key={b.id}
                        onClick={() => setSelectedBotId(b.id)}
                        className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-xl cursor-pointer transition ${
                          selected
                            ? 'bg-white/[0.08] border border-[#d96b52]/35'
                            : 'hover:bg-white/[0.04] border border-transparent'
                        }`}
                      >
                        <div
                          style={{ backgroundColor: `${color}22`, borderColor: `${color}50`, color }}
                          className="w-8 h-8 rounded-full border flex items-center justify-center font-semibold text-xs shrink-0 relative"
                        >
                          {b.name.slice(0, 1).toUpperCase()}
                          <span
                            className={`w-2 h-2 rounded-full absolute -bottom-0.5 -right-0.5 ring-2 ring-[#101014] ${
                              paused ? 'bg-amber-400' : isBuilding ? 'bg-[#d96b52] animate-pulse' : 'bg-emerald-400'
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[12.5px] font-medium text-[#ededef] truncate">{b.name}</span>
                            {botLatestJob ? (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[9.5px] text-[#a1a1aa] shrink-0">
                                #{botLatestJob.id.slice(-6)}
                              </span>
                            ) : pendingCount > 0 ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#d96b52] text-[9.5px] font-semibold text-white">
                                {pendingCount}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10.5px] text-[#7c7c85] truncate">
                            {paused ? 'Paused' : isBuilding ? `Building · ${botLatestJob?.progress ?? 20}%` : 'Completed'} · {b.perspective}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteBot(b.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-[#64646d] hover:text-rose-400 transition"
                          title="Delete agent"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Background Web / App Builds produced by Agents */}
              <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#7c7c85]">
                    Agent Builds ({agentBuilds.length})
                  </span>
                  <div className="flex items-center gap-1">
                    {agentBuilds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void clearAllAgentBuilds()}
                        className="px-1.5 py-0.5 rounded text-[10px] text-[#64646d] hover:text-rose-300 transition"
                        title="Delete all builds"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadAgentBuilds()}
                      className="p-0.5 text-[#64646d] hover:text-[#ededef]"
                      title="Refresh builds"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                {agentBuilds.length === 0 ? (
                  <p className="px-1 text-[10.5px] text-[#5c5c66] leading-relaxed">
                    Tell Workspace or an Agent to build or clone any website — live previews appear here automatically.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {agentBuilds.slice(0, 8).map((bld) => (
                      <div
                        key={bld.slug}
                        className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border transition ${
                          activeBuildUrl === bld.previewUrl && previewOpen
                            ? 'bg-[#d96b52]/12 border-[#d96b52]/40 text-[#f4f4f6]'
                            : 'bg-[#141418] border-white/[0.06] text-[#c4c4ce] hover:border-white/[0.14]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openBuildPreview(bld.previewUrl)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 text-[11.5px] font-medium truncate">
                            <Globe className="w-3 h-3 text-[#d96b52] shrink-0" />
                            <span className="truncate">{bld.title}</span>
                          </div>
                          <div className="text-[10px] font-mono text-[#6e6e78] truncate mt-0.5">Live Preview Ready</div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteAgentBuild(bld.slug);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-[#64646d] hover:text-rose-400 transition shrink-0"
                          title="Delete build"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Unified Workspace + Notch + Memory Footer */}
            <div className="p-2.5 border-t border-white/[0.06] space-y-2 bg-[#0d0d11]">
              <button
                type="button"
                onClick={() => void onOpenWorkspaceThread?.()}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-left transition"
                title="Jump to linked Main Workspace chat thread"
              >
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-[#ededef]">
                    <Link2 className="w-3 h-3 text-[#d96b52]" />
                    <span>Main Workspace</span>
                  </div>
                  <div className="text-[10px] text-[#7c7c85] truncate">
                    {activeWorkspaceThreadTitle || 'Synced Thread'}
                  </div>
                </div>
                <ExternalLink className="w-3 h-3 text-[#64646d] shrink-0" />
              </button>

              <div className="flex items-center justify-between px-1 text-[10.5px] text-[#7c7c85]">
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="w-3 h-3 text-[#d96b52]" />
                  <span>Unified Memory · Notch</span>
                </span>
                <button
                  type="button"
                  onClick={() => setSyncWorkspace((v) => !v)}
                  className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] ${
                    syncWorkspace ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-[#7c7c85]'
                  }`}
                  title="Toggle mirroring bot messages to Main Workspace chat"
                >
                  {syncWorkspace ? 'Synced' : 'Local'}
                </button>
              </div>
            </div>
          </aside>

          {/* CENTER CONVERSATION — Unified Agent Chat + Inline Todo-List Agent Tasks */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#121216]">
            <header className="h-[46px] px-4 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-[#d96b52]/20 border border-[#d96b52]/40 text-[#f09b87] flex items-center justify-center text-xs font-semibold shrink-0">
                  {hasVisibleBot ? activeBot.name.slice(0, 1).toUpperCase() : 'A'}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#ededef] truncate">
                    {hasVisibleBot ? activeBot.name : 'Aegis Parallel Dispatcher'}
                  </div>
                  <div className="text-[10.5px] text-[#7c7c85] truncate">
                    {hasVisibleBot
                      ? activeCfg.paused
                        ? 'Paused'
                        : 'Connected to Workspace, Build Harness & Notch'
                      : 'No idle agents — dispatching spawns dedicated parallel workers per Job ID'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {hasVisibleBot && (
                  <button
                    type="button"
                    onClick={() => void patchBotConfig({ paused: !activeCfg.paused })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-[#d4d4dc] transition"
                  >
                    {activeCfg.paused ? <Play className="w-3 h-3 text-emerald-400" /> : <Pause className="w-3 h-3 text-amber-300" />}
                    <span>{activeCfg.paused ? 'Resume' : 'Pause'}</span>
                  </button>
                )}
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void clearBotChatHistory()}
                    className="p-1.5 rounded-lg text-[#7c7c85] hover:text-rose-300 hover:bg-white/[0.06] transition"
                    title="Clear agent chat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const next = !previewOpen;
                    setPreviewOpen(next);
                    if (next && previewTab === 'desktop' && !desktopShot) void refreshDesktopPreview();
                    if (next && previewTab === 'browser' && !browserShot) void refreshBrowserPreview();
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition ${
                    previewOpen
                      ? 'bg-[#d96b52]/20 text-[#f09b87] border border-[#d96b52]/35'
                      : 'bg-white/[0.05] text-[#9898a1] hover:text-[#ededef] hover:bg-white/[0.1]'
                  }`}
                  title="Toggle right-side Live Build, Desktop, Browser & Files preview"
                >
                  <PanelRight className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
              </div>
            </header>

            {toast && (
              <div className="mx-5 mt-2.5 px-3 py-1.5 rounded-lg bg-[#d96b52]/15 border border-[#d96b52]/30 text-xs text-[#f4f4f6]">
                {toast}
              </div>
            )}

            {/* Chat Stream */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className={`${previewOpen ? 'max-w-[680px]' : 'max-w-[820px]'} mx-auto space-y-4 transition-all`}>
                {/* Inline Todo-List Agent Tasks Card inside Chat */}
                <div
                  data-bot-inline-todos="true"
                  className="rounded-xl bg-[#16161b] border border-white/[0.08] overflow-hidden"
                >
                  <div className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs hover:bg-white/[0.025] transition">
                    <button
                      type="button"
                      onClick={() => setTodosOpen((v) => !v)}
                      className="inline-flex items-center gap-2 font-medium text-[#ededef] flex-1 text-left"
                    >
                      {todosOpen ? <ChevronDown className="w-3.5 h-3.5 text-[#7c7c85]" /> : <ChevronRight className="w-3.5 h-3.5 text-[#7c7c85]" />}
                      <ListTodo className="w-3.5 h-3.5 text-[#d96b52]" />
                      <span>Agent Background Tasks</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-white/[0.07] font-mono text-[10px] text-[#a1a1aa]">
                        {completedCount}/{mergedTodos.length}
                      </span>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {mergedTodos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void clearBackgroundTasks()}
                          className="text-[10.5px] text-[#7c7c85] hover:text-rose-300 transition"
                          title="Clear tasks"
                        >
                          Clear
                        </button>
                      )}
                      <span className="text-[10.5px] text-[#64646d]">Live Notch Sync</span>
                    </div>
                  </div>

                  {todosOpen && (
                    <div className="px-3.5 pb-3 pt-1 border-t border-white/[0.05] space-y-2">
                      {mergedTodos.length === 0 ? (
                        <div className="text-[11.5px] text-[#64646d] py-1">
                          No background tasks yet — assign a build, clone, or research task below or from Workspace chat.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {mergedTodos.map((t) => {
                            const isExpanded = expandedTodoId === t.id;
                            const hasDetails = Boolean(t.output || t.currentAction || (t.objective && t.objective !== t.text));
                            const jobPreviewUrl = t.output ? extractBuildPreviewUrl(t.output) : null;
                            return (
                              <div key={t.id} className="rounded-lg bg-white/[0.02] border border-white/[0.05] overflow-hidden">
                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-white/[0.03] text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!t.fromJob) {
                                        setLocalTodos((prev) =>
                                          prev.map((x) =>
                                            x.id === t.id ? { ...x, done: !x.done, status: !x.done ? 'done' : 'pending' } : x,
                                          ),
                                        );
                                      } else {
                                        setExpandedTodoId((cur) => (cur === t.id ? null : t.id));
                                      }
                                    }}
                                    className="flex items-center gap-2 min-w-0 text-left flex-1"
                                  >
                                    {t.done ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    ) : t.status === 'running' ? (
                                      <Loader2 className="w-3.5 h-3.5 text-[#d96b52] animate-spin shrink-0" />
                                    ) : (
                                      <Circle className="w-3.5 h-3.5 text-[#5c5c66] shrink-0" />
                                    )}
                                    <span className={`truncate ${t.done ? 'text-[#c4c4ce]' : 'text-[#e4e4e7]'}`}>
                                      {t.text}
                                    </span>
                                  </button>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {jobPreviewUrl && (
                                      <button
                                        type="button"
                                        onClick={() => openBuildPreview(jobPreviewUrl)}
                                        className="px-2 py-0.5 rounded bg-[#d96b52]/20 hover:bg-[#d96b52]/35 text-[#f09b87] text-[10px] font-medium transition"
                                      >
                                        Preview
                                      </button>
                                    )}
                                    <span className="font-mono text-[9.5px] uppercase text-[#7c7c85]">
                                      {t.status === 'running' && typeof t.progress === 'number' ? `${t.progress}%` : t.status}
                                    </span>
                                    {hasDetails && (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedTodoId((cur) => (cur === t.id ? null : t.id))}
                                        className="p-0.5 rounded text-[#7c7c85] hover:text-white transition"
                                        title={isExpanded ? 'Hide task details' : 'Show task output & details'}
                                      >
                                        {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {isExpanded && (
                                  <div className="px-3 py-2.5 border-t border-white/[0.05] bg-[#101015] text-[11.5px] text-[#c4c4ce] space-y-1.5">
                                    {t.currentAction && (
                                      <div className="font-mono text-[10px] text-[#8c8c96]">Status: {t.currentAction}</div>
                                    )}
                                    {t.objective && t.objective !== t.text && (
                                      <div className="text-[11px] text-[#9898a1]">Objective: {t.objective}</div>
                                    )}
                                    {t.output ? (
                                      <div className="text-[11.5px] text-[#e4e4e7] max-h-60 overflow-y-auto pr-1">
                                        {renderBotRichText(t.output, openBuildPreview)}
                                      </div>
                                    ) : (
                                      <div className="text-[11px] text-[#64646d]">Waiting for task output…</div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void addTodoTask(quickTodoText);
                        }}
                        className="flex items-center gap-1.5 pt-1"
                      >
                        <input
                          value={quickTodoText}
                          onChange={(e) => setQuickTodoText(e.target.value)}
                          placeholder="Assign a background task (e.g. Build a clone of the website on screen)…"
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-[11.5px] text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none focus:border-[#d96b52]/50"
                        />
                        <button
                          type="submit"
                          disabled={!quickTodoText.trim()}
                          className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-[11px] font-medium text-white disabled:opacity-35 transition"
                        >
                          Run Task
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* Inline Approval Cards */}
                {botApprovals.map((apr) => (
                  <div key={apr.id} className="rounded-xl bg-[#15151a] border border-[#d96b52]/35 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#ededef]">
                        <ShieldAlert className="w-3.5 h-3.5 text-[#d96b52]" />
                        {apr.title}
                      </span>
                      <span className="font-mono text-[10px] text-[#8c8c96]">{apr.actionType}</span>
                    </div>
                    <p className="text-[11.5px] text-[#9898a1]">{apr.detail}</p>
                    <pre className="rounded-lg bg-[#0b0b0e] border border-white/[0.06] px-2.5 py-1.5 font-mono text-[10.5px] text-[#d4d4dc] overflow-x-auto">
                      {apr.commandPreview}
                    </pre>
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void decideApproval(apr.id, 'allow_once')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] text-xs font-medium"
                      >
                        <Check className="w-3 h-3" /> Allow Once
                      </button>
                      <button
                        type="button"
                        onClick={() => void decideApproval(apr.id, 'always_allow')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[#ededef] text-xs"
                      >
                        <ShieldCheck className="w-3 h-3 text-emerald-400" /> Always Allow
                      </button>
                      <button
                        type="button"
                        onClick={() => void decideApproval(apr.id, 'denied')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[#8c8c96] hover:text-rose-300 text-xs"
                      >
                        <X className="w-3 h-3" /> Deny
                      </button>
                    </div>
                  </div>
                ))}

                {/* Messages */}
                {messages.length === 0 ? (
                  <div className="py-12 text-center space-y-2.5">
                    <div className="w-10 h-10 rounded-xl bg-[#d96b52]/12 border border-[#d96b52]/30 flex items-center justify-center mx-auto">
                      <Layers className="w-5 h-5 text-[#d96b52]" />
                    </div>
                    <div className="text-sm font-semibold text-[#ededef]">
                      {hasVisibleBot ? `${activeBot.name} is ready to build & automate` : 'Spawn dedicated parallel agents on demand'}
                    </div>
                    <p className="text-xs text-[#7c7c85] max-w-md mx-auto leading-relaxed">
                      {hasVisibleBot
                        ? 'Assign tasks from Workspace or right here — build websites, clone what\'s on your screen, and track live status directly in the Notch.'
                        : 'Zero idle clutter at startup. Assign any build, research, or automation task above to spawn dedicated parallel agents linked to individual Job IDs.'}
                    </p>
                  </div>
                ) : (
                  messages.map((m) => (
                    <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'} gap-1.5`}>
                      {m.imageDataUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setDesktopShot(m.imageDataUrl || '');
                            setPreviewTab('desktop');
                            setPreviewOpen(true);
                          }}
                          className="group relative max-w-[420px] rounded-xl overflow-hidden border border-white/[0.1] hover:border-[#d96b52]/50 transition"
                        >
                          <img src={m.imageDataUrl} alt="Captured preview" className="w-full max-h-60 object-cover block" />
                          <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-[10px] text-[#ededef] opacity-0 group-hover:opacity-100 transition">
                            Open in Right Preview
                          </span>
                        </button>
                      )}
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-[13px] leading-relaxed ${
                          m.role === 'user'
                            ? 'bg-[#202026] border border-white/[0.08] text-[#f4f4f6]'
                            : m.role === 'system'
                              ? 'bg-white/[0.04] border border-white/[0.07] font-mono text-[11px] text-[#9898a1]'
                              : 'bg-[#16161b] border border-white/[0.06] text-[#e4e4e7]'
                        }`}
                      >
                        {m.pending ? (
                          <span className="inline-flex items-center gap-2 text-[#9898a1]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#d96b52]" />
                            {m.content}
                          </span>
                        ) : (
                          renderBotRichText(m.content, openBuildPreview)
                        )}
                      </div>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Composer */}
            <div className="px-6 py-3 border-t border-white/[0.06] shrink-0">
              <div className={`${previewOpen ? 'max-w-[680px]' : 'max-w-[820px]'} mx-auto space-y-2 transition-all`}>
                {attachedImg && (
                  <div className="flex items-center gap-2 px-2">
                    <img src={attachedImg} alt="Attached" className="h-11 w-11 rounded-lg object-cover border border-white/15" />
                    <span className="text-[11px] font-mono text-[#8c8c96]">Image attached</span>
                    <button
                      type="button"
                      onClick={() => setAttachedImg(null)}
                      className="text-xs text-[#d96b52] hover:underline ml-auto"
                    >
                      Remove
                    </button>
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                  className="rounded-xl bg-[#17171b] border border-white/[0.09] focus-within:border-[#d96b52]/50 px-3 py-2 flex items-center gap-2 transition"
                >
                  <label
                    title="Attach image"
                    className="p-1.5 rounded-lg text-[#7c7c85] hover:text-[#ededef] hover:bg-white/[0.05] cursor-pointer transition"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const r = new FileReader();
                        r.onload = () => typeof r.result === 'string' && setAttachedImg(r.result);
                        r.readAsDataURL(f);
                      }}
                    />
                  </label>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    disabled={(hasVisibleBot && activeCfg.paused) || sending}
                    placeholder={
                      activeCfg.paused && hasVisibleBot
                        ? 'Agent is paused…'
                        : hasVisibleBot
                          ? `Message ${activeBot.name} — build a site, clone your screen, or automate tasks…`
                          : 'Assign a goal to spawn parallel building agents…'
                    }
                    className="flex-1 bg-transparent text-[13px] text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={(hasVisibleBot && activeCfg.paused) || sending || (!input.trim() && !attachedImg)}
                    className="w-7 h-7 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white flex items-center justify-center disabled:opacity-35 transition"
                  >
                    {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUp className="w-3.5 h-3.5" />}
                  </button>
                </form>
              </div>
            </div>
          </main>

          {/* RIGHT SIDE PREVIEW — Live Build Iframe, Desktop, Browser & Files */}
          {previewOpen && (
            <aside
              data-bot-right-preview="true"
              className="w-[480px] xl:w-[560px] shrink-0 border-l border-white/[0.06] bg-[#101014] flex flex-col min-h-0"
            >
              <div className="h-[46px] px-3 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
                <div className="inline-flex items-center gap-1 text-[11.5px]">
                  {(
                    [
                      ['build', 'Live Build', <Layers className="w-3.5 h-3.5" key="l" />],
                      ['desktop', 'Desktop', <Monitor className="w-3.5 h-3.5" key="d" />],
                      ['browser', 'Browser', <Globe className="w-3.5 h-3.5" key="b" />],
                      ['files', 'Files', <FileText className="w-3.5 h-3.5" key="f" />],
                    ] as const
                  ).map(([id, label, icon]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setPreviewTab(id);
                        if (id === 'build') void loadAgentBuilds();
                        if (id === 'desktop' && !desktopShot) void refreshDesktopPreview();
                        if (id === 'browser' && !browserShot) void refreshBrowserPreview();
                        if (id === 'files') void loadVaultFiles();
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition ${
                        previewTab === id
                          ? 'bg-white/[0.09] text-[#ededef] font-medium'
                          : 'text-[#7c7c85] hover:text-[#ededef] hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className={previewTab === id ? 'text-[#d96b52]' : ''}>{icon}</span>
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (previewTab === 'build') void loadAgentBuilds();
                      else if (previewTab === 'desktop') void refreshDesktopPreview();
                      else if (previewTab === 'browser') void refreshBrowserPreview();
                      else void loadVaultFiles();
                    }}
                    className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.06]"
                    title="Refresh preview"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${previewLoading ? 'animate-spin text-[#d96b52]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.06]"
                    title="Close preview"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 min-h-0 flex flex-col">
                {previewTab === 'build' && (
                  <div className="flex-1 flex flex-col gap-2.5 min-h-0">
                    {activeBuildUrl ? (
                      <>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8c8c96]">
                          <span className="font-mono truncate">{activeBuildUrl}</span>
                          <a
                            href={activeBuildUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#d96b52] hover:underline shrink-0"
                          >
                            Open Tab <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <iframe
                          key={activeBuildUrl}
                          src={activeBuildUrl}
                          title="Aegis Agent Live Build Preview"
                          className="flex-1 w-full rounded-xl border border-white/[0.09] bg-[#0e0e11] min-h-[380px]"
                        />
                      </>
                    ) : (
                      <div className="flex-1 rounded-xl border border-dashed border-white/[0.09] flex flex-col items-center justify-center p-6 text-center space-y-2">
                        <Layers className="w-7 h-7 text-[#52525b]" />
                        <div className="text-xs font-medium text-[#d4d4dc]">No live build selected yet</div>
                        <p className="text-[11px] text-[#7c7c85] max-w-xs">
                          Ask Aegis in Workspace or here to build or clone a website — it runs in the background and renders live here.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {previewTab === 'desktop' && (
                  <div className="h-full flex flex-col gap-3">
                    <div className="flex items-center justify-between text-[11px] text-[#8c8c96]">
                      <span>This PC Desktop</span>
                      <button
                        type="button"
                        onClick={() => void refreshDesktopPreview()}
                        className="text-[#d96b52] hover:underline"
                      >
                        Refresh Capture
                      </button>
                    </div>
                    <div className="flex-1 rounded-xl border border-white/[0.08] bg-[#0a0a0d] overflow-hidden flex items-center justify-center min-h-[260px]">
                      {desktopShot ? (
                        <img src={desktopShot} alt="Desktop Preview" className="w-full h-full object-contain" />
                      ) : (
                        <div className="text-center space-y-2 p-6">
                          <Monitor className="w-7 h-7 text-[#52525b] mx-auto" />
                          <div className="text-xs text-[#7c7c85]">No desktop capture yet.</div>
                          <button
                            type="button"
                            onClick={() => void refreshDesktopPreview()}
                            className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-[#ededef]"
                          >
                            Capture Screen
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {previewTab === 'browser' && (
                  <div className="h-full flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#8c8c96]">
                      <span className="truncate font-mono">{browserUrl || browserTitle}</span>
                      <button
                        type="button"
                        onClick={() => void refreshBrowserPreview()}
                        className="text-[#d96b52] hover:underline shrink-0"
                      >
                        Sync
                      </button>
                    </div>
                    <div className="flex-1 rounded-xl border border-white/[0.08] bg-[#0a0a0d] overflow-hidden flex items-center justify-center min-h-[260px]">
                      {browserShot ? (
                        <img src={browserShot} alt="Browser Preview" className="w-full h-full object-contain" />
                      ) : (
                        <div className="text-center space-y-2 p-6">
                          <Globe className="w-7 h-7 text-[#52525b] mx-auto" />
                          <div className="text-xs text-[#7c7c85]">No active browser session yet.</div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {previewTab === 'files' && (
                  <div className="space-y-3">
                    {vaultFiles.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/[0.08] p-8 text-center text-xs text-[#64646d]">
                        Generated files &amp; documents will appear here automatically.
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1">
                          {vaultFiles.slice(0, 12).map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setSelectedFile(f)}
                              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs transition ${
                                selectedFile?.id === f.id
                                  ? 'bg-white/[0.09] text-[#ededef] border border-[#d96b52]/35'
                                  : 'bg-[#15151a] text-[#a1a1aa] hover:bg-white/[0.05] border border-white/[0.05]'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 truncate">
                                <FileText className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
                                <span className="truncate">{f.name}</span>
                              </span>
                              <span className="font-mono text-[10px] text-[#64646d] shrink-0">
                                {f.sizeBytes ? `${Math.max(1, Math.round(f.sizeBytes / 1024))} KB` : 'File'}
                              </span>
                            </button>
                          ))}
                        </div>
                        {selectedFile && (
                          <div className="rounded-xl bg-[#0b0b0e] border border-white/[0.08] p-3.5 space-y-2">
                            <div className="text-xs font-semibold text-[#ededef] truncate">{selectedFile.name}</div>
                            <pre className="text-[11px] font-mono text-[#b4b4be] whitespace-pre-wrap max-h-64 overflow-y-auto leading-relaxed">
                              {selectedFile.previewText || 'Binary/media document ready.'}
                            </pre>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>

      {/* NEW AGENT DIALOG */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowCreateModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#141418] border border-white/[0.1] p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                <Bot className="w-4 h-4 text-[#d96b52]" /> New Aegis Agent
              </span>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 text-[#8c8c96] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newName.trim()) return;
                const identitySummary = newIdentityLabel.trim()
                  ? `${newIdentityLabel.trim()}${newDesc.trim() ? ` — ${newDesc.trim()}` : ''}`
                  : newDesc.trim() || 'Identity-driven Aegis agent';
                await onCreateBot({
                  name: newName.trim(),
                  parentAgentId: newParent,
                  archetype: newArchetype,
                  perspective: newPerspective,
                  description: identitySummary,
                  taxRatePct: 5,
                  intervalSec: 900,
                });
                setNewName('');
                setNewDesc('');
                setShowCreateModal(false);
              }}
              className="space-y-2.5 text-xs"
            >
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Agent Name (e.g. WebBuilder, Ops, Research)"
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
                required
              />
              <input
                value={newIdentityLabel}
                onChange={(e) => setNewIdentityLabel(e.target.value)}
                placeholder="Role / Identity (e.g. Full-Stack Builder)"
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newParent}
                  onChange={(e) => setNewParent(e.target.value)}
                  className="px-2.5 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
                >
                  {(charters.length ? charters : [{ id: 'operator', name: 'Operator' }]).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={newArchetype}
                  onChange={(e) => setNewArchetype(e.target.value as AgentBotArchetype)}
                  className="px-2.5 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
                >
                  <option value="coder">Builder / Coder</option>
                  <option value="custom">Identity / Custom</option>
                  <option value="scout">Scout</option>
                  <option value="sentinel">Sentinel</option>
                  <option value="librarian">Librarian</option>
                </select>
              </div>
              <select
                value={newPerspective}
                onChange={(e) => setNewPerspective(e.target.value as AgentPerspective)}
                className="w-full px-2.5 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
              >
                {PERSPECTIVES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Instructions & objectives"
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[#ededef]"
              />
              <button type="submit" className="w-full py-2 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white font-medium">
                Create Agent
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
