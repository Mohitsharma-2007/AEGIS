import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Diamond,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  MousePointer2,
  Plus,
  Redo2,
  Scissors,
  Sliders,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CompositionDocument, GsapKeyframe, NleToolId, TimelineElement } from './motionTypes.js';

interface TimelineDockPaneProps {
  comp: CompositionDocument;
  liveTime: number;
  selectedIds: string[];
  selectedKeyframeId: string | null;
  activeTool: NleToolId;
  snapTimeline: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onChangeTool: (t: NleToolId) => void;
  onToggleSnapTimeline: () => void;
  onSeek: (t: number) => void;
  onSelectElements: (ids: string[]) => void;
  onSelectKeyframe: (kfId: string | null) => void;
  onUpdateElement: (elId: string, updater: (el: TimelineElement) => TimelineElement) => void;
  onSplitClipAt: (elId: string, timeSec: number) => void;
  onTrimClipEdge: (elId: string, edge: 'left' | 'right', timeSec: number) => void;
  onAddKeyframeAtPlayhead: (elId: string) => void;
  onMoveKeyframe: (elId: string, animId: string, kfId: string, nextPct: number) => void;
  onAddBeatAtPlayhead: () => void;
  onDeleteElement: (elId: string) => void;
}

function trackBadgeFor(el: TimelineElement, visualIdx: number, audioIdx: number): string {
  if (el.role === 'audio') return `A${audioIdx}`;
  if (el.role === 'text') return `T${visualIdx}`;
  if (el.role === 'caption') return `C${visualIdx}`;
  return `V${visualIdx}`;
}

