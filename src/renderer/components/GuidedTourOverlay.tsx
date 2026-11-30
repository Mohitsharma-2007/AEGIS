import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, X } from 'lucide-react';

export interface TourStop {
  id: string;
  title: string;
  description: string;
  shortcutHint?: string;
  viewTarget?: 'chat' | 'agents' | 'plugins' | 'memory' | 'artifacts' | 'whiteboard' | 'meeting' | 'motion' | 'research' | 'docs';
}

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigateView?: (view: TourStop['viewTarget']) => void;
}

const TOUR_STOPS: TourStop[] = [
  {
    id: 'workspace',
    title: '1. Workspace & API-Ready Models',
    description:
      'Ask questions, run live web searches, inspect code, and switch models via API keys without needing manual Gemini Web MCP setup.',
    shortcutHint: 'Workspace View',
    viewTarget: 'chat',
  },
  {
    id: 'drawing',
    title: '2. 2D & 3D Cursor Drawing + Notch',
    description:
      'Use Ctrl+Alt to highlight a region with the cursor for instant 2D diagrams or ask for 3D to open interactive 3D visuals; use Ctrl+Win for voice dictation.',
    shortcutHint: 'Ctrl+Alt · 2D/3D · Ctrl+Win Dictate',
    viewTarget: 'whiteboard',
  },
  {
    id: 'agents',
    title: '3. Multi-Agent Roster & Live Jobs',
    description:
      'Dispatch tasks to specialized agents, monitor live background jobs synced with the Notch, and preview generated builds or files.',
    shortcutHint: 'Aegis Agents',
    viewTarget: 'agents',
  },
  {
    id: 'plugins',
    title: '4. Plugins, Composio OAuth & 150+ Tools',
    description:
      'Connect apps via Composio OAuth and inspect Aegis native tools, accessibility actions, and connection status in one place.',
    shortcutHint: 'Plugins & OAuth',
    viewTarget: 'plugins',
  },
  {
    id: 'artifacts',
    title: '5. Artifacts Hub, Docs, Slides & Design',
    description:
      'Open generated reports, slides, and design files in dedicated studios with clean obsidian surfaces and instant export.',
    shortcutHint: 'Artifacts Hub',
    viewTarget: 'artifacts',
  },
];

export const GuidedTourOverlay: React.FC<Props> = ({ open, onClose, onNavigateView }) => {
  const [index, setIndex] = useState(0);

  if (!open) return null;

  const stop = TOUR_STOPS[index] || TOUR_STOPS[0];
  const isLast = index === TOUR_STOPS.length - 1;

  const goTo = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TOUR_STOPS.length - 1, nextIdx));
    setIndex(clamped);
    const target = TOUR_STOPS[clamped]?.viewTarget;
    if (target && onNavigateView) onNavigateView(target);
  };

  return (
    <div className="fixed bottom-5 right-5 z-[90] w-[390px] max-w-[calc(100vw-2rem)] rounded-2xl bg-[#141418] border border-[#d96b52]/40 shadow-[0_24px_70px_rgba(0,0,0,0.85)] p-4 text-[#f4f4f6]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#d96b52]/15 border border-[#d96b52]/35 flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4 text-[#d96b52]" />
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-[#d96b52]">
              Guided Tour · {index + 1} of {TOUR_STOPS.length}
            </div>
            <h3 className="text-xs font-semibold text-[#f4f4f6] mt-0.5">{stop.title}</h3>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.08]"
          aria-label="Close guided tour"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <p className="text-xs text-[#a1a1aa] leading-relaxed mt-2.5">{stop.description}</p>

      {stop.shortcutHint && (
        <div className="mt-2.5 px-2.5 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.07] font-mono text-[10.5px] text-[#d4d4dc]">
          {stop.shortcutHint}
        </div>
      )}

      {/* Progress dots */}
      <div className="flex items-center gap-1.5 mt-3.5">
        {TOUR_STOPS.map((s, i) => (
          <button
            key={s.id}
            type="button"
            onClick={() => goTo(i)}
            className={`h-1.5 rounded-full transition-all ${
              i === index ? 'w-6 bg-[#d96b52]' : 'w-2 bg-white/[0.14] hover:bg-white/[0.28]'
            }`}
            aria-label={`Jump to tour step ${i + 1}`}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 mt-3.5 pt-3 border-t border-white/[0.07]">
        <button
          type="button"
          onClick={() => goTo(index - 1)}
          disabled={index === 0}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs text-[#a1a1aa] disabled:opacity-40"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>

        {!isLast ? (
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-xs font-medium text-white"
          >
            <span>Next</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-black"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Finish Tour</span>
          </button>
        )}
      </div>
    </div>
  );
};
