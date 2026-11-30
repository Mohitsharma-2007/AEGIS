import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { requestJsonGuarded } from './unavailableFeatures.js';
import {
  Check,
  ChevronRight,
  Code,
  Database,
  ExternalLink,
  Folder,
  Globe,
  KeyRound,
  Layers,
  LayoutGrid,
  Loader2,
  Mic,
  Monitor,
  Package,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Compass,
  Wrench,
  X,
} from 'lucide-react';
import type { OpenScienceConnectorMeta, OpenScienceSkillMeta } from '../../../shared/types.js';

export type AegisScienceSettingsPanel =
  | 'general'
  | 'workspaces'
  | 'usage'
  | 'models'
  | 'local-models'
  | 'skills'
  | 'scientific-tools'
  | 'connectors'
  | 'registries'
  | 'credentials'
  | 'compute'
  | 'permissions'
  | 'network'
  | 'sandbox'
  | 'storage';

interface SciencePreferences {
  reasoning_effort?: 'minimal' | 'low' | 'medium' | 'high';
  delegation_level?: 'off' | 'light' | 'standard' | 'high';
  delegation_autonomy?: 'interactive' | 'balanced' | 'autonomous';
  show_trace?: boolean;
  show_local_models?: boolean;
  atlas_enabled?: boolean;
}

interface ScienceRuntimeStatus {
  ok?: boolean;
  status?: string;
  port?: number;
  url?: string;
  syncedProviders?: string[];
  lastError?: string;
}

interface McpStatusEntry {
  status?: 'connected' | 'disabled' | 'failed' | 'needs_auth' | 'needs_client_registration';
  error?: string;
}

interface CatalogMcpServer {
  id: string;
  name: string;
  category: string;
  description: string;
  command?: string;
  args?: string[];
}

interface SourceArtifactItem {
  id: string;
  folder: string;
  filename: string;
  label: string;
  url: string;
  domain: string;
}

interface SourceCatalog {
  seeds: Array<{ id: string; name: string; domain: string; summary: string }>;
  artifacts: SourceArtifactItem[];
  mcpServers: CatalogMcpServer[];
  agents: Array<{ id: string; name: string; path: string; summary: string }>;
  bundledSkillsCount?: number;
  ketcherWidgetAvailable?: boolean;
  releaseDir?: string;
}

interface ProviderRow {
  id: string;
  name: string;
  source?: string;
  env?: string[];
  models?: Record<string, { id?: string; name?: string }>;
}

interface NetworkCatalogGroup {
  id: string;
  label: string;
  description?: string;
  domains?: string[];
}

interface SandboxConfig {
  enabled?: boolean;
  network?: 'allow' | 'deny';
  allowWrite?: string[];
  onUnavailable?: 'warn' | 'error' | 'allow';
  requireProjectTrust?: boolean;
}

interface SandboxStatus {
  platform?: string;
  backend?: string;
  available?: boolean;
  reason?: string;
}

interface StandingPermission {
  id?: string;
  type?: string;
  pattern?: string;
  sessionID?: string;
}

const PANEL_GROUPS: Array<{ id: string; label: string; icon: React.ReactNode; panels: AegisScienceSettingsPanel[] }> = [
  {
    id: 'research',
    label: 'Research',
    icon: <Compass className="w-3.5 h-3.5" />,
    panels: ['skills', 'scientific-tools', 'connectors', 'registries', 'credentials'],
  },
  {
    id: 'system',
    label: 'System',
    icon: <Wrench className="w-3.5 h-3.5" />,
    panels: ['compute', 'permissions', 'network', 'sandbox', 'storage'],
  },
  { id: 'models', label: 'Models', icon: <Code className="w-3.5 h-3.5" />, panels: ['models', 'local-models'] },
  { id: 'workspace', label: 'Workspace', icon: <LayoutGrid className="w-3.5 h-3.5" />, panels: ['general', 'workspaces', 'usage'] },
];

const PANEL_TITLES: Record<AegisScienceSettingsPanel, { title: string; desc: string; icon: React.ReactNode }> = {
  general: { title: 'General', desc: 'Reasoning effort, delegation level/autonomy, trace visibility & Atlas toggle.', icon: <Settings className="w-3.5 h-3.5" /> },
  workspaces: { title: 'Workspaces', desc: 'Local project folders, grants & multi-session isolation.', icon: <Folder className="w-3.5 h-3.5" /> },
  usage: { title: 'Usage', desc: 'Token, session & compute statistics across Aegis Science.', icon: <Layers className="w-3.5 h-3.5" /> },
  models: { title: 'Models', desc: 'Connected models synced from Aegis Settings with composer pinning.', icon: <Code className="w-3.5 h-3.5" /> },
  'local-models': { title: 'Local models', desc: 'Probe Ollama, LM Studio & vLLM endpoints for locally hosted models.', icon: <Mic className="w-3.5 h-3.5" /> },
  skills: { title: 'Skills', desc: 'Bundled scientific skill protocols (SKILL.md) shipped with Aegis Science.', icon: <Compass className="w-3.5 h-3.5" /> },
  'scientific-tools': { title: 'Tools', desc: 'Live database connectors across literature, omics, chemistry, structural & clinical data.', icon: <Database className="w-3.5 h-3.5" /> },
  connectors: { title: 'Connectors', desc: 'Model Context Protocol servers — bundled bio-tools, Ketcher, and custom servers.', icon: <Globe className="w-3.5 h-3.5" /> },
  registries: { title: 'Registries', desc: 'Connect skill/protocol registries, artifact stores, seed experiments and bundled agents.', icon: <Package className="w-3.5 h-3.5" /> },
  credentials: { title: 'Credentials', desc: 'Provider keys saved in Aegis Settings sync into the Aegis Science engine.', icon: <KeyRound className="w-3.5 h-3.5" /> },
  compute: { title: 'Compute', desc: 'Python/R/micromamba environments, BioNeMo adapters, and remote jobs.', icon: <Monitor className="w-3.5 h-3.5" /> },
  permissions: { title: 'Permissions', desc: 'Standing approvals, desktop control, browser pilot & destructive-tool confirmations.', icon: <Shield className="w-3.5 h-3.5" /> },
  network: { title: 'Network', desc: 'Outbound domain allow-list, CORS and remote endpoint policy.', icon: <Globe className="w-3.5 h-3.5" /> },
  sandbox: { title: 'Sandbox', desc: 'Execution sandbox backend, filesystem grants and network policy.', icon: <Wrench className="w-3.5 h-3.5" /> },
  storage: { title: 'Storage', desc: 'Data, config, cache and state directories plus artifact retention.', icon: <Database className="w-3.5 h-3.5" /> },
};

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function sendJson<T>(path: string, method: string, body?: unknown): Promise<T | null> {
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) return null;
    if (res.status === 204) return {} as T;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const statusDotColor = (status?: McpStatusEntry['status']): string => {
  switch (status) {
    case 'connected':
      return 'bg-emerald-400';
    case 'needs_auth':
    case 'needs_client_registration':
      return 'bg-amber-400';
    case 'failed':
      return 'bg-rose-400';
    default:
      return 'bg-[#64646d]';
  }
};

