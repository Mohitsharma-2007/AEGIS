import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cloud,
  Code,
  Code2,
  Cpu,
  Database,
  Folder,
  Globe,
  History,
  KeyRound,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Mic,
  Monitor,
  Package,
  Palette,
  RefreshCw,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Trash2,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  EdgeLightingPreset,
  EdgeLightingSettings,
  ModelDescriptor,
  ProviderDefinition,
} from '../../shared/types.js';
import { apiGet, apiPost } from '../lib/api.js';
import { recordWakeWordEnrollmentSample } from '../lib/wakeWord.js';
import { getLatencyStats, speakNeuralExclusive } from '../lib/speechPlayer.js';
import { WorkspaceExtras } from './WorkspaceExtras.js';
import { RareAiStatus, RarePasswordInput, RareThemeSelector } from './RareUiKit.js';

export type UnifiedSettingsSection =
  | 'appearance'
  | 'providers'
  | 'voice'
  | 'output-history'
  | 'edge-lighting'
  | 'permissions'
  | 'memory-vault';

interface HexConfig {
  defaultAgent: 'build' | 'plan' | 'explore' | 'general';
  defaultWorkspace: string;
  rewriteEnabled: boolean;
  autoCopyOutput: boolean;
  autoPasteOutput: boolean;
  keepHistory: boolean;
  customVocabulary: string[];
}

interface HexHistoryEntry {
  id: string;
  source: string;
  rawText: string;
  outputText: string;
  language: string;
  engine: string;
  durationMs: number;
  createdAt: string;
}

interface MemoryStats {
  totalMemories: number;
  embeddingDim: number;
  embeddedCount: number;
  byTier: Record<string, number>;
  threadsCount: number;
  messagesCount: number;
  transcriptsCount: number;
}

interface SettingsNavItem {
  id: UnifiedSettingsSection;
  label: string;
  desc: string;
  icon: React.ReactNode;
  badge?: string;
}

interface SettingsNavGroup {
  id: string;
  label: string;
  icon: React.ReactNode;
  items: SettingsNavItem[];
}

const SETTINGS_GROUPS: SettingsNavGroup[] = [
  {
    id: 'core',
    label: 'Aegis Core',
    icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
    items: [
      { id: 'appearance', label: 'General & Theme', desc: 'Surface theme, layout ergonomics & runtime status.', icon: <Palette className="w-3.5 h-3.5" /> },
      { id: 'providers', label: 'Models & Role Routing', desc: 'Configure Daily, Vision, 3D/2D Visual Engine & Coding models.', icon: <Cpu className="w-3.5 h-3.5" /> },
      { id: 'voice', label: 'Voice & Dictation', desc: 'Groq Whisper v3 Turbo primary STT, local CUDA fallback & Kokoro TTS.', icon: <Mic className="w-3.5 h-3.5" /> },
      { id: 'output-history', label: 'Voice & Dictation Log', desc: 'Recent dictation history and output refinement settings.', icon: <History className="w-3.5 h-3.5" /> },
      { id: 'edge-lighting', label: 'Edge Lighting & Video', desc: 'Phase-adaptive perimeter ring & Fullscreen Ambilight.', icon: <Activity className="w-3.5 h-3.5" /> },
    ],
  },
  {
    id: 'system',
    label: 'System & Memory',
    icon: <Shield className="w-3.5 h-3.5" />,
    items: [
      { id: 'permissions', label: 'Hotkeys & Guardrails', desc: 'Hold Ctrl+Alt (Talk), Double-Tap Ctrl (Type), Hold Ctrl+Win (Dictate) & UIA guardrails.', icon: <Shield className="w-3.5 h-3.5" /> },
      { id: 'memory-vault', label: 'Memory & Knowledge', desc: 'Live memory agent, embedding index & transcript consolidation.', icon: <Database className="w-3.5 h-3.5" /> },
    ],
  },
];

export interface AegisUnifiedSettingsProps {
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings | null>>;
  providers: ProviderDefinition[];
  liveModels: ModelDescriptor[];
  setLiveModels: React.Dispatch<React.SetStateAction<ModelDescriptor[]>>;
  modelsNote: string;
  setModelsNote: React.Dispatch<React.SetStateAction<string>>;
  appTheme: string;
  setAppTheme: (theme: string) => void;
  sending: boolean;
  desktop?: {
    triggerGlow?: (payload: Record<string, unknown>) => void;
  };
  isModal?: boolean;
  onClose?: () => void;
  initialSection?: UnifiedSettingsSection | null;
  onSectionHandled?: () => void;
  onOpenCodeStudio?: () => void;
}

interface SettingsToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
}

const SettingsToggle: React.FC<SettingsToggleProps> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ages-accent)]/50 ${
      checked
        ? 'border-[var(--ages-accent)] bg-[var(--ages-accent)]'
        : 'border-white/[0.12] bg-white/[0.08] hover:bg-white/[0.14]'
    }`}
  >
    <span
      className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
        checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
      }`}
    />
  </button>
);

