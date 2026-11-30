import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  HelpCircle,
  Loader2,
  Moon,
  Play,
  Layers,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import './motion/motionTokens.css';
import {
  createBaseElement,
  createInitialOpenMotionPayload,
  OPENMOTION_TEMPLATES,
  type MotionIndustry,
  type MotionUseCase,
  type MotionVideoType,
  type OpenMotionBlockSpec,
  type OpenMotionTemplateEntry,
} from './motion/motionTemplates.js';
import { LeftDockPanels } from './motion/LeftDockPanels.js';
import { MotionExporterPanel, paintCompositionFrameToCanvas } from './motion/MotionExporter.js';
import { PreviewStagePane } from './motion/PreviewStagePane.js';
import { RightDockPanels } from './motion/RightDockPanels.js';
import { TimelineDockPane } from './motion/TimelineDockPane.js';
import type {
  CompositionDocument,
  GsapAnimation,
  LeftDockTabId,
  MediaAssetItem,
  NleToolId,
  OpenMotionProjectPayload,
  RenderJobItem,
  RightDockTabId,
  TimelineElement,
} from './motion/motionTypes.js';
import {
  createProjectId,
  loadStudioProjectCatalog,
  removeStudioProjectRemote,
  saveStudioProjectCatalog,
  StudioProjectBar,
  type StudioLinkMode,
  type StudioProjectItem,
} from './StudioProjectBar.js';

function createDefaultMotionProject(): StudioProjectItem<OpenMotionProjectPayload> {
  const now = new Date().toISOString();
  return {
    id: createProjectId('motion'),
    studio: 'motion',
    name: 'Aegis Motion Project 1',
    linkMode: 'standalone',
    payload: createInitialOpenMotionPayload(),
    createdAt: now,
    updatedAt: now,
  };
}

