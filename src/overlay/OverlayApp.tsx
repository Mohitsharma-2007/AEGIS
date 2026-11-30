import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  applyDprTransform,
  canvasSurface,
  clampDpr,
  cropBoxToImage,
} from './drawingCoords.js';
import {
  ArrowUpRight,
  Box,
  Check,
  Circle,
  Eraser,
  Ghost,
  GripHorizontal,
  Hash,
  Highlighter,
  Mic,
  MicOff,
  PenTool,
  Redo2,
  ScanEye,
  Sparkles,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type { Sketch2DNote, Sketch2DSpec, ThreeDSceneSpec } from '../shared/types.js';
import { apiPost } from '../renderer/lib/api.js';
import { triggerHaptic } from '../renderer/lib/haptics.js';
import { speakNeuralExclusive, stopAllSpeech } from '../renderer/lib/speechPlayer.js';
import { ThreeDStudio } from './ThreeDStudio.js';
import { ClickyDrawCanvas } from './ClickyDrawCanvas.js';
import { AnnotationEngine, type AnnotatedStep } from './AnnotationEngine.js';
import { RareGridReveal, RareStepPlayer } from '../renderer/components/RareUiKit.js';

type ToolId = 'crop' | 'rect' | 'circle' | 'pen' | 'arrow' | 'highlight' | 'step' | 'text';

interface StrokeMark {
  id: string;
  tool: ToolId;
  color: string;
  points: Array<{ x: number; y: number }>;
  text?: string;
  stepNum?: number;
}

interface RegionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const COLORS = ['#d96b52', '#38bdf8', '#4ade80', '#f5b544', '#ededef'];

/** Zero-jitter smooth vector renderer (never regenerates random wobble on redraw!) */
function drawSingleMark(ctx: CanvasRenderingContext2D, m: StrokeMark) {
  if (!m.points.length) return;
  const p0 = m.points[0];
  const pLast = m.points[m.points.length - 1];

  ctx.save();
  ctx.strokeStyle = m.color;
  ctx.fillStyle = m.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (m.tool === 'crop' || m.tool === 'rect') {
    const x = Math.min(p0.x, pLast.x);
    const y = Math.min(p0.y, pLast.y);
    const w = Math.abs(pLast.x - p0.x);
    const h = Math.abs(pLast.y - p0.y);
    ctx.lineWidth = 2.4;
    if (m.tool === 'crop') {
      ctx.fillStyle = 'rgba(217, 107, 82, 0.08)';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.fill();
      ctx.stroke();
      // Precision corner brackets inspired by annotations.html
      const k = 10;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x - 4, y + k);
      ctx.lineTo(x - 4, y - 4);
      ctx.lineTo(x + k, y - 4);
      ctx.moveTo(x + w - k, y - 4);
      ctx.lineTo(x + w + 4, y - 4);
      ctx.lineTo(x + w + 4, y + k);
      ctx.moveTo(x + w + 4, y + h - k);
      ctx.lineTo(x + w + 4, y + h + 4);
      ctx.lineTo(x + w - k, y + h + 4);
      ctx.moveTo(x + k, y + h + 4);
      ctx.lineTo(x - 4, y + h + 4);
      ctx.lineTo(x - 4, y + h - k);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.stroke();
    }
  } else if (m.tool === 'circle') {
    const cx = (p0.x + pLast.x) / 2;
    const cy = (p0.y + pLast.y) / 2;
    const rx = Math.max(8, Math.abs(pLast.x - p0.x) / 2);
    const ry = Math.max(8, Math.abs(pLast.y - p0.y) / 2);
    ctx.lineWidth = 2.6;
    ctx.shadowColor = m.color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (m.tool === 'arrow') {
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(pLast.x, pLast.y);
    ctx.stroke();
    const angle = Math.atan2(pLast.y - p0.y, pLast.x - p0.x);
    const head = 14;
    ctx.beginPath();
    ctx.moveTo(pLast.x - head * Math.cos(angle - 0.45), pLast.y - head * Math.sin(angle - 0.45));
    ctx.lineTo(pLast.x, pLast.y);
    ctx.lineTo(pLast.x - head * Math.cos(angle + 0.45), pLast.y - head * Math.sin(angle + 0.45));
    ctx.stroke();
  } else if (m.tool === 'highlight') {
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 22;
    ctx.beginPath();
    m.points.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
    ctx.stroke();
  } else if (m.tool === 'pen') {
    ctx.lineWidth = 3;
    ctx.beginPath();
    m.points.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
    ctx.stroke();
  } else if (m.tool === 'step' && m.stepNum != null) {
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px Geist Mono, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(m.stepNum), p0.x, p0.y + 0.5);
  } else if (m.tool === 'text' && m.text) {
    ctx.font = '600 15px Geist, Inter, system-ui, sans-serif';
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = 4;
    ctx.strokeText(m.text, p0.x, p0.y);
    ctx.fillText(m.text, p0.x, p0.y);
  }
  ctx.restore();
}

