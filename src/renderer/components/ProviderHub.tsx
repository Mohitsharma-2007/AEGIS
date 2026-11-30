import React, { useEffect, useState } from 'react';
import { Check, KeyRound, RefreshCw, Search, ShieldCheck, Eye, Zap } from 'lucide-react';
import type { AppSettings, ModelDescriptor, ProviderDefinition } from '../../shared/types.js';
import { apiGet, apiPost } from '../lib/api.js';

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
}

export const ProviderHub: React.FC<Props> = ({ settings, onSettingsUpdated }) => {
  const [query, setQuery] = useState('');
  const [providers, setProviders] = useState<ProviderDefinition[]>([]);
  const [selectedId, setSelectedId] = useState(settings.activeProviderId || 'openrouter');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [keylessMode, setKeylessMode] = useState(false);
  const [models, setModels] = useState<ModelDescriptor[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    void apiGet<{ providers: ProviderDefinition[] }>(`/api/providers?q=${encodeURIComponent(query)}`).then((r) => setProviders(r.providers));
  }, [query]);

  const activeDef = providers.find((p) => p.id === selectedId) ?? providers[0];

  useEffect(() => {
    if (!activeDef) return;
    const saved = settings.providers[activeDef.id];
    setApiKey(saved?.apiKey || '');
    setBaseUrl(saved?.baseUrl || activeDef.baseUrl || '');
    setKeylessMode(Boolean(saved?.keylessMode || !activeDef.requiresKey));
    setSelectedModel(saved?.selectedModel || activeDef.defaultModels[0]?.id || '');
    setVisionModel(saved?.visionModel || activeDef.defaultModels.find((m) => m.vision)?.id || activeDef.defaultModels[0]?.id || '');
    setModels(activeDef.defaultModels);
    setStatusMsg('');
  }, [selectedId, activeDef?.id]);

  const fetchLiveModels = async () => {
    if (!activeDef) return;
    setLoadingModels(true);
    setStatusMsg('Connecting and discovering live models...');
    try {
      const res = await apiPost<{ live: boolean; models: ModelDescriptor[]; error?: string }>(`/api/providers/${activeDef.id}/models`, {
        apiKey,
        baseUrl,
      });
      setModels(res.models);
      if (res.models.length && !res.models.some((m) => m.id === selectedModel)) {
        setSelectedModel(res.models[0].id);
      }
      setStatusMsg(res.live ? `Loaded ${res.models.length} live models from ${activeDef.name}.` : res.error || 'Showing built-in catalog.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Model discovery failed.');
    } finally {
      setLoadingModels(false);
    }
  };

  const saveProvider = async () => {
    if (!activeDef) return;
    const next = await apiPost<AppSettings>('/api/settings', {
      activeProviderId: activeDef.id,
      providers: {
        ...settings.providers,
        [activeDef.id]: {
          providerId: activeDef.id,
          apiKey,
          baseUrl,
          selectedModel,
          visionModel,
          threeDModel: selectedModel,
          keylessMode,
        },
      },
    });
    onSettingsUpdated(next);
    setStatusMsg(`Saved & activated ${activeDef.name} (${selectedModel}).`);
  };

  return (
    <div className="grid h-full grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Searchable Provider List */}
      <div className="lg:col-span-5 flex flex-col gap-3 rounded-2xl ages-glass p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">LLM Provider Directory</h2>
            <p className="text-xs text-slate-400">Search pinned, cloud, local GPU, or keyless stealth routers</p>
          </div>
          <span className="rounded-full bg-amber-500/15 border border-amber-400/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
            {providers.length} Providers
          </span>
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search OpenRouter, Groq, NVIDIA NIM, Inception, Stealth, Ollama..."
            className="w-full rounded-xl border border-white/10 bg-[#090b10] py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto pr-1 max-h-[540px]">
          {providers.map((p) => {
            const isCurrent = settings.activeProviderId === p.id;
            const isPicked = selectedId === p.id;
            return (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`w-full text-left rounded-xl border p-3 transition ${
                  isPicked ? 'border-amber-400 bg-amber-500/10' : 'border-white/8 bg-[#0d111c] hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{p.name}</span>
                  <div className="flex items-center gap-1">
                    {!p.requiresKey && (
                      <span className="rounded-full bg-cyan-500/15 border border-cyan-400/30 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
                        No Key Needed
                      </span>
                    )}
                    {isCurrent && (
                      <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        Active
                      </span>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[11px] text-slate-400 line-clamp-2">{p.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Key Entry + Live Model Loader */}
      {activeDef && (
        <div className="lg:col-span-7 flex flex-col gap-4 rounded-2xl ages-glass p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-white">{activeDef.name}</h3>
                <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-300">{activeDef.protocol}</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{activeDef.description}</p>
              {activeDef.fallbackNote && <p className="mt-1 text-[11px] text-amber-300/90">Note: {activeDef.fallbackNote}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-medium text-slate-300">
                <KeyRound className="h-3.5 w-3.5 text-amber-400" /> API Key {(!activeDef.requiresKey || keylessMode) && '(Optional / Keyless)'}
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={activeDef.requiresKey ? `Paste ${activeDef.name} API key...` : 'No API key required'}
                className="w-full rounded-xl border border-white/10 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Endpoint Base URL</label>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="Enter OpenAI / Anthropic compatible base URL"
                className="w-full rounded-xl border border-white/10 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" checked={keylessMode} onChange={(e) => setKeylessMode(e.target.checked)} className="accent-cyan-400" />
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" /> Stealth / Keyless Optional-Auth Mode
            </label>

            <button
              onClick={() => void fetchLiveModels()}
              disabled={loadingModels}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
              {loadingModels ? 'Fetching Models...' : 'Fetch Live Models'}
            </button>
          </div>

          {/* Model Selection */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-medium text-slate-300">
                <Zap className="h-3.5 w-3.5 text-amber-400" /> Active Chat & 3D Brain Model
              </label>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.vision ? '[Vision]' : ''} {m.free ? '[Free]' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-medium text-slate-300">
                <Eye className="h-3.5 w-3.5 text-cyan-400" /> Screen Vision Model
              </label>
              <select
                value={visionModel}
                onChange={(e) => setVisionModel(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[#090b10] px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-auto flex items-center justify-between gap-3 border-t border-white/10 pt-3">
            <span className="text-xs text-cyan-300">{statusMsg || 'Keys are stored locally in D:\\Ages\\data\\ages.db.'}</span>
            <button
              onClick={() => void saveProvider()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 transition"
            >
              <Check className="h-4 w-4" /> Save & Activate Provider
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