function TemplateMotionPreview({ tpl }: { tpl: OpenMotionTemplateEntry }) {
  const [c1, c2, c3] = tpl.palette;
  return (
    <div
      className="relative w-full h-28 rounded-lg overflow-hidden border select-none"
      style={{
        background: `radial-gradient(circle at 20% 20%, ${c1}24, ${c3} 70%)`,
        borderColor: 'var(--motion-border-subtle)',
      }}
    >
      {/* Subtle grid */}
      <div
        className="absolute inset-0 opacity-20 pointer-events-none"
        style={{
          backgroundImage: 'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      />

      {tpl.previewStyle === 'bezier-curve' && (
        <svg viewBox="0 0 240 100" className="w-full h-full">
          <line x1="28" y1="78" x2="90" y2="20" stroke={c2} strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
          <line x1="212" y1="22" x2="145" y2="80" stroke={c2} strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
          <path d="M 28 78 C 90 20, 145 80, 212 22" fill="none" stroke={c1} strokeWidth="3" strokeLinecap="round" className="om-anim-dash" />
          <circle cx="28" cy="78" r="4.5" fill={c2} />
          <circle cx="90" cy="20" r="3.5" fill="#fff" stroke={c1} strokeWidth="1.5" />
          <circle cx="145" cy="80" r="3.5" fill="#fff" stroke={c2} strokeWidth="1.5" />
          <circle cx="212" cy="22" r="4.5" fill={c1} />
        </svg>
      )}

      {tpl.previewStyle === 'agent-pulse' && (
        <div className="w-full h-full flex items-center justify-center gap-5 relative">
          <div className="relative flex items-center justify-center">
            <span className="absolute w-12 h-12 rounded-full border om-anim-pulse" style={{ borderColor: c1 }} />
            <span className="w-6 h-6 rounded-lg border flex items-center justify-center text-[9px] font-mono font-bold" style={{ background: `${c1}30`, borderColor: c1, color: '#fff' }}>
              AI
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="h-2 w-24 rounded-full" style={{ background: `${c2}99` }} />
            <div className="h-2 w-16 rounded-full" style={{ background: `${c1}bb` }} />
            <div className="h-2 w-20 rounded-full bg-white/25" />
          </div>
        </div>
      )}

      {tpl.previewStyle === 'blue-beam' && (
        <div className="w-full h-full relative flex items-center justify-center overflow-hidden">
          <div
            className="absolute inset-y-0 w-16 blur-md om-anim-beam pointer-events-none"
            style={{ background: `linear-gradient(90deg, transparent, ${c1}, ${c2}, transparent)` }}
          />
          <div
            className="w-28 h-14 rounded-lg border flex items-center justify-center shadow-lg"
            style={{ background: 'rgba(10,14,24,0.82)', borderColor: `${c1}88` }}
          >
            <div className="w-16 h-1.5 rounded-full" style={{ background: c2, boxShadow: `0 0 12px ${c1}` }} />
          </div>
        </div>
      )}

      {tpl.previewStyle === 'kinetic-type' && (
        <div className="w-full h-full flex flex-col items-center justify-center px-4 text-center">
          <div className="text-base font-black tracking-tight om-anim-kinetic" style={{ color: c2 === c3 ? '#ffffff' : c2 }}>
            SHIP IN MOTION
          </div>
          <div className="mt-1 px-2 py-0.5 rounded-full text-[9px] font-mono font-semibold" style={{ background: c1, color: '#ffffff' }}>
            60FPS KINETIC
          </div>
        </div>
      )}

      {tpl.previewStyle === 'card-orbit' && (
        <div className="w-full h-full flex items-center justify-center">
          <div
            className="w-32 h-16 rounded-xl border p-2 flex flex-col justify-between om-anim-orbit shadow-xl"
            style={{
              background: `linear-gradient(135deg, ${c1}33, ${c2}22)`,
              borderColor: `${c1}88`,
            }}
          >
            <div className="flex items-center justify-between">
              <span className="w-4 h-2.5 rounded-sm" style={{ background: c1 }} />
              <span className="text-[8px] font-mono text-white/80">3D ORBIT</span>
            </div>
            <div className="h-1.5 w-20 rounded-full bg-white/50" />
          </div>
        </div>
      )}

      {tpl.previewStyle === 'data-flow' && (
        <div className="w-full h-full flex items-end justify-center gap-2 pb-4 px-6">
          {[38, 62, 48, 76, 58].map((h, idx) => (
            <div
              key={idx}
              className="w-4 rounded-t om-anim-bar"
              style={{
                height: `${h}%`,
                background: idx % 2 === 0 ? c1 : c2,
                animationDelay: `${idx * 160}ms`,
              }}
            />
          ))}
        </div>
      )}

      {/* Top-right live badge */}
      <div className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 border border-white/15 text-[9px] font-mono text-white/90">
        <Play className="w-2.5 h-2.5 fill-current" style={{ color: c1 }} />
        <span>{tpl.duration || '8s'}</span>
      </div>
    </div>
  );
}

export const AegisMotion: React.FC = () => {
  const [projects, setProjects] = useState<StudioProjectItem<OpenMotionProjectPayload>[]>(() => [createDefaultMotionProject()]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [projectsLoaded, setProjectsLoaded] = useState(false);

  const [payload, setPayload] = useState<OpenMotionProjectPayload>(() => createInitialOpenMotionPayload());
  const [undoStack, setUndoStack] = useState<OpenMotionProjectPayload[]>([]);
  const [redoStack, setRedoStack] = useState<OpenMotionProjectPayload[]>([]);

  const [leftTab, setLeftTab] = useState<LeftDockTabId>('compositions');
  const [rightTab, setRightTab] = useState<RightDockTabId>('design');
  const [activeTool, setActiveTool] = useState<NleToolId>('select');
  const [snapTimeline, setSnapTimeline] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>(['el-hero-title']);
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null);

  const [liveTime, setLiveTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showFrameNumbers, setShowFrameNumbers] = useState(false);
  const [recordingGesture, setRecordingGesture] = useState(false);

  const [promptInput, setPromptInput] = useState('');
  const [generatingScene, setGeneratingScene] = useState(false);
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [openDesignMdId, setOpenDesignMdId] = useState<string | null>(null);
  const [tplModelFilter, setTplModelFilter] = useState<string>('All');
  const [tplVideoTypeFilter, setTplVideoTypeFilter] = useState<'All' | MotionVideoType>('All');
  const [tplUseCaseFilter, setTplUseCaseFilter] = useState<'All' | MotionUseCase>('All');
  const [tplIndustryFilter, setTplIndustryFilter] = useState<'All' | MotionIndustry>('All');
  const [showExportModal, setShowExportModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);

  const rafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number | null>(null);

  const activeComp =
    payload.compositions.find((c) => c.id === payload.activeCompositionId) || payload.compositions[0];

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0];

  // Hydrate StudioProjects catalog on mount & safely migrate any legacy Hyperframes slide payload
  useEffect(() => {
    void loadStudioProjectCatalog<OpenMotionProjectPayload>('motion').then((loaded) => {
      if (loaded.length > 0) {
        const normalized = loaded.map((p) => {
          if (p.payload && p.payload.spec === 'openmotion/motion-package@0.2' && Array.isArray(p.payload.compositions)) {
            return p;
          }
          return { ...p, payload: createInitialOpenMotionPayload() };
        });
        setProjects(normalized);
        setActiveProjectId(normalized[0].id);
        setPayload(normalized[0].payload);
        setSelectedIds([normalized[0].payload.compositions[0]?.elements[1]?.id || normalized[0].payload.compositions[0]?.elements[0]?.id || '']);
      } else {
        const def = createDefaultMotionProject();
        setProjects([def]);
        setActiveProjectId(def.id);
      }
      setProjectsLoaded(true);
    });
  }, []);

  // Debounced persistence to Hono /api/studio/projects/motion
  useEffect(() => {
    if (!projectsLoaded || !activeProject) return;
    const timer = setTimeout(() => {
      const updated: StudioProjectItem<OpenMotionProjectPayload> = {
        ...activeProject,
        payload,
        updatedAt: new Date().toISOString(),
      };
      setProjects((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      void saveStudioProjectCatalog('motion', projects, updated);
    }, 650);
    return () => clearTimeout(timer);
  }, [payload, projectsLoaded]);

  // 60fps requestAnimationFrame playback clock
  useEffect(() => {
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastFrameTsRef.current = null;
      return;
    }
    const tick = (now: number) => {
      if (lastFrameTsRef.current === null) lastFrameTsRef.current = now;
      const dt = ((now - lastFrameTsRef.current) / 1000) * speed;
      lastFrameTsRef.current = now;
      setLiveTime((prev) => {
        const next = prev + dt;
        const limit = activeComp.outPoint || activeComp.duration;
        if (next >= limit) {
          if (loop) return activeComp.inPoint || 0;
          setPlaying(false);
          return limit;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, loop, activeComp.duration, activeComp.inPoint, activeComp.outPoint]);

  const commitPayload = useCallback((updater: (prev: OpenMotionProjectPayload) => OpenMotionProjectPayload, recordUndo = true) => {
    setPayload((prev) => {
      const next = updater(prev);
      if (recordUndo) {
        setUndoStack((u) => [...u.slice(-24), prev]);
        setRedoStack([]);
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prevU) => {
      if (prevU.length === 0) return prevU;
      const prev = prevU[prevU.length - 1];
      setRedoStack((r) => [...r, payload]);
      setPayload(prev);
      return prevU.slice(0, -1);
    });
  }, [payload]);

  const handleRedo = useCallback(() => {
    setRedoStack((prevR) => {
      if (prevR.length === 0) return prevR;
      const next = prevR[prevR.length - 1];
      setUndoStack((u) => [...u, payload]);
      setPayload(next);
      return prevR.slice(0, -1);
    });
  }, [payload]);

  const updateActiveComp = useCallback(
    (updater: (c: CompositionDocument) => CompositionDocument) => {
      commitPayload((prev) => ({
        ...prev,
        compositions: prev.compositions.map((c) => (c.id === activeComp.id ? updater(c) : c)),
      }));
    },
    [commitPayload, activeComp.id],
  );

  const updateElement = useCallback(
    (elId: string, updater: (el: TimelineElement) => TimelineElement) => {
      updateActiveComp((c) => ({
        ...c,
        elements: c.elements.map((e) => (e.id === elId ? updater(e) : e)),
      }));
    },
    [updateActiveComp],
  );

  const addKeyframeAtPlayhead = useCallback(
    (elId: string) => {
      const el = activeComp.elements.find((e) => e.id === elId);
      if (!el) return;
      const pct = Math.round(Math.max(0, Math.min(100, ((liveTime - el.start) / Math.max(0.1, el.duration)) * 100)));
      const newKf = {
        id: `kf-${Date.now().toString(36)}`,
        percentage: pct,
        properties: {
          x: el.transform.x,
          y: el.transform.y,
          scale: el.transform.scale,
          rotation: el.transform.rotation,
          opacity: el.transform.opacity,
        },
        ease: 'power2.out',
      };
      updateActiveComp((c) => {
        const existing = c.animations.find((a) => a.elementId === elId);
        if (existing) {
          return {
            ...c,
            animations: c.animations.map((a) =>
              a.id === existing.id
                ? {
                    ...a,
                    keyframes: [...a.keyframes.filter((k) => Math.abs(k.percentage - pct) > 2), newKf].sort((x, y) => x.percentage - y.percentage),
                  }
                : a,
            ),
          };
        }
        return {
          ...c,
          animations: [
            ...c.animations,
            {
              id: `anim-${Date.now().toString(36)}`,
              elementId: elId,
              label: 'Manual Keyframe Track',
              method: 'to',
              position: 0,
              duration: el.duration,
              ease: 'power2.out',
              properties: { ...newKf.properties },
              keyframes: [
                { id: `kf-init-${Date.now()}`, percentage: 0, properties: { ...newKf.properties }, ease: 'power2.out' },
                newKf,
              ],
            },
          ],
        };
      });
      setSelectedKeyframeId(newKf.id);
    },
    [activeComp.elements, liveTime, updateActiveComp],
  );

  // Studio keyboard shortcuts (Space, J/K/L, V, B, S, K, M, Ctrl+Z)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key.toLowerCase() === 'v') setActiveTool('select');
      else if (e.key.toLowerCase() === 'b') setActiveTool('blade');
      else if (e.key.toLowerCase() === 'm') setMuted((m) => !m);
      else if (e.key.toLowerCase() === 'r') setRecordingGesture((r) => !r);
      else if (e.key.toLowerCase() === 'k' && selectedIds[0]) addKeyframeAtPlayhead(selectedIds[0]);
      else if (e.key === 'ArrowLeft') setLiveTime((t) => Math.max(0, t - (e.shiftKey ? 10 : 1) / activeComp.fps));
      else if (e.key === 'ArrowRight') setLiveTime((t) => Math.min(activeComp.duration, t + (e.shiftKey ? 10 : 1) / activeComp.fps));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo, selectedIds, addKeyframeAtPlayhead, activeComp.fps, activeComp.duration]);

  const splitClipAt = (elId: string, splitSec: number) => {
    const el = activeComp.elements.find((e) => e.id === elId);
    if (!el || splitSec <= el.start + 0.15 || splitSec >= el.start + el.duration - 0.15) return;
    const firstDur = Number((splitSec - el.start).toFixed(2));
    const secondDur = Number((el.duration - firstDur).toFixed(2));
    const clone: TimelineElement = {
      ...el,
      id: `${el.id}_s_${Date.now().toString(36)}`,
      hfId: `hf_${Date.now().toString(36)}`,
      label: `${el.label} (Part 2)`,
      start: Number(splitSec.toFixed(2)),
      duration: secondDur,
      authoredTrack: el.authoredTrack + 0.1,
    };
    updateActiveComp((c) => ({
      ...c,
      elements: [...c.elements.map((x) => (x.id === elId ? { ...x, duration: firstDur } : x)), clone],
    }));
    setSelectedIds([clone.id]);
    setActiveTool('select');
  };

  const insertBlock = (spec: OpenMotionBlockSpec) => {
    const id = `el-${spec.id}-${Date.now().toString(36)}`;
    const nextTrack = activeComp.elements.filter((e) => e.role !== 'audio').length;
    const el = createBaseElement({
      id,
      role: 'block',
      tag: 'block',
      label: `V${nextTrack + 1} · ${spec.title}`,
      blockType: spec.id,
      blockParams: { ...spec.defaultParams },
      start: Number(liveTime.toFixed(2)),
      duration: spec.duration,
      track: nextTrack,
      authoredTrack: nextTrack,
      zIndex: 20 + nextTrack,
      transform: {
        x: Math.round((activeComp.width - spec.width) / 2),
        y: Math.round((activeComp.height - spec.height) / 2),
        z: 0,
        width: spec.width,
        height: spec.height,
        scale: 1,
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        perspective: 1100,
        opacity: 1,
        anchorX: 0.5,
        anchorY: 0.5,
      },
    });
    updateActiveComp((c) => ({ ...c, elements: [...c.elements, el] }));
    setSelectedIds([el.id]);
  };

  const generateMotionWithAi = async (overridePrompt?: string) => {
    const clean = (overridePrompt ?? promptInput).trim();
    if (!clean) return;
    setGeneratingScene(true);
    try {
      const res = await fetch('/api/aegis-suite/studio/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'motion',
          prompt: `Return crisp motion copy for a headline and subline matching: ${clean}`,
        }),
      })
        .then((r) => r.json())
        .catch(() => ({}));
      const replyLines = String(res?.reply || clean).split('\n').map((s) => s.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean);
      const id = `el-ai-${Date.now().toString(36)}`;
      updateActiveComp((c) => {
        const nextTrack = c.elements.filter((e) => e.role !== 'audio').length;
        const newTextEl = createBaseElement({
          id,
          role: 'text',
          tag: 'h1',
          label: `T${nextTrack + 1} · AI Headline`,
          text: replyLines[0] || clean,
          start: Number(liveTime.toFixed(2)),
          duration: 4.5,
          track: nextTrack,
          authoredTrack: nextTrack,
          zIndex: 35,
          transform: { x: 160, y: 180, z: 0, width: 1200, height: 180, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        });
        const newAnim: GsapAnimation = {
          id: `anim-ai-${Date.now().toString(36)}`,
          elementId: id,
          label: 'AI Spring Reveal',
          method: 'fromTo',
          position: 0,
          duration: 1.6,
          ease: 'spring(0.32)',
          fromProperties: { y: 260, opacity: 0, scale: 0.92 },
          properties: { y: 180, opacity: 1, scale: 1 },
          keyframes: [
            { id: `k1-${Date.now()}`, percentage: 0, properties: { y: 260, opacity: 0, scale: 0.92 }, ease: 'spring(0.32)' },
            { id: `k2-${Date.now()}`, percentage: 100, properties: { y: 180, opacity: 1, scale: 1 }, ease: 'power3.out' },
          ],
        };
        return { ...c, elements: [...c.elements, newTextEl], animations: [...c.animations, newAnim] };
      });
      setSelectedIds([id]);
      setPromptInput('');
    } finally {
      setGeneratingScene(false);
    }
  };

  const captureFramePng = () => {
    const cnv = document.createElement('canvas');
    cnv.width = activeComp.width;
    cnv.height = activeComp.height;
    const ctx = cnv.getContext('2d');
    if (!ctx) return;
    paintCompositionFrameToCanvas(ctx, activeComp, liveTime, 1, 1);
    cnv.toBlob((blob) => {
      if (!blob) return;
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `${activeComp.name.toLowerCase().replace(/\s+/g, '-')}-${liveTime.toFixed(2)}s.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    }, 'image/png');
  };

  const selectedElement = activeComp.elements.find((e) => e.id === selectedIds[0]) || null;

  return (
    <div
      data-motion-ui="true"
      data-motion-studio="true"
      data-theme={payload.theme}
      className="h-full flex flex-col min-h-0 overflow-hidden"
      style={{ background: 'var(--motion-shell)', color: 'var(--motion-text)', fontFamily: 'var(--motion-font-sans)' }}
    >
      {/* Persistent Multi-Project Switcher */}
      {activeProject && (
        <StudioProjectBar
          studio="motion"
          projects={projects}
          activeProject={activeProject}
          onSelectProject={(id) => {
            const found = projects.find((p) => p.id === id);
            if (found) {
              setActiveProjectId(found.id);
              setPayload(found.payload);
              setLiveTime(0);
            }
          }}
          onCreateProject={(opts: {
            name: string;
            linkMode: StudioLinkMode;
            linkedThreadId?: string;
            linkedThreadLabel?: string;
            linkedBotId?: string;
            linkedBotName?: string;
          }) => {
            const now = new Date().toISOString();
            const fresh: StudioProjectItem<OpenMotionProjectPayload> = {
              id: createProjectId('motion'),
              studio: 'motion',
              name: opts.name,
              linkMode: opts.linkMode,
              linkedThreadId: opts.linkedThreadId,
              linkedThreadLabel: opts.linkedThreadLabel,
              linkedBotId: opts.linkedBotId,
              linkedBotName: opts.linkedBotName,
              payload: createInitialOpenMotionPayload(),
              createdAt: now,
              updatedAt: now,
            };
            const next = [fresh, ...projects];
            setProjects(next);
            setActiveProjectId(fresh.id);
            setPayload(fresh.payload);
            void saveStudioProjectCatalog('motion', next, fresh);
          }}
          onUpdateProjectMeta={(meta) => {
            const next = projects.map((p) => (p.id === activeProject.id ? { ...p, ...meta, updatedAt: new Date().toISOString() } : p));
            setProjects(next);
            const updated = next.find((p) => p.id === activeProject.id);
            if (updated) void saveStudioProjectCatalog('motion', next, updated);
          }}
          onDeleteProject={(id) => {
            const rem = projects.filter((p) => p.id !== id);
            const next = rem.length ? rem : [createDefaultMotionProject()];
            setProjects(next);
            setActiveProjectId(next[0].id);
            setPayload(next[0].payload);
            void removeStudioProjectRemote('motion', id);
          }}
        />
      )}

      {/* Aegis Motion 40px StudioHeader */}
      <header className="h-10 px-3 border-b flex items-center justify-between gap-3 shrink-0" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)' }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-bold text-[13px] tracking-tight" style={{ color: 'var(--motion-strong)' }}>
            <span className="w-2.5 h-2.5 rounded-sm bg-[#d96b52]" />
            Aegis Motion
          </span>
          <span className="text-[11px] truncate" style={{ color: 'var(--motion-dim)' }}>
            / {activeComp.name}
          </span>
        </div>

        {/* AI Motion Composer Prompt Pill */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void generateMotionWithAi();
          }}
          className="flex-1 max-w-md flex items-center gap-1.5"
        >
          <input
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="AI Composer: add animated title, kinetic KPI, or chart…"
            className="om-ctrl flex-1 h-7 text-[11px]"
          />
          <button
            type="submit"
            disabled={generatingScene}
            className="h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1"
            style={{ background: 'var(--motion-raised)', color: 'var(--motion-accent)' }}
          >
            {generatingScene ? <Loader2 className="w-3 h-3 animate-spin" /> : <Layers className="w-3 h-3" />}
            <span>Generate</span>
          </button>
        </form>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowTemplatesModal(true)}
            className="h-7 px-2.5 rounded-md border text-[11px]"
            style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-muted)' }}
          >
            Templates
          </button>
          <button
            type="button"
            onClick={() => commitPayload((p) => ({ ...p, theme: p.theme === 'dark' ? 'paper' : 'dark' }), false)}
            className="p-1.5 rounded-md border"
            style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-muted)' }}
            title="Toggle Dark Studio / Light Paper theme"
          >
            {payload.theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowShortcutsModal(true)}
            className="p-1.5 rounded-md border"
            style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-muted)' }}
            title="Keyboard shortcuts"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="h-7 px-3 rounded-md text-[11px] font-bold inline-flex items-center gap-1.5"
            style={{ background: 'var(--motion-accent)', color: '#ffffff' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </header>

      {/* Aegis Motion 3-Column + Bottom NLE Dock Grid (6px visual gutters) */}
      <div className="flex-1 flex flex-col gap-[6px] p-[6px] min-h-0 overflow-hidden">
        <div className="flex-1 flex gap-[6px] min-h-0 overflow-hidden">
          <LeftDockPanels
            activeTab={leftTab}
            onSelectTab={setLeftTab}
            compositions={payload.compositions}
            activeComp={activeComp}
            assets={payload.assets}
            liveTime={liveTime}
            selectedElement={selectedElement}
            onSelectComp={(id) => {
              commitPayload((p) => ({ ...p, activeCompositionId: id }), false);
              setLiveTime(0);
            }}
            onAddComp={() => {
              const id = `comp-${Date.now().toString(36)}`;
              const created: CompositionDocument = {
                ...OPENMOTION_TEMPLATES[0].build()[0],
                id,
                name: `Scene ${payload.compositions.length + 1}`,
                elements: [
                  createBaseElement({
                    id: `el-${Date.now()}`,
                    role: 'text',
                    tag: 'h1',
                    label: 'T1 · Scene Title',
                    text: `Scene ${payload.compositions.length + 1}`,
                    start: 0,
                    duration: 5,
                    track: 0,
                  }),
                ],
                animations: [],
              };
              commitPayload((p) => ({ ...p, activeCompositionId: id, compositions: [...p.compositions, created] }));
            }}
            onUpdateComp={updateActiveComp}
            onInsertBlock={insertBlock}
            onInsertAsset={(ast) => {
              const id = `el-ast-${Date.now().toString(36)}`;
              const nt = activeComp.elements.length;
              const newEl = createBaseElement({
                id,
                role: ast.kind === 'audio' ? 'audio' : 'image',
                tag: ast.kind === 'audio' ? 'audio' : 'img',
                label: `${ast.kind === 'audio' ? 'A' : 'V'}${nt + 1} · ${ast.name}`,
                src: ast.url,
                start: Number(liveTime.toFixed(2)),
                duration: ast.duration || 5,
                track: nt,
                authoredTrack: nt,
                transform: { x: 480, y: 240, z: 0, width: 520, height: 520, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
              });
              updateActiveComp((c) => ({ ...c, elements: [...c.elements, newEl] }));
              setSelectedIds([id]);
            }}
            onUploadAsset={(file) => {
              const url = URL.createObjectURL(file);
              const kind: MediaAssetItem['kind'] = file.type.startsWith('audio')
                ? 'audio'
                : file.type.startsWith('video')
                  ? 'video'
                  : 'image';
              commitPayload((p) => ({
                ...p,
                assets: [{ id: `ast-${Date.now()}`, kind, name: file.name, url }, ...p.assets],
              }));
            }}
            onGenerateAiAsset={async (prompt) => {
              const res = await fetch('/api/visual/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, format: 'svg' }),
              })
                .then((r) => r.json())
                .catch(() => ({}));
              const svgText = String(res?.svg || `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" rx="32" fill="#14161c"/><text x="48" y="256" fill="#d96b52" font-family="sans-serif" font-size="36">${prompt.slice(0, 28)}</text></svg>`);
              const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
              commitPayload((p) => ({
                ...p,
                assets: [{ id: `ast-ai-${Date.now()}`, kind: 'image', name: prompt.slice(0, 24), url: dataUrl }, ...p.assets],
              }));
            }}
            onOpenTemplates={() => setShowTemplatesModal(true)}
          />

          <PreviewStagePane
            comp={activeComp}
            liveTime={liveTime}
            playing={playing}
            loop={loop}
            muted={muted}
            speed={speed}
            selectedIds={selectedIds}
            recordingGesture={recordingGesture}
            showFrameNumbers={showFrameNumbers}
            onToggleFrameNumbers={() => setShowFrameNumbers((v) => !v)}
            onSeek={(t) => setLiveTime(Math.max(0, Math.min(activeComp.duration, t)))}
            onTogglePlay={() => setPlaying((p) => !p)}
            onToggleLoop={() => setLoop((l) => !l)}
            onToggleMuted={() => setMuted((m) => !m)}
            onChangeSpeed={setSpeed}
            onSetInOut={(w) =>
              updateActiveComp((c) => (w === 'in' ? { ...c, inPoint: Math.min(liveTime, c.outPoint - 0.2) } : { ...c, outPoint: Math.max(liveTime, c.inPoint + 0.2) }))
            }
            onSelectElements={setSelectedIds}
            onUpdateElement={updateElement}
            onUpdateArcPoint={(elId, ptIdx, x, y) =>
              updateActiveComp((c) => ({
                ...c,
                animations: c.animations.map((a) =>
                  a.elementId === elId && a.arcPath
                    ? { ...a, arcPath: { ...a.arcPath, points: a.arcPath.points.map((pt, idx) => (idx === ptIdx ? { ...pt, x, y } : pt)) } }
                    : a,
                ),
              }))
            }
            onAddArcPoint={(elId, x, y) =>
              updateActiveComp((c) => ({
                ...c,
                animations: c.animations.map((a) =>
                  a.elementId === elId && a.arcPath
                    ? { ...a, arcPath: { ...a.arcPath, points: [...a.arcPath.points, { x, y }] } }
                    : a,
                ),
              }))
            }
            onContextAction={(elId, act) => {
              const el = activeComp.elements.find((e) => e.id === elId);
              if (!el) return;
              if (act === 'delete') {
                updateActiveComp((c) => ({ ...c, elements: c.elements.filter((e) => e.id !== elId) }));
                setSelectedIds([]);
              } else if (act === 'duplicate') {
                const cp: TimelineElement = { ...el, id: `${el.id}_dup_${Date.now().toString(36)}`, label: `${el.label} Copy`, transform: { ...el.transform, x: el.transform.x + 36, y: el.transform.y + 36 } };
                updateActiveComp((c) => ({ ...c, elements: [...c.elements, cp] }));
                setSelectedIds([cp.id]);
              } else if (act === 'front') {
                const maxZ = Math.max(10, ...activeComp.elements.map((e) => e.zIndex));
                updateElement(elId, (prev) => ({ ...prev, zIndex: maxZ + 1 }));
              } else if (act === 'back') {
                const minZ = Math.min(10, ...activeComp.elements.map((e) => e.zIndex));
                updateElement(elId, (prev) => ({ ...prev, zIndex: Math.max(1, minZ - 1) }));
              } else if (act === 'ask_ai') {
                setRightTab('design');
              }
            }}
            onToggleRecording={() => setRecordingGesture((r) => !r)}
            onJumpComposition={(targetId) => commitPayload((p) => ({ ...p, activeCompositionId: targetId }), false)}
            onCaptureFramePng={captureFramePng}
          />

          <RightDockPanels
            activeTab={rightTab}
            onSelectTab={setRightTab}
            comp={activeComp}
            compositions={payload.compositions}
            payload={payload}
            liveTime={liveTime}
            selectedElement={selectedElement}
            selectedKeyframeId={selectedKeyframeId}
            onSelectElements={setSelectedIds}
            onUpdateComp={updateActiveComp}
            onUpdateElement={updateElement}
            onToggleKeyframeForProp={addKeyframeAtPlayhead}
            onAddTween={(elId, preset) => {
              const el = activeComp.elements.find((e) => e.id === elId);
              if (!el) return;
              const newAnim: GsapAnimation =
                preset === 'arc-path'
                  ? {
                      id: `anim-${Date.now().toString(36)}`,
                      elementId: elId,
                      label: 'Arc Path',
                      method: 'to',
                      position: 0,
                      duration: el.duration,
                      ease: 'sine.inOut',
                      properties: {},
                      keyframes: [
                        { id: `kf-a1-${Date.now()}`, percentage: 0, properties: { x: el.transform.x, y: el.transform.y }, ease: 'sine.inOut' },
                        { id: `kf-a2-${Date.now()}`, percentage: 100, properties: { x: el.transform.x + 280, y: el.transform.y }, ease: 'sine.inOut' },
                      ],
                      arcPath: {
                        enabled: true,
                        curviness: 1.25,
                        autoRotate: false,
                        points: [
                          { x: el.transform.x, y: el.transform.y },
                          { x: el.transform.x + 160, y: Math.max(40, el.transform.y - 140) },
                          { x: el.transform.x + 340, y: el.transform.y + 40 },
                        ],
                      },
                    }
                  : {
                      id: `anim-${Date.now().toString(36)}`,
                      elementId: elId,
                      label: preset === 'pop' ? 'Spring Pop' : 'Fade Up',
                      method: 'fromTo',
                      position: 0,
                      duration: 1.4,
                      ease: preset === 'pop' ? 'spring(0.32)' : 'power3.out',
                      fromProperties: preset === 'pop' ? { scale: 0.72, opacity: 0 } : { y: el.transform.y + 70, opacity: 0 },
                      properties: preset === 'pop' ? { scale: 1, opacity: 1 } : { y: el.transform.y, opacity: 1 },
                      keyframes: [
                        { id: `kf-p1-${Date.now()}`, percentage: 0, properties: preset === 'pop' ? { scale: 0.72, opacity: 0 } : { y: el.transform.y + 70, opacity: 0 }, ease: preset === 'pop' ? 'spring(0.32)' : 'power3.out' },
                        { id: `kf-p2-${Date.now()}`, percentage: 100, properties: preset === 'pop' ? { scale: 1, opacity: 1 } : { y: el.transform.y, opacity: 1 }, ease: 'power2.out' },
                      ],
                    };
              updateActiveComp((c) => ({ ...c, animations: [...c.animations, newAnim] }));
            }}
            onUpdateTween={(animId, updater) =>
              updateActiveComp((c) => ({ ...c, animations: c.animations.map((a) => (a.id === animId ? updater(a) : a)) }))
            }
            onImportPackage={(pkg) => commitPayload(() => pkg)}
            onAddRenderJob={(job: RenderJobItem) => commitPayload((p) => ({ ...p, renders: [job, ...p.renders].slice(0, 12) }), false)}
            onAskAiOnElement={async (el, instruction) => {
              const res = await fetch('/api/aegis-suite/studio/ai', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ module: 'motion', prompt: `For element "${el.label}" (${el.text || ''}), apply: ${instruction}` }),
              })
                .then((r) => r.json())
                .catch(() => ({}));
              if (/spin|rotat/i.test(instruction)) {
                updateElement(el.id, (x) => ({ ...x, transform: { ...x.transform, rotation: x.transform.rotation + 15 } }));
              } else if (res?.reply && el.role === 'text') {
                const firstLine = String(res.reply).split('\n')[0].replace(/^[•\-*]\s*/, '').trim();
                if (firstLine) updateElement(el.id, (x) => ({ ...x, text: firstLine.slice(0, 80) }));
              }
            }}
          />
        </div>

        {/* Bottom NLE Multi-Track Timeline Dock */}
        <TimelineDockPane
          comp={activeComp}
          liveTime={liveTime}
          selectedIds={selectedIds}
          selectedKeyframeId={selectedKeyframeId}
          activeTool={activeTool}
          snapTimeline={snapTimeline}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onChangeTool={setActiveTool}
          onToggleSnapTimeline={() => setSnapTimeline((v) => !v)}
          onSeek={(t) => setLiveTime(Math.max(0, Math.min(activeComp.duration, t)))}
          onSelectElements={setSelectedIds}
          onSelectKeyframe={setSelectedKeyframeId}
          onUpdateElement={updateElement}
          onSplitClipAt={splitClipAt}
          onTrimClipEdge={(elId, edge, t) => {
            const el = activeComp.elements.find((e) => e.id === elId);
            if (!el) return;
            if (edge === 'left' && t > el.start && t < el.start + el.duration - 0.2) {
              updateElement(elId, (x) => ({ ...x, start: Number(t.toFixed(2)), duration: Number((x.duration - (t - x.start)).toFixed(2)) }));
            } else if (edge === 'right' && t > el.start + 0.2) {
              updateElement(elId, (x) => ({ ...x, duration: Number((t - x.start).toFixed(2)) }));
            }
          }}
          onAddKeyframeAtPlayhead={addKeyframeAtPlayhead}
          onMoveKeyframe={(elId, animId, kfId, nextPct) =>
            updateActiveComp((c) => ({
              ...c,
              animations: c.animations.map((a) =>
                a.id === animId && a.elementId === elId
                  ? { ...a, keyframes: a.keyframes.map((k) => (k.id === kfId ? { ...k, percentage: nextPct } : k)).sort((x, y) => x.percentage - y.percentage) }
                  : a,
              ),
            }))
          }
          onAddBeatAtPlayhead={() =>
            updateActiveComp((c) => ({
              ...c,
              beats: [...c.beats, { id: `b-${Date.now()}`, time: Number(liveTime.toFixed(2)), strength: 0.9 }],
            }))
          }
          onDeleteElement={(elId) => {
            updateActiveComp((c) => ({ ...c, elements: c.elements.filter((e) => e.id !== elId) }));
            setSelectedIds((prev) => prev.filter((id) => id !== elId));
          }}
        />
      </div>

      {/* Aegis Motion Template Gallery Modal */}
      {showTemplatesModal && (() => {
        const allModels = Array.from(new Set(OPENMOTION_TEMPLATES.flatMap((t) => t.creationModels)));
        const filteredTemplates = OPENMOTION_TEMPLATES.filter((tpl) => {
          if (tplModelFilter !== 'All' && !tpl.creationModels.includes(tplModelFilter)) return false;
          if (tplVideoTypeFilter !== 'All' && tpl.videoType !== tplVideoTypeFilter) return false;
          if (tplUseCaseFilter !== 'All' && tpl.useCase !== tplUseCaseFilter) return false;
          if (tplIndustryFilter !== 'All' && tpl.industry !== tplIndustryFilter) return false;
          return true;
        });
        const hasActiveFilters =
          tplModelFilter !== 'All' ||
          tplVideoTypeFilter !== 'All' ||
          tplUseCaseFilter !== 'All' ||
          tplIndustryFilter !== 'All';

        return (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setShowTemplatesModal(false)}>
            <div className="w-full max-w-4xl max-h-[86vh] flex flex-col rounded-2xl border p-5 space-y-4 shadow-2xl" style={{ background: 'var(--motion-panel)', borderColor: 'var(--motion-border)' }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between shrink-0">
                <div>
                  <div className="font-bold text-sm" style={{ color: 'var(--motion-strong)' }}>Aegis Motion Template Library</div>
                  <div className="text-[11px]" style={{ color: 'var(--motion-dim)' }}>
                    Filter by creation model, video type, use case, or industry — then load or Remix (Codeless) directly.
                  </div>
                </div>
                <button type="button" onClick={() => setShowTemplatesModal(false)} className="p-1 rounded hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Filter Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--motion-dim)' }}>
                  <span>Model</span>
                  <select
                    value={tplModelFilter}
                    onChange={(e) => setTplModelFilter(e.target.value)}
                    className="om-ctrl h-7 text-[11px]"
                  >
                    <option value="All">All Models</option>
                    {allModels.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--motion-dim)' }}>
                  <span>Video Type</span>
                  <select
                    value={tplVideoTypeFilter}
                    onChange={(e) => setTplVideoTypeFilter(e.target.value as 'All' | MotionVideoType)}
                    className="om-ctrl h-7 text-[11px]"
                  >
                    <option value="All">All Types</option>
                    <option value="3D Animation">3D Animation</option>
                    <option value="Text Animation">Text Animation</option>
                    <option value="UI Animation">UI Animation</option>
                    <option value="Graphic Animation">Graphic Animation</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--motion-dim)' }}>
                  <span>Use Case</span>
                  <select
                    value={tplUseCaseFilter}
                    onChange={(e) => setTplUseCaseFilter(e.target.value as 'All' | MotionUseCase)}
                    className="om-ctrl h-7 text-[11px]"
                  >
                    <option value="All">All Use Cases</option>
                    <option value="Product Launch">Product Launch</option>
                    <option value="Feature Reveal">Feature Reveal</option>
                    <option value="SaaS Promo">SaaS Promo</option>
                    <option value="UI Walkthrough">UI Walkthrough</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--motion-dim)' }}>
                  <span>Industry</span>
                  <select
                    value={tplIndustryFilter}
                    onChange={(e) => setTplIndustryFilter(e.target.value as 'All' | MotionIndustry)}
                    className="om-ctrl h-7 text-[11px]"
                  >
                    <option value="All">All Industries</option>
                    <option value="AI & DevTools">AI & DevTools</option>
                    <option value="Fintech">Fintech</option>
                    <option value="Hardware">Hardware</option>
                    <option value="SaaS">SaaS</option>
                  </select>
                </label>
              </div>

              {hasActiveFilters && (
                <div className="flex items-center justify-between text-[11px] shrink-0" style={{ color: 'var(--motion-dim)' }}>
                  <span>Showing {filteredTemplates.length} of {OPENMOTION_TEMPLATES.length} templates</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTplModelFilter('All');
                      setTplVideoTypeFilter('All');
                      setTplUseCaseFilter('All');
                      setTplIndustryFilter('All');
                    }}
                    className="text-[11px] underline hover:opacity-80"
                    style={{ color: 'var(--motion-chrome-accent)' }}
                  >
                    Reset filters
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto pr-1">
                {filteredTemplates.length === 0 ? (
                  <div className="col-span-full py-10 text-center text-xs" style={{ color: 'var(--motion-dim)' }}>
                    No templates match the selected filters.
                  </div>
                ) : (
                  filteredTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="p-3.5 rounded-xl border text-left space-y-2.5 flex flex-col justify-between transition-colors hover:border-[#d96b52]"
                      style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}
                    >
                      <div className="space-y-2">
                        <TemplateMotionPreview tpl={tpl} />

                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-xs" style={{ color: 'var(--motion-strong)' }}>{tpl.title}</div>
                            <div className="text-[10px]" style={{ color: 'var(--motion-dim)' }}>{tpl.brandStyle}</div>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0" style={{ background: 'var(--motion-raised)', color: 'var(--motion-accent)' }}>
                            {tpl.dimensions}
                          </span>
                        </div>

                        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--motion-muted)' }}>{tpl.description}</p>

                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--motion-raised)', color: 'var(--motion-text)' }}>{tpl.useCase}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--motion-raised)', color: 'var(--motion-text)' }}>{tpl.videoType}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--motion-raised)', color: 'var(--motion-text)' }}>{tpl.industry}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {tpl.creationModels.map((model) => {
                            const isDeepSeek = model === 'DeepSeek V4.1 Flash';
                            return (
                              <span
                                key={model}
                                className="text-[9.5px] font-mono px-1.5 py-0.5 rounded border"
                                style={{
                                  borderColor: isDeepSeek ? 'rgba(56, 189, 248, 0.45)' : 'var(--motion-border-subtle)',
                                  background: isDeepSeek ? 'rgba(56, 189, 248, 0.12)' : 'transparent',
                                  color: isDeepSeek ? '#38bdf8' : 'var(--motion-dim)',
                                }}
                              >
                                {model}
                              </span>
                            );
                          })}
                        </div>

                        <div className="p-2 rounded-lg border text-[10.5px] leading-snug" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-dim)' }}>
                          <span className="font-semibold mr-1" style={{ color: 'var(--motion-chrome-accent)' }}>Remix Prompt:</span>
                          {tpl.remixPrompt}
                        </div>
                      </div>

                      {openDesignMdId === tpl.id && (
                        <pre
                          className="p-2.5 rounded-lg border text-[10px] font-mono leading-relaxed whitespace-pre-wrap overflow-x-auto"
                          style={{
                            background: 'var(--motion-bg)',
                            borderColor: 'var(--motion-chrome-accent)',
                            color: 'var(--motion-text)',
                          }}
                        >
                          {tpl.designMd}
                        </pre>
                      )}

                      <div className="flex items-center gap-1.5 pt-1">
                        <div className="flex items-center gap-1 mr-auto">
                          {tpl.palette.map((c) => (
                            <span key={c} className="w-3.5 h-3.5 rounded-full border border-white/20" style={{ background: c }} />
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setOpenDesignMdId((prev) => (prev === tpl.id ? null : tpl.id))}
                          className="h-7 px-2 rounded-md border text-[10.5px] font-mono inline-flex items-center gap-1 hover:bg-white/5"
                          style={{
                            borderColor: openDesignMdId === tpl.id ? 'var(--motion-chrome-accent)' : 'var(--motion-border)',
                            color: openDesignMdId === tpl.id ? 'var(--motion-chrome-accent)' : 'var(--motion-muted)',
                          }}
                          title="Toggle Design.md motion specification"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Design.md</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const comps = tpl.build();
                            commitPayload((p) => ({ ...p, activeCompositionId: comps[0].id, compositions: comps }));
                            setSelectedIds([comps[0].elements[0]?.id || '']);
                            setLiveTime(0);
                            setShowTemplatesModal(false);
                          }}
                          className="h-7 px-2.5 rounded-md border text-[11px] font-medium hover:bg-white/5"
                          style={{ borderColor: 'var(--motion-border)', color: 'var(--motion-text)' }}
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const comps = tpl.build();
                            commitPayload((p) => ({ ...p, activeCompositionId: comps[0].id, compositions: comps }));
                            setSelectedIds([comps[0].elements[0]?.id || '']);
                            setLiveTime(0);
                            setPromptInput(tpl.remixPrompt);
                            setShowTemplatesModal(false);
                            void generateMotionWithAi(tpl.remixPrompt);
                          }}
                          className="h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1"
                          style={{ background: 'var(--motion-accent)', color: '#ffffff' }}
                        >
                          <Wand2 className="w-3 h-3" />
                          <span>Remix (Codeless)</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Export Dialog Popover */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setShowExportModal(false)}>
          <div className="w-full max-w-md rounded-2xl border p-4 shadow-2xl" style={{ background: 'var(--motion-panel)', borderColor: 'var(--motion-border)' }} onClick={(e) => e.stopPropagation()}>
            <MotionExporterPanel
              comp={activeComp}
              payload={payload}
              onImportPackage={(pkg) => {
                commitPayload(() => pkg);
                setShowExportModal(false);
              }}
              onAddRenderJob={(job) => commitPayload((p) => ({ ...p, renders: [job, ...p.renders].slice(0, 12) }), false)}
              onClose={() => setShowExportModal(false)}
            />
          </div>
        </div>
      )}

      {/* Shortcuts Drawer */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setShowShortcutsModal(false)}>
          <div className="w-full max-w-sm rounded-2xl border p-4 space-y-2.5 text-xs shadow-2xl" style={{ background: 'var(--motion-panel)', borderColor: 'var(--motion-border)' }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between font-bold">
              <span>Aegis Motion Studio Shortcuts</span>
              <button type="button" onClick={() => setShowShortcutsModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {[
              ['Space', 'Play / Pause Composition'],
              ['V / B', 'Select / Razor Blade Split Tool'],
              ['K', 'Add Keyframe at Playhead'],
              ['R', 'Toggle Live Pointer Gesture Recording'],
              ['M', 'Mute / Unmute Audio'],
              ['← / →', 'Step ±1 Frame (Shift: ±10f)'],
              ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo Edit'],
            ].map(([k, d]) => (
              <div key={k} className="flex justify-between py-1 border-b" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                <span className="font-mono text-[#d96b52]">{k}</span>
                <span style={{ color: 'var(--motion-muted)' }}>{d}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
