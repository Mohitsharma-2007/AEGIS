import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { triggerHaptic } from '../renderer/lib/haptics.js';
import { speakNeuralExclusive, stopAllSpeech, prepareSpeechAudio, playPreparedSpeech } from '../renderer/lib/speechPlayer.js';

export interface AnnotatedStep {
  step: number;
  label: string;
  note: string;
  explanation: string;
  color: string;
  target: { x: number; y: number; w: number; h: number };
}

interface Props {
  title: string;
  steps: AnnotatedStep[];
  onClose: () => void;
  pairedWith2D?: boolean;
  bridgeTarget?: { x: number; y: number } | null;
  activeStep?: number;
  onStepChange?: (idx: number) => void;
  commandSignal?: { type: 'next' | 'prev' | 'pause' | 'play' | 'replay'; nonce: number } | null;
}

/** Deterministic hand-drawn wobbly rounded-rectangle SVG path (HeyClicky pen wobble style). */
function buildHandDrawnRectPath(x: number, y: number, w: number, h: number, seed: number): string {
  const jitter = (n: number) => Math.sin(seed * 12.9898 + n * 78.233) * 2.4;
  const r = 10;
  const x0 = x - 6;
  const y0 = y - 6;
  const x1 = x + w + 6;
  const y1 = y + h + 6;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  return [
    `M ${x0 + r + jitter(1)} ${y0 + jitter(2)}`,
    `Q ${mx + jitter(3)} ${y0 - 3 + jitter(4)} ${x1 - r + jitter(5)} ${y0 + jitter(6)}`,
    `Q ${x1 + 3 + jitter(7)} ${my + jitter(8)} ${x1 + jitter(9)} ${y1 - r + jitter(10)}`,
    `Q ${mx + jitter(11)} ${y1 + 3 + jitter(12)} ${x0 + r + jitter(13)} ${y1 + jitter(14)}`,
    `Q ${x0 - 3 + jitter(15)} ${my + jitter(16)} ${x0 + r + jitter(17)} ${y0 + jitter(18)}`,
  ].join(' ');
}

/** Smooth curved hand-drawn connector arrow between two sequential steps. */
function buildCurvedArrowPath(
  from: { x: number; y: number; w: number; h: number },
  to: { x: number; y: number; w: number; h: number },
): string {
  const sx = from.x + from.w / 2;
  const sy = from.y + from.h / 2;
  const ex = to.x + to.w / 2;
  const ey = to.y + to.h / 2;
  const cx = (sx + ex) / 2 + (ey - sy) * 0.18;
  const cy = (sy + ey) / 2 - (ex - sx) * 0.18;
  return `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`;
}

/** Curved glowing bridge arrow connecting the highlighted screen topic to the 2D flowchart card. */
function buildBridgeArrowPath(
  from: { x: number; y: number; w: number; h: number },
  toPt: { x: number; y: number },
): string {
  const sx = toPt.x >= from.x + from.w / 2 ? from.x + from.w + 8 : from.x - 8;
  const sy = from.y + from.h / 2;
  const cx = (sx + toPt.x) / 2;
  const cy = Math.min(sy, toPt.y) - 36;
  return `M ${sx} ${sy} Q ${cx} ${cy} ${toPt.x} ${toPt.y}`;
}

