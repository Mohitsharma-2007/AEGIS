import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  Clipboard,
  ExternalLink,
  FileUp,
  FolderOpen,
  Layers,
  ListTodo,
  Loader2,
  Mic,
  MicOff,
  Music,
  Paperclip,
  Pin,
  Plus,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import type { BackgroundJobRecord, NotchSettingsConfig } from '../shared/types.js';
import { apiDelete, apiGet, apiPost } from '../renderer/lib/api.js';
import { acquireEchoCancelledMic, type IsolatedMicSession } from '../renderer/lib/audioIsolation.js';
import { triggerHaptic } from '../renderer/lib/haptics.js';
import {
  createStreamingSpeechQueue,
  isLikelySelfEcho,
  speakNeuralExclusive,
  stopAllSpeech,
} from '../renderer/lib/speechPlayer.js';
import { sanitizeSpeechText } from '../renderer/lib/wakeWord.js';

interface DesktopBridge {
  openOverlay?: (opts?: { prompt?: string; mode?: string }) => void;
  showMainWindow?: (tab?: string) => void;
  setNotchExpanded?: (expanded: boolean) => void;
  syncNotchRegion?: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
    topRadius: number;
    bottomRadius: number;
  }) => Promise<{ ok?: boolean }>;
  setNotchIgnoreMouse?: (ignore: boolean) => void;
  setNotchStyle?: (style: 'attached' | 'floating') => void;
  setCursorPhase?: (payload: { phase: string; label?: string }) => void;
  captureScreen?: () => Promise<{ dataUrl?: string }>;
  triggerGlow?: (payload: {
    mode?: string;
    color?: string;
    tag?: string;
    text?: string;
    persistent?: boolean;
    durationMs?: number;
    hide?: boolean;
  }) => void;
  onNotchStyleChanged?: (cb: (style: 'attached' | 'floating') => void) => () => void;
  onNotchHover?: (cb: (hovered: boolean) => void) => () => void;
  onVoiceShortcut?: (cb: (mode: string) => void) => () => void;
  onPttState?: (cb: (state: { active?: boolean; key?: string }) => void) => () => void;
  onVoiceEvent?: (
    cb: (evt: {
      type?: string;
      text?: string;
      action?: string;
      uiAction?: string;
      id?: string;
      permission?: { id: string; tool: string; title: string; description: string; risk: string };
    }) => void,
  ) => () => void;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface ClipItem {
  id: string;
  text: string;
  at: string;
}

interface TaskItem {
  id: string;
  text: string;
  done: boolean;
}

interface NotchStagedFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  status: 'uploading' | 'ready' | 'error';
  ragIndexed: boolean;
  isDuplicate: boolean;
  error?: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type NotchPhase = 'standby' | 'listening' | 'dictating' | 'thinking' | 'working' | 'speaking';
type DrawerTab = 'jobs' | 'clips' | 'tasks';

const DEFAULT_NOTCH_CFG: NotchSettingsConfig = {
  style: 'attached',
  glassOpacity: 0.86,
  enableMediaWidget: true,
  enableLyrics: true,
  enableCalendarWidget: true,
  enableTelemetryWidget: true,
  enableTasksWidget: true,
  enableFileTray: true,
};

