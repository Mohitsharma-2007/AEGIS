import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Grid3X3,
  Layers,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Ruler,
  Shield,
  Command,
  Spline,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CAPTION_PRESETS } from './motionTemplates.js';
import { evaluateLayerAtTime } from './gsapEngine.js';
import { MotionBlockRenderer } from './MotionBlocksRenderer.js';
import type { CompositionDocument, TimelineElement } from './motionTypes.js';

interface PreviewStagePaneProps {
  comp: CompositionDocument;
  liveTime: number;
  playing: boolean;
  loop: boolean;
  muted: boolean;
  speed: number;
  selectedIds: string[];
  recordingGesture: boolean;
  showFrameNumbers: boolean;
  onToggleFrameNumbers: () => void;
  onSeek: (t: number) => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onToggleMuted: () => void;
  onChangeSpeed: (s: number) => void;
  onSetInOut: (which: 'in' | 'out') => void;
  onSelectElements: (ids: string[]) => void;
  onUpdateElement: (elId: string, updater: (el: TimelineElement) => TimelineElement, commit?: boolean) => void;
  onUpdateArcPoint: (elId: string, ptIdx: number, x: number, y: number) => void;
  onAddArcPoint: (elId: string, x: number, y: number) => void;
  onContextAction: (elId: string, action: 'front' | 'back' | 'duplicate' | 'delete' | 'ask_ai') => void;
  onToggleRecording: () => void;
  onJumpComposition: (targetCompId: string) => void;
  onCaptureFramePng: () => void;
}

