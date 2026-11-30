import React from 'react';
import { evaluateEase, resolveVariablesInText } from './gsapEngine.js';
import type { CompositionVariable, TimelineElement } from './motionTypes.js';

interface MotionBlockViewProps {
  el: TimelineElement;
  progress: number; // 0..1 inside element duration
  variables: CompositionVariable[];
}

export const MotionBlockRenderer: React.FC<MotionBlockViewProps> = ({ el, progress, variables }) => {
  const p = el.blockParams || {};
  const rv = (k: string, fallback = '') => resolveVariablesInText(String(p[k] ?? fallback), variables);
  const eased = evaluateEase('power3.out', Math.min(1, progress * 1.4));

  if (el.blockType === 'liquid-bg') {
    const primary = rv('primary', '#00ff08');
    const secondary = rv('secondary', '#7652b5');
    const surface = rv('surface', '#0a0b0c');
    const phase = progress * Math.PI * 2;
    const x1 = 22 + Math.cos(phase) * 14;
    const y1 = 28 + Math.sin(phase * 0.8) * 16;
    const x2 = 76 + Math.sin(phase * 1.1) * 14;
    const y2 = 68 + Math.cos(phase * 0.9) * 15;
    return (
      <div
        className="w-full h-full relative overflow-hidden"
        style={{
          background: `radial-gradient(circle at ${x1}% ${y1}%, ${primary}38, transparent 48%), radial-gradient(circle at ${x2}% ${y2}%, ${secondary}44, transparent 52%), ${surface}`,
        }}
      >
        <div
          className="absolute inset-0 opacity-20"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px)',
            backgroundSize: '32px 32px',
          }}
        />
      </div>
    );
  }

  if (el.blockType === 'data-chart') {
    const title = rv('title', 'Revenue ($M)');
    const accent = rv('accent', '#00ff08');
    const rawBars = rv('bars', 'Q1:42, Q2:68, Q3:94, Q4:138');
    const items = rawBars
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((pair) => {
        const [lbl, valStr] = pair.split(':');
        return { label: (lbl || '').trim(), val: Math.max(0, Number(valStr) || 0) };
      });
    const maxVal = Math.max(1, ...items.map((i) => i.val));
    const maxItem = items.reduce((best, cur) => (cur.val > best.val ? cur : best), items[0] || { label: '', val: 0 });
    return (
      <div className="w-full h-full rounded-2xl p-6 flex flex-col justify-between border border-white/15 bg-[#121316]/90 text-[#f7f8f5] shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="text-[22px] font-bold tracking-tight">{title}</div>
          <span className="px-2.5 py-0.5 rounded-full text-[13px] font-mono" style={{ background: `${accent}24`, color: accent }}>
            Peak: {Math.round(maxItem.val * eased)}
          </span>
        </div>
        <div className="flex-1 flex flex-col justify-center gap-3.5 py-2">
          {items.map((item, idx) => {
            const stg = evaluateEase('power3.out', Math.max(0, Math.min(1, progress * 1.8 - idx * 0.12)));
            const wPct = Math.max(4, (item.val / maxVal) * 100 * stg);
            const isLeader = item.label === maxItem.label;
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex justify-between text-[15px] font-medium">
                  <span className="text-[#c0c4bd]">{item.label}</span>
                  <span className="font-mono tabular-nums">{Math.round(item.val * stg)}</span>
                </div>
                <div className="h-5 rounded-md bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-md transition-none"
                    style={{
                      width: `${wPct}%`,
                      background: isLeader ? accent : 'rgba(255,255,255,0.42)',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (el.blockType === 'liquid-glass') {
    const heading = rv('heading', 'Render Throughput');
    const metric = rv('metric', '60 FPS');
    const caption = rv('caption', 'Deterministic GSAP Seek Runtime');
    const accent = rv('accent', '#00ff08');
    return (
      <div
        className="w-full h-full rounded-3xl p-7 flex flex-col justify-between border shadow-2xl"
        style={{
          background: 'linear-gradient(135deg, rgba(255,255,255,0.12), rgba(255,255,255,0.04))',
          backdropFilter: 'blur(24px) saturate(1.5)',
          borderColor: `${accent}66`,
          opacity: 0.25 + 0.75 * eased,
        }}
      >
        <div className="flex items-center justify-between text-[14px] uppercase tracking-wider font-mono" style={{ color: accent }}>
          <span>{heading}</span>
          <span>● LIVE</span>
        </div>
        <div className="text-[64px] font-extrabold tracking-tight text-white font-mono leading-none">{metric}</div>
        <div className="text-[17px] text-[#c0c4bd] truncate">{caption}</div>
      </div>
    );
  }

  if (el.blockType === 'logo-outro') {
    const brand = rv('brand', 'OpenMotion × Aegis');
    const tagline = rv('tagline', 'Write HTML. Ship video.');
    const cta = rv('cta', 'Launch Studio');
    const accent = rv('accent', '#00ff08');
    return (
      <div
        className="w-full h-full rounded-3xl border border-white/15 bg-[#121315]/95 p-8 flex flex-col items-center justify-center text-center gap-4 shadow-2xl"
        style={{ transform: `scale(${0.92 + 0.08 * eased})`, opacity: eased }}
      >
        <div className="text-[54px] font-black tracking-tight text-white">{brand}</div>
        <div className="text-[22px] text-[#c0c4bd]">{tagline}</div>
        <div className="px-6 py-2.5 rounded-full text-[18px] font-bold text-[#121212] mt-2" style={{ background: accent }}>
          {cta}
        </div>
      </div>
    );
  }

  if (el.blockType === 'magnetic-card') {
    const title = rv('title', 'Interactive 3D Stage');
    const subtitle = rv('subtitle', 'Drag, keyframe & grade at 60fps');
    const accent = rv('accent', '#b79ae8');
    const tiltX = Math.sin(progress * Math.PI * 2) * 8;
    const tiltY = Math.cos(progress * Math.PI * 2) * 10;
    return (
      <div
        className="w-full h-full rounded-2xl p-7 border flex flex-col justify-between bg-gradient-to-br from-[#202123] to-[#111213] text-white shadow-2xl"
        style={{
          borderColor: `${accent}88`,
          transform: `rotateX(${tiltX}deg) rotateY(${tiltY}deg)`,
        }}
      >
        <div className="w-11 h-11 rounded-xl flex items-center justify-center font-mono text-lg font-bold text-[#121212]" style={{ background: accent }}>
          3D
        </div>
        <div>
          <div className="text-[28px] font-bold tracking-tight">{title}</div>
          <div className="text-[16px] text-[#a9afa7] mt-1">{subtitle}</div>
        </div>
      </div>
    );
  }

  if (el.blockType === 'portal') {
    const ringColor = rv('ringColor', '#00ff08');
    const count = Math.max(3, Math.min(10, Number(p.rings) || 6));
    return (
      <div className="w-full h-full flex items-center justify-center relative">
        {Array.from({ length: count }).map((_, i) => {
          const phase = ((progress * 1.5 + i / count) % 1);
          const sz = Math.round(phase * 100);
          return (
            <div
              key={i}
              className="absolute rounded-full border-2"
              style={{
                width: `${sz}%`,
                height: `${sz}%`,
                borderColor: ringColor,
                opacity: 1 - phase,
              }}
            />
          );
        })}
      </div>
    );
  }

  if (el.blockType === 'code-typing') {
    const fileName = rv('fileName', 'composition.ts');
    const code = rv('code', 'gsap.timeline().from("#hero", { opacity: 0, y: 40 });');
    const accent = rv('accent', '#cefa29');
    const chars = Math.max(0, Math.min(code.length, Math.floor(code.length * Math.min(1, progress * 1.4))));
    return (
      <div className="w-full h-full rounded-2xl border border-white/15 bg-[#111214] overflow-hidden flex flex-col shadow-2xl font-mono">
        <div className="h-10 px-4 bg-[#202123] border-b border-white/10 flex items-center justify-between text-[13px]">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-[#ff5f56]" />
            <span className="w-3 h-3 rounded-full bg-[#ffbd2e]" />
            <span className="w-3 h-3 rounded-full bg-[#27c93f]" />
            <span className="ml-2 text-[#c0c4bd]">{fileName}</span>
          </div>
          <span style={{ color: accent }}>GSAP 3.13</span>
        </div>
        <div className="flex-1 p-6 text-[22px] leading-relaxed text-[#e6e8e4] whitespace-pre-wrap">
          {code.slice(0, chars)}
          <span className="inline-block w-2.5 h-6 ml-0.5 align-middle" style={{ background: accent }} />
        </div>
      </div>
    );
  }

  if (el.blockType === 'kpi-counter') {
    const prefix = rv('prefix', '$');
    const target = Number(p.target) || 10000;
    const suffix = rv('suffix', '+');
    const label = rv('label', 'Velocity');
    const accent = rv('accent', '#00ff08');
    const val = Math.round(target * evaluateEase('power3.out', Math.min(1, progress * 1.6)));
    return (
      <div className="w-full h-full rounded-2xl border border-white/15 bg-[#141517]/95 p-6 flex flex-col items-center justify-center text-center shadow-2xl">
        <div className="text-[76px] font-black font-mono tabular-nums tracking-tight leading-none" style={{ color: accent }}>
          {prefix}
          {val.toLocaleString()}
          {suffix}
        </div>
        <div className="text-[18px] text-[#c0c4bd] mt-2 font-medium">{label}</div>
      </div>
    );
  }

  return null;
};
