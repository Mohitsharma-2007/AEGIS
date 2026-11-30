import React, { useEffect, useState } from 'react';
import {
  Award,
  Check,
  Compass,
  Film,
  Monitor,
  Palette,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import type { AppSettings, ModelDescriptor, ProviderDefinition } from '../../shared/types.js';
import { apiGet, apiPost } from '../lib/api.js';

interface Props {
  settings: AppSettings;
  onComplete: (updated: AppSettings) => void;
  onClose: () => void;
  onOpenIntroVideo?: () => void;
  onStartGuidedTour?: () => void;
}

interface SystemProfile {
  ok?: boolean;
  windowsUsername?: string;
  detectedDisplayName?: string;
  hostname?: string;
  platform?: string;
  detected?: {
    cpuModel?: string;
    cpuCores?: number;
    totalRamGb?: number;
    osRelease?: string;
    arch?: string;
  };
}

const CURSOR_SWATCHES = [
  { name: 'Aegis Coral', hex: '#d96b52' },
  { name: 'Sky Pulse', hex: '#38bdf8' },
  { name: 'Emerald Mint', hex: '#34d399' },
  { name: 'Amber Gold', hex: '#f5b544' },
  { name: 'Violet Signal', hex: '#a78bfa' },
  { name: 'Crisp Ivory', hex: '#f4f4f6' },
];

const THEME_OPTIONS: Array<{
  id: 'obsidian-coral' | 'midnight-blue' | 'emerald-dark' | 'clean-light';
  label: string;
  accent: string;
  surface: string;
}> = [
  { id: 'obsidian-coral', label: 'Obsidian Coral', accent: '#d96b52', surface: '#0e0e11' },
  { id: 'midnight-blue', label: 'Midnight Slate', accent: '#38bdf8', surface: '#0b101b' },
  { id: 'emerald-dark', label: 'Carbon Mint', accent: '#34d399', surface: '#0c1210' },
  { id: 'clean-light', label: 'Studio Light', accent: '#d96b52', surface: '#f7f7f9' },
];

/**
 * First-run setup.
 *
 * There is deliberately no account step: Aegis is a local app, so the user
 * should be working within one screen of launch. The only thing that can
 * actually block the product is a missing model key, so that is the step the
 * wizard spends its time on.
 */
export const OnboardingModal: React.FC<Props> = ({
  settings,
  onComplete,
  onClose,
  onOpenIntroVideo,
  onStartGuidedTour,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Profile — detected from the Windows account, editable, never required.
  const [userName, setUserName] = useState(settings.userProfile?.name || '');
  const [detectedOsUser, setDetectedOsUser] = useState('');
  const [system, setSystem] = useState<SystemProfile | null>(null);
  const [judgeMode, setJudgeMode] = useState(settings.userProfile?.role === 'judge');

  // Provider & Model (API-first: judges and users never need Gemini Web MCP)
  const [providerQuery, setProviderQuery] = useState('');
  const [providers, setProviders] = useState<ProviderDefinition[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState(
    settings.activeProviderId || 'openrouter',
  );
  const [apiKey, setApiKey] = useState(settings.providers[settings.activeProviderId]?.apiKey || '');
  const [models, setModels] = useState<ModelDescriptor[]>([]);
  const [selectedModel, setSelectedModel] = useState(
    settings.providers[settings.activeProviderId]?.selectedModel || '',
  );
  const [loadingModels, setLoadingModels] = useState(false);

  // Theme, Cursor Color & Windows Setup
  const [theme, setTheme] = useState<'obsidian-coral' | 'midnight-blue' | 'emerald-dark' | 'clean-light'>(
    settings.userProfile?.theme || 'obsidian-coral',
  );
  const [cursorColor, setCursorColor] = useState(settings.userProfile?.cursorColor || '#d96b52');
  const [launchAtLogin, setLaunchAtLogin] = useState(Boolean(settings.userProfile?.launchAtLogin));
  const [shareScreen, setShareScreen] = useState(settings.shareScreenEnabled);
  const [autoApproveAll, setAutoApproveAll] = useState(Boolean(settings.permissions?.autoApproveAll));
  const [launchTourAfterSave, setLaunchTourAfterSave] = useState(true);

  // Detect the Windows profile so the name field arrives pre-filled.
  useEffect(() => {
    void apiGet<SystemProfile>('/api/system/profile')
      .then((res) => {
        setSystem(res);
        const detected = res?.detectedDisplayName || res?.detected?.cpuModel || '';
        if (res?.detectedDisplayName) setDetectedOsUser(res.windowsUsername || res.detectedDisplayName);
        if (!settings.userProfile?.name && res?.detectedDisplayName) {
          setUserName(res.detectedDisplayName);
        }
        return detected;
      })
      .catch(() => {});
  }, [settings.userProfile?.name]);

  // Load providers
  useEffect(() => {
    void apiGet<{ providers: ProviderDefinition[] }>(
      `/api/providers?q=${encodeURIComponent(providerQuery)}`,
    )
      .then((r) => {
        setProviders(r.providers || []);
        const current = (r.providers || []).find((p) => p.id === selectedProviderId);
        if (current && models.length === 0) {
          setModels(current.defaultModels || []);
          if (!selectedModel && current.defaultModels?.[0]) {
            setSelectedModel(current.defaultModels[0].id);
          }
        }
      })
      .catch(() => {});
  }, [providerQuery, selectedProviderId]);

  // Mirror the chosen accent onto the live cursor HUD as it changes.
  useEffect(() => {
    try {
      (
        window as unknown as {
          agesDesktop?: {
            setCursorPhase?: (p: { phase: string; label?: string; accent?: string }) => void;
          };
        }
      ).agesDesktop?.setCursorPhase?.({ phase: 'standby', accent: cursorColor });
    } catch {}
  }, [cursorColor]);

  const activeDef = providers.find((p) => p.id === selectedProviderId);

  const applyHackathonJudgePreset = () => {
    setJudgeMode(true);
    setUserName((prev) => prev || 'Hackathon Judge');
    const preferred =
      providers.find((p) => p.id === 'nvidia-nim') ||
      providers.find((p) => p.id === 'openrouter') ||
      providers.find((p) => p.id === 'groq');
    if (preferred) {
      setSelectedProviderId(preferred.id);
      setApiKey(settings.providers[preferred.id]?.apiKey || '');
      setModels(preferred.defaultModels || []);
      const bestModel =
        preferred.defaultModels?.find((m) =>
          /70b|llama-3\.3|qwen|claude|gpt-4o|gemini-2\.5/i.test(m.id),
        ) || preferred.defaultModels?.[0];
      if (bestModel) setSelectedModel(bestModel.id);
    }
    setAutoApproveAll(true);
    setLaunchTourAfterSave(true);
  };

  const fetchLiveModels = async () => {
    setLoadingModels(true);
    try {
      const res = await apiPost<{ live: boolean; models: ModelDescriptor[] }>(
        `/api/providers/${selectedProviderId}/models`,
        { apiKey, baseUrl: activeDef?.baseUrl },
      );
      if (Array.isArray(res.models) && res.models.length > 0) {
        setModels(res.models);
        if (!res.models.some((m) => m.id === selectedModel)) {
          setSelectedModel(res.models[0].id);
        }
      }
    } finally {
      setLoadingModels(false);
    }
  };

  const finishOnboarding = async () => {
    const chosenModel = selectedModel || models[0]?.id || 'default';
    const updated = await apiPost<AppSettings>('/api/settings', {
      activeProviderId: selectedProviderId,
      providers: {
        ...settings.providers,
        [selectedProviderId]: {
          providerId: selectedProviderId,
          apiKey,
          baseUrl: activeDef?.baseUrl,
          selectedModel: chosenModel,
          visionModel: chosenModel,
          threeDModel: chosenModel,
          keylessMode: !activeDef?.requiresKey,
        },
      },
      modelRoles: {
        ...(settings.modelRoles || {
          daily: { providerId: selectedProviderId, modelId: chosenModel },
          vision: { providerId: selectedProviderId, modelId: chosenModel },
          visual3d: { providerId: selectedProviderId, modelId: chosenModel },
          coding: { providerId: selectedProviderId, modelId: chosenModel },
        }),
        daily: { providerId: selectedProviderId, modelId: chosenModel },
        vision: { providerId: selectedProviderId, modelId: chosenModel },
        coding: { providerId: selectedProviderId, modelId: chosenModel },
      },
      shareScreenEnabled: shareScreen,
      permissions: {
        ...settings.permissions,
        autoApproveAll,
        confirmDestructive: !autoApproveAll,
      },
      userProfile: {
        ...settings.userProfile,
        name: userName.trim() || detectedOsUser || 'Aegis User',
        role: judgeMode ? 'judge' : 'user',
        // No account is created; the desktop app runs as the local user.
        authMethod: judgeMode ? 'hackathon-judge' : 'local',
        cursorColor,
        theme,
        launchAtLogin,
      },
      onboardingCompleted: true,
    });
    onComplete(updated);
    if (launchTourAfterSave && onStartGuidedTour) {
      onStartGuidedTour();
    }
  };

  const hasKey = Boolean(apiKey.trim()) || activeDef?.requiresKey === false;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#141418] border border-white/[0.1] shadow-[0_24px_80px_rgba(0,0,0,0.8)] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.07] bg-[#0e0e11]">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aegis-logo-dark.svg"
              alt="Aegis"
              className="w-9 h-9 rounded-lg object-cover border border-white/10"
            />
            <div>
              <h2 className="text-sm font-semibold text-[#f4f4f6]">Set up Aegis</h2>
              <p className="text-xs text-[#9898a1]">
                No account needed — confirm your profile, connect a model, done.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenIntroVideo && (
              <button
                type="button"
                onClick={onOpenIntroVideo}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#d96b52]/15 hover:bg-[#d96b52]/25 border border-[#d96b52]/35 text-[11px] font-medium text-[#f4f4f6] transition"
              >
                <Film className="w-3.5 h-3.5 text-[#d96b52]" />
                <span>Intro Reel</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.06]"
              aria-label="Close setup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Step Tabs */}
        <div className="px-6 pt-4 grid grid-cols-3 gap-2 text-xs">
          {[
            [1, '1. Your Profile'],
            [2, '2. Model Access'],
            [3, '3. Look & Windows'],
          ].map(([num, label]) => (
            <button
              key={num as number}
              type="button"
              onClick={() => setStep(num as 1 | 2 | 3)}
              className={`py-2 px-3 rounded-lg border text-left transition ${
                step === num
                  ? 'bg-[#d96b52]/15 border-[#d96b52]/55 text-[#f4f4f6] font-medium'
                  : 'bg-[#0e0e11] border-white/[0.07] text-[#9898a1] hover:border-white/[0.15]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[68vh] overflow-y-auto">
          {step === 1 && (
            <div className="space-y-4">
              {/* Hackathon Judge Quick-Start */}
              <div className="p-3.5 rounded-xl bg-[#0e0e11] border border-[#d96b52]/30 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Award className="w-4 h-4 text-[#d96b52] mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-[#f4f4f6]">
                      Hackathon Judge Mode
                    </div>
                    <div className="text-[11px] text-[#9898a1] mt-0.5">
                      Pre-selects the strongest API model, allows actions, and starts the guided
                      tour. No Gemini Web setup.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={applyHackathonJudgePreset}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    judgeMode
                      ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
                      : 'bg-[#d96b52] hover:bg-[#e07a63] text-white'
                  }`}
                >
                  {judgeMode ? 'Judge Mode On' : 'Judge Quick-Start'}
                </button>
              </div>

              <div>
                <label className="flex items-center justify-between text-[11px] text-[#9898a1] mb-1">
                  <span className="inline-flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5 text-[#d96b52]" /> Display Name
                  </span>
                  {detectedOsUser && (
                    <span className="font-mono text-[10px] text-emerald-400">
                      Detected: {detectedOsUser}
                    </span>
                  )}
                </label>
                <input
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Auto-detected from your Windows account"
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#f4f4f6]"
                />
              </div>

              {system?.detected && (
                <div className="rounded-xl bg-[#0e0e11] border border-white/[0.08] p-3 text-[11px] text-[#9898a1]">
                  <div className="text-[10px] uppercase tracking-wider text-[#71717a] mb-1.5">
                    This machine
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[10.5px]">
                    <span>OS</span>
                    <span className="text-[#c7c7d1] truncate">
                      {system.platform} {system.detected.osRelease}
                    </span>
                    <span>CPU</span>
                    <span className="text-[#c7c7d1] truncate">
                      {system.detected.cpuModel} · {system.detected.cpuCores} cores
                    </span>
                    <span>Memory</span>
                    <span className="text-[#c7c7d1]">{system.detected.totalRamGb} GB</span>
                    <span>Arch</span>
                    <span className="text-[#c7c7d1]">{system.detected.arch}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-3 top-2.5" />
                <input
                  value={providerQuery}
                  onChange={(e) => setProviderQuery(e.target.value)}
                  placeholder="Search providers (NVIDIA NIM, OpenRouter, Groq, Gemini API, Ollama)..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#f4f4f6] focus:outline-none focus:border-[#d96b52]/60"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto pr-1">
                {providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedProviderId(p.id);
                      setApiKey(settings.providers[p.id]?.apiKey || '');
                      setModels(p.defaultModels || []);
                      setSelectedModel(
                        settings.providers[p.id]?.selectedModel || p.defaultModels?.[0]?.id || '',
                      );
                    }}
                    className={`p-2.5 rounded-lg border text-left transition ${
                      selectedProviderId === p.id
                        ? 'bg-[#d96b52]/15 border-[#d96b52] text-[#f4f4f6]'
                        : 'bg-[#0e0e11] border-white/[0.07] text-[#a1a1aa] hover:border-white/[0.18]'
                    }`}
                  >
                    <div className="font-medium text-xs truncate">{p.name}</div>
                    <div className="text-[10px] font-mono text-[#71717a] mt-0.5">
                      {!p.requiresKey ? 'keyless / local' : p.protocol}
                    </div>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[11px] text-[#9898a1] mb-1">
                  API Key {!activeDef?.requiresKey && '(optional for local / keyless)'}
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={!activeDef?.requiresKey ? 'Optional...' : 'Paste provider API key...'}
                  className="w-full px-3 py-2 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#f4f4f6]"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#f4f4f6]"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.vision ? '· Vision' : ''} {m.free ? '· Free' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void fetchLiveModels()}
                  disabled={loadingModels}
                  className="px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-[#f4f4f6]"
                >
                  {loadingModels ? 'Loading...' : 'Refresh Models'}
                </button>
              </div>

              <p className={`text-[11px] ${hasKey ? 'text-emerald-400' : 'text-amber-400'}`}>
                {hasKey
                  ? 'Model access configured — you can chat, see, and act immediately.'
                  : 'Add a key to enable replies. Everything else in Aegis works without one.'}
              </p>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3.5">
              {/* Theme Picker */}
              <div className="p-3.5 rounded-xl bg-[#0e0e11] border border-white/[0.08] space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f4f4f6]">
                  <Palette className="w-3.5 h-3.5 text-[#d96b52]" />
                  <span>Application Theme</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className={`p-2 rounded-lg border text-left transition flex items-center gap-2 ${
                        theme === t.id
                          ? 'border-[#d96b52] bg-[#d96b52]/15 text-[#f4f4f6]'
                          : 'border-white/[0.07] bg-[#141418] text-[#9898a1]'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: t.accent }}
                      />
                      <span className="text-[11px] font-medium truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Cursor Color Picker */}
              <div className="p-3.5 rounded-xl bg-[#0e0e11] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#f4f4f6]">Cursor Accent Color</span>
                  <span className="font-mono text-[11px] text-[#9898a1]">{cursorColor}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {CURSOR_SWATCHES.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setCursorColor(c.hex)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition ${
                        cursorColor.toLowerCase() === c.hex.toLowerCase()
                          ? 'border-white/50 bg-white/[0.1] text-white'
                          : 'border-white/[0.07] bg-[#141418] text-[#9898a1]'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: c.hex, boxShadow: `0 0 8px ${c.hex}` }}
                      />
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Windows Controls */}
              <div className="space-y-2">
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#0e0e11] border border-white/[0.08] cursor-pointer">
                  <div className="flex items-start gap-2.5">
                    <Monitor className="w-4 h-4 text-[#d96b52] mt-0.5" />
                    <div>
                      <div className="text-xs font-semibold text-[#f4f4f6]">
                        Screen Region Capture (Ctrl+Alt)
                      </div>
                      <div className="text-[11px] text-[#9898a1]">
                        Highlight any area to capture context for 2D diagrams or 3D explanations.
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={shareScreen}
                    onChange={(e) => setShareScreen(e.target.checked)}
                    className="w-4 h-4 accent-[#d96b52]"
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl bg-[#0e0e11] border border-white/[0.08] cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#f4f4f6]">
                      Start Aegis with Windows &amp; Guided Tour
                    </div>
                    <div className="text-[11px] text-[#9898a1]">
                      Keep the tray resident and open the feature tour right after setup.
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[10.5px] text-[#9898a1]">Startup</span>
                    <input
                      type="checkbox"
                      checked={launchAtLogin}
                      onChange={(e) => setLaunchAtLogin(e.target.checked)}
                      className="w-4 h-4 accent-[#d96b52]"
                    />
                    <span className="text-[10.5px] text-[#9898a1]">Tour</span>
                    <input
                      type="checkbox"
                      checked={launchTourAfterSave}
                      onChange={(e) => setLaunchTourAfterSave(e.target.checked)}
                      className="w-4 h-4 accent-[#d96b52]"
                    />
                  </div>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-white/[0.07] bg-[#0e0e11]">
          <button
            type="button"
            onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : 1))}
            disabled={step === 1}
            className="px-3.5 py-1.5 rounded-lg bg-white/[0.05] text-xs text-[#a1a1aa] disabled:opacity-40"
          >
            Back
          </button>

          <div className="flex items-center gap-2">
            {onStartGuidedTour && step === 3 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartGuidedTour();
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-[#f4f4f6]"
              >
                <Compass className="w-3.5 h-3.5 text-[#d96b52]" />
                <span>Tour Now</span>
              </button>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3)}
                className="px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white font-medium text-xs"
              >
                Continue
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void finishOnboarding()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white font-medium text-xs"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Start Aegis</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
