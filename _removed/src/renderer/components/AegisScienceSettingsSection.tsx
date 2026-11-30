import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, FlaskConical, RefreshCw } from 'lucide-react';
import type { AegisScienceDeepPanel } from './AegisScienceStudio.js';

interface ScienceRuntimeStatus {
  ok?: boolean;
  status?: string;
  port?: number;
  url?: string;
  lastError?: string;
}

interface AegisScienceSettingsSectionProps {
  onOpenSciencePanel: (panel: AegisScienceDeepPanel) => void;
}

/**
 * Single-source-of-truth pointer inside Ages Settings.
 * All Aegis Science settings (Skills, Scientific Tools, MCP Connectors, AlphaFold 2,
 * Compute, Sandbox, Models, Usage) live in ONE place — directly inside the Aegis
 * Science right sidebar (Customize / Settings tab) — avoiding duplicate settings panels.
 */
export const AegisScienceSettingsSection: React.FC<AegisScienceSettingsSectionProps> = ({
  onOpenSciencePanel,
}) => {
  const [runtime, setRuntime] = useState<ScienceRuntimeStatus | null>(null);

  const loadRuntime = useCallback(async () => {
    try {
      const rt = await fetch('/api/science/runtime/status').then((r) => r.json() as Promise<ScienceRuntimeStatus>);
      setRuntime(rt);
    } catch {
      /* engine offline */
    }
  }, []);

  useEffect(() => {
    void loadRuntime();
  }, [loadRuntime]);

  const running = runtime?.ok === true && runtime.status === 'running';

  return (
    <section id="aegis-science-settings" className="aegis-science space-y-2.5 pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FlaskConical className="w-3.5 h-3.5 text-[var(--ages-accent)]" />
          <h3 className="text-xs font-medium text-[var(--ages-secondary)] uppercase tracking-wider">Aegis Science</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--ages-muted)]">
            <span className={`w-1.5 h-1.5 rounded-full ${running ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            <span>{running ? `Engine Active · :${runtime?.port || 4328}` : 'Engine Offline'}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadRuntime()}
            title="Refresh engine status"
            className="p-1.5 rounded-lg text-[var(--ages-secondary)] hover:text-[var(--ages-ink)] hover:bg-white/[0.06] transition"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--ages-hairline)] bg-[var(--ages-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-medium text-[var(--ages-ink)]">Managed directly inside Aegis Science</div>
          <p className="text-[11px] text-[var(--ages-muted)]">
            Skills, AlphaFold 2 &amp; bio-tools MCP connectors, compute kernels, sandbox, and research model controls live in the Aegis Science sidebar Settings tab (no duplicate settings).
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenSciencePanel('connectors')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] text-white text-xs font-medium transition shrink-0"
        >
          <span>Open Science Settings</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  );
};
