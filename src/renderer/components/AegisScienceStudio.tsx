import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestJsonGuarded } from './aegis-science/unavailableFeatures.js';
import {
  Activity,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  Check,
  Copy,
  Database,
  Dna,
  Download,
  ExternalLink,
  Eye,
  History,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Minimize,
  Loader2,
  Maximize,
  MessageSquare,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BioNeMoAdapterMeta,
  OpenScienceConnectorDomain,
  OpenScienceConnectorHit,
  OpenScienceConnectorMeta,
  OpenScienceSkillMeta,
  ScienceCitation,
  ScienceDomain,
  ScienceExperiment,
  ScienceProject,
  ScienceTrack,
  ScienceVersionRecord,
  ScientificSoftwareItem,
} from '../../shared/types.js';
import type { PaperReproductionPlan } from '../../server/science.js';
import { RichMarkdownMessage } from './RareUiKit.js';
import {
  openScienceClient,
  type OsFileNode,
  type OsMessageEntry,
  type OsProject,
  type OsProviderModel,
  type OsSession,
  type OsStoredArtifact,
} from './aegis-science/openScienceClient.js';
import { Molecular3DViewport, type MoleculeMode } from './aegis-science/Molecular3DViewport.js';
import { ScienceArtifactCard, SyntheticSciencesPanel } from './aegis-science/SyntheticSciences.js';
import { adaptEnvelopeCached, buildScienceArtifact, isScienceFileName } from './aegis-science/syntheticFormats.js';
import { AegisScienceSettingsPanels } from './aegis-science/AegisScienceSettingsPanels.js';
import { ScienceAtlasReportAndCellLab } from './aegis-science/ScienceAtlasReportAndCellLab.js';

export type AegisScienceDeepPanel = 'skills' | 'scientific-tools' | 'connectors' | 'compute' | 'models';

export interface OpenScienceRuntimeStatus {
  ok: boolean;
  status: 'running' | 'starting' | 'stopped' | 'error';
  port: number;
  url: string;
  pid: number | null;
  managed: boolean;
  repoDir: string;
  bunPath: string | null;
  version: string | null;
  syncedProviders: string[];
  lastError: string | null;
  logsTail: string[];
}

interface AegisScienceStudioProps {
  experiments?: ScienceExperiment[];
  projects?: ScienceProject[];
  versions?: ScienceVersionRecord[];
  software?: ScientificSoftwareItem[];
  onOpenSettings?: (section?: string) => void;
  pendingPanel?: AegisScienceDeepPanel | null;
  onPendingPanelHandled?: () => void;
  rightPaneOpenExternal?: boolean;
  onRightPaneOpenChange?: (open: boolean) => void;
}

// Inspector tab set for Aegis Science workbench
type RightPaneTab =
  | 'files'
  | 'results'
  | 'datasets'
  | 'terminal'
  | 'chemistry3d'
  | 'compute'
  | 'autoresearch'
  | 'trace'
  | 'settings';

const RIGHT_TAB_LABELS: Record<RightPaneTab, string> = {
  files: 'Files',
  results: 'Results',
  datasets: 'Datasets',
  terminal: 'Terminal',
  chemistry3d: 'Synthesizing Science',
  compute: 'Compute',
  autoresearch: 'Autoresearch',
  trace: 'Trace',
  settings: 'Settings',
};

type ScienceAgentMode = 'research' | 'plan' | 'write' | 'flywheel';

interface PaperDatasetItem {
  id: string;
  source: 'OpenAlex' | 'arXiv' | 'Europe PMC' | 'PubMed';
  title: string;
  authors: string[];
  year: number | null;
  venue: string;
  citations: number;
  abstract: string;
  url: string;
  doi?: string;
  pdfUrl?: string;
}

function formatAegisWorkspacePath(rawPath: string): string {
  if (!rawPath) return 'Aegis Science Workspace';
  return rawPath.replace(/\.openscience([\\/])projects/gi, 'Aegis Science$1Projects');
}

interface TerminalLine {
  id: number;
  kind: 'command' | 'stdout' | 'stderr' | 'meta';
  text: string;
}

const KERNEL_PRESETS = [
  {
    label: 'Folder Audit',
    code: ['import os', 'print("Working directory:", os.getcwd())', 'for entry in sorted(os.listdir("."))[:20]:', '    print(" -", entry)'].join('\n'),
  },
  {
    label: 'EGFR pIC50',
    code: ['import math', 'compounds = [("Osimertinib", 0.5), ("Gefitinib", 33.0), ("Erlotinib", 2.0), ("Afatinib", 0.5)]', 'for name, ic50 in compounds:', '    print(f"{name:<14} IC50={ic50:>6.2f} nM   pIC50={-math.log10(ic50*1e-9):.2f}")'].join('\n'),
  },
  {
    label: 'Cohort Stats',
    code: ['import statistics', 'ctrl = [1.02, 0.96, 1.05, 0.99, 1.01]', 'trt = [2.35, 2.81, 1.94, 3.12, 2.48]', 'print("Control mean:", round(statistics.mean(ctrl), 4), "Treated mean:", round(statistics.mean(trt), 4))'].join('\n'),
  },
];

const REASONING_HINTS = ['o3', 'o4', 'o1', 'gpt-5', 'claude-opus', 'opus', 'sonnet', 'gemini-2.5', 'gemini-3', 'deepseek-r', 'deepseek-v', 'qwq', 'reason', 'thinking', 'glm-z', 'kimi', 'grok-4'];

const GAUGE_CIRCUMFERENCE = 2 * Math.PI * 20;

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

/** Prefer a reasoning-capable model for the science workbench over models[0]. */
function pickDefaultModel(models: OsProviderModel[]): string {
  if (models.length === 0) return '';
  const score = (m: OsProviderModel): number => {
    const s = `${m.providerID}/${m.modelID} ${m.modelName}`.toLowerCase();
    let v = 0;
    for (const hint of REASONING_HINTS) if (s.includes(hint)) v += 10;
    if (/mini|nano|flash|lite|small/.test(s)) v -= 4;
    if (/preview|beta|experimental/.test(s)) v -= 1;
    return v;
  };
  return [...models].sort((a, b) => score(b) - score(a)).map((m) => `${m.providerID}/${m.modelID}`)[0];
}

const SESSION_STARTERS = [
  { title: 'Literature & target synthesis', desc: 'Search PubMed, Europe PMC & Open Targets and save a cited brief.', prompt: 'Review recent literature and target associations for KRAS G12C inhibitors and summarize key clinical endpoints.' },
  { title: 'Inspect project folder & write script', desc: 'Scan files in this workspace and write a reproducible Python analysis script.', prompt: 'Inspect the files in this project workspace and create a Python analysis script to summarize any data files present.' },
  { title: 'Draft experimental protocol (/plan)', desc: 'Switch to Plan mode to agree on methods, controls, and deliverables first.', prompt: 'Design a reproducible differential gene expression and pathway enrichment workflow with clear statistical checks.' },
  { title: 'Small-molecule potency comparison', desc: 'Compare IC50/SMILES properties across ChEMBL & PubChem with Python stats.', prompt: 'Compare EGFR tyrosine kinase inhibitors (osimertinib, gefitinib, erlotinib) by potency, molecular weight, and clinical phase.' },
];