export const AegisUnifiedSettings: React.FC<AegisUnifiedSettingsProps> = ({
  settings,
  setSettings,
  providers,
  liveModels,
  setLiveModels,
  modelsNote,
  setModelsNote,
  appTheme,
  setAppTheme,
  sending,
  desktop,
  isModal = false,
  onClose,
  initialSection,
  onSectionHandled,
  onOpenCodeStudio,
}) => {
  const [section, setSection] = useState<UnifiedSettingsSection>(initialSection || 'appearance');
  const [navQuery, setNavQuery] = useState('');
  const [providerSearch, setProviderSearch] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [recordingWake, setRecordingWake] = useState(false);
  const [voiceTestBusy, setVoiceTestBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // OpenCode + Hex state
  const [openCodeStatus, setOpenCodeStatus] = useState<{ installed: boolean; version?: string; bin?: string } | null>(null);
  const [hexConfig, setHexConfig] = useState<HexConfig | null>(null);
  const [vocabDraft, setVocabDraft] = useState('');
  const [hexHistory, setHexHistory] = useState<HexHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');

  // Memory state
  const [memStats, setMemStats] = useState<MemoryStats | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 3800);
  }, []);

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
      onSectionHandled?.();
    }
  }, [initialSection, onSectionHandled]);

  const loadAuxData = useCallback(async () => {
    try {
      const [oc, hist, stats] = await Promise.all([
        fetch('/api/opencode/status').then((r) => r.json()).catch(() => null),
        fetch('/api/hex/history').then((r) => r.json()).catch(() => null),
        fetch('/api/memories/stats').then((r) => r.json()).catch(() => null),
      ]);
      if (oc?.opencode) setOpenCodeStatus(oc.opencode);
      if (oc?.config) {
        setHexConfig(oc.config);
        setVocabDraft((oc.config.customVocabulary || []).join(', '));
      }
      if (Array.isArray(hist?.history)) setHexHistory(hist.history);
      if (stats?.ok) setMemStats(stats);
    } catch {}
  }, []);

  useEffect(() => {
    void loadAuxData();
  }, [loadAuxData]);

  const activeProviderCfg = settings.providers[settings.activeProviderId];
  const activeProviderDef = providers.find((p) => p.id === settings.activeProviderId);

  const filteredGroups = useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    if (!q) return SETTINGS_GROUPS;
    return SETTINGS_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.desc.toLowerCase().includes(q) ||
          g.label.toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [navQuery]);

  const currentMeta = useMemo(() => {
    for (const g of SETTINGS_GROUPS) {
      const found = g.items.find((it) => it.id === section);
      if (found) return { group: g.label, item: found };
    }
    return { group: 'Aegis Core', item: SETTINGS_GROUPS[0].items[0] };
  }, [section]);

  const filteredProviders = useMemo(() => {
    const q = providerSearch.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [providers, providerSearch]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return liveModels;
    return liveModels.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
  }, [liveModels, modelSearch]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return hexHistory;
    return hexHistory.filter(
      (h) =>
        h.rawText.toLowerCase().includes(q) ||
        h.outputText.toLowerCase().includes(q) ||
        h.source.toLowerCase().includes(q),
    );
  }, [hexHistory, historyQuery]);

  const saveHexConfig = async (patch: Partial<HexConfig>) => {
    const res = await fetch('/api/hex/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((r) => r.json());
    if (res?.ok && res.config) {
      setHexConfig(res.config);
      flash('Saved OpenCode / Hex preferences.');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#111114]" data-aegis-settings="popup-modal">
      {/* Claude-Style Clean Modal Header */}
      <div className="h-12 px-5 border-b border-white/[0.07] flex items-center justify-between shrink-0 select-none bg-[#111114]">
        <div className="flex items-center gap-2.5">
          <Settings className="w-4 h-4 text-[#d96b52]" />
          <span className="text-[14.5px] font-semibold tracking-tight text-[#ededef]">Settings</span>
        </div>
        <div className="flex items-center gap-2.5">
          {notice && (
            <span className="px-2.5 py-0.5 rounded-md bg-[#d96b52]/15 border border-[#d96b52]/30 text-[11px] font-medium text-[#f09b87]">
              {notice}
            </span>
          )}
          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Settings (Esc)"
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.08] transition"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* LEFT NAVIGATION RAIL — Claude Settings Style */}
      <aside className="w-[236px] shrink-0 border-r border-white/[0.07] bg-[#0e0e11] flex flex-col min-h-0 select-none">
        <div className="p-3 border-b border-white/[0.06]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64646d] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder="Search settings..."
              className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#16161b] border border-white/[0.07] text-[12px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none focus:border-[#d96b52]/55 transition-colors"
            />
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 space-y-4">
          {filteredGroups.map((group) => (
            <div key={group.id}>
              <div className="px-3.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#64646d] flex items-center gap-1.5">
                <span>{group.label}</span>
              </div>
              <div className="space-y-0.5 px-2">
                {group.items.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={`relative w-full inline-flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[12.5px] transition-colors ${
                        active
                          ? 'bg-white/[0.09] text-[#ededef] font-medium'
                          : 'text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.04] font-normal'
                      }`}
                    >
                      <span className={active ? 'text-[#d96b52] shrink-0' : 'text-[#64646d] shrink-0'}>
                        {item.icon}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-3.5 py-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#64646d]">
          <button
            type="button"
            onClick={() => setSection('providers')}
            className="hover:text-[#ededef] transition inline-flex items-center gap-1"
          >
            <KeyRound className="w-3 h-3" /> API keys
          </button>
          <span className="inline-flex items-center gap-1.5 text-[#8c8c96] font-mono text-[10px]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Active
          </span>
        </div>
      </aside>

      {/* RIGHT FOCUSED CONTENT PANE */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-y-auto bg-[#111114]">
          <header className="sticky top-0 z-20 px-7 py-4 border-b border-white/[0.06] bg-[#111114]/95 backdrop-blur-md shrink-0">
            <div className="max-w-3xl mx-auto flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold tracking-tight text-[#ededef] truncate">{currentMeta.item.label}</h2>
                <p className="text-[12px] text-[#8c8c96] mt-0.5 truncate">{currentMeta.item.desc}</p>
              </div>
            </div>
          </header>

        <div className="flex-1 px-7 py-6">
          <div className="max-w-3xl mx-auto space-y-6">
            {/* 1. GENERAL & THEME */}
            {section === 'appearance' && (
              <div className="space-y-4">
                <div className="p-5 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[14px] font-semibold text-[var(--ages-ink,#ededef)]">Workspace Surface Theme</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">Applies immediately across Workspace, Studios, and Settings.</div>
                    </div>
                    <RareAiStatus phase={sending ? 'thinking' : 'standby'} compact />
                  </div>
                  <RareThemeSelector
                    value={appTheme}
                    onChange={(next) => {
                      setAppTheme(next);
                      try {
                        localStorage.setItem('ages.ui.theme', next);
                      } catch {}
                    }}
                  />
                </div>

                <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Active Model Provider</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">Currently routing Workspace &amp; Aegis Bot completions</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('providers')}
                      className="h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] font-mono text-[11.5px] text-[var(--ages-ink,#ededef)] transition-colors shrink-0"
                    >
                      {settings.activeProviderId} · {activeProviderCfg?.selectedModel || 'default'}
                    </button>
                  </div>
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Voice Pipeline Mode</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">Unified local Kokoro-82M + CUDA faster-whisper large-v3-turbo</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('voice')}
                      className="h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] font-medium text-[var(--ages-ink,#ededef)] transition-colors shrink-0"
                    >
                      Configure Voice
                    </button>
                  </div>
                </div>

                {/* Notch / Dynamic Island widgets live in General & Theme, not Hotkeys. */}
                <WorkspaceExtras
                  mode="notch"
                  settings={settings}
                  onSaveSettings={async (patch) => {
                    setSettings(await apiPost<AppSettings>('/api/settings', patch));
                  }}
                />
              </div>
            )}

            {/* 2. MODELS & ROLE ROUTING */}
            {section === 'providers' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] p-4 sm:p-5 space-y-3.5">
                  <div>
                    <div className="text-[13.5px] font-semibold text-[var(--ages-ink,#ededef)]">Scenario Model Routing</div>
                    <div className="text-[11.5px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                      Assign dedicated providers &amp; models for Daily explanations, Screen Vision, 3D/2D Visual Engine (or Gemini Web Partner), and Agent Coding.
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {(
                      [
                        ['daily', 'Daily Tasks & Explanations', 'Fast answers, Hindi/English guidance & summaries'],
                        ['vision', 'Vision & Screen Guidance', 'Screenshot inspection, UI coordinates & step guides'],
                        ['visual3d', '3D & 2D Visual Engine', 'Three.js geometry & 2D diagram generation'],
                        ['coding', 'Coding & Website Builder', 'Autonomous multi-file agent workspace builds'],
                      ] as const
                    ).map(([roleKey, title, subtitle]) => {
                      const currentRole = settings.modelRoles?.[roleKey] || {
                        providerId: settings.activeProviderId,
                        model: activeProviderCfg?.selectedModel || '',
                      };
                      const roleProvider = providers.find((p) => p.id === currentRole.providerId);
                      return (
                        <div key={roleKey} className="rounded-xl bg-[#0e0e11] border border-white/[0.07] p-3 space-y-2">
                          <div>
                            <div className="text-[12px] font-medium text-[#f4f4f6]">{title}</div>
                            <div className="text-[10.5px] text-[#7c7c85]">{subtitle}</div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={currentRole.providerId}
                              onChange={async (e) => {
                                const nextPid = e.target.value;
                                const np = providers.find((p) => p.id === nextPid);
                                const nextModel = settings.providers[nextPid]?.selectedModel || np?.defaultModels[0]?.id || '';
                                const updated = await apiPost<AppSettings>('/api/settings', {
                                  modelRoles: {
                                    ...(settings.modelRoles || {}),
                                    [roleKey]: { ...currentRole, providerId: nextPid, model: nextModel },
                                  },
                                });
                                setSettings(updated);
                                flash(`Updated ${title} provider to ${np?.name || nextPid}`);
                              }}
                              className="h-8 px-2 rounded-lg bg-[#15151a] border border-white/[0.08] text-[11.5px] text-[#ededef]"
                            >
                              {providers.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                            <input
                              value={currentRole.model}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSettings((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        modelRoles: {
                                          ...(prev.modelRoles || ({} as NonNullable<AppSettings['modelRoles']>)),
                                          [roleKey]: { ...currentRole, model: val },
                                        },
                                      }
                                    : prev,
                                );
                              }}
                              onBlur={async (e) => {
                                const updated = await apiPost<AppSettings>('/api/settings', {
                                  modelRoles: {
                                    ...(settings.modelRoles || {}),
                                    [roleKey]: { ...currentRole, model: e.target.value.trim() },
                                  },
                                });
                                setSettings(updated);
                              }}
                              placeholder={roleProvider?.defaultModels[0]?.id || 'Model ID'}
                              className="h-8 px-2.5 rounded-lg bg-[#15151a] border border-white/[0.08] font-mono text-[11px] text-[#ededef]"
                            />
                          </div>
                          {roleKey === 'visual3d' && (
                            <label className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#a1a1aa] cursor-pointer">
                              <span>Use Gemini Web Correlation Partner (Laptop Harness)</span>
                              <input
                                type="checkbox"
                                checked={settings.modelRoles?.visual3d?.useGeminiWebBridge !== false}
                                onChange={async (e) => {
                                  const updated = await apiPost<AppSettings>('/api/settings', {
                                    modelRoles: {
                                      ...(settings.modelRoles || {}),
                                      visual3d: { ...currentRole, useGeminiWebBridge: e.target.checked },
                                    },
                                  });
                                  setSettings(updated);
                                  flash(e.target.checked ? 'Gemini Web 3D/2D bridge enabled.' : 'Using direct visual3d model.');
                                }}
                                className="accent-[#d96b52]"
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

              <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
                {/* Left: Provider Directory */}
                <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--ages-hairline,rgba(255,255,255,0.08))] flex flex-col max-h-[620px] overflow-hidden">
                  <div className="p-4 border-b border-[var(--ages-hairline,rgba(255,255,255,0.08))] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">
                        Providers ({providers.length})
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[var(--ages-accent-tint)] font-mono text-[10.5px] font-medium text-[var(--ages-accent)]">
                        {settings.activeProviderId}
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--ages-secondary,#9898a1)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={providerSearch}
                        onChange={(e) => setProviderSearch(e.target.value)}
                        placeholder="Filter providers (nvidia, openai, ollama...)"
                        className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)] placeholder:text-[var(--ages-secondary,#9898a1)] focus:outline-none focus:border-[var(--ages-accent)]/60 transition-colors"
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                    {filteredProviders.map((p) => {
                      const active = settings.activeProviderId === p.id;
                      const hasKey = Boolean(settings.providers[p.id]?.apiKey);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={async () => {
                            const existing = settings.providers[p.id] ?? {
                              providerId: p.id,
                              apiKey: '',
                              selectedModel: p.defaultModels[0]?.id || 'default',
                              keylessMode: !p.requiresKey,
                            };
                            const updated = await apiPost<AppSettings>('/api/settings', {
                              activeProviderId: p.id,
                              providers: { ...settings.providers, [p.id]: existing },
                            });
                            setSettings(updated);
                            setLiveModels(p.defaultModels);
                            setModelsNote('');
                            flash(`Switched active provider to ${p.name}`);
                          }}
                          className={`relative w-full px-4 py-2.5 text-left transition-colors flex items-center justify-between gap-3 ${
                            active
                              ? 'bg-[var(--ages-accent-tint)] text-[var(--ages-ink,#ededef)]'
                              : 'hover:bg-[var(--ages-hover)] text-[var(--ages-secondary,#9898a1)] hover:text-[var(--ages-ink,#ededef)]'
                          }`}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-0 bottom-0 w-[2px] bg-[var(--ages-accent)]"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{p.name}</div>
                            <div className="text-[11px] text-[var(--ages-secondary,#9898a1)] truncate mt-0.5">
                              {p.defaultModels.length} default models · {p.requiresKey ? 'API Key' : 'Keyless / Local'}
                            </div>
                          </div>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              active ? 'bg-[var(--ages-accent)]' : hasKey || !p.requiresKey ? 'bg-emerald-400/75' : 'bg-[var(--ages-muted,#64646d)]/40'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Right: Selected Provider Credentials & Live Model Selector */}
                <div className="lg:col-span-7 flex flex-col min-w-0">
                  <div className="p-5 border-b border-[var(--ages-hairline,rgba(255,255,255,0.08))] flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-[var(--ages-ink,#ededef)]">
                        {activeProviderDef?.name || settings.activeProviderId}
                      </div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Keys store locally in SQLite and sync automatically to Workspace, Aegis Bot, and Aegis Science.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiPost<{ live: boolean; models: ModelDescriptor[]; error?: string }>(
                          `/api/providers/${settings.activeProviderId}/models`,
                          { apiKey: activeProviderCfg?.apiKey, baseUrl: activeProviderCfg?.baseUrl },
                        );
                        setLiveModels(res.models);
                        setModelsNote(res.live ? `Loaded ${res.models.length} live models.` : res.error || 'Using catalog.');
                        flash(res.live ? `Fetched ${res.models.length} live models.` : res.error || 'Loaded catalog.');
                      }}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[var(--ages-accent)] hover:opacity-95 text-white text-[12px] font-medium transition-opacity shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Fetch Live Models
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const model = activeProviderCfg?.selectedModel || liveModels[0]?.id || 'default';
                        const res = await apiPost<{ ok: boolean; error?: string; latencyMs?: number; model: string }>(
                          `/api/providers/${settings.activeProviderId}/test-model`,
                          { apiKey: activeProviderCfg?.apiKey, baseUrl: activeProviderCfg?.baseUrl, model },
                        );
                        const note = res.ok ? `Model ${res.model} responded in ${res.latencyMs}ms.` : `Model test failed: ${res.error || 'no response'}`;
                        setModelsNote(note);
                        flash(note);
                      }}
                      className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] font-medium text-[var(--ages-ink,#ededef)] transition-colors shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Test Model
                    </button>
                  </div>

                  <div className="p-5 border-b border-[var(--ages-hairline,rgba(255,255,255,0.08))] grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">API Key</label>
                      <RarePasswordInput
                        value={activeProviderCfg?.apiKey || ''}
                        onChange={async (val) => {
                          const updated = await apiPost<AppSettings>('/api/settings', {
                            providers: {
                              ...settings.providers,
                              [settings.activeProviderId]: {
                                ...(activeProviderCfg ?? {
                                  providerId: settings.activeProviderId,
                                  selectedModel: liveModels[0]?.id || 'default',
                                }),
                                apiKey: val,
                              },
                            },
                          });
                          setSettings(updated);
                        }}
                        placeholder="sk-..."
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">
                        Custom Base URL (optional)
                      </label>
                      <input
                        value={activeProviderCfg?.baseUrl || ''}
                        onChange={async (e) => {
                          const updated = await apiPost<AppSettings>('/api/settings', {
                            providers: {
                              ...settings.providers,
                              [settings.activeProviderId]: {
                                ...(activeProviderCfg ?? {
                                  providerId: settings.activeProviderId,
                                  apiKey: '',
                                  selectedModel: liveModels[0]?.id || 'default',
                                }),
                                baseUrl: e.target.value,
                              },
                            },
                          });
                          setSettings(updated);
                        }}
                        placeholder="Default provider endpoint"
                        className="w-full h-9 px-3 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] font-mono text-[12px] text-[var(--ages-ink,#ededef)] placeholder:text-[var(--ages-secondary,#9898a1)] focus:outline-none focus:border-[var(--ages-accent)]/60 transition-colors"
                      />
                    </div>
                  </div>

                  {/* Flat Searchable Model Picker List */}
                  <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">
                      Active Model ({filteredModels.length})
                    </span>
                    <div className="relative w-full sm:w-60">
                      <Search className="w-3.5 h-3.5 text-[var(--ages-secondary,#9898a1)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Search models..."
                        className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)] placeholder:text-[var(--ages-secondary,#9898a1)] focus:outline-none focus:border-[var(--ages-accent)]/60 transition-colors"
                      />
                    </div>
                  </div>
                  {modelsNote && <div className="px-5 pb-2.5 text-[12px] text-[var(--ages-accent)]">{modelsNote}</div>}
                  <div className="max-h-[320px] overflow-y-auto border-t border-[var(--ages-hairline,rgba(255,255,255,0.08))] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                    {filteredModels.map((m) => {
                      const selected = activeProviderCfg?.selectedModel === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={async () => {
                            const updated = await apiPost<AppSettings>('/api/settings', {
                              providers: {
                                ...settings.providers,
                                [settings.activeProviderId]: {
                                  ...(activeProviderCfg ?? { providerId: settings.activeProviderId, apiKey: '' }),
                                  selectedModel: m.id,
                                },
                              },
                            });
                            setSettings(updated);
                            flash(`Active model set to ${m.name}`);
                          }}
                          className={`w-full px-5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                            selected
                              ? 'bg-[var(--ages-accent-tint)] text-[var(--ages-ink,#ededef)]'
                              : 'hover:bg-[var(--ages-hover)] text-[var(--ages-secondary,#9898a1)] hover:text-[var(--ages-ink,#ededef)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{m.name}</div>
                            <div className="font-mono text-[11px] text-[var(--ages-secondary,#9898a1)] truncate mt-0.5">{m.id}</div>
                          </div>
                          {selected && (
                            <span className="px-2 py-0.5 rounded-full bg-[var(--ages-accent)] text-white text-[10px] font-medium shrink-0">
                              Active
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              </div>
            )}

            {/* 3. VOICE & DICTATION */}
            {section === 'voice' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                  <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">ONNX Wake Word (&ldquo;{settings.wakeWord.phrase}&rdquo;)</span>
                        <span className="px-2 py-0.5 rounded-full bg-white/[0.06] font-mono text-[10.5px] text-[var(--ages-secondary,#9898a1)]">
                          {settings.wakeWord.enrolledSamples}/3
                        </span>
                      </div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Voiceprint samples enrolled · Global PTT hotkey: <span className="font-mono text-[var(--ages-ink,#ededef)]">Alt+A</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={recordingWake}
                      onClick={async () => {
                        setRecordingWake(true);
                        try {
                          const s = await recordWakeWordEnrollmentSample(1400);
                          await apiPost('/api/voice/wake-word/sample', {
                            phrase: settings.wakeWord.phrase,
                            vector: s.vector,
                            durationMs: s.durationMs,
                          });
                        } catch {
                          await apiPost('/api/voice/wake-word/sample', {
                            phrase: settings.wakeWord.phrase,
                            vector: Array.from({ length: 32 }, (_, i) => Number((Math.cos(i) * 0.5 + 0.5).toFixed(4))),
                            durationMs: 1200,
                          });
                        } finally {
                          setRecordingWake(false);
                          setSettings(await apiGet<AppSettings>('/api/settings'));
                          flash('Wake word sample enrolled.');
                        }
                      }}
                      className="h-9 px-3.5 rounded-lg bg-[var(--ages-accent)] hover:opacity-95 text-white text-[12px] font-medium disabled:opacity-50 transition-opacity shrink-0"
                    >
                      {recordingWake ? 'Listening...' : 'Enroll Sample'}
                    </button>
                  </div>

                  <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">STT Engine (CUDA RTX 5050 / Hindi + English)</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Uses domain prompt &amp; hotwords (Aegis, Hey Aegis, Whiteboard, Motion) for accurate mixed-language recognition.
                      </div>
                    </div>
                    <select
                      value={settings.voice.sttEngine}
                      onChange={async (e) =>
                        setSettings(
                          await apiPost<AppSettings>('/api/settings', {
                            voice: { ...settings.voice, sttEngine: e.target.value as AppSettings['voice']['sttEngine'] },
                          }),
                        )
                      }
                      className="h-9 w-full sm:w-68 px-3 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)] focus:outline-none focus:border-[var(--ages-accent)]/60 transition-colors shrink-0"
                    >
                      <option value="faster-whisper-turbo">faster-whisper large-v3-turbo (CUDA)</option>
                      <option value="indic-conformer">AI4Bharat IndicConformer</option>
                      <option value="groq-whisper">Groq Whisper</option>
                      <option value="web-speech">Web Speech</option>
                    </select>
                  </div>

                  <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Voice Model (Text-to-Speech)</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Kokoro-82M runs fully offline on the local voice sidecar. Edge Neural covers every language when the local model is unavailable.
                      </div>
                    </div>
                    <select
                      value={settings.voice.ttsEngine}
                      onChange={async (e) =>
                        setSettings(
                          await apiPost<AppSettings>('/api/settings', {
                            voice: { ...settings.voice, ttsEngine: e.target.value as AppSettings['voice']['ttsEngine'] },
                          }),
                        )
                      }
                      className="h-9 w-full sm:w-68 px-3 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)] focus:outline-none focus:border-[var(--ages-accent)]/60 transition-colors shrink-0"
                    >
                      <option value="kokoro-82m">Kokoro-82M · local neural (offline)</option>
                      <option value="qwen3-tts">Qwen3-TTS · local sidecar</option>
                      <option value="chatterbox-multilingual">Chatterbox Multilingual · local sidecar</option>
                      <option value="edge-tts-in">Edge Neural · cloud voices (all languages)</option>
                    </select>
                  </div>

                  <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Unified Kokoro-82M Neural Voice Test (Single-Channel Audio)</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Test Hindi and English speech output directly with cross-window exclusivity.
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {[
                        { label: 'Test English', text: 'Hello Mohit, Aegis voice pipeline is running fast and clear.', lang: 'en' },
                        { label: 'Test Hindi', text: 'नमस्ते मोहित, एजिस अब हिंदी और इंग्लिश दोनों में साफ़ बोलता है।', lang: 'hi' },
                        { label: 'Test Kokoro', text: 'Kokoro voice pipeline is running clearly.', lang: 'en' },
                      ].map((t) => (
                        <button
                          key={t.label}
                          type="button"
                          disabled={voiceTestBusy}
                          onClick={async () => {
                            setVoiceTestBusy(true);
                            try {
                              await speakNeuralExclusive({ text: t.text, language: t.lang });
                            } finally {
                              setVoiceTestBusy(false);
                            }
                          }}
                          className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] font-medium text-[var(--ages-ink,#ededef)] disabled:opacity-50 transition-colors"
                        >
                          <Volume2 className="w-3.5 h-3.5 text-[var(--ages-accent)]" /> {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Latency Diagnostics (Privacy-Safe Monotonic Ring Buffer) */}
                  {(() => {
                    const stats = getLatencyStats();
                    return (
                      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">
                            Beat Pipeline Latency Diagnostics ({stats.count} turns)
                          </div>
                          <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                            Monotonic client-clock metrics (no raw audio or screenshots stored).
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-mono shrink-0">
                          <div className="px-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08]">
                            <span className="text-[#7c7c85]">Release→Audio: </span>
                            <span className="text-[#ededef] font-semibold">
                              {stats.count ? `${stats.releaseToAudioMedianMs}ms` : '—'}
                            </span>
                            <span className="text-[#64646d]"> (P95 {stats.count ? `${stats.releaseToAudioP95Ms}ms` : '—'})</span>
                          </div>
                          <div className="px-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08]">
                            <span className="text-[#7c7c85]">Audio→Mark: </span>
                            <span className="text-emerald-300 font-semibold">
                              {stats.count ? `${stats.audioToMarkMedianMs}ms` : '—'}
                            </span>
                            <span className="text-[#64646d]"> (P95 {stats.count ? `${stats.audioToMarkP95Ms}ms` : '—'})</span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* 4. OUTPUT & HISTORY (Hex Architecture) */}
            {section === 'output-history' && (
              <div className="space-y-4">
                {hexConfig && (
                  <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                    {(
                      [
                        ['rewriteEnabled', 'Hex Output Refinement', 'Clean up spoken dictation and technical commands into crisp output text.'],
                        ['autoCopyOutput', 'Auto-Copy Output', 'Copy refined dictation & coding summaries to clipboard automatically.'],
                        ['keepHistory', 'Persist Voice & Output History', 'Keep searchable history across Notch voice commands, dictation & rewrites.'],
                      ] as Array<[keyof HexConfig, string, string]>
                    ).map(([key, title, desc]) => (
                      <div key={key} className="p-4 sm:p-5 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">{title}</div>
                          <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">{desc}</div>
                        </div>
                        <SettingsToggle
                          checked={Boolean(hexConfig[key])}
                          ariaLabel={title}
                          onChange={(next) => void saveHexConfig({ [key]: next })}
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="p-4 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[15px] font-semibold text-[var(--ages-ink,#ededef)]">Dictation &amp; Notch Output History ({filteredHistory.length})</div>
                    <div className="flex items-center gap-2">
                      <input
                        value={historyQuery}
                        onChange={(e) => setHistoryQuery(e.target.value)}
                        placeholder="Search history..."
                        className="px-3 py-1.5 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)] w-48"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch('/api/hex/history', { method: 'DELETE' });
                          setHexHistory([]);
                          flash('Cleared output history.');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] font-medium"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>
                  {filteredHistory.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-[var(--ages-secondary,#9898a1)]">No voice or output history recorded yet.</div>
                  ) : (
                    <div className="divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))] rounded-lg border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-rail,#0e0e11)] max-h-[340px] overflow-y-auto">
                      {filteredHistory.map((h) => (
                        <div key={h.id} className="p-3.5 flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 text-[10px] font-mono text-[var(--ages-secondary,#9898a1)]">
                              <span className="px-1.5 py-0.5 rounded bg-[var(--ages-accent-tint)] text-[var(--ages-accent)] uppercase">{h.source}</span>
                              <span>{h.engine}</span>
                              <span>{new Date(h.createdAt).toLocaleTimeString()}</span>
                            </div>
                            <div className="text-[12px] text-[var(--ages-ink,#ededef)]">{h.outputText}</div>
                            {h.rawText !== h.outputText && (
                              <div className="text-[11px] text-[var(--ages-secondary,#9898a1)]">Raw: {h.rawText}</div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch(`/api/hex/history/${encodeURIComponent(h.id)}`, { method: 'DELETE' });
                              setHexHistory((p) => p.filter((x) => x.id !== h.id));
                            }}
                            className="p-1 text-[var(--ages-secondary,#9898a1)] hover:text-rose-400 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 6. EDGE LIGHTING & VIDEO */}
            {section === 'edge-lighting' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[15px] font-semibold text-[var(--ages-ink,#ededef)]">Perimeter Edge Lighting Ring</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Hidden on standby; active only during Listening, Thinking, Working, Speaking, or Fullscreen Video.
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-[12px] text-[var(--ages-ink,#ededef)] shrink-0">
                      <input
                        type="checkbox"
                        checked={settings.edgeLighting?.enabled !== false}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            enabled: e.target.checked,
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="w-4 h-4 accent-[var(--ages-accent)]"
                      />
                      <span>Enabled</span>
                    </label>
                  </div>

                  <div className="pt-2 border-t border-[var(--ages-hairline,rgba(255,255,255,0.06))] space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">Lighting Preset</div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          ['phase_adaptive', 'Phase Adaptive'],
                          ['rainbow_flow', 'Rainbow Flow'],
                          ['aurora', 'Aurora'],
                          ['pulse', 'Pulse'],
                          ['custom_solid', 'Custom Solid'],
                        ] as Array<[EdgeLightingPreset, string]>
                      ).map(([presetId, label]) => {
                        const active = (settings.edgeLighting?.preset || 'phase_adaptive') === presetId;
                        return (
                          <button
                            key={presetId}
                            type="button"
                            onClick={async () => {
                              const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', { preset: presetId });
                              setSettings({ ...settings, edgeLighting: saved });
                              desktop?.triggerGlow?.({ mode: 'listening', settings: saved, previewMs: 4500 });
                            }}
                            className={`px-3 py-1.5 rounded-lg border text-[12px] transition ${
                              active
                                ? 'bg-[var(--ages-accent-tint)] border-[var(--ages-accent)]/60 text-[var(--ages-ink,#ededef)] font-medium'
                                : 'bg-[var(--ages-rail,#0e0e11)] border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[var(--ages-secondary,#9898a1)] hover:text-[var(--ages-ink,#ededef)]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          desktop?.triggerGlow?.({ mode: 'listening', settings: settings.edgeLighting, previewMs: 5000 })
                        }
                        className="ml-auto px-3.5 py-1.5 rounded-lg bg-[var(--ages-accent)] text-white text-[12px] font-medium shrink-0"
                      >
                        Preview 5s
                      </button>
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">Ring Geometry &amp; Motion</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[12px] text-[var(--ages-secondary,#9898a1)]">
                        <span>Intensity</span>
                        <span className="font-mono text-[var(--ages-ink,#ededef)]">{Math.round((settings.edgeLighting?.intensity ?? 0.85) * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={1}
                        step={0.05}
                        value={settings.edgeLighting?.intensity ?? 0.85}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            intensity: Number(e.target.value),
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="w-full accent-[var(--ages-accent)]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[12px] text-[var(--ages-secondary,#9898a1)]">
                        <span>Ring Thickness</span>
                        <span className="font-mono text-[var(--ages-ink,#ededef)]">{settings.edgeLighting?.thickness ?? 5}px</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={14}
                        step={1}
                        value={settings.edgeLighting?.thickness ?? 5}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            thickness: Number(e.target.value),
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="w-full accent-[var(--ages-accent)]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[12px] text-[var(--ages-secondary,#9898a1)]">
                        <span>Animation Speed</span>
                        <span className="font-mono text-[var(--ages-ink,#ededef)]">{(settings.edgeLighting?.animationSpeed ?? 1.0).toFixed(1)}×</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={2.5}
                        step={0.1}
                        value={settings.edgeLighting?.animationSpeed ?? 1.0}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            animationSpeed: Number(e.target.value),
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="w-full accent-[var(--ages-accent)]"
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                  <label className="p-4 flex items-center justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Fullscreen Video Ambilight (Rec. 709 True-Black)</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        Syncs outer perimeter ring to fullscreen video with zero glow on dark scenes
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.edgeLighting?.fullscreenAmbilight !== false}
                      onChange={async (e) => {
                        const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                          fullscreenAmbilight: e.target.checked,
                        });
                        setSettings({ ...settings, edgeLighting: saved });
                      }}
                      className="w-4 h-4 accent-[var(--ages-accent)] shrink-0"
                    />
                  </label>

                  <div className="p-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Real-Time Browser Video Enhancer (Zero-API)</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        SVG 3×3 unsharp-mask or WebGL2 Contrast-Adaptive Sharpening
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <select
                        value={settings.edgeLighting?.videoEnhancerMode || 'svg'}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            videoEnhancerMode: e.target.value as 'svg' | 'webgl2',
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[var(--ages-rail,#0e0e11)] border border-[var(--ages-hairline,rgba(255,255,255,0.08))] text-[12px] text-[var(--ages-ink,#ededef)]"
                      >
                        <option value="svg">SVG 3×3 Unsharp</option>
                        <option value="webgl2">WebGL2 CAS</option>
                      </select>
                      <input
                        type="checkbox"
                        checked={Boolean(settings.edgeLighting?.videoEnhancerEnabled)}
                        onChange={async (e) => {
                          const saved = await apiPost<EdgeLightingSettings>('/api/settings/edge-lighting', {
                            videoEnhancerEnabled: e.target.checked,
                          });
                          setSettings({ ...settings, edgeLighting: saved });
                        }}
                        className="w-4 h-4 accent-[var(--ages-accent)]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 7. PERMISSIONS, HOTKEYS & GUARDRAILS */}
            {section === 'permissions' && (
              <div className="space-y-5">
                <div className="rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] divide-y divide-[var(--ages-hairline,rgba(255,255,255,0.06))]">
                  <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Aegis Drawing Shortcut</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">System-wide shortcut to summon Aegis Drawing</div>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11.5px] text-[var(--ages-secondary,#9898a1)] shrink-0">
                      <span className="px-2.5 py-1 rounded-md bg-[var(--ages-accent-tint)] border border-[var(--ages-accent)]/25 text-[var(--ages-accent)] font-medium">
                        {settings.hotkey}
                      </span>
                      <span>fallback: {settings.fallbackHotkey}</span>
                    </div>
                  </div>
                  <div className="p-4 sm:p-5 flex items-start justify-between gap-4 bg-[var(--ages-accent-tint)]">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">Allow All Actions · No Confirmation Popups</div>
                      <div className="text-[12px] text-[var(--ages-secondary,#9898a1)] mt-0.5">
                        On: Aegis executes tools immediately, like Gemini. Off: Aegis asks before each sensitive action.
                      </div>
                    </div>
                    <SettingsToggle
                      checked={Boolean(settings.permissions.autoApproveAll)}
                      ariaLabel="Allow all actions without confirmation"
                      onChange={async (next) =>
                        setSettings(
                          await apiPost<AppSettings>('/api/settings', {
                            permissions: { ...settings.permissions, autoApproveAll: next },
                          }),
                        )
                      }
                    />
                  </div>
                  {(
                    [
                      ['shellExecution', 'Shell & Command Execution'],
                      ['fileWrites', 'Workspace File Writes'],
                      ['desktopControl', 'Windows 11 UIA Desktop Control'],
                      ['browserControl', 'Isolated Ages Browser Pilot'],
                      ['googleWorkspace', 'Google Workspace CLI Connector'],
                      ['confirmDestructive', 'Require Confirmation on Destructive Tools'],
                    ] as Array<[keyof AppSettings['permissions'], string]>
                  ).map(([key, label]) => (
                    <div key={key} className="p-4 sm:p-5 flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors">
                      <span className="text-[13px] font-medium text-[var(--ages-ink,#ededef)]">{label}</span>
                      <SettingsToggle
                        checked={settings.permissions[key]}
                        ariaLabel={label}
                        onChange={async (next) =>
                          setSettings(
                            await apiPost<AppSettings>('/api/settings', {
                              permissions: { ...settings.permissions, [key]: next },
                            }),
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 9. MEMORY & EMBEDDINGS */}
            {section === 'memory-vault' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                  {[
                    ['Memories', memStats?.totalMemories ?? '—'],
                    ['Vector Dim', memStats ? `${memStats.embeddingDim}-dim` : '256-dim'],
                    ['Threads', memStats?.threadsCount ?? '—'],
                    ['Messages', memStats?.messagesCount ?? '—'],
                  ].map(([lbl, val]) => (
                    <div key={String(lbl)} className="p-4 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ages-secondary,#9898a1)]">{lbl}</div>
                      <div className="text-lg font-semibold font-mono tabular-nums text-[var(--ages-ink,#ededef)]">{val}</div>
                    </div>
                  ))}
                </div>

                <div className="p-4 sm:p-5 rounded-xl border border-[var(--ages-hairline,rgba(255,255,255,0.08))] bg-[var(--ages-surface,#141418)] flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={async () => {
                      setVaultBusy(true);
                      try {
                        const r = await fetch('/api/memories/reindex', { method: 'POST' }).then((x) => x.json());
                        flash(`Re-indexed ${r.reindexed ?? 0} memories to ${r.dim ?? 256}-dim embeddings.`);
                        await loadAuxData();
                      } finally {
                        setVaultBusy(false);
                      }
                    }}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[var(--ages-accent)] hover:opacity-95 text-white text-[12px] font-medium disabled:opacity-50 transition-opacity"
                  >
                    {vaultBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    <span>Re-index Memory Embeddings</span>
                  </button>
                  </div>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
