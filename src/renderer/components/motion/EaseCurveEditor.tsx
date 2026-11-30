import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { EASE_PRESETS, evaluateEase, parseCustomBezier } from './gsapEngine.js';

interface EaseCurveEditorProps {
  ease: string;
  onChange: (nextEase: string) => void;
}

export const EaseCurveEditor: React.FC<EaseCurveEditorProps> = ({ ease, onChange }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<'p1' | 'p2' | null>(null);

  const isSpring = ease.startsWith('spring(');
  const isWiggle = ease.startsWith('wiggle(');
  const mode: 'curve' | 'spring' | 'wiggle' = isSpring ? 'spring' : isWiggle ? 'wiggle' : 'curve';

  const bez = parseCustomBezier(ease) || [0.22, 1, 0.36, 1];
  const isHold = ease === 'hold';
  const springBounce = isSpring ? Math.max(0.05, Math.min(0.8, Number(ease.match(/spring\(([^)]+)\)/)?.[1]) || 0.32)) : 0.32;
  const wiggleCount = isWiggle ? Math.max(1, Number(ease.match(/wiggle\(\s*(\d+)/)?.[1]) || 3) : 3;

  const size = 184;
  const toSvgX = (nx: number) => nx * size;
  const toSvgY = (ny: number) => (1 - ny) * size;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingHandle || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const viewX = ((e.clientX - rect.left) / rect.width) * 216 - 16;
    const viewY = ((e.clientY - rect.top) / rect.height) * 288 - 52;
    const nx = Math.max(0.01, Math.min(0.99, viewX / size));
    const ny = Math.max(-0.55, Math.min(1.55, 1 - viewY / size));
    const next: [number, number, number, number] =
      draggingHandle === 'p1'
        ? [Number(nx.toFixed(2)), Number(ny.toFixed(2)), bez[2], bez[3]]
        : [bez[0], bez[1], Number(nx.toFixed(2)), Number(ny.toFixed(2))];
    onChange(`custom(M0,0 C${next[0]},${next[1]} ${next[2]},${next[3]} 1,1)`);
  };

  // Sample 40 points of evaluated ease so Curve, Spring & Wiggle all plot smoothly!
  const curvePolyline = Array.from({ length: 41 })
    .map((_, idx) => {
      const u = idx / 40;
      const y = evaluateEase(ease, u);
      return `${toSvgX(u).toFixed(1)},${toSvgY(y).toFixed(1)}`;
    })
    .join(' ');

  const modePresets = EASE_PRESETS.filter((p) => p.mode === mode);

  return (
    <div className="rounded-lg border p-2.5 space-y-2" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
      {/* Mode Switcher: Curve | Spring | Wiggle + Hold */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="inline-flex rounded-md p-0.5 border" style={{ background: 'var(--motion-panel)', borderColor: 'var(--motion-border-subtle)' }}>
          {(['curve', 'spring', 'wiggle'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                if (m === 'curve') onChange('power2.out');
                else if (m === 'spring') onChange(`spring(${springBounce})`);
                else onChange(`wiggle(${wiggleCount}, easeOut)`);
              }}
              className="px-2 py-0.5 rounded text-[10px] font-medium capitalize"
              style={{
                background: mode === m ? 'var(--motion-raised)' : 'transparent',
                color: mode === m ? 'var(--motion-accent)' : 'var(--motion-dim)',
              }}
            >
              {m}
            </button>
          ))}
        </div>

        {mode === 'curve' && (
          <button
            type="button"
            onClick={() => onChange(isHold ? 'power2.out' : 'hold')}
            className="px-2 py-0.5 rounded text-[10px] border"
            style={{
              background: isHold ? 'var(--motion-accent-soft)' : 'var(--motion-panel)',
              borderColor: isHold ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
              color: isHold ? 'var(--motion-accent)' : 'var(--motion-muted)',
            }}
          >
            Hold
          </button>
        )}
      </div>

      {/* Interactive 184x184 (+52px overshoot) Curve Plot */}
      <div className="flex justify-center">
        <svg
          ref={svgRef}
          viewBox="-16 -52 216 288"
          className="w-full max-w-[192px] h-[168px] rounded border select-none cursor-crosshair"
          style={{ background: 'var(--motion-canvas)', borderColor: 'var(--motion-border-subtle)' }}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDraggingHandle(null)}
          onPointerLeave={() => setDraggingHandle(null)}
        >
          {/* Baseline Box & Diagonal Guide */}
          <rect x={0} y={0} width={size} height={size} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
          <line x1={0} y1={size * 0.5} x2={size} y2={size * 0.5} stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
          <line x1={size * 0.5} y1={0} x2={size * 0.5} y2={size} stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
          <line x1={0} y1={size} x2={size} y2={0} stroke="rgba(255,255,255,0.1)" strokeDasharray="4 4" />

          {mode === 'curve' && !isHold && (
            <>
              <line x1={0} y1={size} x2={toSvgX(bez[0])} y2={toSvgY(bez[1])} stroke="#b79ae8" strokeWidth={1.2} strokeOpacity={0.75} />
              <line x1={size} y1={0} x2={toSvgX(bez[2])} y2={toSvgY(bez[3])} stroke="#3ce6ac" strokeWidth={1.2} strokeOpacity={0.75} />
            </>
          )}

          {/* Evaluated Curve */}
          <polyline fill="none" stroke="#00ff08" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" points={curvePolyline} />

          {/* Draggable P1 / P2 Bezier Handles */}
          {mode === 'curve' && !isHold && (
            <>
              <circle
                cx={toSvgX(bez[0])}
                cy={toSvgY(bez[1])}
                r={7}
                fill="#b79ae8"
                stroke="#0c0d0e"
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as SVGElement).setPointerCapture(e.pointerId);
                  setDraggingHandle('p1');
                }}
              />
              <circle
                cx={toSvgX(bez[2])}
                cy={toSvgY(bez[3])}
                r={7}
                fill="#3ce6ac"
                stroke="#0c0d0e"
                strokeWidth={2}
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as SVGElement).setPointerCapture(e.pointerId);
                  setDraggingHandle('p2');
                }}
              />
            </>
          )}
        </svg>
      </div>

      {/* Mode Specific Slider + Preset Dropdown */}
      {mode === 'spring' && (
        <label className="block space-y-1 text-[10.5px]">
          <div className="flex justify-between">
            <span style={{ color: 'var(--motion-muted)' }}>Spring Bounce</span>
            <span className="om-tabular">{Math.round(springBounce * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.05}
            max={0.8}
            step={0.02}
            value={springBounce}
            onChange={(e) => onChange(`spring(${Number(e.target.value).toFixed(2)})`)}
            className="w-full accent-[#00ff08]"
          />
        </label>
      )}

      {mode === 'wiggle' && (
        <label className="block space-y-1 text-[10.5px]">
          <div className="flex justify-between">
            <span style={{ color: 'var(--motion-muted)' }}>Oscillations</span>
            <span className="om-tabular">{wiggleCount}</span>
          </div>
          <input
            type="range"
            min={1}
            max={12}
            step={1}
            value={wiggleCount}
            onChange={(e) => onChange(`wiggle(${Number(e.target.value)}, easeOut)`)}
            className="w-full accent-[#00ff08]"
          />
        </label>
      )}

      <div className="flex items-center gap-1.5">
        <select
          value={modePresets.some((p) => p.gsapEase === ease) ? ease : ''}
          onChange={(e) => {
            if (e.target.value) onChange(e.target.value);
          }}
          className="om-ctrl flex-1 text-[11px]"
        >
          <option value="">Custom ({ease.slice(0, 22)})</option>
          {modePresets.map((p) => (
            <option key={p.id} value={p.gsapEase}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

interface Transform3DCubeGizmoProps {
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  zDepth: number;
  onChange: (patch: { rotationX?: number; rotationY?: number; rotationZ?: number; z?: number }) => void;
}

/** Interactive Pure SVG 3D Cube Orientation Gizmo matching OpenMotion Transform3DCube */
export const Transform3DCubeGizmo: React.FC<Transform3DCubeGizmoProps> = ({ rotationX, rotationY, rotationZ, zDepth, onChange }) => {
  const dragRef = useRef<{ x: number; y: number; rx: number; ry: number; rz: number } | null>(null);

  const projectPoint = (vx: number, vy: number, vz: number) => {
    const rx = (rotationX * Math.PI) / 180;
    const ry = (rotationY * Math.PI) / 180;
    const rz = (rotationZ * Math.PI) / 180;
    // Rotate X
    const y1 = vy * Math.cos(rx) - vz * Math.sin(rx);
    const z1 = vy * Math.sin(rx) + vz * Math.cos(rx);
    // Rotate Y
    const x2 = vx * Math.cos(ry) + z1 * Math.sin(ry);
    const z2 = -vx * Math.sin(ry) + z1 * Math.cos(ry);
    // Rotate Z
    const x3 = x2 * Math.cos(rz) - y1 * Math.sin(rz);
    const y3 = x2 * Math.sin(rz) + y1 * Math.cos(rz);
    const fov = 260;
    const scale = fov / Math.max(90, fov - z2);
    return { x: 66 + x3 * scale, y: 56 + y3 * scale, z: z2 };
  };

  const s = 26;
  const verts = [
    [-s, -s, -s],
    [s, -s, -s],
    [s, s, -s],
    [-s, s, -s],
    [-s, -s, s],
    [s, -s, s],
    [s, s, s],
    [-s, s, s],
  ].map(([x, y, z]) => projectPoint(x, y, z));

  const faces = [
    { idx: [0, 1, 2, 3], color: 'rgba(183,154,232,0.18)', label: 'B' },
    { idx: [4, 5, 6, 7], color: 'rgba(0,255,8,0.22)', label: 'F' },
    { idx: [0, 1, 5, 4], color: 'rgba(60,230,172,0.15)', label: 'T' },
    { idx: [2, 3, 7, 6], color: 'rgba(60,230,172,0.12)', label: 'Bt' },
    { idx: [0, 3, 7, 4], color: 'rgba(255,199,64,0.14)', label: 'L' },
    { idx: [1, 2, 6, 5], color: 'rgba(255,199,64,0.18)', label: 'R' },
  ].sort((a, b) => {
    const az = a.idx.reduce((sum, i) => sum + verts[i].z, 0) / 4;
    const bz = b.idx.reduce((sum, i) => sum + verts[i].z, 0) / 4;
    return az - bz;
  });

  return (
    <div className="rounded-lg border p-2 flex items-center gap-3" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
      <svg
        width={132}
        height={112}
        viewBox="0 0 132 112"
        className="shrink-0 rounded cursor-grab active:cursor-grabbing select-none"
        style={{ background: 'var(--motion-canvas)' }}
        onPointerDown={(e) => {
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, rx: rotationX, ry: rotationY, rz: rotationZ };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          if (e.shiftKey) {
            onChange({ rotationZ: Math.round(dragRef.current.rz + dx * 0.7) });
          } else {
            onChange({
              rotationY: Math.round(dragRef.current.ry + dx * 0.7),
              rotationX: Math.round(dragRef.current.rx - dy * 0.7),
            });
          }
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onWheel={(e) => {
          e.preventDefault();
          onChange({ z: Math.round(zDepth - Math.sign(e.deltaY) * 20) });
        }}
      >
        {faces.map((f) => (
          <polygon
            key={f.label}
            points={f.idx.map((i) => `${verts[i].x.toFixed(1)},${verts[i].y.toFixed(1)}`).join(' ')}
            fill={f.color}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth={1}
          />
        ))}
        <text x={6} y={12} fill="#a9afa7" fontSize={8} fontFamily="monospace">
          Drag 3D · Shift=Roll
        </text>
      </svg>

      <div className="flex-1 min-w-0 space-y-1 text-[10.5px]">
        <div className="flex justify-between">
          <span style={{ color: 'var(--motion-dim)' }}>Rot X / Y</span>
          <span className="om-tabular">{Math.round(rotationX)}° / {Math.round(rotationY)}°</span>
        </div>
        <div className="flex justify-between">
          <span style={{ color: 'var(--motion-dim)' }}>Roll / Z</span>
          <span className="om-tabular">{Math.round(rotationZ)}° / {Math.round(zDepth)}px</span>
        </div>
        <button
          type="button"
          onClick={() => onChange({ rotationX: 0, rotationY: 0, rotationZ: 0, z: 0 })}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
          style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-muted)' }}
        >
          <RotateCcw className="w-2.5 h-2.5" /> Reset 3D
        </button>
      </div>
    </div>
  );
};

interface KeyframeNavRowProps {
  label: string;
  value: number;
  unit?: string;
  hasKeyAtPlayhead: boolean;
  onStepPrev?: () => void;
  onStepNext?: () => void;
  onToggleKeyframe: () => void;
  onChange: (v: number) => void;
  step?: number;
}

export const KeyframeNavRow: React.FC<KeyframeNavRowProps> = ({
  label,
  value,
  unit = '',
  hasKeyAtPlayhead,
  onStepPrev,
  onStepNext,
  onToggleKeyframe,
  onChange,
  step = 1,
}) => (
  <div className="flex items-center gap-1.5 text-[11px]">
    <span className="w-12 truncate" style={{ color: 'var(--motion-dim)' }}>
      {label}
    </span>
    <div className="flex items-center gap-0.5">
      <button type="button" onClick={onStepPrev} className="p-0.5 rounded hover:bg-white/10" title="Previous keyframe">
        <ChevronLeft className="w-3 h-3" />
      </button>
      <button
        type="button"
        onClick={onToggleKeyframe}
        className="w-4 h-4 flex items-center justify-center"
        title={hasKeyAtPlayhead ? 'Update/Remove Keyframe (K)' : 'Add Keyframe at Playhead (K)'}
      >
        <span
          className="om-keyframe-diamond"
          style={{
            background: hasKeyAtPlayhead ? '#b79ae8' : 'transparent',
            border: `1.5px solid ${hasKeyAtPlayhead ? '#b79ae8' : 'var(--motion-dim)'}`,
          }}
        />
      </button>
      <button type="button" onClick={onStepNext} className="p-0.5 rounded hover:bg-white/10" title="Next keyframe">
        <ChevronRight className="w-3 h-3" />
      </button>
    </div>
    <input
      type="number"
      step={step}
      value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
      onChange={(e) => onChange(Number(e.target.value))}
      className="om-ctrl flex-1 min-w-0 text-right pr-1.5 h-[26px]"
    />
    {unit && <span className="w-4 text-[10px] om-tabular" style={{ color: 'var(--motion-dim)' }}>{unit}</span>}
  </div>
);