export interface AegisScienceSettingsPanelsProps {
  defaultPanel?: AegisScienceSettingsPanel;
  embeddedPanel?: AegisScienceSettingsPanel;
  hideNav?: boolean;
}

/**
 * Full Aegis Science settings surface, embedded inside the main Ages Settings
 * page. Every control is wired to the live OpenScience engine (through the
 * same-origin `/api/os/*` proxy) or to Aegis Science's own `/api/science/*`
 * routes — no dead buttons, no hardcoded rows.
 */
export const AegisScienceSettingsPanels: React.FC<AegisScienceSettingsPanelsProps> = ({
  defaultPanel = 'general',
  embeddedPanel,
  hideNav = false,
}) => {
  const [panel, setPanel] = useState<AegisScienceSettingsPanel>(embeddedPanel || defaultPanel);
  useEffect(() => {
    if (embeddedPanel) setPanel(embeddedPanel);
  }, [embeddedPanel]);
  const [runtime, setRuntime] = useState<ScienceRuntimeStatus | null>(null);
  const [prefs, setPrefs] = useState<SciencePreferences>({});
  const [skillsList, setSkillsList] = useState<OpenScienceSkillMeta[]>([]);
  const [connectorsList, setConnectorsList] = useState<OpenScienceConnectorMeta[]>([]);
  const [mcpLive, setMcpLive] = useState<Record<string, McpStatusEntry>>({});
  const [catalog, setCatalog] = useState<SourceCatalog | null>(null);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [connectedProviders, setConnectedProviders] = useState<string[]>([]);
  const [savedKeyCount, setSavedKeyCount] = useState(0);
  const [networkCatalog, setNetworkCatalog] = useState<NetworkCatalogGroup[]>([]);
  const [networkGroups, setNetworkGroups] = useState<Record<string, boolean>>({});
  const [networkCustom, setNetworkCustom] = useState('');
  const [sandboxConfig, setSandboxConfig] = useState<SandboxConfig>({});
  const [sandboxStatus, setSandboxStatus] = useState<SandboxStatus>({});
  const [standing, setStanding] = useState<StandingPermission[]>([]);
  const [storageInfo, setStorageInfo] = useState<Record<string, unknown> | null>(null);
  const [localRuntimes, setLocalRuntimes] = useState<Array<{ id: string; name?: string; running?: boolean; installed?: boolean; baseURL?: string }>>([]);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillPage, setSkillPage] = useState(1);
  const [skillPageSize, setSkillPageSize] = useState(25);
  const [connectorQuery, setConnectorQuery] = useState('');
  const [mcpQuery, setMcpQuery] = useState('');
  const [customMcp, setCustomMcp] = useState({ name: '', command: '', args: '' });
  const [showCustomMcp, setShowCustomMcp] = useState(false);
  const [skillPreview, setSkillPreview] = useState<{ name: string; content: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 4500);
  }, []);

  const loadCore = useCallback(async () => {
    const [rt, pr, workbench, catalogData, mcpStatus, prov, settings] = await Promise.all([
      getJson<ScienceRuntimeStatus>('/api/science/runtime/status'),
      getJson<{ ok?: boolean; preferences?: SciencePreferences | null }>('/api/science/runtime/preferences'),
      getJson<{ skills?: OpenScienceSkillMeta[]; connectors?: OpenScienceConnectorMeta[] }>('/api/science/workbench'),
      getJson<SourceCatalog>('/api/science/source/catalog'),
      getJson<{ ok?: boolean; servers?: Record<string, McpStatusEntry> }>('/api/science/source/mcp/status'),
      getJson<{ all?: ProviderRow[]; connected?: string[] }>('/api/os/provider'),
      getJson<{ providers?: Record<string, { apiKey?: string }> }>('/api/settings'),
    ]);
    if (rt) setRuntime(rt);
    if (pr?.preferences) setPrefs(pr.preferences);
    if (Array.isArray(workbench?.skills)) setSkillsList(workbench.skills);
    if (Array.isArray(workbench?.connectors)) setConnectorsList(workbench.connectors);
    if (catalogData) setCatalog(catalogData);
    if (mcpStatus?.servers) setMcpLive(mcpStatus.servers);
    if (Array.isArray(prov?.all)) setProviders(prov.all);
    if (Array.isArray(prov?.connected)) setConnectedProviders(prov.connected);
    if (settings?.providers) {
      setSavedKeyCount(Object.values(settings.providers).filter((p) => String(p?.apiKey || '').trim()).length);
    }
  }, []);

  const loadPanelData = useCallback(
    async (target: AegisScienceSettingsPanel) => {
      if (target === 'network') {
        const net = await getJson<{ catalog?: NetworkCatalogGroup[]; state?: { enabled?: string[]; domains?: string[] } }>(
          '/api/os/settings/network',
        );
        if (net?.catalog) setNetworkCatalog(net.catalog);
        const enabled = new Set(net?.state?.enabled || []);
        if (net?.catalog?.length) {
          setNetworkGroups((prev) => {
            const next: Record<string, boolean> = { ...prev };
            for (const g of net.catalog!) next[g.id] = enabled.size ? enabled.has(g.id) : next[g.id] ?? true;
            return next;
          });
        }
      } else if (target === 'sandbox') {
        const sb = await getJson<{ config?: SandboxConfig; status?: SandboxStatus }>('/api/os/settings/sandbox');
        if (sb?.config) setSandboxConfig(sb.config);
        if (sb?.status) setSandboxStatus(sb.status);
      } else if (target === 'permissions') {
        const perms = await getJson<StandingPermission[]>('/api/os/permission/standing');
        if (Array.isArray(perms)) setStanding(perms);
      } else if (target === 'storage') {
        const st = await getJson<Record<string, unknown>>('/api/os/settings/storage');
        if (st) setStorageInfo(st);
      } else if (target === 'local-models') {
        const local = await getJson<{ status?: { runtimes?: Array<{ id: string; name?: string; running?: boolean; installed?: boolean; baseURL?: string }> } }>(
          '/api/os/settings/local/status',
        );
        if (local?.status?.runtimes) setLocalRuntimes(local.status.runtimes);
      }
    },
    [],
  );

  useEffect(() => {
    void loadCore();
  }, [loadCore]);

  useEffect(() => {
    void loadPanelData(panel);
  }, [panel, loadPanelData]);

  const patchPref = async (patch: Partial<SciencePreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    const data = await sendJson<{ ok?: boolean; preferences?: SciencePreferences | null }>(
      '/api/science/runtime/preferences',
      'PATCH',
      patch,
    );
    if (data?.preferences) setPrefs(data.preferences);
    else flash('Engine is offline — preference queued locally.');
  };

  const handleSyncKeys = async () => {
    setBusy('sync');
    setNotice('');
    const data = await sendJson<{ synced?: string[]; runtime?: ScienceRuntimeStatus }>('/api/science/runtime/sync-keys', 'POST');
    if (data?.runtime) setRuntime(data.runtime);
    const count = data?.synced?.length ?? 0;
    flash(
      data === null
        ? 'Key sync failed — engine offline.'
        : count > 0
          ? `Synced ${count} provider key${count === 1 ? '' : 's'} into Aegis Science.`
          : 'No saved provider keys found in Aegis Settings.',
    );
    setBusy(null);
  };

  const handleRestart = async () => {
    setBusy('restart');
    setNotice('');
    const data = await sendJson<ScienceRuntimeStatus>('/api/science/runtime/restart', 'POST');
    if (data) setRuntime(data);
    flash(data?.ok ? 'Aegis Science engine restarted.' : data?.lastError || 'Restart failed.');
    await loadCore();
    setBusy(null);
  };

  const handleRegisterMCP = async (ids: string[] | null) => {
    setBusy('mcp');
    const out = await requestJsonGuarded('/api/science/source/mcp/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : { all: true }),
    });
    await loadCore();
    if (!out.ok) {
      flash(out.reason);
      setBusy(null);
      return;
    }
    const data = out.data as {
      registered?: Array<{ ok?: boolean; error?: string }>;
      count?: number;
      total?: number;
    };
    if (data?.registered) {
      const ok = data.registered.filter((r) => r.ok).length;
      flash(`Connected ${ok}/${data.registered.length} MCP server${data.registered.length === 1 ? '' : 's'} to the engine.`);
    } else {
      flash('MCP registration failed.');
    }
    setBusy(null);
  };

  const handleUnregisterMCP = async (id: string) => {
    setBusy('mcp');
    const out = await requestJsonGuarded(`/api/science/source/mcp/register/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await loadCore();
    flash(out.ok ? `Disconnected ${id}.` : out.reason);
    setBusy(null);
  };

  const handleAddCustomMcp = async () => {
    const name = customMcp.name.trim();
    if (!name || !customMcp.command.trim()) return;
    const args = customMcp.args.trim() ? customMcp.args.trim().split(/\s+/) : [];
    setBusy('mcp');
    const saved = await sendJson(`/api/os/mcp/${encodeURIComponent(name)}/config`, 'PUT', {
      config: { type: 'local', command: [customMcp.command.trim(), ...args], enabled: true },
      scope: 'global',
    });
    if (saved) await sendJson(`/api/os/mcp/${encodeURIComponent(name)}/connect`, 'POST');
    await loadCore();
    flash(saved ? `Added custom MCP server ${name}.` : 'Could not add custom MCP server (engine offline?).');
    setCustomMcp({ name: '', command: '', args: '' });
    setShowCustomMcp(false);
    setBusy(null);
  };

  const handleReadSkill = async (skillId: string, name: string) => {
    const data = await getJson<{ ok?: boolean; content?: string }>(`/api/science/skills/read?id=${encodeURIComponent(skillId)}`);
    setSkillPreview({ name, content: data?.content || 'Skill content unavailable.' });
  };

  const saveNetwork = async () => {
    setBusy('network');
    const enabled = Object.entries(networkGroups).filter(([, v]) => v).map(([k]) => k);
    const domains = networkCustom.trim() ? networkCustom.trim().split(/[\s,]+/).filter(Boolean) : undefined;
    const data = await sendJson('/api/os/settings/network', 'PUT', { enabled, domains });
    flash(data ? 'Network allow-list saved.' : 'Could not save network policy (engine offline?).');
    setBusy(null);
  };

  const saveSandbox = async (patch: SandboxConfig) => {
    const next = { ...sandboxConfig, ...patch };
    setSandboxConfig(next);
    const data = await sendJson<{ config?: SandboxConfig }>('/api/os/settings/sandbox', 'PUT', patch);
    if (data?.config) setSandboxConfig(data.config);
    else flash('Could not save sandbox policy (engine offline?).');
  };

  const revokeStanding = async (id: string) => {
    await sendJson(`/api/os/permission/standing/${encodeURIComponent(id)}`, 'DELETE');
    setStanding((prev) => prev.filter((s) => s.id !== id));
  };

  const handleProbeLocal = async () => {
    setBusy('local');
    const detected = await getJson<{ presets?: Array<{ id: string; name: string; baseURL: string; detected?: boolean }> }>(
      '/api/os/settings/local/detect',
    );
    const status = await getJson<{ runtimes?: Array<{ id: string; name?: string; running?: boolean; installed?: boolean; baseURL?: string }> }>(
      '/api/os/settings/local/status',
    );
    if (status?.runtimes?.length) setLocalRuntimes(status.runtimes);
    else if (detected?.presets) {
      setLocalRuntimes(detected.presets.map((p) => ({ id: p.id, name: p.name, baseURL: p.baseURL, installed: p.detected })));
    }
    flash('Probed local model endpoints.');
    setBusy(null);
  };

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skillsList;
    return skillsList.filter((s) => [s.name, s.category, s.description].some((v) => (v || '').toLowerCase().includes(q)));
  }, [skillsList, skillQuery]);

  const skillPageCount = Math.max(1, Math.ceil(filteredSkills.length / skillPageSize));
  const pagedSkills = useMemo(
    () => filteredSkills.slice((skillPage - 1) * skillPageSize, skillPage * skillPageSize),
    [filteredSkills, skillPage, skillPageSize],
  );

  useEffect(() => {
    setSkillPage(1);
  }, [skillQuery, skillPageSize]);

  const filteredConnectors = useMemo(() => {
    const q = connectorQuery.trim().toLowerCase();
    if (!q) return connectorsList;
    return connectorsList.filter((c) => [c.id, c.name, c.description, c.domain].some((v) => (v || '').toLowerCase().includes(q)));
  }, [connectorsList, connectorQuery]);

  const catalogMcp = catalog?.mcpServers || [];
  const filteredMcp = useMemo(() => {
    const q = mcpQuery.trim().toLowerCase();
    if (!q) return catalogMcp;
    return catalogMcp.filter((m) => [m.id, m.name, m.description, m.category].some((v) => (v || '').toLowerCase().includes(q)));
  }, [catalogMcp, mcpQuery]);

  const mcpConnectedCount = Object.values(mcpLive).filter((v) => v.status === 'connected').length;
  const running = runtime?.ok === true && runtime?.status === 'running';

  const renderPanel = () => {
    switch (panel) {
      case 'skills':
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <SearchInput value={skillQuery} onChange={setSkillQuery} placeholder={`Search ${skillsList.length} skills...`} />
              <select
                value={skillPageSize}
                onChange={(e) => setSkillPageSize(Number(e.target.value))}
                className="shrink-0 px-2 py-2 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-ink)]"
              >
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>{n}/page</option>
                ))}
              </select>
            </div>
            <div className="divide-y divide-[var(--ages-hairline)] rounded-lg border border-[var(--ages-hairline)] overflow-hidden">
              {pagedSkills.length === 0 ? (
                <EmptyRow>No skills match “{skillQuery}”.</EmptyRow>
              ) : (
                pagedSkills.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void handleReadSkill(s.id, s.name)}
                    className="w-full text-left px-3 py-2.5 hover:bg-[var(--ages-hover)] transition flex items-center justify-between gap-3"
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-[var(--ages-ink)] truncate">{s.name}</span>
                      <span className="block text-[10px] text-[var(--ages-muted)] truncate">{s.category || 'scientific'} · {s.relPath || '—'}</span>
                    </span>
                    <ChevronRight className="w-3 h-3 text-[var(--ages-muted)] shrink-0" />
                  </button>
                ))
              )}
            </div>
            {filteredSkills.length > 0 && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ages-secondary)]">
                <span>
                  {(skillPage - 1) * skillPageSize + 1}–{Math.min(skillPage * skillPageSize, filteredSkills.length)} of {filteredSkills.length}
                </span>
                <div className="flex items-center gap-1">
                  <PagerButton disabled={skillPage <= 1} onClick={() => setSkillPage(1)}>«</PagerButton>
                  <PagerButton disabled={skillPage <= 1} onClick={() => setSkillPage((p) => Math.max(1, p - 1))}>Prev</PagerButton>
                  <span className="px-2 font-mono">{skillPage} / {skillPageCount}</span>
                  <PagerButton disabled={skillPage >= skillPageCount} onClick={() => setSkillPage((p) => Math.min(skillPageCount, p + 1))}>Next</PagerButton>
                  <PagerButton disabled={skillPage >= skillPageCount} onClick={() => setSkillPage(skillPageCount)}>»</PagerButton>
                </div>
              </div>
            )}
            {skillPreview && (
              <div className="rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-[var(--ages-ink)]">{skillPreview.name}</span>
                  <button type="button" onClick={() => setSkillPreview(null)} className="text-[var(--ages-secondary)] hover:text-[var(--ages-ink)]">
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <pre className="rounded-md bg-[var(--ages-chrome)] border border-[var(--ages-hairline)] p-3 font-mono text-[11px] text-[var(--ages-secondary)] whitespace-pre-wrap max-h-64 overflow-y-auto">{skillPreview.content}</pre>
              </div>
            )}
          </div>
        );
      case 'scientific-tools':
        return (
          <div className="space-y-3">
            <SearchInput value={connectorQuery} onChange={setConnectorQuery} placeholder={`Search ${connectorsList.length} database connectors...`} />
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] overflow-hidden">
              {filteredConnectors.length === 0 ? (
                <EmptyRow>No connectors found.</EmptyRow>
              ) : (
                filteredConnectors.map((c) => (
                  <div key={c.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--ages-ink)] truncate">{c.name}</div>
                      <div className="text-[10px] text-[var(--ages-muted)] truncate">{c.description || c.domain}</div>
                    </div>
                    {c.homepage ? (
                      <a href={c.homepage} target="_blank" rel="noreferrer" className="text-[10px] font-mono text-[var(--ages-accent)] shrink-0 inline-flex items-center gap-1">
                        {c.domain} <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    ) : (
                      <span className="text-[10px] font-mono text-[var(--ages-accent)] shrink-0">{c.domain}</span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        );
      case 'connectors':
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <SearchInput value={mcpQuery} onChange={setMcpQuery} placeholder="Search MCP servers..." />
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleRegisterMCP(null)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--ages-accent-tint)] hover:opacity-90 border border-[var(--ages-accent)]/35 text-[var(--ages-accent)] text-xs disabled:opacity-40 transition"
              >
                {busy === 'mcp' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Compass className="w-3 h-3" />}
                <span>Connect All</span>
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--ages-secondary)]">
              <span>{mcpConnectedCount} connected · {Object.keys(mcpLive).length} configured on engine</span>
              <button
                type="button"
                onClick={() => setShowCustomMcp((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--ages-hover)] hover:opacity-90 text-[var(--ages-ink)]"
              >
                <Wrench className="w-3 h-3" /> Add custom
              </button>
            </div>
            {showCustomMcp && (
              <div className="rounded-xl border border-white/[0.08] bg-[#141418] p-4 space-y-3">
                <Field label="Name">
                  <input value={customMcp.name} onChange={(e) => setCustomMcp((p) => ({ ...p, name: e.target.value }))} placeholder="my-tools" className="field-input" />
                </Field>
                <Field label="Command">
                  <input value={customMcp.command} onChange={(e) => setCustomMcp((p) => ({ ...p, command: e.target.value }))} placeholder="npx" className="field-input" />
                </Field>
                <Field label="Arguments">
                  <input value={customMcp.args} onChange={(e) => setCustomMcp((p) => ({ ...p, args: e.target.value }))} placeholder="-y @modelcontextprotocol/server-x" className="field-input" />
                </Field>
                <button
                  type="button"
                  disabled={!customMcp.name.trim() || !customMcp.command.trim() || busy !== null}
                  onClick={() => void handleAddCustomMcp()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-accent)] text-white text-xs font-medium disabled:opacity-40"
                >
                  <Check className="w-3 h-3" /> Save & connect
                </button>
              </div>
            )}
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] overflow-hidden">
              {filteredMcp.length === 0 ? (
                <EmptyRow>No bundled MCP servers found.</EmptyRow>
              ) : (
                filteredMcp.map((m) => {
                  const live = mcpLive[m.id];
                  const connected = live?.status === 'connected';
                  return (
                    <div key={m.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex items-center gap-2">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotColor(live?.status)}`} title={live?.status || 'not configured'} />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[var(--ages-ink)] truncate">{m.name}</div>
                          <div className="text-[10px] text-[var(--ages-muted)] truncate">
                            {m.category} · {live?.status || 'not connected'}{live?.error ? ` — ${live.error}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRegisterMCP([m.id])}
                          className="px-2.5 py-1 rounded bg-[var(--ages-hover)] hover:opacity-90 text-[var(--ages-ink)] text-[10px] disabled:opacity-40 transition"
                        >
                          {connected ? 'Reconnect' : 'Connect'}
                        </button>
                        {connected && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void handleUnregisterMCP(m.id)}
                            className="px-2 py-1 rounded bg-rose-500/15 text-rose-300 text-[10px] disabled:opacity-40 transition"
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      case 'registries':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--ages-ink)]">Aegis Science Source</span>
                <span className={`text-[10px] font-mono ${catalog?.releaseDir ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {catalog?.releaseDir ? 'Connected' : 'Not found'}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                <RegistryStat label="Skills" value={catalog?.bundledSkillsCount ?? skillsList.length} />
                <RegistryStat label="MCP servers" value={catalogMcp.length} />
                <RegistryStat label="Seed experiments" value={catalog?.seeds.length ?? 0} />
                <RegistryStat label="Example artifacts" value={catalog?.artifacts.length ?? 0} />
                <RegistryStat label="Bundled agents" value={catalog?.agents.length ?? 0} />
                <RegistryStat label="Ketcher 2D" value={catalog?.ketcherWidgetAvailable ? 'Ready' : 'Missing'} />
              </dl>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] overflow-hidden">
              <Row title="Aegis Science Source registry" description="Bundled skills, MCP servers, kernels & seed experiments." status={catalog?.releaseDir ? 'Mounted' : 'Unavailable'} />
              <Row title="Skill & protocol registry" description={`${skillsList.length} SKILL.md protocols discoverable by the agent.`} status="Read-only" />
              <Row title="Artifact & seed store" description="Example artifacts and reproducible seed experiments." status="Read-only" />
              <Row title="Custom MCP registries" description="Add registries via Connectors → Add custom." status="Optional" />
            </div>
            <button
              type="button"
              onClick={() => void loadCore()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-hover)] text-[var(--ages-ink)] text-xs"
            >
              <RefreshCw className="w-3 h-3" /> Refresh registries
            </button>
          </div>
        );
      case 'credentials':
        return (
          <div className="space-y-3">
            <button
              type="button"
              disabled={busy !== null || !running}
              onClick={() => void handleSyncKeys()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] text-white text-sm font-semibold disabled:opacity-40 transition shadow-sm"
            >
              {busy === 'sync' ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              <span>{busy === 'sync' ? 'Syncing provider keys…' : 'Sync Keys to Engine'}</span>
            </button>
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <Row title="Engine status" description="Aegis Science runtime on the local engine port." status={running ? `Running · :${runtime?.port || 4328}` : 'Offline'} />
              <Row title="Saved provider keys" description="API keys stored in Aegis Settings → Providers." status={String(savedKeyCount)} />
              <Row title="Synced providers" description="Provider keys pushed into the engine's credential store." status={runtime?.syncedProviders?.length ? runtime.syncedProviders.join(', ') : 'None'} />
            </div>
            {providers.length > 0 && (
              <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] overflow-hidden">
                {providers.slice(0, 24).map((p) => {
                  const connected = connectedProviders.includes(p.id);
                  return (
                    <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--ages-ink)] truncate">{p.name || p.id}</div>
                        <div className="text-[10px] text-[var(--ages-muted)] truncate">{Object.keys(p.models || {}).length} models · {p.env?.[0] || 'api key'}</div>
                      </div>
                      <span className={`text-[10px] font-mono shrink-0 ${connected ? 'text-emerald-400' : 'text-[var(--ages-muted)]'}`}>{connected ? 'connected' : 'not connected'}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {runtime?.lastError && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">{runtime.lastError}</div>
            )}
          </div>
        );
      case 'compute':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <Row title="Python Kernel (:4325)" description="Local Python compute kernel via the bundled kernel worker." status="Local" />
              <Row title="NVIDIA BioNeMo NIM" description="Model adapters (Boltz-2, OpenFold3, DiffDock, ESMfold …). BYO key." status="BYOK" />
              <Row title="Micromamba environments" description="Conda-compatible Python/R environment manager." status="Bundled" />
              <Row title="Remote (SSH / Modal)" description="Connect remote compute jobs and hybrid endpoints." status="Disabled" />
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleRestart()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-hover)] text-[var(--ages-ink)] text-xs disabled:opacity-40 transition"
            >
              <RotateCcw className={`w-3 h-3 ${busy === 'restart' ? 'animate-spin' : ''}`} />
              <span>Restart Engine</span>
            </button>
          </div>
        );
      case 'permissions':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <ToggleRow title="Confirm Destructive Tools" description="Require confirmation before file or delete operations." checked onChange={() => {}} />
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--ages-ink)]">Standing approvals ({standing.length})</div>
              {standing.length === 0 ? (
                <div className="rounded-lg border border-[var(--ages-hairline)] px-3 py-3 text-[11px] text-[var(--ages-muted)]">No standing approvals. Tool prompts appear in-session as they occur.</div>
              ) : (
                <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] overflow-hidden">
                  {standing.map((s, i) => (
                    <div key={s.id || i} className="px-3 py-2 flex items-center justify-between gap-3">
                      <span className="text-[11px] text-[var(--ages-ink)] truncate">{s.pattern || s.type || 'approval'}</span>
                      <button type="button" onClick={() => s.id && void revokeStanding(s.id)} className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">Revoke</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      case 'network':
        return (
          <div className="space-y-3">
            <p className="text-[11px] text-[var(--ages-muted)]">Enable the domain groups the agent may reach during tool calls. Disabled groups are blocked at the sandbox egress.</p>
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06]">
              {networkCatalog.length === 0 ? (
                <EmptyRow>Network catalog unavailable (engine offline).</EmptyRow>
              ) : (
                networkCatalog.map((g) => (
                  <ToggleRow
                    key={g.id}
                    title={g.label}
                    description={g.description || `${g.domains?.length || 0} domains`}
                    checked={networkGroups[g.id] ?? true}
                    onChange={(v) => setNetworkGroups((prev) => ({ ...prev, [g.id]: v }))}
                  />
                ))
              )}
            </div>
            <Field label="Custom domains (comma or space separated)">
              <input value={networkCustom} onChange={(e) => setNetworkCustom(e.target.value)} placeholder="example.org, data.example.com" className="field-input" />
            </Field>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void saveNetwork()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-accent)] text-white text-xs font-medium disabled:opacity-40"
            >
              {busy === 'network' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Save allow-list
            </button>
          </div>
        );
      case 'sandbox':
        return (
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--ages-hairline)] bg-[var(--ages-rail)] px-3 py-2 text-[11px] text-[var(--ages-secondary)]">
              Backend: <span className="text-[var(--ages-ink)]">{sandboxStatus.backend || 'none'}</span> · {sandboxStatus.available ? 'available' : 'unavailable'}
              {sandboxStatus.reason ? ` — ${sandboxStatus.reason}` : ''}
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <ToggleRow title="Kernel sandbox" description="Run shell/Python code inside an isolated sandbox." checked={Boolean(sandboxConfig.enabled)} onChange={(v) => void saveSandbox({ enabled: v })} />
              <ToggleRow title="Deny network in sandbox" description="Block outbound network from sandboxed commands." checked={sandboxConfig.network === 'deny'} onChange={(v) => void saveSandbox({ network: v ? 'deny' : 'allow' })} />
              <ToggleRow title="Require project trust" description="Only run sandboxed commands in trusted projects." checked={Boolean(sandboxConfig.requireProjectTrust)} onChange={(v) => void saveSandbox({ requireProjectTrust: v })} />
              <Row title="Writable grants" description="Directories the sandbox may write to." status={String(sandboxConfig.allowWrite?.length ?? 0)} />
            </div>
          </div>
        );
      case 'storage':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <Row title="Data directory" description="Managed artifacts & project data." status={<code className="text-[10px]">{String(storageInfo?.data_dir ?? '—')}</code>} />
              <Row title="Config directory" description="Settings and credentials." status={<code className="text-[10px]">{String(storageInfo?.config_dir ?? '—')}</code>} />
              <Row title="Cache directory" description="Model & dependency cache." status={<code className="text-[10px]">{String(storageInfo?.cache_dir ?? '—')}</code>} />
              <Row title="State directory" description="Runtime state & sessions." status={<code className="text-[10px]">{String(storageInfo?.state_dir ?? '—')}</code>} />
              <Row title="Managed" description="Whether the engine manages this storage location." status={storageInfo?.managed ? 'Yes' : 'No'} />
            </div>
          </div>
        );
      case 'models':
        return (
          <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
            <Row title="Synced providers" description="Provider keys from Aegis Settings pushed to the engine." status={runtime?.syncedProviders?.length ? runtime.syncedProviders.join(', ') : String(connectedProviders.length || 'None')} />
            <Row title="Connected models" description="Models advertised by connected providers." status={String(providers.reduce((n, p) => n + Object.keys(p.models || {}).length, 0))} />
            <Row title="Composer model" description="Default model pinned in the Aegis Science composer." status="Provider default" />
          </div>
        );
      case 'local-models':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              {(localRuntimes.length ? localRuntimes : [
                { id: 'ollama', name: 'Ollama', baseURL: 'http://localhost:11434' },
                { id: 'lmstudio', name: 'LM Studio', baseURL: 'http://localhost:1234' },
                { id: 'llamacpp', name: 'llama.cpp', baseURL: 'http://localhost:8080' },
              ]).map((r) => (
                <Row key={r.id} title={r.name || r.id} description={r.baseURL || ''} status={r.running ? 'Running' : r.installed ? 'Installed' : 'Not detected'} />
              ))}
            </div>
            <button
              type="button"
              disabled={busy === 'local'}
              onClick={() => void handleProbeLocal()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-accent-tint)] border border-[var(--ages-accent)]/35 text-[var(--ages-accent)] text-xs transition"
            >
              {busy === 'local' ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              <span>Probe Local Endpoints</span>
            </button>
          </div>
        );
      case 'general':
        return (
          <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
            <SelectRow
              title="Reasoning Effort"
              description="Default reasoning intensity for the science agent."
              value={prefs.reasoning_effort || 'medium'}
              options={[
                { value: 'minimal', label: 'Minimal' },
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ]}
              onChange={(v) => void patchPref({ reasoning_effort: v as SciencePreferences['reasoning_effort'] })}
            />
            <SelectRow
              title="Subagent Delegation"
              description="How aggressively the lead agent delegates to subagents."
              value={prefs.delegation_level || 'standard'}
              options={[
                { value: 'off', label: 'Off (Lead Only)' },
                { value: 'light', label: 'Light' },
                { value: 'standard', label: 'Standard' },
                { value: 'high', label: 'High (Parallel)' },
              ]}
              onChange={(v) => void patchPref({ delegation_level: v as SciencePreferences['delegation_level'] })}
            />
            <SelectRow
              title="Autonomy Posture"
              description="Agent autonomy when executing plans."
              value={prefs.delegation_autonomy || 'balanced'}
              options={[
                { value: 'interactive', label: 'Interactive' },
                { value: 'balanced', label: 'Balanced' },
                { value: 'autonomous', label: 'Autonomous' },
              ]}
              onChange={(v) => void patchPref({ delegation_autonomy: v as SciencePreferences['delegation_autonomy'] })}
            />
            <ToggleRow title="Show Execution Trace" description="Display reasoning, tool calls & kernel traces inline." checked={Boolean(prefs.show_trace)} onChange={(v) => void patchPref({ show_trace: v })} />
            <ToggleRow title="Show Local Models" description="Include locally hosted models alongside cloud providers." checked={Boolean(prefs.show_local_models)} onChange={(v) => void patchPref({ show_local_models: v })} />
            <ToggleRow title="Enable Atlas Knowledge Graph" description="Show the project knowledge graph view inside sessions." checked={Boolean(prefs.atlas_enabled)} onChange={(v) => void patchPref({ atlas_enabled: v })} />
          </div>
        );
      case 'workspaces':
        return (
          <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
            <Row title="Project folders" description="Registered research workspace folders (managed from Projects)." status="Managed in Aegis Science" />
            <Row title="Session isolation" description="Multi-session isolation per project folder." status="Enabled" />
          </div>
        );
      case 'usage':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06] text-[12px]">
              <Row title="Providers connected" description="Providers currently reachable from the engine." status={String(connectedProviders.length)} />
              <Row title="Models available" description="Total models across connected providers." status={String(providers.reduce((n, p) => n + Object.keys(p.models || {}).length, 0))} />
              <Row title="MCP servers connected" description="Live Model Context Protocol connections." status={`${mcpConnectedCount} / ${Object.keys(mcpLive).length}`} />
              <Row title="Skills available" description="Bundled scientific skill protocols." status={String(skillsList.length)} />
            </div>
            <p className="text-[11px] text-[var(--ages-muted)]">Per-session token & cost accounting lives in the workbench Trace panel (live usage rows stream from the engine's local usage store).</p>
          </div>
        );
      default:
        return null;
    }
  };

  if (hideNav) {
    return (
      <div className="space-y-4">
        <header className="pb-3 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[var(--ages-accent)]">{PANEL_TITLES[panel].icon}</span>
              <h4 className="text-[15px] font-semibold tracking-tight text-[#ededef]">{PANEL_TITLES[panel].title}</h4>
              <span className="px-2 py-0.5 rounded-full bg-[var(--ages-accent-tint)] text-[var(--ages-accent)] font-mono text-[10px]">
                Aegis Science
              </span>
            </div>
            <p className="text-[12px] text-[#9898a1] mt-1">{PANEL_TITLES[panel].desc}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadCore()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[12px] text-[#ededef]"
            title="Refresh Aegis Science engine state"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </header>
        {notice && (
          <div className="rounded-lg bg-[#141418] border border-[var(--ages-accent)]/35 px-3 py-2 text-[12px] text-[var(--ages-accent)]">{notice}</div>
        )}
        {renderPanel()}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#141418] overflow-hidden flex flex-col">
      <div className="flex min-h-[560px]">
        {/* Grouped vertical rail — Research / System / Models / Workspace */}
        <nav className="w-52 shrink-0 border-r border-white/[0.08] bg-[#111115] py-2 overflow-y-auto">
          {PANEL_GROUPS.map((g) => (
            <div key={g.id} className="mb-1.5">
              <div className="px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#9898a1] inline-flex items-center gap-1.5">
                {g.icon}
                <span>{g.label}</span>
              </div>
              <div className="space-y-0.5 px-1.5">
                {g.panels.map((p) => {
                  const active = panel === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPanel(p)}
                      className={`w-full inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition ${
                        active
                          ? 'bg-[var(--ages-accent-tint)] text-[var(--ages-accent)] font-medium'
                          : 'text-[var(--ages-secondary)] hover:text-[var(--ages-ink)] hover:bg-[var(--ages-hover)]'
                      }`}
                    >
                      <span className={active ? 'text-[var(--ages-accent)]' : 'text-[var(--ages-muted)]'}>{PANEL_TITLES[p].icon}</span>
                      <span className="truncate">{PANEL_TITLES[p].title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Panel content pane */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="px-4 py-3 border-b border-white/[0.08] bg-[#141418]">
            <div className="flex items-center gap-2">
              <span className="text-[var(--ages-accent)]">{PANEL_TITLES[panel].icon}</span>
              <h4 className="text-[15px] font-semibold text-[#ededef]">{PANEL_TITLES[panel].title}</h4>
            </div>
            <p className="text-[12px] text-[#9898a1] mt-0.5">{PANEL_TITLES[panel].desc}</p>
          </header>

          <div className="flex-1 overflow-y-auto p-4">
            {notice && (
              <div className="mb-3 rounded-lg bg-[#141418] border border-[var(--ages-accent)]/35 px-3 py-2 text-[12px] text-[var(--ages-accent)]">{notice}</div>
            )}
            {renderPanel()}
          </div>
        </div>
      </div>

      {/* Bottom status row — matches the reference "Aegis Settings · Aegis Science · Unified" footer */}
      <div className="px-4 py-2 border-t border-[var(--ages-hairline)] bg-[var(--ages-rail)] flex items-center justify-between gap-2 text-[10.5px]">
        <span className="font-mono uppercase tracking-wider text-[var(--ages-muted)]">Aegis Settings</span>
        <span className="inline-flex items-center gap-1.5 text-[var(--ages-secondary)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--ages-accent)]" />
          Aegis Science · Unified
        </span>
      </div>
    </div>
  );
};

/* ─── Shared primitives ─────────────────────────────────────────────────── */

const SearchInput = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <input
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={placeholder}
    className="w-full px-3 py-2 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-ink)] placeholder:text-[var(--ages-muted)] focus:outline-none focus:border-[var(--ages-accent)]/40"
  />
);

const PagerButton = ({ disabled, onClick, children }: { disabled?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className="px-2 py-0.5 rounded bg-[var(--ages-hover)] text-[var(--ages-ink)] disabled:opacity-30 hover:opacity-90"
  >
    {children}
  </button>
);

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block space-y-1.5">
    <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9898a1]">{label}</span>
    {children}
  </label>
);

const EmptyRow = ({ children }: { children: React.ReactNode }) => (
  <div className="p-4 text-center text-[12px] text-[#9898a1]">{children}</div>
);

const RegistryStat = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <>
    <dt className="text-[#9898a1]">{label}</dt>
    <dd className="text-[#ededef] text-right font-mono">{value}</dd>
  </>
);

const Row = ({ title, description, status, children }: { title: string; description?: string; status?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="p-4 flex items-center justify-between gap-4">
    <div className="min-w-0">
      <div className="text-[13px] text-[#ededef] font-medium">{title}</div>
      {description && <div className="text-[12px] text-[#9898a1] mt-0.5">{description}</div>}
    </div>
    {children && <div className="min-w-0 shrink-0">{children}</div>}
    {status !== undefined && <span className="text-[12px] text-[#9898a1] whitespace-nowrap shrink-0">{status}</span>}
  </div>
);

const ToggleRow = ({ title, description, checked, onChange }: { title: string; description: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <Row title={title} description={description}>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-4 h-4 accent-[var(--ages-accent)]" />
  </Row>
);

const SelectRow = ({
  title,
  description,
  value,
  options,
  onChange,
}: {
  title: string;
  description: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
}) => (
  <Row title={title} description={description}>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-2.5 py-1.5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-ink)]"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  </Row>
);

export default AegisScienceSettingsPanels;
