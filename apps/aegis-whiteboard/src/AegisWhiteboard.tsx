import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Circle as CircleIcon,
  Diamond,
  Download,
  Eraser,
  Loader2,
  MousePointer2,
  PenLine,
  RefreshCw,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { apiGet, apiPost } from '../../../src/renderer/lib/api.js';

/* ------------------------------------------------------------------ *
 * Aegis Whiteboard — a spatial canvas shared by the user and Aegis.
 * Reads/writes StudioProjects('whiteboard') through the local server.
 * ------------------------------------------------------------------ */

type WbTone = 'cream' | 'rose' | 'sage' | 'sky' | 'amber';
type WbKind =
  | 'sticky'
  | 'section'
  | 'frame'
  | 'chart'
  | 'text'
  | 'image'
  | 'rect'
  | 'diamond'
  | 'circle'
  | 'arrow';
type WbChart = 'bar' | 'line' | 'area' | 'pie' | 'kpi';

interface WbSeriesDatum {
  label: string;
  value: number;
}
interface WbItem {
  id: string;
  kind: WbKind;
  title: string;
  body: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: WbTone;
  chartType?: WbChart;
  series?: WbSeriesDatum[];
  imageUrl?: string;
}
interface WbEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: 'dashed' | 'solid';
}
interface WbStroke {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

interface StudioProject {
  id: string;
  name: string;
  payload?: { items?: WbItem[]; edges?: WbEdge[]; strokes?: WbStroke[] };
}

type Tool = 'select' | 'pen' | 'eraser' | 'sticky' | 'text' | 'rect' | 'diamond' | 'circle';

const CANVAS_W = 4200;
const CANVAS_H = 2600;

const TONES: Record<WbTone, { dot: string; bg: string; border: string; ink: string }> = {
  cream: { dot: '#e6d9b8', bg: 'rgba(230,217,184,0.10)', border: 'rgba(230,217,184,0.34)', ink: '#efe6cf' },
  rose: { dot: '#e0998a', bg: 'rgba(217,107,82,0.12)', border: 'rgba(217,107,82,0.4)', ink: '#f4c8bd' },
  sage: { dot: '#a9c7a4', bg: 'rgba(169,199,164,0.10)', border: 'rgba(169,199,164,0.34)', ink: '#dbe8d8' },
  sky: { dot: '#9cc3e0', bg: 'rgba(156,195,224,0.10)', border: 'rgba(156,195,224,0.34)', ink: '#d9e8f4' },
  amber: { dot: '#e0be7f', bg: 'rgba(224,190,127,0.10)', border: 'rgba(224,190,127,0.34)', ink: '#f2e2c4' },
};

const STROKE_COLORS = ['#ededef', '#d96b52', '#8fb996', '#8fb6d9', '#e0be7f', '#c79ce0'];

const TOOLS: Array<{ id: Tool; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'select', label: 'Select / move', Icon: MousePointer2 },
  { id: 'pen', label: 'Pen', Icon: PenLine },
  { id: 'eraser', label: 'Erase strokes', Icon: Eraser },
  { id: 'sticky', label: 'Sticky note', Icon: StickyNote },
  { id: 'text', label: 'Text', Icon: Type },
  { id: 'rect', label: 'Rectangle', Icon: Square },
  { id: 'diamond', label: 'Diamond', Icon: Diamond },
  { id: 'circle', label: 'Circle', Icon: CircleIcon },
];