export function fmtTimecode(sec: number, fps: number, asFrames: boolean): string {
  const safe = Math.max(0, sec);
  if (asFrames) return `${Math.round(safe * fps)}f`;
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const f = Math.floor((safe % 1) * fps);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

export const PreviewStagePane: React.FC<PreviewStagePaneProps> = ({
  comp,
  liveTime,
  playing,
  loop,
  muted,
  speed,
  selectedIds,
  recordingGesture,
  showFrameNumbers,
  onToggleFrameNumbers,
  onSeek,
  onTogglePlay,
  onToggleLoop,
  onToggleMuted,
  onChangeSpeed,
  onSetInOut,
  onSelectElements,
  onUpdateElement,
  onUpdateArcPoint,
  onAddArcPoint,
  onContextAction,
  onToggleRecording,
  onJumpComposition,
  onCaptureFramePng,
}) => {
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const [zoomScale, setZoomScale] = useState<'fit' | number>('fit');
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [showRulers, setShowRulers] = useState(false);
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showMotionPath, setShowMotionPath] = useState(true);
  const [armAddWaypoint, setArmAddWaypoint] = useState(false);
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ elId: string; x: number; y: number } | null>(null);
  const [snapLines, setSnapLines] = useState<{ x?: number; y?: number }>({});

  const dragOpRef = useRef<{
    kind: 'move' | 'resize' | 'rotate' | 'pan' | 'waypoint';
    elId?: string;
    ptIdx?: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origRot: number;
  } | null>(null);

  const fitScale = useMemo(() => {
    const base = comp.width > comp.height ? 0.34 : 0.24;
    return zoomScale === 'fit' ? base : zoomScale;
  }, [comp.width, comp.height, zoomScale]);

  const activeCaption = useMemo(() => {
    if (!comp.captions.enabled) return null;
    return comp.captions.cues.find((c) => liveTime >= c.start && liveTime <= c.end) || null;
  }, [comp.captions, liveTime]);

  const captionPreset = CAPTION_PRESETS.find((p) => p.id === comp.captions.preset) || CAPTION_PRESETS[0];

  const sortedElements = useMemo(
    () => [...comp.elements].filter((e) => e.role !== 'audio').sort((a, b) => a.zIndex - b.zIndex),
    [comp.elements],
  );

  const primarySelectedId = selectedIds[0] || null;
  const primaryAnimWithPath = useMemo(() => {
    if (!primarySelectedId) return null;
    return comp.animations.find((a) => a.elementId === primarySelectedId && a.arcPath?.enabled) || null;
  }, [comp.animations, primarySelectedId]);

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const op = dragOpRef.current;
    if (!op) {
      // Live Gesture Capture when recordingGesture is armed
      if (recordingGesture && primarySelectedId && e.buttons === 1) {
        const rect = e.currentTarget.getBoundingClientRect();
        const cx = ((e.clientX - rect.left) / rect.width) * comp.width;
        const cy = ((e.clientY - rect.top) / rect.height) * comp.height;
        onUpdateElement(
          primarySelectedId,
          (el) => ({
            ...el,
            transform: { ...el.transform, x: Math.round(cx - el.transform.width / 2), y: Math.round(cy - el.transform.height / 2) },
          }),
          false,
        );
      }
      return;
    }

    const dx = (e.clientX - op.startClientX) / fitScale;
    const dy = (e.clientY - op.startClientY) / fitScale;

    if (op.kind === 'pan') {
      setPanOffset({ x: op.origX + (e.clientX - op.startClientX), y: op.origY + (e.clientY - op.startClientY) });
      return;
    }

    if (op.kind === 'waypoint' && op.elId !== undefined && op.ptIdx !== undefined) {
      onUpdateArcPoint(op.elId, op.ptIdx, Math.round(op.origX + dx), Math.round(op.origY + dy));
      return;
    }

    if (!op.elId) return;

    if (op.kind === 'move') {
      let nx = Math.round(op.origX + dx);
      let ny = Math.round(op.origY + dy);
      const nextSnap: { x?: number; y?: number } = {};
      if (snapEnabled) {
        const centerX = nx + op.origW / 2;
        const centerY = ny + op.origH / 2;
        if (Math.abs(centerX - comp.width / 2) < 18) {
          nx = Math.round(comp.width / 2 - op.origW / 2);
          nextSnap.x = comp.width / 2;
        }
        if (Math.abs(centerY - comp.height / 2) < 18) {
          ny = Math.round(comp.height / 2 - op.origH / 2);
          nextSnap.y = comp.height / 2;
        }
        if (Math.abs(nx) < 14) {
          nx = 0;
          nextSnap.x = 0;
        }
      }
      setSnapLines(nextSnap);
      onUpdateElement(op.elId, (el) => ({ ...el, transform: { ...el.transform, x: nx, y: ny } }), false);
    } else if (op.kind === 'resize') {
      const nw = Math.max(40, Math.round(op.origW + dx));
      const nh = Math.max(30, Math.round(e.shiftKey ? nw * (op.origH / Math.max(1, op.origW)) : op.origH + dy));
      onUpdateElement(op.elId, (el) => ({ ...el, transform: { ...el.transform, width: nw, height: nh } }), false);
    } else if (op.kind === 'rotate') {
      const angle = Math.round(op.origRot + dx * 0.65);
      onUpdateElement(op.elId, (el) => ({ ...el, transform: { ...el.transform, rotation: angle } }), false);
    }
  };

  const endDrag = () => {
    if (dragOpRef.current) {
      dragOpRef.current = null;
      setSnapLines({});
    }
  };

  return (
    <div className="om-dock-card flex-1 min-h-0 relative select-none" onClick={() => setContextMenu(null)}>
      {/* Top Overlay Stage Bar */}
      <div className="h-8 px-2.5 border-b flex items-center justify-between gap-2 text-[11px]" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)' }}>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--motion-raised)', color: 'var(--motion-muted)' }}>
            {comp.width}×{comp.height} · {comp.fps}fps
          </span>
          {(['fit', 0.25, 0.5, 0.75, 1] as const).map((z) => (
            <button
              key={String(z)}
              type="button"
              onClick={() => {
                setZoomScale(z);
                if (z === 'fit') setPanOffset({ x: 0, y: 0 });
              }}
              className="px-1.5 py-0.5 rounded text-[10px] om-tabular"
              style={{
                background: zoomScale === z ? 'var(--motion-raised)' : 'transparent',
                color: zoomScale === z ? 'var(--motion-accent)' : 'var(--motion-dim)',
              }}
            >
              {z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`}
            </button>
          ))}
        </div>

        {/* Snap / Grid / Rulers / Safe Margins / Motion Path / Gesture Record */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setShowMotionPath(true);
              setArmAddWaypoint((v) => !v);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border"
            style={{
              background: armAddWaypoint ? 'var(--motion-accent-soft)' : 'transparent',
              borderColor: armAddWaypoint ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
              color: armAddWaypoint ? 'var(--motion-accent)' : 'var(--motion-muted)',
            }}
            title="Click canvas to append Arc Motion Path waypoint for selected layer"
          >
            <Spline className="w-3 h-3" /> Path
          </button>
          <button
            type="button"
            onClick={() => setShowRulers((v) => !v)}
            className="p-1 rounded border"
            style={{
              borderColor: showRulers ? 'var(--motion-accent)' : 'transparent',
              color: showRulers ? 'var(--motion-accent)' : 'var(--motion-dim)',
            }}
            title="Toggle coordinate rulers"
          >
            <Ruler className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowSafeMargins((v) => !v)}
            className="p-1 rounded border"
            style={{
              borderColor: showSafeMargins ? 'var(--motion-accent)' : 'transparent',
              color: showSafeMargins ? 'var(--motion-accent)' : 'var(--motion-dim)',
            }}
            title="Toggle Title/Action Safe Margins"
          >
            <Shield className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSnapEnabled((v) => !v)}
            className="p-1 rounded border"
            style={{
              borderColor: snapEnabled ? 'var(--motion-snap)' : 'transparent',
              color: snapEnabled ? 'var(--motion-snap)' : 'var(--motion-dim)',
            }}
            title="Snap Guides (S)"
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className="p-1 rounded border"
            style={{
              borderColor: showGrid ? 'var(--motion-accent)' : 'transparent',
              color: showGrid ? 'var(--motion-accent)' : 'var(--motion-dim)',
            }}
            title="Grid Overlay (G)"
          >
            <Grid3X3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleRecording}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium border"
            style={{
              background: recordingGesture ? 'rgba(255,68,204,0.2)' : 'transparent',
              borderColor: recordingGesture ? '#ff44cc' : 'var(--motion-border-subtle)',
              color: recordingGesture ? '#ff98df' : 'var(--motion-dim)',
            }}
            title="Live Pointer Gesture Recording (R)"
          >
            <Radio className={`w-3 h-3 ${recordingGesture ? 'animate-pulse' : ''}`} /> Rec
          </button>
        </div>
      </div>

      {/* Center Stage Well */}
      <div
        ref={stageContainerRef}
        className="flex-1 relative overflow-hidden flex items-center justify-center"
        style={{ background: 'var(--motion-canvas)' }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const cur = fitScale;
            setZoomScale(Math.max(0.15, Math.min(1.5, Number((cur - Math.sign(e.deltaY) * 0.06).toFixed(2)))));
          }
        }}
        onPointerDown={(e) => {
          if (e.button === 1) {
            dragOpRef.current = { kind: 'pan', startClientX: e.clientX, startClientY: e.clientY, origX: panOffset.x, origY: panOffset.y, origW: 0, origH: 0, origRot: 0 };
          } else if (e.target === e.currentTarget) {
            onSelectElements([]);
          }
        }}
        onPointerMove={handleStagePointerMove}
        onPointerUp={endDrag}
      >
        {/* Scaled Composition Frame */}
        <div
          id="openmotion-stage-root"
          className="relative shadow-2xl overflow-hidden shrink-0"
          style={{
            width: comp.width,
            height: comp.height,
            transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${fitScale})`,
            transformOrigin: 'center center',
            background: comp.background,
            boxShadow: '0 24px 70px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,255,255,0.12)',
          }}
          onClick={(e) => {
            if (armAddWaypoint && primarySelectedId) {
              const rect = e.currentTarget.getBoundingClientRect();
              const cx = ((e.clientX - rect.left) / rect.width) * comp.width;
              const cy = ((e.clientY - rect.top) / rect.height) * comp.height;
              onAddArcPoint(primarySelectedId, Math.round(cx), Math.round(cy));
              setArmAddWaypoint(false);
              return;
            }
            if (e.target === e.currentTarget) onSelectElements([]);
          }}
        >
          {/* Optional Grid */}
          {showGrid && (
            <div
              className="absolute inset-0 pointer-events-none z-[45]"
              style={{
                backgroundImage: 'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
                backgroundSize: '80px 80px',
              }}
            />
          )}

          {/* Optional Safe Margins (80% Title / 90% Action) */}
          {showSafeMargins && (
            <div className="absolute inset-0 pointer-events-none z-[46]">
              <div className="absolute inset-[5%] border border-dashed border-[#3ce6ac]/45" />
              <div className="absolute inset-[10%] border border-dashed border-[#ffc740]/45" />
            </div>
          )}

          {/* Optional Rulers */}
          {showRulers && (
            <div className="absolute inset-0 pointer-events-none z-[47]">
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#3ce6ac]/25" />
              <div className="absolute top-1/2 left-0 right-0 h-px bg-[#3ce6ac]/25" />
            </div>
          )}

          {/* Render Active Composition Elements */}
          {sortedElements.map((el) => {
            const evaled = evaluateLayerAtTime(el, comp, liveTime);
            if (!evaled.visible) return null;
            const tf = evaled.transform;
            const st = evaled.style;
            const isSel = selectedIds.includes(el.id);

            return (
              <div
                key={el.id}
                onPointerDown={(e) => {
                  if (el.locked) return;
                  e.stopPropagation();
                  if (e.shiftKey) {
                    onSelectElements(isSel ? selectedIds.filter((i) => i !== el.id) : [...selectedIds, el.id]);
                  } else {
                    onSelectElements([el.id]);
                  }
                  (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                  dragOpRef.current = {
                    kind: 'move',
                    elId: el.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origX: el.transform.x,
                    origY: el.transform.y,
                    origW: el.transform.width,
                    origH: el.transform.height,
                    origRot: el.transform.rotation,
                  };
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (el.role === 'text') setInlineEditId(el.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectElements([el.id]);
                  setContextMenu({ elId: el.id, x: e.clientX, y: e.clientY });
                }}
                style={{
                  position: 'absolute',
                  left: tf.x,
                  top: tf.y,
                  width: tf.width,
                  height: tf.height,
                  zIndex: el.zIndex,
                  opacity: evaled.opacityWithFades,
                  filter: evaled.filterCss || undefined,
                  mixBlendMode: st.mixBlendMode,
                  clipPath:
                    el.crop.top + el.crop.right + el.crop.bottom + el.crop.left > 0
                      ? `inset(${el.crop.top}% ${el.crop.right}% ${el.crop.bottom}% ${el.crop.left}%)`
                      : undefined,
                  transform: `perspective(${tf.perspective}px) translateZ(${tf.z}px) scale(${tf.scale}) rotate(${tf.rotation}deg) rotateX(${tf.rotationX}deg) rotateY(${tf.rotationY}deg)`,
                  cursor: el.locked ? 'not-allowed' : 'move',
                }}
              >
                {el.role === 'block' && el.blockType ? (
                  <MotionBlockRenderer el={el} progress={evaled.clipProgress} variables={comp.variables} />
                ) : el.role === 'image' && el.src ? (
                  <img src={el.src} alt={el.label} className="w-full h-full object-contain pointer-events-none" />
                ) : (
                  <div
                    className="w-full h-full overflow-hidden"
                    style={{
                      background: st.background,
                      color: st.color,
                      borderColor: st.borderColor,
                      borderWidth: st.borderWidth,
                      borderStyle: st.borderWidth > 0 ? 'solid' : 'none',
                      borderRadius: st.borderRadius,
                      boxShadow: st.boxShadow !== 'none' ? st.boxShadow : undefined,
                      fontFamily: st.fontFamily,
                      fontSize: st.fontSize,
                      fontWeight: st.fontWeight,
                      letterSpacing: `${st.letterSpacing}em`,
                      lineHeight: st.lineHeight,
                      textAlign: st.textAlign,
                      textTransform: st.textTransform,
                      fontStyle: st.italic ? 'italic' : 'normal',
                      display: st.displayMode,
                      flexDirection: st.flexDirection,
                      justifyContent: st.justifyContent,
                      alignItems: st.alignItems,
                      gap: st.gap,
                      padding: el.role === 'shape' ? 0 : 12,
                    }}
                  >
                    {inlineEditId === el.id ? (
                      <textarea
                        autoFocus
                        value={el.text || ''}
                        onBlur={() => setInlineEditId(null)}
                        onChange={(e) => onUpdateElement(el.id, (prev) => ({ ...prev, text: e.target.value }), false)}
                        className="w-full h-full bg-transparent outline-none resize-none"
                        style={{ color: st.color, font: 'inherit', textAlign: st.textAlign }}
                      />
                    ) : (
                      <span className="whitespace-pre-wrap">{evaled.text}</span>
                    )}
                  </div>
                )}

                {/* OpenMotion Mint #3ce6ac Selection Chrome + Resize + Rotate */}
                {isSel && (
                  <div className="absolute -inset-0.5 border-[3px] border-[#3ce6ac] pointer-events-none z-50">
                    {/* Corner Resize Handles */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                        dragOpRef.current = {
                          kind: 'resize',
                          elId: el.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: el.transform.x,
                          origY: el.transform.y,
                          origW: el.transform.width,
                          origH: el.transform.height,
                          origRot: el.transform.rotation,
                        };
                      }}
                      className="w-5 h-5 rounded-full bg-white border-[3px] border-[#3ce6ac] pointer-events-auto cursor-nwse-resize absolute -right-2.5 -bottom-2.5"
                    />
                    {/* Rotate Handle Stem */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                        dragOpRef.current = {
                          kind: 'rotate',
                          elId: el.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: el.transform.x,
                          origY: el.transform.y,
                          origW: el.transform.width,
                          origH: el.transform.height,
                          origRot: el.transform.rotation,
                        };
                      }}
                      className="w-5 h-5 rounded-full bg-[#3ce6ac] border-2 border-[#0c0d0e] pointer-events-auto cursor-grab absolute left-1/2 -top-9 -translate-x-1/2 flex items-center justify-center"
                      title="Drag to rotate"
                    />
                  </div>
                )}
              </div>
            );
          })}

          {/* Slideshow Interactive Hotspots */}
          {comp.slideshow.enabled &&
            comp.slideshow.hotspots.map((hs) => (
              <button
                key={hs.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpComposition(hs.targetCompositionId);
                }}
                className="absolute z-[48] border-2 border-dashed border-[#cefa29] bg-[#cefa29]/15 rounded-xl flex items-center justify-center text-[24px] font-bold text-[#cefa29] hover:bg-[#cefa29]/30"
                style={{ left: hs.x, top: hs.y, width: hs.width, height: hs.height }}
              >
                {hs.label}
              </button>
            ))}

          {/* Interactive SVG Motion Path Trajectory Overlay */}
          {showMotionPath && primaryAnimWithPath?.arcPath && (
            <svg width={comp.width} height={comp.height} className="absolute inset-0 pointer-events-none z-[52]">
              <polyline
                fill="none"
                stroke="#00ff08"
                strokeWidth={5}
                strokeDasharray="14 10"
                points={primaryAnimWithPath.arcPath.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
              />
              {primaryAnimWithPath.arcPath.points.map((pt, idx) => (
                <g key={idx} className="pointer-events-auto cursor-move">
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={14}
                    fill={idx === 0 ? '#3ce6ac' : '#b79ae8'}
                    stroke="#0c0d0e"
                    strokeWidth={4}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      (e.currentTarget as SVGCircleElement).setPointerCapture(e.pointerId);
                      dragOpRef.current = {
                        kind: 'waypoint',
                        elId: primarySelectedId || undefined,
                        ptIdx: idx,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: pt.x,
                        origY: pt.y,
                        origW: 0,
                        origH: 0,
                        origRot: 0,
                      };
                    }}
                  />
                </g>
              ))}
            </svg>
          )}

          {/* Snap Magenta Alignment Lines */}
          {snapLines.x !== undefined && <div className="absolute top-0 bottom-0 w-[3px] bg-[#ff44cc] pointer-events-none z-[55]" style={{ left: snapLines.x }} />}
          {snapLines.y !== undefined && <div className="absolute left-0 right-0 h-[3px] bg-[#ff44cc] pointer-events-none z-[55]" style={{ top: snapLines.y }} />}

          {/* Live Caption Artwork Overlay */}
          {activeCaption && (
            <div
              className="absolute left-1/2 -translate-x-1/2 z-[56] max-w-[82%] px-7 py-3.5 rounded-2xl text-center pointer-events-none"
              style={{
                bottom: comp.captions.position === 'bottom' ? 76 : undefined,
                top: comp.captions.position === 'top' ? 76 : comp.captions.position === 'center' ? '44%' : undefined,
                background: captionPreset.bg,
                color: captionPreset.color,
                textShadow: captionPreset.stroke,
                fontSize: Math.round(44 * comp.captions.scale),
                fontWeight: 800,
              }}
            >
              {comp.captions.pacing === 'word'
                ? (() => {
                    const words = activeCaption.text.split(' ');
                    const u = (liveTime - activeCaption.start) / Math.max(0.2, activeCaption.end - activeCaption.start);
                    const activeIdx = Math.min(words.length - 1, Math.floor(u * words.length));
                    return words.map((w, i) => (
                      <span key={i} style={{ color: i === activeIdx ? '#00ff08' : undefined }}>
                        {w}{' '}
                      </span>
                    ));
                  })()
                : activeCaption.text}
            </div>
          )}
        </div>

        {/* Minimap when Zoomed In */}
        {zoomScale !== 'fit' && zoomScale >= 0.5 && (
          <div className="absolute right-3 bottom-3 w-28 h-16 rounded-lg border bg-[#0c0d0e]/90 p-1 pointer-events-none flex items-center justify-center text-[9px] font-mono text-[#a9afa7]" style={{ borderColor: 'var(--motion-border-subtle)' }}>
            {Math.round(fitScale * 100)}% Zoom
          </div>
        )}
      </div>

      {/* Right-Click Layer Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 w-44 rounded-lg border p-1 shadow-2xl text-[11.5px] space-y-0.5"
          style={{ left: contextMenu.x, top: contextMenu.y, background: 'var(--motion-panel)', borderColor: 'var(--motion-border)' }}
        >
          {(
            [
              ['front', 'Bring to Front', Layers],
              ['back', 'Send to Back', Layers],
              ['duplicate', 'Duplicate Layer', Copy],
              ['ask_ai', 'Ask AI on Element', Command],
              ['delete', 'Delete Layer', Trash2],
            ] as const
          ).map(([act, lbl, Icon]) => (
            <button
              key={act}
              type="button"
              onClick={() => {
                onContextAction(contextMenu.elId, act);
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left hover:bg-white/10"
              style={{ color: act === 'delete' ? 'var(--motion-danger)' : 'var(--motion-text)' }}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{lbl}</span>
            </button>
          ))}
        </div>
      )}

      {/* Player Transport & Seek Bar */}
      <div className="px-3 py-2 border-t space-y-1.5" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)' }}>
        {/* Scrubber with Work-Area In/Out Bracket */}
        <div className="relative flex items-center gap-2">
          <div className="relative flex-1 h-4 flex items-center">
            <div
              className="absolute h-1.5 rounded-full pointer-events-none opacity-45"
              style={{
                left: `${(comp.inPoint / comp.duration) * 100}%`,
                width: `${((comp.outPoint - comp.inPoint) / comp.duration) * 100}%`,
                background: 'var(--motion-accent)',
              }}
            />
            <input
              type="range"
              min={0}
              max={comp.duration}
              step={1 / comp.fps}
              value={Math.min(comp.duration, liveTime)}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="w-full accent-[#00ff08] cursor-pointer"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleFrameNumbers}
              className="om-tabular px-2 py-0.5 rounded border text-[11px]"
              style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-accent)' }}
              title="Click to toggle Timecode vs Frame number"
            >
              {fmtTimecode(liveTime, comp.fps, showFrameNumbers)} / {fmtTimecode(comp.duration, comp.fps, showFrameNumbers)}
            </button>
            <button type="button" onClick={() => onSetInOut('in')} className="px-1.5 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--motion-border-subtle)' }} title="Mark In Point (I)">
              [ I
            </button>
            <button type="button" onClick={() => onSetInOut('out')} className="px-1.5 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--motion-border-subtle)' }} title="Mark Out Point (O)">
              O ]
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button type="button" onClick={() => onSeek(Math.max(0, liveTime - 1 / comp.fps))} className="p-1 rounded hover:bg-white/10" title="Previous frame (←)">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              className="w-8 h-7 rounded-lg flex items-center justify-center font-semibold"
              style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}
              title="Play / Pause (Space)"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button type="button" onClick={() => onSeek(Math.min(comp.duration, liveTime + 1 / comp.fps))} className="p-1 rounded hover:bg-white/10" title="Next frame (→)">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <select value={speed} onChange={(e) => onChangeSpeed(Number(e.target.value))} className="om-ctrl h-6 px-1.5 text-[10.5px]">
              {[0.25, 0.5, 1, 1.5, 2].map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onToggleLoop}
              className="p-1 rounded border"
              style={{ borderColor: loop ? 'var(--motion-accent)' : 'transparent', color: loop ? 'var(--motion-accent)' : 'var(--motion-dim)' }}
              title="Loop playback"
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={onToggleMuted} className="p-1 rounded hover:bg-white/10" title="Mute audio (M)">
              {muted ? <VolumeX className="w-3.5 h-3.5 text-[#ff9898]" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <button type="button" onClick={onCaptureFramePng} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]" style={{ borderColor: 'var(--motion-border-subtle)' }} title="Capture PNG frame">
              <Camera className="w-3 h-3" /> PNG
            </button>
            <button
              type="button"
              onClick={() => stageContainerRef.current?.requestFullscreen?.()}
              className="p-1 rounded hover:bg-white/10"
              title="Fullscreen stage"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