function formatClock(): string {
  const d = new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const NotchApp: React.FC = () => {
  const desktop = (window as unknown as { agesDesktop?: DesktopBridge }).agesDesktop;
  const [expanded, setExpanded] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [isFloating, setIsFloating] = useState(false);
  const [notchCfg, setNotchCfg] = useState<NotchSettingsConfig>(DEFAULT_NOTCH_CFG);
  const [pinned, setPinned] = useState(false);
  const [phase, setPhase] = useState<NotchPhase>('standby');
  const [statusLabel, setStatusLabel] = useState('Standby · Ctrl+Alt Talk');
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('jobs');
  const [clock, setClock] = useState(formatClock);

  // Ephemeral Notch input, real-time transcription & live streaming response
  const [query, setQuery] = useState('');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [replyText, setReplyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'auto' | 'en-IN' | 'hi-IN'>('auto');

  // Active jobs (jobId), deduplicated Clips, and lightweight Tasks
  const [jobs, setJobs] = useState<BackgroundJobRecord[]>([]);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('aegis.notch.tasks') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [newTask, setNewTask] = useState('');
  const [stagedFiles, setStagedFiles] = useState<NotchStagedFile[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [pendingPerm, setPendingPerm] = useState<{
    id: string;
    tool: string;
    title: string;
    description: string;
    risk: string;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const notchShellRef = useRef<HTMLDivElement | null>(null);
  const notchHistoryRef = useRef<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const micSessionRef = useRef<IsolatedMicSession | null>(null);
  const liveSpeechRecRef = useRef<{ stop?: () => void } | null>(null);
  const partialTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const partialInFlightRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recStateRef = useRef<'idle' | 'listening' | 'dictating' | 'transcribing'>('idle');
  const recModeRef = useRef<'talk' | 'dictate'>('talk');
  const chunksRef = useRef<Blob[]>([]);
  const lastPhaseEmitRef = useRef<{ phase: string; at: number }>({ phase: 'standby', at: 0 });
  const workingWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechQueueRef = useRef<ReturnType<typeof createStreamingSpeechQueue> | null>(null);
  // Voice-activity gate: never send silence/room noise to Whisper (prevents phantom "thank you").
  const heardSpeechRef = useRef(false);
  const vadMonitorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const dictationClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const appliedNotchStyleRef = useRef<'attached' | 'floating'>('attached');
  const replyDismissRef = useRef<number | null>(null);
  const liveTranscriptRef = useRef('');

  // Sync rendered Notch pill bounds directly to Win32 SetWindowRgn so surrounding empty pixels never flash white
  useEffect(() => {
    const el = notchShellRef.current;
    if (!el || !desktop?.syncNotchRegion) return;
    const pushRegion = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 20) return;
      void desktop.syncNotchRegion?.({
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        topRadius: isFloating ? 22 : 0,
        bottomRadius: expanded ? 22 : 20,
      });
    };
    pushRegion();
    const ro = new ResizeObserver(pushRegion);
    ro.observe(el);
    const t = setTimeout(pushRegion, 200);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, [desktop, expanded, isFloating, pendingPerm, replyText, liveTranscript]);

  const setSafePhase = useCallback(
    (next: NotchPhase, label: string) => {
      const now = Date.now();
      if (lastPhaseEmitRef.current.phase === next && now - lastPhaseEmitRef.current.at < 350 && next !== 'standby') {
        return;
      }
      lastPhaseEmitRef.current = { phase: next, at: now };
      setPhase(next);
      setStatusLabel(label);
      desktop?.setCursorPhase?.({
        phase: next,
        label: next === 'standby' ? 'AEGIS' : next === 'dictating' ? 'DICTATE' : next === 'listening' ? 'TALK' : next.toUpperCase(),
      });
      if (workingWatchdogRef.current) clearTimeout(workingWatchdogRef.current);
      if (next === 'working' || next === 'thinking') {
        workingWatchdogRef.current = setTimeout(() => {
          setPhase('standby');
          setStatusLabel('Standby · Ctrl+Alt Talk');
          desktop?.setCursorPhase?.({ phase: 'standby', label: 'AEGIS' });
        }, 14000);
      }
    },
    [desktop],
  );

  const toggleExpand = useCallback(
    (force?: boolean, focus = true) => {
      setExpanded((prev) => {
        const next = typeof force === 'boolean' ? force : !prev;
        desktop?.setNotchExpanded?.(next);
        if (next && focus) {
          requestAnimationFrame(() => inputRef.current?.focus());
        }
        return next;
      });
    },
    [desktop],
  );

  // Honor the Notch configuration saved in Settings (style, opacity, widgets).
  const loadNotchSettings = useCallback(async () => {
    try {
      const s = await apiGet<{ notch?: Partial<NotchSettingsConfig> }>('/api/settings');
      const n = s?.notch;
      if (!n) return;
      const style = n.style === 'floating' ? 'floating' : 'attached';
      if (appliedNotchStyleRef.current !== style) {
        appliedNotchStyleRef.current = style;
        setIsFloating(style === 'floating');
        desktop?.setNotchStyle?.(style);
      }
      setNotchCfg((prev) => ({ ...prev, ...n }));
    } catch {}
  }, [desktop]);

  useEffect(() => {
    void loadNotchSettings();
    const iv = window.setInterval(() => void loadNotchSettings(), 7000);
    return () => window.clearInterval(iv);
  }, [loadNotchSettings]);

  // Clear hover / reply timers on unmount.
  useEffect(
    () => () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
      if (replyDismissRef.current) window.clearTimeout(replyDismissRef.current);
    },
    [],
  );

  // Auto-dismiss the ephemeral reply bubble when collapsed (Dynamic-Island preview).
  useEffect(() => {
    if (replyDismissRef.current) window.clearTimeout(replyDismissRef.current);
    if (replyText && !expanded) {
      replyDismissRef.current = window.setTimeout(() => setReplyText(''), 9000);
    }
    return () => {
      if (replyDismissRef.current) window.clearTimeout(replyDismissRef.current);
    };
  }, [replyText, expanded]);

  // Save tasks locally & sync with Practical Task Memory
  useEffect(() => {
    try {
      localStorage.setItem('aegis.notch.tasks', JSON.stringify(tasks.slice(0, 20)));
    } catch {}
  }, [tasks]);

  const syncPracticalTasks = useCallback(async () => {
    try {
      const ov = await apiGet<{ ok?: boolean; types?: { task?: Array<{ id: string; content: string; status?: string }> } }>(
        '/api/memory/practical/overview',
      );
      const remoteTasks = ov?.types?.task;
      if (Array.isArray(remoteTasks) && remoteTasks.length > 0) {
        setTasks((prev) => {
          const map = new Map(prev.map((t) => [t.text.toLowerCase(), t]));
          for (const rt of remoteTasks) {
            const txt = String(rt.content || '').trim();
            if (!txt) continue;
            if (!map.has(txt.toLowerCase())) {
              map.set(txt.toLowerCase(), { id: rt.id, text: txt, done: rt.status === 'done' });
            }
          }
          return Array.from(map.values()).slice(0, 25);
        });
      }
    } catch {}
  }, []);

  useEffect(() => {
    void syncPracticalTasks();
  }, [syncPracticalTasks]);

  useEffect(() => {
    liveTranscriptRef.current = liveTranscript;
  }, [liveTranscript]);

  // Clock tick
  useEffect(() => {
    const iv = setInterval(() => setClock(formatClock()), 20000);
    return () => clearInterval(iv);
  }, []);

  // Poll live background jobs & deduplicated clips only when needed
  const refreshJobs = useCallback(async () => {
    try {
      const res = await apiGet<{ jobs?: BackgroundJobRecord[] }>('/api/agents/background-jobs');
      if (Array.isArray(res?.jobs)) {
        setJobs(res.jobs.slice(0, 8));
        const now = Date.now();
        const running = res.jobs.find((j) => {
          if (j.status !== 'running' && j.status !== 'queued') return false;
          const ts = new Date((j as { updatedAt?: string; createdAt?: string }).updatedAt || j.createdAt || 0).getTime();
          return !Number.isNaN(ts) && now - ts < 30000;
        });
        if (running && phase === 'standby') {
          setSafePhase('working', `${running.id.slice(-6)} · ${running.title.slice(0, 26)} (${running.progress}%)`);
        } else if (!running && phase === 'working' && recStateRef.current === 'idle') {
          setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        }
      }
    } catch {}
  }, [phase, setSafePhase]);

  const refreshClips = useCallback(async () => {
    try {
      const res = await apiGet<{ clips?: ClipItem[] }>('/api/clipboard');
      if (Array.isArray(res?.clips)) {
        const seen = new Set<string>();
        const deduped = res.clips.filter((c) => {
          const norm = (c.text || '').trim().replace(/\s+/g, ' ').slice(0, 300);
          if (!norm || seen.has(norm)) return false;
          seen.add(norm);
          return true;
        });
        setClips(deduped.slice(0, 8));
      }
    } catch {}
  }, []);

  useEffect(() => {
    void refreshJobs();
    const iv = setInterval(() => void refreshJobs(), 4000);
    return () => clearInterval(iv);
  }, [refreshJobs]);

  useEffect(() => {
    if (expanded && drawerTab === 'clips') {
      void refreshClips();
    }
  }, [expanded, drawerTab, refreshClips]);

  // Submit Notch query through real intelligent Aegis chat/streaming with full multi-turn memory (zero hardcoded keyword traps)
  /**
   * Drag-and-drop / picker file ingestion for the Notch ("Aegis Input").
   * Every dropped file is deduplicated + RAG-indexed server-side via the vault file store,
   * so the assistant can reference it from shared Aegis memory in later turns.
   */
  const ingestFiles = useCallback((incoming: FileList | File[] | null) => {
    const list = incoming ? Array.from(incoming) : [];
    if (list.length === 0) return;
    const MAX_FILES = 12;
    const slice = list.slice(0, MAX_FILES);
    const drafts: NotchStagedFile[] = slice.map((f) => ({
      id: `stg_${Math.random().toString(36).slice(2, 10)}`,
      name: f.name || 'untitled',
      size: f.size || 0,
      mime: f.type || 'application/octet-stream',
      status: 'uploading',
      ragIndexed: false,
      isDuplicate: false,
    }));
    setStagedFiles((prev) => [...prev, ...drafts].slice(-MAX_FILES));

    slice.forEach((file, i) => {
      const draft = drafts[i];
      const reader = new FileReader();
      reader.onerror = () => {
        setStagedFiles((prev) => prev.map((s) => (s.id === draft.id ? { ...s, status: 'error', error: 'Read failed' } : s)));
      };
      reader.onload = () => {
        void apiPost<{
          ok: boolean;
          file: { name: string; size: number; mime: string; ragIndexed: boolean; isDuplicate: boolean };
        }>('/api/files/drop', {
          name: file.name,
          originalPath: (file as unknown as { path?: string }).path || file.name,
          mime: file.type || 'application/octet-stream',
          contentBase64: typeof reader.result === 'string' ? reader.result : '',
          source: 'notch',
          indexRag: true,
        })
          .then((res) => {
            setStagedFiles((prev) =>
              prev.map((s) =>
                s.id === draft.id
                  ? {
                      ...s,
                      status: 'ready',
                      ragIndexed: Boolean(res?.file?.ragIndexed),
                      isDuplicate: Boolean(res?.file?.isDuplicate),
                      size: res?.file?.size ?? s.size,
                    }
                  : s,
              ),
            );
          })
          .catch(() => {
            setStagedFiles((prev) => prev.map((s) => (s.id === draft.id ? { ...s, status: 'error', error: 'Upload failed' } : s)));
          });
      };
      reader.readAsDataURL(file);
    });
  }, []);

  const removeStagedFile = useCallback((id: string) => {
    setStagedFiles((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const submitNotchQuery = useCallback(
    async (text: string, modality: 'voice' | 'text' = 'text') => {
      const clean = text.trim();
      const readyFiles = stagedFiles.filter((f) => f.status === 'ready');
      const useFiles = modality === 'text' && readyFiles.length > 0;
      if (!clean && !useFiles) return;
      const base = clean || 'Review the attached file(s) and summarize what matters.';
      const outgoing = useFiles
        ? `${base}\n\n[Attached files (indexed in shared Aegis memory): ${readyFiles.map((f) => f.name).join(', ')}]`
        : base;

      // Hey Clicky scenario parity: "see my screen and explain this in 2D/3D",
      // "which button should I click", "how do I export this to PDF" open the screen overlay
      // directly with the right mode — no tray, mascot, or manual mode picking.
      const screenIntent =
        /\b(?:see|look\s+at|check|read|describe|explain|analyze|analyse|understand|what(?:'s| is)\s+on)\s+(?:my\s+|the\s+)?screen\b/i.test(clean) ||
        /\b(?:explain|show|walk\s+me\s+through|break\s+down)\s+(?:this|that|it)\b.*\b(?:2d|3d|visually)\b/i.test(clean) ||
        /\b(?:which|what)\s+button\s+(?:should|do|can)\s+i\s+(?:click|press|use)\b/i.test(clean) ||
        /\bhow\s+(?:do\s+i|to|can\s+i)\s+(?:export|convert|save|share|print|download)\b/i.test(clean) ||
        /\b(?:step\s*by\s*step|walk\s+me\s+through)\b/i.test(clean);
      if (screenIntent && desktop?.openOverlay) {
        const overlayMode = /\b(?:3d|three\s*d)\b/i.test(clean)
          ? '3d'
          : /\b(?:annotate|highlight|which\s+button|where\s+(?:do\s+i|to)\s+click|step\s*by\s*step|guide\s+me|export|convert)\b/i.test(clean)
            ? 'annotate'
            : '2d';
        desktop.openOverlay({ prompt: clean, mode: overlayMode });
        setQuery('');
        setBusy(false);
        setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        return;
      }

      setQuery('');
      if (useFiles) setStagedFiles([]);
      setBusy(true);
      setSafePhase('thinking', 'Thinking…');

      try {
        // Real-Time Streaming Voice Chat + Sentence-Pipelined Neural TTS
        if (modality === 'voice') {
          speechQueueRef.current?.cancel();
          const speechQ = createStreamingSpeechQueue(voiceLang === 'auto' ? 'auto-in' : voiceLang, () => {
            setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
          });
          speechQueueRef.current = speechQ;
          setReplyText('');
          const resp = await fetch('/api/voice/live-stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: clean,
              language: voiceLang,
              history: notchHistoryRef.current.slice(-8),
            }),
          });
          if (resp.ok && resp.body) {
            const reader = resp.body.getReader();
            const dec = new TextDecoder();
            let sseBuf = '';
            let gotSpeech = false;
            let finalAnswer = '';
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              sseBuf += dec.decode(value, { stream: true });
              const frames = sseBuf.split('\n\n');
              sseBuf = frames.pop() ?? '';
              for (const frame of frames) {
                const line = frame.split('\n').find((l) => l.startsWith('data:'));
                if (!line) continue;
                try {
                  const ev = JSON.parse(line.slice(5).trim()) as {
                    type?: string;
                    text?: string;
                  };
                  if (ev.type === 'delta' && typeof ev.text === 'string') {
                    finalAnswer = ev.text;
                    setReplyText(ev.text);
                  } else if (ev.type === 'sentence' && ev.text) {
                    if (!gotSpeech) {
                      gotSpeech = true;
                      setSafePhase('speaking', 'Speaking live…');
                    }
                    speechQ.enqueue(ev.text);
                  } else if (ev.type === 'done' && ev.text) {
                    finalAnswer = ev.text;
                    setReplyText(ev.text);
                  }
                } catch {}
              }
            }
            if (finalAnswer) {
              notchHistoryRef.current = [
                ...notchHistoryRef.current.slice(-10),
                { role: 'user', content: clean },
                { role: 'assistant', content: finalAnswer },
              ];
            }
            return;
          }
        }

        // Intelligent full Aegis chat endpoint (runs real tools, cross-questioning, or explicit /agent commands cleanly)
        const res = await apiPost<{
          assistantMessage?: { content?: string };
          reply?: string;
        }>('/api/chat', {
          threadId: '',
          message: outgoing,
          modality,
          ephemeral: false,
        });

        const answer = (res?.assistantMessage?.content || res?.reply || 'Done.').trim();
        setReplyText(answer);
        notchHistoryRef.current = [
          ...notchHistoryRef.current.slice(-10),
          { role: 'user', content: outgoing },
          { role: 'assistant', content: answer },
        ];
        void refreshJobs();
      } catch {
        setReplyText('Could not reach Aegis backend.');
      } finally {
        setBusy(false);
        if (recStateRef.current === 'idle') {
          setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        }
      }
    },
    [desktop, refreshJobs, setSafePhase, stagedFiles, voiceLang],
  );

  const cleanupAudioHardware = useCallback(() => {
    if (partialTimerRef.current) {
      clearInterval(partialTimerRef.current);
      partialTimerRef.current = null;
    }
    if (vadMonitorRef.current) {
      clearInterval(vadMonitorRef.current);
      vadMonitorRef.current = null;
    }
    try {
      liveSpeechRecRef.current?.stop?.();
    } catch {}
    liveSpeechRecRef.current = null;
    try {
      micSessionRef.current?.cleanup();
    } catch {}
    micSessionRef.current = null;
    try {
      streamRef.current?.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
    } catch {}
    streamRef.current = null;
    try {
      void audioCtxRef.current?.close().catch(() => {});
    } catch {}
    audioCtxRef.current = null;
    mediaRecRef.current = null;
  }, []);

  const forceCancelVoice = useCallback(() => {
    const rec = mediaRecRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      try { rec.stop(); } catch {}
    }
    speechQueueRef.current?.cancel();
    cleanupAudioHardware();
    chunksRef.current = [];
    setLiveTranscript('');
    recStateRef.current = 'idle';
    setListening(false);
    stopAllSpeech();
    desktop?.triggerGlow?.({ hide: true });
    setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
  }, [cleanupAudioHardware, desktop, setSafePhase]);

  // Voice capture (AEC + DSP voice isolation + Groq Whisper v3 Turbo real-time partial + final STT)
  const stopRecordingAndTranscribe = useCallback(
    async (dictationMode: boolean) => {
      const rec = mediaRecRef.current;
      if (!rec || rec.state === 'inactive') {
        cleanupAudioHardware();
        recStateRef.current = 'idle';
        setListening(false);
        desktop?.triggerGlow?.({ hide: true });
        setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        return;
      }
      recStateRef.current = 'transcribing';
      const mimeType = rec.mimeType || 'audio/webm';
      rec.onstop = async () => {
        cleanupAudioHardware();
        setListening(false);
        desktop?.triggerGlow?.({ hide: true });
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const heardSpeech = heardSpeechRef.current;
        chunksRef.current = [];
        heardSpeechRef.current = false;
        // Strict speech gate: compressed room noise easily exceeds 350 bytes, so file size
        // alone is not enough. Require actual detected speech before calling Whisper.
        if (blob.size < 350 || (!heardSpeech && blob.size < 9000)) {
          setLiveTranscript('');
          setReplyText('');
          recStateRef.current = 'idle';
          setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
          return;
        }
        setSafePhase('thinking', dictationMode ? 'Dictating…' : 'Transcribing (Groq)…');
        try {
          const buf = await blob.arrayBuffer();
          const b64 = arrayBufferToBase64(buf);
          const sttRes = await apiPost<{ ok?: boolean; text?: string; error?: string }>('/api/voice/stt', {
            audioBase64: b64,
            mimeType,
            language: voiceLang,
          });
          const transcript = (sttRes?.text || '').trim() || liveTranscriptRef.current.trim();
          liveTranscriptRef.current = '';
          setLiveTranscript('');
          if (!transcript) {
            setReplyText(sttRes?.error ? `STT: ${sttRes.error}` : 'No speech detected.');
            recStateRef.current = 'idle';
            setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
            // Auto-dismiss transient dictation status so the Notch does not stay stuck.
            if (dictationClearTimerRef.current) clearTimeout(dictationClearTimerRef.current);
            dictationClearTimerRef.current = setTimeout(() => setReplyText(''), 2600);
            return;
          }
          if (isLikelySelfEcho(transcript)) {
            setReplyText('');
            recStateRef.current = 'idle';
            setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
            return;
          }
          if (dictationMode) {
            const pasteRes = await apiPost<{ ok?: boolean; text?: string; pasted?: boolean }>('/api/voice/dictate-paste', {
              text: transcript,
              refine: true,
            }).catch(() => null);
            const finalTxt = pasteRes?.text || transcript;
            setReplyText(
              pasteRes?.ok
                ? `Pasted: "${finalTxt}"`
                : `Copied "${finalTxt.slice(0, 80)}" — press Ctrl+V to paste.`,
            );
            recStateRef.current = 'idle';
            setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
            // Aegis drawing/Notch auto-dismiss: clear the dictated popup after a few seconds.
            if (dictationClearTimerRef.current) clearTimeout(dictationClearTimerRef.current);
            dictationClearTimerRef.current = setTimeout(() => {
              setReplyText('');
              setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
            }, 4200);
          } else {
            recStateRef.current = 'idle';
            await submitNotchQuery(transcript, 'voice');
          }
        } catch {
          recStateRef.current = 'idle';
          setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        }
      };
      try {
        rec.stop();
      } catch {
        cleanupAudioHardware();
        recStateRef.current = 'idle';
        setListening(false);
        setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
      }
    },
    [cleanupAudioHardware, desktop, setSafePhase, submitNotchQuery, voiceLang],
  );

  const startVoiceCapture = useCallback(
    async (dictationMode = false) => {
      if (recStateRef.current === 'listening' || recStateRef.current === 'dictating') {
        await stopRecordingAndTranscribe(recModeRef.current === 'dictate');
        return;
      }
      if (recStateRef.current === 'transcribing') {
        forceCancelVoice();
        return;
      }
      try {
        speechQueueRef.current?.cancel();
        stopAllSpeech();
        setLiveTranscript('');
        recModeRef.current = dictationMode ? 'dictate' : 'talk';
        recStateRef.current = dictationMode ? 'dictating' : 'listening';
        const mic = await acquireEchoCancelledMic();
        if ((recStateRef.current as string) === 'idle') {
          mic.cleanup();
          return;
        }
        micSessionRef.current = mic;
        const stream = mic.processedStream;
        streamRef.current = stream;
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const rec = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
        chunksRef.current = [];
        rec.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };
        mediaRecRef.current = rec;
        heardSpeechRef.current = false;
        rec.start(220);
        // Fast voice-activity monitor; a short utterance can finish before the 850ms
        // partial-transcription tick, so this runs independently.
        if (vadMonitorRef.current) clearInterval(vadMonitorRef.current);
        vadMonitorRef.current = setInterval(() => {
          try {
            const m = mic.getSpeechMetrics();
            if (m.rms >= 0.01 && m.speechRatio >= 0.2) heardSpeechRef.current = true;
          } catch {}
        }, 100);
        setListening(true);
        setSafePhase(dictationMode ? 'dictating' : 'listening', dictationMode ? 'Dictating live…' : 'Listening live (AEC)…');
        desktop?.triggerGlow?.({
          mode: 'listening',
          color: dictationMode ? 'emerald' : 'coral',
          tag: dictationMode ? 'Dictate' : 'Listening',
          text: 'Real-time transcription active…',
          persistent: true,
        });

        // Parallel Chromium interim captions for instantaneous <80ms live words on screen
        try {
          const SpeechRec =
            (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
            (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
          if (SpeechRec) {
            const sr = new SpeechRec() as {
              continuous: boolean;
              interimResults: boolean;
              lang: string;
              onresult?: (e: { results: ArrayLike<{ 0?: { transcript?: string } }> }) => void;
              start: () => void;
              stop: () => void;
            };
            sr.continuous = true;
            sr.interimResults = true;
            sr.lang = voiceLang === 'auto' ? 'en-IN' : voiceLang;
            sr.onresult = (ev) => {
              let full = '';
              for (let i = 0; i < ev.results.length; i++) {
                full += `${ev.results[i]?.[0]?.transcript || ''} `;
              }
              const trimmed = full.trim();
              if (trimmed && !isLikelySelfEcho(trimmed)) {
                heardSpeechRef.current = true;
                setLiveTranscript(trimmed);
                setSafePhase(dictationMode ? 'dictating' : 'listening', trimmed.slice(-46));
              }
            };
            sr.start();
            liveSpeechRecRef.current = sr;
          }
        } catch {}

        // Rolling 750ms Groq Whisper v3 Turbo live partial transcription fallback/upgrade
        partialTimerRef.current = setInterval(async () => {
          if (partialInFlightRef.current) return;
          if (recStateRef.current !== 'listening' && recStateRef.current !== 'dictating') return;
          if (chunksRef.current.length < 2) return;
          const { rms, speechRatio } = mic.getSpeechMetrics();
          if (rms < 0.008 || speechRatio < 0.28) return;
          heardSpeechRef.current = true;
          partialInFlightRef.current = true;
          try {
            const partialBlob = new Blob(chunksRef.current, { type: preferredMime || 'audio/webm' });
            const buf = await partialBlob.arrayBuffer();
            const b64 = arrayBufferToBase64(buf);
            const partialRes = await apiPost<{ ok?: boolean; text?: string }>('/api/voice/stt?partial=1', {
              audioBase64: b64,
              mimeType: preferredMime || 'audio/webm',
              language: voiceLang,
              partial: true,
            });
            const txt = (partialRes?.text || '').trim();
            if (txt && !isLikelySelfEcho(txt) && (recStateRef.current === 'listening' || recStateRef.current === 'dictating')) {
              setLiveTranscript(txt);
              setSafePhase(dictationMode ? 'dictating' : 'listening', txt.slice(-46));
            }
          } catch {} finally {
            partialInFlightRef.current = false;
          }
        }, 850);
      } catch {
        cleanupAudioHardware();
        recStateRef.current = 'idle';
        setListening(false);
        setReplyText('Microphone permission denied.');
        setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
      }
    },
    [cleanupAudioHardware, desktop, forceCancelVoice, setSafePhase, stopRecordingAndTranscribe, voiceLang],
  );

  // Wire Electron native hotkeys & SSE voice/job events
  useEffect(() => {
    const unsubStyle = desktop?.onNotchStyleChanged?.((st) => {
      appliedNotchStyleRef.current = st;
      setIsFloating(st === 'floating');
    });
    const unsubHover = desktop?.onNotchHover?.((nextHover) => setHovered(Boolean(nextHover)));
    const unsubShortcut = desktop?.onVoiceShortcut?.((m) => {
      if (m === 'cancel-voice') {
        forceCancelVoice();
        return;
      }
      if (m === 'quick-type' || m === 'focus-quick-input') {
        toggleExpand(true);
        return;
      }
      if (m === 'dictate-down' || m === 'dictate-toggle') {
        if (recStateRef.current === 'idle') {
          void startVoiceCapture(true);
        } else if (m === 'dictate-toggle') {
          void stopRecordingAndTranscribe(true);
        }
        return;
      }
      if (m === 'dictate-up') {
        if (recStateRef.current === 'dictating') {
          void stopRecordingAndTranscribe(true);
        }
        return;
      }
      if (m === 'ptt-down') {
        if (recStateRef.current === 'idle') {
          void startVoiceCapture(false);
        }
        return;
      }
      if (m === 'ptt-up') {
        if (recStateRef.current === 'listening') {
          void stopRecordingAndTranscribe(false);
        }
        return;
      }
      if (m === 'dictation') {
        void startVoiceCapture(true);
      } else {
        void startVoiceCapture(false);
      }
    });
    const unsubPtt = desktop?.onPttState?.((st) => {
      if (st.key === 'double_ctrl') {
        toggleExpand(true);
        return;
      }
      if (st.active) {
        if (recStateRef.current === 'idle') void startVoiceCapture(st.key === 'ctrl_win');
      } else if (recStateRef.current === 'listening' || recStateRef.current === 'dictating') {
        void stopRecordingAndTranscribe(st.key === 'ctrl_win');
      }
    });
    const unsubEvt = desktop?.onVoiceEvent?.((evt) => {
      if (evt.permission) {
        setPendingPerm(evt.permission);
        return;
      }
      if (evt.type === 'agent_working' && evt.text) {
        setSafePhase('working', evt.text.slice(0, 44));
        void refreshJobs();
      } else if (evt.type === 'standby' || evt.type === 'agent_done') {
        if (evt.text && evt.type === 'agent_done') setReplyText(evt.text);
        setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
        void refreshJobs();
      }
    });
    return () => {
      unsubStyle?.();
      unsubHover?.();
      unsubShortcut?.();
      unsubPtt?.();
      unsubEvt?.();
    };
  }, [desktop, forceCancelVoice, refreshJobs, setSafePhase, startVoiceCapture, stopRecordingAndTranscribe, toggleExpand]);

  const respondPermission = async (approved: boolean) => {
    if (!pendingPerm) return;
    const id = pendingPerm.id;
    setPendingPerm(null);
    await apiPost(`/api/permissions/${encodeURIComponent(id)}/respond`, { approved }).catch(() => {});
  };

  const activeJobs = useMemo(() => jobs.filter((j) => j.status === 'running' || j.status === 'queued'), [jobs]);
  const dotColor =
    phase === 'listening'
      ? 'bg-sky-400 animate-pulse'
      : phase === 'dictating'
        ? 'bg-emerald-400 animate-pulse'
        : phase === 'working' || phase === 'thinking'
          ? 'bg-[#d96b52] animate-pulse'
          : phase === 'speaking'
            ? 'bg-emerald-400'
            : 'bg-[#71717a]';

  const glassAlpha = Math.min(0.98, Math.max(0.6, notchCfg.glassOpacity));
  const shellBg = hovered ? `rgba(21,21,27,${glassAlpha})` : `rgba(14,14,17,${glassAlpha})`;

  return (
    <div
      className="w-screen h-screen bg-transparent flex items-start justify-center select-none overflow-hidden"
    >
      <style>{`
        @keyframes aegisNotchSpring {
          0% { opacity: 0.78; transform: translateY(-4px) scale(0.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        .aegis-notch-panel {
          transform-origin: top center;
          animation: aegisNotchSpring 180ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
          will-change: transform, opacity;
        }
      `}</style>

      <div
        onMouseEnter={() => {
          setHovered(true);
          desktop?.setNotchIgnoreMouse?.(false);
          if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
          if (!expanded) {
            hoverTimerRef.current = window.setTimeout(() => toggleExpand(true, false), 260);
          }
        }}
        onMouseLeave={() => {
          setHovered(false);
          if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
          if (!pinned) {
            hoverTimerRef.current = window.setTimeout(() => toggleExpand(false), 520);
          }
        }}
        onPointerDown={() => setPinned(true)}
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (Array.from(e.dataTransfer?.types || []).includes('Files')) setDragActive(true);
        }}
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(true);
          }
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(false);
          const files = e.dataTransfer?.files;
          if (files && files.length) {
            if (!expanded) {
              setPinned(true);
              toggleExpand(true);
            }
            ingestFiles(files);
          }
        }}
        className={`relative flex items-start ${isFloating ? 'mt-2.5' : 'mt-0'}`}
      >
        <div
          ref={notchShellRef}
          style={{ backgroundColor: shellBg, backdropFilter: 'blur(18px) saturate(1.25)' }}
          className={`relative text-[#ededef] overflow-hidden transition-all duration-150 ${
            expanded
              ? `w-[640px] border border-white/[0.14] ${isFloating ? 'rounded-[22px]' : 'rounded-b-[22px] border-t-0'} p-3.5 flex flex-col gap-2.5 aegis-notch-panel`
              : pendingPerm
                ? `w-[470px] h-[38px] border border-[#d96b52]/50 ${isFloating ? 'rounded-full' : 'rounded-b-[20px] border-t-0'} px-3.5 flex items-center justify-between gap-2`
                : `min-w-[330px] max-w-[440px] h-[36px] ${hovered ? 'border-[#d96b52]/65' : 'border-white/[0.14]'} border ${isFloating ? 'rounded-full' : 'rounded-b-[20px] border-t-0'} px-3.5 flex items-center justify-between gap-3 cursor-pointer`
          }`}
          onClick={() => {
            if (!expanded && !pendingPerm) {
              setPinned(true);
              toggleExpand(true);
            }
          }}
        >
          {/* Hidden picker + drag-and-drop overlay for adding files to Aegis from the Notch */}
          <input
            ref={filePickerRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              ingestFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {dragActive && (
            <div className="absolute inset-0 z-50 rounded-b-[22px] bg-[#0e0e11]/90 border-2 border-dashed border-[#d96b52] flex flex-col items-center justify-center gap-1 pointer-events-none">
              <FileUp className="w-5 h-5 text-[#d96b52]" />
              <span className="text-[11.5px] font-medium text-[#f4f4f6]">Drop files to add to Aegis</span>
              <span className="text-[10px] text-[#8c8c96]">Deduplicated &amp; auto-indexed into memory</span>
            </div>
          )}

          {/* COMPACT PERMISSION PILL */}
          {pendingPerm && !expanded ? (
            <div className="flex items-center justify-between gap-2 w-full">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#d96b52] animate-ping shrink-0" />
                <span className="text-[11.5px] font-medium text-[#f4f4f6] truncate">{pendingPerm.title}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void respondPermission(false);
                  }}
                  className="h-6 px-2.5 rounded-full bg-white/[0.08] hover:bg-rose-500/25 text-rose-300 text-[10.5px] font-medium"
                >
                  Deny
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void respondPermission(true);
                  }}
                  className="h-6 px-2.5 rounded-full bg-[#d96b52] hover:bg-[#e47c64] text-white text-[10.5px] font-semibold"
                >
                  Allow
                </button>
              </div>
            </div>
          ) : !expanded ? (
            /* SLEEK HEYCLICKY-STYLE COLLAPSED PILL */
            <>
              <div className="flex items-center gap-2 min-w-0">
                <img src="/assets/aegis-mark.svg" alt="Aegis" className="w-4 h-4 object-contain shrink-0" />
                <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                <span className="text-[11.5px] font-medium text-[#e4e4e7] truncate">
                  {liveTranscript
                    ? liveTranscript
                    : activeJobs.length > 0 && phase === 'standby'
                      ? `${activeJobs[0].id.slice(-6)} · ${activeJobs[0].title.slice(0, 24)} (${activeJobs[0].progress}%)`
                      : statusLabel}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeJobs.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#d96b52]/20 border border-[#d96b52]/40 font-mono text-[9.5px] text-[#f09b87]">
                    {activeJobs.length} job
                  </span>
                )}
                <span className="font-mono text-[10.5px] text-[#7c7c85]">{clock}</span>
              </div>
            </>
          ) : (
            /* EXPANDED SLEEK HEYCLICKY-STYLE NOTCH HUD */
            <>
              {/* Row 1: Status + Hotkey Contract + Quick Actions */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img src="/assets/aegis-mark.svg" alt="Aegis" className="w-4 h-4 object-contain shrink-0" />
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                  <span className="text-xs font-semibold text-[#f4f4f6] truncate">{statusLabel}</span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void startVoiceCapture(false)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                      listening
                        ? 'bg-sky-500 text-white'
                        : 'bg-[#d96b52] hover:bg-[#e47c64] text-white'
                    }`}
                    title="Hold Ctrl+Alt to talk"
                  >
                    {listening ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                    <span>{listening ? 'Stop' : 'Talk'}</span>
                  </button>

                  <select
                    value={voiceLang}
                    onChange={(e) => setVoiceLang(e.target.value as 'auto' | 'en-IN' | 'hi-IN')}
                    className="px-1.5 py-1 rounded-lg bg-[#16161b] border border-white/[0.08] font-mono text-[10px] text-[#c4c4ce]"
                    title="Voice language"
                  >
                    <option value="auto">AUTO</option>
                    <option value="en-IN">EN-IN</option>
                    <option value="hi-IN">HI</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => desktop?.showMainWindow?.()}
                    className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] text-[#d4d4dc] transition"
                    title="Open Aegis Desktop"
                  >
                    App
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPinned(false);
                      toggleExpand(false);
                    }}
                    className="p-1 rounded-lg text-[#7c7c85] hover:text-white hover:bg-white/[0.08] transition"
                    title="Collapse Notch"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Dynamic-Island widget strip (honors Notch settings) */}
              {(notchCfg.enableMediaWidget ||
                notchCfg.enableCalendarWidget ||
                notchCfg.enableTelemetryWidget ||
                notchCfg.enableTasksWidget ||
                notchCfg.enableFileTray) && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {notchCfg.enableMediaWidget && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07]">
                      <Music className="w-3 h-3 text-[#d96b52]" />
                      <span className="text-[10.5px] text-[#c4c4ce]">{notchCfg.enableLyrics ? 'Spotify · Lyrics' : 'Spotify'}</span>
                    </div>
                  )}
                  {notchCfg.enableCalendarWidget && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07]">
                      <CalendarClock className="w-3 h-3 text-[#8fb6d9]" />
                      <span className="text-[10.5px] text-[#c4c4ce] font-mono">{clock}</span>
                    </div>
                  )}
                  {notchCfg.enableTelemetryWidget && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07]">
                      <Activity className="w-3 h-3 text-emerald-400" />
                      <span className="text-[10.5px] text-[#c4c4ce]">{activeJobs.length} live</span>
                    </div>
                  )}
                  {notchCfg.enableTasksWidget && (
                    <button
                      type="button"
                      onClick={() => setDrawerTab('tasks')}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07] hover:bg-white/[0.09]"
                    >
                      <ListTodo className="w-3 h-3 text-[#e0be7f]" />
                      <span className="text-[10.5px] text-[#c4c4ce]">{tasks.filter((t) => !t.done).length} open</span>
                    </button>
                  )}
                  {notchCfg.enableFileTray && (
                    <button
                      type="button"
                      onClick={() => desktop?.showMainWindow?.('artifacts')}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07] hover:bg-white/[0.09]"
                    >
                      <FolderOpen className="w-3 h-3 text-[#a1a1aa]" />
                      <span className="text-[10.5px] text-[#c4c4ce]">Files</span>
                    </button>
                  )}
                </div>
              )}

              {/* Staged files (drag-and-drop / picker) — attached to the next Aegis message & indexed in memory */}
              {stagedFiles.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {stagedFiles.map((f) => (
                    <div
                      key={f.id}
                      className={`inline-flex items-center gap-1.5 max-w-[200px] pl-2 pr-1 py-1 rounded-lg border ${
                        f.status === 'error' ? 'bg-rose-500/10 border-rose-500/35' : 'bg-white/[0.05] border-white/[0.08]'
                      }`}
                      title={f.error || (f.ragIndexed ? `${f.name} · indexed into memory` : f.name)}
                    >
                      {f.status === 'uploading' ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#8c8c96] shrink-0" />
                      ) : f.status === 'error' ? (
                        <X className="w-3 h-3 text-rose-400 shrink-0" />
                      ) : (
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-[10.5px] text-[#d4d4dc] truncate">{f.name}</span>
                      <span className="font-mono text-[9px] text-[#64646d] shrink-0">{formatBytes(f.size)}</span>
                      <button
                        type="button"
                        onClick={() => removeStagedFile(f.id)}
                        className="p-0.5 rounded text-[#64646d] hover:text-rose-300 shrink-0"
                        title="Remove from this message"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Row 2: Double-Tap Ctrl Quick Command Bar (Ephemeral — never clutters Workspace!) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitNotchQuery(query, 'text');
                }}
                className="flex items-center gap-2 rounded-xl bg-[#141418] border border-white/[0.09] focus-within:border-[#d96b52]/55 px-3 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => filePickerRef.current?.click()}
                  className="p-1 -ml-0.5 rounded-md text-[#7c7c85] hover:text-white hover:bg-white/[0.08] transition shrink-0"
                  title="Add files — or drag &amp; drop them onto the Notch"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ask Aegis, clone a website in background, or type 'add task ...' (2xCtrl)"
                  className="flex-1 bg-transparent text-xs text-[#f4f4f6] placeholder:text-[#5c5c66] focus:outline-none"
                />
                {phase === 'speaking' && (
                  <button
                    type="button"
                    onClick={() => {
                      stopAllSpeech();
                      setSafePhase('standby', 'Standby · Ctrl+Alt Talk');
                    }}
                    className="p-1 rounded-md bg-white/[0.07] text-[#f09b87] hover:text-white"
                    title="Stop speaking"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busy || (!query.trim() && !stagedFiles.some((f) => f.status === 'ready'))}
                  className="w-6 h-6 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white flex items-center justify-center disabled:opacity-35 transition"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUp className="w-3.5 h-3.5" />}
                </button>
              </form>

              {/* Real-Time Live Transcription Ticker while user speaks */}
              {liveTranscript && (
                <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3 py-1.5 text-[11.5px] text-sky-100 flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse shrink-0" />
                  <span className="font-mono text-[10px] uppercase tracking-wider text-sky-300 shrink-0">Live:</span>
                  <span className="truncate">{liveTranscript}</span>
                </div>
              )}

              {/* Ephemeral Live Streaming Reply Bubble */}
              {replyText && (
                <div className="rounded-xl bg-[#141418] border border-white/[0.07] px-3 py-2 text-[11.5px] text-[#e4e4e7] leading-relaxed flex items-start justify-between gap-2 max-h-[88px] overflow-y-auto">
                  <span className="whitespace-pre-wrap">{replyText}</span>
                  <button
                    type="button"
                    onClick={() => setReplyText('')}
                    className="text-[#64646d] hover:text-white shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {/* Row 3: Minimal Drawer Tabs (Jobs · Clips · Tasks) + 3-Hotkey Footer Hint */}
              <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-white/[0.06]">
                <div className="inline-flex items-center gap-1 text-[11px]">
                  {(
                    [
                      ['jobs', 'Agent Jobs', Layers, activeJobs.length],
                      ['clips', 'Clips', Clipboard, clips.length],
                      ['tasks', 'Tasks', ListTodo, tasks.filter((t) => !t.done).length],
                    ] as const
                  )
                    .filter(([id]) => id !== 'tasks' || notchCfg.enableTasksWidget)
                    .map(([id, label, Icon, count]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDrawerTab(id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition ${
                        drawerTab === id
                          ? 'bg-white/[0.1] text-[#f4f4f6] font-medium'
                          : 'text-[#7c7c85] hover:text-[#ededef]'
                      }`}
                    >
                      <Icon className="w-3 h-3 text-[#d96b52]" />
                      <span>{label}</span>
                      {count > 0 && <span className="font-mono text-[9.5px] opacity-70">{count}</span>}
                    </button>
                  ))}
                </div>
                <div className="font-mono text-[9.5px] text-[#64646d] hidden sm:block">
                  Ctrl+Alt Talk · 2xCtrl Type · Ctrl+Win Dictate
                </div>
              </div>

              {/* Drawer Content Area */}
              <div className="max-h-[210px] overflow-y-auto space-y-1.5 pr-0.5">
                {drawerTab === 'jobs' && (
                  jobs.length === 0 ? (
                    <div className="rounded-xl bg-[#131317] border border-white/[0.06] py-5 px-4 text-center text-[11.5px] text-[#7c7c85]">
                      No background agent jobs running. Ask above or in Workspace to build or clone any project.
                    </div>
                  ) : (
                    jobs.slice(0, 5).map((j) => {
                      const isRunning = j.status === 'running' || j.status === 'queued';
                      return (
                        <div
                          key={j.id}
                          className="rounded-xl bg-[#131317] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {isRunning ? (
                                <Loader2 className="w-3 h-3 text-[#d96b52] animate-spin shrink-0" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                              )}
                              <span className="font-mono text-[10px] text-[#8c8c96] shrink-0">{j.id.slice(0, 10)}</span>
                              <span className="text-[11.5px] font-medium text-[#f4f4f6] truncate">{j.title}</span>
                            </div>
                            <div className="text-[10.5px] text-[#7c7c85] truncate mt-0.5">{j.currentAction}</div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-[10px] text-[#a1a1aa]">{j.progress}%</span>
                            <button
                              type="button"
                              onClick={() => desktop?.showMainWindow?.('agents')}
                              className="p-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[#d4d4dc]"
                              title="Open in Aegis Agents"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )
                )}

                {drawerTab === 'clips' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10.5px] font-mono text-[#7c7c85]">Deduplicated Clipboard History</span>
                      {clips.length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiPost('/api/clipboard/clear', {}).catch(() => {});
                            setClips([]);
                          }}
                          className="text-[10.5px] text-[#8c8c96] hover:text-rose-300"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                    {clips.length === 0 ? (
                      <div className="rounded-xl bg-[#131317] border border-white/[0.06] py-5 text-center text-[11.5px] text-[#7c7c85]">
                        Copy any text to see clean callout clips here.
                      </div>
                    ) : (
                      clips.slice(0, 4).map((clip, i) => (
                        <div
                          key={clip.id}
                          className="rounded-xl bg-[#131317] border border-white/[0.07] px-3 py-2 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] font-mono text-[#d96b52]">CLIP #{i + 1}</div>
                            <div className="text-[11px] text-[#d4d4dc] line-clamp-2 mt-0.5">{clip.text}</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(clip.text);
                                setCopiedClipId(clip.id);
                                triggerHaptic('success');
                                setTimeout(() => setCopiedClipId(null), 1200);
                              }}
                              className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#ededef]"
                            >
                              {copiedClipId === clip.id ? <Check className="w-3 h-3 text-emerald-400" /> : 'Copy'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiPost('/api/voice/dictate-paste', { text: clip.text, refine: false }).catch(() => {});
                                triggerHaptic('success');
                              }}
                              className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-emerald-300"
                              title="Paste into active app"
                            >
                              Paste
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setQuery(clip.text.slice(0, 260));
                                inputRef.current?.focus();
                              }}
                              className="px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#d4d4dc]"
                            >
                              Ask
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiDelete(`/api/clipboard/${encodeURIComponent(clip.id)}`).catch(() => {});
                                setClips((prev) => prev.filter((c) => c.id !== clip.id));
                              }}
                              className="p-1 text-[#64646d] hover:text-rose-300"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {drawerTab === 'tasks' && (
                  <div className="space-y-1.5">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newTask.trim()) return;
                        setTasks((prev) => [{ id: `t-${Date.now()}`, text: newTask.trim(), done: false }, ...prev]);
                        setNewTask('');
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        value={newTask}
                        onChange={(e) => setNewTask(e.target.value)}
                        placeholder="Quick task..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#131317] border border-white/[0.08] text-[11.5px] text-[#ededef]"
                      />
                      <button
                        type="submit"
                        disabled={!newTask.trim()}
                        className="p-1.5 rounded-lg bg-[#d96b52] text-white disabled:opacity-35"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </form>
                    {tasks.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-lg bg-[#131317] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))
                          }
                          className="flex items-center gap-2 min-w-0 text-left flex-1"
                        >
                          <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${t.done ? 'text-emerald-400' : 'text-[#52525b]'}`} />
                          <span className={`truncate ${t.done ? 'line-through text-[#64646d]' : 'text-[#e4e4e7]'}`}>{t.text}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTasks((prev) => prev.filter((x) => x.id !== t.id))}
                          className="text-[#64646d] hover:text-rose-300"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