let seed = 0;
const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seed++).toString(36)}`;

export const AegisWhiteboard: React.FC<{ requestedProjectId?: string | null }> = ({ requestedProjectId }) => {
  const [projectId, setProjectId] = useState<string>(requestedProjectId || '');
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [items, setItems] = useState<WbItem[]>([]);
  const [edges, setEdges] = useState<WbEdge[]>([]);
  const [strokes, setStrokes] = useState<WbStroke[]>([]);
  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState(STROKE_COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const drawingRef = useRef<WbStroke | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const itemById = useMemo(() => {
    const map = new Map<string, WbItem>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const load = useCallback(async (id?: string, opts?: { quiet?: boolean }) => {
    try {
      if (!opts?.quiet) setBusy(true);
      const q = id ? `?projectId=${encodeURIComponent(id)}` : '';
      const res = await apiGet<{ ok: boolean; payload?: { items?: WbItem[]; edges?: WbEdge[]; strokes?: WbStroke[] }; project?: StudioProject }>(
        `/api/whiteboard/active${q}`,
      );
      const payload = res.payload || res.project?.payload || {};
      setItems(Array.isArray(payload.items) ? (payload.items as WbItem[]) : []);
      setEdges(Array.isArray(payload.edges) ? (payload.edges as WbEdge[]) : []);
      setStrokes(Array.isArray(payload.strokes) ? (payload.strokes as WbStroke[]) : []);
      if (res.project?.id) setProjectId(res.project.id);
      if (res.project?.name) setStatus(res.project.name);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Failed to load board');
    } finally {
      if (!opts?.quiet) setBusy(false);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiGet<{ projects?: StudioProject[] }>('/api/studio/projects/whiteboard');
      setProjects(Array.isArray(res.projects) ? res.projects : []);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    void load(requestedProjectId || undefined);
    void loadProjects();
  }, [load, loadProjects, requestedProjectId]);

  const save = useCallback(
    async (nextItems: WbItem[], nextEdges: WbEdge[]) => {
      try {
        setStatus('Saving…');
        await apiPost('/api/whiteboard/mutate', {
          projectId: projectId || undefined,
          replace: true,
          items: nextItems.map((it) => ({
            id: it.id,
            kind: it.kind,
            title: it.title,
            body: it.body,
            x: it.x,
            y: it.y,
            w: it.w,
            h: it.h,
            tone: it.tone,
            chartType: it.chartType,
            series: it.series,
          })),
          edges: nextEdges.map((e) => ({ from: e.from, to: e.to, label: e.label, style: e.style })),
        });
        setStatus('Saved');
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Save failed');
      }
    },
    [projectId],
  );

  const persist = useCallback(
    (nextItems: WbItem[], nextEdges: WbEdge[]) => {
      setItems(nextItems);
      setEdges(nextEdges);
      void save(nextItems, nextEdges);
    },
    [save],
  );

  const canvasPoint = useCallback((e: React.PointerEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  const addItem = useCallback(
    (kind: WbKind, x: number, y: number, extra?: Partial<WbItem>) => {
      const base: WbItem = {
        id: uid('wb'),
        kind,
        title: kind === 'sticky' ? 'Note' : kind === 'text' ? 'Text' : kind,
        body: '',
        x: Math.max(0, x - 90),
        y: Math.max(0, y - 60),
        w: kind === 'circle' ? 180 : kind === 'chart' ? 370 : 280,
        h: kind === 'circle' ? 180 : kind === 'chart' ? 300 : 170,
        tone: 'cream',
        ...extra,
      };
      persist([...items, base], edges);
      setSelectedId(base.id);
      setTool('select');
    },
    [persist, items, edges],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-wb-item]') && tool === 'select') return;
      if (tool === 'select') {
        setSelectedId(null);
        return;
      }
      const pt = canvasPoint(e);
      if (tool === 'pen' || tool === 'eraser') {
        drawingRef.current = { id: uid('st'), color: tool === 'eraser' ? '__erase__' : color, width: strokeWidth, points: [pt] };
        return;
      }
      if (tool === 'sticky' || tool === 'text' || tool === 'rect' || tool === 'diamond' || tool === 'circle') {
        addItem(tool === 'sticky' ? 'sticky' : tool === 'text' ? 'text' : (tool as WbKind), pt.x, pt.y);
      }
    },
    [addItem, canvasPoint, color, strokeWidth, tool],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (dragRef.current) {
        const pt = canvasPoint(e);
        const { id, dx, dy } = dragRef.current;
        setItems((prev) => prev.map((it) => (it.id === id ? { ...it, x: Math.max(0, pt.x - dx), y: Math.max(0, pt.y - dy) } : it)));
        return;
      }
      const stroke = drawingRef.current;
      if (stroke) {
        const pt = canvasPoint(e);
        const path = [...stroke.points, pt];
        if (stroke.color === '__erase__') {
          setStrokes((prev) =>
            prev.filter((s) => {
              const last = s.points[s.points.length - 1];
              const first = s.points[0];
              return !s.points.some((p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 14) && !(first && last);
            }),
          );
          stroke.points = [pt];
        } else {
          stroke.points = path;
          setStrokes((prev) => {
            const idx = prev.findIndex((s) => s.id === stroke.id);
            if (idx === -1) return [...prev, { ...stroke, points: path }];
            const next = [...prev];
            next[idx] = { ...stroke, points: path };
            return next;
          });
        }
      }
    },
    [canvasPoint],
  );

  const onPointerUp = useCallback(() => {
    if (dragRef.current) {
      dragRef.current = null;
      void save(items, edges);
    }
    if (drawingRef.current) {
      drawingRef.current = null;
    }
  }, [edges, items, save]);

  const startDrag = useCallback(
    (e: React.PointerEvent, it: WbItem) => {
      if (tool !== 'select') return;
      e.stopPropagation();
      const pt = canvasPoint(e);
      dragRef.current = { id: it.id, dx: pt.x - it.x, dy: pt.y - it.y };
      setSelectedId(it.id);
    },
    [canvasPoint, tool],
  );

  const removeSelected = useCallback(() => {
    if (!selectedId) return;
    persist(
      items.filter((it) => it.id !== selectedId),
      edges.filter((e) => e.from !== selectedId && e.to !== selectedId),
    );
    setSelectedId(null);
  }, [edges, items, persist, selectedId]);

  const runAi = useCallback(async () => {
    const p = prompt.trim();
    if (!p || busy) return;
    setBusy(true);
    setStatus('Thinking…');
    try {
      await apiPost('/api/whiteboard/ai', {
        prompt: p,
        projectId: projectId || undefined,
        threadTitle: 'Aegis Whiteboard',
      });
      setPrompt('');
      await load(projectId || undefined, { quiet: true });
      await loadProjects();
      setStatus('Board updated');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'AI request failed');
    } finally {
      setBusy(false);
    }
  }, [busy, load, loadProjects, projectId, prompt]);

  const exportJson = useCallback(() => {
    const blob = new Blob([JSON.stringify({ items, edges, strokes }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-whiteboard-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [edges, items, strokes]);

  const edgesPath = useMemo(() => {
    return edges
      .map((e) => {
        const a = itemById.get(e.from);
        const b = itemById.get(e.to);
        if (!a || !b) return null;
        const x1 = a.x + a.w / 2;
        const y1 = a.y + a.h / 2;
        const x2 = b.x + b.w / 2;
        const y2 = b.y + b.h / 2;
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const ax = x2 - Math.cos(ang) * 14;
        const ay = y2 - Math.sin(ang) * 14;
        return { id: e.id, x1, y1, x2: ax, y2: ay, style: e.style || 'dashed', label: e.label };
      })
      .filter(Boolean) as Array<{ id: string; x1: number; y1: number; x2: number; y2: number; style: string; label?: string }>;
  }, [edges, itemById]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0e0e11] text-[#ededef] select-none">
      {/* Header */}
      <header className="h-11 shrink-0 px-3 flex items-center justify-between gap-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#d96b52] shrink-0" />
          <span className="text-[13px] font-semibold tracking-[-0.01em]">Aegis Whiteboard</span>
          <span className="text-[#3f3f46]">/</span>
          <select
            value={projectId}
            onChange={(e) => {
              const next = e.target.value;
              setProjectId(next);
              void load(next || undefined);
            }}
            className="text-[12px] text-[#c4c4ce] bg-transparent border-none focus:outline-none max-w-[220px] truncate cursor-pointer"
            title="Switch whiteboard project"
          >
            <option value="" className="bg-[#141418]">{status || 'Spatial canvas'}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#141418]">{p.name}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg bg-[#141418] border border-white/[0.09] px-2.5 h-8 w-[320px] max-w-[42vw] focus-within:border-[#d96b52]/55">
            <Sparkles className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runAi();
              }}
              placeholder="Ask Aegis to sketch a diagram, flow or chart…"
              className="flex-1 bg-transparent text-[12px] text-[#f4f4f6] placeholder:text-[#5c5c66] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void runAi()}
            disabled={busy || !prompt.trim()}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-[12px] font-medium disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>Generate</span>
          </button>
          <button
            type="button"
            onClick={() => void load(projectId || undefined)}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[12px]"
            title="Reload board"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[12px]"
            title="Export board JSON"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Tool rail */}
        <aside className="w-12 shrink-0 border-r border-white/[0.07] flex flex-col items-center py-2 gap-1">
          {TOOLS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              title={label}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition ${
                tool === id ? 'bg-[#d96b52]/20 text-[#d96b52]' : 'text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          ))}
          <div className="w-7 h-px bg-white/[0.09] my-1" />
          <button
            type="button"
            onClick={removeSelected}
            disabled={!selectedId}
            title="Delete selected"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#8c8c96] hover:text-[#d96b52] hover:bg-white/[0.06] disabled:opacity-30"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <div className="w-7 h-px bg-white/[0.09] my-1" />
          {STROKE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setColor(c);
                setTool('pen');
              }}
              title={`Pen ${c}`}
              className={`w-6 h-6 rounded-full border transition ${color === c && tool === 'pen' ? 'border-white scale-110' : 'border-white/20'}`}
              style={{ background: c }}
            />
          ))}
          <div className="mt-2 flex flex-col items-center gap-1">
            {[2, 3, 5, 8].map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setStrokeWidth(w)}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${strokeWidth === w ? 'bg-white/[0.1]' : 'hover:bg-white/[0.06]'}`}
                title={`${w}px`}
              >
                <span className="rounded-full bg-[#ededef]" style={{ width: w, height: w }} />
              </button>
            ))}
          </div>
        </aside>

        {/* Canvas */}
        <div
          className="flex-1 min-w-0 overflow-auto relative"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.07) 1px, transparent 1px)',
            backgroundSize: '26px 26px',
          }}
        >
          <div
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            className="relative"
            style={{ width: CANVAS_W, height: CANVAS_H, cursor: tool === 'select' ? 'default' : 'crosshair' }}
          >
            <svg className="absolute inset-0 pointer-events-none" width={CANVAS_W} height={CANVAS_H}>
              {edgesPath.map((e) => (
                <g key={e.id}>
                  <line
                    x1={e.x1}
                    y1={e.y1}
                    x2={e.x2}
                    y2={e.y2}
                    stroke="rgba(217,107,82,0.7)"
                    strokeWidth={1.6}
                    strokeDasharray={e.style === 'dashed' ? '6 5' : undefined}
                    markerEnd="url(#wb-arrow)"
                  />
                  {e.label && (
                    <text
                      x={(e.x1 + e.x2) / 2}
                      y={(e.y1 + e.y2) / 2 - 4}
                      fill="#a1a1aa"
                      fontSize={11}
                      textAnchor="middle"
                      fontFamily="ui-monospace, monospace"
                    >
                      {e.label}
                    </text>
                  )}
                </g>
              ))}
              <defs>
                <marker id="wb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(217,107,82,0.85)" />
                </marker>
              </defs>
              {strokes.map((s) => (
                <polyline
                  key={s.id}
                  points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </svg>

            {items.map((it) => {
              const tone = TONES[it.tone] || TONES.cream;
              const isSel = selectedId === it.id;
              return (
                <div
                  key={it.id}
                  data-wb-item="true"
                  onPointerDown={(e) => startDrag(e, it)}
                  className={`absolute rounded-xl border px-3 py-2 transition-shadow ${isSel ? 'ring-2 ring-[#d96b52]/70' : ''}`}
                  style={{
                    left: it.x,
                    top: it.y,
                    width: it.w,
                    height: it.h,
                    background: tone.bg,
                    borderColor: tone.border,
                    color: tone.ink,
                    cursor: tool === 'select' ? 'grab' : 'inherit',
                    backdropFilter: 'blur(2px)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wider font-semibold opacity-70">{it.kind}</span>
                    {isSel && (
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          persist(
                            items.filter((x) => x.id !== it.id),
                            edges.filter((e2) => e2.from !== it.id && e2.to !== it.id),
                          );
                        }}
                        className="text-current/60 hover:text-[#d96b52]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="text-[13px] font-semibold mt-1 truncate">{it.title}</div>
                  {it.kind === 'chart' && it.series && it.series.length > 0 ? (
                    <MiniChart series={it.series} chart={it.chartType || 'bar'} />
                  ) : (
                    <div className="text-[11.5px] mt-1 whitespace-pre-wrap opacity-85 line-clamp-[6]">{it.body}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {selectedId && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 h-9 px-3 rounded-full bg-[#141418] border border-white/[0.1] flex items-center gap-2 text-[11.5px] text-[#a1a1aa] shadow-lg">
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>Selected</span>
          <button type="button" onClick={removeSelected} className="text-[#d96b52] hover:underline">
            Delete
          </button>
        </div>
      )}
    </div>
  );
};

const MiniChart: React.FC<{ series: WbSeriesDatum[]; chart: WbChart }> = ({ series, chart }) => {
  const max = Math.max(1, ...series.map((s) => Math.abs(s.value)));
  if (chart === 'pie') {
    const total = series.reduce((a, s) => a + Math.abs(s.value), 0) || 1;
    let acc = 0;
    const R = 34;
    const C = 2 * Math.PI * R;
    return (
      <div className="mt-2 flex items-center gap-3">
        <svg viewBox="0 0 100 100" className="w-[86px] h-[86px]">
          {series.slice(0, 6).map((s, i) => {
            const frac = Math.abs(s.value) / total;
            const dash = frac * C;
            const el = (
              <circle
                key={s.label}
                cx={50}
                cy={50}
                r={R}
                fill="none"
                stroke={STROKE_COLORS[(i + 1) % STROKE_COLORS.length]}
                strokeWidth={18}
                strokeDasharray={`${dash} ${C - dash}`}
                strokeDashoffset={-acc}
                transform="rotate(-90 50 50)"
              />
            );
            acc += dash;
            return el;
          })}
        </svg>
        <div className="space-y-0.5">
          {series.slice(0, 6).map((s, i) => (
            <div key={s.label} className="flex items-center gap-1.5 text-[10.5px]">
              <span className="w-2 h-2 rounded-sm" style={{ background: STROKE_COLORS[(i + 1) % STROKE_COLORS.length] }} />
              <span className="truncate max-w-[130px]">{s.label}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2 flex items-end gap-1 h-[92px]">
      {series.slice(0, 10).map((s, i) => (
        <div key={s.label} className="flex-1 flex flex-col items-center gap-1 min-w-0">
          <div
            className="w-full rounded-t"
            style={{
              height: `${Math.max(4, (Math.abs(s.value) / max) * 70)}px`,
              background: STROKE_COLORS[(i + 1) % STROKE_COLORS.length],
            }}
            title={`${s.label}: ${s.value}`}
          />
          <span className="text-[8.5px] opacity-70 truncate w-full text-center">{s.label}</span>
        </div>
      ))}
    </div>
  );
};
