import React, { useState } from 'react';
import { MonitorPlay, RefreshCw, Square } from 'lucide-react';

export interface SandboxStreamConfig {
  url: string;
  label: string;
  target: 'local_vm' | 'azure_vm';
}

export const SandboxStreamCard: React.FC<{
  config: SandboxStreamConfig;
  onStop?: () => void;
}> = ({ config, onStop }) => {
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div
      data-sandbox-stream="true"
      className="mt-3 rounded-2xl bg-[#121217] border border-white/[0.1] overflow-hidden text-xs shadow-xl"
    >
      <div className="h-9 px-3 border-b border-white/[0.07] bg-[#17171d] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MonitorPlay className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
          <span className="font-medium text-[#ededef] truncate">{config.label}</span>
          <span className="font-mono text-[10px] text-[#7c7c85] truncate">{config.url}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1] hover:text-white"
            title="Reload stream"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {onStop && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30"
            >
              <Square className="w-3 h-3" /> Stop
            </button>
          )}
        </div>
      </div>
      <div className="h-[340px] bg-black">
        <iframe
          key={reloadKey}
          src={config.url}
          title={config.label}
          className="w-full h-full border-0"
          allow="clipboard-read; clipboard-write"
        />
      </div>
    </div>
  );
};