export const AnnotationEngine: React.FC<Props> = ({
  title,
  steps,
  onClose,
  pairedWith2D = false,
  bridgeTarget = null,
  activeStep,
  onStepChange,
  commandSignal = null,
}) => {
  const [internalIdx, setInternalIdx] = useState(0);
  const [followClick, setFollowClick] = useState(!pairedWith2D);
  const [playing, setPlaying] = useState(pairedWith2D);
  const [voiceOn, setVoiceOn] = useState(true);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const rawIdx = typeof activeStep === 'number' ? activeStep : internalIdx;
  const clampedIdx = Math.min(Math.max(0, rawIdx), Math.max(0, steps.length - 1));
  const current = steps[clampedIdx];

  const setStepIndex = (next: number) => {
    const bounded = Math.min(Math.max(0, next), Math.max(0, steps.length - 1));
    setInternalIdx(bounded);
    onStepChange?.(bounded);
  };

  // Handle hands-free voice playback commands ("next", "prev", "pause", "play", "replay")
  useEffect(() => {
    if (!commandSignal) return;
    if (commandSignal.type === 'next') {
      setPlaying(false);
      setStepIndex(clampedIdx + 1);
    } else if (commandSignal.type === 'prev') {
      setPlaying(false);
      setStepIndex(clampedIdx - 1);
    } else if (commandSignal.type === 'pause') {
      setPlaying(false);
      stopAllSpeech();
    } else if (commandSignal.type === 'play') {
      setPlaying(true);
    } else if (commandSignal.type === 'replay') {
      setStepIndex(0);
      setPlaying(true);
    }
  }, [commandSignal?.nonce]);

  // Neural voice narration + speech-synced auto-advance (zero overlap, never cuts off mid-sentence!)
  useEffect(() => {
    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    if (!current) return;
    triggerHaptic('step');

    const scheduleAdvance = (delayMs: number) => {
      if (!playing || clampedIdx >= steps.length - 1) return;
      advanceTimerRef.current = setTimeout(() => {
        setStepIndex(clampedIdx + 1);
      }, delayMs);
    };

    if (!voiceOn) {
      stopAllSpeech();
      scheduleAdvance(3400);
      return () => {
        if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      };
    }

    let cancelled = false;
    void speakNeuralExclusive({
      text: `${current.label}. ${current.explanation || current.note}`,
      language: 'auto',
      onEnd: () => {
        if (!cancelled) scheduleAdvance(650);
      },
    });

    return () => {
      cancelled = true;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      stopAllSpeech();
    };
  }, [voiceOn, playing, clampedIdx, steps.length, current]);

  const handPaths = useMemo(
    () => steps.map((s, idx) => buildHandDrawnRectPath(s.target.x, s.target.y, s.target.w, s.target.h, idx + 1)),
    [steps],
  );

  if (!current) return null;

  const b = current.target;
  const curX = Math.min(window.innerWidth - 40, b.x + Math.min(b.w * 0.88, b.w - 8));
  const curY = Math.min(window.innerHeight - 40, b.y + b.h * 0.52);
  const calloutLeft = Math.min(window.innerWidth - 310, Math.max(16, b.x + b.w + 22));
  const calloutTop = Math.min(window.innerHeight - 230, Math.max(74, b.y));

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none">
      <style>{`
        @keyframes agesDrawStroke {
          from { stroke-dashoffset: 1800; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes agesEraseStroke {
          from { stroke-dashoffset: 0; opacity: 0.75; }
          to { stroke-dashoffset: 1800; opacity: 0; }
        }
        @keyframes agesHighlightSweep {
          from { transform: scaleX(0); opacity: 0.15; }
          to { transform: scaleX(1); opacity: 1; }
        }
        .ages-hand-stroke {
          stroke-dasharray: 1800;
          stroke-dashoffset: 1800;
          animation: agesDrawStroke 0.78s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .ages-hand-erase {
          stroke-dasharray: 1800;
          stroke-dashoffset: 0;
          animation: agesEraseStroke 0.48s cubic-bezier(0.4, 0, 0.2, 1) forwards;
          pointer-events: none;
        }
        .ages-highlight-sweep {
          transform-origin: left center;
          animation: agesHighlightSweep 0.48s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Full-Screen Sequential Hand-Drawn SVG Layer */}
      <svg className="absolute inset-0 w-full h-full">
        <defs>
          <mask id="ages-annot-spotlight">
            <rect width="100%" height="100%" fill="#ffffff" />
            <rect x={b.x - 10} y={b.y - 10} width={b.w + 20} height={b.h + 20} rx="14" fill="#000000" />
          </mask>
          <marker id="ages-annot-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#f5b544" />
          </marker>
          <marker id="ages-bridge-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
          </marker>
        </defs>

        {/* Subtle Spotlight Shade around the active step button in Follow-the-Click Guide mode */}
        {followClick && !pairedWith2D && (
          <rect
            width="100%"
            height="100%"
            fill="rgba(8, 8, 12, 0.46)"
            mask="url(#ages-annot-spotlight)"
          />
        )}

        {/* Draw active & recent steps sequentially; older steps erase smoothly like Hey Clicky! */}
        {steps.slice(0, clampedIdx + 1).map((st, idx) => {
          const isCurrent = idx === clampedIdx;
          const isErasingOut = idx < clampedIdx - 1;
          const path = handPaths[idx];
          const prev = idx > 0 ? steps[idx - 1] : null;
          return (
            <g
              key={`annot-step-${st.step}-${idx}`}
              style={{
                opacity: isErasingOut ? 0 : 1,
                transition: 'opacity 0.45s cubic-bezier(0.4, 0, 0.2, 1)',
              }}
            >
              {/* Curved connecting arrow between sequential highlighted points */}
              {prev && idx >= clampedIdx - 1 && (
                <path
                  d={buildCurvedArrowPath(prev.target, st.target)}
                  fill="none"
                  stroke="#f5b544"
                  strokeWidth={isCurrent ? 3.2 : 2.0}
                  strokeLinecap="round"
                  strokeOpacity={isCurrent ? 0.95 : 0.45}
                  markerEnd="url(#ages-annot-arrow)"
                  className={isErasingOut ? 'ages-hand-erase' : 'ages-hand-stroke'}
                />
              )}

              {/* Animated translucent highlighter sweep over key topic / text line */}
              {!isErasingOut && (
                <rect
                  x={st.target.x - 4}
                  y={st.target.y - 4}
                  width={st.target.w + 8}
                  height={st.target.h + 8}
                  rx="10"
                  fill={st.color}
                  fillOpacity={isCurrent ? 0.2 : 0.08}
                  className="ages-highlight-sweep"
                  style={{ transformBox: 'fill-box' }}
                />
              )}

              {/* Free-drawn hand-sketched border (erases cleanly when superseded) */}
              <path
                d={path}
                fill="none"
                stroke={st.color}
                strokeWidth={isCurrent ? 3.6 : 2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={isCurrent ? 1 : 0.58}
                className={isErasingOut ? 'ages-hand-erase' : 'ages-hand-stroke'}
                style={isCurrent ? { filter: `drop-shadow(0 0 10px ${st.color})` } : undefined}
              />

              {/* Warm Gold HeyClicky Reference Pill Badge above annotated area */}
              {!isErasingOut && (
                <g transform={`translate(${Math.max(12, st.target.x + st.target.w / 2)}, ${Math.max(22, st.target.y - 22)})`}>
                  <rect
                    x={-Math.min(115, Math.max(48, st.label.length * 4.1 + 18))}
                    y="-13"
                    width={Math.min(230, Math.max(96, st.label.length * 8.2 + 36))}
                    height="24"
                    rx="12"
                    fill={isCurrent ? '#fde68a' : '#fef3c7'}
                    stroke="#d97706"
                    strokeWidth={isCurrent ? '1.8' : '1.2'}
                    style={{ filter: 'drop-shadow(0 3px 8px rgba(0,0,0,0.22))' }}
                  />
                  <text
                    x="0"
                    y="3"
                    textAnchor="middle"
                    fill="#1e2430"
                    fontSize="11.5"
                    fontWeight="700"
                    fontFamily="'Architects Daughter', 'Patrick Hand', sans-serif"
                  >
                    {st.label.slice(0, 24)}
                  </text>
                </g>
              )}

              {/* Wobbly underline pinned to the bottom of the active text line, so the spoken
                  explanation visibly tracks the line the person is reading. */}
              {isCurrent && (
                <path
                  d={`M ${st.target.x + st.target.w * 0.06} ${st.target.y + st.target.h + 5}
                      C ${st.target.x + st.target.w * 0.3} ${st.target.y + st.target.h + 1},
                        ${st.target.x + st.target.w * 0.62} ${st.target.y + st.target.h + 10},
                        ${st.target.x + st.target.w * 0.94} ${st.target.y + st.target.h + 4}`}
                  fill="none"
                  stroke={st.color}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  opacity="0.95"
                />
              )}

              {/* Precision Area-Highlight Corner Brackets on active target */}
              {isCurrent && (
                <path
                  d={`M ${st.target.x - 10} ${st.target.y + 8} L ${st.target.x - 10} ${st.target.y - 10} L ${st.target.x + 8} ${st.target.y - 10}
                      M ${st.target.x + st.target.w - 8} ${st.target.y - 10} L ${st.target.x + st.target.w + 10} ${st.target.y - 10} L ${st.target.x + st.target.w + 10} ${st.target.y + 8}
                      M ${st.target.x - 10} ${st.target.y + st.target.h - 8} L ${st.target.x - 10} ${st.target.y + st.target.h + 10} L ${st.target.x + 8} ${st.target.y + st.target.h + 10}
                      M ${st.target.x + st.target.w - 8} ${st.target.y + st.target.h + 10} L ${st.target.x + st.target.w + 10} ${st.target.y + st.target.h + 10} L ${st.target.x + st.target.w + 10} ${st.target.y + st.target.h - 8}`}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Numbered step badge */}
              <circle
                cx={st.target.x - 6}
                cy={st.target.y - 6}
                r={isCurrent ? 13 : 10}
                fill={st.color}
                stroke="#ffffff"
                strokeWidth="2"
              />
              <text
                x={st.target.x - 6}
                y={st.target.y - 2}
                textAnchor="middle"
                fill="#ffffff"
                fontSize={isCurrent ? '12' : '10'}
                fontWeight="700"
              >
                {st.step}
              </text>
            </g>
          );
        })}

        {/* Glowing curved bridge arrow connecting active highlighted image region -> 2D Flowchart Card! */}
        {pairedWith2D && bridgeTarget && (
          <path
            key={`bridge-${clampedIdx}`}
            d={buildBridgeArrowPath(b, bridgeTarget)}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="3.2"
            strokeDasharray="8 6"
            strokeLinecap="round"
            markerEnd="url(#ages-bridge-arrow)"
            style={{ filter: 'drop-shadow(0 0 8px rgba(56,189,248,0.8))' }}
          />
        )}
      </svg>

      {/* Interactive Follow-the-Click Target Hitbox: clicking the highlighted control advances to the next step */}
      {followClick && !pairedWith2D && current && (
        <button
          type="button"
          data-aegis-interactive="true"
          onClick={() => {
            triggerHaptic('success');
            if (clampedIdx < steps.length - 1) {
              setStepIndex(clampedIdx + 1);
            } else {
              onClose();
            }
          }}
          style={{
            left: Math.max(4, b.x - 8),
            top: Math.max(4, b.y - 8),
            width: Math.max(36, b.w + 16),
            height: Math.max(28, b.h + 16),
          }}
          title={clampedIdx < steps.length - 1 ? `Click to advance to Step ${clampedIdx + 2}` : 'Click to finish guide'}
          className="fixed z-30 rounded-xl border-2 border-[#d96b52] bg-[#d96b52]/10 hover:bg-[#d96b52]/20 cursor-pointer pointer-events-auto transition shadow-[0_0_24px_rgba(217,107,82,0.45)]"
        >
          <span className="absolute -bottom-7 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-[#141418]/95 border border-[#d96b52]/60 text-[10.5px] font-medium text-[#f4f4f6] whitespace-nowrap shadow-lg">
            {clampedIdx < steps.length - 1 ? `Click here · Step ${clampedIdx + 1}/${steps.length} -> Next` : 'Click here · Final step'}
          </span>
        </button>
      )}

      {/* Smoothly Gliding HeyClicky-Style Named Ages Cursor */}
      <div
        style={{
          transform: `translate(${curX}px, ${curY}px)`,
          transition: 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="absolute left-0 top-0 z-40"
      >
        <svg width="26" height="28" viewBox="0 0 26 28" style={{ filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.55))' }}>
          <path
            d="M3 2 L3 21 L8.2 16.6 L11.6 24.6 L15 23.2 L11.7 15.4 L18.4 15 Z"
            fill={current.color}
            stroke="#ffffff"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
        <span
          style={{ backgroundColor: current.color }}
          className="absolute left-5 top-5 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold text-white whitespace-nowrap shadow-lg"
        >
          Ages · {current.label.slice(0, 18)}
        </span>
      </div>

      {/* Floating HeyClicky-style Warm Amber Follow-Up Chips (top-center below toolbar) */}
      {!pairedWith2D && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-2 pointer-events-auto" data-aegis-interactive="true">
          {[
            `Walk through ${title.slice(0, 26)}`,
            'Compare key components',
            'Quiz me on these steps',
          ].map((chip, idx) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIndex(idx % Math.max(1, steps.length));
              }}
              className="px-3 py-1 rounded-full bg-[#fef3c7]/95 hover:bg-[#fde68a] border border-[#f59e0b]/55 text-[#78350f] text-[11px] font-medium shadow-md transition"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Warm Paper Callout Card beside active target (shown in standalone Annotate mode; hidden when 2D card is right beside it) */}
      {!pairedWith2D && (
        <div
          style={{ left: calloutLeft, top: calloutTop, transition: 'all 0.4s cubic-bezier(0.22,1,0.36,1)' }}
          data-aegis-interactive="true"
          className="absolute z-40 w-[290px] rounded-2xl bg-[#f7f3e8]/96 border border-[#d6ccba] p-3.5 text-[#1c1917] shadow-2xl pointer-events-auto"
        >
          <div className="flex items-center gap-2">
            <span
              style={{ backgroundColor: current.color }}
              className="w-5 h-5 rounded-full text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0"
            >
              {current.step}
            </span>
            <span className="text-[13.5px] font-bold truncate" style={{ fontFamily: "'Architects Daughter', 'Patrick Hand', 'Segoe Print', cursive" }}>
              {current.label}
            </span>
          </div>
          <p className="text-[12px] text-[#334155] mt-1.5 leading-snug">{current.explanation || current.note}</p>

          <div className="mt-3 pt-2 border-t border-[#e2dac8] flex items-center justify-between text-[11px]">
            <span className="font-mono text-[#78716c]">
              {clampedIdx + 1} / {steps.length}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  setPlaying(false);
                  setStepIndex(clampedIdx - 1);
                }}
                disabled={clampedIdx === 0}
                className="p-1 rounded hover:bg-black/10 disabled:opacity-30"
                title="Previous step"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setPlaying((p) => !p)}
                className="p-1 rounded bg-[#1c1917] text-white hover:bg-black"
                title={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={() => {
                  setPlaying(false);
                  setStepIndex(clampedIdx + 1);
                }}
                disabled={clampedIdx >= steps.length - 1}
                className="p-1 rounded hover:bg-black/10 disabled:opacity-30"
                title="Next step"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setStepIndex(0);
                  setPlaying(true);
                }}
                className="p-1 rounded hover:bg-black/10"
                title="Replay sequence"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setVoiceOn((v) => !v)}
                className="p-1 rounded hover:bg-black/10"
                title={voiceOn ? 'Mute narration' : 'Enable narration'}
              >
                {voiceOn ? <Volume2 className="w-3.5 h-3.5 text-[#3380FF]" /> : <VolumeX className="w-3.5 h-3.5 text-[#78716c]" />}
              </button>
              <button onClick={onClose} className="p-1 rounded hover:bg-red-500/15 text-red-700" title="Clear annotations">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Sequenced Caption + Playback Controls Bar (works in BOTH Annotate & Paired 2D mode!) */}
      <div className="fixed bottom-[76px] left-1/2 -translate-x-1/2 z-40 max-w-[760px] w-[92vw] rounded-2xl bg-[#fcf9f2]/95 border border-[#1e2430]/25 px-4 py-2.5 shadow-2xl backdrop-blur-md flex items-center gap-3 pointer-events-auto" data-aegis-interactive="true">
        <div
          style={{ backgroundColor: current.color }}
          className="w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold text-white border border-[#1e2430]/25"
        >
          {current.step}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-[#1e2430]">
            <span className="px-1.5 py-0.5 rounded-full bg-[#1e2430] text-[#fcf9f2] text-[9.5px] font-bold shrink-0">
              2D Tutor
            </span>
            <span
              className="truncate"
              style={{ fontFamily: "'Architects Daughter', 'Patrick Hand', cursive" }}
            >
              {title} · {current.label}
            </span>
            <div className="flex gap-1">
              {steps.map((_, i) => (
                <i
                  key={i}
                  className={`h-1 w-3.5 rounded-full transition-all ${i <= clampedIdx ? 'bg-[#2563eb]' : 'bg-[#1e2430]/15'}`}
                />
              ))}
            </div>
          </div>
          <div className="text-[12.5px] text-[#334155] leading-snug mt-0.5 truncate">{current.explanation || current.note}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0 text-[#1e2430]">
          {!pairedWith2D && (
            <button
              type="button"
              onClick={() => {
                const next = !followClick;
                setFollowClick(next);
                setPlaying(!next);
              }}
              className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border transition mr-1 ${
                followClick
                  ? 'bg-[#d96b52] text-white border-[#d96b52]'
                  : 'bg-[#1e2430]/10 text-[#1e2430] border-[#1e2430]/20 hover:bg-[#1e2430]/15'
              }`}
              title="Toggle Follow-the-Click spotlight vs auto-advance"
            >
              {followClick ? 'Follow-Click' : 'Auto-Play'}
            </button>
          )}
          <button
            onClick={() => {
              setPlaying(false);
              setStepIndex(clampedIdx - 1);
            }}
              disabled={clampedIdx === 0}
              className="p-1.5 rounded-lg hover:bg-[#1e2430]/10 disabled:opacity-30"
              title="Previous step"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setPlaying((p) => !p)}
              className="p-1.5 rounded-lg bg-[#2563eb] text-white hover:bg-[#1d4ed8]"
              title={playing ? 'Pause' : 'Play'}
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={() => {
                setPlaying(false);
                setStepIndex(clampedIdx + 1);
              }}
              disabled={clampedIdx >= steps.length - 1}
              className="p-1.5 rounded-lg hover:bg-[#1e2430]/10 disabled:opacity-30"
              title="Next step"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setVoiceOn((v) => !v)}
              className="p-1.5 rounded-lg hover:bg-[#1e2430]/10"
              title={voiceOn ? 'Mute voice' : 'Unmute voice'}
            >
              {voiceOn ? <Volume2 className="w-3.5 h-3.5 text-[#2563eb]" /> : <VolumeX className="w-3.5 h-3.5 text-[#64748b]" />}
            </button>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400" title="Close walkthrough">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
