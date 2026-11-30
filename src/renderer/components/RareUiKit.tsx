import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  SkipBack,
  SkipForward,
  Command,
  Trash2,
} from 'lucide-react';
import { MermaidDiagram } from './MermaidDiagram.js';

export interface WebSearchResultCardItem {
  rank: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  favicon?: string;
}

/* ============================================================================
 * 1. RareUI WebSearch Showcase (used in both Notch and Main Application)
 * ========================================================================== */
export const RareWebSearchPanel: React.FC<{
  query: string;
  loading?: boolean;
  provider?: string;
  results: WebSearchResultCardItem[];
  error?: string;
  compact?: boolean;
  onSearch?: (q: string) => void;
  onOpenUrl?: (url: string) => void;
}> = ({ query, loading, provider, results, error, compact, onSearch, onOpenUrl }) => {
  const [draft, setDraft] = useState(query);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  useEffect(() => {
    setDraft(query);
  }, [query]);

  return (
    <div
      className={`rounded-2xl bg-[#111218]/95 border border-white/[0.1] overflow-hidden flex flex-col ${
        compact ? 'p-2.5 gap-2' : 'p-3.5 gap-3'
      }`}
    >
      {/* Top Search Pill Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-wider text-[#9898a1]">
          <span className={`w-2 h-2 rounded-full ${loading ? 'bg-[#38bdf8] animate-ping' : 'bg-emerald-400'}`} />
          <Globe className="w-3 h-3 text-[#38bdf8]" />
          <span>Web Search</span>
          {provider && !/freepi|web/i.test(provider) && (
            <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06] text-[9px] text-[#7dd3fc]">{provider}</span>
          )}
        </div>
        {results.length > 0 && (
          <div className="flex items-center -space-x-1.5">
            {results.slice(0, 5).map((r, i) => (
              <div
                key={`${r.domain}-${i}`}
                className="w-5 h-5 rounded-full bg-[#1a1c24] border border-white/15 flex items-center justify-center overflow-hidden shadow"
              >
                {r.favicon ? (
                  <img src={r.favicon} alt={r.domain} className="w-3.5 h-3.5 object-contain" />
                ) : (
                  <Globe className="w-2.5 h-2.5 text-[#8c8c96]" />
                )}
              </div>
            ))}
            <span className="pl-3 text-[10px] font-mono text-[#8c8c96]">{results.length} sources</span>
          </div>
        )}
      </div>

      {/* Interactive Search Bar (when onSearch is supplied) */}
      {onSearch && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) onSearch(draft.trim());
          }}
          className="flex items-center gap-1.5 px-2.5 h-8 rounded-xl bg-black/45 border border-white/[0.1] focus-within:border-[#38bdf8]/55 transition"
        >
          <Search className="w-3.5 h-3.5 text-[#7c7c85] shrink-0" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search the web..."
            className="flex-1 bg-transparent text-[11.5px] text-[#ededef] placeholder:text-[#5f5f68] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !draft.trim()}
            className="px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white text-[10px] font-semibold transition active:scale-95 disabled:opacity-40"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Search'}
          </button>
        </form>
      )}

      {/* Animated Shimmer Loading Skeleton */}
      {loading && (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-11 rounded-xl bg-white/[0.04] border border-white/[0.05] animate-pulse"
              style={{ animationDelay: `${i * 90}ms` }}
            />
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-400/25 text-[11px] text-red-200 font-mono">
          {error}
        </div>
      )}

      {/* Live Source Pills & Expandable Result Cards */}
      {!loading && results.length > 0 && (
        <div className={`space-y-1.5 overflow-y-auto pr-0.5 ${compact ? 'max-h-[175px]' : 'max-h-[280px]'}`}>
          {results.map((item, idx) => {
            const isOpen = expandedIdx === idx;
            return (
              <div
                key={`${item.url}-${idx}`}
                onClick={() => setExpandedIdx(isOpen ? null : idx)}
                className={`group rounded-xl p-2 border cursor-pointer transition-all duration-200 ${
                  isOpen
                    ? 'bg-white/[0.08] border-[#38bdf8]/45'
                    : 'bg-white/[0.03] hover:bg-white/[0.065] border-white/[0.06]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-4 h-4 rounded-md bg-white/[0.08] text-[9.5px] font-mono font-bold text-[#7dd3fc] flex items-center justify-center shrink-0">
                      {item.rank}
                    </span>
                    {item.favicon && (
                      <img src={item.favicon} alt="" className="w-3.5 h-3.5 rounded-sm shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-[#F6F3EF] truncate">{item.title}</div>
                      <div className="text-[9.5px] font-mono text-[#7c7c85] truncate">{item.domain}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onOpenUrl) onOpenUrl(item.url);
                      else window.open(item.url, '_blank', 'noopener,noreferrer');
                    }}
                    className="p-1 rounded-lg bg-white/[0.05] hover:bg-[#38bdf8]/20 text-[#9898a1] hover:text-[#7dd3fc] shrink-0 transition"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
                {item.snippet && (
                  <p
                    className={`mt-1.5 text-[10.5px] leading-relaxed text-[#b4b4be] ${
                      isOpen ? '' : 'line-clamp-2'
                    }`}
                  >
                    {item.snippet}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 2. RareUI AIStatus Orb + Shimmer Pill (Notch & Main App)
 * ========================================================================== */
export const RareAiStatus: React.FC<{
  phase: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking' | 'searching';
  detail?: string;
  compact?: boolean;
}> = ({ phase, detail, compact }) => {
  const palette: Record<string, { dot: string; ring: string; label: string; text: string }> = {
    standby: { dot: '#7c7c85', ring: 'rgba(124,124,133,0.2)', label: 'Standby', text: '#9898a1' },
    listening: { dot: '#38bdf8', ring: 'rgba(56,189,248,0.32)', label: 'Listening', text: '#7dd3fc' },
    thinking: { dot: '#a78bfa', ring: 'rgba(167,139,250,0.32)', label: 'Thinking', text: '#c4b5fd' },
    searching: { dot: '#2dd4bf', ring: 'rgba(45,212,191,0.32)', label: 'Searching Web', text: '#5eead4' },
    working: { dot: '#d96b52', ring: 'rgba(217,107,82,0.35)', label: 'Working', text: '#f3a693' },
    speaking: { dot: '#f5b544', ring: 'rgba(245,181,68,0.32)', label: 'Speaking', text: '#fde68a' },
  };
  const cfg = palette[phase] || palette.standby;
  const active = phase !== 'standby';

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.04] backdrop-blur-md transition-all duration-300 ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-[11px]'
      }`}
      style={{ boxShadow: active ? `0 0 18px ${cfg.ring}` : undefined }}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        {active && (
          <span
            className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
            style={{ backgroundColor: cfg.dot }}
          />
        )}
        <span className="relative inline-flex rounded-full h-2 w-2" style={{ backgroundColor: cfg.dot }} />
      </span>
      <span className="font-mono font-semibold uppercase tracking-wider shrink-0" style={{ color: cfg.text }}>
        {cfg.label}
      </span>
      {detail && <span className="text-[#c4c4ce] truncate max-w-[200px]">{detail}</span>}
    </div>
  );
};

/* ============================================================================
 * 3. RareUI CodeBlock (Line numbers, language header, spring copy button)
 * ========================================================================== */
export const RareCodeBlock: React.FC<{ code: string; language?: string }> = ({ code, language = 'text' }) => {
  const [copied, setCopied] = useState(false);
  const lines = code.replace(/\n$/, '').split('\n');

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2 rounded-xl bg-[#0b0c10] border border-white/[0.09] overflow-hidden shadow-lg">
      <div className="h-8 px-3 bg-white/[0.03] border-b border-white/[0.07] flex items-center justify-between text-[10.5px] font-mono">
        <div className="flex items-center gap-2">
          <span className="flex gap-1">
            <span className="w-2 h-2 rounded-full bg-[#ff5f56]/75" />
            <span className="w-2 h-2 rounded-full bg-[#ffbd2e]/75" />
            <span className="w-2 h-2 rounded-full bg-[#27c93f]/75" />
          </span>
          <span className="text-[#8c8c96] uppercase">{language}</span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] transition active:scale-95 ${
            copied
              ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
              : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.08] text-[#c4c4ce]'
          }`}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <div className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed">
        {lines.map((line, idx) => (
          <div key={idx} className="flex gap-3 hover:bg-white/[0.03] rounded px-1">
            <span className="select-none text-[#4f5260] text-right w-6 shrink-0">{idx + 1}</span>
            <span className="text-[#e6e7ee] whitespace-pre">{line || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. RareUI StepPlayer (Interactive playback stepper for Overlay & Agents)
 * ========================================================================== */
export const RareStepPlayer: React.FC<{
  steps: Array<{ title: string; detail?: string }>;
  activeIndex: number;
  onChange: (idx: number) => void;
  autoPlayMs?: number;
}> = ({ steps, activeIndex, onChange, autoPlayMs = 2600 }) => {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing || steps.length <= 1) return;
    const iv = setInterval(() => {
      onChange((activeIndex + 1) % steps.length);
    }, autoPlayMs);
    return () => clearInterval(iv);
  }, [playing, activeIndex, steps.length, autoPlayMs, onChange]);

  if (!steps.length) return null;
  const current = steps[Math.min(activeIndex, steps.length - 1)];

  return (
    <div className="rounded-xl bg-[#12131a]/95 border border-white/[0.1] p-2.5 space-y-2 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange((activeIndex - 1 + steps.length) % steps.length)}
            className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-[#ededef] transition active:scale-95"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="p-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white transition active:scale-95"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onChange((activeIndex + 1) % steps.length)}
            className="p-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-[#ededef] transition active:scale-95"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>
        <span className="font-mono text-[10px] text-[#9898a1]">
          Step {activeIndex + 1} / {steps.length}
        </span>
      </div>

      {/* Progress Segmented Rail */}
      <div className="flex gap-1">
        {steps.map((_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onChange(i)}
            className={`h-1.5 flex-1 rounded-full transition-all duration-300 ${
              i === activeIndex ? 'bg-[#d96b52]' : i < activeIndex ? 'bg-[#38bdf8]/70' : 'bg-white/[0.1]'
            }`}
          />
        ))}
      </div>

      <div className="text-[11.5px]">
        <div className="font-semibold text-[#F6F3EF] truncate">{current.title}</div>
        {current.detail && <div className="text-[10.5px] text-[#9898a1] line-clamp-2 mt-0.5">{current.detail}</div>}
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. RareUI GridReveal (Staggered Geometric Tile Reveal for Overlay 2D/3D)
 * ========================================================================== */
export const RareGridReveal: React.FC<{
  revealKey: string;
  children: React.ReactNode;
  className?: string;
}> = ({ revealKey, children, className = '' }) => {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
    const t = setTimeout(() => setRevealed(true), 50);
    return () => clearTimeout(t);
  }, [revealKey]);

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {children}
      <div
        className={`pointer-events-none absolute inset-0 z-40 grid grid-cols-6 grid-rows-4 transition-opacity duration-500 ${
          revealed ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {Array.from({ length: 24 }, (_, idx) => (
          <div
            key={idx}
            className="bg-[#0e0e12] border border-white/[0.04] transition-all duration-500"
            style={{
              transitionDelay: `${(idx % 6) * 32 + Math.floor(idx / 6) * 40}ms`,
              transform: revealed ? 'scale(0.15)' : 'scale(1)',
              opacity: revealed ? 0 : 0.92,
            }}
          />
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. Interactive Aegis Input Suite (DurationPicker, OtpInput, PasswordInput,
 *    ThemeSelector, DeleteButton, Looseleaf TaskList)
 * ========================================================================== */
export const RareDurationPicker: React.FC<{
  minutes: number;
  onChange: (minutes: number) => void;
}> = ({ minutes, onChange }) => {
  const presets = [5, 15, 25, 45, 60];
  return (
    <div className="inline-flex items-center gap-1.5 rounded-xl bg-black/35 border border-white/[0.1] px-2 py-1">
      <Clock className="w-3.5 h-3.5 text-[#a78bfa]" />
      <button
        type="button"
        onClick={() => onChange(Math.max(1, minutes - 5))}
        className="w-5 h-5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-xs font-mono text-white"
      >
        −
      </button>
      <span className="font-mono text-xs font-bold text-[#ededef] min-w-[44px] text-center">{minutes}m</span>
      <button
        type="button"
        onClick={() => onChange(Math.min(180, minutes + 5))}
        className="w-5 h-5 rounded-md bg-white/[0.08] hover:bg-white/[0.16] text-xs font-mono text-white"
      >
        +
      </button>
      <div className="hidden sm:flex items-center gap-1 pl-1 border-l border-white/[0.08]">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition ${
              minutes === p ? 'bg-[#a78bfa] text-[#0b0b0e] font-bold' : 'text-[#8c8c96] hover:text-white'
            }`}
          >
            {p}m
          </button>
        ))}
      </div>
    </div>
  );
};

export const RareOtpInput: React.FC<{
  length?: number;
  value: string;
  onChange: (val: string) => void;
  onComplete?: (val: string) => void;
}> = ({ length = 6, value, onChange, onComplete }) => {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const chars = Array.from({ length }, (_, i) => value[i] || '');

  const setChar = (idx: number, ch: string) => {
    const clean = ch.replace(/[^a-zA-Z0-9]/g, '').slice(-1);
    const nextArr = [...chars];
    nextArr[idx] = clean;
    const joined = nextArr.join('');
    onChange(joined);
    if (clean && idx < length - 1) refs.current[idx + 1]?.focus();
    if (joined.length === length && onComplete) onComplete(joined);
  };

  return (
    <div className="inline-flex items-center gap-1.5">
      {chars.map((c, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          value={c}
          maxLength={1}
          onChange={(e) => setChar(idx, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !c && idx > 0) {
              refs.current[idx - 1]?.focus();
            }
          }}
          className="w-8 h-10 text-center font-mono text-sm font-bold rounded-xl bg-[#16171f] border border-white/[0.12] focus:border-[#d96b52] focus:ring-2 focus:ring-[#d96b52]/30 text-[#ededef] focus:outline-none transition"
        />
      ))}
    </div>
  );
};

export const RarePasswordInput: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}> = ({ value, onChange, placeholder = 'sk-...', className = '' }) => {
  const [visible, setVisible] = useState(false);
  const strength = Math.min(4, Math.floor((value || '').length / 8));
  const bars = ['#f43f5e', '#f59e0b', '#38bdf8', '#34d399'];

  return (
    <div className={`space-y-1 ${className}`}>
      <div className="relative flex items-center">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full pl-3 pr-9 py-1.5 rounded-lg bg-[#17171b] border border-white/[0.09] focus:border-[#d96b52]/70 text-xs text-[#ededef] focus:outline-none transition"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute right-2 p-1 rounded text-[#7c7c85] hover:text-[#ededef] transition"
        >
          {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      </div>
      {value.length > 0 && (
        <div className="flex gap-1">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-0.5 flex-1 rounded-full transition-colors"
              style={{ backgroundColor: i < strength ? bars[Math.max(0, strength - 1)] : 'rgba(255,255,255,0.08)' }}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const RareThemeSelector: React.FC<{
  value: string;
  onChange: (themeId: string) => void;
}> = ({ value, onChange }) => {
  const themes = [
    { id: 'obsidian', name: 'Obsidian Coral', bg: '#0e0e11', accent: '#d96b52' },
    { id: 'looseleaf', name: 'Looseleaf Warm', bg: '#211d18', accent: '#e5c97a' },
    { id: 'blueprint', name: 'Blueprint Grid', bg: '#0b1629', accent: '#38bdf8' },
    { id: 'studio', name: 'Studio Emerald', bg: '#0e1d18', accent: '#34d399' },
    { id: 'light', name: 'Paper Light', bg: '#faf8f4', accent: '#c8563c' },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
      {themes.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            style={active ? { borderColor: t.accent, boxShadow: `0 0 0 1px ${t.accent}55` } : undefined}
            className={`p-2 rounded-xl border text-left transition-all active:scale-95 ${
              active ? 'bg-white/[0.09]' : 'border-white/[0.08] bg-[#141419] hover:border-white/[0.2]'
            }`}
          >
            <div
              className="h-7 rounded-lg mb-1.5 border border-black/20 flex items-center justify-between px-1.5"
              style={{ backgroundColor: t.bg }}
            >
              {active ? (
                <Check className="w-3 h-3" style={{ color: t.accent }} />
              ) : (
                <span className="w-2 h-2 rounded-full opacity-25" style={{ backgroundColor: t.accent }} />
              )}
              <span className="w-3 h-3 rounded-full shadow" style={{ backgroundColor: t.accent }} />
            </div>
            <div className="text-[11px] font-medium text-[#ededef] truncate">{t.name}</div>
          </button>
        );
      })}
    </div>
  );
};

export const RareDeleteButton: React.FC<{
  onConfirm: () => void;
  label?: string;
  compact?: boolean;
}> = ({ onConfirm, label = 'Delete', compact }) => {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 2600);
    return () => clearTimeout(t);
  }, [confirming]);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (confirming) {
          setConfirming(false);
          onConfirm();
        } else {
          setConfirming(true);
        }
      }}
      className={`inline-flex items-center gap-1 rounded-lg border transition-all duration-200 active:scale-95 ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${
        confirming
          ? 'bg-red-500 border-red-400 text-white font-semibold shadow-[0_0_14px_rgba(239,68,68,0.45)]'
          : 'bg-white/[0.04] hover:bg-red-500/15 border-white/[0.08] hover:border-red-400/35 text-[#8c8c96] hover:text-red-300'
      }`}
    >
      <Trash2 className="w-3 h-3" />
      <span>{confirming ? 'Confirm?' : label}</span>
    </button>
  );
};

export const LooseleafTaskList: React.FC<{
  tasks: Array<{ id: string; text: string; done: boolean }>;
  onAdd: (text: string) => void;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
}> = ({ tasks, onAdd, onToggle, onDelete }) => {
  const [draft, setDraft] = useState('');
  return (
    <div className="flex flex-col gap-1.5 h-full min-h-0">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          onAdd(draft.trim());
          setDraft('');
        }}
        className="flex items-center gap-1 px-2 h-6 rounded-lg bg-black/12 shrink-0"
      >
        <Plus className="w-3 h-3 opacity-70" />
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add task..."
          className="flex-1 bg-transparent text-[10.5px] placeholder:text-black/50 focus:outline-none"
        />
      </form>
      <div className="flex-1 overflow-y-auto space-y-1">
        {tasks.map((t) => (
          <div
            key={t.id}
            onClick={() => onToggle(t.id)}
            className={`group flex items-center gap-1.5 px-2 py-1 rounded-lg bg-black/[0.08] hover:bg-black/[0.13] text-[10.5px] cursor-pointer transition-all duration-200 ${
              t.done ? 'opacity-55 scale-[0.99]' : ''
            }`}
          >
            <span
              className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 transition ${
                t.done ? 'bg-[#14181a] border-[#14181a] text-[#8DB89A]' : 'border-black/35'
              }`}
            >
              {t.done && <Check className="w-2.5 h-2.5" />}
            </span>
            <span className={`flex-1 truncate ${t.done ? 'line-through' : ''}`}>{t.text}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(t.id);
              }}
              className="opacity-0 group-hover:opacity-80 hover:!opacity-100 text-black/80 px-0.5 transition"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

/* Helper: Render inline markdown tokens (bold, italic, strikethrough, inline code, links) */
function renderInlineMarkdown(text: string): React.ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|`[^`\n]+`|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((tok, idx) => {
    if (!tok) return null;
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#f5f5f7]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return (
        <em key={idx} className="italic text-[#d4d4dc]">
          {tok.slice(1, -1)}
        </em>
      );
    }
    if (tok.startsWith('~~') && tok.endsWith('~~') && tok.length > 4) {
      return (
        <del key={idx} className="line-through text-[#7c7c85]">
          {tok.slice(2, -2)}
        </del>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.07] font-mono text-[11.5px] text-[#f09b87]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 hover:text-sky-300 underline underline-offset-2"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

function renderMarkdownProseBlock(block: string, blockKey: string): React.ReactNode {
  const lines = block.replace(/\r\n/g, '\n').split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule (---, ***, ___)
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`${blockKey}-hr-${i}`} className="my-3 border-white/[0.09]" />);
      i++;
      continue;
    }

    // Headings (# to ####)
    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      const cls =
        level === 1
          ? 'text-[17px] font-bold text-white tracking-tight mt-3 mb-1.5'
          : level === 2
            ? 'text-[15px] font-semibold text-[#f5f5f7] tracking-tight mt-3 mb-1'
            : level === 3
              ? 'text-[13.5px] font-semibold text-[#f09b87] mt-2.5 mb-1'
              : 'text-[12.5px] font-semibold text-[#d4d4dc] mt-2 mb-0.5';
      nodes.push(
        <div key={`${blockKey}-h-${i}`} className={cls}>
          {renderInlineMarkdown(text)}
        </div>,
      );
      i++;
      continue;
    }

    // Markdown Table (header | separator | rows)
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = parseCells(raw);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseCells(lines[i]));
        i++;
      }
      nodes.push(
        <div key={`${blockKey}-tbl-${i}`} className="my-2 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#101015]">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.04]">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-semibold text-[#f4f4f6]">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b border-white/[0.05] last:border-0 hover:bg-white/[0.02]">
                  {r.map((cell, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-[#d4d4dc]">
                      {renderInlineMarkdown(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote (> ...)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      nodes.push(
        <blockquote
          key={`${blockKey}-bq-${i}`}
          className="my-2 pl-3 border-l-2 border-[#d96b52]/65 text-[#b4b4be] italic space-y-1"
        >
          {quoteLines.map((ql, qi) => (
            <div key={qi}>{renderInlineMarkdown(ql)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list (- / * / •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      nodes.push(
        <ul key={`${blockKey}-ul-${i}`} className="my-1.5 pl-4 space-y-1 list-disc marker:text-[#d96b52]">
          {items.map((it, ii) => (
            <li key={ii} className="text-[#e4e4e7] leading-relaxed">
              {renderInlineMarkdown(it)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list (1. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      nodes.push(
        <ol key={`${blockKey}-ol-${i}`} className="my-1.5 pl-5 space-y-1 list-decimal marker:text-[#d96b52] marker:font-mono marker:text-[11px]">
          {items.map((it, ii) => (
            <li key={ii} className="text-[#e4e4e7] leading-relaxed">
              {renderInlineMarkdown(it)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s?|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i++;
    }
    if (para.length > 0) {
      nodes.push(
        <p key={`${blockKey}-p-${i}`} className="leading-relaxed text-[#e4e4e7]">
          {para.map((pl, pi) => (
            <React.Fragment key={pi}>
              {pi > 0 && <br />}
              {renderInlineMarkdown(pl)}
            </React.Fragment>
          ))}
        </p>,
      );
    }
  }

  return nodes;
}

/* Helper: Render styled markdown with live SVG Mermaid diagrams and RareCodeBlock */
export const RichMarkdownMessage: React.FC<{ content: string }> = ({ content }) => {
  const segments = content.split(/(```[^\n]*\n[\s\S]*?```)/g);
  return (
    <div className="space-y-1.5 text-[13.5px]">
      {segments.map((seg, i) => {
        const fence = seg.match(/^```([a-zA-Z0-9_-]*)(?:[ \t]+([^\n]*))?\n([\s\S]*?)```$/);
        if (fence) {
          const lang = (fence[1] || 'code').toLowerCase().trim();
          const titleHint = (fence[2] || '').trim();
          const codeBody = fence[3] || '';
          if (lang === 'mermaid' || lang === 'mmd') {
            return <MermaidDiagram key={i} code={codeBody} title={titleHint || 'Diagram'} compact />;
          }
          return <RareCodeBlock key={i} language={lang || 'code'} code={codeBody} />;
        }
        if (!seg.trim()) return null;
        return (
          <div key={i} className="space-y-1.5">
            {renderMarkdownProseBlock(seg, `seg-${i}`)}
          </div>
        );
      })}
    </div>
  );
};

export const AegisQuickInputCard: React.FC<{
  kind: 'duration' | 'otp' | 'password';
  title: string;
  onSubmit: (value: string) => void;
}> = ({ kind, title, onSubmit }) => {
  const [dur, setDur] = useState(25);
  const [otp, setOtp] = useState('');
  const [pwd, setPwd] = useState('');

  return (
    <div className="rounded-xl bg-[#15161e] border border-[#d96b52]/35 p-3 space-y-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F6F3EF]">
        <Command className="w-3.5 h-3.5 text-[#d96b52]" />
        <span>{title}</span>
      </div>
      {kind === 'duration' && (
        <div className="flex items-center justify-between gap-2">
          <RareDurationPicker minutes={dur} onChange={setDur} />
          <button
            type="button"
            onClick={() => onSubmit(`${dur} minutes`)}
            className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white text-xs font-semibold"
          >
            Set Timer
          </button>
        </div>
      )}
      {kind === 'otp' && (
        <RareOtpInput value={otp} onChange={setOtp} onComplete={(code) => onSubmit(code)} />
      )}
      {kind === 'password' && (
        <div className="flex items-start gap-2">
          <RarePasswordInput value={pwd} onChange={setPwd} placeholder="Enter secret / key..." className="flex-1" />
          <button
            type="button"
            onClick={() => pwd.trim() && onSubmit(pwd.trim())}
            className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white text-xs font-semibold"
          >
            Submit
          </button>
        </div>
      )}
    </div>
  );
};