export const TimelineDockPane: React.FC<TimelineDockPaneProps> = ({
  comp,
  liveTime,
  selectedIds,
  selectedKeyframeId,
  activeTool,
  snapTimeline,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onChangeTool,
  onToggleSnapTimeline,
  onSeek,
  onSelectElements,
  onSelectKeyframe,
  onUpdateElement,
  onSplitClipAt,
  onTrimClipEdge,
  onAddKeyframeAtPlayhead,
  onMoveKeyframe,
  onAddBeatAtPlayhead,
  onDeleteElement,
}) => {
  const [pxPerSec, setPxPerSec] = useState(92);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [showAutomation, setShowAutomation] = useState(false);

  const trackDragRef = useRef<{
    kind: 'move' | 'trim-left' | 'trim-right' | 'scrub' | 'kf';
    elId?: string;
    animId?: string;
    kfId?: string;
    startClientX: number;
    origStart: number;
    origDur: number;
    origPct?: number;
  } | null>(null);

  const timelineWidth = Math.max(760, Math.ceil((comp.duration + 1) * pxPerSec));

  // Normalize zones: Visual clips first sorted ascending by authoredTrack, then Audio clips below!
  const orderedTracks = useMemo(() => {
    const visuals = comp.elements.filter((e) => e.role !== 'audio').sort((a, b) => a.authoredTrack - b.authoredTrack);
    const audios = comp.elements.filter((e) => e.role === 'audio').sort((a, b) => a.authoredTrack - b.authoredTrack);
    let vCount = 1;
    let aCount = 1;
    return [
      ...visuals.map((el) => ({ el, badge: trackBadgeFor(el, vCount++, aCount) })),
      ...audios.map((el) => ({ el, badge: trackBadgeFor(el, vCount, aCount++) })),
    ];
  }, [comp.elements]);

  const timeFromClientX = (container: HTMLDivElement, clientX: number): number => {
    const rect = container.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left + container.scrollLeft - 14);
    const raw = x / pxPerSec;
    return snapTimeline ? Math.round(raw * 10) / 10 : raw;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const op = trackDragRef.current;
    if (!op) return;
    const dt = (e.clientX - op.startClientX) / pxPerSec;
    if (op.kind === 'scrub') {
      const container = e.currentTarget;
      onSeek(Math.max(0, Math.min(comp.duration, timeFromClientX(container, e.clientX))));
      return;
    }
    if (!op.elId) return;
    if (op.kind === 'move') {
      const nextStart = Math.max(0, Number((op.origStart + dt).toFixed(2)));
      onUpdateElement(op.elId, (el) => ({ ...el, start: nextStart }));
    } else if (op.kind === 'trim-left') {
      const clampedDt = Math.min(op.origDur - 0.2, dt);
      const nextStart = Math.max(0, Number((op.origStart + clampedDt).toFixed(2)));
      const nextDur = Math.max(0.2, Number((op.origDur - (nextStart - op.origStart)).toFixed(2)));
      onUpdateElement(op.elId, (el) => ({ ...el, start: nextStart, duration: nextDur }));
    } else if (op.kind === 'trim-right') {
      const nextDur = Math.max(0.2, Number((op.origDur + dt).toFixed(2)));
      onUpdateElement(op.elId, (el) => ({ ...el, duration: nextDur }));
    } else if (op.kind === 'kf' && op.animId && op.kfId && op.origPct !== undefined) {
      const deltaPct = (dt / Math.max(0.1, op.origDur)) * 100;
      const nextPct = Math.max(0, Math.min(100, Math.round(op.origPct + deltaPct)));
      onMoveKeyframe(op.elId, op.animId, op.kfId, nextPct);
    }
  };

  const primarySelectedId = selectedIds[0];

  return (
    <div className="om-dock-card h-[244px] shrink-0 select-none">
      {/* Top NLE Toolbar */}
      <div className="h-9 px-2.5 border-b flex items-center justify-between gap-2 text-[11px]" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)' }}>
        <div className="flex items-center gap-1">
          <button type="button" disabled={!canUndo} onClick={onUndo} className="p-1.5 rounded hover:bg-white/10 disabled:opacity-35" title="Undo (Ctrl+Z)">
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button type="button" disabled={!canRedo} onClick={onRedo} className="p-1.5 rounded hover:bg-white/10 disabled:opacity-35" title="Redo (Ctrl+Shift+Z)">
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 mx-1 bg-white/10" />
          <button
            type="button"
            onClick={() => onChangeTool('select')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
            style={{
              background: activeTool === 'select' ? 'var(--motion-raised)' : 'transparent',
              color: activeTool === 'select' ? 'var(--motion-accent)' : 'var(--motion-muted)',
            }}
            title="Select Tool (V)"
          >
            <MousePointer2 className="w-3 h-3" /> Select
          </button>
          <button
            type="button"
            onClick={() => onChangeTool(activeTool === 'blade' ? 'select' : 'blade')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
            style={{
              background: activeTool === 'blade' ? 'rgba(255,199,64,0.2)' : 'transparent',
              color: activeTool === 'blade' ? '#ffc740' : 'var(--motion-muted)',
            }}
            title="Razor / Blade Split Tool (B)"
          >
            <Scissors className="w-3 h-3" /> Blade
          </button>
          <button
            type="button"
            disabled={!primarySelectedId}
            onClick={() => primarySelectedId && onSplitClipAt(primarySelectedId, liveTime)}
            className="px-2 py-1 rounded border text-[10px] disabled:opacity-35"
            style={{ borderColor: 'var(--motion-border-subtle)' }}
            title="Split selected clip at playhead (S)"
          >
            Split
          </button>
          <button
            type="button"
            disabled={!primarySelectedId}
            onClick={() => primarySelectedId && onTrimClipEdge(primarySelectedId, 'left', liveTime)}
            className="px-1.5 py-1 rounded border text-[10px] disabled:opacity-35"
            style={{ borderColor: 'var(--motion-border-subtle)' }}
          >
            Trim L
          </button>
          <button
            type="button"
            disabled={!primarySelectedId}
            onClick={() => primarySelectedId && onTrimClipEdge(primarySelectedId, 'right', liveTime)}
            className="px-1.5 py-1 rounded border text-[10px] disabled:opacity-35"
            style={{ borderColor: 'var(--motion-border-subtle)' }}
          >
            Trim R
          </button>
          <button
            type="button"
            disabled={!primarySelectedId}
            onClick={() => primarySelectedId && onAddKeyframeAtPlayhead(primarySelectedId)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] disabled:opacity-35"
            style={{ borderColor: 'var(--motion-border-subtle)', color: '#b79ae8' }}
            title="Add Keyframe at Playhead (K)"
          >
            <Diamond className="w-3 h-3" /> Key
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAddBeatAtPlayhead}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
            style={{ borderColor: 'var(--motion-border-subtle)', color: '#69d99b' }}
            title="Add Beat Grid Marker"
          >
            <Plus className="w-3 h-3" /> Beat
          </button>
          <button
            type="button"
            onClick={() => setShowAutomation((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
            style={{
              borderColor: showAutomation ? '#b79ae8' : 'var(--motion-border-subtle)',
              color: showAutomation ? '#b79ae8' : 'var(--motion-dim)',
            }}
          >
            <Sliders className="w-3 h-3" /> Env
          </button>
          <button
            type="button"
            onClick={onToggleSnapTimeline}
            className="p-1 rounded border"
            style={{
              borderColor: snapTimeline ? 'var(--motion-accent)' : 'transparent',
              color: snapTimeline ? 'var(--motion-accent)' : 'var(--motion-dim)',
            }}
            title="Timeline Magnet Snap (N)"
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={35}
            max={220}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="w-20 accent-[#00ff08]"
            title="Timeline Zoom"
          />
          <span className="om-tabular text-[10px] w-10 text-right" style={{ color: 'var(--motion-dim)' }}>
            {pxPerSec}px/s
          </span>
        </div>
      </div>

      {/* Main Split Body: Left Sticky Headers + Right Scrollable Tracks & Ruler */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Track Identity Headers (212px) */}
        <div className="w-[212px] shrink-0 border-r overflow-y-auto" style={{ background: 'var(--motion-bg)', borderColor: 'var(--motion-border-subtle)' }}>
          <div className="h-[24px] px-2.5 border-b flex items-center text-[10px] font-mono" style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-dim)' }}>
            TRACKS ({orderedTracks.length})
          </div>
          {orderedTracks.map(({ el, badge }) => {
            const isExpanded = Boolean(expandedRows[el.id]);
            const hasKfs = comp.animations.some((a) => a.elementId === el.id && a.keyframes.length > 0);
            return (
              <div key={el.id} className="border-b" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                <div
                  onClick={() => onSelectElements([el.id])}
                  className="h-[40px] px-2 flex items-center gap-1.5 cursor-pointer hover:bg-white/[0.04]"
                  style={{ background: selectedIds.includes(el.id) ? 'rgba(183,154,232,0.12)' : 'transparent' }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedRows((p) => ({ ...p, [el.id]: !p[el.id] }));
                    }}
                    className="p-0.5 rounded hover:bg-white/10"
                    title="Expand Keyframe & Automation Lanes"
                  >
                    {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  </button>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold shrink-0"
                    style={{
                      background:
                        el.role === 'audio'
                          ? 'var(--motion-clip-audio)'
                          : el.role === 'text'
                            ? 'var(--motion-clip-text)'
                            : 'var(--motion-clip-video)',
                      color: el.role === 'audio' ? 'var(--motion-clip-audio-ink)' : '#ffffff',
                    }}
                  >
                    {badge}
                  </span>
                  <span className="text-[11px] truncate flex-1" style={{ color: 'var(--motion-text)' }}>
                    {el.label.replace(/^[VTCA]\d\s*·\s*/, '')}
                  </span>
                  {hasKfs && <span className="w-1.5 h-1.5 rounded-full bg-[#b79ae8]" title="Has Keyframes" />}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateElement(el.id, (prev) => ({ ...prev, locked: !prev.locked }));
                    }}
                    className="p-0.5 opacity-70 hover:opacity-100"
                    title="Lock/Unlock track"
                  >
                    {el.locked ? <Lock className="w-3 h-3 text-[#ffc740]" /> : <Unlock className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (el.role === 'audio') onUpdateElement(el.id, (prev) => ({ ...prev, muted: !prev.muted }));
                      else onUpdateElement(el.id, (prev) => ({ ...prev, hidden: !prev.hidden }));
                    }}
                    className="p-0.5 opacity-70 hover:opacity-100"
                    title={el.role === 'audio' ? 'Mute Audio' : 'Toggle Visibility'}
                  >
                    {el.role === 'audio' ? (
                      el.muted ? <VolumeX className="w-3 h-3 text-[#ff9898]" /> : <Volume2 className="w-3 h-3" />
                    ) : el.hidden ? (
                      <EyeOff className="w-3 h-3 text-[#ff9898]" />
                    ) : (
                      <Eye className="w-3 h-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteElement(el.id);
                    }}
                    className="p-0.5 opacity-60 hover:text-[#ff9898] hover:opacity-100"
                    title="Remove clip"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                {isExpanded && (
                  <div className="h-[26px] pl-8 pr-2 flex items-center text-[9.5px] font-mono border-t" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)', color: '#b79ae8' }}>
                    ◇ Keyframes &amp; {showAutomation ? 'Envelope' : 'Easings'}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Scrollable Ruler + Clip Lanes Canvas */}
        <div
          className="flex-1 relative overflow-auto"
          style={{ background: 'var(--motion-workspace)' }}
          onPointerMove={handlePointerMove}
          onPointerUp={() => {
            trackDragRef.current = null;
          }}
        >
          <div style={{ width: timelineWidth + 48 }} className="relative min-h-full">
            {/* Sticky Frame-Accurate Time Ruler (24px) */}
            <div
              className="h-[24px] sticky top-0 z-20 border-b cursor-pointer"
              style={{ background: 'var(--motion-panel)', borderColor: 'var(--motion-border-subtle)' }}
              onPointerDown={(e) => {
                const container = e.currentTarget.parentElement?.parentElement as HTMLDivElement;
                if (!container) return;
                trackDragRef.current = { kind: 'scrub', startClientX: e.clientX, origStart: 0, origDur: 0 };
                onSeek(Math.max(0, Math.min(comp.duration, timeFromClientX(container, e.clientX))));
              }}
            >
              {Array.from({ length: Math.ceil(comp.duration * 2) + 1 }).map((_, idx) => {
                const t = idx * 0.5;
                const major = idx % 2 === 0;
                return (
                  <div
                    key={idx}
                    className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                    style={{ left: 14 + t * pxPerSec }}
                  >
                    {major && (
                      <span className="text-[9px] font-mono mb-0.5 -ml-1" style={{ color: 'var(--motion-dim)' }}>
                        {t}s
                      </span>
                    )}
                    <div className="w-px" style={{ height: major ? 7 : 4, background: major ? 'var(--motion-border-strong)' : 'var(--motion-border-subtle)' }} />
                  </div>
                );
              })}
            </div>

            {/* Beat Grid Lines */}
            {comp.beats.map((b) => (
              <div
                key={b.id}
                className="absolute top-[24px] bottom-0 w-px pointer-events-none z-[5]"
                style={{
                  left: 14 + b.time * pxPerSec,
                  background: `rgba(34,197,94,${0.12 + Math.pow(b.strength, 2.2) * 0.58})`,
                }}
              />
            ))}

            {/* Track Rows & Clips */}
            {orderedTracks.map(({ el }) => {
              const leftPx = 14 + el.start * pxPerSec;
              const widthPx = Math.max(24, el.duration * pxPerSec);
              const isSelected = selectedIds.includes(el.id);
              const isExpanded = Boolean(expandedRows[el.id]);
              const myAnims = comp.animations.filter((a) => a.elementId === el.id);
              const clipBg =
                el.role === 'audio'
                  ? 'var(--motion-clip-audio)'
                  : el.role === 'text'
                    ? 'var(--motion-clip-text)'
                    : 'var(--motion-clip-video)';

              return (
                <div key={el.id} className="border-b relative" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="h-[40px] relative">
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        if (activeTool === 'blade') {
                          const container = e.currentTarget.parentElement?.parentElement?.parentElement?.parentElement as HTMLDivElement;
                          const clickT = container ? timeFromClientX(container, e.clientX) : liveTime;
                          onSplitClipAt(el.id, clickT);
                          return;
                        }
                        onSelectElements([el.id]);
                      }}
                      onPointerDown={(e) => {
                        if (activeTool === 'blade' || el.locked) return;
                        e.stopPropagation();
                        onSelectElements([el.id]);
                        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                        trackDragRef.current = {
                          kind: 'move',
                          elId: el.id,
                          startClientX: e.clientX,
                          origStart: el.start,
                          origDur: el.duration,
                        };
                      }}
                      className="absolute top-[4px] h-[32px] rounded-md px-2.5 flex items-center justify-between overflow-hidden group"
                      style={{
                        left: leftPx,
                        width: widthPx,
                        background: clipBg,
                        opacity: el.hidden ? 0.45 : 1,
                        border: isSelected ? '2px solid var(--motion-selected)' : '1px solid rgba(255,255,255,0.16)',
                        cursor: activeTool === 'blade' ? 'crosshair' : 'grab',
                      }}
                    >
                      {/* Left Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (el.locked) return;
                          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                          trackDragRef.current = { kind: 'trim-left', elId: el.id, startClientX: e.clientX, origStart: el.start, origDur: el.duration };
                        }}
                        className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize bg-white/0 hover:bg-white/25"
                      />
                      <span className="text-[10.5px] font-medium truncate text-white pointer-events-none">{el.label}</span>
                      {el.role === 'audio' && (
                        <div className="flex items-end gap-[2px] h-4 opacity-55 pointer-events-none ml-2">
                          {Array.from({ length: Math.min(24, Math.max(4, Math.floor(widthPx / 10))) }).map((_, i) => (
                            <span key={i} className="w-[2px] rounded-full bg-[#bda5e3]" style={{ height: `${35 + ((i * 29) % 60)}%` }} />
                          ))}
                        </div>
                      )}
                      {/* Right Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          if (el.locked) return;
                          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                          trackDragRef.current = { kind: 'trim-right', elId: el.id, startClientX: e.clientX, origStart: el.start, origDur: el.duration };
                        }}
                        className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize bg-white/0 hover:bg-white/25"
                      />
                    </div>
                  </div>

                  {/* Expanded Property Keyframe Diamond Lane + DAW Automation Envelope */}
                  {isExpanded && (
                    <div className="h-[26px] relative border-t" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                      {myAnims.map((anim) =>
                        anim.keyframes.map((kf: GsapKeyframe) => {
                          const kfTime = el.start + anim.position + (kf.percentage / 100) * Math.min(el.duration, anim.duration);
                          const kfLeft = 14 + kfTime * pxPerSec;
                          const isKfSel = selectedKeyframeId === kf.id;
                          return (
                            <button
                              key={kf.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectKeyframe(kf.id);
                                onSeek(kfTime);
                              }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                onSelectKeyframe(kf.id);
                                (e.currentTarget as HTMLButtonElement).setPointerCapture(e.pointerId);
                                trackDragRef.current = {
                                  kind: 'kf',
                                  elId: el.id,
                                  animId: anim.id,
                                  kfId: kf.id,
                                  startClientX: e.clientX,
                                  origStart: el.start,
                                  origDur: Math.min(el.duration, anim.duration),
                                  origPct: kf.percentage,
                                };
                              }}
                              className="om-keyframe-diamond absolute top-[8px] -ml-[4.5px] cursor-ew-resize"
                              style={{
                                left: kfLeft,
                                background: isKfSel ? '#00ff08' : '#b79ae8',
                                border: '1.5px solid #0c0d0e',
                              }}
                              title={`${kf.percentage}% (${kf.ease || anim.ease})`}
                            />
                          );
                        }),
                      )}

                      {showAutomation && (
                        <svg width={widthPx} height={24} className="absolute top-[1px] pointer-events-none" style={{ left: leftPx }}>
                          <polyline
                            fill="none"
                            stroke="#69d99b"
                            strokeWidth={1.6}
                            points={el.automation
                              .map((pt) => `${Math.max(0, Math.min(widthPx, (pt.time / Math.max(0.1, el.duration)) * widthPx))},${22 - pt.value * 18}`)
                              .join(' ')}
                          />
                        </svg>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Full-Height Playhead Hairline */}
            <div
              className="absolute top-0 bottom-0 w-[1.5px] bg-[#00ff08] pointer-events-none z-30"
              style={{ left: 14 + liveTime * pxPerSec }}
            >
              <div className="w-[10px] h-[10px] -ml-[4.25px] bg-[#00ff08] rounded-b-sm shadow" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
