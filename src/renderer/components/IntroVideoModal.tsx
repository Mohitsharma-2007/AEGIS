import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Film,
  Layers,
  Mic,
  PenTool,
  Play,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onStartTour?: () => void;
  customVideoUrl?: string;
}

const USE_CASES = [
  {
    id: 'uc-voice-guide',
    tag: 'USE CASE 01 · VOICE + SCREEN',
    title: 'Everyday PC & Browser Guidance in Natural Speech',
    subtitle: 'Hold Ctrl+Alt to speak in Hindi, Hinglish, or English while Aegis highlights exact controls on screen.',
    metrics: ['~200ms STT', 'Zero Menu Clutter', 'Spoken Confirmation'],
    accent: '#d96b52',
    bars: [32, 68, 92, 54, 84, 46, 76, 95, 60, 40, 72, 50],
  },
  {
    id: 'uc-2d-3d',
    tag: 'USE CASE 02 · 2D & 3D DRAWING',
    title: 'Highlight Any Region -> Instant 2D Diagrams or 3D Scenes',
    subtitle: 'Draw over live desktop apps or say "Explain to me in 3D" to render interactive 2D callouts or 3D models.',
    metrics: ['Freehand & Box Crop', '2D Vector Guides', 'Interactive 3D'],
    accent: '#38bdf8',
    bars: [45, 58, 70, 88, 96, 74, 62, 82, 90, 66, 52, 44],
  },
  {
    id: 'uc-agents-oauth',
    tag: 'USE CASE 03 · AUTONOMOUS AGENTS & OAUTH',
    title: 'Multi-Agent Execution + 2,048+ Connectors via Aegis OAuth',
    subtitle: 'Dispatch background jobs, inspect browser/desktop UIA tools, and authenticate apps without third-party caps.',
    metrics: ['155 Native Tools', 'Live JobID Stream', 'Usage Metering'],
    accent: '#34d399',
    bars: [50, 72, 64, 86, 78, 94, 80, 68, 88, 74, 60, 82],
  },
];

export const IntroVideoModal: React.FC<Props> = ({ open, onClose, onStartTour, customVideoUrl }) => {
  const [activeSlide, setActiveSlide] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [uploadedVideoSrc, setUploadedVideoSrc] = useState<string>('');

  useEffect(() => {
    if (!open || !playing || uploadedVideoSrc || customVideoUrl) return;
    const id = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % USE_CASES.length);
    }, 4500);
    return () => window.clearInterval(id);
  }, [open, playing, uploadedVideoSrc, customVideoUrl]);

  if (!open) return null;

  const current = USE_CASES[activeSlide] || USE_CASES[0];
  const videoSrc = uploadedVideoSrc || customVideoUrl || '';

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-4xl rounded-2xl bg-[#0e0e11] border border-white/[0.1] shadow-[0_32px_90px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Top Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07] bg-[#141418]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#d96b52]/15 border border-[#d96b52]/35 flex items-center justify-center">
              <Film className="w-4 h-4 text-[#d96b52]" />
            </div>
            <div>
              <div className="text-[13px] font-semibold text-[#f4f4f6]">Aegis Intro &amp; Use-Cases Motion Reel</div>
              <div className="text-[11px] text-[#9898a1]">
                Play your recorded intro video clip or preview live motion use-cases before launching
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] text-[#f4f4f6] cursor-pointer transition">
              <Upload className="w-3.5 h-3.5 text-[#d96b52]" />
              <span>Load Video Clip</span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setUploadedVideoSrc(URL.createObjectURL(file));
                    setPlaying(true);
                  }
                }}
              />
            </label>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.08] transition"
              aria-label="Close intro reel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Motion Reel / Video Stage */}
        <div className="p-5 space-y-4">
          {videoSrc ? (
            <div className="rounded-xl overflow-hidden border border-white/[0.08] bg-black aspect-video flex items-center justify-center">
              <video
                src={videoSrc}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="relative rounded-xl border border-white/[0.08] bg-[#141418] p-6 overflow-hidden">
              <div
                className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl opacity-20"
                style={{ backgroundColor: current.accent }}
              />
              <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-2.5 max-w-xl">
                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono uppercase tracking-wider border"
                    style={{
                      color: current.accent,
                      borderColor: `${current.accent}44`,
                      backgroundColor: `${current.accent}14`,
                    }}
                  >
                    <Sparkles className="w-3 h-3" />
                    {current.tag}
                  </div>
                  <h3 className="text-lg font-semibold text-[#f4f4f6] leading-snug">{current.title}</h3>
                  <p className="text-xs text-[#9898a1] leading-relaxed">{current.subtitle}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {current.metrics.map((m) => (
                      <span
                        key={m}
                        className="px-2.5 py-1 rounded-md bg-[#0e0e11] border border-white/[0.08] text-[11px] text-[#f4f4f6]"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Animated Motion Telemetry Bars */}
                <div className="w-full lg:w-64 rounded-xl bg-[#0e0e11] border border-white/[0.08] p-4 shrink-0">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#9898a1] mb-3">
                    <span>MOTION PIPELINE</span>
                    <span style={{ color: current.accent }}>LIVE</span>
                  </div>
                  <div className="h-24 flex items-end gap-1.5">
                    {current.bars.map((val, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-t transition-all duration-500"
                        style={{
                          height: `${playing ? val : 28}%`,
                          backgroundColor: current.accent,
                          opacity: 0.45 + (idx % 4) * 0.16,
                        }}
                      />
                    ))}
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9898a1]">
                    <span className="inline-flex items-center gap-1">
                      <Mic className="w-3 h-3 text-[#d96b52]" /> Ctrl+Alt
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <PenTool className="w-3 h-3 text-sky-400" /> 2D / 3D
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Layers className="w-3 h-3 text-emerald-400" /> Agents
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Use-Case Selector Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {USE_CASES.map((item, i) => {
              const active = i === activeSlide;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSlide(i);
                    if (uploadedVideoSrc) setUploadedVideoSrc('');
                  }}
                  className={`p-3 rounded-xl border text-left transition ${
                    active
                      ? 'bg-[#141418] border-[#d96b52]/60 text-[#f4f4f6]'
                      : 'bg-[#0e0e11] border-white/[0.07] text-[#9898a1] hover:border-white/[0.15]'
                  }`}
                >
                  <div className="text-[10px] font-mono text-[#d96b52]">{item.tag}</div>
                  <div className="text-xs font-medium text-[#f4f4f6] mt-0.5 line-clamp-1">{item.title}</div>
                </button>
              );
            })}
          </div>

          {/* Footer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {!videoSrc ? (
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-[#f4f4f6]"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{playing ? 'Pause Reel' : 'Play Reel'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setUploadedVideoSrc('')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-[#f4f4f6]"
              >
                <span>Back to Motion Reel</span>
              </button>
            )}

            <div className="flex items-center gap-2">
              {onStartTour && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartTour();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-[#f4f4f6]"
                >
                  <Compass className="w-3.5 h-3.5 text-[#d96b52]" />
                  <span>Take Guided Tour</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-xs font-medium text-white"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Enter Aegis</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
