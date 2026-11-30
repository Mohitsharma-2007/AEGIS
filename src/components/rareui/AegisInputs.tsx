import React, { useRef, useState } from 'react';
import { Check, Clock, Eye, EyeOff, Moon, ShieldCheck, Compass, Sun, Trash2 } from 'lucide-react';

/**
 * 1. RareUI DurationPicker — tactile hours/minutes/seconds stepper for Aegis timers & focus sessions.
 */
export const DurationPicker: React.FC<{
  totalSeconds: number;
  onChange: (nextSeconds: number) => void;
  compact?: boolean;
}> = ({ totalSeconds, onChange, compact = false }) => {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const presets = [5, 15, 25, 45];

  return (
    <div className={`inline-flex flex-col gap-1.5 ${compact ? 'text-[10px]' : 'text-xs'}`}>
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/35 border border-white/[0.12]">
        <Clock className="w-3 h-3 text-[#d96b52]" />
        <button
          type="button"
          onClick={() => onChange(Math.max(60, totalSeconds - 300))}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] hover:bg-white/[0.18] font-mono text-[#ededef]"
        >
          -5m
        </button>
        <span className="font-mono font-bold tabular-nums text-[#F6F3EF] px-1">
          {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
        </span>
        <button
          type="button"
          onClick={() => onChange(Math.min(180 * 60, totalSeconds + 300))}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] hover:bg-white/[0.18] font-mono text-[#ededef]"
        >
          +5m
        </button>
      </div>
      {!compact && (
        <div className="flex items-center gap-1">
          {presets.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChange(m * 60)}
              className={`px-2 py-0.5 rounded-full font-mono text-[10px] border transition ${
                mins === m && secs === 0
                  ? 'bg-[#d96b52]/25 border-[#d96b52]/60 text-white'
                  : 'bg-white/[0.04] border-white/[0.08] text-[#8c8c96] hover:text-white'
              }`}
            >
              {m}m
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * 2. RareUI OtpInput — segmented 6-digit OTP / approval code input with paste & auto-advance.
 */
export const OtpInput: React.FC<{
  length?: number;
  value: string;
  onChange: (code: string) => void;
  onComplete?: (code: string) => void;
}> = ({ length = 6, value, onChange, onComplete }) => {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, i) => value[i] || '');

  const setDigit = (idx: number, char: string) => {
    const clean = char.replace(/\D/g, '').slice(-1);
    const nextArr = [...digits];
    nextArr[idx] = clean;
    const joined = nextArr.join('');
    onChange(joined);
    if (clean && idx < length - 1) refs.current[idx + 1]?.focus();
    if (joined.length === length && !nextArr.includes('')) onComplete?.(joined);
  };

  return (
    <div
      className="inline-flex items-center gap-1.5"
      onPaste={(e) => {
        const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
        if (!pasted) return;
        e.preventDefault();
        onChange(pasted);
        if (pasted.length === length) onComplete?.(pasted);
      }}
    >
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          inputMode="numeric"
          maxLength={1}
          onChange={(e) => setDigit(i, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !d && i > 0) refs.current[i - 1]?.focus();
          }}
          className={`w-9 h-10 text-center font-mono text-sm font-bold rounded-xl border bg-[#121319] text-[#F6F3EF] focus:outline-none transition-all ${
            d ? 'border-[#d96b52]/70 shadow-[0_0_12px_rgba(217,107,82,0.22)]' : 'border-white/[0.12] focus:border-sky-400/70'
          }`}
        />
      ))}
    </div>
  );
};

/**
 * 3. RareUI PasswordInput — revealable secret/API-key input with live strength indicator.
 */
