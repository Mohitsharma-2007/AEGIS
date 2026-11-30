import React, { useEffect, useRef, useState } from 'react';
import { COLOR_LOOK_PRESETS } from './motionTemplates.js';
import type { AudioFxConfig, ColorGradingConfig, ColorWheelPoint, VisualEffectCategory, VisualEffectItem } from './motionTypes.js';

interface ScopesCanvasProps {
  grading: ColorGradingConfig;
}

const ScopesCanvas: React.FC<ScopesCanvasProps> = ({ grading }) => {
  const [scopeMode, setScopeMode] = useState<'histogram' | 'waveform' | 'parade' | 'vectorscope'>('parade');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#0a0b0c';
    ctx.fillRect(0, 0, W, H);

    // Reference grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (H / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const expShift = grading.exposure * 18;
    const contScale = 1 + grading.contrast / 120;
    const rBoost = 1 + grading.temperature / 150 + grading.wheels.midtones.amount * Math.cos((grading.wheels.midtones.hue * Math.PI) / 180);
    const bBoost = 1 - grading.temperature / 150;
    const gBoost = 1 - grading.tint / 150;

    if (scopeMode === 'vectorscope') {
      const cx = W / 2;
      const cy = H / 2;
      const rad = Math.min(W, H) * 0.4;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();
      // Skin-tone axis
      ctx.strokeStyle = 'rgba(255,199,64,0.35)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(-0.65) * rad, cy + Math.sin(-0.65) * rad);
      ctx.stroke();
      const satRad = rad * Math.max(0.1, (1 + grading.saturation / 100) * 0.55);
      for (let i = 0; i < 90; i++) {
        const ang = (i / 90) * Math.PI * 2;
        const rr = satRad * (0.45 + 0.5 * Math.sin(ang * 3 + grading.exposure));
        ctx.fillStyle = i % 3 === 0 ? 'rgba(60,230,172,0.55)' : 'rgba(183,154,232,0.45)';
        ctx.fillRect(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, 2, 2);
      }
      return;
    }

    const drawChannel = (color: string, xStart: number, width: number, gain: number) => {
      ctx.fillStyle = color;
      for (let x = 0; x < width; x += 2) {
        const u = x / width;
        const bell = Math.exp(-Math.pow((u - 0.52) * 2.3 * contScale, 2));
        const val = Math.max(0.05, Math.min(0.96, bell * gain + (expShift / 100) * 0.35 + Math.sin(u * 19) * 0.05));
        const hPx = val * (H - 8);
        ctx.fillRect(xStart + x, H - hPx - 3, 1.5, hPx);
      }
    };

    if (scopeMode === 'parade') {
      const seg = W / 3;
      drawChannel('rgba(255,110,110,0.65)', 2, seg - 4, rBoost);
      drawChannel('rgba(105,217,155,0.65)', seg + 2, seg - 4, gBoost);
      drawChannel('rgba(120,175,255,0.65)', seg * 2 + 2, seg - 4, bBoost);
    } else if (scopeMode === 'histogram') {
      drawChannel('rgba(255,110,110,0.38)', 0, W, rBoost);
      drawChannel('rgba(105,217,155,0.38)', 0, W, gBoost);
      drawChannel('rgba(120,175,255,0.38)', 0, W, bBoost);
    } else {
      drawChannel('rgba(247,248,245,0.58)', 0, W, (rBoost + gBoost + bBoost) / 3);
    }
  }, [grading, scopeMode]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[10px]">
        <span style={{ color: 'var(--motion-dim)' }}>Live Scope</span>
        <div className="inline-flex rounded border overflow-hidden" style={{ borderColor: 'var(--motion-border-subtle)' }}>
          {(['parade', 'waveform', 'histogram', 'vectorscope'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setScopeMode(m)}
              className="px-1.5 py-0.5 capitalize"
              style={{
                background: scopeMode === m ? 'var(--motion-raised)' : 'var(--motion-panel)',
                color: scopeMode === m ? 'var(--motion-accent)' : 'var(--motion-dim)',
              }}
            >
              {m === 'vectorscope' ? 'Vec' : m}
            </button>
          ))}
        </div>
      </div>
      <canvas ref={canvasRef} width={260} height={84} className="w-full h-[84px] rounded border" style={{ borderColor: 'var(--motion-border-subtle)' }} />
    </div>
  );
};