async function cropDataUrlRegion(
  fullDataUrl: string,
  box: RegionBox,
  viewportW: number,
  viewportH: number,
): Promise<string | undefined> {
  if (!fullDataUrl) return undefined;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { sx, sy, sw, sh } = cropBoxToImage(box, viewportW, viewportH, img.width, img.height);
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(sw, sh));
      const dw = Math.max(32, Math.round(sw * scale));
      const dh = Math.max(32, Math.round(sh * scale));
      const c = document.createElement('canvas');
      c.width = dw;
      c.height = dh;
      const ctx = c.getContext('2d');
      if (!ctx) {
        resolve(undefined);
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(undefined);
    img.src = fullDataUrl;
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

/**
 * Row-grayscale fingerprint of the middle of the screen. Scroll-follow only needs vertical
 * displacement, so a one-dimensional strip is dramatically cheaper than full-frame matching.
 */
function sampleScrollStrip(img: HTMLImageElement): Float32Array {
  const sw = Math.max(64, Math.round(img.width * 0.34));
  const sx = Math.max(0, Math.round((img.width - sw) / 2));
  const sh = img.height;
  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d');
  if (!ctx) return new Float32Array(0);
  ctx.drawImage(img, sx, 0, sw, sh, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const rows = new Float32Array(sh);
  for (let y = 0; y < sh; y++) {
    let sum = 0;
    let count = 0;
    const base = y * sw * 4;
    for (let x = 0; x < sw; x += 2) {
      const i = base + x * 4;
      sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      count++;
    }
    rows[y] = count ? sum / count : 0;
  }
  return rows;
}

function estimateVerticalShift(prev: Float32Array, next: Float32Array): { shift: number; confidence: number } {
  if (!prev.length || prev.length !== next.length) return { shift: 0, confidence: 0 };
  const maxShift = Math.max(24, Math.min(340, Math.floor(prev.length * 0.42)));
  const step = 2;
  let best = 0;
  let bestErr = Number.POSITIVE_INFINITY;
  let zeroErr = Number.POSITIVE_INFINITY;
  for (let shift = -maxShift; shift <= maxShift; shift += step) {
    const start = Math.max(0, -shift);
    const end = Math.min(prev.length, prev.length - shift);
    if (end - start < prev.length * 0.45) continue;
    let err = 0;
    let n = 0;
    for (let i = start; i < end; i += 3) {
      const d = next[i] - prev[i + shift];
      err += d * d;
      n++;
    }
    err = n ? err / n : Number.POSITIVE_INFINITY;
    if (shift === 0) zeroErr = err;
    if (err < bestErr) {
      bestErr = err;
      best = shift;
    }
  }
  if (!Number.isFinite(bestErr) || !Number.isFinite(zeroErr)) return { shift: 0, confidence: 0 };
  if (Math.abs(best) < 6) return { shift: 0, confidence: 0 };
  const confidence = zeroErr > 0.001 ? 1 - bestErr / zeroErr : 0;
  return { shift: best, confidence };
}

export const OverlayApp: React.FC = () => {
  // Dual-layer canvases: committed marks NEVER redraw or shake while drawing a new shape!
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  const [bgCapture, setBgCapture] = useState<string>('');
  const bgCaptureRef = useRef<string>('');
  const runVisualExplainRef = useRef<
    (m?: '3d' | '2d' | 'annotate', p?: string, c?: RegionBox) => Promise<void>
  >(() => Promise.resolve());
  const [tool, setTool] = useState<ToolId>('crop');
  const [color, setColor] = useState<string>(COLORS[0]);
  const [mode, setMode] = useState<'3d' | '2d' | 'annotate'>('2d');
  const [autoDetect, setAutoDetect] = useState(false);
  const [transparent3D, setTransparent3D] = useState(true);
  // Marking is a deliberate mode: the overlay owns the pointer only while choosing an area or
  // drawing. Once Aegis has a result, the screen becomes click-through again.
  const [marking, setMarking] = useState(true);

  const [marks, setMarks] = useState<StrokeMark[]>([]);
  const [redoStack, setRedoStack] = useState<StrokeMark[]>([]);
  const [activeMark, setActiveMark] = useState<StrokeMark | null>(null);
  const [stepCounter, setStepCounter] = useState(1);

  const [region, setRegion] = useState<RegionBox>({ x: 140, y: 88, w: 720, h: 520 });
  const [markedCrop, setMarkedCrop] = useState<RegionBox | null>(null);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [scene3D, setScene3D] = useState<ThreeDSceneSpec | null>(null);
  // Live Three.js code returned by Gemini Web — rendered in ThreeDStudio when present.
  const [sceneCode, setSceneCode] = useState<string | null>(null);
  const [sketch2D, setSketch2D] = useState<Sketch2DSpec | null>(null);
  const [annotTitle, setAnnotTitle] = useState('');
  const [annotSteps, setAnnotSteps] = useState<AnnotatedStep[]>([]);
  const [syncedStep, setSyncedStep] = useState(0);
  const [annotCmd, setAnnotCmd] = useState<{ type: 'next' | 'prev' | 'pause' | 'play' | 'replay'; nonce: number } | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const explainAbortRef = useRef<AbortController | null>(null);
  const explainRequestIdRef = useRef<string | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number }>({ x: 320, y: 220 });
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [draggingInline, setDraggingInline] = useState<{ dx: number; dy: number } | null>(null);
  const [card2DPos, setCard2DPos] = useState<{ x: number; y: number; w: number; h: number }>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const w = Math.min(1120, Math.max(760, Math.round(vw * 0.62)));
    const h = Math.min(820, Math.max(600, Math.round(vh * 0.78)));
    return { x: Math.max(20, vw - w - 24), y: Math.max(62, Math.round((vh - h) / 2) - 8), w, h };
  });
  const [dragging2D, setDragging2D] = useState<{ dx: number; dy: number } | null>(null);
  const [resizing2D, setResizing2D] = useState<{ sx: number; sy: number; sw: number; sh: number } | null>(null);
  const [detectBanner, setDetectBanner] = useState<string>('');

  const hasResult = Boolean(scene3D || sketch2D || annotSteps.length > 0);
  const markingRef = useRef(marking);
  const hasResultRef = useRef(hasResult);
  const regionRef = useRef(region);
  const markedCropRef = useRef<RegionBox | null>(markedCrop);
  const promptRef = useRef(prompt);
  const modeRef = useRef(mode);
  const hotkeyHandlerRef = useRef<(payload?: { cursor?: { x: number; y: number } }) => void>(() => {});
  const voiceCommandHandlerRef = useRef<(payload?: { text?: string; mode?: string }) => void>(() => {});
  const confirmRunRef = useRef<() => void>(() => {});
  const lastVoiceIntentRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const scrollTrackRef = useRef<{ prev: Float32Array | null; busy: boolean }>({ prev: null, busy: false });
  markingRef.current = marking;
  hasResultRef.current = hasResult;
  regionRef.current = region;
  markedCropRef.current = markedCrop;
  promptRef.current = prompt;
  modeRef.current = mode;

  useEffect(() => {
    // Results mean marking is finished. Flip back to click-through without disturbing the paper.
    if (hasResult) setMarking(false);
  }, [hasResult]);

  const cancelServerVisualRequests = (requestId?: string | null) => {
    void fetch('/api/visual/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestId ? { requestId } : {}),
    }).catch(() => {});
  };

  const clearOverlayMarks = () => {
    if (explainAbortRef.current) {
      try {
        explainAbortRef.current.abort();
      } catch {}
      explainAbortRef.current = null;
    }
    if (explainRequestIdRef.current) {
      cancelServerVisualRequests(explainRequestIdRef.current);
      explainRequestIdRef.current = null;
    }
    setLoading(false);
    stopAllSpeech();
    (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop?.triggerGlow?.({ hide: true });
    setMarks([]);
    setRedoStack([]);
    setActiveMark(null);
    setStepCounter(1);
    setMarkedCrop(null);
    setScene3D(null);
    setSceneCode(null);
    setSketch2D(null);
    setAnnotTitle('');
    setAnnotSteps([]);
    setSyncedStep(0);
    setAnnotCmd(null);
    setTextDraft(null);
    setDraggingInline(null);
    setDetectBanner('');
    setDragging2D(null);
    setResizing2D(null);
    setMarking(true);
    scrollTrackRef.current.prev = null;
  };

  /** Clear Aegis's output but keep the live capture, so a new area can be marked immediately. */
  const clearVisualResults = () => {
    stopAllSpeech();
    setScene3D(null);
    setSceneCode(null);
    setSketch2D(null);
    setAnnotTitle('');
    setAnnotSteps([]);
    setSyncedStep(0);
    setAnnotCmd(null);
    setDetectBanner('');
    setMarking(true);
    scrollTrackRef.current.prev = null;
  };

  const resetOverlayState = () => {
    clearOverlayMarks();
    try {
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.onstop = null;
        mediaRecRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    } catch {}
    setVoiceListening(false);
    setBgCapture('');
    setMarking(true);
    scrollTrackRef.current.prev = null;
    void fetch('/api/voice/mute-wake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ muted: false }),
    }).catch(() => {});
  };

  // Size both canvases on mount, on resize, and whenever display scaling
  // changes. Moving the overlay to a monitor with a different DPI otherwise
  // leaves a stale surface behind. Never runs inside pointer-move.
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const syncSize = () => {
      const dpr = clampDpr(window.devicePixelRatio);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const surface = canvasSurface(vw, vh, dpr);
      for (const c of [committedCanvasRef.current, activeCanvasRef.current]) {
        if (!c) continue;
        // Backing store in device pixels; the element stays at its CSS size.
        c.width = surface.width;
        c.height = surface.height;
        c.style.width = `${surface.cssWidth}px`;
        c.style.height = `${surface.cssHeight}px`;
      }
      const ctx = committedCanvasRef.current?.getContext('2d');
      if (ctx) {
        // Assigning width/height resets the transform, so re-apply it here.
        applyDprTransform(ctx, dpr);
        ctx.clearRect(0, 0, vw, vh);
        for (const m of marks) drawSingleMark(ctx, m);
      }
      const activeCtx = activeCanvasRef.current?.getContext('2d');
      if (activeCtx) applyDprTransform(activeCtx, dpr);
    };
    const onDpiChange = () => {
      syncSize();
      watchDpr();
    };
    const watchDpr = () => {
      mq?.removeEventListener('change', onDpiChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', onDpiChange);
    };
    syncSize();
    watchDpr();
    window.addEventListener('resize', syncSize);
    return () => {
      window.removeEventListener('resize', syncSize);
      mq?.removeEventListener('change', onDpiChange);
    };
  }, [marks]);

  // Redraw ONLY committed layer when marks array changes
  useEffect(() => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    applyDprTransform(ctx, window.devicePixelRatio);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const m of marks) drawSingleMark(ctx, m);
  }, [marks]);

  // Redraw ONLY active stroke layer while dragging — committed shapes stay 100% frozen!
  useEffect(() => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    applyDprTransform(ctx, window.devicePixelRatio);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    if (activeMark) drawSingleMark(ctx, activeMark);
  }, [activeMark]);

  const playNotchToDrawingMorph = () => {
    if (!toolbarRef.current) return;
    gsap.killTweensOf(toolbarRef.current);
    gsap.fromTo(
      toolbarRef.current,
      { y: -6, scaleX: 0.34, scaleY: 0.72, opacity: 0.92, transformOrigin: '50% 0%' },
      { y: 0, scaleX: 1, scaleY: 1, opacity: 1, duration: 0.44, ease: 'back.out(1.25)' },
    );
  };

  useEffect(() => {
    playNotchToDrawingMorph();
    // Keep the wake-word daemon alive while Aegis Drawing is open. Muting it here used to make
    // "Hey Aegis" dead exactly when the person needed it.
    void fetch('/api/voice/mute-wake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ muted: false }),
    }).catch(() => {});
    const desktop = (window as unknown as {
      agesDesktop?: {
        onOverlayCaptured?: (
          cb: (payload: {
            dataUrl?: string;
            autoPrompt?: string;
            autoMode?: string;
            cursor?: { x: number; y: number };
          }) => void,
        ) => () => void;
        onOverlayReset?: (cb: () => void) => () => void;
        onOverlayHotkey?: (cb: (payload?: { cursor?: { x: number; y: number } }) => void) => () => void;
        onOverlayVoiceCommand?: (cb: (payload?: { text?: string; mode?: string }) => void) => () => void;
        closeOverlay?: () => void;
      };
    }).agesDesktop;

    const unsubCap = desktop?.onOverlayCaptured?.((payload) => {
      resetOverlayState();
      playNotchToDrawingMorph();
      const captured = payload.dataUrl && payload.dataUrl.length > 64 ? payload.dataUrl : '';
      bgCaptureRef.current = captured;
      if (captured) {
        setBgCapture(captured);
        setDetectBanner('Aegis Drawing ready · adjust the marked area, then press the hotkey again or Draw this area');
      } else {
        setBgCapture('');
        setDetectBanner('Live overlay ready · mark the area to explain');
      }
      // Arm a cursor-centered region immediately. The first hotkey opens the sheet; the next
      // press (or Enter / Draw this area) calls Aegis Drawing on exactly that area.
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(1060, Math.max(680, Math.round(vw * 0.6)));
      const h = Math.min(700, Math.max(440, Math.round(vh * 0.58)));
      const cursor = payload.cursor || { x: Math.round(vw / 2), y: Math.round(vh * 0.46) };
      const box = {
        x: Math.max(24, Math.min(vw - w - 24, Math.round(cursor.x - w / 2))),
        y: Math.max(84, Math.min(vh - h - 132, Math.round(cursor.y - h / 2))),
        w,
        h,
      };
      setRegion(box);
      setMarkedCrop(box);
      setMarking(true);
      // Voice/text scenario: "see my screen and explain this in 2D/3D" arrives as autoPrompt and
      // runs immediately against the fresh capture — no tray, mascot or manual mode picking.
      if (payload.autoPrompt) {
        const autoMode =
          payload.autoMode === '3d' || payload.autoMode === '2d' || payload.autoMode === 'annotate'
            ? payload.autoMode
            : undefined;
        setMarking(false);
        window.setTimeout(() => {
          void runVisualExplainRef.current(autoMode, payload.autoPrompt, box);
        }, 90);
      }
    });
    const unsubReset = desktop?.onOverlayReset?.(() => {
      resetOverlayState();
    });
    const unsubHotkey = desktop?.onOverlayHotkey?.((payload) => {
      hotkeyHandlerRef.current(payload);
    });
    const unsubVoice = desktop?.onOverlayVoiceCommand?.((payload) => {
      voiceCommandHandlerRef.current(payload);
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        resetOverlayState();
        desktop?.closeOverlay?.();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setMarks((prev) => {
          if (!prev.length) return prev;
          const popped = prev[prev.length - 1];
          setRedoStack((r) => [...r, popped]);
          return prev.slice(0, -1);
        });
      } else if (e.key === 'Enter' && markingRef.current && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
        e.preventDefault();
        confirmRunRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unsubCap?.();
      unsubReset?.();
      unsubHotkey?.();
      unsubVoice?.();
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const runVisualExplain = async (overrideMode?: '3d' | '2d' | 'annotate', overridePrompt?: string, cropBox?: RegionBox) => {
    // Cancel any previous in-flight overlay request (client + server) before starting a new one
    if (explainAbortRef.current) {
      try {
        explainAbortRef.current.abort();
      } catch {}
    }
    if (explainRequestIdRef.current) {
      cancelServerVisualRequests(explainRequestIdRef.current);
    }
    const ctrl = new AbortController();
    const requestId = `vis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    explainAbortRef.current = ctrl;
    explainRequestIdRef.current = requestId;

    const postLive = async <T,>(url: string, body: Record<string, unknown>): Promise<T> => {
      // Generous 120s safety ceiling so complex 3D/vision models are never artificially cut off
      const hardTimer = setTimeout(() => {
        try {
          ctrl.abort();
        } catch {}
      }, 120000);
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, requestId }),
          signal: ctrl.signal,
        });
        const data = (await r.json().catch(() => ({}))) as T & { error?: string };
        if (!r.ok) {
          throw new Error(data.error || `HTTP ${r.status}`);
        }
        return data;
      } finally {
        clearTimeout(hardTimer);
      }
    };

    const rawPrompt = (overridePrompt ?? prompt).trim();
    const inferredMode: '3d' | '2d' | 'annotate' =
      overrideMode ||
      (/\b(3d|3-d|three\s*d|3d\s+model|cutaway\s+model|in\s+3d|rotate\s+3d)\b/i.test(rawPrompt)
        ? '3d'
        : /\b(how\s+(?:do\s+i|to|can\s+i)|step\s*by\s*step|guide\s+me|walk\s+me\s+through|where\s+(?:do\s+i|to)\s+click|export|render|annotate|highlight|point\s+out)\b/i.test(
            rawPrompt,
          )
          ? 'annotate'
          : '2d');
    const targetMode = inferredMode;
    const targetPrompt =
      rawPrompt ||
      (targetMode === '3d'
        ? 'Generate a structured 3D interactive cutaway model of what is shown part by part'
        : targetMode === 'annotate'
          ? 'Walk through what is shown step by step with cursor highlights and borders'
          : 'Explain this from input to output step by step with visual diagram and highlights');
    setMode(targetMode);
    setLoading(true);
    setSyncedStep(0);
    setDetectBanner('');
    const glowApi = (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop;
    glowApi?.triggerGlow?.({
      mode: 'working',
      color: 'coral',
      tag: 'Working',
      text: targetMode === '3d' ? 'Building 3D + annotations…' : targetMode === 'annotate' ? 'Annotating region…' : 'Analyzing 2D + highlights…',
      persistent: true,
    });
    try {
      const boxToCrop = cropBox || markedCrop || undefined;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const capture = bgCaptureRef.current || bgCapture;
      // CRITICAL: the mapping box MUST describe the exact viewport region the image we send covers,
      // or every annotation lands in the wrong place. Crop image -> its box; full shot -> full viewport.
      let croppedRegionDataUrl: string | undefined;
      let fullCompressed: string | undefined;
      let mappingBox: RegionBox;
      if (boxToCrop && capture) {
        croppedRegionDataUrl = await cropDataUrlRegion(capture, boxToCrop, viewportW, viewportH);
        mappingBox = croppedRegionDataUrl ? boxToCrop : { x: 0, y: 0, w: viewportW, h: viewportH };
      } else {
        mappingBox = { x: 0, y: 0, w: viewportW, h: viewportH };
      }
      if (!croppedRegionDataUrl && capture) {
        fullCompressed = await cropDataUrlRegion(capture, { x: 0, y: 0, w: viewportW, h: viewportH }, viewportW, viewportH);
      }
      // Region used only to place the 2D/3D cards beside the marked content (never for coord mapping).
      const effectiveCropBox: RegionBox =
        boxToCrop || {
          x: 80,
          y: 80,
          w: Math.max(480, viewportW - 160),
          h: Math.max(360, viewportH - 200),
        };
      if (ctrl.signal.aborted) return;

      if (targetMode === 'annotate') {
        const res = await postLive<{
          ok: boolean;
          title?: string;
          provider?: string;
          model?: string;
          steps?: AnnotatedStep[];
        }>('/api/visual/annotate', {
          prompt: targetPrompt,
          cropBox: mappingBox,
          fullScreenDataUrl: fullCompressed,
          croppedRegionDataUrl,
        });
        if (ctrl.signal.aborted) return;
        setScene3D(null);
        setSketch2D(null);
        setAnnotTitle(res.title || 'Sequential Walkthrough');
        setAnnotSteps(res.steps || []);
        if (res.model) setDetectBanner(`${res.provider || 'live'} · ${res.model}`);
        triggerHaptic('success');
        glowApi?.triggerGlow?.({ hide: true });
        return;
      }

      if (targetMode === '2d') {
        // Gemini Web is the single, fast 2D source: ONE round-trip returns an annotated SVG diagram,
        // so we no longer wait on the slow parallel local model calls. The local structured engine is
        // kept only as a fallback for when Gemini Web is unavailable.
        const bridgeRes2d = await postLive<{
          ok: boolean;
          engine?: string;
          codeSnippet?: string;
          summary?: string;
          explanation?: string;
          geminiModel?: string;
          geminiThreadId?: string;
          notes?: Sketch2DNote[];
          visualTitle?: string;
        }>('/api/bridge/gemini-visual', {
          imageDataUrl: croppedRegionDataUrl || fullCompressed,
          prompt: targetPrompt,
          mode: '2d',
        }).catch(() => null);
        if (ctrl.signal.aborted) return;

        const svg =
          bridgeRes2d?.ok && bridgeRes2d.codeSnippet && /<svg[\s\S]*<\/svg>/i.test(bridgeRes2d.codeSnippet)
            ? bridgeRes2d.codeSnippet.trim()
            : null;

        setScene3D(null);
        setAnnotSteps([]);

        const placeCard2D = () => {
          const cw = Math.min(
            1120,
            Math.max(760, Math.round(window.innerWidth * 0.62)),
            Math.max(420, window.innerWidth - 40),
          );
          const ch = Math.min(
            830,
            Math.max(600, Math.round(window.innerHeight * 0.8)),
            Math.max(360, window.innerHeight - 88),
          );
          let cx = Math.max(20, window.innerWidth - cw - 24);
          const cy = Math.max(58, Math.min(window.innerHeight - ch - 92, Math.round((window.innerHeight - ch) / 2)));
          const rightSpace = window.innerWidth - (effectiveCropBox.x + effectiveCropBox.w + 24);
          const leftSpace = effectiveCropBox.x - 24;
          if (rightSpace >= cw) cx = effectiveCropBox.x + effectiveCropBox.w + 24;
          else if (leftSpace >= cw) cx = effectiveCropBox.x - cw - 24;
          setCard2DPos({ x: cx, y: cy, w: cw, h: ch });
        };

        if (svg) {
          const title =
            (bridgeRes2d?.visualTitle || '').trim() ||
            targetPrompt.slice(0, 60) ||
            'Aegis Drawing';
          const spoken = bridgeRes2d?.explanation || `Here is the annotated 2D diagram for: ${targetPrompt.slice(0, 90)}.`;
          const sketch: Sketch2DSpec & { customSvg?: string } = {
            id: `gemini2d-${Date.now()}`,
            title,
            summary: spoken,
            steps: [],
            followUps: [],
            customSvg: svg,
            diagramNotes: bridgeRes2d?.notes,
            diagramViewBox: '0 0 1000 640',
          };
          setSketch2D(sketch);
          setAnnotTitle(title);
          placeCard2D();
          // Speak Gemini's own explanation while the annotated SVG is on screen.
          void speakNeuralExclusive({ text: spoken });
          const modelTag = bridgeRes2d?.geminiModel || 'Hydrogen';
          const threadTag = bridgeRes2d?.geminiThreadId ? ` (${bridgeRes2d.geminiThreadId.slice(0, 12)})` : '';
          setDetectBanner(`Gemini Web · ${modelTag}${threadTag}`);
        } else {
          const genRes = await postLive<{
            mode: '3d' | '2d';
            provider?: string;
            model?: string;
            explanation?: string;
            sketch?: Sketch2DSpec & { customSvg?: string };
          }>('/api/visual/generate', {
            prompt: targetPrompt,
            mode: '2d',
            style: 'sketchy',
            fullScreenDataUrl: fullCompressed,
            croppedRegionDataUrl,
          }).catch(() => null);
          if (ctrl.signal.aborted) return;
          if (genRes?.sketch) {
            setSketch2D(genRes.sketch);
            setAnnotTitle(genRes.sketch.title || 'Live Walkthrough');
            placeCard2D();
            const spokenOverview =
              genRes.explanation ||
              genRes.sketch.summary ||
              `${genRes.sketch.title}. ${(genRes.sketch.steps || []).slice(0, 3).map((s) => `${s.label}: ${s.note}`).join('. ')}`;
            if (spokenOverview) void speakNeuralExclusive({ text: spokenOverview });
            if (genRes.model) setDetectBanner(`${genRes.provider || 'live'} · ${genRes.model}`);
          } else {
            setDetectBanner('Aegis Drawing could not return a 2D diagram — try a clearer crop.');
          }
        }
        triggerHaptic('success');
        glowApi?.triggerGlow?.({ hide: true });
        return;
      }

      // 3D Mode: Gemini Web is the primary, accurate source. We ask Gemini FIRST and only fall back to
      // the local Nemotron→Qwen engine when Gemini fails, so a slow local model call never delays a
      // valid Gemini snippet (which used to be a parallel Promise.all that blocked the fast path).
      setAnnotSteps([]);
      setSketch2D(null);
      const bridgeRes = await postLive<{
        ok: boolean;
        geminiThreadId?: string;
        engine?: string;
        codeSnippet?: string;
        geminiModel?: string;
        explanation?: string;
      }>('/api/bridge/gemini-visual', {
        imageDataUrl: croppedRegionDataUrl || fullCompressed,
        prompt: targetPrompt,
        mode: '3d',
      }).catch(() => null);
      if (ctrl.signal.aborted) return;

      const geminiSnippet =
        bridgeRes?.ok && bridgeRes.codeSnippet && bridgeRes.codeSnippet.trim()
          ? bridgeRes.codeSnippet.trim()
          : null;

      if (geminiSnippet) {
        // Gemini's code is the single source of truth for what is on screen. ThreeDStudio reads the
        // structured `parts` array that buildScene returns to drive the part-by-part reveal + callouts.
        setSceneCode(geminiSnippet);
        setScene3D({
          id: `gemini-${Date.now()}`,
          slug: 'gemini-web-3d',
          title: targetPrompt.slice(0, 60) || 'Gemini Web 3D',
          summary:
            bridgeRes?.explanation ||
            'Live Three.js scene generated by Gemini Web from your marked region.',
          template: 'custom',
          styleDefault: 'sketchy',
          scaleLabel: 'GEMINI WEB · THREE.JS',
          tags: ['gemini-web', 'threejs'],
          parts: [],
          walkthrough: [],
          source: 'llm',
        });
        const modelTag = bridgeRes?.geminiModel || 'Neon';
        const threadTag = bridgeRes?.geminiThreadId ? ` (${bridgeRes.geminiThreadId.slice(0, 12)})` : '';
        setDetectBanner(`Gemini Web · ${modelTag}${threadTag}`);
      } else {
        // Gemini Web unavailable — fall back to the structured Aegis engine.
        const res3d = await postLive<{
          mode: '3d' | '2d';
          provider?: string;
          model?: string;
          scene?: ThreeDSceneSpec;
          error?: string;
        }>('/api/visual/generate', {
          prompt: targetPrompt,
          mode: '3d',
          style: 'sketchy',
          fullScreenDataUrl: fullCompressed,
          croppedRegionDataUrl,
        }).catch(() => null);
        if (ctrl.signal.aborted) return;
        setSceneCode(null);
        if (res3d?.scene) {
          setScene3D(res3d.scene);
          if (res3d.model) setDetectBanner(`${res3d.provider || 'live'} · ${res3d.model}`);
        } else {
          setDetectBanner(res3d?.error || 'Live 3D engine did not return a scene — try a clearer crop or switch to 2D.');
        }
      }
      triggerHaptic('success');
      glowApi?.triggerGlow?.({ hide: true });
    } catch (err) {
      if (ctrl.signal.aborted && explainAbortRef.current !== ctrl) return;
      setDetectBanner(
        ctrl.signal.aborted
          ? 'Vision request timed out — click retry or switch to 2D/3D.'
          : err instanceof Error
            ? err.message
            : 'Live vision request failed.',
      );
      glowApi?.triggerGlow?.({ hide: true });
    } finally {
      if (explainAbortRef.current === ctrl) {
        explainAbortRef.current = null;
      }
      setLoading(false);
    }
  };

  // Keep a stable ref so the overlay-captured listener (registered once) always calls the latest
  // runVisualExplain, including the freshly captured screen image.
  runVisualExplainRef.current = runVisualExplain;

  /** Put a cursor-centered marquee on screen so a second hotkey press can confirm it. */
  const armRegionAt = (cursor?: { x: number; y: number }) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(1060, Math.max(680, Math.round(vw * 0.6)));
    const h = Math.min(700, Math.max(440, Math.round(vh * 0.58)));
    const cx = cursor?.x ?? Math.round(vw / 2);
    const cy = cursor?.y ?? Math.round(vh * 0.46);
    const box: RegionBox = {
      x: Math.max(24, Math.min(vw - w - 24, Math.round(cx - w / 2))),
      y: Math.max(84, Math.min(vh - h - 132, Math.round(cy - h / 2))),
      w,
      h,
    };
    setRegion(box);
    setMarkedCrop(box);
    setMarking(true);
    setDetectBanner('Area armed · press the Aegis hotkey again, Enter, or Draw this area');
  };

  const confirmAndDraw = (box?: RegionBox) => {
    const chosen = box || markedCropRef.current || regionRef.current;
    if (!chosen || chosen.w < 40 || chosen.h < 40) {
      setDetectBanner('Mark the area first, then call Aegis Drawing.');
      return;
    }
    if (!bgCaptureRef.current) {
      setDetectBanner('No screen capture yet — press the Aegis hotkey to start Aegis Drawing.');
      return;
    }
    setMarkedCrop(chosen);
    setRegion(chosen);
    setMarking(false);
    void runVisualExplain(
      modeRef.current,
      promptRef.current ||
        'Explain this marked area from input to output with a labelled technical diagram and annotations',
      chosen,
    );
  };

  const handleOverlayHotkey = (payload?: { cursor?: { x: number; y: number } }) => {
    if (loading) return;
    // With results on screen, the hotkey starts a fresh area instead of closing or recapturing.
    if (hasResultRef.current || !markingRef.current) {
      clearVisualResults();
      setMarks([]);
      setRedoStack([]);
      setActiveMark(null);
      setTextDraft(null);
      armRegionAt(payload?.cursor);
      return;
    }
    confirmAndDraw();
  };

  const handleOverlaySpokenIntent = (spoken: string, forcedMode?: '3d' | '2d' | 'annotate') => {
    const clean = spoken.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    const now = Date.now();
    // The renderer's EventSource and the main-process forward can deliver the same utterance.
    if (lastVoiceIntentRef.current.text === lower && now - lastVoiceIntentRef.current.at < 700) return;
    lastVoiceIntentRef.current = { text: lower, at: now };

    if (/^(?:next|next\s+step|continue|forward)$/i.test(lower)) {
      setAnnotCmd({ type: 'next', nonce: Date.now() });
      return;
    }
    if (/^(?:previous|prev|back|previous\s+step)$/i.test(lower)) {
      setAnnotCmd({ type: 'prev', nonce: Date.now() });
      return;
    }
    if (/^(?:pause|stop\s+talking|wait|hold\s+on)$/i.test(lower)) {
      setAnnotCmd({ type: 'pause', nonce: Date.now() });
      return;
    }
    if (/^(?:play|resume)$/i.test(lower)) {
      setAnnotCmd({ type: 'play', nonce: Date.now() });
      return;
    }
    if (/^(?:replay|restart|again)$/i.test(lower)) {
      setAnnotCmd({ type: 'replay', nonce: Date.now() });
      return;
    }
    if (/^(?:close|close\s+overlay|exit|clear\s+all)$/i.test(lower)) {
      resetOverlayState();
      (window as unknown as { agesDesktop?: { closeOverlay?: () => void } }).agesDesktop?.closeOverlay?.();
      return;
    }

    setPrompt(clean);
    if (forcedMode) {
      void runVisualExplain(forcedMode, clean, markedCropRef.current || regionRef.current);
    } else if (/\b(3d|three\s*d|model|render\s+3d|build\s+3d)\b/i.test(lower)) {
      void runVisualExplain('3d', clean, markedCropRef.current || regionRef.current);
    } else if (/\b(annotate|highlight\s+only|point\s+out|cursor\s+guide)\b/i.test(lower)) {
      void runVisualExplain('annotate', clean, markedCropRef.current || regionRef.current);
    } else {
      // Respect current mode (default 2D -> runs Paired 2D Flowchart + Screen Topic Highlights + Animated Cursor!)
      void runVisualExplain(mode, clean, markedCropRef.current || regionRef.current);
    }
  };

  const handleOverlayVoicePayload = (payload?: { text?: string; mode?: string }) => {
    const raw = String(payload?.text || '').trim();
    if (!raw) return;
    const clean = raw.replace(/^(hey\s+ages|hey\s+aegis|hey\s+edges|hey\s+agent)[,\s]*/i, '').trim();
    if (!clean) return;
    const forced =
      payload?.mode === '3d' || payload?.mode === '2d' || payload?.mode === 'annotate'
        ? (payload.mode as '3d' | '2d' | 'annotate')
        : undefined;
    if (forced) setMode(forced);
    handleOverlaySpokenIntent(clean, forced);
  };

  hotkeyHandlerRef.current = handleOverlayHotkey;
  voiceCommandHandlerRef.current = handleOverlayVoicePayload;
  confirmRunRef.current = () => confirmAndDraw();

  const toggleOverlayVoice = async () => {
    const glowApi = (window as unknown as { agesDesktop?: { triggerGlow?: (p: unknown) => void } }).agesDesktop;
    if (voiceListening) {
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      } else {
        setVoiceListening(false);
        glowApi?.triggerGlow?.({ hide: true });
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setDetectBanner('Microphone unavailable in overlay.');
      return;
    }
    try {
      stopAllSpeech();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      mediaRecRef.current = recorder;
      const chunks: BlobPart[] = [];

      setVoiceListening(true);
      setDetectBanner('Listening… tell Ages what to explain, highlight, or draw');
      triggerHaptic('listen_start');
      glowApi?.triggerGlow?.({
        mode: 'listening',
        color: 'blue',
        tag: 'Overlay Voice',
        text: 'Speak to explain or annotate…',
        persistent: true,
      });

      let vadTimer: ReturnType<typeof setInterval> | null = null;
      let audioCtx: AudioContext | null = null;
      try {
        audioCtx = new AudioContext();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let heardSpeech = false;
        let silenceMs = 0;
        let noiseFloor = 0.004;
        const startedAt = Date.now();
        vadTimer = setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          if (!heardSpeech && Date.now() - startedAt < 450) {
            noiseFloor = Math.min(0.015, Math.max(0.003, noiseFloor * 0.7 + rms * 0.3));
          }
          if (rms > Math.max(0.0085, noiseFloor * 2.1)) {
            heardSpeech = true;
            silenceMs = 0;
          } else if (heardSpeech) {
            silenceMs += 120;
          }
          if ((heardSpeech && silenceMs >= 1350) || Date.now() - startedAt > 14000) {
            if (recorder.state !== 'inactive') recorder.stop();
          }
        }, 120);
      } catch {}

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        if (vadTimer) clearInterval(vadTimer);
        void audioCtx?.close().catch(() => {});
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        setVoiceListening(false);
        if (!chunks.length) {
          glowApi?.triggerGlow?.({ hide: true });
          return;
        }
        setDetectBanner('Transcribing speech…');
        const blob = new Blob(chunks, { type: mime });
        const form = new FormData();
        form.append('audio', blob, 'overlay-voice.webm');
        form.append('language', 'auto-in');
        try {
          const res = await fetch('/api/voice/stt', { method: 'POST', body: form });
          const json = (await res.json()) as { ok?: boolean; text?: string; error?: string };
          const text = (json.text || '').trim();
          if (json.ok && text) {
            handleOverlaySpokenIntent(text);
          } else {
            setDetectBanner(json.error || 'Could not hear speech — click mic to retry.');
            glowApi?.triggerGlow?.({ hide: true });
          }
        } catch {
          setDetectBanner('STT connection error.');
          glowApi?.triggerGlow?.({ hide: true });
        }
      };
      recorder.start(200);
    } catch {
      setVoiceListening(false);
      setDetectBanner('Microphone permission denied.');
    }
  };

  // Subscribe overlay to global /api/voice/stream ONLY while the overlay is visibly active with a capture!
  const intentHandlerRef = useRef(handleOverlaySpokenIntent);
  intentHandlerRef.current = handleOverlaySpokenIntent;
  const overlayActiveRef = useRef(false);
  overlayActiveRef.current = Boolean(bgCapture) || marking || Boolean(scene3D || sketch2D || annotSteps.length);
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/voice/stream');
      es.onmessage = (m) => {
        try {
          if (!overlayActiveRef.current || document.hidden) return;
          const evt = JSON.parse(m.data) as { type?: string; text?: string; uiAction?: string };
          if (evt.type === 'wake_command' && evt.text) {
            const cleaned = evt.text.replace(/^(hey\s+ages|hey\s+aegis|hey\s+edges|hey\s+agent)[,\s]*/i, '').trim();
            if (
              cleaned &&
              /\b(explain|annotate|highlight|draw|2d|3d|next|previous|pause|resume|play|replay|wait|close|exit|clear|stop)\b/i.test(
                cleaned,
              )
            ) {
              intentHandlerRef.current(cleaned);
            }
          }
        } catch {}
      };
    } catch {}
    return () => {
      es?.close();
    };
  }, []);

  // Pointer policy: while marking, the whole screen is ours. After results, only the actual Aegis
  // surfaces (toolbar, paper, inspector, callouts) are hit-tested; everywhere else clicks fall
  // straight through to the app underneath.
  useEffect(() => {
    const desktop = (window as unknown as {
      agesDesktop?: {
        setOverlayPointerState?: (state: {
          force: boolean;
          rects: Array<{ x: number; y: number; w: number; h: number }>;
        }) => void;
      };
    }).agesDesktop;
    if (!desktop?.setOverlayPointerState) return;
    let lastSignature = '';
    const send = () => {
      const rects = Array.from(document.querySelectorAll<HTMLElement>('[data-aegis-interactive="true"]'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        })
        .filter(
          (r) =>
            r.w > 2 &&
            r.h > 2 &&
            r.x < window.innerWidth &&
            r.y < window.innerHeight &&
            r.x + r.w > 0 &&
            r.y + r.h > 0,
        );
      const force = markingRef.current || Boolean(draggingInline || dragging2D || resizing2D);
      const signature = JSON.stringify({
        force,
        rects: rects.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]),
      });
      if (signature === lastSignature) return;
      lastSignature = signature;
      desktop.setOverlayPointerState?.({ force, rects });
    };
    send();
    const id = window.setInterval(send, 240);
    window.addEventListener('resize', send);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', send);
    };
  }, [
    marking,
    hasResult,
    draggingInline,
    dragging2D,
    resizing2D,
    card2DPos.x,
    card2DPos.y,
    card2DPos.w,
    card2DPos.h,
    region.x,
    region.y,
    region.w,
    region.h,
  ]);

  // Scroll-follow: recapture the protected desktop and shift the annotated targets by the measured
  // vertical displacement, so the underline and callouts stay on the line the person is reading.
  const annotating = annotSteps.length > 0;
  useEffect(() => {
    if (!annotating || marking) {
      scrollTrackRef.current.prev = null;
      return;
    }
    const desktop = (window as unknown as {
      agesDesktop?: { captureScreen?: () => Promise<{ dataUrl?: string; height?: number; width?: number }> };
    }).agesDesktop;
    if (!desktop?.captureScreen) return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled || scrollTrackRef.current.busy) return;
      scrollTrackRef.current.busy = true;
      try {
        const cap = await desktop.captureScreen?.();
        if (cancelled || !cap?.dataUrl) return;
        const img = await loadImageElement(cap.dataUrl);
        const strip = sampleScrollStrip(img);
        const prev = scrollTrackRef.current.prev;
        if (prev && prev.length === strip.length) {
          const { shift, confidence } = estimateVerticalShift(prev, strip);
          if (shift !== 0 && confidence > 0.28) {
            const scale = window.innerHeight / Math.max(1, img.height);
            // `shift` is positive when the captured content moved UP the screen (the next frame
            // matches a lower row of the previous one). Targets must move the opposite way.
            const dy = -shift * scale;
            if (Math.abs(dy) >= 4) {
              setAnnotSteps((prevSteps) =>
                prevSteps.map((s) => ({
                  ...s,
                  target: {
                    ...s.target,
                    y: Math.max(8, Math.min(window.innerHeight - 40, s.target.y + dy)),
                  },
                })),
              );
            }
          }
        }
        scrollTrackRef.current.prev = strip;
      } catch {
        // A capture can fail while the desktop is switching windows; next tick recovers.
      } finally {
        scrollTrackRef.current.busy = false;
      }
    };
    const id = window.setInterval(() => void tick(), 1400);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [annotating, marking]);

  const onCanvasDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = { x: e.clientX, y: e.clientY };
    if (tool === 'text') {
      setTextDraft({ x: pt.x, y: pt.y, value: '' });
      return;
    }
    if (tool === 'step') {
      const mark: StrokeMark = { id: `st-${Date.now()}`, tool: 'step', color, points: [pt], stepNum: stepCounter };
      setMarks((prev) => [...prev, mark]);
      setRedoStack([]);
      setStepCounter((n) => n + 1);
      return;
    }
    setActiveMark({
      id: `m-${Date.now()}`,
      tool,
      color,
      points: [pt],
    });
  };

  const onCanvasMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeMark) return;
    if (activeMark.tool === 'pen' || activeMark.tool === 'highlight') {
      setActiveMark({ ...activeMark, points: [...activeMark.points, { x: e.clientX, y: e.clientY }] });
    } else {
      // Geometric shapes only need start & current endpoint — zero wasted points, zero shake
      setActiveMark({ ...activeMark, points: [activeMark.points[0], { x: e.clientX, y: e.clientY }] });
    }
  };

  const onCanvasUp = () => {
    if (!activeMark) return;
    const finished = activeMark;
    triggerHaptic(finished.tool === 'highlight' ? 'highlight' : 'draw');
    setMarks((prev) => [...prev, finished]);
    setRedoStack([]);
    setActiveMark(null);

    if (finished.tool === 'crop' && finished.points.length >= 2) {
      const xs = finished.points.map((p) => p.x);
      const ys = finished.points.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const rawW = maxX - minX;
      const rawH = maxY - minY;

      if (rawW > 28 && rawH > 28) {
        const cropBox: RegionBox = { x: minX, y: minY, w: rawW, h: rawH };
        setMarkedCrop(cropBox);
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const w = Math.min(vw - 48, Math.max(560, rawW + 28));
        const h = Math.min(vh - 180, Math.max(380, rawH + 28));
        setRegion({
          x: Math.max(20, Math.min(vw - w - 20, minX - 14)),
          y: Math.max(80, Math.min(vh - h - 132, minY - 14)),
          w,
          h,
        });
        setMarking(true);
        setDetectBanner(
          `Area marked · ${Math.round(rawW)}×${Math.round(rawH)} · press the Aegis hotkey, Enter, or Draw this area`,
        );

        if (autoDetect && bgCapture) {
          setMarking(false);
          setDetectBanner('Detecting drawn region...');
          void runVisualExplain(
            mode,
            prompt || 'Explain this drawn region from input to output with arrows',
            cropBox,
          ).finally(() => setDetectBanner(''));
        }
      }
    }
  };

  const closeOverlay = () => {
    const finish = () => {
      resetOverlayState();
      const desktop = (window as unknown as { agesDesktop?: { closeOverlay?: () => void } }).agesDesktop;
      if (desktop?.closeOverlay) desktop.closeOverlay();
      else window.location.href = '/';
    };
    if (toolbarRef.current) {
      gsap.to(toolbarRef.current, {
        scaleX: 0.34,
        scaleY: 0.72,
        opacity: 0.75,
        duration: 0.2,
        ease: 'power2.in',
        transformOrigin: '50% 0%',
        onComplete: finish,
      });
    } else {
      finish();
    }
  };

  const undo = () => {
    if (!marks.length) return;
    const last = marks[marks.length - 1];
    setRedoStack((r) => [...r, last]);
    setMarks((m) => m.slice(0, -1));
  };

  const redo = () => {
    if (!redoStack.length) return;
    const item = redoStack[redoStack.length - 1];
    setMarks((m) => [...m, item]);
    setRedoStack((r) => r.slice(0, -1));
  };

  const toolsList: Array<{ id: ToolId; label: string; icon: React.ReactNode }> = [
    { id: 'crop', label: 'Region', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'rect', label: 'Box', icon: <Square className="w-3 h-3" /> },
    { id: 'circle', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="w-3.5 h-3.5" /> },
    { id: 'pen', label: 'Scribble', icon: <PenTool className="w-3.5 h-3.5" /> },
    { id: 'highlight', label: 'Highlight', icon: <Highlighter className="w-3.5 h-3.5" /> },
    { id: 'step', label: 'Step #', icon: <Hash className="w-3.5 h-3.5" /> },
    { id: 'text', label: 'Label', icon: <Type className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 overflow-hidden bg-transparent"
      style={{
        backgroundColor: 'transparent',
      }}
      onPointerMove={(e) => {
        setCursorPos({ x: e.clientX, y: e.clientY });
        if (draggingInline) {
          setRegion((r) => ({
            ...r,
            x: Math.max(12, e.clientX - draggingInline.dx),
            y: Math.max(64, e.clientY - draggingInline.dy),
          }));
        }
        if (dragging2D) {
          setCard2DPos((p) => ({
            ...p,
            x: Math.max(12, Math.min(window.innerWidth - 180, e.clientX - dragging2D.dx)),
            y: Math.max(56, Math.min(window.innerHeight - 140, e.clientY - dragging2D.dy)),
          }));
        }
        if (resizing2D) {
          setCard2DPos((p) => ({
            ...p,
            w: Math.max(380, Math.min(window.innerWidth - 40, resizing2D.sw + (e.clientX - resizing2D.sx))),
            h: Math.max(320, Math.min(window.innerHeight - 90, resizing2D.sh + (e.clientY - resizing2D.sy))),
          }));
        }
      }}
      onPointerUp={() => {
        setDraggingInline(null);
        setDragging2D(null);
        setResizing2D(null);
      }}
    >
      {/* Marking dim only. The live app stays visible and usable instead of being replaced by a
          frozen full-screen screenshot. */}
      {marking && (
        <div
          aria-hidden
          className="absolute inset-0 z-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 50% 48%, rgba(7,7,10,0.08) 0%, rgba(7,7,10,0.28) 58%, rgba(7,7,10,0.52) 100%)',
          }}
        />
      )}
      {/* Armed Aegis Drawing area: cursor-centered on the first hotkey, adjustable by dragging. */}
      {marking && (
        <div
          className="absolute z-20 pointer-events-none"
          style={{ left: region.x, top: region.y, width: region.w, height: region.h }}
        >
          <div className="absolute inset-0 rounded-[14px] border-2 border-dashed border-[#d96b52] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14),0_0_40px_rgba(217,107,82,0.22)]" />
          <div className="absolute -left-px -top-px h-3.5 w-3.5 border-l-2 border-t-2 border-[#f6f6f8]" />
          <div className="absolute -right-px -top-px h-3.5 w-3.5 border-r-2 border-t-2 border-[#f6f6f8]" />
          <div className="absolute -bottom-px -left-px h-3.5 w-3.5 border-b-2 border-l-2 border-[#f6f6f8]" />
          <div className="absolute -bottom-px -right-px h-3.5 w-3.5 border-b-2 border-r-2 border-[#f6f6f8]" />
          <div className="absolute -top-8 left-0 inline-flex items-center gap-2 rounded-full border border-white/[0.14] bg-[#141418]/96 px-2.5 py-1 shadow-lg">
            <span className="h-1.5 w-1.5 rounded-full bg-[#d96b52] shadow-[0_0_8px_#d96b52]" />
            <span className="text-[9.5px] font-bold tracking-[0.16em] text-[#d96b52]">AEGIS DRAWING AREA</span>
            <span className="text-[9.5px] font-mono text-[#8c8c96]">
              {Math.round(region.w)} × {Math.round(region.h)}
            </span>
          </div>
          <span className="absolute -bottom-6 left-0 text-[10px] font-medium text-[#e3e3e8] drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
            Drag the Region tool to adjust · hotkey / Enter confirms
          </span>
          <button
            type="button"
            data-aegis-interactive="true"
            onClick={() => confirmAndDraw()}
            className="pointer-events-auto absolute -bottom-12 right-0 inline-flex items-center gap-1.5 rounded-lg bg-[#d96b52] px-3 py-1.5 text-[11px] font-semibold text-white shadow-[0_10px_26px_rgba(217,107,82,0.42)] transition hover:bg-[#e07a63]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Draw this area
          </button>
        </div>
      )}
      {/* Layer 1: Static Committed Shapes (zero jitter!) */}
      <canvas ref={committedCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-10" />
      {/* Layer 2: Live Active Stroke */}
      <canvas
        ref={activeCanvasRef}
        onPointerDown={onCanvasDown}
        onPointerMove={onCanvasMove}
        onPointerUp={onCanvasUp}
        className="absolute inset-0 w-full h-full cursor-crosshair z-10"
      />

      {/* Notch-Morphed Top Drawing Bar — expands directly out of the Aegis Notch silhouette at top-center! */}
      <div
        ref={toolbarRef}
        data-notch-drawing-morph="true"
        data-aegis-interactive="true"
        className="fixed top-0 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-1 px-4 pt-2 pb-2.5 rounded-b-[26px] bg-[#0a0a0d]/96 backdrop-blur-2xl border-x border-b border-white/[0.14] shadow-[0_14px_48px_rgba(0,0,0,0.72)] max-w-[96vw]"
      >
        <div className="flex items-center gap-2 pr-2.5 mr-1 border-r border-white/10">
          <span className="w-2 h-2 rounded-full bg-[#d96b52] shadow-[0_0_8px_#d96b52]" />
          <img src="/assets/aegis-mark.svg" alt="Aegis" className="w-4 h-4 object-contain" />
          <span className="text-[11.5px] font-semibold tracking-tight text-[#ededef]">Aegis Drawing</span>
          <span className="rounded-full border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 text-[8.5px] font-mono uppercase tracking-[0.12em] text-[#9a9aa4]">
            {marking ? 'Mark area' : 'Sheet live'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => confirmAndDraw()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#d96b52] px-2.5 py-1 text-[11px] font-semibold text-white shadow-[0_6px_18px_rgba(217,107,82,0.35)] transition hover:bg-[#e07a63] disabled:opacity-60"
          title="Draw the marked area (hotkey or Enter also confirms)"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {loading ? 'Drawing…' : 'Aegis Drawing'}
        </button>

        {toolsList.map((t) => (
          <button
            key={t.id}
            onClick={() => setTool(t.id)}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs transition ${
              tool === t.id ? 'bg-white/[0.12] text-[#ededef] font-medium' : 'text-[#8c8c96] hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            <span className={tool === t.id ? 'text-[#d96b52]' : ''}>{t.icon}</span>
            <span className="hidden lg:inline">{t.label}</span>
          </button>
        ))}

        <div className="flex items-center gap-1.5 px-2 mx-1 border-x border-white/10">
          {COLORS.map((c) => (
            <button
              key={c}
              onClick={() => setColor(c)}
              className={`w-3.5 h-3.5 rounded-full border ${color === c ? 'border-white scale-110' : 'border-transparent'}`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>

        <button onClick={undo} disabled={!marks.length} title="Undo (Ctrl+Z)" className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white disabled:opacity-30">
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button onClick={redo} disabled={!redoStack.length} title="Redo" className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white disabled:opacity-30">
          <Redo2 className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setAutoDetect((v) => !v)}
          title="Auto-detect annotated region with Vision"
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border transition ${
            autoDetect
              ? 'bg-[#d96b52]/15 border-[#d96b52]/50 text-[#ededef]'
              : 'border-transparent text-[#8c8c96] hover:text-white'
          }`}
        >
          <ScanEye className="w-3.5 h-3.5 text-[#d96b52]" />
          <span>Auto</span>
        </button>

        <button onClick={clearOverlayMarks} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[#8c8c96] hover:text-white hover:bg-white/[0.06]">
          <Eraser className="w-3.5 h-3.5" /> Clear
        </button>

        <button onClick={closeOverlay} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[#8c8c96] hover:text-white hover:bg-white/[0.06]">
          <X className="w-3.5 h-3.5" /> Esc
        </button>
      </div>

      {detectBanner && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full ages-overlay-glass text-xs text-[#ededef] flex items-center gap-2">
          <img src="/assets/aegis-loader.svg" alt="" className="w-3.5 h-3.5" />
          <span>{detectBanner}</span>
        </div>
      )}

      {textDraft && (
        <form
          data-aegis-interactive="true"
          style={{ left: textDraft.x, top: textDraft.y }}
          className="fixed z-50 flex gap-1 bg-[#141418] border border-white/15 rounded-lg p-1 shadow-xl"
          onSubmit={(e) => {
            e.preventDefault();
            if (textDraft.value.trim()) {
              setMarks((prev) => [
                ...prev,
                {
                  id: `txt-${Date.now()}`,
                  tool: 'text',
                  color,
                  points: [{ x: textDraft.x, y: textDraft.y }],
                  text: textDraft.value.trim(),
                },
              ]);
            }
            setTextDraft(null);
          }}
        >
          <input
            autoFocus
            value={textDraft.value}
            onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
            placeholder="Annotation label..."
            className="px-2 py-0.5 bg-transparent text-xs text-white focus:outline-none"
          />
          <button type="submit" className="px-2 py-0.5 rounded bg-[#ededef] text-[#0a0a0c] text-xs font-medium">
            Add
          </button>
        </form>
      )}

      {/* Inline 3D Viewport — Live Part-by-Part Assembly + Floating Follow-Up Chips (ephemeral, no library save) */}
      {scene3D && mode === '3d' && (
        <>
          <div
            data-aegis-interactive="true"
            className="fixed top-14 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-2 pointer-events-auto"
          >
            {[
              `Walk through ${scene3D.title.slice(0, 24)}`,
              'Compare key stages',
              'Switch to 2D diagram',
            ].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => {
                  if (chip.includes('2D')) {
                    void runVisualExplain('2d', `Explain ${scene3D.title} step by step`);
                  } else {
                    void runVisualExplain('3d', `${chip} for ${scene3D.title}`);
                  }
                }}
                className="px-3 py-1 rounded-full bg-[#fef3c7]/95 hover:bg-[#fde68a] border border-[#f59e0b]/55 text-[#78350f] text-[11px] font-medium shadow-md transition"
              >
                {chip}
              </button>
            ))}
          </div>
          <div
            data-aegis-interactive="true"
            style={{ left: region.x, top: region.y, width: Math.max(region.w, 680), height: Math.max(region.h, 500) }}
            className={`fixed z-30 flex flex-col resize overflow-hidden transition-all ${
              transparent3D
                ? 'bg-transparent border-0 shadow-none'
                : 'rounded-2xl border border-white/[0.11] bg-[#0e0e12]/96 backdrop-blur-2xl shadow-[0_28px_80px_rgba(0,0,0,0.75)]'
            }`}
          >
            <div
              onPointerDown={(e) => setDraggingInline({ dx: e.clientX - region.x, dy: e.clientY - region.y })}
              className={`h-8 shrink-0 flex items-center justify-between px-3 cursor-move select-none ${
                transparent3D
                  ? 'mx-auto rounded-full bg-[#0b0b0e]/85 backdrop-blur-md border border-white/[0.12] gap-3'
                  : 'bg-[#141419] border-b border-white/[0.07]'
              }`}
            >
              <div className="flex items-center gap-2 text-[11px] text-[#9898a1]">
                <GripHorizontal className="w-3.5 h-3.5 text-[#d96b52]" />
                <span className="font-medium text-[#ededef]">{scene3D.title}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setTransparent3D((v) => !v)}
                  title="Toggle floating model vs studio inspector"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] transition ${
                    transparent3D
                      ? 'bg-[#d96b52] text-white font-medium'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]'
                  }`}
                >
                  <Ghost className="w-3 h-3" />
                  <span>{transparent3D ? 'Inspector' : 'Float'}</span>
                </button>
                <button
                  onClick={() => {
                    stopAllSpeech();
                    setScene3D(null);
                  }}
                  className="p-1 rounded hover:bg-white/[0.08] text-[#7c7c85] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0">
              <RareGridReveal revealKey={scene3D.id || scene3D.title} className="w-full h-full">
                <ThreeDStudio
                  scene={scene3D}
                  codeSnippet={sceneCode ?? undefined}
                  styleMode="sketchy"
                  minimalOverlay={transparent3D}
                  onSceneChange={(next) => setScene3D(next)}
                  onSwitchTo2D={(topic) => void runVisualExplain('2d', topic)}
                />
              </RareGridReveal>
            </div>
          </div>
        </>
      )}

      {/* Movable, Resizable, Zoomable 2D Vector Illustrator Card (fully decoupled from Annotation Engine!) */}
      {sketch2D && mode === '2d' && (
        <div
          data-aegis-interactive="true"
          style={{ left: card2DPos.x, top: card2DPos.y, width: card2DPos.w, height: card2DPos.h }}
          className="fixed z-30 flex flex-col rounded-2xl border border-[#d6ccba] bg-[#f7f3e8] shadow-[0_24px_70px_rgba(0,0,0,0.48)] overflow-hidden"
        >
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              setDragging2D({ dx: e.clientX - card2DPos.x, dy: e.clientY - card2DPos.y });
            }}
            className="h-8 shrink-0 flex items-center justify-between px-3 bg-[#e9e1cf] border-b border-[#d6ccba] cursor-move select-none"
          >
            <span className="inline-flex items-center gap-2 text-[11px] text-[#5c5344] font-medium truncate">
              <GripHorizontal className="w-3.5 h-3.5 text-[#a0673d]" />
              <span className="px-1.5 py-0.5 rounded-full bg-[#1e2430] text-[#fcf9f2] text-[9.5px] font-bold">AEGIS DRAWING</span>
              <span style={{ fontFamily: "'Architects Daughter', 'Patrick Hand', cursive" }}>{sketch2D.title}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSketch2D(null);
                stopAllSpeech();
              }}
              className="p-1 rounded hover:bg-black/10 text-[#6e6454] hover:text-[#1c1917]"
              title="Close 2D panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col">
            <RareGridReveal revealKey={sketch2D.id || sketch2D.title} className="flex-1 min-h-0">
              <ClickyDrawCanvas
                sketch={sketch2D}
                activeStepIdx={syncedStep}
                onSelectStep={(idx) => {
                  setSyncedStep(idx);
                  const step = (sketch2D.steps || []).filter((s) => s.kind !== 'arrow' && s.kind !== 'line' && s.kind !== 'text')[idx];
                  if (step) {
                    void speakNeuralExclusive({ text: `${step.label}: ${step.note}` });
                  }
                }}
                showAnimatedCursor={true}
              />
            </RareGridReveal>
          </div>
          {/* Bottom-right resize grip */}
          <div
            onPointerDown={(e) => {
              e.stopPropagation();
              setResizing2D({ sx: e.clientX, sy: e.clientY, sw: card2DPos.w, sh: card2DPos.h });
            }}
            title="Drag to resize 2D pane"
            className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-40"
            style={{
              background: 'linear-gradient(135deg, transparent 50%, rgba(160,103,61,0.55) 50%)',
            }}
          />
        </div>
      )}

      {/* Paired or Standalone Sequential Hand-Drawn Annotation Engine (animated cursor + free-drawn borders + voice) */}
      {(mode === 'annotate' || (mode === '2d' && Boolean(sketch2D))) && annotSteps.length > 0 && (
        <AnnotationEngine
          title={annotTitle}
          steps={annotSteps}
          activeStep={syncedStep}
          onStepChange={setSyncedStep}
          commandSignal={annotCmd}
          pairedWith2D={mode === '2d' && Boolean(sketch2D)}
          bridgeTarget={mode === '2d' && Boolean(sketch2D) ? { x: card2DPos.x, y: card2DPos.y + Math.round(card2DPos.h / 2) } : undefined}
          onClose={() => {
            setAnnotSteps([]);
            stopAllSpeech();
          }}
        />
      )}

      {/* HeyClicky-style Floating Named Ages Cursor (hidden while AnnotationEngine glides its own cursor) */}
      {!(annotSteps.length > 0 && (mode === 'annotate' || (mode === '2d' && Boolean(sketch2D)))) && (
        <div
          style={{
            transform: `translate(${cursorPos.x + 2}px, ${cursorPos.y + 2}px)`,
            transition: 'transform 40ms linear',
          }}
          className="fixed left-0 top-0 z-50 pointer-events-none select-none"
        >
          <svg width="24" height="26" viewBox="0 0 26 28" style={{ filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.45))' }}>
            <path
              d="M3 2 L3 21 L8.2 16.6 L11.6 24.6 L15 23.2 L11.7 15.4 L18.4 15 Z"
              fill="#3380FF"
              stroke="#ffffff"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          </svg>
          <span className="absolute left-4 top-5 px-2 py-0.5 rounded-full bg-[#3380FF] text-[10px] font-semibold text-white whitespace-nowrap shadow-md">
            {voiceListening ? 'Ages · Listening…' : loading ? 'Ages · Drawing…' : 'Ages'}
          </span>
        </div>
      )}

      {/* Bottom Floating Command Bar — Voice-First Natural Explanation (NO 2D/3D/Annotate mode clutter!) */}
      <div
        data-aegis-interactive="true"
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[min(780px,94vw)] ages-overlay-glass rounded-xl p-2.5 shadow-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!prompt.trim() && markingRef.current) {
              confirmAndDraw();
              return;
            }
            void runVisualExplain();
          }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={() => void toggleOverlayVoice()}
            title="Speak to Aegis — automatically explains & annotates, or say 'in 3D' for a live 3D model"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition shrink-0 ${
              voiceListening
                ? 'bg-sky-500 text-white animate-pulse shadow-[0_0_16px_rgba(56,189,248,0.65)]'
                : 'bg-[#17171d] hover:bg-[#23232c] border border-white/[0.1] text-[#ededef]'
            }`}
          >
            {voiceListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-[#38bdf8]" />}
            <span>{voiceListening ? 'Listening' : 'Speak'}</span>
          </button>

          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder='Speak or ask Aegis to explain what is on screen (say "in 3D" for a live 3D cutaway)…'
            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#0a0a0c] border border-white/[0.08] text-xs text-[#ededef] placeholder:text-[#5f5f68] focus:outline-none focus:border-white/[0.2]"
          />

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] font-medium text-xs transition disabled:opacity-50 shrink-0"
          >
            {loading ? (
              <>
                <img src="/assets/aegis-loader.svg" alt="" className="w-3.5 h-3.5 invert" />
                <span>Explaining…</span>
              </>
            ) : (
              <>
                <Box className="w-3.5 h-3.5" />
                <span>Explain</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