export const AegisScienceStudio: React.FC<AegisScienceStudioProps> = ({
  onOpenSettings,
  pendingPanel,
  onPendingPanelHandled,
  rightPaneOpenExternal,
  onRightPaneOpenChange,
}) => {
  // Engine & project state (backed directly by OpenScience HTTP + SSE)
  const [runtime, setRuntime] = useState<OpenScienceRuntimeStatus | null>(null);
  const [projects, setProjects] = useState<OsProject[]>([]);
  const [projectQuery, setProjectQuery] = useState('');
  const [activeProject, setActiveProject] = useState<OsProject | null>(null);

  // Create project modal
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjFolder, setNewProjFolder] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  // Sessions & messages inside activeProject
  const [sessions, setSessions] = useState<OsSession[]>([]);
  const [activeSession, setActiveSession] = useState<OsSession | null>(null);
  const [messages, setMessages] = useState<OsMessageEntry[]>([]);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  // Composer & model/agent controls
  const [prompt, setPrompt] = useState('');
  const [agentMode, setAgentMode] = useState<ScienceAgentMode>('research');
  const [reasoningEffort, setReasoningEffort] = useState<'minimal' | 'low' | 'medium' | 'high'>('medium');
  const [showToolsPopover, setShowToolsPopover] = useState(false);
  const [showInlineCustomize, setShowInlineCustomize] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [streamSpeed, setStreamSpeed] = useState<{ tokPerSec: number; elapsedSec: number } | null>(null);
  const streamStartRef = useRef<{ startedAt: number; chars: number }>({ startedAt: 0, chars: 0 });
  const [models, setModels] = useState<OsProviderModel[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState<string>('');
  const [attachedContext, setAttachedContext] = useState<Array<{ kind: 'skill' | 'file'; label: string; body: string }>>([]);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  // Right pane state (synchronized with App.tsx top-right sidebar button when inside Aegis Science!)
  const [rightTab, setRightTab] = useState<RightPaneTab>('files');
  const [rightPaneOpenState, setRightPaneOpenState] = useState(true);
  const rightPaneOpen = rightPaneOpenExternal ?? rightPaneOpenState;
  const setRightPaneOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(rightPaneOpen) : next;
      setRightPaneOpenState(resolved);
      onRightPaneOpenChange?.(resolved);
    },
    [rightPaneOpen, onRightPaneOpenChange],
  );
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [leftSidebarWidth, setLeftSidebarWidth] = useState(224);
  const [rightPaneWidth, setRightPaneWidth] = useState(480);
  const [rightPaneExpanded, setRightPaneExpanded] = useState(false);
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | null>(null);
  const resizeStartRef = useRef<{ x: number; width: number }>({ x: 0, width: 480 });

  useEffect(() => {
    if (!resizingSide) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - resizeStartRef.current.x;
      if (resizingSide === 'left') {
        setLeftSidebarWidth(Math.max(180, Math.min(340, resizeStartRef.current.width + dx)));
      } else {
        setRightPaneExpanded(false);
        const maxW = Math.max(540, Math.round(window.innerWidth * 0.68));
        setRightPaneWidth(Math.max(340, Math.min(maxW, resizeStartRef.current.width - dx)));
      }
    };
    const onUp = () => setResizingSide(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [resizingSide]);
  const [files, setFiles] = useState<OsFileNode[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ path: string; content: string } | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  // Path the Synthetic Sciences pane should reveal (set by the Files tab "View" action).
  const [scienceFocus, setScienceFocus] = useState<string | null>(null);
  const selectedFileArtifact = useMemo(
    () => (selectedFile ? buildScienceArtifact(selectedFile.path.split(/[\\/]/).pop() ?? selectedFile.path, selectedFile.path, selectedFile.content) : null),
    [selectedFile],
  );

  // Terminal surface (OpenScience inspector parity)
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([]);
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [terminalCwd, setTerminalCwd] = useState('');
  const terminalSeq = useRef(0);
  const terminalEndRef = useRef<HTMLDivElement | null>(null);

  // 3D Molecular, Chai-1 / AlphaFold 2 / ESMFold & BioNeMo
  const [molMode, setMolMode] = useState<MoleculeMode>('complex');
  const [molSequence, setMolSequence] = useState('GSGMDKKSIGLAAKVGQRLVDQIEKLGVKFSLTPDGL');
  const [molPdbText, setMolPdbText] = useState('');
  const [extPdbId, setExtPdbId] = useState<string | null>(null);
  const [extUniprotId, setExtUniprotId] = useState<string | null>(null);
  const [molMetrics, setMolMetrics] = useState({ plddt: 91.2, model: 'Chai-1 + Meta ESM-2 + AlphaFold 2' });
  const [molSamples, setMolSamples] = useState(16);
  const [bioTools, setBioTools] = useState<Array<{ id: string; name: string; category: string; description: string; homepage: string; topics: string[] }>>([]);
  const [bioToolsQuery, setBioToolsQuery] = useState('');
  const [bioToolsLoading, setBioToolsLoading] = useState(false);
  const [bioToolsNote, setBioToolsNote] = useState('');
  const [bionemoAdapters, setBionemoAdapters] = useState<BioNeMoAdapterMeta[]>([]);
  const [selectedBioAdapter, setSelectedBioAdapter] = useState('boltz2');
  const [bionemoOutput, setBionemoOutput] = useState('');
  const [bionemoBusy, setBionemoBusy] = useState(false);

  // Live OpenScience DB connectors
  const [connectors, setConnectors] = useState<OpenScienceConnectorMeta[]>([]);
  const [dbDomain, setDbDomain] = useState<'all' | OpenScienceConnectorDomain>('all');
  const [dbQuery, setDbQuery] = useState('EGFR inhibitor');
  const [dbHits, setDbHits] = useState<OpenScienceConnectorHit[]>([]);
  const [dbSearching, setDbSearching] = useState(false);

  // Bundled OpenScience Skills
  const [skills, setSkills] = useState<OpenScienceSkillMeta[]>([]);
  const [skillQuery, setSkillQuery] = useState('');
  const [previewSkill, setPreviewSkill] = useState<{ meta: OpenScienceSkillMeta; content: string } | null>(null);

  // Python Kernel (:4325)
  const [kernelCode, setKernelCode] = useState(KERNEL_PRESETS[0].code);
  const [kernelOut, setKernelOut] = useState('');
  const [kernelRunning, setKernelRunning] = useState(false);

  // Aegis Science Source catalog (artifacts, seeds, agents, mcp servers)
  const [catalog, setCatalog] = useState<{
    seeds: Array<{ id: string; name: string; domain: string; summary: string; artifacts: Array<{ filename: string; matchedUrl: string | null }>; requestPreview: string }>;
    artifacts: Array<{
      folder: string;
      filename: string;
      label: string;
      url: string;
      domain: string;
      experimentId?: string;
      experimentName?: string;
      description?: string;
      requestSummary?: string;
    }>;
    mcpServers: Array<{ id: string; name: string; category: string; description: string }>;
    ketcherWidgetAvailable: boolean;
  } | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);

  // Live Research Paper Datasets (OpenAlex + arXiv + PubMed)
  const [paperQuery, setPaperQuery] = useState('');
  const [paperHits, setPaperHits] = useState<PaperDatasetItem[]>([]);
  const [paperSearching, setPaperSearching] = useState(false);

  const [errorBanner, setErrorBanner] = useState('');
  const [notice, setNotice] = useState('');

  // Results view: project discovery | this session | bundled source store
  const [resultsTab, setResultsTab] = useState<'project' | 'session' | 'source'>('source');
  const [discoveredArtifacts, setDiscoveredArtifacts] = useState<Array<{ path: string; name?: string; size?: number; mimeType?: string }>>([]);
  const [storedArtifacts, setStoredArtifacts] = useState<OsStoredArtifact[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [lightbox, setLightbox] = useState<{
    title: string;
    url: string;
    domain?: string;
    experimentId?: string;
    experimentName?: string;
    description?: string;
    requestSummary?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((cur) => (cur === message ? '' : cur)), 4200);
  }, []);

  const copyText = useCallback(
    async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
      } catch {
        flash('Clipboard is not available in this context.');
      }
    },
    [flash],
  );

  // Bootstrap runtime, projects, models & catalog
  const bootstrapAll = useCallback(async () => {
    setProjectsLoading(true);
    try {
      let rt = await fetch('/api/science/runtime/status').then((r) => r.json() as Promise<OpenScienceRuntimeStatus>);
      if (!rt.ok) {
        rt = await fetch('/api/science/runtime/start', { method: 'POST' }).then((r) => r.json() as Promise<OpenScienceRuntimeStatus>);
      }
      setRuntime(rt);

      const [projList, modelList, catalog] = await Promise.all([
        openScienceClient.listProjects().catch(() => [] as OsProject[]),
        openScienceClient.listConnectedModels().catch(() => [] as OsProviderModel[]),
        fetch('/api/science/workbench').then((r) => r.json()).catch(() => ({})),
      ]);
      setProjects(projList);
      setModels(modelList);
      if (modelList.length > 0 && !selectedModelKey) {
        setSelectedModelKey(pickDefaultModel(modelList));
      }
      if (Array.isArray(catalog.connectors)) setConnectors(catalog.connectors);
      if (Array.isArray(catalog.skills)) setSkills(catalog.skills);
      if (Array.isArray(catalog.bionemo)) setBionemoAdapters(catalog.bionemo);
      // Aegis Science Source catalog
      try {
        setCatalogLoading(true);
        const src = await fetch('/api/science/source/catalog').then((r) => r.json());
        setCatalog({
          seeds: Array.isArray(src.seeds) ? src.seeds : [],
          artifacts: Array.isArray(src.artifacts) ? src.artifacts : [],
          mcpServers: Array.isArray(src.mcpServers) ? src.mcpServers : [],
          ketcherWidgetAvailable: Boolean(src.ketcherWidgetAvailable),
        });
      } catch {
        // catalog optional
      } finally {
        setCatalogLoading(false);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to initialize Aegis Science');
    } finally {
      setProjectsLoading(false);
    }
  }, [selectedModelKey]);

  useEffect(() => {
    void bootstrapAll();
  }, [bootstrapAll]);

  // Global Ctrl+K opens the real Aegis Science Search modal across files, sessions, skills & datasets
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearchModal((v) => !v);
      }
      if (e.key === 'Escape') {
        setShowToolsPopover(false);
        setShowSearchModal(false);
        setShowInlineCustomize(false);
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Handle deep-link navigation from Ages Settings -> spacious Customize overlay inside Aegis Science
  useEffect(() => {
    if (!pendingPanel) return;
    if (pendingPanel === 'compute') {
      setRightTab('compute');
      setRightPaneOpen(true);
    } else if (pendingPanel === 'scientific-tools') {
      setRightTab('datasets');
      setRightPaneOpen(true);
    } else {
      setShowInlineCustomize(true);
    }
    onPendingPanelHandled?.();
  }, [pendingPanel, onPendingPanelHandled, setRightPaneOpen]);

  // Pre-load curated + live bio.tools catalog when Datasets tab opens
  const searchBioTools = useCallback(async (q = '') => {
    setBioToolsLoading(true);
    try {
      const out = await requestJsonGuarded('/api/science/biotools/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 8 }),
      });
      if (!out.ok) {
        setBioToolsNote(out.reason);
        setBioTools([]);
        return;
      }
      setBioToolsNote('');
      const data = out.data as { ok?: boolean; tools?: typeof bioTools };
      if (data.ok && Array.isArray(data.tools)) setBioTools(data.tools);
    } finally {
      setBioToolsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (rightTab === 'datasets' && bioTools.length === 0) {
      void searchBioTools('');
    }
  }, [rightTab, bioTools.length, searchBioTools]);

  const loadAllProjectFiles = useCallback(async (proj: OsProject): Promise<OsFileNode[]> => {
    if (proj.worktree) {
      try {
        const res = await fetch(`/api/science/project/files-tree?dir=${encodeURIComponent(proj.worktree)}`).then(
          (r) => r.json() as Promise<{ ok?: boolean; files?: OsFileNode[] }>,
        );
        if (res.ok && Array.isArray(res.files) && res.files.length > 0) {
          return res.files;
        }
      } catch {}
    }
    return openScienceClient.listFiles(proj, '').catch(() => [] as OsFileNode[]);
  }, []);

  // Refresh sessions & files when activeProject changes
  const refreshProjectWorkspace = useCallback(
    async (proj: OsProject, preferredSessionId?: string) => {
      const [sessList, fileList] = await Promise.all([
        openScienceClient.listSessions(proj).catch(() => [] as OsSession[]),
        loadAllProjectFiles(proj),
      ]);
      setSessions(sessList);
      setFiles(fileList);

      const chosen = (preferredSessionId ? sessList.find((s) => s.id === preferredSessionId) : null) || sessList[0] || null;
      if (chosen) {
        setActiveSession(chosen);
        const msgs = await openScienceClient.listMessages(proj, chosen.id).catch(() => [] as OsMessageEntry[]);
        setMessages(msgs);
      } else {
        const created = await openScienceClient.createSession(proj, `${proj.name || 'Research'} Session`).catch(() => null);
        if (created) {
          setSessions([created]);
          setActiveSession(created);
          setMessages([]);
        }
      }
    },
    [loadAllProjectFiles],
  );

  // Load artifact-store + discovered research artifacts for the Results pane.
  const loadResults = useCallback(async (proj: OsProject) => {
    setArtifactsLoading(true);
    const [disc, store] = await Promise.all([
      openScienceClient.listFileArtifacts(proj).catch(() => [] as Array<{ path: string; name?: string; size?: number; mimeType?: string }>),
      openScienceClient.listArtifactStore(proj).catch(() => [] as OsStoredArtifact[]),
    ]);
    setDiscoveredArtifacts(disc);
    setStoredArtifacts(store);
    setArtifactsLoading(false);
  }, []);

  // Import a bundled seed experiment into a fresh session for this project.
  const importSeed = useCallback(
    async (seedId: string) => {
      if (!activeProject) return;
      const data = await fetch(`/api/science/source/seed/${encodeURIComponent(seedId)}`)
        .then((r) => r.json() as Promise<{ ok?: boolean; seed?: {
          id: string;
          name: string;
          domain: string;
          summary: string;
          request: string;
          response: string;
          artifacts: Array<{ filename: string; matchedUrl: string | null; contentType?: string }>;
        } }>)
        .catch(() => null);
      const seed = data?.seed;
      if (!seed) {
        flash('That seed experiment could not be loaded.');
        return;
      }
      const created = await openScienceClient.createSession(activeProject, seed.name || seedId).catch(() => null);
      if (created) {
        setSessions((prev) => [created, ...prev]);
        setActiveSession(created);
        setMessages([]);
      }
      const artifactLines = (seed.artifacts || [])
        .map((a) => `- ${a.filename}${a.matchedUrl ? ` → ${a.matchedUrl}` : ''}`)
        .join('\n');
      const seedContext = [
        seed.request,
        seed.artifacts?.length ? `\nReference artifacts:\n${artifactLines}` : '',
        seed.response ? `\nRecorded output (reference):\n${seed.response.slice(0, 1600)}` : '',
      ].join('');
      setAttachedContext((prev) => [
        ...prev,
        { kind: 'file', label: `${seed.id} seed`, body: seedContext },
      ]);
      setPrompt(seed.request || seed.summary);
      setRightTab('files');
      flash(`Imported “${seed.name}” into a new session — press Enter to run.`);
    },
    [activeProject, flash],
  );

  // Refresh artifacts whenever the Results pane is shown for the active project.
  useEffect(() => {
    if (activeProject && rightTab === 'results') void loadResults(activeProject);
  }, [activeProject, rightTab, loadResults]);
  useEffect(() => {
    if (!activeProject) return;
    setSseConnected(true);
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (reloadTimer) return;
      reloadTimer = setTimeout(async () => {
        reloadTimer = null;
        if (activeSession) {
          const msgs = await openScienceClient.listMessages(activeProject, activeSession.id).catch(() => null);
          if (msgs) {
            setMessages(msgs);
            const last = msgs[msgs.length - 1];
            if (last?.info.role === 'assistant' && last.info.time?.completed) {
              setSessionBusy(false);
            }
          }
        }
        const fList = await loadAllProjectFiles(activeProject).catch(() => null);
        if (fList) setFiles(fList);
      }, 260);
    };

    const unsub = openScienceClient.subscribeEvents((evt) => {
      const t = evt.type || '';
      const props = (evt.properties || {}) as Record<string, unknown>;

      // Live delta streaming for Chain-of-Thought reasoning & assistant text + live token speed (tok/s)
      if (t === 'message.part.delta' && activeSession) {
        const sid = String(props.sessionID || '');
        const mid = String(props.messageID || '');
        const pid = String(props.partID || '');
        const field = String(props.field || 'text');
        const delta = String(props.delta || '');
        if ((!sid || sid === activeSession.id) && mid && pid && delta && (field === 'text' || field === 'reasoning')) {
          if (!streamStartRef.current.startedAt) {
            streamStartRef.current = { startedAt: Date.now(), chars: 0 };
          }
          streamStartRef.current.chars += delta.length;
          const elapsedSec = Math.max(0.2, (Date.now() - streamStartRef.current.startedAt) / 1000);
          const tokPerSec = Math.round((streamStartRef.current.chars / 4 / elapsedSec) * 10) / 10;
          setStreamSpeed({ tokPerSec, elapsedSec: Math.round(elapsedSec) });

          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.info.id === mid);
            if (idx < 0) return prev;
            const entry = prev[idx];
            const pIdx = entry.parts.findIndex((p) => p.id === pid);
            const nextParts = [...entry.parts];
            if (pIdx >= 0) {
              nextParts[pIdx] = { ...nextParts[pIdx], text: `${nextParts[pIdx].text || ''}${delta}` };
            } else {
              nextParts.push({ id: pid, type: field === 'reasoning' ? 'reasoning' : 'text', text: delta });
            }
            const next = [...prev];
            next[idx] = { ...entry, parts: nextParts };
            return next;
          });
          return;
        }
      }

      if (t === 'message.part.updated' && activeSession && props.part && typeof props.part === 'object') {
        const part = props.part as { id?: string; sessionID?: string; messageID?: string; type: string; text?: string };
        if ((!part.sessionID || part.sessionID === activeSession.id) && part.messageID) {
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.info.id === part.messageID);
            if (idx < 0) {
              return [
                ...prev,
                { info: { id: part.messageID!, sessionID: part.sessionID, role: 'assistant', time: { created: Date.now() } }, parts: [part] },
              ];
            }
            const entry = prev[idx];
            const pIdx = part.id ? entry.parts.findIndex((p) => p.id === part.id) : -1;
            const nextParts = [...entry.parts];
            if (pIdx >= 0) nextParts[pIdx] = { ...nextParts[pIdx], ...part };
            else nextParts.push(part);
            const next = [...prev];
            next[idx] = { ...entry, parts: nextParts };
            return next;
          });
        }
      }

      if (t.startsWith('message.') || t.startsWith('session.') || t.startsWith('file.') || t.startsWith('todo.')) {
        if (t === 'session.idle') {
          setSessionBusy(false);
          streamStartRef.current = { startedAt: 0, chars: 0 };
        }
        scheduleRefresh();
      }
    });
    return () => {
      setSseConnected(false);
      if (reloadTimer) clearTimeout(reloadTimer);
      unsub();
    };
  }, [activeProject, activeSession, loadAllProjectFiles]);

  const handleOpenProject = async (proj: OsProject) => {
    setActiveProject(proj);
    setSelectedFile(null);
    setErrorBanner('');
    setTerminalCwd(proj.worktree || '');
    setTerminalLines([]);
    await refreshProjectWorkspace(proj);
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim() || creatingProject) return;
    setCreatingProject(true);
    setErrorBanner('');
    try {
      const sources = newProjFolder.trim() ? [newProjFolder.trim()] : undefined;
      const created = await openScienceClient.createProject({ name: newProjName.trim(), sources });
      const updated = await openScienceClient.listProjects().catch(() => [created]);
      setProjects(updated);
      setNewProjName('');
      setNewProjFolder('');
      setShowCreateProject(false);
      await handleOpenProject(created);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreatingProject(false);
    }
  };

  const handleCreateSession = async () => {
    if (!activeProject) return;
    const created = await openScienceClient.createSession(activeProject, `Session ${sessions.length + 1}`);
    const list = await openScienceClient.listSessions(activeProject);
    setSessions(list);
    setActiveSession(created);
    setMessages([]);
  };

  const handleDeleteSession = async (sessionID: string) => {
    if (!activeProject) return;
    await openScienceClient.deleteSession(activeProject, sessionID);
    const list = await openScienceClient.listSessions(activeProject);
    setSessions(list);
    if (activeSession?.id === sessionID) {
      const next = list[0] || null;
      setActiveSession(next);
      if (next) {
        setMessages(await openScienceClient.listMessages(activeProject, next.id));
      } else {
        setMessages([]);
      }
    }
  };

  const handleSendPrompt = async (overrideText?: string) => {
    const raw = (overrideText ?? prompt).trim();
    if (!raw || !activeProject || sessionBusy) return;

    let targetSession = activeSession;
    if (!targetSession) {
      targetSession = await openScienceClient.createSession(activeProject, raw.slice(0, 40));
      setSessions((prev) => [targetSession!, ...prev]);
      setActiveSession(targetSession);
    }

    const contextHeader = attachedContext.length
      ? attachedContext.map((c) => `[Attached ${c.kind}: ${c.label}]\n${c.body.slice(0, 2800)}`).join('\n\n') + '\n\n'
      : '';
    const fullText = `${contextHeader}${raw}`;

    const isSlashPlan = /^\/plan\b/i.test(raw);
    const effectiveAgent: 'research' | 'plan' = isSlashPlan || agentMode === 'plan' ? 'plan' : 'research';
    const modePrefix =
      agentMode === 'write'
        ? '[Write Mode: Draft publication-grade scientific prose, LaTeX equations/tables, structured methods/results, and save manuscript files in this project.]\n\n'
        : agentMode === 'flywheel'
          ? '[Flywheel Mode: Build an end-to-end iterative model training, FastAPI inference endpoint, feedback ingestion, and retraining verification workflow in this project.]\n\n'
          : '';
    const cleanedText = modePrefix + (isSlashPlan ? fullText.replace(/^\/plan\s*/i, '') : fullText);
    streamStartRef.current = { startedAt: Date.now(), chars: 0 };
    setStreamSpeed(null);

    let modelObj: { providerID: string; modelID: string } | undefined;
    if (selectedModelKey && selectedModelKey.includes('/')) {
      const idx = selectedModelKey.indexOf('/');
      modelObj = { providerID: selectedModelKey.slice(0, idx), modelID: selectedModelKey.slice(idx + 1) };
    }

    setPrompt('');
    setSessionBusy(true);
    setErrorBanner('');

    const optimisticId = `local-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { info: { id: optimisticId, role: 'user', time: { created: Date.now() } }, parts: [{ type: 'text', text: raw }] },
    ]);
    setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);

    try {
      await openScienceClient.sendPromptAsync(activeProject, targetSession.id, {
        text: cleanedText,
        agent: effectiveAgent,
        model: modelObj,
        reasoningEffort,
      });
      setTimeout(async () => {
        if (!activeProject || !targetSession) return;
        const latest = await openScienceClient.listMessages(activeProject, targetSession.id).catch(() => null);
        if (latest) setMessages(latest);
        const updatedSessions = await openScienceClient.listSessions(activeProject).catch(() => null);
        if (updatedSessions) setSessions(updatedSessions);
      }, 900);
    } catch (err) {
      setSessionBusy(false);
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send prompt');
    }
  };

  const handleOpenFile = async (node: OsFileNode) => {
    if (!activeProject || node.type === 'directory') return;
    setLoadingFile(true);
    try {
      const res = await openScienceClient.readFileContent(activeProject, node.path);
      setSelectedFile({ path: node.path, content: res.content });
      setRightTab('files');
      if (node.path.toLowerCase().endsWith('.pdb') && res.content.includes('ATOM')) {
        setMolMode('pdb');
        setMolPdbText(res.content);
      }
    } finally {
      setLoadingFile(false);
    }
  };

  const handleViewInSciences = (path: string) => {
    setScienceFocus(path);
    setRightTab('chemistry3d');
  };

  const handleSearchPapers = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? paperQuery).trim();
    if (!q) return;
    if (overrideQuery) setPaperQuery(overrideQuery);
    setPaperSearching(true);
    try {
      const res = await fetch('/api/science/datasets/papers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, sources: ['openalex', 'arxiv', 'pubmed'], limit: 6 }),
      }).then((r) => r.json() as Promise<{ ok?: boolean; papers?: PaperDatasetItem[] }>);
      if (res.ok && Array.isArray(res.papers)) setPaperHits(res.papers);
    } finally {
      setPaperSearching(false);
    }
  };

  const handleSearchDbs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dbQuery.trim()) return;
    setDbSearching(true);
    try {
      const res = await fetch('/api/science/connectors/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: dbQuery.trim(), domain: dbDomain !== 'all' ? dbDomain : undefined, limitPerConnector: 4 }),
      }).then((r) => r.json());
      if (res.ok && Array.isArray(res.hits)) setDbHits(res.hits);
    } finally {
      setDbSearching(false);
    }
  };

  const handleReadSkill = async (skillId: string) => {
    const res = await fetch(`/api/science/skills/read?id=${encodeURIComponent(skillId)}`).then((r) => r.json());
    if (res.ok && res.meta && res.content) setPreviewSkill({ meta: res.meta, content: res.content });
  };

  const attachSkillToPrompt = async (skill: OpenScienceSkillMeta) => {
    const data = await fetch(`/api/science/skills/read?id=${encodeURIComponent(skill.id)}`)
      .then((r) => r.json() as Promise<{ ok?: boolean; content?: string }>)
      .catch(() => null);
    setAttachedContext((prev) => [
      ...prev,
      { kind: 'skill', label: skill.name, body: String(data?.content || skill.description || '') },
    ]);
    setShowToolsPopover(false);
  };

  const handleRunKernel = async (codeOverride?: string) => {
    const code = (codeOverride ?? kernelCode).trim();
    if (!code) return;
    setKernelRunning(true);
    try {
      const res = await fetch('/api/science/compute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      }).then((r) => r.json());
      setKernelOut(`[${res.engine || 'python'} · ${res.durationMs ?? 0}ms]\n${res.stdout || ''}${res.stderr ? `\n--- STDERR ---\n${res.stderr}` : ''}`);
    } finally {
      setKernelRunning(false);
    }
  };

  const handleRunTerminal = async (rawCommand?: string) => {
    const command = (rawCommand ?? terminalInput).trim();
    if (!command) return;
    setTerminalInput('');
    setTerminalBusy(true);
    setTerminalLines((prev) => [
      ...prev,
      { id: terminalSeq.current++, kind: 'command', text: command },
    ]);
    try {
      const out = await requestJsonGuarded('/api/science/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command, cwd: activeProject?.worktree, timeoutMs: 45000 }),
      });
      if (!out.ok) {
        setTerminalLines((prev) => [
          ...prev,
          { id: terminalSeq.current++, kind: 'stderr', text: out.reason },
        ]);
        return;
      }
      const res = out.data as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        durationMs?: number;
        cwd?: string;
      };
      const additions: TerminalLine[] = [];
      if (res.stdout) additions.push({ id: terminalSeq.current++, kind: 'stdout', text: String(res.stdout) });
      if (res.stderr) additions.push({ id: terminalSeq.current++, kind: 'stderr', text: String(res.stderr) });
      additions.push({
        id: terminalSeq.current++,
        kind: 'meta',
        text: `exit ${res.exitCode ?? 0} · ${res.durationMs ?? 0}ms · ${res.cwd || ''}`,
      });
      setTerminalLines((prev) => [...prev, ...additions]);
      if (res.cwd) setTerminalCwd(String(res.cwd));
    } catch (err) {
      setTerminalLines((prev) => [
        ...prev,
        { id: terminalSeq.current++, kind: 'stderr', text: err instanceof Error ? err.message : 'Command failed' },
      ]);
    } finally {
      setTerminalBusy(false);
      requestAnimationFrame(() => terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
    }
  };

  const handleDispatchBioNeMo = async () => {
    setBionemoBusy(true);
    setBionemoOutput('');
    try {
      const out = await requestJsonGuarded('/api/science/bionemo/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adapterId: selectedBioAdapter }),
      });
      if (!out.ok) {
        setBionemoOutput(out.reason);
        return;
      }
      const data = out.data as { message?: string; response?: unknown };
      setBionemoOutput(`${data.message || 'Completed'}${data.response ? `\n\n${JSON.stringify(data.response, null, 2).slice(0, 2000)}` : ''}`);
    } finally {
      setBionemoBusy(false);
    }
  };

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => (p.name || '').toLowerCase().includes(q) || p.worktree.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
  }, [projects, projectQuery]);

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return skills.filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)).slice(0, 75);
  }, [skills, skillQuery]);

  const engineHealthy = runtime?.ok === true && runtime.status === 'running';

  // Real context-window estimate from the live transcript (~4 chars/token).
  const tokenStats = useMemo(() => {
    let chars = 0;
    for (const m of messages) {
      for (const p of m.parts) {
        if (typeof p.text === 'string') chars += p.text.length;
        if (p.type === 'tool') {
          chars += JSON.stringify(p.state?.input ?? '').length + String(p.state?.output ?? '').length;
        }
      }
    }
    const tokens = Math.round(chars / 4);
    const budget = 200_000;
    return { tokens, budget, pct: Math.min(100, Math.round((tokens / budget) * 100)) };
  }, [messages]);

  // =========================================================================
  // VIEW 1: PROJECTS HOME (ZERO IFRAME)
  // =========================================================================
  if (!activeProject) {
    return (
      <div data-science-surface="home" className="aegis-science flex-1 flex flex-col h-full min-h-0 overflow-hidden bg-[var(--ages-canvas)] text-[var(--ages-ink)]">
        <header className="h-[54px] px-6 border-b border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -40 1211 806" className="w-6 h-4 shrink-0">
              <path fill="#d96b52" fillRule="evenodd" d="M733.0 705.9C639.3 696.9 586.2 616.5 603.0 508.9C604.9 497.0 605.7 492.3 609.5 474.2C612.0 462.3 612.0 462.4 595.4 465.0C588.3 466.2 580.7 467.5 578.5 468.0C546.8 475.0 449.4 489.0 393.5 494.6C384.1 495.5 375.6 496.6 374.4 497.0C371.9 498.0 364.9 507.7 342.1 542.0C318.7 577.2 310.3 590.9 279.0 645.5C245.6 703.7 241.4 708.4 226.0 705.1C212.3 702.2 189.7 689.4 182.6 680.7C177.0 673.7 178.1 656.7 185.1 642.7C201.5 610.2 229.5 563.0 258.8 518.3C265.0 508.8 264.7 506.3 257.8 507.4C227.3 512.6 97.5 515.0 87.0 510.7C80.4 508.0 31.0 475.0 26.0 470.0C18.5 462.5 18.1 449.8 25.1 443.3C33.1 436.0 42.1 435.0 105.8 435.0C133.4 435.0 164.0 434.6 173.8 434.0C215.3 431.7 228.2 430.9 240.0 430.0C246.9 429.5 259.0 428.6 267.0 428.0C296.1 425.8 324.1 423.0 327.1 421.8C328.8 421.2 333.7 415.2 341.6 404.2C357.8 381.4 370.1 365.4 398.5 330.5C414.1 311.2 442.3 279.0 459.5 260.6C530.4 185.1 549.6 165.9 597.0 123.6C633.6 90.9 680.9 54.3 706.5 38.9C757.2 8.2 809.2 16.1 825.6 57.0C835.9 82.6 832.2 111.7 812.8 158.5C810.1 165.1 803.8 180.4 798.9 192.5C793.9 204.6 786.1 223.5 781.5 234.6C758.2 290.6 736.4 349.3 737.7 352.6C738.6 355.0 741.2 354.9 753.8 352.0C760.8 350.4 768.5 348.6 771.0 348.1C780.9 345.9 802.0 340.8 811.5 338.3C817.0 336.9 823.3 335.4 825.5 334.9C837.3 332.5 921.2 310.1 941.5 303.9C945.4 302.8 952.5 300.7 957.5 299.4C962.5 298.0 972.6 295.2 980.0 293.0C1000.1 287.3 1021.8 282.2 1043.4 277.9C1053.6 276.0 1063.7 277.7 1082.0 284.7C1102.9 292.7 1112.1 302.4 1112.0 316.4C1111.9 333.3 1085.4 351.9 1061.4 352.0C1054.0 352.0 1047.7 353.4 1027.0 359.5C1003.0 366.6 958.0 379.5 946.5 382.6C941.5 384.0 928.0 387.8 916.5 391.1C905.0 394.5 888.5 399.0 880.0 401.2C835.5 412.6 788.1 424.4 768.5 428.9C756.4 431.8 742.0 435.1 736.5 436.5C731.0 437.8 722.9 439.6 718.5 440.5C704.0 443.3 704.8 442.5 699.2 461.0C688.3 497.1 684.0 522.0 684.0 549.5C684.0 585.3 692.5 602.8 716.5 617.0C741.8 631.8 785.8 632.9 842.5 620.1C853.0 617.8 871.7 612.4 884.5 608.0C901.3 602.3 911.4 603.1 919.3 610.8C925.2 616.1 930.3 621.3 930.3 631.5" />
            </svg>
            <span className="text-[14.5px] font-semibold tracking-[-0.02em] text-[#ededef]">
              Aegis <span className="text-[#d96b52]">Science</span>
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button type="button" onClick={() => setShowInlineCustomize(true)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141418] hover:bg-[#1a1a20] border border-white/[0.08] text-[#c4c4ce] transition">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#d96b52]" />
              <span>Customize</span>
            </button>
            <button type="button" onClick={() => setShowInlineCustomize(true)} className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#141418] hover:bg-[#1a1a20] border border-white/[0.08] text-[#c4c4ce] transition">
              <span className={`w-1.5 h-1.5 rounded-full ${engineHealthy ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`} />
              <span>{engineHealthy ? 'Aegis Engine' : 'Starting Engine'}</span>
            </button>
            <button type="button" onClick={() => onOpenSettings?.('science')} className="p-2 rounded-lg hover:bg-white/[0.06] text-[#9898a1] hover:text-[#ededef] transition" title="Open Main Aegis Settings">
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-8 py-10">
          <div className="max-w-4xl mx-auto space-y-7">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-[28px] font-semibold tracking-[-0.028em] text-[#ededef]">Projects</h1>
                <p className="text-[13.5px] text-[#8c8c96] mt-1">Research workspaces, nested sessions, and local project files in one place.</p>
              </div>
              <button type="button" onClick={() => setShowCreateProject((v) => !v)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#d96b52] hover:bg-[#e47c64] text-white text-[13px] font-medium transition shadow-sm">
                <Plus className="w-4 h-4" />
                <span>New project</span>
              </button>
            </div>

            {errorBanner && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">{errorBanner}</div>
            )}

            {showCreateProject && (
              <form onSubmit={(e) => void handleCreateProject(e)} className="rounded-2xl bg-[#141418] border border-[#d96b52]/35 p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#d96b52]">New Aegis Science Project</span>
                  <button type="button" onClick={() => setShowCreateProject(false)} className="text-[#64646d] hover:text-[#ededef]"><X className="w-4 h-4" /></button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9898a1]">Project Name</label>
                    <input value={newProjName} onChange={(e) => setNewProjName(e.target.value)} placeholder="e.g. EGFR Inhibitor Potency Study" className="w-full px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-xs text-[#ededef]" autoFocus />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9898a1]">Dedicated Local Folder (optional)</label>
                    <input value={newProjFolder} onChange={(e) => setNewProjFolder(e.target.value)} placeholder="Auto-managed or D:\Research\MyProject" className="w-full px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] font-mono text-xs text-[#c4c4ce]" />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setShowCreateProject(false)} className="px-3 py-1.5 rounded-lg bg-white/[0.05] text-xs text-[#9898a1]">Cancel</button>
                  <button type="submit" disabled={creatingProject || !newProjName.trim()} className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] disabled:opacity-40 text-white text-xs font-medium">
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>{creatingProject ? 'Creating...' : 'Create & Open Workspace'}</span>
                  </button>
                </div>
              </form>
            )}

            {projects.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-[#64646d] absolute left-3.5 top-3" />
                <input value={projectQuery} onChange={(e) => setProjectQuery(e.target.value)} placeholder="Search projects by name, folder, or ID" className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#141418] border border-white/[0.08] text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]/50" />
              </div>
            )}

            {projectsLoading ? (
              <div className="rounded-2xl border border-white/[0.075] bg-[var(--ages-surface)] p-6 flex items-center gap-3 text-xs text-[#9898a1]">
                <Loader2 className="w-4 h-4 animate-spin text-[#d96b52]" />
                <span>Syncing Aegis Science workspaces…</span>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="rounded-2xl border border-[#d96b52]/30 p-6 flex flex-wrap items-center justify-between gap-4 bg-[var(--ages-surface)]">
                <div className="space-y-1.5 max-w-xl">
                  <span className="inline-flex px-2.5 py-0.5 rounded-full bg-[#d96b52]/15 border border-[#d96b52]/35 font-mono text-[10px] font-semibold text-[#e88973]">LOCAL-FIRST SCIENTIFIC WORKBENCH</span>
                  <div className="text-[15px] font-semibold text-[#ededef]">Create your first research project</div>
                  <p className="text-xs text-[#8c8c96] leading-relaxed">Bind a dedicated local folder for datasets, Python/R scripts, 3D molecular structures, and multi-session chats — directly powered by Aegis Science and synced with your Aegis models.</p>
                </div>
                <button type="button" onClick={() => setShowCreateProject(true)} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#d96b52] hover:bg-[#e47c64] text-white text-xs font-medium transition">
                  <Plus className="w-3.5 h-3.5" />
                  <span>New project</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-2xl bg-[#141418] border border-white/[0.075] overflow-hidden">
                {filteredProjects.map((proj) => (
                  <button key={proj.id} type="button" onClick={() => void handleOpenProject(proj)} className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-white/[0.04] text-left transition">
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-[#ededef] truncate">{proj.name || proj.worktree.split(/[\\/]/).pop() || proj.id}</div>
                      <div className="font-mono text-[11px] text-[#64646d] truncate mt-0.5" title={proj.worktree}>{formatAegisWorkspacePath(proj.worktree)}</div>
                    </div>
                    <span className="font-mono text-[10.5px] text-[#d96b52] shrink-0">Open →</span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <button type="button" onClick={async () => { const target = projects[0] || (await openScienceClient.createProject({ name: 'Literature & Targets' })); setRightTab('datasets'); await handleOpenProject(target); }} className="p-4 rounded-xl bg-[#141418] hover:bg-[#191920] border border-white/[0.075] hover:border-[#d96b52]/45 text-left transition space-y-1.5">
                <div className="font-mono text-[10px] font-semibold text-[#d96b52]">RESEARCH DATASETS</div>
                <div className="text-[13px] font-semibold text-[#ededef]">arXiv, OpenAlex &amp; PubMed</div>
                <p className="text-[11.5px] text-[#8c8c96] leading-relaxed">Query live research papers, citations, ChEMBL, UniProt, RCSB PDB &amp; Open Targets.</p>
              </button>
              <button type="button" onClick={() => setShowInlineCustomize(true)} className="p-4 rounded-xl bg-[#141418] hover:bg-[#191920] border border-white/[0.075] hover:border-[#d96b52]/45 text-left transition space-y-1.5">
                <div className="font-mono text-[10px] font-semibold text-[#d96b52]">{skills.length || 200}+ SKILLS &amp; MCPS</div>
                <div className="text-[13px] font-semibold text-[#ededef]">AlphaFold 2 &amp; Protocols</div>
                <p className="text-[11.5px] text-[#8c8c96] leading-relaxed">Connect AlphaFold 2, 24 bio-tools MCP servers, Ketcher &amp; scientific skills inline.</p>
              </button>
              <button type="button" onClick={async () => { const target = projects[0] || (await openScienceClient.createProject({ name: 'Molecular 3D Lab' })); setRightTab('chemistry3d'); await handleOpenProject(target); }} className="p-4 rounded-xl bg-[#141418] hover:bg-[#191920] border border-white/[0.075] hover:border-[#d96b52]/45 text-left transition space-y-1.5">
                <div className="font-mono text-[10px] font-semibold text-[#d96b52]">3D PDB &amp; BIONEMO</div>
                <div className="text-[13px] font-semibold text-[#ededef]">Synthesizing Science 3D</div>
                <p className="text-[11.5px] text-[#8c8c96] leading-relaxed">Real RCSB PDB DNA/RNA/Protein 3D structures, cartoon/stick modes &amp; Python kernel.</p>
              </button>
              <button type="button" onClick={() => setShowInlineCustomize(true)} className="p-4 rounded-xl bg-[#141418] hover:bg-[#191920] border border-white/[0.075] hover:border-[#d96b52]/45 text-left transition space-y-1.5">
                <div className="font-mono text-[10px] font-semibold text-[#d96b52]">CUSTOMIZE</div>
                <div className="text-[13px] font-semibold text-[#ededef]">Aegis Science Settings</div>
                <p className="text-[11.5px] text-[#8c8c96] leading-relaxed">Configure MCPs, skills, compute, sandbox, models &amp; reasoning right inside Aegis Science.</p>
              </button>
            </div>
          </div>
        </div>

        {showInlineCustomize && (
          <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowInlineCustomize(false)}>
            <div className="w-full max-w-4xl max-h-[88vh] rounded-2xl bg-[var(--ages-canvas)] border border-[var(--ages-hairline-strong)] shadow-2xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="px-4 py-3 border-b border-[var(--ages-hairline)] flex items-center justify-between gap-3 bg-[var(--ages-rail)]">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--ages-accent)]" />
                  <span className="text-sm font-semibold text-[var(--ages-ink)]">Customize Aegis Science</span>
                  <span className="font-mono text-[10px] text-[var(--ages-muted)]">Skills · MCPs · AlphaFold 2 · Compute · Models</span>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => { setShowInlineCustomize(false); onOpenSettings?.('science'); }} className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-[#c4c4ce]">Main Aegis Settings</button>
                  <button type="button" onClick={() => setShowInlineCustomize(false)} className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef]" title="Close Customize"><X className="w-4 h-4" /></button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                <AegisScienceSettingsPanels defaultPanel="connectors" />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: 3-PANE PROJECT RESEARCH WORKBENCH (ZERO IFRAME)
  // =========================================================================
  return (
    <div data-science-surface="workbench" className="aegis-science relative flex-1 flex h-full min-h-0 overflow-hidden bg-[var(--ages-canvas)] text-[var(--ages-ink)]">
      {/* LEFT RAIL: project, quick actions, workspace nav & nested sessions */}
      {leftSidebarOpen ? (
        <>
          <aside style={{ width: leftSidebarWidth }} className="shrink-0 bg-[#111115] flex flex-col min-h-0 overflow-hidden">
            <div className="px-3 py-3 border-b border-white/[0.07] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => setActiveProject(null)} className="inline-flex items-center gap-1.5 text-xs text-[#9898a1] hover:text-[#ededef] transition" title="Back to Projects">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Projects</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#7c7c85]">
                    <span className={`w-1.5 h-1.5 rounded-full ${sseConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                    <span>Live</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setLeftSidebarOpen(false)}
                    className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition"
                    title="Close left sidebar"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div>
                <div className="text-[13px] font-semibold text-[#ededef] truncate">{activeProject.name || activeProject.worktree.split(/[\\/]/).pop()}</div>
                <div className="font-mono text-[10px] text-[#64646d] truncate mt-0.5" title={activeProject.worktree}>{formatAegisWorkspacePath(activeProject.worktree)}</div>
              </div>
            </div>

            {/* Quick actions: New / Search (Ctrl+K) / Customize (spacious full-canvas Settings) */}
            <div className="p-2.5 border-b border-white/[0.06] space-y-1.5">
              <button type="button" onClick={() => void handleCreateSession()} className="w-full inline-flex items-center gap-2 py-1.5 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#ededef] text-xs font-medium transition">
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
              <button type="button" onClick={() => setShowSearchModal(true)} className="w-full inline-flex items-center justify-between gap-1.5 py-1.5 px-2.5 rounded-lg hover:bg-white/[0.05] text-xs text-[#9898a1] hover:text-[#ededef] transition">
                <span className="inline-flex items-center gap-1.5"><Search className="w-3.5 h-3.5" /><span>Search</span></span>
                <span className="font-mono text-[9.5px] text-[#64646d]">Ctrl+K</span>
              </button>
              <button type="button" onClick={() => setShowInlineCustomize(true)} className="w-full inline-flex items-center justify-between gap-1.5 py-1.5 px-2.5 rounded-lg hover:bg-white/[0.05] text-xs text-[#9898a1] hover:text-[#ededef] transition">
                <span className="inline-flex items-center gap-1.5"><SlidersHorizontal className="w-3.5 h-3.5 text-[#d96b52]" /><span>Customize</span></span>
                <span className="font-mono text-[9.5px] text-[#64646d]">Settings</span>
              </button>
            </div>

            {/* Workspace navigation (cleanly controls the Right Pane — zero duplicate horizontal scrollbar!) */}
            <div className="p-2 border-b border-white/[0.06] space-y-0.5">
              <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Workspace</div>
              {([
                ['files', 'Files', <Folder key="wf" className="w-3.5 h-3.5" />],
                ['results', 'Results', <FileText key="wr" className="w-3.5 h-3.5" />],
                ['datasets', 'Research Datasets', <Database key="wd" className="w-3.5 h-3.5" />],
                ['chemistry3d', 'Synthesizing Science', <Dna key="ws" className="w-3.5 h-3.5" />],
                ['compute', 'Compute Kernel', <Cpu key="wc" className="w-3.5 h-3.5" />],
                ['terminal', 'Project Shell', <Terminal key="wt" className="w-3.5 h-3.5" />],
                ['autoresearch', 'Autoresearch', <Activity key="wa" className="w-3.5 h-3.5" />],
                ['trace', 'Trace', <History key="wh" className="w-3.5 h-3.5" />],
              ] as Array<[RightPaneTab, string, React.ReactNode]>).map(([id, label, icon]) => {
                const active = rightPaneOpen && rightTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => { setRightTab(id); setRightPaneOpen(true); }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs transition ${active ? 'bg-white/[0.09] text-[#ededef] font-medium' : 'text-[#8c8c96] hover:bg-white/[0.04] hover:text-[#ededef]'}`}
                  >
                    <span className={active ? 'text-[#d96b52]' : 'text-[#64646d]'}>{icon}</span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Sessions ({sessions.length})</div>
              {sessions.map((s) => {
                const selected = activeSession?.id === s.id;
                return (
                  <div key={s.id} onClick={async () => { setActiveSession(s); const msgs = await openScienceClient.listMessages(activeProject, s.id).catch(() => []); setMessages(msgs); }} className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition ${selected ? 'bg-white/[0.09] text-[#ededef] font-medium' : 'text-[#8c8c96] hover:bg-white/[0.04] hover:text-[#ededef]'}`}>
                    <div className="flex items-center gap-2 min-w-0"><MessageSquare className="w-3.5 h-3.5 text-[#d96b52] shrink-0" /><span className="truncate">{s.title || 'Research Session'}</span></div>
                    <button type="button" onClick={(e) => { e.stopPropagation(); void handleDeleteSession(s.id); }} className="opacity-0 group-hover:opacity-100 text-[#64646d] hover:text-rose-400" title="Delete session"><Trash2 className="w-3 h-3" /></button>
                  </div>
                );
              })}
            </div>
          </aside>
          {/* Drag-to-resize splitter for Left Sidebar */}
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize left sidebar"
            onPointerDown={(e) => {
              e.preventDefault();
              resizeStartRef.current = { x: e.clientX, width: leftSidebarWidth };
              setResizingSide('left');
            }}
            className={`w-1 shrink-0 cursor-col-resize transition-colors ${resizingSide === 'left' ? 'bg-[#d96b52]' : 'bg-white/[0.06] hover:bg-[#d96b52]/60'}`}
          />
        </>
      ) : (
        <aside className="w-12 shrink-0 border-r border-white/[0.07] bg-[#111115] flex flex-col items-center py-2.5 gap-2">
          <button type="button" onClick={() => setLeftSidebarOpen(true)} className="p-2 rounded-lg hover:bg-white/[0.08] text-[#c4c4ce] hover:text-[#ededef] transition" title="Open left sidebar">
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setActiveProject(null)} className="p-2 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition" title="Back to Projects">
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => void handleCreateSession()} className="p-2 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition" title="New Session">
            <Plus className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setShowSearchModal(true)} className="p-2 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition" title="Search (Ctrl+K)">
            <Search className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setShowInlineCustomize(true)} className="p-2 rounded-lg hover:bg-white/[0.08] text-[#d96b52] transition" title="Customize Aegis Science">
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </aside>
      )}

      {/* CENTER PANE: STREAMING SCIENTIFIC SESSION CHAT */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Workbench Bar */}
        <header className="h-[44px] px-3 border-b border-white/[0.07] bg-[#111115]/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setLeftSidebarOpen((v) => !v)}
              className="p-1.5 rounded-lg hover:bg-white/[0.06] text-[#9898a1] hover:text-[#ededef] transition shrink-0"
              title={leftSidebarOpen ? 'Hide left sidebar' : 'Show left sidebar'}
            >
              {leftSidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
            </button>
            <span className="text-[13.5px] font-medium text-[#ededef] truncate">{activeSession?.title || 'Research Session'}</span>
            {sessionBusy && (
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[#d96b52] shrink-0">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{streamSpeed ? `${streamSpeed.tokPerSec} tok/s · ${streamSpeed.elapsedSec}s` : 'Working...'}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            {/* Context window token gauge (real token math from the transcript) */}
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#141418] border border-white/[0.08]" title={`~${tokenStats.tokens.toLocaleString()} of ${tokenStats.budget.toLocaleString()} context tokens`}>
              <div className="relative w-4 h-4 shrink-0">
                <svg viewBox="0 0 48 48" className="w-full h-full -rotate-90">
                  <circle cx="24" cy="24" r="20" stroke="var(--ages-raised)" strokeWidth="6" fill="none" />
                  <circle cx="24" cy="24" r="20" stroke="var(--ages-accent)" strokeWidth="6" strokeDasharray={GAUGE_CIRCUMFERENCE} strokeDashoffset={GAUGE_CIRCUMFERENCE * (1 - tokenStats.pct / 100)} strokeLinecap="round" fill="none" className="transition duration-500" />
                </svg>
              </div>
              <span className="text-[11px] text-[#c4c4ce]">Context</span>
              <span className="font-mono text-[10px] text-[#64646d]">{formatTokens(tokenStats.tokens)}</span>
            </div>

            {/* Right-pane tab chip */}
            <button
              type="button"
              onClick={() => setRightPaneOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141418] hover:bg-white/[0.06] border border-white/[0.08] text-[10.5px] text-[#c4c4ce] transition"
              title={rightPaneOpen ? 'Close right sidebar' : 'Open right sidebar'}
            >
              <span className={`font-medium ${rightPaneOpen ? 'text-[#d96b52]' : 'text-[#ededef]'}`}>{RIGHT_TAB_LABELS[rightTab]}</span>
              {rightPaneOpen ? <PanelRightClose className="w-3.5 h-3.5 text-[#9898a1]" /> : <PanelRightOpen className="w-3.5 h-3.5 text-[#9898a1]" />}
            </button>
          </div>
        </header>

        {/* Conversation & Live Tool/Agent Trace Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {errorBanner && (
            <div className="max-w-3xl mx-auto rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">{errorBanner}</div>
          )}
          {notice && (
            <div className="max-w-3xl mx-auto rounded-xl bg-[#d96b52]/10 border border-[#d96b52]/35 px-4 py-2.5 text-xs text-[#f09b87]">{notice}</div>
          )}

          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto mt-6 space-y-4">
              <div className="space-y-1">
                <div className="font-mono text-[10.5px] uppercase text-[#d96b52]">Aegis Science Workbench</div>
                <h3 className="text-base font-semibold text-[#ededef]">Investigating inside <span className="text-[#d96b52]">{activeProject.name || 'Workspace'}</span></h3>
                <p className="text-xs text-[#7c7c85]">Ask a research question, run literature/database queries, inspect files in <span className="font-mono text-[#c4c4ce]">{formatAegisWorkspacePath(activeProject.worktree)}</span>, or write & execute scripts.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {SESSION_STARTERS.map((st) => (
                  <button key={st.title} type="button" onClick={() => void handleSendPrompt(st.prompt)} className="p-3.5 rounded-xl bg-[#141418] hover:bg-[#191920] border border-white/[0.075] hover:border-[#d96b52]/40 text-left transition space-y-1">
                    <div className="text-xs font-medium text-[#ededef]">{st.title}</div>
                    <div className="text-[11px] text-[#7c7c85] leading-relaxed">{st.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-[772px] mx-auto space-y-4">
              {messages.map((entry) => {
                const isUser = entry.info.role === 'user';
                const textParts = entry.parts.filter((p) => p.type === 'text' && p.text);
                const toolParts = entry.parts.filter((p) => p.type === 'tool');
                // OpenScience streams a `reasoning` part before/around each tool
                // call. Surface those as "thoughts" interleaved with the tool
                // steps, in original order, exactly like the reference trace.
                const reasoningParts = entry.parts.filter((p) => p.type === 'reasoning' && (p.text || '').trim());
                const traceParts = entry.parts.filter(
                  (p) => p.type === 'tool' || (p.type === 'reasoning' && (p.text || '').trim()),
                );
                const traceOpen = expandedTraces[entry.info.id] ?? true;

                if (isUser) {
                  return (
                    <div key={entry.info.id} className="flex justify-end"><div className="max-w-[82%] rounded-2xl bg-[#1a1a22] border border-white/[0.08] px-4 py-2.5 text-[13px] text-[#ededef] whitespace-pre-wrap">{textParts.map((p) => p.text).join('\n')}</div></div>
                  );
                }

                return (
                  <div key={entry.info.id} className="space-y-2.5">
                    {traceParts.length > 0 && (
                      <div className="rounded-xl bg-[#131317] border border-white/[0.07] overflow-hidden">
                        <button type="button" onClick={() => setExpandedTraces((prev) => ({ ...prev, [entry.info.id]: !(prev[entry.info.id] ?? true) }))} className="w-full px-3 py-2 flex items-center justify-between text-[11px] text-[#9898a1] hover:text-[#ededef]">
                          <div className="flex items-center gap-2 font-mono">
                            <Activity className="w-3 h-3 text-[#d96b52]" />
                            <span>
                              Research trace
                              {reasoningParts.length > 0 ? ` · ${reasoningParts.length} thought${reasoningParts.length === 1 ? '' : 's'}` : ''}
                              {toolParts.length > 0 ? ` · ${toolParts.length} tool step${toolParts.length === 1 ? '' : 's'}` : ''}
                            </span>
                          </div>
                          {traceOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </button>
                        {traceOpen && (
                          <div className="px-3 pb-2.5 pt-1.5 border-t border-white/[0.05] space-y-1.5">
                            {traceParts.map((tp, idx) => {
                              if (tp.type === 'reasoning') {
                                return (
                                  <div key={tp.id || `thought-${idx}`} className="flex gap-2 text-[11px]">
                                    <Cpu className="w-3 h-3 text-[#d96b52] shrink-0 mt-0.5" />
                                    <p className="text-[#8c8c96] whitespace-pre-wrap leading-relaxed">{String(tp.text).slice(0, 1400)}</p>
                                  </div>
                                );
                              }
                              const st = tp.state?.status || 'completed';
                              const envelope = (tp.metadata as { artifact?: { kind?: string; data?: unknown; title?: string } } | undefined)?.artifact
                                ?? (tp.state as { metadata?: { artifact?: { kind?: string; data?: unknown; title?: string } } } | undefined)?.metadata?.artifact;
                              const adapted = envelope && typeof envelope.kind === 'string'
                                ? adaptEnvelopeCached(tp, envelope.kind, envelope.data, envelope.title ?? tp.state?.title)
                                : null;
                              return (
                                <div key={tp.callID || idx} className="text-[11px] space-y-0.5">
                                  <div className="flex items-center gap-2 font-mono"><span className={`w-1.5 h-1.5 rounded-full ${st === 'error' ? 'bg-rose-400' : st === 'running' || st === 'pending' ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'}`} /><span className="text-[#ededef]">{tp.tool || 'tool'}</span>{tp.state?.title && <span className="text-[#7c7c85] truncate">{tp.state.title}</span>}</div>
                                  {adapted ? (
                                    <div className="ml-3.5"><ScienceArtifactCard artifact={adapted} compact /></div>
                                  ) : tp.state?.output ? (
                                    <pre className="ml-3.5 p-2 rounded bg-[#0b0b0e] border border-white/[0.05] font-mono text-[10px] text-[#9898a1] whitespace-pre-wrap max-h-28 overflow-y-auto">{String(tp.state.output).slice(0, 600)}</pre>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {entry.info.error && (
                      <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">{entry.info.error.data?.message || entry.info.error.name || 'Turn error'}</div>
                    )}

                    {textParts.length > 0 && (
                      <div className="rounded-xl bg-[#141418] border border-white/[0.075] px-4 py-3.5"><RichMarkdownMessage content={textParts.map((p) => p.text).join('\n\n')} /></div>
                    )}
                  </div>
                );
              })}
              <div ref={chatEndRef} />
            </div>
          )}
        </div>

        {/* Bottom Prompt Composer */}
        <div className="px-5 py-3 border-t border-white/[0.07] bg-[#111115]">
          <div className="max-w-[740px] mx-auto space-y-2">
            {attachedContext.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachedContext.map((item, idx) => (
                  <span key={`${item.kind}-${item.label}-${idx}`} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#d96b52]/15 border border-[#d96b52]/35 font-mono text-[10px] text-[#f09b87]">
                    <span>{item.kind}:{item.label}</span>
                    <button type="button" onClick={() => setAttachedContext((prev) => prev.filter((_, i) => i !== idx))}><X className="w-2.5 h-2.5" /></button>
                  </span>
                ))}
              </div>
            )}

            <div className="rounded-xl bg-[#15151a] border border-white/[0.09] focus-within:border-[#d96b52]/60 transition p-2.5 space-y-2">
              <textarea
                ref={composerRef}
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSendPrompt(); } }}
                placeholder={
                  agentMode === 'plan'
                    ? 'Describe the study goal to generate a structured /plan...'
                    : agentMode === 'write'
                      ? 'Draft methods, LaTeX equations, figures, or a publication manuscript...'
                      : agentMode === 'flywheel'
                        ? 'Define a model training, FastAPI deployment, and wet-lab feedback loop...'
                        : 'Describe the research task, query databases, analyze files, or run code...'
                }
                className="w-full bg-transparent text-[13px] text-[#ededef] placeholder-[#64646d] focus:outline-none resize-none"
              />
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.05] text-[11px]">
                <div className="relative flex items-center gap-2 text-[#8c8c96]">
                  <button type="button" onClick={() => setShowToolsPopover((v) => !v)} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-white/[0.06] text-[#c4c4ce]" title={`${skills.length} skills · ${connectors.length} databases`}>
                    <Paperclip className="w-3.5 h-3.5" />
                    <span className="text-[12px]">Tools</span>
                    <ChevronDown className="w-3 h-3" />
                  </button>

                  {showToolsPopover && (
                    <div className="absolute bottom-8 left-0 z-30 w-72 max-h-80 overflow-y-auto rounded-xl bg-[#141418] border border-white/[0.1] shadow-xl p-2 space-y-1">
                      <div className="px-1.5 pt-0.5 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Attach a skill</div>
                      <input value={skillQuery} onChange={(e) => setSkillQuery(e.target.value)} placeholder={`Filter ${skills.length} skills...`} className="w-full px-2 py-1 rounded bg-[#0d0d10] border border-white/[0.08] text-[11px] text-[#ededef] focus:outline-none" />
                      {filteredSkills.length === 0 && <div className="px-2 py-1.5 text-[11px] text-[#64646d]">No matching skills.</div>}
                      {filteredSkills.map((s) => (
                        <button key={s.id} type="button" onClick={() => void attachSkillToPrompt(s)} className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-[11px] text-[#c4c4ce] flex items-center justify-between gap-2">
                          <span className="truncate">{s.name}</span>
                          <span className="font-mono text-[9px] text-[#64646d] shrink-0">{s.category}</span>
                        </button>
                      ))}
                      <div className="border-t border-white/[0.06] pt-1 mt-1 space-y-0.5">
                        <button type="button" onClick={() => { setRightTab('datasets'); setRightPaneOpen(true); setShowToolsPopover(false); }} className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-[11px] text-[#c4c4ce]">Search arXiv, OpenAlex &amp; PubMed</button>
                        <button type="button" onClick={() => { setRightTab('results'); setRightPaneOpen(true); setShowToolsPopover(false); }} className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-[11px] text-[#c4c4ce]">Browse Results &amp; Seed experiments</button>
                        <button type="button" onClick={() => { setRightTab('chemistry3d'); setRightPaneOpen(true); setShowToolsPopover(false); }} className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-[11px] text-[#c4c4ce]">Open Synthesizing Science 3D Lab</button>
                        <button type="button" onClick={() => { setShowInlineCustomize(true); setShowToolsPopover(false); }} className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-[11px] text-[#f09b87]">Connect MCPs (AlphaFold 2 · bio-tools)</button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    value={agentMode}
                    onChange={(e) => setAgentMode(e.target.value as ScienceAgentMode)}
                    className="px-2 py-1 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[11px] text-[#c4c4ce]"
                    title="Agent mode"
                  >
                    <option value="research">Research</option>
                    <option value="plan">Plan</option>
                    <option value="write">Write</option>
                    <option value="flywheel">Flywheel</option>
                  </select>
                  {models.length > 0 && (
                    <select
                      value={selectedModelKey}
                      onChange={(e) => setSelectedModelKey(e.target.value)}
                      className="max-w-[190px] px-2 py-1 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[11px] text-[#c4c4ce]"
                      title="Model"
                    >
                      {models.map((m) => (
                        <option key={`${m.providerID}/${m.modelID}`} value={`${m.providerID}/${m.modelID}`}>{m.modelName}</option>
                      ))}
                    </select>
                  )}
                  <select
                    value={reasoningEffort}
                    onChange={(e) => setReasoningEffort(e.target.value as typeof reasoningEffort)}
                    className="px-2 py-1 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[11px] text-[#c4c4ce]"
                    title="Reasoning effort"
                  >
                    <option value="minimal">Minimal</option>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                  {sessionBusy && activeSession ? (
                    <button type="button" onClick={() => void openScienceClient.abortSession(activeProject, activeSession.id)} className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 transition" title="Stop"><Square className="w-3.5 h-3.5" /></button>
                  ) : (
                    <button type="button" disabled={!prompt.trim()} onClick={() => void handleSendPrompt()} className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#d96b52] hover:bg-[#e47c64] disabled:opacity-40 text-white transition" title="Send"><ArrowUp className="w-4 h-4" /></button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* RIGHT PANE — Clean OpenScience-style contextual inspector with drag-to-resize splitter & Expand Wide */}
      {rightPaneOpen && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize right panel"
            onPointerDown={(e) => {
              e.preventDefault();
              resizeStartRef.current = { x: e.clientX, width: rightPaneExpanded ? Math.round(window.innerWidth * 0.56) : rightPaneWidth };
              setResizingSide('right');
            }}
            className={`w-1 shrink-0 cursor-col-resize transition-colors ${resizingSide === 'right' ? 'bg-[#d96b52]' : 'bg-white/[0.06] hover:bg-[#d96b52]/60'}`}
          />
          <aside
            className="relative shrink-0 bg-[#111115] flex flex-col min-h-0"
            style={{ width: rightPaneExpanded ? '56%' : rightPaneWidth, minWidth: 340 }}
          >
            {/* Clean Single-Row Inspector Header (Zero overflowing 9-tab scrollbar!) */}
            <div className="h-[44px] px-3 border-b border-white/[0.07] flex items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#ededef] truncate">
                  {rightTab === 'files' && <Folder className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'results' && <FileText className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'datasets' && <Database className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'chemistry3d' && <Dna className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'compute' && <Cpu className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'terminal' && <Terminal className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'autoresearch' && <Activity className="w-3.5 h-3.5 text-[#d96b52]" />}
                  {rightTab === 'trace' && <History className="w-3.5 h-3.5 text-[#d96b52]" />}
                  <span>{RIGHT_TAB_LABELS[rightTab]}</span>
                </span>

                {/* Compact contextual pair switcher only when helpful */}
                {(rightTab === 'files' || rightTab === 'results') && (
                  <div className="inline-flex rounded-md bg-[#0d0d10] border border-white/[0.07] p-0.5 text-[10.5px]">
                    <button type="button" onClick={() => setRightTab('files')} className={`px-2 py-0.5 rounded transition ${rightTab === 'files' ? 'bg-white/[0.1] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#ededef]'}`}>Files</button>
                    <button type="button" onClick={() => setRightTab('results')} className={`px-2 py-0.5 rounded transition ${rightTab === 'results' ? 'bg-white/[0.1] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#ededef]'}`}>Results</button>
                  </div>
                )}
                {(rightTab === 'compute' || rightTab === 'terminal' || rightTab === 'trace') && (
                  <div className="inline-flex rounded-md bg-[#0d0d10] border border-white/[0.07] p-0.5 text-[10.5px]">
                    <button type="button" onClick={() => setRightTab('compute')} className={`px-2 py-0.5 rounded transition ${rightTab === 'compute' ? 'bg-white/[0.1] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#ededef]'}`}>Kernel</button>
                    <button type="button" onClick={() => setRightTab('terminal')} className={`px-2 py-0.5 rounded transition ${rightTab === 'terminal' ? 'bg-white/[0.1] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#ededef]'}`}>Shell</button>
                    <button type="button" onClick={() => setRightTab('trace')} className={`px-2 py-0.5 rounded transition ${rightTab === 'trace' ? 'bg-white/[0.1] text-[#ededef]' : 'text-[#7c7c85] hover:text-[#ededef]'}`}>Trace</button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setRightPaneExpanded((v) => !v)}
                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition"
                  title={rightPaneExpanded ? 'Restore panel width' : 'Expand panel wide'}
                >
                  {rightPaneExpanded ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#9898a1] hover:text-[#ededef] transition"
                  title="Close right sidebar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

          {/* TAB: FILES */}
          {rightTab === 'files' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                <span className="font-mono text-[10.5px] text-[#9898a1] truncate" title={activeProject.worktree}>{formatAegisWorkspacePath(activeProject.worktree)}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono text-[9.5px] text-[#64646d]">{files.length} items</span>
                  <button type="button" onClick={async () => { const list = await loadAllProjectFiles(activeProject); setFiles(list); }} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]" title="Refresh files"><RefreshCw className="w-3.5 h-3.5" /></button>
                </div>
              </div>
              <div className="max-h-[42%] overflow-y-auto border-b border-white/[0.07] p-2 space-y-0.5 text-xs">
                {files.map((node) => (
                  <div key={node.path} className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg ${selectedFile?.path === node.path ? 'bg-white/[0.09] text-[#ededef]' : 'text-[#9898a1] hover:bg-white/[0.04]'}`}>
                    <button type="button" disabled={node.type === 'directory'} onClick={() => void handleOpenFile(node)} className="flex items-center gap-1.5 min-w-0 flex-1 text-left">
                      {node.type === 'directory' ? <FolderOpen className="w-3.5 h-3.5 text-[#d96b52] shrink-0" /> : <FileText className="w-3.5 h-3.5 text-[#64646d] shrink-0" />}
                      <span className="font-mono text-[11px] truncate">{node.path}</span>
                    </button>
                    {node.type === 'file' && (
                      <div className="flex items-center gap-1 shrink-0">
                        {isScienceFileName(node.name) && (
                          <button type="button" onClick={() => handleViewInSciences(node.path)} className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 hover:bg-[#d96b52]/25 font-mono text-[9.5px] text-[#f09b87]" title="Open in Synthesizing Science">View</button>
                        )}
                        <button type="button" onClick={async () => { const res = await openScienceClient.readFileContent(activeProject, node.path); setAttachedContext((prev) => [...prev, { kind: 'file', label: node.path, body: res.content }]); }} className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] font-mono text-[9.5px] text-[#c4c4ce]">@use</button>
                      </div>
                    )}
                  </div>
                ))}
                {files.length === 0 && (
                  <div className="p-3 text-[11px] text-[#64646d]">Project workspace ready. Files generated by research sessions appear here automatically.</div>
                )}
              </div>
              <div className="flex-1 flex flex-col min-h-0 p-3">
                {loadingFile ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-[#64646d]">Loading file...</div>
                ) : selectedFile ? (
                  <div className="flex-1 flex flex-col min-h-0 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-[#ededef] truncate">{selectedFile.path}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {selectedFileArtifact && (
                          <button type="button" onClick={() => handleViewInSciences(selectedFile.path)} className="px-2 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87] font-mono text-[10px]">Synthesizing Science</button>
                        )}
                        <button type="button" onClick={() => setAttachedContext((prev) => [...prev, { kind: 'file', label: selectedFile.path, body: selectedFile.content }])} className="px-2 py-0.5 rounded bg-[#d96b52]/20 text-[#f09b87] font-mono text-[10px]">Attach to Prompt</button>
                      </div>
                    </div>
                    {selectedFileArtifact ? (
                      <div className="flex-1 overflow-y-auto"><ScienceArtifactCard artifact={selectedFileArtifact} /></div>
                    ) : (
                      <pre className="flex-1 rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-2.5 font-mono text-[11px] text-[#d4d4dc] whitespace-pre-wrap overflow-y-auto">{selectedFile.content}</pre>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-center text-xs text-[#64646d] px-4">Select a file in this project folder to inspect its contents or attach it to your session.</div>
                )}
              </div>
            </div>
          )}

          {/* TAB: RESULTS — Project files | This session | Results (source store) */}
          {rightTab === 'results' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="px-2 py-2 border-b border-white/[0.07] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto text-[11px]">
                  {([
                    ['project', 'Project files', discoveredArtifacts.length],
                    ['session', 'This session', storedArtifacts.length],
                    ['source', 'Results', catalog?.artifacts.length ?? 0],
                  ] as Array<['project' | 'session' | 'source', string, number]>).map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setResultsTab(id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition ${resultsTab === id ? 'bg-white/[0.09] text-[#ededef] font-medium' : 'text-[#7c7c85] hover:text-[#ededef] hover:bg-white/[0.04]'}`}
                    >
                      <span>{label}</span>
                      <span className={`font-mono text-[9.5px] ${resultsTab === id ? 'text-[#d96b52]' : 'text-[#64646d]'}`}>{count}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void loadResults(activeProject)}
                  className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1] shrink-0"
                  title="Refresh artifacts"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${artifactsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {artifactsLoading && resultsTab !== 'source' && (
                  <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-[#64646d]"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading artifacts…</div>
                )}

                {/* PROJECT FILES — discovered research artifacts in the workspace */}
                {resultsTab === 'project' && !artifactsLoading && (
                  <div className="space-y-1.5">
                    {discoveredArtifacts.map((a) => {
                      const name = a.name || a.path.split(/[\\/]/).pop() || a.path;
                      const isImg = /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
                      return (
                        <div key={a.path} className="rounded-lg bg-[#0d0d10] border border-white/[0.06] px-2.5 py-2 flex items-center justify-between gap-2 group">
                          <div className="min-w-0">
                            <div className="text-xs text-[#ededef] truncate">{name}</div>
                            <div className="font-mono text-[9.5px] text-[#64646d] truncate">{a.path}{a.size ? ` · ${(a.size / 1024).toFixed(1)} KB` : ''}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button type="button" onClick={() => void handleOpenFile({ name, path: a.path, type: 'file' } as OsFileNode)} className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-[#c4c4ce] inline-flex items-center gap-1"><Eye className="w-3 h-3" />Open</button>
                            {isImg && (
                              <button type="button" onClick={() => setLightbox({ title: name, url: openScienceClient.getRawFileUrl(activeProject, a.path) })} className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 hover:bg-[#d96b52]/25 text-[10px] text-[#f09b87]">Preview</button>
                            )}
                            <button type="button" onClick={() => void copyText(a.path, a.path)} className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#c4c4ce]" title="Copy path">{copiedKey === a.path ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}</button>
                          </div>
                        </div>
                      );
                    })}
                    {discoveredArtifacts.length === 0 && (
                      <div className="py-8 text-center text-xs text-[#64646d]">No research artifacts discovered in this project yet. Figures, datasets and reports produced by sessions appear here.</div>
                    )}
                  </div>
                )}

                {/* THIS SESSION — versioned artifact-store outputs */}
                {resultsTab === 'session' && !artifactsLoading && (
                  <div className="space-y-1.5">
                    {storedArtifacts.map((art) => {
                      const filename = art.current?.filename || art.kind || art.id;
                      const rawUrl = openScienceClient.getArtifactRawUrl(activeProject, art.id, art.currentVersionID);
                      const isImg = /\.(png|jpe?g|gif|webp|svg)$/i.test(filename);
                      const title = art.title || filename;
                      return (
                        <div key={art.id} className="rounded-lg bg-[#0d0d10] border border-white/[0.06] px-2.5 py-2 flex items-center justify-between gap-2 group">
                          <div className="min-w-0">
                            <div className="text-xs text-[#ededef] truncate">{title}</div>
                            <div className="font-mono text-[9.5px] text-[#64646d] truncate">{art.kind} · v{art.current?.version ?? 1} · {filename}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button type="button" onClick={() => setLightbox({ title, url: rawUrl })} className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-[#c4c4ce] inline-flex items-center gap-1"><Eye className="w-3 h-3" />Open</button>
                            {isImg && (
                              <button type="button" onClick={() => setLightbox({ title, url: rawUrl })} className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 hover:bg-[#d96b52]/25 text-[10px] text-[#f09b87]">Preview</button>
                            )}
                            <a href={rawUrl} download className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#c4c4ce]" title="Download"><Download className="w-3 h-3" /></a>
                            <button type="button" onClick={() => void copyText(art.id, rawUrl)} className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#c4c4ce]" title="Copy URL">{copiedKey === art.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}</button>
                          </div>
                        </div>
                      );
                    })}
                    {storedArtifacts.length === 0 && (
                      <div className="py-8 text-center text-xs text-[#64646d]">No versioned artifacts in this session yet. Saved figures, tables and models appear here with version history.</div>
                    )}
                  </div>
                )}

                {/* RESULTS — bundled Aegis Science Source artifacts & seed experiments */}
                {resultsTab === 'source' && (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#ededef]">Aegis Science Source — Example Artifacts</span>
                        <button type="button" onClick={() => setRightTab('files')} className="px-2 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87] text-[10px] font-medium hover:bg-[#d96b52]/25">Open in Files</button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {(catalog?.artifacts || []).map((a) => (
                          <div key={`${a.folder}/${a.filename}`} className="rounded-lg bg-[#0d0d10] border border-white/[0.06] p-2 flex flex-col gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  title: a.label,
                                  url: a.url,
                                  domain: a.domain,
                                  experimentId: a.experimentId,
                                  experimentName: a.experimentName,
                                  description: a.description,
                                  requestSummary: a.requestSummary,
                                })
                              }
                              className="flex-1 min-h-[120px] rounded border border-white/[0.05] bg-[#0b0b0e] flex items-center justify-center overflow-hidden relative group"
                            >
                              <img src={a.url} alt={a.label} className="w-full h-full object-cover" style={{ width: '100%', height: '120px' }} />
                              <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition"><span className="text-[10.5px] text-white font-medium">Open &amp; Inspect</span></div>
                            </button>
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-[10px] text-[#ededef] truncate" title={a.label}>{a.label}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button type="button" onClick={() => void copyText(`src-${a.folder}-${a.filename}`, a.url)} className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#c4c4ce]" title="Copy URL">{copiedKey === `src-${a.folder}-${a.filename}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}</button>
                                <a href={a.url} target="_blank" rel="noreferrer" className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#c4c4ce]" title="Open in new tab"><ExternalLink className="w-3 h-3" /></a>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-[#d96b52]">
                              <span className="truncate">{a.experimentName || a.domain}</span>
                              <span className="text-[#64646d] shrink-0">{a.domain}</span>
                            </div>
                            {a.description && (
                              <p className="text-[10px] text-[#8c8c96] line-clamp-2 leading-snug">{a.description}</p>
                            )}
                          </div>
                        ))}
                        {(catalog?.artifacts?.length ?? 0) === 0 && <div className="col-span-full py-8 text-center text-xs text-[#64646d]">No example artifacts found.</div>}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#ededef]">Seed Experiments</span>
                        <span className="font-mono text-[10px] text-[#64646d]">{catalog?.seeds.length ?? 0} reproducible runs</span>
                      </div>
                      <div className="grid grid-cols-1 gap-1.5">
                        {(catalog?.seeds || []).map((s) => (
                          <div key={s.id} className="p-2 rounded-lg bg-[#0d0d10] border border-white/[0.06] flex items-center justify-between gap-2 hover:bg-white/[0.03] transition group">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px] text-[#d96b52] shrink-0">{s.id.replace(/_/g, ' ').toUpperCase()}</span>
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-[#ededef] truncate">{s.name}</div>
                                <div className="text-[10px] text-[#64646d] line-clamp-1">{s.summary || s.domain}</div>
                              </div>
                            </div>
                            <button type="button" onClick={() => void importSeed(s.id)} className="px-2 py-1 rounded bg-[#d96b52]/15 hover:bg-[#d96b52]/25 text-[10px] text-[#f09b87] font-medium shrink-0 inline-flex items-center gap-1">
                              <Play className="w-2.5 h-2.5" /> Import
                            </button>
                          </div>
                        ))}
                        {catalogLoading && <div className="py-6 text-center text-xs text-[#64646d]"><Loader2 className="w-3.5 h-3.5 animate-spin inline" /> Loading seeds…</div>}
                        {!catalogLoading && (catalog?.seeds?.length ?? 0) === 0 && <div className="py-8 text-center text-xs text-[#64646d]">No seed experiments found.</div>}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {lightbox && (
                <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setLightbox(null)}>
                  <div className="relative w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#141418] border border-white/[0.12] p-4 flex flex-col gap-3 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#ededef] truncate">{lightbox.title}</span>
                          {lightbox.domain && <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87] font-mono text-[10px]">{lightbox.domain}</span>}
                        </div>
                        {lightbox.experimentName && (
                          <div className="text-[11px] text-[#8c8c96] mt-0.5">Experiment: <span className="text-[#c4c4ce] font-medium">{lightbox.experimentName}</span></div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" onClick={() => void copyText('lightbox', lightbox.url)} className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#c4c4ce] text-[11px] inline-flex items-center gap-1" title="Copy URL">
                          {copiedKey === 'lightbox' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>Copy</span>
                        </button>
                        <a href={lightbox.url} target="_blank" rel="noreferrer" className="p-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#c4c4ce]" title="Open in new tab"><ExternalLink className="w-3.5 h-3.5" /></a>
                        <button type="button" onClick={() => setLightbox(null)} className="p-1.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#c4c4ce]" title="Close"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                    <img src={lightbox.url} alt={lightbox.title} className="w-full max-h-[54vh] rounded-xl border border-white/[0.08] object-contain bg-[#0b0b0e]" />
                    <div className="rounded-xl bg-[#0d0d10] border border-white/[0.07] p-3 space-y-2 text-xs">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#d96b52]">What This Result Shows</div>
                      <p className="text-[#d4d4dc] leading-relaxed">
                        {lightbox.description || `Scientific result figure (${lightbox.title}) generated for ${lightbox.experimentName || activeProject.name || 'this project'}.`}
                      </p>
                      {lightbox.requestSummary && (
                        <p className="text-[11px] text-[#8c8c96] leading-relaxed border-t border-white/[0.05] pt-2">
                          <span className="text-[#9898a1] font-medium">Research context:</span> {lightbox.requestSummary}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const ctx = `Result artifact: ${lightbox.title}\nExperiment: ${lightbox.experimentName || 'Project Result'}\nDomain: ${lightbox.domain || 'Science'}\nDescription: ${lightbox.description || ''}\nContext: ${lightbox.requestSummary || ''}\nURL: ${lightbox.url}`;
                            setAttachedContext((prev) => [...prev, { kind: 'file', label: lightbox.title, body: ctx }]);
                            setPrompt(`Analyze and explain the scientific findings shown in "${lightbox.title}" (${lightbox.experimentName || lightbox.domain || 'result'}), including quantitative takeaways and next experimental steps.`);
                            setLightbox(null);
                            composerRef.current?.focus();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-xs font-medium transition"
                        >
                          <Cpu className="w-3.5 h-3.5" />
                          <span>Ask AI to Explain Result</span>
                        </button>
                        {lightbox.experimentId && (
                          <button
                            type="button"
                            onClick={() => {
                              const sid = lightbox.experimentId!;
                              setLightbox(null);
                              void importSeed(sid);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#ededef] text-xs transition"
                          >
                            <Play className="w-3 h-3 text-[#d96b52]" />
                            <span>Import Full Experiment</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: RESEARCH DATASETS — Live arXiv, OpenAlex & PubMed paper discovery */}
          {rightTab === 'datasets' && (
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3 overflow-y-auto">
              <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#ededef]">Research Paper Datasets</span>
                  <span className="font-mono text-[9.5px] text-[#d96b52]">OpenAlex · arXiv · PubMed</span>
                </div>
                <form onSubmit={(e) => void handleSearchPapers(e)} className="flex gap-1.5">
                  <input
                    value={paperQuery}
                    onChange={(e) => setPaperQuery(e.target.value)}
                    placeholder="Search papers, topics, DOIs..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]/50"
                  />
                  <button type="submit" disabled={paperSearching || !paperQuery.trim()} className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-1">
                    {paperSearching ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                    <span>Go</span>
                  </button>
                </form>
                <div className="flex flex-wrap gap-1">
                  {['AlphaFold2', 'EGFR osimertinib', 'KRAS G12C', 'CRISPR prime editing'].map((q) => (
                    <button key={q} type="button" onClick={() => void handleSearchPapers(undefined, q)} className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-[#c4c4ce]">
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {paperHits.map((p) => (
                  <div key={`${p.source}-${p.id}`} className="rounded-xl bg-[#0d0d10] border border-white/[0.06] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 font-mono text-[9.5px]">
                      <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87]">{p.source}</span>
                      <span className="text-[#64646d]">{p.year || '—'}{p.citations > 0 ? ` · ${p.citations.toLocaleString()} cites` : ''}</span>
                    </div>
                    <div className="text-xs font-medium text-[#ededef] leading-snug">{p.title}</div>
                    {p.authors.length > 0 && <div className="text-[10px] text-[#64646d] truncate">{p.authors.join(', ')}</div>}
                    <p className="text-[10.5px] text-[#8c8c96] line-clamp-3 leading-relaxed">{p.abstract}</p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2 text-[10px]">
                        {p.url && <a href={p.url} target="_blank" rel="noreferrer" className="text-[#9898a1] hover:text-[#ededef] inline-flex items-center gap-1"><ExternalLink className="w-3 h-3" />Open</a>}
                        {p.pdfUrl && <a href={p.pdfUrl} target="_blank" rel="noreferrer" className="text-[#f09b87] hover:underline">PDF</a>}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachedContext((prev) => [
                            ...prev,
                            { kind: 'file', label: `${p.source}: ${p.title.slice(0, 36)}`, body: `Title: ${p.title}\nSource: ${p.source} (${p.year || ''})\nAuthors: ${p.authors.join(', ')}\nURL: ${p.url}\nAbstract: ${p.abstract}` },
                          ]);
                          flash(`Attached paper "${p.title.slice(0, 42)}…" to composer.`);
                        }}
                        className="px-2 py-0.5 rounded bg-[#d96b52]/15 hover:bg-[#d96b52]/25 text-[#f09b87] text-[10px] font-medium"
                      >
                        + Attach to Session
                      </button>
                    </div>
                  </div>
                ))}
                {!paperSearching && paperHits.length === 0 && (
                  <div className="py-4 text-center text-xs text-[#64646d]">Search OpenAlex, arXiv &amp; PubMed above to fetch live research papers and attach them to your session.</div>
                )}
              </div>

              {/* bio.tools + Chai-1 / Meta ESM / AlphaFold 2 / PhysiCell Scientific Tools Registry */}
              <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#ededef]">bio.tools &amp; Foundation Models</span>
                  <span className="font-mono text-[9.5px] text-teal-400">bio.tools · Chai-1 · ESM-2 · PhysiCell</span>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void searchBioTools(bioToolsQuery);
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    value={bioToolsQuery}
                    onChange={(e) => setBioToolsQuery(e.target.value)}
                    placeholder="Search 30,000+ bio.tools (e.g. docking, RNA-seq, BLAST, folding)..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]/50"
                  />
                  <button type="submit" disabled={bioToolsLoading} className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-[#ededef] text-xs">
                    {bioToolsLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Search'}
                  </button>
                </form>
                {bioToolsNote && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 text-[10.5px] text-amber-200 leading-snug">
                    {bioToolsNote}
                  </div>
                )}
                <div className="space-y-1.5">
                  {bioTools.map((t) => (
                    <div key={t.id} className="rounded-lg bg-[#0d0d10] border border-white/[0.06] p-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-medium text-[#ededef] truncate">{t.name}</span>
                        <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-300 shrink-0">{t.category}</span>
                      </div>
                      <p className="text-[10.5px] text-[#8c8c96] line-clamp-2 leading-snug">{t.description}</p>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <a href={t.homepage} target="_blank" rel="noreferrer" className="text-[10px] text-[#9898a1] hover:text-[#ededef] inline-flex items-center gap-1">
                          <ExternalLink className="w-2.5 h-2.5" /> Open
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachedContext((prev) => [...prev, { kind: 'skill', label: t.name, body: `${t.name} (${t.category}): ${t.description} — ${t.homepage}` }]);
                            flash(`Attached ${t.name} to your session.`);
                          }}
                          className="text-[10px] text-[#f09b87] hover:underline"
                        >
                          + Use Tool
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: SYNTHESIZING SCIENCE — Chai-1 / ESMFold / AlphaFold 2 3D + ESM Report + PhysiCell Cell Lab */}
          {rightTab === 'chemistry3d' && (
            <SyntheticSciencesPanel
              project={activeProject}
              focusPath={scienceFocus}
              onFocusHandled={() => setScienceFocus(null)}
              lab={
                <>
                  <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3">
                    <Molecular3DViewport
                      mode={molMode}
                      sequence={molSequence}
                      pdbText={molPdbText}
                      externalPdbId={extPdbId}
                      externalUniprotId={extUniprotId}
                      sampleCount={molSamples}
                      onModeChange={setMolMode}
                      onSequenceChange={setMolSequence}
                      onSampleCountChange={setMolSamples}
                      onMetricsChange={setMolMetrics}
                      onRunSampling={(code) => {
                        setKernelCode(code);
                        setRightTab('compute');
                        void handleRunKernel(code);
                      }}
                    />
                  </div>

                  <ScienceAtlasReportAndCellLab
                    activeSequence={molSequence}
                    activePlddt={molMetrics.plddt}
                    activeModelName={molMetrics.model}
                    onLoadPdb={(pdbId, uniprotId) => {
                      setExtPdbId(pdbId);
                      if (uniprotId) setExtUniprotId(uniprotId);
                      setMolMode('pdb');
                    }}
                    onSendToChat={(text) => {
                      setPrompt(text);
                      composerRef.current?.focus();
                      flash('Prepared disease/cell report prompt in composer — press Enter to run.');
                    }}
                  />

                  <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#ededef]">NVIDIA BioNeMo NIM (10 Models)</span>
                      <span className="font-mono text-[9.5px] text-[#d96b52]">BYOK</span>
                    </div>
                    <select value={selectedBioAdapter} onChange={(e) => setSelectedBioAdapter(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-xs text-[#ededef]">
                      {bionemoAdapters.map((b) => (
                        <option key={b.id} value={b.id}>{b.name} — {b.category}</option>
                      ))}
                    </select>
                    <button type="button" disabled={bionemoBusy} onClick={() => void handleDispatchBioNeMo()} className="w-full py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[#ededef] font-medium">{bionemoBusy ? 'Running...' : 'Run BioNeMo Runner'}</button>
                    {bionemoOutput && (
                      <pre className="rounded-lg bg-[#0b0b0e] border border-white/[0.07] p-2 font-mono text-[10.5px] text-[#c4c4ce] whitespace-pre-wrap max-h-32 overflow-y-auto">{bionemoOutput}</pre>
                    )}
                  </div>
                </>
              }
            />
          )}

          {/* TAB: COMPUTE */}
          {rightTab === 'compute' && (
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#ededef]">Python Compute Kernel (:4325)</span>
                <button type="button" disabled={kernelRunning} onClick={() => void handleRunKernel()} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-xs font-medium"><Play className="w-3 h-3" /><span>{kernelRunning ? 'Running...' : 'Run'}</span></button>
              </div>
              <div className="flex flex-wrap gap-1">{KERNEL_PRESETS.map((p) => (
                <button key={p.label} type="button" onClick={() => setKernelCode(p.code)} className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10.5px] text-[#c4c4ce]">{p.label}</button>
              ))}</div>
              <textarea rows={9} value={kernelCode} onChange={(e) => setKernelCode(e.target.value)} className="w-full rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-2.5 font-mono text-[11.5px] text-[#ededef] focus:outline-none" />
              <pre className="flex-1 rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-2.5 font-mono text-[11px] text-[#d4d4dc] whitespace-pre-wrap overflow-y-auto">{kernelOut || 'Kernel stdout/stderr output will appear here.'}</pre>
            </div>
          )}

          {/* TAB: AUTORESEARCH */}
          {rightTab === 'autoresearch' && (
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3 overflow-y-auto">
              <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#ededef]">Iterative Hill-Climbing Studies</span>
                  <button
                    type="button"
                    onClick={() => { setAgentMode('research'); setPrompt('Run an iterative hill-climbing study: define a hypothesis and a metric, propose one change at a time, evaluate, keep the best result, and repeat. Report each iteration with before/after metrics and a final summary figure.'); setRightTab('files'); flash('Study prompt ready in the composer — press Enter to start.'); }}
                    className="px-2 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87] text-[10px] font-medium hover:bg-[#d96b52]/25"
                  >
                    New Study
                  </button>
                </div>
                <div className="p-3 text-center text-[11px] text-[#64646d]">Configure hypothesis/metric targets and let Aegis Science iterate against bundled seed experiments.</div>
              </div>

              <div className="rounded-xl bg-[#141418] border border-white/[0.075] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#ededef]">Seed Experiment Runner</span>
                  <span className="font-mono text-[10px] text-[#64646d]">{(catalog?.seeds?.length ?? 0) || 6} reproducible</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {((catalog?.seeds?.length ?? 0) > 0
                    ? catalog!.seeds.map((s) => ({ id: s.id, name: s.name, domain: s.domain }))
                    : [
                        { id: 'bio_drift', name: 'Bio Drift', domain: 'Biology' },
                        { id: 'chem_titration', name: 'Chem Titration', domain: 'Chemistry' },
                        { id: 'clin_km', name: 'Clin KM', domain: 'Clinical' },
                        { id: 'math_ulam', name: 'Ulam Spiral', domain: 'Mathematics' },
                        { id: 'eng_beam', name: 'Beam Deflection', domain: 'Engineering' },
                        { id: 'soc_schelling_small', name: 'Schelling Segregation', domain: 'Social Science' },
                      ]
                  ).map((s) => (
                    <button key={s.id} type="button" onClick={() => void importSeed(s.id)} className="w-full p-2.5 rounded-lg bg-[#0d0d10] border border-white/[0.06] hover:bg-white/[0.04] text-left transition flex items-center justify-between group">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] text-[#d96b52] shrink-0">{s.id.replace(/_/g, ' ').toUpperCase()}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#ededef] truncate">{s.name}</div>
                          <div className="text-[10px] text-[#64646d]">{s.domain}</div>
                        </div>
                      </div>
                      <span className="text-[10px] text-[#d96b52] opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 shrink-0"><Play className="w-2.5 h-2.5" />Run</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB: TERMINAL — project shell (OpenScience inspector parity) */}
          {rightTab === 'terminal' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between gap-2">
                <span className="font-mono text-[10.5px] text-[#9898a1] truncate" title={terminalCwd || activeProject.worktree}>{terminalCwd || activeProject.worktree}</span>
                <button type="button" onClick={() => setTerminalLines([])} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1] shrink-0" title="Clear terminal"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] space-y-1.5 leading-relaxed">
                {terminalLines.length === 0 && (
                  <div className="text-[#64646d]">Project terminal ready. Commands run in <span className="text-[#c4c4ce]">{activeProject.worktree}</span>.</div>
                )}
                {terminalLines.map((line) => (
                  <div key={line.id} className="whitespace-pre-wrap break-words">
                    {line.kind === 'command' && <span className="text-[#d96b52]">$ {line.text}</span>}
                    {line.kind === 'stdout' && <span className="text-[#d4d4dc]">{line.text}</span>}
                    {line.kind === 'stderr' && <span className="text-rose-300">{line.text}</span>}
                    {line.kind === 'meta' && <span className="text-[#64646d]">{line.text}</span>}
                  </div>
                ))}
                {terminalBusy && <div className="text-[#9898a1] inline-flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> running…</div>}
                <div ref={terminalEndRef} />
              </div>
              <div className="px-3 py-2 border-t border-white/[0.07] flex items-center gap-2">
                <span className="font-mono text-[11px] text-[#d96b52]">$</span>
                <input
                  value={terminalInput}
                  onChange={(e) => setTerminalInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleRunTerminal(); } }}
                  placeholder="Get-ChildItem   ·   python analysis.py   ·   git status"
                  className="flex-1 bg-transparent font-mono text-[11.5px] text-[#ededef] placeholder-[#64646d] focus:outline-none"
                />
                <button type="button" disabled={terminalBusy || !terminalInput.trim()} onClick={() => void handleRunTerminal()} className="p-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] disabled:opacity-40 text-white shrink-0" title="Run"><Play className="w-3 h-3" /></button>
              </div>
            </div>
          )}

          {/* TAB: TRACE — the active session's part timeline (OpenScience inspector parity) */}
          {rightTab === 'trace' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#64646d]">Session Trace</span>
                <span className="font-mono text-[10px] text-[#9898a1]">{messages.length} msg · {messages.reduce((n, m) => n + m.parts.length, 0)} parts</span>
              </div>
              {messages.length === 0 && (
                <div className="p-3 text-[11px] text-[#64646d]">No trace yet. Send a prompt to populate the reasoning, tool, and patch timeline.</div>
              )}
              {messages.flatMap((entry) =>
                entry.parts.map((part, idx) => {
                  const key = `${entry.info.id}-${part.id || part.callID || idx}`;
                  const kind = part.type;
                  const isTool = kind === 'tool';
                  const st = part.state?.status;
                  return (
                    <div key={key} className="rounded-lg bg-[#0d0d10] border border-white/[0.06] px-2.5 py-2 space-y-1">
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span className={`w-1.5 h-1.5 rounded-full ${entry.info.role === 'user' ? 'bg-[#d96b52]' : isTool ? (st === 'error' ? 'bg-rose-400' : st === 'running' || st === 'pending' ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400') : kind === 'reasoning' ? 'bg-[#f09b87]' : 'bg-[#64646d]'}`} />
                        <span className="text-[#9898a1] uppercase tracking-wide">{kind}</span>
                        <span className="text-[#64646d]">{entry.info.role}</span>
                        {isTool && part.tool && <span className="text-[#ededef]">{part.tool}</span>}
                      </div>
                      {(part.text || part.state?.title) && (
                        <p className="text-[11px] text-[#8c8c96] whitespace-pre-wrap line-clamp-4">{String(part.text || part.state?.title).slice(0, 600)}</p>
                      )}
                    </div>
                  );
                }),
              )}
            </div>
          )}
        </aside>
        </>
      )}

      {/* SPACIOUS FULL-WIDTH CUSTOMIZE / SETTINGS OVERLAY (Zero cramped sidebar!) */}
      {showInlineCustomize && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-5" onClick={() => setShowInlineCustomize(false)}>
          <div className="w-full max-w-5xl h-[86vh] rounded-2xl bg-[var(--ages-canvas)] border border-[var(--ages-hairline-strong)] shadow-2xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3 border-b border-[var(--ages-hairline)] flex items-center justify-between gap-3 bg-[var(--ages-rail)] shrink-0">
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="w-4 h-4 text-[var(--ages-accent)]" />
                <span className="text-sm font-semibold text-[var(--ages-ink)]">Customize Aegis Science</span>
                <span className="font-mono text-[10px] text-[var(--ages-muted)]">MCPs · AlphaFold 2 · ESMFold · Skills · Compute · Models</span>
              </div>
              <button type="button" onClick={() => setShowInlineCustomize(false)} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-[#ededef]" title="Close Customize">
                <X className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <AegisScienceSettingsPanels defaultPanel="connectors" />
            </div>
          </div>
        </div>
      )}

      {/* REAL CTRL+K SEARCH MODAL (Files, Sessions, Skills & Research Papers) */}
      {showSearchModal && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-start justify-center pt-[10vh] p-4" onClick={() => setShowSearchModal(false)}>
          <div className="w-full max-w-2xl rounded-2xl bg-[var(--ages-surface)] border border-[var(--ages-hairline-strong)] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-[var(--ages-hairline)] flex items-center gap-2.5">
              <Search className="w-4 h-4 text-[var(--ages-accent)] shrink-0" />
              <input
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearchQuery.trim()) {
                    setPaperQuery(globalSearchQuery.trim());
                    setRightTab('datasets');
                    setRightPaneOpen(true);
                    setShowSearchModal(false);
                    void handleSearchPapers(undefined, globalSearchQuery.trim());
                  }
                }}
                placeholder="Search project files, sessions, skills, or press Enter to search arXiv / OpenAlex papers..."
                className="flex-1 bg-transparent text-sm text-[var(--ages-ink)] placeholder-[var(--ages-muted)] focus:outline-none"
                autoFocus
              />
              <button type="button" onClick={() => setShowSearchModal(false)} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]"><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-3 space-y-3 text-xs">
              {(() => {
                const q = globalSearchQuery.trim().toLowerCase();
                const matchedFiles = files.filter((f) => f.type === 'file' && (!q || f.path.toLowerCase().includes(q))).slice(0, 8);
                const matchedSessions = sessions.filter((s) => !q || (s.title || '').toLowerCase().includes(q)).slice(0, 6);
                const matchedSkills = skills.filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q)).slice(0, 8);
                return (
                  <>
                    {q && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaperQuery(globalSearchQuery.trim());
                          setRightTab('datasets');
                          setRightPaneOpen(true);
                          setShowSearchModal(false);
                          void handleSearchPapers(undefined, globalSearchQuery.trim());
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-[#d96b52]/15 hover:bg-[#d96b52]/25 border border-[#d96b52]/35 text-left flex items-center justify-between text-[#f09b87]"
                      >
                        <span>Search OpenAlex, arXiv &amp; PubMed for “{globalSearchQuery.trim()}”</span>
                        <span className="font-mono text-[10px]">Enter ↵</span>
                      </button>
                    )}
                    <div>
                      <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Project Files ({matchedFiles.length})</div>
                      {matchedFiles.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => { setShowSearchModal(false); setRightPaneOpen(true); void handleOpenFile(f); }}
                          className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] text-left flex items-center gap-2 text-[#ededef]"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
                          <span className="font-mono text-[11px] truncate">{f.path}</span>
                        </button>
                      ))}
                      {matchedFiles.length === 0 && <div className="px-2.5 py-1 text-[11px] text-[#64646d]">No matching files.</div>}
                    </div>
                    <div>
                      <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Sessions ({matchedSessions.length})</div>
                      {matchedSessions.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={async () => {
                            setShowSearchModal(false);
                            setActiveSession(s);
                            const msgs = await openScienceClient.listMessages(activeProject, s.id).catch(() => []);
                            setMessages(msgs);
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] text-left flex items-center gap-2 text-[#ededef]"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
                          <span className="truncate">{s.title || 'Research Session'}</span>
                        </button>
                      ))}
                    </div>
                    <div>
                      <div className="px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[#64646d]">Skills ({matchedSkills.length})</div>
                      {matchedSkills.map((sk) => (
                        <button
                          key={sk.id}
                          type="button"
                          onClick={() => { setShowSearchModal(false); void attachSkillToPrompt(sk); }}
                          className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] text-left flex items-center justify-between gap-2 text-[#ededef]"
                        >
                          <span className="truncate">{sk.name}</span>
                          <span className="font-mono text-[9.5px] text-[#64646d]">{sk.category}</span>
                        </button>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

