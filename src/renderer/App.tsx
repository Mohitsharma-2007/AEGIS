import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bot,
  Box,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  Database,
  Edit3,
  FileSpreadsheet,
  Film,
  Folder,
  FolderPlus,
  Gavel,
  Globe,
  Layers,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  Minus,
  Monitor,
  PanelLeft,
  PanelRight,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Square,
  Terminal,
  Trash2,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AgentMailMessage,
  AgesToolDefinition,
  AppSettings,
  ChatMessage,
  ChatThread,
  KnowledgeEdge,
  McpServerConfig,
  MemoryItem,
  ModelDescriptor,
  PluginConfig,
  ProviderDefinition,
  Sketch2DSpec,
  SubagentCharter,
  SubagentRun,
  ThreeDSceneSpec,
  VoiceTranscript,
} from '../shared/types.js';
import { apiDelete, apiGet, apiPatch, apiPost } from './lib/api.js';
import { playMascotEarcon } from './lib/earcons.js';
import { acquireEchoCancelledMic } from './lib/audioIsolation.js';
import { triggerHaptic } from './lib/haptics.js';
import { isLikelySelfEcho, speakNeuralExclusive, stopAllSpeech } from './lib/speechPlayer.js';
import { ThreeDStudio } from '../overlay/ThreeDStudio.js';
import { ClickyDrawCanvas } from '../overlay/ClickyDrawCanvas.js';
import { Sketch2DCanvas } from '../overlay/Sketch2DCanvas.js';
import { OnboardingModal } from './components/OnboardingModal.js';
import { GuidedTourOverlay } from './components/GuidedTourOverlay.js';
import { IntroVideoModal } from './components/IntroVideoModal.js';
import { AgentLayerStudio } from './components/AgentLayerStudio.js';
import { StudioBoundary } from './components/StudioBoundary.js';
const AegisWhiteboard = React.lazy(() => import('../../apps/aegis-whiteboard/src/AegisWhiteboard.js').then((m) => ({ default: m.AegisWhiteboard })));
const AegisMeeting = React.lazy(() => import('../../apps/aegis-meeting/src/AegisMeeting.js').then((m) => ({ default: m.AegisMeeting })));
// Heavy studios are split out of the initial bundle: the workspace paints
// first, and each studio is fetched only when its tab is opened.
const AegisMotion = React.lazy(() =>
  import('./components/AegisMotion.js').then((m) => ({ default: m.AegisMotion })),
);
const AegisSheetsDocs = React.lazy(() =>
  import('./components/AegisSheetsDocs.js').then((m) => ({ default: m.AegisSheetsDocs })),
);
const AegisScienceStudio = React.lazy(() =>
  import('./components/AegisScienceStudio.js').then((m) => ({ default: m.AegisScienceStudio })),
);
// Research Studio needs the science API for its props, so it ships with a host
// wrapper in the same on-demand chunk.
const AegisResearchStudioHost = React.lazy(() =>
  import('./components/ResearchStudioHost.js').then((m) => ({ default: m.ResearchStudioHost })),
);
import { SandboxStreamCard } from './components/SandboxStreamCard.js';
import { WorkspaceDashboardCard, type InlineDashboardSpec } from './components/WorkspaceDashboardCard.js';
import { AegisUnifiedSettings, type UnifiedSettingsSection } from './components/AegisUnifiedSettings.js';
import { WorkspaceChainOfThought, type WorkspaceToolCardLike } from './components/WorkspaceChainOfThought.js';
import { WorkspaceInlinePreview } from './components/WorkspaceInlinePreview.js';
import { WorkspacePreviewDrawer } from './components/WorkspacePreviewDrawer.js';
import { PluginsHub } from './components/PluginsHub.js';
import { PracticalMemoryStudio } from './components/PracticalMemoryStudio.js';
import { ArtifactsStudioHub } from './components/ArtifactsStudioHub.js';
import {
  WorkspaceArtifactsGallery,
  WorkspaceInlineArtifactStack,
  buildToolPreviewArtifact,
  extractArtifactsFromMessage,
  type WorkspaceArtifact,
} from './components/WorkspaceArtifacts.js';
import {
  AegisQuickInputCard,
  RareAiStatus,
  RareDeleteButton,
  RareStepPlayer,
  RareWebSearchPanel,
  RichMarkdownMessage,
  type WebSearchResultCardItem,
} from './components/RareUiKit.js';
import type {
  AgentBotRecord,
  AgentTaxSummary,
  BackgroundJobRecord,
} from '../shared/types.js';

type NavView =
  | 'chat'
  | 'agents'
  | 'artifacts'
  | 'code'
  | 'extensions'
  | 'memory'
  | 'studios'
  | 'settings';
type DrawerTab = 'docs' | 'browser' | 'desktop' | 'command';
type AgentsSubTab = 'fleet' | 'plugins' | 'mcp' | 'harness';

interface BrowserState {
  running: boolean;
  url: string;
  title: string;
  refs: Array<{ ref: string; tag: string; text: string; role: string }>;
  screenshotDataUrl?: string;
}

interface ToolCardItem extends WorkspaceToolCardLike {
  tool: string;
  status: 'ok' | 'error';
  summary: string;
  action?: 'open_3d' | 'open_browser' | 'open_desktop' | 'open_whiteboard' | 'open_drawing' | 'open_artifact';
  previewImage?: string;
  url?: string;
  projectId?: string;
  filePath?: string;
  fileName?: string;
  format?: string;
}

interface DesktopBridge {
  isElectron?: boolean;
  openOverlay?: () => void;
  toggleNotch?: () => void;
  triggerGlow?: (payload: Record<string, unknown>) => Promise<unknown> | void;
  windowControl?: (action: 'minimize' | 'maximize' | 'close') => void;
  onNavigateTab?: (cb: (tab: string) => void) => () => void;
}