const PolarColorWheel: React.FC<{ label: string; value: ColorWheelPoint; onChange: (next: ColorWheelPoint) => void }> = ({ label, value, onChange }) => {
  const rad = (value.hue * Math.PI) / 180;
  const px = 28 + Math.cos(rad) * value.amount * 22;
  const py = 28 + Math.sin(rad) * value.amount * 22;
  const handlePick = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.buttons === 0 && e.type !== 'pointerdown') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = ((e.clientX - rect.left) / rect.width) * 56 - 28;
    const dy = ((e.clientY - rect.top) / rect.height) * 56 - 28;
    const amt = Math.min(1, Math.hypot(dx, dy) / 22);
    const hue = Math.round((((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360);
    onChange({ ...value, hue, amount: Number(amt.toFixed(2)) });
  };
  return (
    <div className="flex flex-col items-center gap-1">
      <svg
        width={56}
        height={56}
        viewBox="0 0 56 56"
        className="rounded-full cursor-crosshair select-none"
        style={{
          background: 'conic-gradient(from 90deg, #ff5b5b, #ffc740, #69d99b, #38bdf8, #b79ae8, #ff5b5b)',
          boxShadow: 'inset 0 0 14px rgba(10,11,12,0.72)',
        }}
        onPointerDown={handlePick}
        onPointerMove={handlePick}
        onDoubleClick={() => onChange({ hue: 0, amount: 0, luma: 0 })}
      >
        <circle cx={28} cy={28} r={27} fill="none" stroke="rgba(255,255,255,0.22)" />
        <circle cx={px} cy={py} r={4} fill="#ffffff" stroke="#0c0d0e" strokeWidth={1.5} />
      </svg>
      <span className="text-[10px]" style={{ color: 'var(--motion-muted)' }}>
        {label}
      </span>
    </div>
  );
};

interface ColorGradingSectionProps {
  grading: ColorGradingConfig;
  onChange: (next: ColorGradingConfig) => void;
}

export const ColorGradingSection: React.FC<ColorGradingSectionProps> = ({ grading, onChange }) => {
  return (
    <div className="space-y-3 text-[11px]">
      <ScopesCanvas grading={grading} />

      {/* Look Presets */}
      <div className="space-y-1">
        <div className="text-[10px]" style={{ color: 'var(--motion-dim)' }}>Look LUT Presets</div>
        <div className="grid grid-cols-2 gap-1">
          {COLOR_LOOK_PRESETS.map((look) => (
            <button
              key={look.id}
              type="button"
              onClick={() => onChange({ ...grading, presetId: look.id, ...look.patch })}
              className="px-2 py-1 rounded text-left text-[10.5px] border truncate"
              style={{
                background: grading.presetId === look.id ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                borderColor: grading.presetId === look.id ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                color: grading.presetId === look.id ? 'var(--motion-accent)' : 'var(--motion-text)',
              }}
            >
              {look.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Color Wheels */}
      <div className="grid grid-cols-3 gap-2 pt-1">
        <PolarColorWheel label="Shadows" value={grading.wheels.shadows} onChange={(shadows) => onChange({ ...grading, wheels: { ...grading.wheels, shadows } })} />
        <PolarColorWheel label="Midtones" value={grading.wheels.midtones} onChange={(midtones) => onChange({ ...grading, wheels: { ...grading.wheels, midtones } })} />
        <PolarColorWheel label="Highlights" value={grading.wheels.highlights} onChange={(highlights) => onChange({ ...grading, wheels: { ...grading.wheels, highlights } })} />
      </div>

      {/* Primary Grade Sliders */}
      <div className="space-y-1.5">
        {(
          [
            ['exposure', 'Exposure', -2, 2, 0.05],
            ['contrast', 'Contrast', -100, 100, 1],
            ['saturation', 'Saturation', -100, 100, 1],
            ['temperature', 'Temperature', -100, 100, 1],
            ['tint', 'Tint', -100, 100, 1],
            ['vignette', 'Vignette', 0, 100, 1],
          ] as const
        ).map(([key, lbl, min, max, step]) => (
          <label key={key} className="block space-y-0.5">
            <div className="flex justify-between text-[10.5px]">
              <span style={{ color: 'var(--motion-muted)' }}>{lbl}</span>
              <span className="om-tabular">{grading[key]}</span>
            </div>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={grading[key]}
              onChange={(e) => onChange({ ...grading, [key]: Number(e.target.value) })}
              className="w-full accent-[#00ff08]"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

interface VisualFxRackProps {
  effects: VisualEffectItem[];
  onChange: (next: VisualEffectItem[]) => void;
}

export const VisualFxRack: React.FC<VisualFxRackProps> = ({ effects, onChange }) => {
  const [cat, setCat] = useState<VisualEffectCategory>('essentials');
  const filtered = effects.filter((e) => e.category === cat);
  return (
    <div className="space-y-2.5 text-[11px]">
      <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg border" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
        {(
          [
            ['essentials', 'Core'],
            ['retro', 'Retro'],
            ['print', 'Print'],
            ['art', 'Art'],
          ] as const
        ).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setCat(id)}
            className="py-1 rounded text-[10.5px] font-medium"
            style={{
              background: cat === id ? 'var(--motion-raised)' : 'transparent',
              color: cat === id ? 'var(--motion-accent)' : 'var(--motion-dim)',
            }}
          >
            {lbl}
          </button>
        ))}
      </div>

      <div className="space-y-1.5">
        {filtered.map((fx) => (
          <div key={fx.id} className="rounded-lg border p-2 space-y-1.5" style={{ background: 'var(--motion-inset)', borderColor: fx.enabled ? 'var(--motion-accent)' : 'var(--motion-border-subtle)' }}>
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--motion-strong)' }}>{fx.label}</span>
              <button
                type="button"
                onClick={() => onChange(effects.map((x) => (x.id === fx.id ? { ...x, enabled: !x.enabled } : x)))}
                className="px-2 py-0.5 rounded text-[10px] font-medium"
                style={{
                  background: fx.enabled ? 'var(--motion-accent)' : 'var(--motion-panel)',
                  color: fx.enabled ? '#0c0d0e' : 'var(--motion-dim)',
                }}
              >
                {fx.enabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {fx.enabled && (
              <label className="block space-y-0.5 text-[10px]">
                <div className="flex justify-between">
                  <span style={{ color: 'var(--motion-dim)' }}>Intensity</span>
                  <span className="om-tabular">{fx.intensity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={fx.intensity}
                  onChange={(e) => onChange(effects.map((x) => (x.id === fx.id ? { ...x, intensity: Number(e.target.value) } : x)))}
                  className="w-full accent-[#00ff08]"
                />
              </label>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

interface AudioFxRackProps {
  audioFx: AudioFxConfig;
  volume: number;
  onChange: (nextFx: AudioFxConfig, nextVolume?: number) => void;
}

export const AudioFxRack: React.FC<AudioFxRackProps> = ({ audioFx, volume, onChange }) => (
  <div className="space-y-2 text-[11px]">
    <label className="flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
      <span>Auto-Duck Under Voiceover</span>
      <input type="checkbox" checked={audioFx.autoDuck} onChange={(e) => onChange({ ...audioFx, autoDuck: e.target.checked })} className="accent-[#00ff08]" />
    </label>
    {(
      [
        ['Gain Volume', Math.round(volume * 100), 0, 150, (v: number) => onChange(audioFx, v / 100)],
        ['EQ Low (dB)', audioFx.eqLow, -12, 12, (v: number) => onChange({ ...audioFx, eqLow: v })],
        ['EQ High (dB)', audioFx.eqHigh, -12, 12, (v: number) => onChange({ ...audioFx, eqHigh: v })],
        ['Compressor (dB)', audioFx.compressorThreshold, -40, 0, (v: number) => onChange({ ...audioFx, compressorThreshold: v })],
        ['Reverb Mix %', audioFx.reverbMix, 0, 100, (v: number) => onChange({ ...audioFx, reverbMix: v })],
      ] as const
    ).map(([lbl, val, min, max, setter]) => (
      <label key={lbl} className="block space-y-0.5 text-[10.5px]">
        <div className="flex justify-between">
          <span style={{ color: 'var(--motion-muted)' }}>{lbl}</span>
          <span className="om-tabular">{val}</span>
        </div>
        <input type="range" min={min} max={max} value={val} onChange={(e) => setter(Number(e.target.value))} className="w-full accent-[#b79ae8]" />
      </label>
    ))}
  </div>
);