export const PasswordInput: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}> = ({ value, onChange, placeholder = 'sk-...', className = '' }) => {
  const [visible, setVisible] = useState(false);
  const strength = value.length === 0 ? 0 : value.length < 12 ? 1 : value.length < 28 ? 2 : 3;

  return (
    <div className={`space-y-1 ${className}`}>
      <div className="relative flex items-center">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full pr-9 pl-3 py-1.5 rounded-lg bg-[#17171b] border border-white/[0.1] focus:border-[#d96b52]/65 text-xs text-[#ededef] font-mono focus:outline-none transition"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="absolute right-2 p-1 rounded text-[#8c8c96] hover:text-white transition"
          aria-label={visible ? 'Hide secret' : 'Show secret'}
        >
          {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      </div>
      {value.length > 0 && (
        <div className="flex items-center gap-1">
          {[1, 2, 3].map((lvl) => (
            <span
              key={lvl}
              className={`h-0.5 flex-1 rounded-full transition-all ${
                strength >= lvl
                  ? lvl === 3
                    ? 'bg-emerald-400'
                    : lvl === 2
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                  : 'bg-white/[0.08]'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * 4. RareUI ThemeSelector — animated segmented surface/theme mode switcher.
 */
export const ThemeSelector: React.FC<{
  value: 'obsidian' | 'blueprint' | 'looseleaf';
  onChange: (next: 'obsidian' | 'blueprint' | 'looseleaf') => void;
}> = ({ value, onChange }) => {
  const options: Array<{ id: 'obsidian' | 'blueprint' | 'looseleaf'; label: string; icon: React.ReactNode }> = [
    { id: 'obsidian', label: 'Obsidian', icon: <Moon className="w-3 h-3" /> },
    { id: 'blueprint', label: 'Blueprint', icon: <Compass className="w-3 h-3" /> },
    { id: 'looseleaf', label: 'Looseleaf', icon: <Sun className="w-3 h-3" /> },
  ];

  return (
    <div className="inline-flex items-center p-0.5 rounded-xl bg-[#13141a] border border-white/[0.1] gap-0.5">
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all duration-200 ${
              active
                ? 'bg-[#d96b52] text-white shadow-[0_4px_14px_rgba(217,107,82,0.35)]'
                : 'text-[#8c8c96] hover:text-[#ededef]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
};

/**
 * 5. RareUI DeleteButton — morphing 2-step safe confirm destructive delete button.
 */
export const DeleteButton: React.FC<{
  onConfirm: () => void;
  label?: string;
  compact?: boolean;
}> = ({ onConfirm, label = 'Delete', compact = false }) => {
  const [arming, setArming] = useState(false);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (!arming) {
          setArming(true);
          setTimeout(() => setArming(false), 2600);
          return;
        }
        setArming(false);
        onConfirm();
      }}
      className={`inline-flex items-center gap-1 rounded-lg border font-medium transition-all duration-200 ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${
        arming
          ? 'bg-red-500/85 border-red-400 text-white shadow-[0_0_16px_rgba(239,68,68,0.45)] scale-[1.03]'
          : 'bg-white/[0.05] hover:bg-red-500/20 border-white/[0.1] hover:border-red-400/40 text-[#a1a1aa] hover:text-red-200'
      }`}
    >
      <Trash2 className="w-3 h-3" />
      <span>{arming ? 'Confirm?' : label}</span>
    </button>
  );
};

/**
 * 6. RareUI + Looseleaf TaskList — tactile spring-animated checklist with ruled paper feel & live progress.
 */
export interface RareTaskItem {
  id: string;
  text: string;
  done: boolean;
}

export const TaskList: React.FC<{
  items: RareTaskItem[];
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  theme?: 'looseleaf' | 'obsidian';
}> = ({ items, onToggle, onDelete, theme = 'looseleaf' }) => {
  const isLight = theme === 'looseleaf';
  return (
    <div className="space-y-1">
      {items.map((t) => (
        <div
          key={t.id}
          onClick={() => onToggle(t.id)}
          className={`group flex items-center gap-2 px-2 py-1 rounded-lg text-[10.5px] cursor-pointer transition-all duration-200 ${
            isLight
              ? 'bg-black/[0.08] hover:bg-black/[0.14] text-[#14181a]'
              : 'bg-white/[0.04] hover:bg-white/[0.09] text-[#ededef]'
          } ${t.done ? 'opacity-60' : ''}`}
        >
          <span
            className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border transition-all shrink-0 ${
              t.done
                ? 'bg-[#14181a] border-[#14181a] text-white scale-95'
                : isLight
                  ? 'border-black/35 bg-white/40'
                  : 'border-white/30 bg-black/30'
            }`}
          >
            {t.done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
          </span>
          <span className={`flex-1 truncate transition-all ${t.done ? 'line-through' : ''}`}>{t.text}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(t.id);
            }}
            className="opacity-0 group-hover:opacity-80 hover:!opacity-100 px-1 transition"
            aria-label="Remove task"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
};

/**
 * Interactive Aegis Input Request Card — renders live when Aegis asks for a duration, OTP, or secret input.
 */
export const AegisInputRequestCard: React.FC<{
  kind: 'duration' | 'otp' | 'password';
  title: string;
  onSubmit: (value: string) => void;
}> = ({ kind, title, onSubmit }) => {
  const [dur, setDur] = useState(25 * 60);
  const [otp, setOtp] = useState('');
  const [pwd, setPwd] = useState('');

  return (
    <div className="rounded-xl p-3 bg-[#14151d] border border-[#d96b52]/35 space-y-2">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F6F3EF]">
        <ShieldCheck className="w-3.5 h-3.5 text-[#d96b52]" />
        <span>{title}</span>
      </div>
      {kind === 'duration' && (
        <div className="flex items-center justify-between gap-2">
          <DurationPicker totalSeconds={dur} onChange={setDur} />
          <button
            type="button"
            onClick={() => onSubmit(`${Math.round(dur / 60)} minutes`)}
            className="px-3 py-1.5 rounded-lg bg-[#d96b52] text-white text-xs font-semibold"
          >
            Confirm
          </button>
        </div>
      )}
      {kind === 'otp' && <OtpInput value={otp} onChange={setOtp} onComplete={(c) => onSubmit(c)} />}
      {kind === 'password' && (
        <div className="flex items-center gap-2">
          <PasswordInput value={pwd} onChange={setPwd} className="flex-1" placeholder="Enter secret value..." />
          <button
            type="button"
            onClick={() => pwd && onSubmit(pwd)}
            className="px-3 py-1.5 rounded-lg bg-[#d96b52] text-white text-xs font-semibold"
          >
            Save
          </button>
        </div>
      )}
    </div>
  );
};
