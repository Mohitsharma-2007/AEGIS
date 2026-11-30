import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Maximize2, Move, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Sketch2DSpec } from '../shared/types.js';
import { AegisPaper } from './AegisPaper.js';

interface ClickyDrawGlobal {
  render: (
    spec: { w: number; h: number; surface?: string; code?: string; marks?: unknown[]; animate?: boolean },
    host: HTMLElement,
    opts?: { width?: number; layout?: boolean; animate?: boolean },
  ) => unknown;
}

interface Props {
  sketch: Sketch2DSpec & { clickyCode?: string; customSvg?: string };
  activeStepIdx?: number;
  onSelectStep?: (idx: number) => void;
  showAnimatedCursor?: boolean;
}

interface LayoutNode {
  idx: number;
  label: string;
  note: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: string;
}

function wrapWords(text: string, maxChars: number, maxLines = 2): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= maxChars) {
      cur = (cur + ' ' + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.map((l, i) => (i === maxLines - 1 && l.length > maxChars ? `${l.slice(0, maxChars - 1)}…` : l));
}

function computeLayoutNodes(sketch: Sketch2DSpec): LayoutNode[] {
  const nodes = (sketch.steps || []).filter((s) => s.kind !== 'arrow' && s.kind !== 'line' && s.kind !== 'text');
  return nodes.map((st, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const x = Math.max(24, Math.min(550, Math.round(Number(st.x ?? 36 + col * 255))));
    const y = Math.max(96, Math.min(365, Math.round(Number(st.y ?? 108 + row * 175))));
    const w = Math.max(178, Math.min(234, Math.round(Number(st.w || 212))));
    const h = Math.max(88, Math.min(114, Math.round(Number(st.h || 100))));
    return {
      idx,
      label: String(st.label || `Stage ${idx + 1}`),
      note: String(st.note || ''),
      x,
      y,
      w,
      h,
      kind: st.kind || 'rect',
    };
  });
}

/** Recognizable built-in anatomical / scientific vector fallback when user asks to draw specific subjects */
function buildBuiltInIllustrationSvg(sketch: Sketch2DSpec): string | null {
  const txt = `${sketch.title} ${sketch.summary || ''}`.toLowerCase();
  if (/\b(brain|cerebrum|cortex|frontal\s+lobe|cerebellum|hippocampus)\b/.test(txt)) {
    return `<svg viewBox="0 0 820 480" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f7f4ec"/><stop offset="100%" stop-color="#ede7d9"/></linearGradient>
        <linearGradient id="frontal" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f4a28c"/><stop offset="100%" stop-color="#d96b52"/></linearGradient>
        <linearGradient id="parietal" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#93c5fd"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>
        <linearGradient id="occipital" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#c4b5fd"/><stop offset="100%" stop-color="#7c3aed"/></linearGradient>
        <linearGradient id="temporal" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6ee7b7"/><stop offset="100%" stop-color="#10b981"/></linearGradient>
        <linearGradient id="cereb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fcd34d"/><stop offset="100%" stop-color="#d97706"/></linearGradient>
      </defs>
      <rect width="820" height="480" rx="14" fill="url(#bg)"/>
      <text x="32" y="38" font-family="system-ui,sans-serif" font-size="21" font-weight="700" fill="#18181b">${sketch.title.replace(/[<>&]/g, '')}</text>
      <text x="32" y="58" font-family="system-ui,sans-serif" font-size="12" fill="#52525b">Lateral Anatomical Cross-Section — Cortical Lobes, Cerebellum &amp; Brainstem</text>
      <!-- Frontal Lobe -->
      <path d="M210,255 C190,195 225,115 315,98 C365,88 408,95 430,115 C418,162 405,212 382,248 C330,262 252,272 210,255 Z" fill="url(#frontal)" stroke="#27272a" stroke-width="2.4"/>
      <!-- Parietal Lobe -->
      <path d="M430,115 C495,95 572,115 605,175 C572,215 512,232 456,238 C425,222 410,168 430,115 Z" fill="url(#parietal)" stroke="#27272a" stroke-width="2.4"/>
      <!-- Occipital Lobe -->
      <path d="M605,175 C636,215 632,278 588,308 C545,315 512,292 496,262 C522,238 568,212 605,175 Z" fill="url(#occipital)" stroke="#27272a" stroke-width="2.4"/>
      <!-- Temporal Lobe -->
      <path d="M312,258 C375,232 465,228 518,268 C515,314 452,336 372,326 C322,318 296,292 312,258 Z" fill="url(#temporal)" stroke="#27272a" stroke-width="2.4"/>
      <!-- Cerebellum with folia lines -->
      <path d="M482,314 C535,302 588,318 592,358 C594,392 544,412 492,396 C468,382 465,336 482,314 Z" fill="url(#cereb)" stroke="#27272a" stroke-width="2.4"/>
      <path d="M486,336 Q535,326 584,344 M480,356 Q536,348 586,364 M488,376 Q535,370 576,382" fill="none" stroke="#78350f" stroke-width="1.6"/>
      <!-- Brainstem (Pons & Medulla) -->
      <path d="M420,322 C442,326 468,342 472,382 L480,446 L432,446 L422,384 C405,368 402,338 420,322 Z" fill="#d6d3d1" stroke="#27272a" stroke-width="2.4"/>
      <!-- Gyri / Sulci curves -->
      <path d="M250,185 C272,152 318,150 338,182 M285,132 C318,122 365,132 375,165 M245,225 C285,205 335,212 360,235 M465,148 C502,135 545,152 558,185 M455,195 C495,182 535,192 555,218 M352,286 C398,270 448,274 482,295" fill="none" stroke="#18181b" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
      <!-- Leader Callouts -->
      <g font-family="system-ui,sans-serif" font-size="12" fill="#18181b">
        <line x1="255" y1="150" x2="155" y2="120" stroke="#d96b52" stroke-width="1.8"/><circle cx="255" cy="150" r="4" fill="#d96b52"/>
        <text x="26" y="116" font-weight="700">Frontal Lobe</text><text x="26" y="132" font-size="10.5" fill="#52525b">Executive control &amp; motor planning</text>
        <line x1="520" y1="128" x2="645" y2="105" stroke="#2563eb" stroke-width="1.8"/><circle cx="520" cy="128" r="4" fill="#2563eb"/>
        <text x="652" y="102" font-weight="700">Parietal Lobe</text><text x="652" y="118" font-size="10.5" fill="#52525b">Somatosensory integration</text>
        <line x1="605" y1="245" x2="665" y2="235" stroke="#7c3aed" stroke-width="1.8"/><circle cx="605" cy="245" r="4" fill="#7c3aed"/>
        <text x="672" y="232" font-weight="700">Occipital Lobe</text><text x="672" y="248" font-size="10.5" fill="#52525b">Primary visual cortex (V1)</text>
        <line x1="340" y1="298" x2="175" y2="335" stroke="#059669" stroke-width="1.8"/><circle cx="340" cy="298" r="4" fill="#059669"/>
        <text x="26" y="332" font-weight="700">Temporal Lobe</text><text x="26" y="348" font-size="10.5" fill="#52525b">Memory &amp; auditory processing</text>
        <line x1="555" y1="372" x2="655" y2="388" stroke="#d97706" stroke-width="1.8"/><circle cx="555" cy="372" r="4" fill="#d97706"/>
        <text x="662" y="384" font-weight="700">Cerebellum</text><text x="662" y="400" font-size="10.5" fill="#52525b">Motor balance &amp; timing</text>
        <line x1="452" y1="418" x2="290" y2="432" stroke="#52525b" stroke-width="1.8"/><circle cx="452" cy="418" r="4" fill="#52525b"/>
        <text x="155" y="430" font-weight="700">Brainstem</text><text x="155" y="446" font-size="10.5" fill="#52525b">Autonomic respiration &amp; relays</text>
      </g>
    </svg>`;
  }
  return null;
}

const TUTOR_2D_THEMES = {
  paper: {
    label: 'Warm Paper',
    bg: '#f6f3ec',
    barBg: '#efe9dc',
    border: '#d6ccba',
    grid: 'rgba(30, 36, 48, 0.04)',
    accent: '#2563eb',
    tones: ['mint', 'sky', 'butter', 'lilac', 'peach', 'coral'],
  },
  blueprint: {
    label: 'Blueprint',
    bg: '#eff6ff',
    barBg: '#dbeafe',
    border: '#93c5fd',
    grid: 'rgba(37, 99, 235, 0.07)',
    accent: '#1d4ed8',
    tones: ['sky', 'mint', 'butter', 'sky', 'lilac'],
  },
  botanical: {
    label: 'Bio-Sketch',
    bg: '#f2f8f3',
    barBg: '#e2efe5',
    border: '#b7d7be',
    grid: 'rgba(4, 120, 87, 0.05)',
    accent: '#047857',
    tones: ['mint', 'butter', 'peach', 'sky', 'mint'],
  },
  coral: {
    label: 'Editorial',
    bg: '#fdf6f0',
    barBg: '#f6e7da',
    border: '#e5cbb5',
    grid: 'rgba(194, 65, 12, 0.045)',
    accent: '#c2410c',
    tones: ['coral', 'peach', 'butter', 'lilac', 'sky'],
  },
} as const;

type Tutor2DThemeKey = keyof typeof TUTOR_2D_THEMES;

function pickAuto2DTheme(sketch: Sketch2DSpec): Tutor2DThemeKey {
  const hay = `${sketch.title} ${sketch.summary || ''}`.toLowerCase();
  if (/(dna|protein|cell|bio|brain|heart|organ|molecule|leaf|plant)/.test(hay)) return 'botanical';
  if (/(jet|engine|circuit|architecture|system|protocol|api|server|pipeline|cpu|gpu)/.test(hay)) return 'blueprint';
  if (/(design|ui|story|compare|timeline|history|market|finance)/.test(hay)) return 'coral';
  return 'paper';
}

function buildClickyProgramFromSketch(sketch: Sketch2DSpec, layoutNodes: LayoutNode[], themeKey: Tutor2DThemeKey = 'paper'): string {
  const esc = (s: string) => JSON.stringify(String(s || ''));
  const tones = TUTOR_2D_THEMES[themeKey].tones;
  const titleStr = sketch.title.length > 48 ? `${sketch.title.slice(0, 47)}…` : sketch.title;
  const lines: string[] = [
    `// ${sketch.title}`,
    `text(36, 42, ${esc(titleStr)}, { style: 'title', size: 24, color: 'ink' });`,
  ];
  if (sketch.summary) {
    const subLines = wrapWords(sketch.summary, 78, 1);
    if (subLines[0]) lines.push(`text(36, 68, ${esc(subLines[0])}, { style: 'body', size: 13.5, color: 'grey' });`);
  }

  const explicitArrows = (sketch.steps || []).filter((s) => s.kind === 'arrow' || s.kind === 'line');

  layoutNodes.forEach((n, idx) => {
    const tone = tones[idx % tones.length];
    const maxTitleChars = Math.max(14, Math.floor((n.w - 22) / 8.5));
    const maxNoteChars = Math.max(18, Math.floor((n.w - 22) / 6.4));
    const label = n.label.slice(0, maxTitleChars);
    const noteLines = wrapWords(n.note, maxNoteChars, 2);

    if (n.kind === 'ellipse' || n.kind === 'circle') {
      lines.push(
        `ellipse(${n.x + Math.round(n.w / 2)}, ${n.y + Math.round(n.h / 2)}, ${Math.round(n.w / 2)}, ${Math.round(n.h / 2)}, { fill: '${tone}', color: 'ink', label: ${esc(label)} });`,
      );
    } else {
      lines.push(`rect(${n.x}, ${n.y}, ${n.w}, ${n.h}, { fill: '${tone}', color: 'ink', r: 10 });`);
      lines.push(`text(${n.x + 11}, ${n.y + 26}, ${esc(label)}, { style: 'title', size: 15, color: 'ink' });`);
      noteLines.forEach((nl, li) => {
        lines.push(`text(${n.x + 11}, ${n.y + 50 + li * 18}, ${esc(nl)}, { style: 'body', size: 12, color: 'ink' });`);
      });
    }
  });

  if (explicitArrows.length > 0) {
    explicitArrows.forEach((arr) => {
      const x1 = Math.round(Number(arr.x || 120));
      const y1 = Math.round(Number(arr.y || 180));
      const x2 = Math.round(Number(arr.x2 ?? x1 + 60));
      const y2 = Math.round(Number(arr.y2 ?? y1));
      lines.push(`arrow(${x1}, ${y1}, ${x2}, ${y2}, { color: 'ink' });`);
    });
  } else {
    for (let i = 0; i < layoutNodes.length - 1; i++) {
      const a = layoutNodes[i];
      const b = layoutNodes[i + 1];
      if (Math.abs(a.y - b.y) < 40) {
        lines.push(`arrow(${a.x + a.w + 4}, ${a.y + Math.round(a.h / 2)}, ${b.x - 4}, ${b.y + Math.round(b.h / 2)}, { color: 'ink' });`);
      } else {
        lines.push(`arrow(${a.x + Math.round(a.w / 2)}, ${a.y + a.h + 4}, ${b.x + Math.round(b.w / 2)}, ${b.y - 4}, { color: 'ink' });`);
      }
    }
  }
  return lines.join('\n');
}

export const ClickyDrawCanvas: React.FC<Props> = ({
  sketch,
  activeStepIdx = 0,
  onSelectStep,
  showAnimatedCursor = true,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);
  const [isErasing, setIsErasing] = useState(false);
  const [themeKey, setThemeKey] = useState<Tutor2DThemeKey>(() => pickAuto2DTheme(sketch));
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{ down: boolean; sx: number; sy: number; ox: number; oy: number }>({
    down: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

  const theme = TUTOR_2D_THEMES[themeKey];
  const layoutNodes = useMemo(() => computeLayoutNodes(sketch), [sketch]);
  const activeNode = layoutNodes[Math.max(0, Math.min(layoutNodes.length - 1, activeStepIdx))] || null;
  const resolvedCustomSvg = useMemo(
    () => (sketch.customSvg && /<svg[\s\S]*<\/svg>/i.test(sketch.customSvg) ? sketch.customSvg : ''),
    [sketch],
  );
  const code = useMemo(() => sketch.clickyCode || buildClickyProgramFromSketch(sketch, layoutNodes, themeKey), [sketch, layoutNodes, themeKey]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setThemeKey(pickAuto2DTheme(sketch));
  }, [sketch]);

  // Dynamically normalize custom SVG viewBox AND animate strokes live (draw-in + smooth erase-out like Hey Clicky!)
  useEffect(() => {
    if (!resolvedCustomSvg) return;
    const host = svgContainerRef.current;
    if (!host) return;
    const svg = host.querySelector('svg');
    if (!svg) return;
    svg.style.overflow = 'visible';
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    try {
      const box = svg.getBBox();
      if (box.width > 10 && box.height > 10) {
        const pad = 36;
        const vx = Math.floor(box.x - pad);
        const vy = Math.floor(box.y - pad);
        const vw = Math.ceil(box.width + pad * 2);
        const vh = Math.ceil(box.height + pad * 2);
        svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
        svg.removeAttribute('width');
        svg.removeAttribute('height');
      }
    } catch {}

    const drawables = Array.from(svg.querySelectorAll('path, line, polyline, polygon, rect, circle, ellipse')) as SVGGeometryElement[];
    drawables.forEach((el, idx) => {
      try {
        const len = typeof el.getTotalLength === 'function' ? Math.max(24, Math.ceil(el.getTotalLength())) : 320;
        el.style.strokeDasharray = `${len}`;
        el.style.strokeDashoffset = `${len}`;
        el.style.opacity = '0';
        el.style.transition = `stroke-dashoffset 0.65s cubic-bezier(0.22, 1, 0.36, 1) ${idx * 45}ms, opacity 0.25s ease ${idx * 45}ms`;
        requestAnimationFrame(() => {
          el.style.strokeDashoffset = '0';
          el.style.opacity = '1';
        });
      } catch {}
    });
    const texts = Array.from(svg.querySelectorAll('text')) as SVGTextElement[];
    texts.forEach((t, idx) => {
      t.style.opacity = '0';
      t.style.transition = `opacity 0.35s ease ${Math.min(900, 180 + idx * 55)}ms`;
      requestAnimationFrame(() => {
        t.style.opacity = '1';
      });
    });
  }, [resolvedCustomSvg, replayNonce]);

  useEffect(() => {
    if (resolvedCustomSvg) return;
    const host = hostRef.current;
    if (!host) return;
    const engine = (window as unknown as { ClickyDraw?: ClickyDrawGlobal }).ClickyDraw;
    if (!engine?.render) {
      host.innerHTML = `<div style="padding:20px;font-family:monospace;color:#666">Drawing engine loading...</div>`;
      return;
    }
    host.innerHTML = '';
    try {
      engine.render(
        { w: 800, h: 500, surface: 'paper', animate: true, code },
        host,
        { width: host.clientWidth || 760, layout: true, animate: true },
      );
    } catch (err) {
      host.innerHTML = `<div style="padding:16px;color:#b91c1c;font-size:12px">Render error: ${String(err)}</div>`;
    }
  }, [code, replayNonce, resolvedCustomSvg]);

  // Gemini's drawing is rendered as a true paper sheet with live ink tools, inside and outside
  // colour annotations. The legacy ClickyDraw engine remains only for the structured fallback.
  if (resolvedCustomSvg) {
    return (
      <AegisPaper
        sketch={sketch}
        activeStepIdx={activeStepIdx}
        onSelectStep={onSelectStep}
        showAnimatedCursor={showAnimatedCursor}
      />
    );
  }

  const exportPng = () => {
    const svg = (svgContainerRef.current || hostRef.current)?.querySelector('svg');
    if (!svg) return;
    const data = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 1600;
      c.height = 1000;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#f6f3ee';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const a = document.createElement('a');
      a.download = `${(sketch.title || 'aegis-2d').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.href = c.toDataURL('image/png');
      a.click();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  };

  return (
    <div
      className="flex flex-col h-full w-full text-[#1e2430] rounded-xl overflow-hidden border"
      style={{ backgroundColor: theme.bg, borderColor: theme.border }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 border-b text-xs shrink-0 gap-2"
        style={{ backgroundColor: theme.barBg, borderColor: theme.border }}
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-[#1e2430] text-[#fcf9f2] text-[10px] font-bold tracking-wide shrink-0">
            2D Tutor
          </span>
          <span
            className="font-semibold text-[#1e2430] truncate block"
            style={{ fontFamily: "'Architects Daughter', 'Patrick Hand', cursive", fontSize: 15 }}
          >
            {sketch.title}
          </span>
          {resolvedCustomSvg && (
            <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 text-[#9a3412] font-mono text-[9.5px] shrink-0">Explainer</span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              const keys = Object.keys(TUTOR_2D_THEMES) as Tutor2DThemeKey[];
              const next = keys[(keys.indexOf(themeKey) + 1) % keys.length];
              setThemeKey(next);
            }}
            className="px-2 py-0.5 rounded bg-white/85 hover:bg-white border text-[10px] font-semibold text-[#1e2430]"
            style={{ borderColor: theme.border }}
            title="Switch 2D Tutor style theme"
          >
            {theme.label}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.45, +(z - 0.2).toFixed(2)))}
            className="p-1 rounded bg-white/80 hover:bg-white border border-[#d6ccba] text-[#3f382e]"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[10px] text-[#5c5344] w-9 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3.2, +(z + 0.2).toFixed(2)))}
            className="p-1 rounded bg-white/80 hover:bg-white border border-[#d6ccba] text-[#3f382e]"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-1 rounded bg-white/80 hover:bg-white border border-[#d6ccba] text-[#3f382e]"
            title="Reset zoom & pan"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsErasing(true);
              setTimeout(() => {
                setIsErasing(false);
                setReplayNonce((n) => n + 1);
              }, 380);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/80 hover:bg-white border border-[#d6ccba] text-[10.5px] text-[#3f382e]"
            title="Erase & replay live hand-drawn animation"
          >
            <RotateCcw className="w-3 h-3" /> Replay
          </button>
          <button
            type="button"
            onClick={exportPng}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1c1917] hover:bg-black text-white text-[10.5px]"
            title="Export PNG"
          >
            <Download className="w-3 h-3" /> PNG
          </button>
        </div>
      </div>

      {/* Interactive Zoomable & Pannable 2D Canvas (zero-crop full stage) */}
      <div
        className="flex-1 min-h-0 overflow-hidden relative cursor-grab active:cursor-grabbing select-none"
        style={{
          backgroundColor: theme.bg,
          backgroundImage: `linear-gradient(${theme.grid} 1px, transparent 1px), linear-gradient(90deg, ${theme.grid} 1px, transparent 1px)`,
          backgroundSize: '26px 26px',
        }}
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.14 : -0.14;
          setZoom((z) => Math.max(0.35, Math.min(3.6, +(z + delta).toFixed(2))));
        }}
        onPointerDown={(e) => {
          panDragRef.current = { down: true, sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
        }}
        onPointerMove={(e) => {
          if (!panDragRef.current.down) return;
          setPan({
            x: panDragRef.current.ox + (e.clientX - panDragRef.current.sx),
            y: panDragRef.current.oy + (e.clientY - panDragRef.current.sy),
          });
        }}
        onPointerUp={() => {
          panDragRef.current.down = false;
        }}
        onPointerLeave={() => {
          panDragRef.current.down = false;
        }}
      >
        <div
          className="absolute inset-0 flex items-center justify-center p-4"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: panDragRef.current.down ? 'none' : 'transform 75ms ease-out',
          }}
        >
          <div
            ref={svgContainerRef}
            className="relative w-full h-full flex items-center justify-center transition-all duration-300"
            style={{
              opacity: isErasing ? 0.08 : 1,
              transform: isErasing ? 'scale(0.97)' : 'scale(1)',
              filter: isErasing ? 'blur(1.5px)' : 'none',
            }}
          >
            {resolvedCustomSvg ? (
              <div
                className="w-full h-full flex items-center justify-center [&_svg]:w-full [&_svg]:h-full [&_svg]:max-w-full [&_svg]:max-h-full [&_svg]:overflow-visible"
                dangerouslySetInnerHTML={{ __html: resolvedCustomSvg }}
              />
            ) : (
              <div className="relative w-full max-w-[820px]">
                <div ref={hostRef} className="w-full [&_svg]:overflow-visible" />
                {activeNode && (
                  <svg
                    viewBox="0 0 800 500"
                    className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <rect
                      x={activeNode.x - 5}
                      y={activeNode.y - 5}
                      width={activeNode.w + 10}
                      height={activeNode.h + 10}
                      rx="13"
                      fill="rgba(51, 128, 255, 0.1)"
                      stroke="#3380FF"
                      strokeWidth="3.5"
                      strokeDasharray="10 5"
                      style={{
                        transition: 'all 0.45s cubic-bezier(0.22, 1, 0.36, 1)',
                        filter: 'drop-shadow(0 0 8px rgba(51,128,255,0.45))',
                      }}
                    />
                    {showAnimatedCursor && (
                      <g
                        style={{
                          transform: `translate(${activeNode.x + activeNode.w - 18}px, ${activeNode.y + activeNode.h - 14}px)`,
                          transition: 'transform 0.52s cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                      >
                        <path
                          d="M3 2 L3 21 L8.2 16.6 L11.6 24.6 L15 23.2 L11.7 15.4 L18.4 15 Z"
                          fill="#3380FF"
                          stroke="#ffffff"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                        <rect x="18" y="16" width="46" height="18" rx="9" fill="#3380FF" />
                        <text x="41" y="29" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700">
                          Aegis
                        </text>
                      </g>
                    )}
                  </svg>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="absolute bottom-2 right-2.5 pointer-events-none inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/55 text-white/90 font-mono text-[9.5px]">
          <Move className="w-2.5 h-2.5" /> Drag to pan · Scroll to zoom
        </div>
      </div>

      {/* Interactive Stage Stepper Strip */}
      {layoutNodes.length > 0 && (
        <div className="px-3 py-1.5 border-t border-[#e2dac8] bg-[#efe9dc] flex items-center gap-1.5 overflow-x-auto shrink-0">
          {layoutNodes.map((n, idx) => {
            const isActive = activeNode?.idx === idx;
            return (
              <button
                key={`stage-${idx}`}
                type="button"
                onClick={() => onSelectStep?.(idx)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium whitespace-nowrap transition ${
                  isActive
                    ? 'bg-[#3380FF] text-white shadow'
                    : 'bg-white/75 hover:bg-white text-[#44403c] border border-[#d6ccba]'
                }`}
              >
                <span className="font-mono font-bold">{idx + 1}.</span>
                <span className="max-w-[140px] truncate">{n.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
