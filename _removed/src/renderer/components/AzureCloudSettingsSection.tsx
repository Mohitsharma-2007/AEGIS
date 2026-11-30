import React, { useEffect, useState } from 'react';
import {
  AudioWaveform,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  ShieldCheck,
  } from 'lucide-react';
import type { AppSettings } from '../../shared/types.js';
import { apiGet, apiPost } from '../lib/api.js';
import { RarePasswordInput } from './RareUiKit.js';

const mkUrl = (parts: string[]) => ['https', '://', parts.join('.')].join('');

const AZURE_REGIONS = [
  { id: 'southindia', label: 'South India (Recommended · Low Latency & Cost)', note: 'Primary region for low-cost Indian student quota' },
  { id: 'eastus2', label: 'East US 2 (Full Realtime Model Catalog)', note: 'Widest availability for gpt-realtime-2.1' },
  { id: 'swedencentral', label: 'Sweden Central (EU Realtime Catalog)', note: 'Alternative Realtime & GPT-5 availability' },
  { id: 'centralindia', label: 'Central India (Legacy)', note: 'Switched away to South India to minimize charges' },
];

const FOUNDRY_MODELS = [
  { id: 'gpt-realtime-2.1', name: 'GPT Realtime 2.1', role: 'Speech-to-Speech + Vision · 128k', tier: 'Realtime Voice' },
  { id: 'gpt-realtime-mini', name: 'GPT Realtime Mini', role: 'Low-Cost Speech-to-Speech · 128k', tier: 'Low Cost' },
  { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini', role: 'Fast Vision + Tools · 1M Context', tier: 'Recommended' },
  { id: 'gpt-5-mini', name: 'GPT-5 Mini', role: 'Cost-Optimized Reasoning', tier: 'Reasoning' },
  { id: 'gpt-4.1', name: 'GPT-4.1', role: 'Flagship Multimodal + Coding', tier: 'Flagship' },
  { id: 'Phi-4-multimodal-instruct', name: 'Phi-4 Multimodal', role: 'Ultra Low-Cost Vision + Audio', tier: 'Budget' },
];

const OAUTH_CONNECTORS = [
  {
    id: 'google',
    name: 'Google Workspace',
    portalUrl: mkUrl(['console', 'cloud', 'google', 'com/apis/credentials']),
    setupNote: 'Create an OAuth 2.0 Client ID and enable Drive, Calendar, Docs, Sheets & Gmail APIs.',
    scopes: 'drive · calendar · docs · sheets · gmail',
  },
  {
    id: 'github',
    name: 'GitHub',
    portalUrl: mkUrl(['github', 'com/settings/developers']),
    setupNote: 'Create an OAuth App and set the callback URL to your Aegis OAuth Callback below.',
    scopes: 'repo · read:user · workflow',
  },
  {
    id: 'entra',
    name: 'Microsoft Entra ID',
    portalUrl: mkUrl(['entra', 'microsoft', 'com']),
    setupNote: 'Register an application for Teams meetings, Outlook calendar, and Microsoft Graph.',
    scopes: 'User.Read · Calendars.ReadWrite · OnlineMeetings',
  },
  {
    id: 'slack',
    name: 'Slack',
    portalUrl: mkUrl(['api', 'slack', 'com/apps']),
    setupNote: 'Create a Slack App and add your callback URL under OAuth & Permissions.',
    scopes: 'chat:write · channels:read · users:read',
  },
];

export const AzureCloudSettingsSection: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [region, setRegion] = useState<string>('southindia');
  const [foundryEndpoint, setFoundryEndpoint] = useState<string>('');
  const [foundryKey, setFoundryKey] = useState<string>('');
  const [foundryModel, setFoundryModel] = useState<string>('gpt-4.1-mini');
  const [realtimeModel, setRealtimeModel] = useState<string>('gpt-realtime-2.1');
  const [voiceMode, setVoiceMode] = useState<'local' | 'foundry_realtime'>('local');
  const [oauthCallbackUrl, setOauthCallbackUrl] = useState<string>('/api/oauth/callback');
  const [connectedProviders, setConnectedProviders] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; label: string } | null>(null);
  const [status, setStatus] = useState('');
  const [oauthStarting, setOauthStarting] = useState<string | null>(null);

  const flash = (msg: string) => {
    setStatus(msg);
    setTimeout(() => setStatus(''), 3400);
  };

  useEffect(() => {
    void apiGet<AppSettings>('/api/settings')
      .then((s) => {
        setSettings(s);
        const f = s.providers?.['microsoft-foundry'];
        if (f?.baseUrl) setFoundryEndpoint(f.baseUrl);
        if (f?.apiKey) setFoundryKey(f.apiKey);
        if (f?.selectedModel) setFoundryModel(f.selectedModel);
        if (f?.visionModel) setRealtimeModel(f.visionModel);
        const savedRegion = localStorage.getItem('aegis.foundry.region') || 'southindia';
        setRegion(savedRegion);
        const savedVoiceMode = (localStorage.getItem('aegis.voice.mode') as 'local' | 'foundry_realtime') || 'local';
        setVoiceMode(savedVoiceMode);
      })
      .catch(() => {});

    void fetch('/api/azure/status')
      .then((r) => r.json())
      .then((res) => {
        if (res?.azure?.oauthCallbackUrl) setOauthCallbackUrl(res.azure.oauthCallbackUrl);
      })
      .catch(() => {});

    void fetch('/api/oauth/status')
      .then((r) => r.json())
      .then((res) => {
        setConnectedProviders(res.connected ? res.connected.map((c: { provider: string }) => c.provider) : []);
      })
      .catch(() => {});
  }, []);

  const saveFoundryConfig = async (activateAsPrimary = false) => {
    if (!settings) return;
    try {
      localStorage.setItem('aegis.foundry.region', region);
      localStorage.setItem('aegis.voice.mode', voiceMode);
    } catch {}
    const nextProviders = {
      ...settings.providers,
      'microsoft-foundry': {
        providerId: 'microsoft-foundry',
        apiKey: foundryKey.trim(),
        baseUrl: foundryEndpoint.trim(),
        selectedModel: foundryModel,
        visionModel: realtimeModel,
      },
    };
    const updated = await apiPost<AppSettings>('/api/settings', {
      ...(activateAsPrimary ? { activeProviderId: 'microsoft-foundry' } : {}),
      providers: nextProviders,
    });
    setSettings(updated);
    flash(
      activateAsPrimary
        ? `Microsoft Foundry (${region}) activated with ${foundryModel}.`
        : `Saved Microsoft Foundry config (${region}).`,
    );
  };

  const testFoundry = async () => {
    setTesting(true);
    try {
      const res = await apiPost<{ live: boolean; models?: unknown[]; error?: string }>(
        '/api/providers/microsoft-foundry/models',
        { apiKey: foundryKey.trim(), baseUrl: foundryEndpoint.trim() },
      );
      if (res.live) {
        setTestResult({ ok: true, label: `Foundry Connected · ${res.models?.length || FOUNDRY_MODELS.length} models` });
      } else {
        setTestResult({ ok: false, label: res.error || 'Add Foundry API key & endpoint to test live' });
      }
    } catch {
      setTestResult({ ok: false, label: 'Could not reach Foundry endpoint' });
    } finally {
      setTesting(false);
    }
  };

  const startOAuth = async (provider: string) => {
    setOauthStarting(provider);
    try {
      const res = await fetch('/api/oauth/start/' + provider, { method: 'POST' }).then((r) => r.json());
      if (res.ok && res.authorizeUrl) {
        window.open(res.authorizeUrl, '_blank');
        flash(`Opened ${provider} sign-in window.`);
      } else {
        flash(res.error || `Configure ${provider} client ID in .env first.`);
      }
    } catch {
      flash(`Could not start ${provider} OAuth.`);
    } finally {
      setTimeout(() => setOauthStarting(null), 900);
    }
  };

  return (
    <section className="space-y-6">
      <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-500/25 px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="text-xs">
            <span className="font-semibold text-emerald-200">Local-First Mode Active · Zero Cloud VM Charges</span>
            <p className="text-[11px] text-emerald-200/75 mt-0.5">
              All Cloud VM overhead is removed from Aegis. Only pay-as-you-go Microsoft Foundry AI models run when you switch to them.
            </p>
          </div>
        </div>
        {status && (
          <span className="px-2.5 py-1 rounded-md bg-[#d96b52]/20 border border-[#d96b52]/35 font-mono text-[10.5px] text-[#f09b87] shrink-0">
            {status}
          </span>
        )}
      </div>

      <div className="rounded-xl bg-[#15151a] border border-white/[0.08] p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#d96b52]" />
              <h3 className="text-[14px] font-semibold text-[#ededef]">Microsoft Foundry (Azure AI Models)</h3>
            </div>
            <p className="text-[11.5px] text-[#8c8c96] mt-0.5">
              Connect your Microsoft Foundry resource (South India recommended) for Hey Clicky-style{' '}
              <span className="font-mono text-[#ededef]">gpt-realtime-2.1</span> voice &amp; multimodal models.
            </p>
          </div>
          {testResult && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[10px] ${
                testResult.ok
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${testResult.ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              {testResult.label}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <label className="space-y-1.5">
            <span className="text-[11px] font-medium text-[#9898a1]">Azure Region</span>
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[#ededef] focus:outline-none focus:border-[#d96b52]/55"
            >
              {AZURE_REGIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[11px] font-medium text-[#9898a1]">Foundry API Key</span>
            <RarePasswordInput
              value={foundryKey}
              onChange={(val) => setFoundryKey(val)}
              placeholder="Paste Microsoft Foundry key..."
              className="w-full"
            />
          </label>

          <label className="space-y-1.5 md:col-span-2">
            <span className="text-[11px] font-medium text-[#9898a1]">Microsoft Foundry Endpoint URL</span>
            <input
              value={foundryEndpoint}
              onChange={(e) => setFoundryEndpoint(e.target.value)}
              placeholder="Paste your Foundry /models or Azure OpenAI endpoint URL"
              className="w-full h-9 px-3 rounded-lg bg-[#0d0d10] border border-white/[0.08] font-mono text-[11.5px] text-[#ededef] focus:outline-none focus:border-[#d96b52]/55"
            />
          </label>
        </div>

        <div className="pt-2 border-t border-white/[0.06] space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7c7c85]">
            Hey Aegis Voice Architecture (Cost Control)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setVoiceMode('local')}
              className={`p-3 rounded-xl border text-left transition space-y-1 ${
                voiceMode === 'local'
                  ? 'bg-[#d96b52]/12 border-[#d96b52]/55 text-[#ededef]'
                  : 'bg-[#101014] border-white/[0.07] text-[#9898a1] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-[12.5px]">
                  <Mic className="w-3.5 h-3.5 text-[#d96b52]" /> Local GPU Voice (Free)
                </span>
                {voiceMode === 'local' && <CheckCircle2 className="w-3.5 h-3.5 text-[#d96b52]" />}
              </div>
              <p className="text-[11px] text-[#7c7c85]">
                Kokoro-82M + faster-whisper CUDA on RTX 5050. Unlimited Hindi &amp; English at zero cost.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setVoiceMode('foundry_realtime')}
              className={`p-3 rounded-xl border text-left transition space-y-1 ${
                voiceMode === 'foundry_realtime'
                  ? 'bg-[#d96b52]/12 border-[#d96b52]/55 text-[#ededef]'
                  : 'bg-[#101014] border-white/[0.07] text-[#9898a1] hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-[12.5px]">
                  <AudioWaveform className="w-3.5 h-3.5 text-sky-400" /> Foundry gpt-realtime-2.1
                </span>
                {voiceMode === 'foundry_realtime' && <CheckCircle2 className="w-3.5 h-3.5 text-[#d96b52]" />}
              </div>
              <p className="text-[11px] text-[#7c7c85]">
                Native speech-to-speech reasoning + live vision input (Hey Clicky style) via Microsoft Foundry.
              </p>
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-white/[0.06] space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7c7c85]">
            Foundry Model Catalog (Click to Select Chat / Realtime Model)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {FOUNDRY_MODELS.map((m) => {
              const isSelected = foundryModel === m.id || realtimeModel === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (m.id.includes('realtime')) setRealtimeModel(m.id);
                    else setFoundryModel(m.id);
                  }}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    isSelected
                      ? 'bg-[#d96b52]/10 border-[#d96b52]/50 text-[#ededef]'
                      : 'bg-[#101014] border-white/[0.07] text-[#a1a1aa] hover:border-white/[0.15]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-[12px] truncate">{m.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.06] font-mono text-[9px] text-[#9898a1] shrink-0">
                      {m.tier}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#7c7c85] mt-0.5 truncate">{m.role}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => void testFoundry()}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[#ededef] transition disabled:opacity-50"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Test Foundry</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveFoundryConfig(false)}
              className="px-3.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[#ededef] font-medium transition"
            >
              Save Settings
            </button>
            <button
              type="button"
              onClick={() => void saveFoundryConfig(true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white font-medium transition"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Use Foundry Now</span>
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-[13px] font-semibold text-[#ededef]">OAuth App Connectors</h4>
            <p className="text-[11.5px] text-[#7c7c85]">Connect Google Workspace, GitHub, Microsoft 365 &amp; Slack via OAuth 2.0.</p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#15151a] border border-white/[0.07] font-mono text-[10.5px] text-[#9898a1]">
            <KeyRound className="w-3 h-3 text-[#d96b52]" />
            <span className="truncate max-w-[240px]">{oauthCallbackUrl}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(oauthCallbackUrl);
                flash('Copied OAuth callback URL.');
              }}
              className="p-0.5 hover:text-white"
              title="Copy callback URL"
            >
              <Copy className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          {OAUTH_CONNECTORS.map((conn) => {
            const isConnected = connectedProviders.includes(conn.id);
            return (
              <div
                key={conn.id}
                className="rounded-xl bg-[#15151a] border border-white/[0.07] p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#ededef] flex items-center gap-1.5">
                      {isConnected ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-[#7c7c85]" />
                      )}
                      {conn.name}
                    </span>
                    <a
                      href={conn.portalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[10.5px] text-[#8c8c96] hover:text-[#ededef]"
                    >
                      Console <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <p className="text-[11px] text-[#7c7c85] leading-relaxed">{conn.setupNote}</p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.05]">
                  <span className="font-mono text-[9.5px] text-[#64646d] truncate">{conn.scopes}</span>
                  <button
                    type="button"
                    onClick={() => void startOAuth(conn.id)}
                    disabled={oauthStarting === conn.id}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition shrink-0 ${
                      isConnected
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/[0.07] hover:bg-white/[0.13] text-[#ededef]'
                    }`}
                  >
                    {oauthStarting === conn.id ? 'Opening…' : isConnected ? 'Reconnect' : 'Connect'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
