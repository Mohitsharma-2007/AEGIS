import React, { useEffect, useState } from 'react';
import {
  FileText,
  KeyRound,
  Link2,
  Plus,
  Shield,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  DroppedFileRecord,
  NotchSettingsConfig,
  SessionBridgeRecord,
  VaultSecretRecord,
} from '../../shared/types.js';
import { apiDelete, apiGet, apiPost } from '../lib/api.js';

interface Props {
  settings: AppSettings;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  /**
   * 'notch' renders only the Notch/Dynamic-Island widgets (General & Theme).
   * 'vault' renders only files + credential vault (kept for compatibility).
   * 'all' renders everything (default).
   */
  mode?: 'all' | 'notch' | 'vault';
}

const DEFAULT_NOTCH: NotchSettingsConfig = {
  style: 'attached',
  glassOpacity: 0.86,
  enableMediaWidget: true,
  enableLyrics: true,
  enableCalendarWidget: true,
  enableTelemetryWidget: true,
  enableTasksWidget: true,
  enableFileTray: true,
  spotifyClientId: '',
};

export const WorkspaceExtras: React.FC<Props> = ({ settings, onSaveSettings, mode = 'all' }) => {
  const notch = { ...DEFAULT_NOTCH, ...(settings.notch || {}) };

  const [files, setFiles] = useState<DroppedFileRecord[]>([]);
  const [secrets, setSecrets] = useState<VaultSecretRecord[]>([]);
  const [sessions, setSessions] = useState<SessionBridgeRecord[]>([]);

  // Secret Vault form
  const [secLabel, setSecLabel] = useState('');
  const [secService, setSecService] = useState('');
  const [secUser, setSecUser] = useState('');
  const [secVal, setSecVal] = useState('');

  // Session Bridge form
  const [sessProvider, setSessProvider] = useState<'gemini-web' | 'chatgpt-web' | 'cloudflare-mcp' | 'custom'>('gemini-web');
  const [sessLabel, setSessLabel] = useState('Primary Session');
  const [sessId, setSessId] = useState('');
  const [sessEndpoint, setSessEndpoint] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [previewExpanded, setPreviewExpanded] = useState(true);

  const refreshAll = async () => {
    try {
      const [fRes, vRes] = await Promise.all([
        apiGet<{ files: DroppedFileRecord[] }>('/api/files'),
        apiGet<{ secrets: VaultSecretRecord[]; sessions: SessionBridgeRecord[] }>('/api/vault'),
      ]);
      setFiles(fRes.files || []);
      setSecrets(vRes.secrets || []);
      setSessions(vRes.sessions || []);
    } catch {}
  };

  useEffect(() => {
    void refreshAll();
  }, []);

  const updateNotch = async (patch: Partial<NotchSettingsConfig>) => {
    const next = { ...notch, ...patch };
    await onSaveSettings({ notch: next });
    if (patch.style) {
      const desktop = (window as unknown as { agesDesktop?: { setNotchStyle?: (s: string) => void } }).agesDesktop;
      desktop?.setNotchStyle?.(patch.style);
    }
  };

  const handleFileUpload = (fileList: FileList | null) => {
    if (!fileList?.length) return;
    Array.from(fileList).forEach((file) => {
      const reader = new FileReader();
      reader.onload = async () => {
        const res = await apiPost<{ ok: boolean; file: DroppedFileRecord }>('/api/files/drop', {
          name: file.name,
          originalPath: (file as unknown as { path?: string }).path || file.name,
          mime: file.type || 'application/octet-stream',
          contentBase64: typeof reader.result === 'string' ? reader.result : '',
          source: 'workspace',
        });
        setStatusMsg(res.file.isDuplicate ? `Duplicate detected: ${res.file.name}` : `Saved & indexed: ${res.file.name}`);
        void refreshAll();
      };
      reader.readAsDataURL(file);
    });
  };

  return (
    <div className={mode === 'notch' ? 'space-y-4' : 'space-y-8 pt-6 border-t border-white/[0.06]'}>
      {statusMsg && (
        <div className="px-3 py-2 rounded-lg bg-[#d96b52]/15 border border-[#d96b52]/35 text-xs text-[#ededef] font-mono">
          {statusMsg}
        </div>
      )}

      {/* 1. Notch & Floating Dynamic Island Settings */}
      {mode !== 'vault' && (
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#d96b52]" />
            <h3 className="text-[15px] font-semibold text-[#ededef]">Notch &amp; Floating Dynamic Island</h3>
          </div>
          <button
            type="button"
            onClick={() => setPreviewExpanded((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-[#ededef]"
          >
            Preview: {previewExpanded ? 'Expanded' : 'Collapsed'}
          </button>
        </div>

        {/* Live 1:1 Interactive Visual Notch Preview */}
        <div
          className="relative rounded-xl border border-white/[0.08] overflow-hidden min-h-[256px] flex flex-col items-center"
          style={{
            background:
              'radial-gradient(circle at 18% 22%, rgba(217,107,82,0.38), transparent 52%), radial-gradient(circle at 82% 76%, rgba(56,189,248,0.32), transparent 55%), linear-gradient(135deg, #10131e 0%, #181422 100%)',
          }}
        >
          <div className={`w-full flex items-start justify-center transition-all duration-300 ${notch.style === 'floating' ? 'pt-3.5' : 'pt-0'}`}>
            <div className="flex items-start justify-center">
              {notch.style === 'attached' && (
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 18 18"
                  className="shrink-0"
                  style={{ fill: `rgba(11, 12, 16, ${Math.max(0.75, notch.glassOpacity)})` }}
                >
                  <path d="M0 0 H18 V18 C18 8 10 0 0 0 Z" />
                </svg>
              )}

              <div
                style={{
                  backgroundColor: `rgba(11, 12, 16, ${Math.max(0.75, notch.glassOpacity)})`,
                  backdropFilter: 'blur(24px) saturate(1.7)',
                }}
                className={`transition-all duration-300 border border-white/[0.12] shadow-xl overflow-hidden ${
                  previewExpanded
                    ? notch.style === 'floating'
                      ? 'w-[460px] rounded-[26px] p-3'
                      : 'w-[460px] border-t-0 rounded-b-[26px] p-3'
                    : notch.style === 'floating'
                      ? 'w-[248px] h-[34px] rounded-full px-3 flex items-center justify-between'
                      : 'w-[248px] h-[32px] border-t-0 rounded-b-[18px] px-3 flex items-center justify-between'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full text-[10.5px]">
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 h-4 rounded-full bg-[#BA5B45] inline-flex items-center justify-center text-[8px] text-white font-bold">A</span>
                    <span className="font-semibold text-[#F6F3EF]">Ages</span>
                    {!previewExpanded && notch.enableMediaWidget && (
                      <span className="text-emerald-300 font-mono text-[9.5px]">QUEEN · Armaan Gill</span>
                    )}
                  </div>
                  <span className="font-mono text-[9.5px] text-[#9898a1]">05:10 PM</span>
                </div>

                {previewExpanded && (
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center justify-between text-[9px]">
                      <div className="flex items-center gap-1">
                        <span className="px-2 py-0.5 rounded-full bg-[#d96b52] text-white font-semibold">Talk</span>
                        <span className="px-2 py-0.5 rounded-full bg-white/10 text-white/80">Aegis Drawing</span>
                      </div>
                      <div className="flex items-center gap-1 bg-white/[0.06] px-1.5 py-0.5 rounded-full text-white/70">
                        <span className="text-white font-semibold">Nook</span>
                        {notch.enableMediaWidget && <span>Spotify</span>}
                        <span>Mirror</span>
                        {notch.enableTelemetryWidget && <span>Live</span>}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-[9.5px]">
                      {notch.enableTasksWidget && (
                        <div className="rounded-xl p-2 bg-[#8DB89A] text-[#14181a] font-semibold">
                          Today’s Tasks
                          <div className="font-normal opacity-75 mt-0.5">2 / 3 done</div>
                        </div>
                      )}
                      {notch.enableMediaWidget && (
                        <div className="rounded-xl p-2 bg-gradient-to-br from-emerald-800/70 to-[#14161f] border border-white/15 text-white">
                          <div className="font-semibold text-emerald-300">Spotify Hero</div>
                          <div className="opacity-80 mt-0.5">{notch.enableLyrics ? 'Multi-API Lyrics' : 'Cover Art'}</div>
                        </div>
                      )}
                      {notch.enableCalendarWidget && (
                        <div className="rounded-xl p-2 bg-[#93B4D6] text-[#14181a] font-semibold">
                          Calendar
                          <div className="font-normal opacity-75 mt-0.5">Sun, Nov 22</div>
                        </div>
                      )}
                      {notch.enableFileTray && (
                        <div className="rounded-xl p-2 bg-[#91A9C7] text-[#14181a] font-semibold">
                          File Tray
                          <div className="font-normal opacity-75 mt-0.5">SHA-256 RAG</div>
                        </div>
                      )}
                      {notch.enableTelemetryWidget && (
                        <div className="rounded-xl p-2 bg-[#151720] border border-white/10 text-[#ededef] font-mono">
                          Live + Clip
                          <div className="text-sky-300 mt-0.5">RAM · Vol</div>
                        </div>
                      )}
                      <div className="rounded-xl p-2 bg-[#A99AD4] text-[#14181a] font-semibold">
                        Focus · Mirror
                        <div className="font-normal opacity-75 mt-0.5">25:00 + Cam</div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {notch.style === 'attached' && (
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 18 18"
                  className="shrink-0"
                  style={{ fill: `rgba(11, 12, 16, ${Math.max(0.75, notch.glassOpacity)})` }}
                >
                  <path d="M18 0 H0 V18 C0 8 8 0 18 0 Z" />
                </svg>
              )}
            </div>
          </div>

          <div className="mt-auto w-full px-3.5 py-2 flex items-center justify-between text-[10px] font-mono text-white/70 bg-black/25">
            <span>
              Mode: {notch.style === 'attached' ? 'Top-Attached Curved Notch' : 'Floating Dynamic Island'}
            </span>
            <span>Glass Opacity: {Math.round(Math.max(0.75, notch.glassOpacity) * 100)}%</span>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06]">
          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[#ededef]">Notch Mode</div>
              <div className="text-[12px] text-[#9898a1] mt-0.5">
                Choose between Top-Attached Notch (clings to screen edge) or Floating Dynamic Island (detached pill).
              </div>
            </div>
            <div className="flex items-center gap-1.5 bg-[#0d0d10] p-1 rounded-lg border border-white/[0.08] text-[12px] shrink-0">
              {(
                [
                  ['attached', 'Top-Attached Notch'],
                  ['floating', 'Floating Dynamic Island'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => void updateNotch({ style: id })}
                  className={`px-3 py-1.5 rounded-md transition ${
                    notch.style === id ? 'bg-[#ededef] text-[#0a0a0c] font-medium' : 'text-[#9898a1] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#ededef]">Liquid Glass Opacity</div>
              <div className="text-[12px] text-[#9898a1] mt-0.5">Controls glassmorphic translucency of the Notch / Island.</div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <input
                type="range"
                min={0.55}
                max={0.96}
                step={0.02}
                value={notch.glassOpacity}
                onChange={(e) => void updateNotch({ glassOpacity: Number(e.target.value) })}
                className="w-40 accent-[#d96b52]"
              />
              <span className="font-mono text-[12px] text-[#ededef] w-10 text-right">
                {Math.round(notch.glassOpacity * 100)}%
              </span>
            </div>
          </div>

          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#ededef]">Active Notch Widgets</div>
              <div className="text-[12px] text-[#9898a1] mt-0.5">Toggle live modules inside the expanded Notch &amp; Dynamic Island.</div>
            </div>
            <div className="flex flex-wrap gap-2 text-[12px]">
              {(
                [
                  ['enableMediaWidget', 'Spotify Media'],
                  ['enableLyrics', 'Synced Lyrics'],
                  ['enableCalendarWidget', 'Calendar'],
                  ['enableTasksWidget', 'Tasks'],
                  ['enableFileTray', 'File Tray'],
                  ['enableTelemetryWidget', 'Telemetry'],
                ] as Array<[keyof NotchSettingsConfig, string]>
              ).map(([key, label]) => {
                const active = Boolean(notch[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void updateNotch({ [key]: !active })}
                    className={`px-3 py-1.5 rounded-lg border transition ${
                      active
                        ? 'bg-[#d96b52]/18 border-[#d96b52]/50 text-[#ededef] font-medium'
                        : 'bg-[#0d0d10] border-white/[0.08] text-[#9898a1] hover:text-[#ededef]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[#ededef]">Spotify Web API Client ID (Optional)</div>
              <div className="text-[12px] text-[#9898a1] mt-0.5">
                Local Spotify desktop playback &amp; synced lyrics work automatically; add a Client ID for extended Web API features.
              </div>
            </div>
            <input
              value={notch.spotifyClientId || ''}
              onChange={(e) => void updateNotch({ spotifyClientId: e.target.value })}
              placeholder="Optional Spotify Client ID..."
              className="w-64 px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
          </div>
        </div>
      </section>
      )}

      {mode !== 'notch' && (
      <>
      {/* 2. File Drop Area, Deduplication & RAG Toggle */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#38bdf8]" />
            <h3 className="text-[15px] font-semibold text-[#ededef]">Workspace Files &amp; RAG Memory ({files.length})</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onSaveSettings({ ragEnabled: settings.ragEnabled === false ? true : false })}
              className={`px-3 py-1.5 rounded-lg border text-[12px] transition ${
                settings.ragEnabled !== false
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-white/[0.04] border-white/[0.08] text-[#9898a1]'
              }`}
            >
              RAG Indexing: {settings.ragEnabled !== false ? 'ON' : 'OFF'}
            </button>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ededef] text-[#0a0a0c] text-[12px] font-medium cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Add File
              <input type="file" multiple className="hidden" onChange={(e) => handleFileUpload(e.target.files)} />
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#141418] divide-y divide-white/[0.06]">
          {files.length === 0 ? (
            <div className="p-4 text-[12px] text-[#9898a1]">
              Drop files into the Notch or click &ldquo;Add File&rdquo; to save with SHA-256 deduplication and RAG indexing.
            </div>
          ) : (
            files.slice(0, 12).map((f) => (
              <div key={f.id} className="p-4 flex items-center justify-between gap-3 text-[12px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#ededef] truncate">{f.name}</span>
                    <span className="font-mono text-[10px] text-[#9898a1]">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] font-mono text-[9.5px] text-[#9898a1]">{f.source}</span>
                    {f.isDuplicate && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono text-[9.5px]">DUPLICATE</span>
                    )}
                    {f.ragIndexed && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono text-[9.5px]">RAG</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#9898a1] truncate mt-0.5">
                    {f.originalPath} · sha256:{f.sha256.slice(0, 10)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiDelete(`/api/files/${f.id}`);
                    void refreshAll();
                  }}
                  className="p-1 text-[#9898a1] hover:text-[#d96b52]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 3. Encrypted Credential Vault & Session Bridge */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-400" />
          <h3 className="text-[15px] font-semibold text-[#ededef]">Secret Credential Vault (AES-256-GCM) &amp; Session Bridge</h3>
        </div>

        <div className="p-4 rounded-xl border border-white/[0.08] bg-[#141418] space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9898a1]">Encrypted Secrets</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!secLabel.trim() || !secVal.trim()) return;
              await apiPost('/api/vault', {
                label: secLabel,
                service: secService || 'browser',
                username: secUser,
                secret: secVal,
              });
              setSecLabel('');
              setSecService('');
              setSecUser('');
              setSecVal('');
              setStatusMsg('Credential encrypted and saved to local Vault.');
              void refreshAll();
            }}
            className="grid grid-cols-2 sm:grid-cols-5 gap-2.5"
          >
            <input
              value={secLabel}
              onChange={(e) => setSecLabel(e.target.value)}
              placeholder="Label (e.g. Google Login)"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <input
              value={secService}
              onChange={(e) => setSecService(e.target.value)}
              placeholder="Service (google, github)"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <input
              value={secUser}
              onChange={(e) => setSecUser(e.target.value)}
              placeholder="Username / Email"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <input
              type="password"
              value={secVal}
              onChange={(e) => setSecVal(e.target.value)}
              placeholder="Password / Token"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#ededef] text-[#0a0a0c] text-[12px] font-medium"
            >
              <KeyRound className="w-3.5 h-3.5" /> Save Secret
            </button>
          </form>

          {secrets.length > 0 && (
            <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] pt-2">
              {secrets.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between text-[12px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium text-[#ededef]">{s.label}</span>
                    <span className="font-mono text-[10px] text-[#9898a1]">{s.service}</span>
                    <span className="text-[#9898a1] truncate">{s.username}</span>
                    <span className="font-mono text-[10px] text-emerald-400">{s.secretMasked}</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiDelete(`/api/vault/${s.id}`);
                      void refreshAll();
                    }}
                    className="p-1 text-[#9898a1] hover:text-[#d96b52]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Session Bridge One-Click Store */}
        <div className="p-4 rounded-xl border border-white/[0.08] bg-[#141418] space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9898a1]">Session Bridge</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!sessId.trim()) return;
              await apiPost('/api/session-bridge', {
                provider: sessProvider,
                label: sessLabel,
                sessionId: sessId,
                endpointUrl: sessEndpoint,
              });
              setSessId('');
              setStatusMsg(`Saved Session Bridge for ${sessProvider}.`);
              void refreshAll();
            }}
            className="grid grid-cols-2 sm:grid-cols-5 gap-2.5"
          >
            <select
              value={sessProvider}
              onChange={(e) => setSessProvider(e.target.value as any)}
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            >
              <option value="gemini-web">Gemini Web</option>
              <option value="chatgpt-web">ChatGPT Web</option>
              <option value="cloudflare-mcp">Cloudflare MCP</option>
              <option value="custom">Custom Bridge</option>
            </select>
            <input
              value={sessLabel}
              onChange={(e) => setSessLabel(e.target.value)}
              placeholder="Bridge Label"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <input
              type="password"
              value={sessId}
              onChange={(e) => setSessId(e.target.value)}
              placeholder="Session ID / Token"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <input
              value={sessEndpoint}
              onChange={(e) => setSessEndpoint(e.target.value)}
              placeholder="Optional Endpoint URL"
              className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] text-[#ededef]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[#ededef] text-[12px] font-medium"
            >
              <Link2 className="w-3.5 h-3.5 text-[#d96b52]" /> Connect ID
            </button>
          </form>

          {sessions.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="px-3 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-[12px] flex items-center gap-2"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span className="font-mono text-[#ededef]">{s.provider}</span>
                  <span className="text-[#9898a1]">{s.label}</span>
                  <span className="font-mono text-[10px] text-[#9898a1]">{s.sessionIdMasked}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      </>
      )}
    </div>
  );
};
