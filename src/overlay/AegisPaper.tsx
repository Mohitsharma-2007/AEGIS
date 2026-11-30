import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Download,
  Eraser,
  Highlighter,
  Minus,
  MousePointer2,
  PenTool,
  RotateCcw,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type { Sketch2DNote, Sketch2DSpec } from '../shared/types.js';
import { triggerHaptic } from '../renderer/lib/haptics.js';

type PaperTool = 'pointer' | 'pen' | 'highlight' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser';

interface PaperPoint {
  x: number;
  y: number;
}

interface PaperMark {
  id: string;
  tool: Exclude<PaperTool, 'pointer'>;
  color: string;
  points: PaperPoint[];
  text?: string;
}

interface Props {
  sketch: Sketch2DSpec & { customSvg?: string };
  activeStepIdx?: number;
  onSelectStep?: (idx: number) => void;
  showAnimatedCursor?: boolean;
}

const PAPER_COLORS = ['#1e2430', '#d96b52', '#2563eb', '#15803d', '#b45309', '#7c3aed'];

const TOOL_DEFS: Array<{ id: PaperTool; label: string; icon: React.ReactNode }> = [
  { id: 'pointer', label: 'Select', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
  { id: 'pen', label: 'Pen', icon: <PenTool className="w-3.5 h-3.5" /> },
  { id: 'line', label: 'Line', icon: <Minus className="w-3.5 h-3.5" /> },
  { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="w-3.5 h-3.5" /> },
  { id: 'rect', label: 'Box', icon: <Square className="w-3.5 h-3.5" /> },
  { id: 'ellipse', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
  { id: 'highlight', label: 'Highlight', icon: <Highlighter className="w-3.5 h-3.5" /> },
  { id: 'text', label: 'Label', icon: <Type className="w-3.5 h-3.5" /> },
  { id: 'eraser', label: 'Erase', icon: <Eraser className="w-3.5 h-3.5" /> },
];

function cleanSvg(input: string): string {
  return String(input || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/javascript:/gi, '')
    .trim();
}

function parseViewBox(svg: string): { x: number; y: number; w: number; h: number; raw: string } {
  const m = svg.match(/viewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (m) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    const h = Number(m[4]);
    if (Number.isFinite(x) && Number.isFinite(y) && w > 20 && h > 20) {
      return { x, y, w, h, raw: `${x} ${y} ${w} ${h}` };
    }
  }
  return { x: 0, y: 0, w: 1000, h: 640, raw: '0 0 1000 640' };
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function fallbackNotesFromSvg(svg: string, summary: string): Sketch2DNote[] {
  const labels: Array<{ label: string; x: number; y: number; color: string; size: number }> = [];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const attrs = m[1] || '';
    const label = stripHtml(m[2] || '').replace(/\s+/g, ' ');
    if (label.length < 3 || label.length > 62 || /^(copy|code|json|svg)$/i.test(label)) continue;
    if (!/[a-zA-Z\u0900-\u097F]/.test(label)) continue;
    const x = Number(attrs.match(/\bx\s*=\s*["'](-?[\d.]+)["']/i)?.[1] || 0);
    const y = Number(attrs.match(/\by\s*=\s*["'](-?[\d.]+)["']/i)?.[1] || 0);
    const fill = attrs.match(/\bfill\s*=\s*["'](#[0-9a-f]{3,8})["']/i)?.[1] || '#1e2430';
    const size = Number(attrs.match(/\bfont-size\s*=\s*["']([\d.]+)/i)?.[1] || 16);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    labels.push({ label, x, y, color: fill.toLowerCase(), size });
  }
  const seen = new Set<string>();
  const picked = labels
    .filter((l) => l.size >= 12)
    .sort((a, b) => b.size - a.size)
    .filter((l) => {
      const key = l.label.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
  return picked.map((l, idx) => ({
    label: l.label.slice(0, 48),
    detail:
      idx === 0 && summary
        ? summary
        : `Ink-keyed region in the drawing. Follow the ${l.color === '#1e2430' ? 'graphite' : 'matching colour'} marks for this part of the explanation.`,
    color: l.color === '#ffffff' || l.color === '#fff' ? '#1e2430' : l.color,
    anchor: [l.x, l.y],
  }));
}

function useFitBox(aspect: number) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      let fw = w;
      let fh = Math.round(fw / aspect);
      if (fh > h) {
        fh = h;
        fw = Math.round(fh * aspect);
      }
      setSize((prev) => (Math.abs(prev.w - fw) < 1 && Math.abs(prev.h - fh) < 1 ? prev : { w: fw, h: fh }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);
  return { viewportRef, size };
}

function drawMark(ctx: CanvasRenderingContext2D, mark: PaperMark, w: number, h: number) {
  if (!mark.points.length) return;
  const p0 = mark.points[0];
  const pLast = mark.points[mark.points.length - 1];
  const x0 = p0.x * w;
  const y0 = p0.y * h;
  const x1 = pLast.x * w;
  const y1 = pLast.y * h;
  ctx.save();
  ctx.strokeStyle = mark.color;
  ctx.fillStyle = mark.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (mark.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = Math.max(12, h * 0.025);
    ctx.beginPath();
    mark.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
    ctx.stroke();
  } else if (mark.tool === 'pen' || mark.tool === 'highlight') {
    ctx.globalAlpha = mark.tool === 'highlight' ? 0.3 : 0.94;
    ctx.lineWidth = mark.tool === 'highlight' ? Math.max(12, h * 0.026) : Math.max(2.2, h * 0.0045);
    ctx.beginPath();
    mark.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
    ctx.stroke();
  } else if (mark.tool === 'line' || mark.tool === 'arrow') {
    ctx.lineWidth = Math.max(2.2, h * 0.0042);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    if (mark.tool === 'arrow') {
      const angle = Math.atan2(y1 - y0, x1 - x0);
      const head = Math.max(10, h * 0.022);
      ctx.beginPath();
      ctx.moveTo(x1 - head * Math.cos(angle - 0.45), y1 - head * Math.sin(angle - 0.45));
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1 - head * Math.cos(angle + 0.45), y1 - head * Math.sin(angle + 0.45));
      ctx.stroke();
    }
  } else if (mark.tool === 'rect' || mark.tool === 'ellipse') {
    ctx.lineWidth = Math.max(2.2, h * 0.0042);
    const x = Math.min(x0, x1);
    const y = Math.min(y0, y1);
    const rw = Math.abs(x1 - x0);
    const rh = Math.abs(y1 - y0);
    ctx.beginPath();
    if (mark.tool === 'rect') ctx.roundRect(x, y, rw, rh, Math.max(4, h * 0.008));
    else ctx.ellipse(x + rw / 2, y + rh / 2, Math.max(3, rw / 2), Math.max(3, rh / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (mark.tool === 'text' && mark.text) {
    const size = Math.max(14, h * 0.032);
    ctx.font = `600 ${size}px "Patrick Hand", "Segoe Print", cursive`;
    ctx.lineWidth = Math.max(3, size * 0.18);
    ctx.strokeStyle = 'rgba(250,247,239,0.94)';
    ctx.strokeText(mark.text, x0, y0);
    ctx.fillStyle = mark.color;
    ctx.fillText(mark.text, x0, y0);
  }
  ctx.restore();
}

export const AegisPaper: React.FC<Props> = ({ sketch, activeStepIdx = 0, onSelectStep, showAnimatedCursor = true }) => {
  const rawSvg = useMemo(() => cleanSvg(sketch.customSvg || ''), [sketch.customSvg]);
  const vb = useMemo(() => parseViewBox(rawSvg), [rawSvg]);
  const aspect = vb.w / Math.max(1, vb.h);
  const { viewportRef, size } = useFitBox(aspect);

  const diagramRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const marksRef = useRef<PaperMark[]>([]);
  const activeRef = useRef<PaperMark | null>(null);

  const [tool, setTool] = useState<PaperTool>('pen');
  const [color, setColor] = useState(PAPER_COLORS[0]);
  const [marks, setMarks] = useState<PaperMark[]>([]);
  const [active, setActive] = useState<PaperMark | null>(null);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);
  const [erasing, setErasing] = useState(false);
  const [exporting, setExporting] = useState(false);

  marksRef.current = marks;
  activeRef.current = active;

  useEffect(() => {
    setMarks([]);
    setActive(null);
    setTextDraft(null);
    setTool('pen');
    setReplayNonce(0);
  }, [sketch.id]);

  const notes = useMemo<Sketch2DNote[]>(() => {
    const provided = (sketch.diagramNotes || []).filter((n) => n && n.label);
    if (provided.length) return provided.slice(0, 6);
    return fallbackNotesFromSvg(rawSvg, sketch.summary);
  }, [sketch.diagramNotes, sketch.summary, rawSvg]);

  const noteAnchors = useMemo(() => {
    const defaults: Array<[number, number]> = [
      [0.2, 0.3],
      [0.5, 0.24],
      [0.8, 0.34],
      [0.24, 0.72],
      [0.53, 0.7],
      [0.81, 0.64],
    ];
    return notes.map((n, i) => {
      const a = n.anchor;
      if (a && Number.isFinite(a[0]) && Number.isFinite(a[1])) {
        const nx = Math.max(0.04, Math.min(0.96, (a[0] - vb.x) / vb.w));
        const ny = Math.max(0.04, Math.min(0.96, (a[1] - vb.y) / vb.h));
        return { x: nx, y: ny };
      }
      const d = defaults[i % defaults.length];
      return { x: d[0], y: d[1] };
    });
  }, [notes, vb]);

  // Slow just enough to feel drawn by a hand, never blocking interaction.
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host) return;
    const svg = host.querySelector('svg');
    if (!svg) return;
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    const drawables = Array.from(svg.querySelectorAll('path, line, polyline, polygon, rect, circle, ellipse')) as SVGGeometryElement[];
    drawables.forEach((el, idx) => {
      try {
        if (idx > 120) return;
        const len = typeof el.getTotalLength === 'function' ? Math.max(20, Math.ceil(el.getTotalLength())) : 300;
        el.style.strokeDasharray = `${len}`;
        el.style.strokeDashoffset = `${len}`;
        el.style.opacity = '0';
        el.style.transition = `stroke-dashoffset .55s cubic-bezier(.22,1,.36,1) ${idx * 26}ms, opacity .2s ease ${idx * 26}ms`;
        requestAnimationFrame(() => {
          el.style.strokeDashoffset = '0';
          el.style.opacity = '1';
        });
      } catch {}
    });
    const texts = Array.from(svg.querySelectorAll('text')) as SVGTextElement[];
    texts.forEach((t, idx) => {
      t.style.opacity = '0';
      t.style.transition = `opacity .28s ease ${Math.min(800, 120 + idx * 36)}ms`;
      requestAnimationFrame(() => {
        t.style.opacity = '1';
      });
    });
  }, [rawSvg, replayNonce]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const box = diagramRef.current;
    if (!canvas || !box) return;
    const w = box.clientWidth;
    const h = box.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (const m of marksRef.current) drawMark(ctx, m, w, h);
    if (activeRef.current) drawMark(ctx, activeRef.current, w, h);
  }, []);

  useEffect(() => {
    redraw();
  }, [marks, active, size.w, size.h, redraw]);

  useEffect(() => {
    const box = diagramRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => redraw());
    ro.observe(box);
    return () => ro.disconnect();
  }, [redraw]);

  const pointFromEvent = (e: React.PointerEvent): PaperPoint => {
    const rect = diagramRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pointer') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointFromEvent(e);
    if (tool === 'text') {
      setTextDraft({ x: p.x, y: p.y, value: '' });
      return;
    }
    triggerHaptic('draw');
    setActive({ id: `mark-${Date.now()}`, tool, color, points: [p] });
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeRef.current) return;
    const p = pointFromEvent(e);
    const a = activeRef.current;
    if (a.tool === 'pen' || a.tool === 'highlight' || a.tool === 'eraser') {
      setActive({ ...a, points: [...a.points, p] });
    } else {
      setActive({ ...a, points: [a.points[0], p] });
    }
  };

  const onUp = () => {
    const a = activeRef.current;
    if (!a) return;
    if (a.points.length >= 2) {
      setMarks((prev) => [...prev, a]);
      triggerHaptic('success');
    }
    setActive(null);
  };

  const addText = () => {
    if (!textDraft?.value.trim()) {
      setTextDraft(null);
      return;
    }
    setMarks((prev) => [
      ...prev,
      {
        id: `txt-${Date.now()}`,
        tool: 'text',
        color,
        points: [{ x: textDraft.x, y: textDraft.y }],
        text: textDraft.value.trim().slice(0, 80),
      },
    ]);
    setTextDraft(null);
    triggerHaptic('success');
  };

  const clearMarks = () => {
    setMarks([]);
    setActive(null);
    setTextDraft(null);
  };

  const exportPng = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const hostSvg = svgHostRef.current?.querySelector('svg');
      const W = 1800;
      const H = 1120;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#f3ede1';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fcf9f2';
      ctx.fillRect(38, 38, W - 76, H - 76);
      ctx.strokeStyle = 'rgba(30,36,48,0.22)';
      ctx.lineWidth = 2;
      ctx.strokeRect(38, 38, W - 76, H - 76);

      ctx.fillStyle = '#1e2430';
      ctx.font = '700 17px "Barlow", system-ui, sans-serif';
      ctx.fillText('AEGIS DRAWING', 74, 82);
      ctx.font = '600 38px "Patrick Hand", "Segoe Print", cursive';
      ctx.fillText(sketch.title.slice(0, 54), 74, 124);
      ctx.font = '400 16px "Barlow", system-ui, sans-serif';
      ctx.fillStyle = '#6b6459';
      wrapText(ctx, sketch.summary || 'Aegis Diagram', 74, 151, 1190, 21, 2);

      const area = { x: 74, y: 205, w: 1230, h: 788 };
      ctx.fillStyle = '#fbf7ef';
      ctx.fillRect(area.x, area.y, area.w, area.h);
      ctx.strokeStyle = 'rgba(30,36,48,0.18)';
      ctx.strokeRect(area.x, area.y, area.w, area.h);
      if (hostSvg) {
        const xml = new XMLSerializer().serializeToString(hostSvg);
        const img = new Image();
        const loaded = new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
        await loaded;
        try {
          ctx.drawImage(img, area.x, area.y, area.w, area.h);
        } catch {}
      }
      for (const mark of marks) {
        ctx.save();
        ctx.translate(area.x, area.y);
        drawMark(ctx, mark, area.w, area.h);
        ctx.restore();
      }

      // Outside-paper colour notation rail.
      ctx.fillStyle = '#151419';
      ctx.fillRect(1332, 74, 394, 924);
      ctx.fillStyle = '#d96b52';
      ctx.font = '700 13px "Barlow", system-ui, sans-serif';
      ctx.fillText('COLOR NOTATIONS', 1360, 112);
      ctx.fillStyle = 'rgba(255,255,255,0.48)';
      ctx.font = '400 12px "Barlow", system-ui, sans-serif';
      ctx.fillText('INSIDE PAPER  /  OUTSIDE KEY', 1360, 132);
      notes.forEach((n, i) => {
        const y = 180 + i * 124;
        if (y > 930) return;
        ctx.fillStyle = n.color;
        ctx.beginPath();
        ctx.arc(1372, y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f4f4f6';
        ctx.font = '600 15px "Barlow", system-ui, sans-serif';
        ctx.fillText(`${String(i + 1).padStart(2, '0')}  ${n.label}`.slice(0, 34), 1390, y + 5);
        ctx.fillStyle = 'rgba(232,232,238,0.64)';
        ctx.font = '400 12px "Barlow", system-ui, sans-serif';
        wrapText(ctx, n.detail, 1390, y + 25, 300, 17, 3);
      });

      const a = document.createElement('a');
      a.download = `${(sketch.title || 'aegis-diagram').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.href = c.toDataURL('image/png');
      a.click();
    } finally {
      setExporting(false);
    }
  };

  const activeMark = marks[activeStepIdx];
  const statusText = notes.length ? `${notes.length} colour keyed notes` : 'Single-sheet technical drawing';

  return (
    <div
      className="flex flex-col h-full w-full overflow-hidden rounded-2xl border border-[#cbbfae] bg-[#e9e1d2] text-[#1e2430] shadow-[0_28px_80px_rgba(0,0,0,0.45)]"
      data-aegis-hit="true"
      style={{ fontFamily: "'Barlow', 'Segoe UI', sans-serif" }}
    >
      <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-[#141418] border-b border-black/40 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-[#d96b52] shadow-[0_0_8px_rgba(217,107,82,0.8)]" />
          <span className="text-[10px] font-bold tracking-[0.18em] text-[#d96b52]">AEGIS DRAWING</span>
          <span className="h-3.5 w-px bg-white/15" />
          <span className="text-[12px] font-semibold text-[#ededef] truncate">{sketch.title || 'Aegis Diagram'}</span>
          <span className="hidden sm:inline text-[9.5px] font-mono text-[#777782]">SHEET 01</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setReplayNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] text-[#b8b8c2] hover:text-white hover:bg-white/[0.08]"
            title="Redraw the sheet"
          >
            <RotateCcw className="w-3 h-3" /> Replay
          </button>
          <button
            type="button"
            onClick={() => void exportPng()}
            disabled={exporting}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#d96b52] hover:bg-[#e07a63] text-white text-[10.5px] font-semibold disabled:opacity-60"
            title="Export this drawing as PNG"
          >
            <Download className="w-3 h-3" /> {exporting ? 'Saving…' : 'PNG'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 px-2.5 py-1.5 bg-[#efe8db] border-b border-[#d6ccba] shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-white/70 border border-[#d6ccba] mr-1">
          {TOOL_DEFS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTool(t.id)}
              className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] transition ${
                tool === t.id ? 'bg-[#1e2430] text-[#fcf9f2]' : 'text-[#5e564a] hover:bg-white'
              }`}
              title={t.label}
            >
              {t.icon}
              <span className="hidden xl:inline">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 px-2 border-x border-[#d6ccba]">
          {PAPER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className={`w-3.5 h-3.5 rounded-full border transition ${color === c ? 'border-white ring-2 ring-[#1e2430]/40 scale-110' : 'border-black/15'}`}
              style={{ backgroundColor: c }}
              title={`Ink ${c}`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setMarks((prev) => prev.slice(0, -1))}
          disabled={!marks.length}
          className="p-1.5 rounded-md text-[#5e564a] hover:bg-white/70 disabled:opacity-30"
          title="Undo"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={clearMarks}
          disabled={!marks.length}
          className="p-1.5 rounded-md text-[#5e564a] hover:bg-white/70 disabled:opacity-30"
          title="Clear the drawing layer only"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        <span className="ml-auto text-[9.5px] font-mono text-[#8a8072] uppercase tracking-wide">{statusText}</span>
      </div>

      <div className="flex-1 min-h-0 flex gap-2 p-2.5">
        <div className="flex-1 min-w-0 flex flex-col rounded-lg bg-[#fbf7ef] border border-[#cfc3b1] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.7),0_2px_10px_rgba(60,45,25,0.08)] overflow-hidden">
          <div className="flex items-start justify-between gap-3 px-4 pt-2.5 pb-1 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono font-bold tracking-[0.2em] text-[#9a5c46]">AEGIS DIAGRAM</span>
                <span className="h-px w-8 bg-[#c8b49d]" />
              </div>
              <h3 className="text-[18px] leading-tight font-semibold tracking-[-0.02em] truncate" style={{ fontFamily: "'Patrick Hand', 'Segoe Print', cursive" }}>
                {sketch.title}
              </h3>
            </div>
            <div className="shrink-0 text-right text-[8px] font-mono text-[#9a938a] leading-relaxed">
              <div>SCALE · FIT</div>
              <div>INK · {toInkName(color)}</div>
            </div>
          </div>

          <div ref={viewportRef} className="relative flex-1 min-h-0 mx-2 mb-1.5">
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: size.w || 1, height: size.h || 1 }}>
              <div
                ref={diagramRef}
                className="relative w-full h-full select-none"
                style={{
                  opacity: erasing ? 0.08 : 1,
                  transition: 'opacity .2s ease',
                  backgroundImage:
                    'radial-gradient(circle, rgba(30,36,48,0.18) 0.7px, transparent 0.8px)',
                  backgroundSize: '18px 18px',
                }}
              >
                <div
                  ref={svgHostRef}
                  className="absolute inset-0 [&_svg]:w-full [&_svg]:h-full [&_svg]:overflow-visible"
                  dangerouslySetInnerHTML={{ __html: rawSvg }}
                />

                {notes.length > 0 && (
                  <svg viewBox={`0 0 ${vb.w} ${vb.h}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible">
                    {notes.map((n, i) => {
                      const a = noteAnchors[i];
                      const x = vb.x + a.x * vb.w;
                      const y = vb.y + a.y * vb.h;
                      return (
                        <g key={`${n.label}-${i}`}>
                          <circle cx={x} cy={y} r="17" fill={n.color} fillOpacity="0.16" />
                          <circle cx={x} cy={y} r="9" fill={n.color} stroke="#fbf7ef" strokeWidth="2.5" />
                          <text x={x} y={y + 3.2} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#ffffff">
                            {i + 1}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}

                <canvas
                  ref={canvasRef}
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  className={`absolute inset-0 w-full h-full z-20 touch-none ${
                    tool === 'pointer' ? 'pointer-events-none' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair'
                  }`}
                />

                {textDraft && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addText();
                    }}
                    className="absolute z-30 flex items-center gap-1 rounded-md border border-[#1e2430]/25 bg-[#fcf9f2] p-1 shadow-lg"
                    style={{ left: `${textDraft.x * 100}%`, top: `${textDraft.y * 100}%`, transform: 'translate(0, -100%)' }}
                  >
                    <input
                      autoFocus
                      value={textDraft.value}
                      onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                      placeholder="Label this area…"
                      className="w-40 px-1.5 py-0.5 text-[11px] text-[#1e2430] bg-transparent outline-none"
                    />
                    <button type="submit" className="px-1.5 py-0.5 rounded bg-[#1e2430] text-white text-[9.5px] font-semibold">
                      Add
                    </button>
                  </form>
                )}

                <div className="absolute left-1.5 top-1.5 w-3 h-3 border-l border-t border-[#1e2430]/30 pointer-events-none" />
                <div className="absolute right-1.5 top-1.5 w-3 h-3 border-r border-t border-[#1e2430]/30 pointer-events-none" />
                <div className="absolute left-1.5 bottom-1.5 w-3 h-3 border-l border-b border-[#1e2430]/30 pointer-events-none" />
                <div className="absolute right-1.5 bottom-1.5 w-3 h-3 border-r border-b border-[#1e2430]/30 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="shrink-0 px-4 pb-2 flex items-end justify-between gap-3 border-t border-[#e3dacb] pt-1.5">
            <p className="text-[10.5px] leading-snug text-[#6a6256] max-w-[70%] line-clamp-2">{sketch.summary || 'Aegis technical drawing generated from the marked screen region.'}</p>
            <span className="font-mono text-[8px] text-[#9a938a] tracking-wider">AEGIS / 2D / 01</span>
          </div>
        </div>

        <aside className="w-[154px] shrink-0 rounded-lg bg-[#151419] text-[#ededef] border border-black/30 overflow-hidden flex flex-col">
          <div className="px-3 pt-3 pb-2 border-b border-white/[0.08]">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#d96b52]" />
              <span className="text-[9px] font-bold tracking-[0.16em] text-[#d96b52]">COLOR NOTATIONS</span>
            </div>
            <div className="mt-1 text-[8.5px] font-mono text-[#767680]">INSIDE PAPER / OUTSIDE KEY</div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto py-1">
            {notes.length ? (
              notes.map((n, i) => (
                <div key={`${n.label}-${i}`} className="relative px-3 py-2 border-b border-white/[0.05] last:border-0">
                  <span className="absolute left-0 top-[15px] w-2.5 h-px" style={{ backgroundColor: n.color }} />
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-4 h-4 rounded-full text-[8px] font-bold inline-flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: n.color }}
                    >
                      {i + 1}
                    </span>
                    <span className="text-[10.5px] font-semibold leading-tight truncate" title={n.label}>
                      {n.label}
                    </span>
                  </div>
                  <p className="mt-1 text-[9px] leading-snug text-[#aaaab3] line-clamp-3">{n.detail}</p>
                </div>
              ))
            ) : (
              <div className="px-3 py-4 text-[9.5px] leading-relaxed text-[#8b8b95]">
                The drawing uses graphite structure with coral emphasis. Use the pen, box, arrow, highlight and label tools on the paper.
              </div>
            )}
          </div>
          <div className="px-3 py-2 border-t border-white/[0.08] text-[8px] font-mono text-[#666670] leading-relaxed">
            AEGIS DRAWING
            <br />
            MARKED REGION · {vb.w}×{vb.h}
          </div>
        </aside>
      </div>

      <div className="flex items-center justify-between gap-3 px-3.5 py-1.5 bg-[#dfd6c7] border-t border-[#cbbfae] text-[9.5px] text-[#6a6256] shrink-0">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#2f7d5a]" />
          Paper active · {marks.length} marks · {notes.length} notes
        </span>
        <span className="font-mono">Pen · line · arrow · box · circle · highlight · label · erase</span>
      </div>
    </div>
  );
};

function toInkName(color: string): string {
  const map: Record<string, string> = {
    '#1e2430': 'GRAPHITE',
    '#d96b52': 'CORAL',
    '#2563eb': 'BLUE',
    '#15803d': 'SAGE',
    '#b45309': 'OCHRE',
    '#7c3aed': 'VIOLET',
  };
  return map[color.toLowerCase()] || color.toUpperCase();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  let line = '';
  let row = 0;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + row * lineHeight);
      line = word;
      row += 1;
      if (row >= maxLines) return;
    } else {
      line = test;
    }
  }
  if (line && row < maxLines) ctx.fillText(line, x, y + row * lineHeight);
}