export const App: React.FC = () => {
  const standaloneMode = useMemo(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('standalone');
      if (p === 'whiteboard' || p === 'meeting') return p;
    } catch {}
    return null;
  }, []);
  const [view, setView] = useState<NavView>('chat');
  const [bootSplash, setBootSplash] = useState(true);
  const [railOpen, setRailOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [requestedWhiteboardId, setRequestedWhiteboardId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('browser');
  const [agentsSubTab, setAgentsSubTab] = useState<AgentsSubTab>('fleet');
  const [activePreviewArtifact, setActivePreviewArtifact] = useState<WorkspaceArtifact | null>(null);
  const [previewFullScreen, setPreviewFullScreen] = useState(false);
  const [showArtifactsGallery, setShowArtifactsGallery] = useState(false);
  const [customArtifacts, setCustomArtifacts] = useState<WorkspaceArtifact[]>([]);
  const [deletedArtifactIds, setDeletedArtifactIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('aegis_deleted_artifact_ids_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [showAllSubagents, setShowAllSubagents] = useState(false);
  const [selectedBotIdFromWorkspace, setSelectedBotIdFromWorkspace] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [studioTab, setStudioTab] = useState<'motion' | 'sheets' | 'research' | 'science'>('motion');
  const [showGuidedTour, setShowGuidedTour] = useState(false);
  const [showIntroVideo, setShowIntroVideo] = useState(false);

  // Threads & Chat
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [btwCards, setBtwCards] = useState<Array<{ id: string; question: string; answer: string; timestamp: string }>>([]);
  const [workspaceTodos, setWorkspaceTodos] = useState<Array<{ id: string; text: string; status: 'done' | 'running' | 'pending' }>>([]);
  const [nextStepPills, setNextStepPills] = useState<string[]>([]);
  const [voiceListening, setVoiceListening] = useState(false);
  const [wakeWordActive, setWakeWordActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const speechRecRef = useRef<any>(null);
  const wakeRecRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // 3D & 2D Studio + Cache Library
  const [assets3D, setAssets3D] = useState<Array<ThreeDSceneSpec & { useCount: number }>>([]);
  const [activeScene, setActiveScene] = useState<ThreeDSceneSpec | null>(null);
  const [studioPrompt, setStudioPrompt] = useState('');
  const [studioMode, setStudioMode] = useState<'3d' | '2d'>('3d');
  const [activeSketch, setActiveSketch] = useState<Sketch2DSpec | null>(null);
  const [generatingVisual, setGeneratingVisual] = useState(false);

  // Ages Browser (Drawer)
  const [browserUrl, setBrowserUrl] = useState('example.com');
  const [browserState, setBrowserState] = useState<BrowserState>({ running: false, url: '', title: 'Idle', refs: [] });
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserTypeRef, setBrowserTypeRef] = useState('@b1');
  const [browserTypeText, setBrowserTypeText] = useState('');

  // Desktop UIA & Tools (Drawer)
  const [tools, setTools] = useState<AgesToolDefinition[]>([]);
  const [toolFilter, setToolFilter] = useState('');
  const [desktopResult, setDesktopResult] = useState<string>('');
  const [launchAppName, setLaunchAppName] = useState('notepad');
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [cmdHubOutput, setCmdHubOutput] = useState('');
  const [extState, setExtState] = useState<{
    online?: boolean;
    browser?: string;
    activeTitle?: string;
    activeUrl?: string;
    tabs?: Array<{ id: number; title: string; url: string; active: boolean; debugging: boolean }>;
    downloads?: Array<{ id: number; filename: string; state: string }>;
    consoleLogs?: Array<{ level: string; text: string }>;
  }>({});

  // Memory, Graph & Transcripts
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [edges, setEdges] = useState<KnowledgeEdge[]>([]);
  const [transcripts, setTranscripts] = useState<VoiceTranscript[]>([]);
  const [memorySearch, setMemorySearch] = useState('');
  const [projectFolders, setProjectFolders] = useState<Array<{ id: string; name: string; collapsed?: boolean }>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ages.project.folders.v1') || 'null');
      if (Array.isArray(saved)) {
        // Conversations belong in the Conversations area, never as default "Projects".
        const cleaned = saved.filter((f: { id?: string }) => f && f.id !== 'proj_ages' && f.id !== 'proj_aegis2');
        if (cleaned.length !== saved.length) {
          localStorage.setItem('ages.project.folders.v1', JSON.stringify(cleaned));
        }
        return cleaned;
      }
    } catch {}
    return [];
  });
  const [threadFolderMap, setThreadFolderMap] = useState<Record<string, string>>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('ages.thread.folderMap.v1') || '{}') || {};
      const cleaned: Record<string, string> = {};
      for (const [tid, fid] of Object.entries(parsed as Record<string, string>)) {
        if (fid !== 'proj_ages' && fid !== 'proj_aegis2') cleaned[tid] = fid;
      }
      if (Object.keys(cleaned).length !== Object.keys(parsed).length) {
        localStorage.setItem('ages.thread.folderMap.v1', JSON.stringify(cleaned));
      }
      return cleaned;
    } catch {
      return {};
    }
  });
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [memoryTierFilter, setMemoryTierFilter] = useState<'all' | 'long' | 'short'>('all');
  const [memoryStats, setMemoryStats] = useState<{
    totalMemories: number;
    embeddedCount: number;
    upgraded256Count: number;
    embeddingDimension: number;
    ftsIndexedCount: number;
    knowledgeEdgesCount: number;
  } | null>(null);
  const [reindexingMemory, setReindexingMemory] = useState(false);
  const [newMemTitle, setNewMemTitle] = useState('');
  const [newMemContent, setNewMemContent] = useState('');
  const [newMemTier, setNewMemTier] = useState<'long' | 'short'>('long');
  const [newMemCategory, setNewMemCategory] = useState<MemoryItem['category']>('fact');

  // Agents, Plugins, MCP, GWS, Harness²
  const [charters, setCharters] = useState<SubagentCharter[]>([]);
  const [runs, setRuns] = useState<SubagentRun[]>([]);
  const [mail, setMail] = useState<AgentMailMessage[]>([]);
  const [spawnAgentId, setSpawnAgentId] = useState('3d-architect');
  const [spawnObjective, setSpawnObjective] = useState('Expand the human brain and show cortical neurons');
  const [harnessComponents, setHarnessComponents] = useState<Array<{ slot: string; name: string; content: string }>>([]);
  const [editingHarness, setEditingHarness] = useState<{ slot: string; name: string; content: string } | null>(null);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [plugins, setPlugins] = useState<PluginConfig[]>([]);
  const [gwsStatus, setGwsStatus] = useState<{ gwsInstalled: boolean; gogInstalled: boolean; activeCli: string; installHint: string } | null>(null);
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpCmd, setNewMcpCmd] = useState('');
  const [gwsResult, setGwsResult] = useState('');

  // Settings & Providers
  const [providers, setProviders] = useState<ProviderDefinition[]>([]);
  const [webSearchQuery, setWebSearchQuery] = useState('');
  const [webSearchResults, setWebSearchResults] = useState<WebSearchResultCardItem[]>([]);
  const [webSearchProvider, setWebSearchProvider] = useState('web');
  const [webSearchLoading, setWebSearchLoading] = useState(false);
  const [webSearchError, setWebSearchError] = useState('');
  const [appTheme, setAppTheme] = useState(() => localStorage.getItem('ages.ui.theme') || 'obsidian');
  const [cotStepMap, setCotStepMap] = useState<Record<string, number>>({});
  const [agentBots, setAgentBots] = useState<AgentBotRecord[]>([]);
  const [bgJobs, setBgJobs] = useState<BackgroundJobRecord[]>([]);
  const [agentTax, setAgentTax] = useState<AgentTaxSummary | null>(null);
  const [extSubTab, setExtSubTab] = useState<'plugins' | 'mcp' | 'harness'>('plugins');

  useEffect(() => {
    document.documentElement.dataset.theme = appTheme;
    try {
      localStorage.setItem('ages.ui.theme', appTheme);
    } catch {}
  }, [appTheme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'ages.ui.theme' && e.newValue) {
        setAppTheme(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const runLiveWebSearch = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setWebSearchQuery(clean);
    setWebSearchLoading(true);
    setWebSearchError('');
    try {
      const res = await apiPost<{
        ok?: boolean;
        provider?: string;
        results?: WebSearchResultCardItem[];
        error?: string;
      }>('/api/search/web', { query: clean, numResults: 6 });
      setWebSearchProvider('web');
      if (res.ok && Array.isArray(res.results)) {
        setWebSearchResults(res.results);
      } else {
        setWebSearchResults([]);
        setWebSearchError(res.error || 'No web results returned');
      }
    } catch {
      setWebSearchError('Web search unreachable');
    } finally {
      setWebSearchLoading(false);
    }
  };
  const [pendingSettingsSection, setPendingSettingsSection] = useState<UnifiedSettingsSection | null>(null);
  const [liveModels, setLiveModels] = useState<ModelDescriptor[]>([]);
  const [modelsNote, setModelsNote] = useState('');

  const desktop = (window as unknown as { agesDesktop?: DesktopBridge }).agesDesktop;

  const loadBootstrap = async () => {
    const [s, th, a3d, tList, prov] = await Promise.all([
      apiGet<AppSettings>('/api/settings'),
      apiGet<{ threads: ChatThread[] }>('/api/threads'),
      apiGet<{ assets: Array<ThreeDSceneSpec & { useCount: number }> }>('/api/assets-3d'),
      apiGet<{ tools: AgesToolDefinition[] }>('/api/tools'),
      apiGet<{ providers: ProviderDefinition[] }>('/api/providers'),
    ]);
    setSettings(s);
    setThreads(th.threads);
    setAssets3D(a3d.assets);
    if (a3d.assets[0]) setActiveScene(a3d.assets[0]);
    setTools(tList.tools);
    setProviders(prov.providers);
    if (th.threads[0]) {
      setActiveThreadId(th.threads[0].id);
      const msgs = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${th.threads[0].id}/messages`);
      setMessages(msgs.messages);
    }
    const activeProv = prov.providers.find((p) => p.id === s.activeProviderId);
    if (activeProv) setLiveModels(activeProv.defaultModels);
  };

  useEffect(() => {
    void loadBootstrap();
    const unsub = desktop?.onNavigateTab?.((t) => {
      if (t === 'chat' || t === 'memory' || t === 'agents' || t === 'settings') {
        setView(t);
      }
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const t = setTimeout(() => setBootSplash(false), 1150);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (view === 'memory') void refreshMemory();
    if (view === 'agents' || view === 'extensions') void refreshAgentsAndIntegrations();
  }, [view]);

  const refreshMemory = async (q = memorySearch, tier = memoryTierFilter) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (tier !== 'all') params.set('tier', tier);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const [memRes, trRes, statsRes] = await Promise.all([
      apiGet<{ memories: MemoryItem[]; edges: KnowledgeEdge[] }>(`/api/memories${qs}`),
      apiGet<{ transcripts: VoiceTranscript[] }>('/api/transcripts'),
      apiGet<{
        ok?: boolean;
        totalMemories: number;
        embeddedCount: number;
        upgraded256Count: number;
        embeddingDimension: number;
        ftsIndexedCount: number;
        knowledgeEdgesCount: number;
      }>('/api/memories/stats').catch(() => null),
    ]);
    setMemories(memRes.memories);
    setEdges(memRes.edges);
    setTranscripts(trRes.transcripts);
    if (statsRes) setMemoryStats(statsRes);
  };

  const refreshAgentsAndIntegrations = async () => {
    const [sub, har, integ, botsRes, jobsRes, taxRes] = await Promise.all([
      apiGet<{ charters: SubagentCharter[]; runs: SubagentRun[]; mail: AgentMailMessage[] }>('/api/subagents'),
      apiGet<{ components: Array<{ slot: string; name: string; content: string }> }>('/api/harness'),
      apiGet<{
        mcpServers: McpServerConfig[];
        plugins: PluginConfig[];
        googleWorkspace: { gwsInstalled: boolean; gogInstalled: boolean; activeCli: string; installHint: string };
      }>('/api/integrations'),
      apiGet<{ ok?: boolean; bots?: AgentBotRecord[] }>('/api/agents/bots').catch(() => ({ bots: [] })),
      apiGet<{ ok?: boolean; jobs?: BackgroundJobRecord[] }>('/api/agents/background-jobs').catch(() => ({ jobs: [] })),
      apiGet<{ ok?: boolean; tax?: AgentTaxSummary }>('/api/agents/tax').catch(() => ({ tax: null })),
    ]);
    setCharters(sub.charters);
    setRuns(sub.runs);
    setMail(sub.mail);
    setHarnessComponents(har.components);
    setMcpServers(integ.mcpServers);
    setPlugins(integ.plugins);
    setGwsStatus(integ.googleWorkspace);
    if (Array.isArray(botsRes.bots)) setAgentBots(botsRes.bots);
    if (Array.isArray(jobsRes.jobs)) setBgJobs(jobsRes.jobs);
    if (taxRes.tax) setAgentTax(taxRes.tax);
  };

  const openFullOverlay = () => {
    if (desktop?.openOverlay) desktop.openOverlay();
    else window.open('/overlay.html', '_blank');
  };

  const toggleNotchSurface = () => {
    if (desktop?.toggleNotch) desktop.toggleNotch();
    else window.open('/notch.html', '_blank');
  };

  const speakText = (text: string) => {
    const lang = settings?.voice.language === 'hi-IN' ? 'hi-IN' : 'auto';
    void apiPost('/api/voice/mute-wake', { muted: true }).catch(() => {});
    void speakNeuralExclusive({
      text,
      language: lang,
      onStart: () => {
        (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop?.triggerGlow?.({
          mode: 'speaking',
          color: 'yellow',
          tag: 'Speaking',
          text: text.slice(0, 88),
          persistent: true,
        });
      },
      onEnd: () => {
        void apiPost('/api/voice/mute-wake', { muted: false }).catch(() => {});
        (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop?.triggerGlow?.({
          hide: true,
        });
      },
    });
  };

  const toggleWakeWordListener = async (forceOn?: boolean) => {
    const next = forceOn ?? !wakeWordActive;
    // Disabling the resident listener is destructive to the hands-free workflow:
    // require an explicit confirmation so a stale pill or synthetic click can't kill it.
    if (!next) {
      const confirmed = window.confirm('Turn off the "Hey Ages" wake-word listener? You can turn it back on from this pill.');
      if (!confirmed) return;
    }
    try {
      const res = await apiPost<{ running: boolean; lastHeard?: string; error?: string }>('/api/voice/daemon', {
        enabled: next,
        confirm: !next,
      });
      setWakeWordActive(Boolean(res.running));
      setSettings((prev) => (prev ? { ...prev, wakeWord: { ...prev.wakeWord, enabled: next } } : prev));
      setVoiceStatus(
        res.running
          ? 'Windows native "Hey Ages" active — say "Hey Ages, open Spotify" or "Hey Aegis, pause"'
          : res.error || '',
      );
    } catch {
      setWakeWordActive(false);
      setVoiceStatus('Could not toggle native wake-word daemon.');
    }
  };

  if (typeof window !== 'undefined') {
    (window as unknown as { __agesSpeakText?: (t: string) => void }).__agesSpeakText = speakText;
  }

  // Live-sync chat messages so voice/Notch turns appear in the main workspace without a restart.
  useEffect(() => {
    if (!activeThreadId) return;
    const sync = async () => {
      try {
        const msgs = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${activeThreadId}/messages`);
        setMessages((prev) => {
          // Only update if the server has more messages than we do (avoid clobbering optimistic UI).
          if (msgs.messages.length > prev.length) return msgs.messages;
          return prev;
        });
      } catch {}
    };
    const timer = window.setInterval(sync, 4000);
    return () => window.clearInterval(timer);
  }, [activeThreadId]);

  useEffect(() => {
    const syncWakeWord = () => {
      void apiGet<{ running: boolean; lastHeard?: string; lastAction?: string }>('/api/voice/daemon')
        .then((d) => setWakeWordActive(Boolean(d.running)))
        .catch(() => {});
    };
    syncWakeWord();
    // Keep the pill honest: the listener is supervised by the server, so the UI must follow reality.
    const timer = window.setInterval(syncWakeWord, 10000);
    return () => window.clearInterval(timer);
  }, []);

  const toggleChatVoice = async () => {
    if (voiceListening) {
      try {
        speechRecRef.current?.stop?.();
      } catch {}
      setVoiceListening(false);
      setVoiceStatus('');
      triggerHaptic('listen_stop');
      return;
    }

    // Fast Electron STT: Hardware AEC + DSP Voice Isolation -> Groq whisper-large-v3-turbo
    if (typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined') {
      try {
        stopAllSpeech();
        const mic = await acquireEchoCancelledMic();
        const stream = mic.processedStream;
        const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
        const recorder = new MediaRecorder(stream, { mimeType: mime });
        const chunks: BlobPart[] = [];
        speechRecRef.current = {
          stop: () => {
            if (recorder.state !== 'inactive') recorder.stop();
          },
        };
        setVoiceListening(true);
        triggerHaptic('listen_start');
        setVoiceStatus('Listening with Echo Cancellation… speak now');
        (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop?.triggerGlow?.({
          mode: 'listening',
          color: 'blue',
          tag: 'Listening',
          text: 'Speak naturally (AEC active)…',
          persistent: true,
        });

        let vadTimer: ReturnType<typeof setInterval> | null = null;
        let heardSpeech = false;
        try {
          let silenceMs = 0;
          let noiseFloor = 0.004;
          const startedAt = Date.now();
          vadTimer = setInterval(() => {
            const { rms, speechRatio } = mic.getSpeechMetrics();
            if (!heardSpeech && Date.now() - startedAt < 500) {
              noiseFloor = Math.min(0.015, Math.max(0.003, noiseFloor * 0.7 + rms * 0.3));
            }
            const threshold = Math.max(0.009, noiseFloor * 2.2);
            // Ignore steady music/bass noise with poor human-speech formant ratio
            if (rms > threshold && speechRatio >= 0.32) {
              heardSpeech = true;
              silenceMs = 0;
            } else if (heardSpeech) {
              silenceMs += 120;
            }
            if ((heardSpeech && silenceMs >= 1350) || Date.now() - startedAt > 15000) {
              if (recorder.state !== 'inactive') recorder.stop();
            }
          }, 120);
        } catch {}

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          if (vadTimer) clearInterval(vadTimer);
          mic.cleanup();
          setVoiceListening(false);
          const glowApi = (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop;
          if (!chunks.length || !heardSpeech) {
            // Strict silence gate: never send silent audio to STT (prevents phantom "thank you" dictation).
            setVoiceStatus('');
            glowApi?.triggerGlow?.({ hide: true });
            return;
          }
          setVoiceStatus('Transcribing via Groq Whisper Turbo…');
          glowApi?.triggerGlow?.({ mode: 'listening', color: 'blue', tag: 'Transcribing', text: 'Groq Whisper v3 Turbo…', durationMs: 2200 });
          const blob = new Blob(chunks, { type: mime });
          const form = new FormData();
          form.append('audio', blob, 'chat-voice.webm');
          form.append('language', settings?.voice.language || 'en-IN');
          try {
            const res = await fetch('/api/voice/stt', { method: 'POST', body: form });
            const json = (await res.json()) as { ok?: boolean; text?: string; error?: string; selfCorrected?: boolean };
            const text = (json.text || '').trim();
            if (json.ok && text) {
              if (isLikelySelfEcho(text)) {
                setVoiceStatus('Filtered speaker echo');
                glowApi?.triggerGlow?.({ hide: true });
                return;
              }
              setChatInput(text);
              setVoiceStatus(json.selfCorrected ? `Auto-corrected: "${text}"` : `Heard: "${text}"`);
              glowApi?.triggerGlow?.({ mode: 'done', color: 'green', tag: 'Heard', text, durationMs: 2200 });
              if (/^(hey[\s,]*)?(just\s+wait|wait|hold\s+on)\b/i.test(text)) {
                setVoiceStatus('Standing by…');
                triggerHaptic('listen_stop');
              } else {
                void sendChat(text, true);
              }
            } else {
              setVoiceStatus(json.error || 'No speech detected — tap mic to retry.');
              glowApi?.triggerGlow?.({ hide: true });
            }
          } catch {
            setVoiceStatus('STT connection error — check Ages server.');
            glowApi?.triggerGlow?.({ hide: true });
          }
        };
        recorder.start(200);
        return;
      } catch (err) {
        setVoiceListening(false);
        setVoiceStatus(`Mic unavailable: ${err instanceof Error ? err.message : 'permission denied'}`);
        return;
      }
    }
    setVoiceStatus('Microphone recording unavailable.');
  };

  const sendChat = async (overrideText?: string, fromVoice = false) => {
    const rawText = (overrideText ?? chatInput).trim();
    const hasImg = Boolean(attachedImage);
    if (!rawText && !hasImg) return;
    const text = rawText || 'Analyze the attached image.';

    // Non-blocking "/btw <question>" side-channel chat (works even while main agent is running!)
    if (/^\/btw\s+/i.test(text)) {
      const q = text.replace(/^\/btw\s+/i, '').trim();
      setChatInput('');
      if (!q) return;
      const tempId = `btw-${Date.now()}`;
      setBtwCards((prev) => [{ id: tempId, question: q, answer: 'Thinking...', timestamp: new Date().toLocaleTimeString() }, ...prev.slice(0, 3)]);
      try {
        const res = await apiPost<{ answer: string }>('/api/chat/btw', { question: q });
        setBtwCards((prev) => prev.map((c) => (c.id === tempId ? { ...c, answer: res.answer } : c)));
      } catch {
        setBtwCards((prev) => prev.map((c) => (c.id === tempId ? { ...c, answer: 'Unable to reach /btw endpoint.' } : c)));
      }
      return;
    }

    if (sending) return;
    setSending(true);
    setChatInput('');
    const imgToSend = attachedImage;
    setAttachedImage(null);

    // Show user message + live "Thinking..." bubble IMMEDIATELY in chat area
    playMascotEarcon('send');
    setNextStepPills([]);
    const optimisticUserId = `tmp-u-${Date.now()}`;
    const optimisticAsstId = `tmp-a-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const optimisticUser: ChatMessage = {
      id: optimisticUserId,
      threadId: activeThreadId,
      role: 'user',
      content: text,
      modality: fromVoice ? 'voice' : 'text',
      metadata: imgToSend ? { imageDataUrl: imgToSend } : undefined,
      createdAt: nowIso,
    };
    const optimisticAsst: ChatMessage = {
      id: optimisticAsstId,
      threadId: activeThreadId,
      role: 'assistant',
      content: `Thinking via ${settings?.providers[settings.activeProviderId]?.selectedModel || settings?.activeProviderId || 'Ages'}...`,
      modality: 'text',
      metadata: { pending: true },
      createdAt: nowIso,
    };
    setMessages((prev) => [...prev, optimisticUser, optimisticAsst]);

    try {
      const res = await apiPost<{
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
        visual3D?: ThreeDSceneSpec | null;
        toolCards?: ToolCardItem[];
        assignedTasks?: Array<{ id: string; text: string; status: 'done' | 'running' | 'pending' }>;
        nextSteps?: string[];
      }>('/api/chat', {
        threadId: activeThreadId,
        message: text,
        modality: fromVoice ? 'voice' : 'text',
        imageDataUrl: imgToSend || undefined,
      });
      const enrichedUserMsg: ChatMessage = imgToSend
        ? { ...res.userMessage, metadata: { ...(res.userMessage.metadata || {}), imageDataUrl: imgToSend } }
        : res.userMessage;
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserId && m.id !== optimisticAsstId),
        enrichedUserMsg,
        res.assistantMessage,
      ]);
      playMascotEarcon('receive');
      if (Array.isArray(res.nextSteps) && res.nextSteps.length > 0) {
        setNextStepPills(res.nextSteps.slice(0, 3));
      }
      // Only create Session Tasks when the MODEL explicitly assigns tasks!
      if (res.assignedTasks && res.assignedTasks.length > 0) {
        setWorkspaceTodos(res.assignedTasks);
      }
      if (fromVoice && res.assistantMessage?.content) {
        console.log('[Aegis] voice reply -> speakText', res.assistantMessage.content.slice(0, 80));
        speakText(res.assistantMessage.content);
      } else if (fromVoice) {
        console.log('[Aegis] voice reply but no content; skip TTS', res.assistantMessage);
      }
      if (res.visual3D) {
        setActiveScene(res.visual3D);
        const art3d: WorkspaceArtifact = {
          id: `art-3d-${res.assistantMessage?.id || Date.now()}`,
          title: res.visual3D.title || 'Interactive 3D Scene',
          fileName: `${(res.visual3D.title || 'scene').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.glb`,
          kind: '3d',
          categoryLabel: '3D Model',
          extLabel: '3D',
          scene3D: res.visual3D,
          createdAt: new Date().toISOString(),
          sourceMessageId: res.assistantMessage?.id,
          source: 'chat',
        };
        setActivePreviewArtifact(art3d);
      } else if (res.toolCards && res.toolCards.length > 0) {
        const previewableCard = res.toolCards.find(
          (c) =>
            c.action === 'open_browser' ||
            c.action === 'open_desktop' ||
            c.action === 'open_artifact' ||
            Boolean(c.fileName || c.filePath),
        );
        if (previewableCard) {
          if (previewableCard.action === 'open_browser') {
            const snap = await apiGet<BrowserState>('/api/browser/state').catch(() => null);
            if (snap) setBrowserState(snap);
            void apiGet<typeof extState>('/api/extension/status').then(setExtState).catch(() => {});
          }
          setActivePreviewArtifact(buildToolPreviewArtifact(previewableCard));
        }
      } else if (res.assistantMessage) {
        const generated = extractArtifactsFromMessage(res.assistantMessage);
        if (generated.length > 0) {
          setActivePreviewArtifact(generated[0]);
        }
      }
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticAsstId
            ? { ...m, content: 'Request failed or timed out. Check your selected model in Settings.', metadata: {} }
            : m,
        ),
      );
    } finally {
      setSending(false);
    }
  };

  const generateStudioVisual = async (overrideMode?: '3d' | '2d', overridePrompt?: string) => {
    const targetMode = overrideMode || studioMode;
    const targetPrompt = (overridePrompt || studioPrompt).trim();
    if (!targetPrompt) return;
    setStudioMode(targetMode);
    setGeneratingVisual(true);
    try {
      const res = await apiPost<{ mode: '3d' | '2d'; scene?: ThreeDSceneSpec; sketch?: Sketch2DSpec }>('/api/visual/generate', {
        prompt: targetPrompt,
        mode: targetMode,
        style: 'pbr',
      });
      if (res.mode === '3d' && res.scene) {
        setActiveScene(res.scene);
        setActiveSketch(null);
      } else if (res.sketch) {
        setActiveSketch(res.sketch);
      }
      const lib = await apiGet<{ assets: Array<ThreeDSceneSpec & { useCount: number }> }>('/api/assets-3d');
      setAssets3D(lib.assets);
    } finally {
      setGeneratingVisual(false);
    }
  };

  const activeProviderCfg = settings?.providers[settings.activeProviderId];

  // Aggregate all AI-generated files/artifacts & tool previews across the active conversation (excluding deleted items)
  const allArtifacts = useMemo<WorkspaceArtifact[]>(() => {
    const deletedSet = new Set(deletedArtifactIds);
    const out: WorkspaceArtifact[] = customArtifacts.filter((a) => !deletedSet.has(a.id));
    const seen = new Set<string>(out.map((a) => a.id));
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const msgArts = extractArtifactsFromMessage(m);
      for (const a of msgArts) {
        if (!deletedSet.has(a.id) && !seen.has(a.id)) {
          seen.add(a.id);
          out.push(a);
        }
      }
      const cards = (m.metadata?.toolCards as ToolCardItem[] | undefined) ?? [];
      for (const c of cards) {
        if (c.previewImage || c.action === 'open_browser' || c.action === 'open_desktop' || c.fileName || c.filePath) {
          const tArt = buildToolPreviewArtifact(c);
          const uid = `${tArt.id}-${m.id}`;
          if (!deletedSet.has(uid) && !seen.has(uid)) {
            seen.add(uid);
            out.push({ ...tArt, id: uid, sourceMessageId: m.id });
          }
        }
      }
    }
    return out;
  }, [messages, customArtifacts, deletedArtifactIds]);

  const deleteArtifact = (art: WorkspaceArtifact) => {
    setCustomArtifacts((prev) => prev.filter((a) => a.id !== art.id));
    setDeletedArtifactIds((prev) => {
      const next = Array.from(new Set([...prev, art.id]));
      try {
        localStorage.setItem('aegis_deleted_artifact_ids_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    if (activePreviewArtifact?.id === art.id) {
      setActivePreviewArtifact(null);
      setPreviewFullScreen(false);
    }
    if (art.source === 'vault' && art.id) {
      void apiDelete(`/api/files/${encodeURIComponent(art.id)}`).catch(() => {});
    }
  };

  const deleteChatThread = async (threadIdToDelete: string) => {
    await apiDelete(`/api/threads/${encodeURIComponent(threadIdToDelete)}`).catch(() => {});
    setWorkspaceTodos([]);
    const remaining = threads.filter((x) => x.id !== threadIdToDelete);
    if (remaining.length > 0) {
      setThreads(remaining);
      if (activeThreadId === threadIdToDelete) {
        const next = remaining[0];
        setActiveThreadId(next.id);
        setActivePreviewArtifact(null);
        const r = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${next.id}/messages`).catch(() => ({ messages: [] }));
        setMessages(r.messages || []);
      }
      void refreshAgentsAndIntegrations();
      return;
    }
    // Always keep at least one clean blank conversation active after deleting the last thread
    const fresh = await apiPost<ChatThread>('/api/threads', { title: 'Aegis Workspace' });
    setThreads([fresh]);
    setActiveThreadId(fresh.id);
    setMessages([]);
    setActivePreviewArtifact(null);
    void refreshAgentsAndIntegrations();
  };

  const purgeAllChats = async () => {
    const res = await apiDelete<{ ok: boolean; thread: ChatThread }>('/api/threads/purge').catch(() => null);
    setWorkspaceTodos([]);
    if (res?.thread) {
      setThreads([res.thread]);
      setActiveThreadId(res.thread.id);
      setMessages([]);
      setCustomArtifacts([]);
      setActivePreviewArtifact(null);
      setPreviewFullScreen(false);
    }
    void refreshAgentsAndIntegrations();
  };

  const clearAllArtifacts = () => {
    const ids = allArtifacts.map((a) => a.id);
    setCustomArtifacts([]);
    setDeletedArtifactIds((prev) => {
      const next = Array.from(new Set([...prev, ...ids]));
      try {
        localStorage.setItem('aegis_deleted_artifact_ids_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setActivePreviewArtifact(null);
    setPreviewFullScreen(false);
  };

  const openToolCardInPreview = async (card: WorkspaceToolCardLike) => {
    if (card.action === 'open_browser' || /browser/i.test(card.tool)) {
      const snap = await apiGet<BrowserState>('/api/browser/state').catch(() => null);
      if (snap) setBrowserState(snap);
      void apiGet<typeof extState>('/api/extension/status').then(setExtState).catch(() => {});
    }
    setActivePreviewArtifact(buildToolPreviewArtifact(card));
  };

  // Close Settings Modal on Escape
  useEffect(() => {
    if (!settingsModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsModalOpen]);

  const navItems: Array<{ id: NavView; label: string; icon: React.ReactNode }> = [
    { id: 'chat', label: 'Workspace', icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { id: 'agents', label: 'Aegis Agents', icon: <Bot className="w-3.5 h-3.5" /> },
    { id: 'extensions', label: 'Plugins', icon: <Cpu className="w-3.5 h-3.5" /> },
    { id: 'memory', label: 'Memory', icon: <Brain className="w-3.5 h-3.5" /> },
    { id: 'studios', label: 'Studios', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon className="w-3.5 h-3.5" /> },
  ];

  // Dynamic Active / Running Agent Tasks ONLY (never clutter sidebar with old completed checklist noise)
  const workspaceSubagents = useMemo(() => {
    const items: Array<{
      id: string;
      botId?: string | null;
      name: string;
      objective: string;
      status: 'running' | 'done' | 'paused';
      kind: 'job' | 'run';
    }> = [];
    const seen = new Set<string>();
    const botsById = new Map(agentBots.map((b) => [b.id, b.name]));

    for (const j of bgJobs) {
      const label = `${j.title || ''} ${j.objective || ''}`.trim();
      if (!label || /(patrol tick|heartbeat|health ping)/i.test(label)) continue;
      const isRunning = j.status === 'running' || j.status === 'queued';
      if (!isRunning) continue;
      const key = `job:${j.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: j.id,
        botId: j.botId || 'bot-aegis-pilot',
        name: (j.botId && botsById.get(j.botId)) || j.agentId || 'Aegis Bot',
        objective: j.title || j.objective,
        status: 'running',
        kind: 'job',
      });
    }

    for (const r of runs) {
      const key = `run:${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: r.id,
        botId: 'bot-aegis-pilot',
        name: r.agentId || 'Aegis Agent',
        objective: r.objective,
        status: r.status === 'running' ? 'running' : r.status === 'failed' ? 'paused' : 'done',
        kind: 'run',
      });
    }

    return items.slice(0, 12);
  }, [agentBots, bgJobs, runs]);

  const quickCommands = [
    { label: 'Inspect Screen + Summarize Active Window', prompt: 'Hey Ages, see my screen', tag: 'VISION · DPI' },
    { label: 'Studio Video Edge Lighting (4-Corner Ambilight)', prompt: 'Hey Ages, activate studio lighting', tag: 'STUDIO · 0 API' },
    { label: 'Tile Open Windows Side-by-Side', prompt: 'Hey Ages, tile windows side by side', tag: 'WIN32 · UIA' },
    { label: 'Find & Open Latest Download', prompt: 'Hey Ages, open latest download', tag: 'FILES · FAST' },
    { label: 'Inspect Live Chrome / Edge Tabs & Debugger', prompt: 'Hey Ages, list browser tabs', tag: 'CDP · EXT' },
    { label: 'Check RTX GPU, CPU, RAM & Local IP', prompt: 'Hey Ages, check GPU and CPU', tag: 'TELEMETRY' },
  ];

  if (standaloneMode === 'whiteboard') {
    return (
      <div className="h-screen w-screen overflow-hidden bg-[#0e0e11] text-[#ededef]">
        <React.Suspense fallback={<div className="h-full flex items-center justify-center text-xs text-zinc-400">Loading Aegis Whiteboard...</div>}>
          <AegisWhiteboard requestedProjectId={requestedWhiteboardId} />
        </React.Suspense>
      </div>
    );
  }
  if (standaloneMode === 'meeting') {
    return (
      <div className="h-screen w-screen overflow-hidden bg-[#0e0e11] text-[#ededef]">
        <React.Suspense fallback={<div className="h-full flex items-center justify-center text-xs text-zinc-400">Loading Aegis Meeting...</div>}>
          <AegisMeeting />
        </React.Suspense>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0a0a0c] text-[#ededef]">
      {/* Large SVG-only Boot Loading Splash (Zero Text) */}
      {bootSplash && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0a0a0c] transition-opacity duration-500">
          <img
            src="/assets/aegis-loader.svg"
            alt=""
            className="w-36 h-36 object-contain ages-mascot-wake"
          />
        </div>
      )}

      {showOnboarding && settings && (
        <OnboardingModal
          settings={settings}
          onComplete={(updated) => {
            setSettings(updated);
            setShowOnboarding(false);
          }}
          onClose={() => setShowOnboarding(false)}
          onOpenIntroVideo={() => setShowIntroVideo(true)}
          onStartGuidedTour={() => setShowGuidedTour(true)}
        />
      )}

      <IntroVideoModal
        open={showIntroVideo}
        onClose={() => setShowIntroVideo(false)}
        onStartTour={() => setShowGuidedTour(true)}
      />

      <GuidedTourOverlay
        open={showGuidedTour}
        onClose={() => setShowGuidedTour(false)}
        onNavigateView={(targetView) => {
          if (targetView) setView(targetView as typeof view);
        }}
      />

      {/* Minimal Native Window Chrome (Linear / OpenHuman Inset Frame) */}
      <header className="h-9 shrink-0 px-3 flex items-center justify-between electron-drag select-none">
        <div className="flex items-center gap-2 electron-no-drag">
          <button
            onClick={() => setRailOpen((v) => !v)}
            title="Toggle sidebar"
            className="p-1 rounded-md text-[#64646d] hover:text-[#ededef] hover:bg-white/[0.05] transition"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <img src="/assets/aegis-logo-horizontal.svg" alt="Ages" className="h-4 w-auto object-contain" />
          <span className="text-[#3f3f46] text-xs">/</span>
          <span className="text-[11px] text-[#7c7c85] capitalize">
            {view === 'chat' ? 'Workspace' : view === 'extensions' ? 'Plugins' : view}
          </span>
        </div>

        <div className="flex items-center gap-1.5 electron-no-drag">
          <button
            onClick={() => toggleWakeWordListener()}
            title='Toggle continuous "Hey Ages" wake-word listener'
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] border transition ${
              wakeWordActive
                ? 'bg-[#d96b52]/20 border-[#d96b52]/60 text-[#ededef]'
                : 'border-transparent text-[#9898a1] hover:text-[#ededef] hover:bg-white/[0.05]'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${wakeWordActive ? 'bg-emerald-400 animate-ping' : 'bg-[#52525b]'}`} />
            <span>Hey Ages</span>
          </button>
          <button
            onClick={toggleNotchSurface}
            className="px-2 py-0.5 rounded-md text-[11px] text-[#9898a1] hover:text-[#ededef] hover:bg-white/[0.05] transition"
          >
            Notch
          </button>
          <button
            onClick={() => {
              if (activePreviewArtifact) {
                setActivePreviewArtifact(null);
                setPreviewFullScreen(false);
              } else if (allArtifacts.length > 0) {
                setActivePreviewArtifact(allArtifacts[0]);
              } else {
                setShowArtifactsGallery(true);
              }
            }}
            title={activePreviewArtifact ? 'Close Preview Canvas' : 'Open Artifacts & Preview Canvas'}
            className={`p-1 rounded-md transition ${
              activePreviewArtifact
                ? 'bg-white/[0.09] text-[#ededef]'
                : 'text-[#64646d] hover:text-[#ededef] hover:bg-white/[0.05]'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>

          {desktop?.isElectron && (
            <div className="flex items-center ml-1.5 pl-2 border-l border-white/[0.07] gap-0.5">
              <button
                onClick={() => desktop.windowControl?.('minimize')}
                className="p-1 rounded hover:bg-white/[0.07] text-[#7c7c85] hover:text-[#ededef]"
              >
                <Minus className="w-3 h-3" />
              </button>
              <button
                onClick={() => desktop.windowControl?.('maximize')}
                className="p-1 rounded hover:bg-white/[0.07] text-[#7c7c85] hover:text-[#ededef]"
              >
                <Square className="w-2.5 h-2.5" />
              </button>
              <button
                onClick={() => desktop.windowControl?.('close')}
                className="p-1 rounded hover:bg-[#d96b52] text-[#7c7c85] hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Body: Chrome Frame + Left Rail + Inset Main Sheet + Optional Right Workbench */}
      <div className="flex flex-1 min-h-0 px-2 pb-2 gap-2 overflow-hidden">
        {/* Zone 1: Minimal Monochrome Sidebar (Linear / OpenDots) */}
        {railOpen && (
          <aside className="w-[228px] shrink-0 flex flex-col justify-between py-1 px-1 select-none">
            <div className="flex flex-col gap-4 min-h-0 flex-1">
              <nav className="space-y-0.5">
                {navItems.map((item) => {
                  const active = item.id === 'settings' ? settingsModalOpen : view === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        if (item.id === 'settings') {
                          setSettingsModalOpen(true);
                        } else {
                          setView(item.id);
                        }
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition ${
                        active
                          ? 'bg-white/[0.07] text-[#ededef] font-medium'
                          : 'text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.035]'
                      }`}
                    >
                      <span className={active ? 'text-[#d96b52]' : 'text-[#64646d]'}>{item.icon}</span>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setView('artifacts')}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition ${
                    view === 'artifacts'
                      ? 'bg-white/[0.07] text-[#ededef] font-medium'
                      : 'text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.035]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Layers className={`w-3.5 h-3.5 ${view === 'artifacts' ? 'text-[#d96b52]' : 'text-[#64646d]'}`} />
                    <span>Artifacts</span>
                  </span>
                  {allArtifacts.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-white/[0.07] font-mono text-[10px] text-[#a1a1aa] tabular-nums">
                      {allArtifacts.length}
                    </span>
                  )}
                </button>
              </nav>

              <div className="flex flex-col min-h-0 flex-1 overflow-y-auto space-y-3">
                {/* Projects -> Folders -> Chat Threads (matching reference tree) */}
                <div>
                  <div className="flex items-center justify-between px-2.5 mb-1">
                    <span className="text-[11px] font-medium text-[#64646d]">Projects</span>
                    <button
                      onClick={() => {
                        const name = window.prompt('New Project Folder name:', `Project ${projectFolders.length + 1}`);
                        if (!name?.trim()) return;
                        const next = [...projectFolders, { id: `proj_${Date.now()}`, name: name.trim(), collapsed: false }];
                        setProjectFolders(next);
                        try { localStorage.setItem('ages.project.folders.v1', JSON.stringify(next)); } catch {}
                      }}
                      title="New project folder"
                      className="p-0.5 rounded hover:bg-white/[0.07] text-[#64646d] hover:text-[#ededef]"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {projectFolders.map((folder) => {
                      const folderThreads = threads.filter((t) => threadFolderMap[t.id] === folder.id);
                      return (
                        <div key={folder.id}>
                          <div className="group flex items-center justify-between px-2 py-1 rounded-md text-[12px] text-[#a1a1aa] hover:bg-white/[0.04]">
                            <button
                              onClick={() => {
                                const next = projectFolders.map((f) => (f.id === folder.id ? { ...f, collapsed: !f.collapsed } : f));
                                setProjectFolders(next);
                                try { localStorage.setItem('ages.project.folders.v1', JSON.stringify(next)); } catch {}
                              }}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                            >
                              {folder.collapsed ? <ChevronRight className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
                              <Folder className="w-3.5 h-3.5 text-[#8c8c96] shrink-0" />
                              <span className="truncate font-medium">{folder.name}</span>
                            </button>
                            <button
                              onClick={async () => {
                                const t = await apiPost<ChatThread>('/api/threads', { title: `${folder.name} · ${threads.length + 1}` });
                                setThreads((prev) => [t, ...prev]);
                                const nextMap = { ...threadFolderMap, [t.id]: folder.id };
                                setThreadFolderMap(nextMap);
                                try { localStorage.setItem('ages.thread.folderMap.v1', JSON.stringify(nextMap)); } catch {}
                                setActiveThreadId(t.id);
                                setMessages([]);
                                setView('chat');
                              }}
                              title="New chat inside project folder"
                              className="opacity-0 group-hover:opacity-100 p-0.5 text-[#64646d] hover:text-[#ededef]"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          {!folder.collapsed && (
                            <div className="pl-4 space-y-0.5 mt-0.5">
                              {folderThreads.map((t) => {
                                const isSelected = activeThreadId === t.id && view === 'chat';
                                return (
                                  <div
                                    key={t.id}
                                    onClick={async () => {
                                      setActiveThreadId(t.id);
                                      setView('chat');
                                      const r = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${t.id}/messages`);
                                      setMessages(r.messages);
                                    }}
                                    className={`group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] cursor-pointer transition ${
                                      isSelected ? 'bg-white/[0.08] text-[#ededef] font-medium' : 'text-[#7c7c85] hover:text-[#d4d4dc] hover:bg-white/[0.03]'
                                    }`}
                                  >
                                    <span className="truncate">{t.title}</span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void deleteChatThread(t.id);
                                      }}
                                      title="Delete entire chat"
                                      className="opacity-0 group-hover:opacity-100 text-[#64646d] hover:text-[#d96b52]"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Standalone Conversations */}
                <div>
                  <div className="flex items-center justify-between px-2.5 mb-1">
                    <span className="text-[11px] font-medium text-[#64646d]">Conversations</span>
                    <button
                      onClick={async () => {
                        const t = await apiPost<ChatThread>('/api/threads', { title: `Session ${threads.length + 1}` });
                        setThreads((prev) => [t, ...prev]);
                        setActiveThreadId(t.id);
                        setMessages([]);
                        setView('chat');
                      }}
                      title="New conversation"
                      className="p-0.5 rounded hover:bg-white/[0.07] text-[#64646d] hover:text-[#ededef]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    {threads
                      .filter((t) => !threadFolderMap[t.id])
                      .map((t) => {
                        const isSelected = activeThreadId === t.id && view === 'chat';
                        return (
                          <div
                            key={t.id}
                            onClick={async () => {
                              setActiveThreadId(t.id);
                              setView('chat');
                              const r = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${t.id}/messages`);
                              setMessages(r.messages);
                            }}
                            className={`group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] cursor-pointer transition ${
                              isSelected ? 'bg-white/[0.08] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#d4d4dc] hover:bg-white/[0.03]'
                            }`}
                          >
                            <span className="truncate">{t.title}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void deleteChatThread(t.id);
                              }}
                              title="Delete entire chat"
                              className="opacity-0 group-hover:opacity-100 text-[#64646d] hover:text-[#d96b52]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </div>

                {/* Active Assigned Agent Tasks (only shows genuinely running or queued agents) */}
                {(() => {
                  const activeSubagents = workspaceSubagents.filter((sa) => sa.status === 'running');
                  if (activeSubagents.length === 0) return null;
                  return (
                    <div className="pt-2 border-t border-white/[0.06]" data-workspace-subagents="true">
                      <div className="flex items-center justify-between px-2.5 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8c8c96]">
                          <span>Active Agents</span>
                          <span className="px-1.5 py-0.2 rounded-full bg-white/[0.07] font-mono text-[10px] text-[#a1a1aa] tabular-nums">
                            {activeSubagents.length}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setView('agents')}
                          className="text-[10px] text-[#64646d] hover:text-[#ededef] transition"
                          title="Open Aegis Agents"
                        >
                          Open Bots
                        </button>
                      </div>
                      <div className="space-y-0.5">
                        {(showAllSubagents ? activeSubagents : activeSubagents.slice(0, 4)).map((sa) => (
                        <button
                          key={sa.id}
                          type="button"
                          onClick={() => {
                            if (sa.botId) setSelectedBotIdFromWorkspace(sa.botId);
                            setView('agents');
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[#b4b4be] hover:text-[#ededef] hover:bg-white/[0.04] transition text-left"
                          title={`${sa.name}: ${sa.objective}`}
                        >
                          {sa.status === 'running' ? (
                            <span className="w-2 h-2 rounded-full bg-[#d96b52] animate-pulse shrink-0" />
                          ) : (
                            <CheckCircle2
                              className={`w-3.5 h-3.5 shrink-0 ${
                                sa.status === 'paused' ? 'text-amber-400/70' : 'text-emerald-400/75'
                              }`}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11.5px] font-medium leading-tight">{sa.objective}</div>
                            <div className="truncate text-[10px] text-[#64646d]">{sa.name}</div>
                          </div>
                        </button>
                      ))}
                      {activeSubagents.length > 4 && (
                        <button
                          type="button"
                          onClick={() => setShowAllSubagents((v) => !v)}
                          className="w-full px-2.5 py-1 text-left text-[11px] text-[#64646d] hover:text-[#d4d4dc] transition"
                        >
                          {showAllSubagents
                            ? 'Show fewer tasks'
                            : `Show ${activeSubagents.length - 4} more tasks`}
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })()}
              </div>
            </div>

            <div className="pt-2 border-t border-white/[0.06] px-2 flex items-center justify-between text-[11px] text-[#64646d]">
              <button
                onClick={() => setShowOnboarding(true)}
                className="hover:text-[#ededef] transition truncate max-w-[140px]"
              >
                {settings?.activeProviderId || 'openrouter'}
              </button>
              <span className="font-mono text-[10px] tabular-nums">{tools.length} tools</span>
            </div>
          </aside>
        )}

        {/* Zone 2: Inset Obsidian Content Sheet (OpenHuman / Arc Desktop Pattern) */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden rounded-xl bg-[#121215] border border-white/[0.065]">
          {/* WORKSPACE CHAT VIEW */}
          {view === 'chat' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="h-9 px-4 border-b border-white/[0.06] flex items-center justify-between text-[11.5px] shrink-0">
                <span className="text-[#8c8c96] truncate">
                  {threads.find((t) => t.id === activeThreadId)?.title || 'Workspace Chat'} · {messages.length} msgs
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowGuidedTour(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#d96b52]/25 bg-[#d96b52]/10 px-2.5 py-1 text-[11px] text-[#f2a18f] transition hover:bg-[#d96b52]/20"
                  >
                    <Gavel className="w-3 h-3" />
                    <span>Judge Tour</span>
                  </button>
                  {allArtifacts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowArtifactsGallery(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[#d4d4dc] text-[11px] transition"
                    >
                      <Layers className="w-3 h-3 text-[#d96b52]" />
                      <span>Artifacts ({allArtifacts.length})</span>
                    </button>
                  )}
                  {activeThreadId && (messages.length > 0 || threads.length > 1) && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void deleteChatThread(activeThreadId)}
                        title="Delete entire chat thread and all messages"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-rose-500/15 text-[#8c8c96] hover:text-rose-300 text-[11px] transition"
                      >
                        <Trash2 className="w-3 h-3" /> Delete Chat
                      </button>
                      {threads.length > 1 && (
                        <button
                          type="button"
                          onClick={() => void purgeAllChats()}
                          title="Purge all workspace conversations"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.04] hover:bg-rose-500/20 text-[#7c7c85] hover:text-rose-300 text-[11px] transition"
                        >
                          Purge All
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex-1 overflow-y-auto px-6 py-8">
                <div className={`${activePreviewArtifact ? 'max-w-[660px]' : 'max-w-[820px]'} mx-auto space-y-6 transition-all`}>
                  {messages.length <= 1 && (
                    <div className="pt-10 pb-2 space-y-8">
                      <div className="space-y-2.5">
                        <img src="/assets/aegis-logo.svg" alt="Ages" className="h-9 w-auto object-contain mb-4" />
                        <h1 className="text-[24px] font-medium tracking-[-0.03em] text-[#ededef] leading-tight">
                          Desktop workspace, ready.
                        </h1>
                        <p className="text-[13.5px] text-[#7c7c85] leading-relaxed max-w-[56ch]">
                          Control Windows 11 via native Win32 &amp; UIA, debug Chrome/Edge tabs via CDP, find files across drives, or annotate your screen with Win+Shift.
                        </p>
                      </div>

                      {/* Prominent judge entry point: API-first demo + guided tour */}
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-[#d96b52]/25 bg-[#d96b52]/[0.06] px-3.5 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#ededef]">
                            <Gavel className="w-3.5 h-3.5 text-[#d96b52]" />
                            Hackathon Judge Mode
                          </div>
                          <div className="mt-0.5 truncate text-[11.5px] text-[#9898a1]">
                            API-first routing, sample actions and a guided tour - no Gemini Web MCP setup.
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowGuidedTour(true)}
                            className="rounded-md border border-[#d96b52]/35 bg-[#d96b52]/15 px-2.5 py-1.5 text-[11.5px] font-medium text-[#f2a18f] transition hover:bg-[#d96b52]/25"
                          >
                            Start guided tour
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowOnboarding(true)}
                            className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] text-[#c4c4ce] transition hover:bg-white/[0.08]"
                          >
                            Judge setup
                          </button>
                        </div>
                      </div>

                      {/* Raycast-style Hairline Command List (zero boxed card-grid slop) */}
                      <div className="border-t border-white/[0.065]">
                        {quickCommands.map((cmd) => (
                          <button
                            key={cmd.label}
                            onClick={() => void sendChat(cmd.prompt)}
                            className="w-full flex items-center justify-between py-3 px-2 -mx-2 rounded-lg border-b border-white/[0.05] hover:bg-white/[0.035] text-left transition group"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <ArrowRight className="w-3.5 h-3.5 text-[#52525b] group-hover:text-[#d96b52] group-hover:translate-x-0.5 transition shrink-0" />
                              <span className="text-[13.5px] text-[#d4d4dc] group-hover:text-[#ededef] truncate">{cmd.label}</span>
                            </div>
                            <span className="font-mono text-[10px] tracking-wider text-[#64646d] shrink-0 ml-4">{cmd.tag}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {messages.map((m) => {
                    const cards = (m.metadata?.toolCards as ToolCardItem[] | undefined) ?? [];
                    const cot = (m.metadata?.chainOfThought as string[] | undefined) ?? [];
                    const msgArtifacts = m.role === 'assistant' ? extractArtifactsFromMessage(m) : [];
                    return (
                      <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'} gap-2.5`}>
                        {(cot.length > 0 || cards.length > 0) && m.role === 'assistant' && (
                          <WorkspaceChainOfThought
                            steps={cot}
                            toolCards={cards}
                            isPending={Boolean(m.metadata?.pending)}
                            onSelectFile={(fileName) => {
                              const found =
                                allArtifacts.find((a) => a.fileName.toLowerCase() === fileName.toLowerCase()) ||
                                msgArtifacts.find((a) => a.fileName.toLowerCase() === fileName.toLowerCase());
                              if (found) {
                                setActivePreviewArtifact(found);
                              } else {
                                setActivePreviewArtifact(
                                  buildToolPreviewArtifact({
                                    tool: 'file_preview',
                                    status: 'ok',
                                    summary: fileName,
                                    action: 'open_artifact',
                                    fileName,
                                  }),
                                );
                              }
                            }}
                            onInspectTool={(card) => void openToolCardInPreview(card)}
                          />
                        )}
                        {cards.length > 0 && (
                          <div className="w-full space-y-2.5">
                            {cards
                              .filter(
                                (card) =>
                                  Boolean(card.previewImage) ||
                                  card.action === 'open_browser' ||
                                  card.action === 'open_desktop' ||
                                  card.action === 'open_3d',
                              )
                              .map((card, idx) => (
                                <WorkspaceInlinePreview
                                  key={`${m.id}-card-${idx}`}
                                  card={card}
                                  onOpenSidePreview={(c) => void openToolCardInPreview(c)}
                                  onOpenOverlay={openFullOverlay}
                                />
                              ))}
                          </div>
                        )}

                        <div
                          className={`text-[14px] leading-[1.6] ${
                            m.role === 'user'
                              ? 'max-w-[82%] rounded-xl px-4 py-2.5 bg-[#1b1b20] border border-white/[0.075] text-[#ededef]'
                              : 'w-full text-[#d6d6dc]'
                          }`}
                        >
                          {typeof m.metadata?.imageDataUrl === 'string' && (
                            <img
                              src={m.metadata.imageDataUrl}
                              alt="Uploaded"
                              className="mb-2 rounded-lg border border-white/[0.08] max-h-52 object-contain"
                            />
                          )}
                          {editingMsgId === m.id ? (
                            <div className="space-y-2">
                              <textarea
                                value={editingMsgText}
                                onChange={(e) => setEditingMsgText(e.target.value)}
                                rows={3}
                                className="w-full rounded-lg bg-[#0d0d10] border border-white/15 px-3 py-2 text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]"
                              />
                              <div className="flex gap-1.5 justify-end">
                                <button
                                  onClick={() => setEditingMsgId(null)}
                                  className="px-2.5 py-1 rounded-md bg-white/[0.06] text-[11px] text-[#9898a1]"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={async () => {
                                    if (!activeThreadId) return;
                                    await apiPatch(`/api/threads/${activeThreadId}/messages/${m.id}`, { content: editingMsgText });
                                    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, content: editingMsgText } : x)));
                                    setEditingMsgId(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#d96b52] text-[11px] text-white font-medium"
                                >
                                  <Check className="w-3 h-3" /> Save
                                </button>
                              </div>
                            </div>
                          ) : m.role === 'assistant' ? (
                            <RichMarkdownMessage content={m.content} />
                          ) : (
                            <div className="whitespace-pre-wrap">{m.content}</div>
                          )}
                          <div className="mt-1 flex items-center gap-2 opacity-60 hover:opacity-100 transition">
                            <button
                              onClick={() => {
                                setEditingMsgId(m.id);
                                setEditingMsgText(m.content);
                              }}
                              title="Edit transcript message"
                              className="inline-flex items-center gap-1 text-[10px] text-[#8c8c96] hover:text-[#ededef]"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          {m.role === 'assistant' && Boolean(m.metadata?.inlineDashboard) && (
                            <WorkspaceDashboardCard
                              spec={m.metadata?.inlineDashboard as InlineDashboardSpec}
                              onRefineChart={(p) => setChatInput(p)}
                            />
                          )}
                          {m.role === 'assistant' && msgArtifacts.length > 0 && (
                            <div className="mt-3">
                              <WorkspaceInlineArtifactStack
                                artifacts={msgArtifacts}
                                activeArtifactId={activePreviewArtifact?.id}
                                onOpenArtifact={(art) => setActivePreviewArtifact(art)}
                              />
                            </div>
                          )}
                          {m.role === 'assistant' && (
                            <div className="mt-2 flex items-center gap-2">
                              <button
                                onClick={() => speakText(m.content)}
                                className="inline-flex items-center gap-1 text-[11px] text-[#64646d] hover:text-[#ededef] transition"
                              >
                                <Volume2 className="w-3 h-3" /> Read aloud
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>
              </div>

              {/* Anchored Minimal Composer (OpenDots / Linear / Codex style) */}
              <div className="px-6 pb-5 pt-2 space-y-2">
                {workspaceTodos.length > 0 && (
                  <div className="max-w-[680px] mx-auto rounded-lg bg-[#15151a] border border-white/[0.07] px-3 py-2 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#7c7c85]">
                      <span>SESSION TASKS ({workspaceTodos.filter((t) => t.status === 'done').length}/{workspaceTodos.length})</span>
                      <button onClick={() => setWorkspaceTodos([])} className="hover:text-white">Clear</button>
                    </div>
                    {workspaceTodos.slice(0, 3).map((t) => (
                      <div key={t.id} className="flex items-center gap-2 text-[11.5px]">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            t.status === 'done'
                              ? 'bg-emerald-400'
                              : t.status === 'running'
                                ? 'bg-[#d96b52] animate-ping'
                                : 'bg-[#52525b]'
                          }`}
                        />
                        <span className={t.status === 'done' ? 'text-[#7c7c85] line-through truncate' : 'text-[#ededef] truncate'}>
                          {t.text}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {btwCards.length > 0 && (
                  <div className="max-w-[680px] mx-auto space-y-1.5">
                    {btwCards.map((c) => (
                      <div key={c.id} className="rounded-lg bg-[#191920] border border-[#d96b52]/35 px-3 py-2 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10.5px] text-[#d96b52]">/btw · {c.question}</span>
                          <button
                            onClick={() => setBtwCards((p) => p.filter((x) => x.id !== c.id))}
                            className="text-[#7c7c85] hover:text-white"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                        <p className="text-[#d4d4dc] leading-relaxed">{c.answer}</p>
                      </div>
                    ))}
                  </div>
                )}

                {attachedImage && (
                  <div className="max-w-[680px] mx-auto flex items-center gap-2 px-2">
                    <img src={attachedImage} alt="Preview" className="h-12 w-12 rounded-md object-cover border border-white/15" />
                    <span className="text-[11px] font-mono text-[#8c8c96]">Image attached for vision</span>
                    <button onClick={() => setAttachedImage(null)} className="text-xs text-[#d96b52] hover:underline ml-auto">
                      Remove
                    </button>
                  </div>
                )}

                {voiceStatus && (
                  <div className="max-w-[680px] mx-auto mb-1.5 px-2 text-[11px] font-mono text-[#d96b52]">
                    {voiceStatus}
                  </div>
                )}
                {chatInput.startsWith('/') && (
                  <div className="mb-2 flex flex-wrap gap-1.5 px-1 max-w-[680px] mx-auto">
                    {[
                      { cmd: '/write ', label: 'Write', desc: 'Draft polished text' },
                      { cmd: '/code ', label: 'Code', desc: 'Write or debug code' },
                      { cmd: '/agent ', label: 'Agent', desc: 'Spawn background agent' },
                      { cmd: '/dashboard ', label: 'Dashboard', desc: 'Render live KPI dashboard' },
                      { cmd: '/doc ', label: 'Doc & Sheets', desc: 'Open document & spreadsheet' },
                      { cmd: '/slides ', label: 'Animated Deck', desc: 'Generate animated slides' },
                      { cmd: '/export ', label: 'Export', desc: 'CSV / MD / HTML / LaTeX' },
                      { cmd: '/open ', label: 'Open', desc: 'Launch Windows app' },
                      { cmd: '/search ', label: 'Search', desc: 'Recall memory & info' },
                      { cmd: '/btw ', label: 'Side /btw', desc: 'Instant quick answer' },
                    ]
                      .filter((s) => s.cmd.startsWith(chatInput.split(' ')[0].toLowerCase()))
                      .map((s) => (
                        <button
                          key={s.cmd}
                          type="button"
                          onClick={() => {
                            triggerHaptic('tap');
                            setChatInput(s.cmd);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#17171b] hover:bg-[#232329] border border-white/[0.09] text-[11px] text-[#ededef] transition"
                        >
                          <span className="font-mono text-[#d96b52] font-semibold">{s.cmd.trim()}</span>
                          <span className="text-[#8c8c96]">{s.desc}</span>
                        </button>
                      ))}
                  </div>
                )}
                {/(?:^|\s)@\w*$/.test(chatInput) && (
                  <div className="mb-2 flex flex-wrap gap-1.5 px-1 max-w-[680px] mx-auto" data-workspace-at-bots="true">
                    {(agentBots.length > 0 ? agentBots : [{ id: 'bot-aegis-pilot', name: 'Aegis' }]).map((b) => {
                      const handle = `@${b.name.replace(/\s+/g, '')} `;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            triggerHaptic('tap');
                            setChatInput(chatInput.replace(/@\w*$/, handle));
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#17171b] hover:bg-[#232329] border border-[#d96b52]/35 text-[11px] text-[#ededef] transition"
                        >
                          <span className="font-mono text-[#f09b87] font-semibold">@{b.name.replace(/\s+/g, '')}</span>
                          <span className="text-[#8c8c96]">Call bot</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendChat();
                  }}
                  className="max-w-[680px] mx-auto rounded-xl bg-[#17171b] border border-white/[0.09] focus-within:border-white/[0.2] px-3 py-2 flex items-center gap-2 transition"
                >
                  <button
                    type="button"
                    onClick={toggleChatVoice}
                    title={voiceListening ? 'Stop voice capture' : 'Speak to Ages (Voice STT + TTS)'}
                    className={`p-1.5 rounded-lg transition ${
                      voiceListening
                        ? 'bg-[#d96b52] text-white animate-pulse'
                        : 'text-[#7c7c85] hover:text-[#ededef] hover:bg-white/[0.05]'
                    }`}
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                  <label
                    title="Attach image to workspace prompt"
                    className="p-1.5 rounded-lg text-[#7c7c85] hover:text-[#ededef] hover:bg-white/[0.05] transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const r = new FileReader();
                        r.onload = () => typeof r.result === 'string' && setAttachedImage(r.result);
                        r.readAsDataURL(f);
                      }}
                    />
                  </label>
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder='Ask Ages, type "/btw ..." while busy, or "Expand the human brain"...'
                    className="flex-1 bg-transparent text-[13.5px] text-[#ededef] placeholder:text-[#5f5f68] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={(sending && !/^\/btw\s+/i.test(chatInput.trim())) || (!chatInput.trim() && !attachedImage)}
                    className="w-7 h-7 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] flex items-center justify-center disabled:opacity-25 transition shrink-0"
                  >
                    {sending && !/^\/btw\s+/i.test(chatInput.trim()) ? (
                      <img src="/assets/aegis-loader.svg" alt="" className="w-3.5 h-3.5 invert" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5" />
                    )}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* UNIFIED MEMORY VIEW */}
          {view === 'memory' && (
            <div className="flex-1 overflow-y-auto px-8 py-7">
              <div className="max-w-4xl mx-auto">
                <PracticalMemoryStudio
                  memories={memories}
                  edges={edges}
                  memoryStats={memoryStats}
                  onRefreshLegacy={refreshMemory}
                />
              </div>
            </div>
          )}

          {/* SEPARATE AEGIS PRODUCTS stay in their own isolated builds — no in-app studio tabs. */}

          {/* AEGIS AGENTS (JobID Autonomous Agents with native backend Harness tools) */}
          {(view === 'agents' || view === 'code') && (
            <div className="flex-1 min-h-0 overflow-hidden">
              <AgentLayerStudio
                charters={charters}
                runs={runs}
                mail={mail}
                bots={agentBots}
                jobs={bgJobs}
                tax={agentTax}
                spawnAgentId={spawnAgentId}
                setSpawnAgentId={setSpawnAgentId}
                spawnObjective={spawnObjective}
                setSpawnObjective={setSpawnObjective}
                initialSelectedBotId={selectedBotIdFromWorkspace}
                activeWorkspaceThreadId={activeThreadId}
                activeWorkspaceThreadTitle={threads.find((t) => t.id === activeThreadId)?.title || 'Main Workspace'}
                onOpenWorkspaceThread={async () => {
                  setView('chat');
                  if (activeThreadId) {
                    const r = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${activeThreadId}/messages`).catch(() => null);
                    if (r?.messages) setMessages(r.messages);
                  }
                }}
                onSyncWorkspaceMessages={async () => {
                  if (activeThreadId) {
                    const r = await apiGet<{ messages: ChatMessage[] }>(`/api/threads/${activeThreadId}/messages`).catch(() => null);
                    if (r?.messages) setMessages(r.messages);
                  }
                }}
                onOpenCloudSettings={(sec) => {
                  setPendingSettingsSection((sec as UnifiedSettingsSection) || 'providers');
                  setSettingsModalOpen(true);
                }}
                onSpawnSubagent={async (agentId, objective, perspective) => {
                  await apiPost('/api/subagents/spawn', { agentId, objective, perspective });
                  setTimeout(() => void refreshAgentsAndIntegrations(), 450);
                }}
                onCreateBot={async (botInput) => {
                  const res = await apiPost<{
                    ok?: boolean;
                    bots?: AgentBotRecord[];
                    jobs?: BackgroundJobRecord[];
                    tax?: AgentTaxSummary;
                  }>('/api/agents/bots', botInput);
                  if (Array.isArray(res.bots)) setAgentBots(res.bots);
                  if (Array.isArray(res.jobs)) setBgJobs(res.jobs);
                  if (res.tax) setAgentTax(res.tax);
                }}
                onDeleteBot={async (botId) => {
                  const res = await apiDelete<{ ok?: boolean; bots?: AgentBotRecord[]; tax?: AgentTaxSummary }>(
                    `/api/agents/bots/${botId}`,
                  );
                  if (Array.isArray(res.bots)) setAgentBots(res.bots);
                  if (res.tax) setAgentTax(res.tax);
                }}
                onDispatchBackgroundJob={async (jobInput) => {
                  const res = await apiPost<{
                    ok?: boolean;
                    jobs?: BackgroundJobRecord[];
                    tax?: AgentTaxSummary;
                  }>('/api/agents/background-jobs', jobInput);
                  if (Array.isArray(res.jobs)) setBgJobs(res.jobs);
                  if (res.tax) setAgentTax(res.tax);
                }}
                onRefresh={refreshAgentsAndIntegrations}
              />
            </div>
          )}

          {/* FULL-PAGE CLAUDE-STYLE ARTIFACTS HUB + DOCS / SLIDES / DESIGN STUDIOS */}
          {view === 'artifacts' && (
            <div className="flex-1 min-h-0 overflow-hidden">
              <ArtifactsStudioHub
                artifacts={allArtifacts}
                fullPage={true}
                onSelectArtifact={(art) => {
                  setActivePreviewArtifact(art);
                  setView('chat');
                }}
                onSaveArtifact={(art) => {
                  setCustomArtifacts((prev) => [art, ...prev.filter((x) => x.id !== art.id)]);
                }}
                onAskAegisCreate={(promptText) => {
                  setView('chat');
                  setChatInput(promptText);
                  void sendChat(promptText);
                }}
                onDeleteArtifact={deleteArtifact}
                onClearAllArtifacts={clearAllArtifacts}
              />
            </div>
          )}

          {/* LAZY STUDIOS: Motion, Sheets & Docs, Science. Each is its own
              dynamic import, so none of this code is in the first payload. */}
          {view === 'studios' && (
            <div className="flex-1 min-h-0 flex flex-col bg-[#141416]">
              <div className="flex flex-wrap items-center gap-1 px-4 sm:px-6 py-2.5 border-b border-white/[0.07]">
                {(
                  [
                    ['motion', 'Motion Studio'],
                    ['sheets', 'Sheets & Docs'],
                    ['research', 'Research Studio'],
                    ['science', 'Science Studio'],
                  ] as Array<['motion' | 'sheets' | 'research' | 'science', string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStudioTab(id)}
                    className={`px-3 py-1 rounded-md text-[11.5px] transition ${
                      studioTab === id
                        ? 'bg-[#d96b52]/15 text-[#f4f4f6] border border-[#d96b52]/45'
                        : 'text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.05] border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <span className="ml-auto text-[10.5px] text-[#5f5f68]">
                  Loaded on demand
                </span>
              </div>
              <div className="flex-1 min-h-0 overflow-hidden">
                <StudioBoundary
                  name={
                    studioTab === 'motion'
                      ? 'Motion Studio'
                      : studioTab === 'sheets'
                        ? 'Sheets & Docs'
                        : studioTab === 'research'
                          ? 'Research Studio'
                          : 'Science Studio'
                  }
                >
                  <React.Suspense
                    fallback={
                      <div className="h-full flex items-center justify-center text-xs text-[#8c8c96]">
                        Loading studio…
                      </div>
                    }
                  >
                    {studioTab === 'motion' && <AegisMotion />}
                    {studioTab === 'sheets' && <AegisSheetsDocs />}
                    {studioTab === 'research' && <AegisResearchStudioHost />}
                    {studioTab === 'science' && <AegisScienceStudio />}
                  </React.Suspense>
                </StudioBoundary>
              </div>
            </div>
          )}

          {/* SEPARATE EXTENSIONS LAYER: Directory, Self-Hosted Aegis Gateway, 150-Tool Diagnostics, MCP & Harness² */}
          {view === 'extensions' && (
            <div className="flex-1 overflow-y-auto px-6 sm:px-8 py-6 bg-[#141416]">
              <div className="max-w-5xl mx-auto space-y-5">
                {extSubTab === 'plugins' ? (
                  <PluginsHub onOpenAdvancedTab={(tab) => setExtSubTab(tab)} />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
                    <div>
                      <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#f4f4f6]">Plugins &amp; Connectors</h2>
                      <p className="text-xs text-[#8c8c96] mt-0.5">Self-hosted OAuth gateway, 2,000+ app connectors, live MCP servers, and Harness².</p>
                    </div>
                    <div className="inline-flex items-center gap-1 rounded-lg bg-[#141418] border border-white/[0.08] p-0.5 text-xs">
                      {(
                        [
                          ['plugins', 'Directory'],
                          ['mcp', 'MCP & GWS'],
                          ['harness', 'Harness²'],
                        ] as Array<['plugins' | 'mcp' | 'harness', string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setExtSubTab(id)}
                          className={`px-3 py-1 rounded-md transition ${
                            extSubTab === id ? 'bg-white/[0.11] text-[#f4f4f6] font-medium' : 'text-[#8c8c96] hover:text-[#ededef]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {extSubTab === 'mcp' && (
                  <div className="space-y-6">
                    <div className="space-y-3">
                      <h3 className="text-xs font-medium text-[#9898a1]">Registered MCP Servers</h3>
                      <div className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
                        {mcpServers.map((s) => (
                          <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                            <div>
                              <div className="text-xs font-medium text-[#ededef]">{s.name}</div>
                              <div className="font-mono text-[11px] text-[#64646d]">
                                {s.transport === 'stdio' ? `${s.command} ${(s.args || []).join(' ')}` : s.url}
                              </div>
                            </div>
                            <button
                              onClick={async () => {
                                await apiDelete(`/api/integrations/mcp/${s.id}`);
                                void refreshAgentsAndIntegrations();
                              }}
                              className="p-1 text-[#64646d] hover:text-[#d96b52]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newMcpName.trim() || !newMcpCmd.trim()) return;
                          const parts = newMcpCmd.trim().split(/\s+/);
                          await apiPost('/api/integrations/mcp', {
                            name: newMcpName.trim(),
                            transport: 'stdio',
                            command: parts[0],
                            args: parts.slice(1),
                            enabled: true,
                            description: 'Custom MCP server',
                          });
                          setNewMcpName('');
                          setNewMcpCmd('');
                          void refreshAgentsAndIntegrations();
                        }}
                        className="flex gap-2"
                      >
                        <input
                          value={newMcpName}
                          onChange={(e) => setNewMcpName(e.target.value)}
                          placeholder="Server name"
                          className="w-40 px-3 py-1.5 rounded-lg bg-[#17171b] border border-white/[0.08] text-xs"
                        />
                        <input
                          value={newMcpCmd}
                          onChange={(e) => setNewMcpCmd(e.target.value)}
                          placeholder="npx -y @modelcontextprotocol/..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#17171b] border border-white/[0.08] text-xs"
                        />
                        <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-[#ededef] text-[#0a0a0c] text-xs font-medium">
                          Add MCP
                        </button>
                      </form>
                    </div>

                    <div className="pt-4 border-t border-white/[0.07] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-medium text-[#ededef]">Google Workspace CLI (gws / gog)</div>
                          <div className="font-mono text-[11px] text-[#64646d] mt-0.5">{gwsStatus?.activeCli?.toUpperCase() || '...'} · {gwsStatus?.installHint}</div>
                        </div>
                        <div className="flex gap-1.5">
                          {(['gmail', 'drive', 'calendar'] as const).map((svc) => (
                            <button
                              key={svc}
                              onClick={async () => {
                                const res = await apiPost<unknown>('/api/integrations/gws', {
                                  service: svc,
                                  args: svc === 'calendar' ? ['list'] : ['search', 'newer_than:7d'],
                                });
                                setGwsResult(JSON.stringify(res, null, 2));
                              }}
                              className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-xs capitalize"
                            >
                              {svc}
                            </button>
                          ))}
                        </div>
                      </div>
                      {gwsResult && (
                        <pre className="p-3 rounded-lg bg-[#0d0d10] border border-white/[0.06] text-[11px] font-mono text-[#8c8c96] max-h-40 overflow-auto">
                          {gwsResult}
                        </pre>
                      )}
                    </div>
                  </div>
                )}

                {extSubTab === 'harness' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-1.5">
                      {harnessComponents.map((c) => (
                        <button
                          key={`${c.slot}/${c.name}`}
                          onClick={() => setEditingHarness(c)}
                          className={`px-2.5 py-1.5 rounded-md text-xs font-mono border transition ${
                            editingHarness?.slot === c.slot && editingHarness?.name === c.name
                              ? 'bg-white/[0.09] border-white/[0.2] text-[#ededef]'
                              : 'bg-transparent border-white/[0.07] text-[#7c7c85] hover:text-[#ededef]'
                          }`}
                        >
                          {c.slot}/{c.name}
                        </button>
                      ))}
                    </div>
                    {editingHarness && (
                      <div className="space-y-2.5">
                        <textarea
                          rows={11}
                          value={editingHarness.content}
                          onChange={(e) => setEditingHarness({ ...editingHarness, content: e.target.value })}
                          className="w-full p-3.5 rounded-lg bg-[#0d0d10] border border-white/[0.09] font-mono text-xs text-[#d4d4dc] focus:outline-none"
                        />
                        <button
                          onClick={async () => {
                            await apiPost('/api/harness', editingHarness);
                            void refreshAgentsAndIntegrations();
                          }}
                          className="px-4 py-1.5 rounded-lg bg-[#ededef] text-[#0a0a0c] font-medium text-xs"
                        >
                          Save File
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SETTINGS — Now opens as a centered Claude-style popup modal (see below) */}
        </main>

        {/* Zone 3: On-Demand Universal Artifact & Live Tool Preview Canvas (Opens ONLY when a file, document, browser, desktop, or 3D tool is invoked) */}
        {activePreviewArtifact && view === 'chat' && (
          <WorkspacePreviewDrawer
            artifact={activePreviewArtifact}
            allArtifacts={allArtifacts}
            fullScreen={previewFullScreen}
            onToggleFullScreen={() => setPreviewFullScreen((v) => !v)}
            onSelectArtifact={(art) => setActivePreviewArtifact(art)}
            onClose={() => {
              setActivePreviewArtifact(null);
              setPreviewFullScreen(false);
            }}
            onAskAegis={(prompt) => {
              setChatInput(prompt);
              void sendChat(prompt);
            }}
            onUpdateArtifactContent={(id, nextContent) => {
              setActivePreviewArtifact((prev) => (prev && prev.id === id ? { ...prev, content: nextContent } : prev));
              setCustomArtifacts((prev) => prev.map((a) => (a.id === id ? { ...a, content: nextContent } : a)));
            }}
            onDeleteArtifact={deleteArtifact}
            browserState={browserState}
            browserUrl={browserUrl}
            setBrowserUrl={setBrowserUrl}
            browserLoading={browserLoading}
            onBrowserNavigate={async (url) => {
              setBrowserLoading(true);
              try {
                const next = await apiPost<BrowserState>('/api/browser/open', { url });
                setBrowserState(next);
                setActivePreviewArtifact((prev) =>
                  prev && prev.kind === 'browser'
                    ? { ...prev, url: next.url || url, title: next.title || url, previewImage: next.screenshotDataUrl || prev.previewImage }
                    : prev,
                );
              } finally {
                setBrowserLoading(false);
              }
            }}
            onBrowserBack={async () => {
              const next = await apiPost<BrowserState>('/api/browser/back', {});
              setBrowserState(next);
              setActivePreviewArtifact((prev) =>
                prev && prev.kind === 'browser'
                  ? { ...prev, url: next.url || prev.url, title: next.title || prev.title, previewImage: next.screenshotDataUrl || prev.previewImage }
                  : prev,
              );
            }}
            onBrowserForward={async () => {
              const next = await apiPost<BrowserState>('/api/browser/forward', {});
              setBrowserState(next);
              setActivePreviewArtifact((prev) =>
                prev && prev.kind === 'browser'
                  ? { ...prev, url: next.url || prev.url, title: next.title || prev.title, previewImage: next.screenshotDataUrl || prev.previewImage }
                  : prev,
              );
            }}
            onBrowserReload={async () => {
              const next = await apiPost<BrowserState>('/api/browser/reload', {});
              setBrowserState(next);
              setActivePreviewArtifact((prev) =>
                prev && prev.kind === 'browser'
                  ? { ...prev, previewImage: next.screenshotDataUrl || prev.previewImage }
                  : prev,
              );
            }}
            onBrowserScroll={async () => {
              const next = await apiPost<BrowserState>('/api/browser/scroll', { deltaY: 500 });
              setBrowserState(next);
              setActivePreviewArtifact((prev) =>
                prev && prev.kind === 'browser'
                  ? { ...prev, previewImage: next.screenshotDataUrl || prev.previewImage }
                  : prev,
              );
            }}
            onBrowserClickRef={async (ref) => {
              const next = await apiPost<BrowserState>('/api/browser/click', { ref });
              setBrowserState(next);
              setActivePreviewArtifact((prev) =>
                prev && prev.kind === 'browser'
                  ? { ...prev, url: next.url || prev.url, title: next.title || prev.title, previewImage: next.screenshotDataUrl || prev.previewImage }
                  : prev,
              );
            }}
            extState={extState}
            onSyncExtension={() => void apiGet<typeof extState>('/api/extension/status').then(setExtState).catch(() => {})}
            onCaptureDesktop={async () => {
              const res = await apiPost<{ result?: { previewImage?: string } }>('/api/tools/execute', {
                tool: 'desktop_screen_vision',
                args: { prompt: 'capture' },
              }).catch(() => null);
              const img = res?.result?.previewImage;
              if (img) {
                setActivePreviewArtifact((prev) => (prev && prev.kind === 'desktop' ? { ...prev, previewImage: img } : prev));
              }
            }}
            onListDesktopWindows={async () => {
              const w = await apiGet<unknown>('/api/desktop/windows').catch(() => null);
              if (w) setDesktopResult(JSON.stringify(w, null, 2));
            }}
            onDesktopUiaSnapshot={async () => {
              const s = await apiPost<unknown>('/api/tools/execute', { tool: 'desktop_snapshot', args: { skeleton: true } }).catch(() => null);
              if (s) setDesktopResult(JSON.stringify(s, null, 2));
            }}
            desktopResult={desktopResult}
            onOpenOverlay={() => desktop?.openOverlay?.()}
          />
        )}
      </div>

      {/* Artifacts & Files Gallery Modal */}
      {showArtifactsGallery && (
        <ArtifactsStudioHub
          artifacts={allArtifacts}
          fullPage={false}
          onClose={() => setShowArtifactsGallery(false)}
          onSelectArtifact={(art) => {
            setShowArtifactsGallery(false);
            setActivePreviewArtifact(art);
            setView('chat');
          }}
          onSaveArtifact={(art) => {
            setCustomArtifacts((prev) => [art, ...prev.filter((x) => x.id !== art.id)]);
          }}
          onAskAegisCreate={(promptText) => {
            setShowArtifactsGallery(false);
            setView('chat');
            setChatInput(promptText);
            void sendChat(promptText);
          }}
          onDeleteArtifact={deleteArtifact}
          onClearAllArtifacts={clearAllArtifacts}
        />
      )}

      {/* Claude-Style Centered Settings Popup Modal */}
      {(settingsModalOpen || view === 'settings') && settings && (
        <div
          data-settings-popup-modal="true"
          className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
          onClick={() => {
            setSettingsModalOpen(false);
            if (view === 'settings') setView('chat');
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[1040px] h-[84vh] max-h-[780px] rounded-2xl bg-[#111115] border border-white/[0.1] shadow-[0_32px_100px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col"
          >
            <AegisUnifiedSettings
              settings={settings}
              setSettings={setSettings}
              providers={providers}
              liveModels={liveModels}
              setLiveModels={setLiveModels}
              modelsNote={modelsNote}
              setModelsNote={setModelsNote}
              appTheme={appTheme}
              setAppTheme={setAppTheme}
              sending={sending}
              desktop={desktop}
              isModal={true}
              onClose={() => {
                setSettingsModalOpen(false);
                if (view === 'settings') setView('chat');
              }}
              initialSection={pendingSettingsSection}
              onSectionHandled={() => setPendingSettingsSection(null)}
              onOpenCodeStudio={() => {
                setSettingsModalOpen(false);
                setView('agents');
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
