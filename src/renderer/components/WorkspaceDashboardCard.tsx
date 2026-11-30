import React, { useState } from 'react';
import { BarChart3, Download, SlidersHorizontal } from 'lucide-react';

export interface InlineDashboardSpec {
  title: string;
  subtitle?: string;
  kpis: Array<{ label: string; value: string; delta?: string }>;
  bars: Array<{ label: string; value: number; color?: string }>;
  jsonRenderTree?: Array<{
    type: 'metric' | 'callout' | 'list';
    title: string;
    detail: string;
  }>;
}

function downloadArtifact(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/** OpenDashboards + json-render + multi-format export card inside Workspace Chat */
export const WorkspaceDashboardCard: React.FC<{
  spec: InlineDashboardSpec;
  onRefineChart?: (prompt: string) => void;
}> = ({ spec, onRefineChart }) => {
  const [filterText, setFilterText] = useState('');
  const filteredBars = spec.bars.filter((b) =>
    !filterText.trim() ? true : b.label.toLowerCase().includes(filterText.trim().toLowerCase()),
  );
  const maxVal = Math.max(1, ...filteredBars.map((b) => b.value));

  const exportFormat = (fmt: 'csv' | 'md' | 'html' | 'tex') => {
    const slug = spec.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'report';
    if (fmt === 'csv') {
      const csv = ['Label,Value', ...filteredBars.map((b) => `"${b.label}",${b.value}`)].join('\n');
      downloadArtifact(`${slug}.csv`, csv, 'text/csv;charset=utf-8;');
    } else if (fmt === 'md') {
      const md = [
        `# ${spec.title}`,
        spec.subtitle ? `_${spec.subtitle}_` : '',
        '## KPIs',
        ...spec.kpis.map((k) => `- **${k.label}:** ${k.value}`),
        '## Series',
        ...filteredBars.map((b) => `- ${b.label}: ${b.value}`),
      ]
        .filter(Boolean)
        .join('\n');
      downloadArtifact(`${slug}.md`, md, 'text/markdown;charset=utf-8;');
    } else if (fmt === 'tex') {
      const tex = [
        '\\documentclass{article}',
        '\\begin{document}',
        `\\section*{${spec.title.replace(/([_#%$&])/g, '\\$1')}}`,
        '\\begin{tabular}{lr}',
        'Metric & Value \\\\\\hline',
        ...filteredBars.map((b) => `${b.label.replace(/([_#%$&])/g, '\\$1')} & ${b.value} \\\\`),
        '\\end{tabular}',
        '\\end{document}',
      ].join('\n');
      downloadArtifact(`${slug}.tex`, tex, 'application/x-tex;charset=utf-8;');
    } else {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${spec.title}</title><style>body{font-family:system-ui,sans-serif;padding:24px;background:#0e0e11;color:#ededef}table{border-collapse:collapse;margin-top:16px}td,th{border:1px solid #333;padding:8px 12px}</style></head><body><h1>${spec.title}</h1><table><tr><th>Label</th><th>Value</th></tr>${filteredBars.map((b) => `<tr><td>${b.label}</td><td>${b.value}</td></tr>`).join('')}</table></body></html>`;
      downloadArtifact(`${slug}.html`, html, 'text/html;charset=utf-8;');
    }
  };

  return (
    <div
      data-opendashboard-card="true"
      className="mt-3 rounded-2xl bg-[#131318] border border-white/[0.09] p-4 space-y-3.5 text-xs shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-[#ededef] flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5 text-[#d96b52]" />
            <span>{spec.title}</span>
          </div>
          {spec.subtitle && <div className="text-[11px] text-[#7c7c85] mt-0.5">{spec.subtitle}</div>}
        </div>
        <div className="flex items-center gap-1.5">
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter series…"
            className="px-2.5 py-1 rounded-lg bg-[#0c0c0f] border border-white/[0.08] text-[11px] text-[#ededef] w-32"
          />
          {onRefineChart && (
            <button
              type="button"
              onClick={() => onRefineChart(`Update chart "${spec.title}" with deeper breakdown`)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#d4d4dc]"
            >
              <SlidersHorizontal className="w-3 h-3" /> Edit Chart
            </button>
          )}
          <div className="inline-flex items-center gap-1">
            {(['csv', 'md', 'html', 'tex'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => exportFormat(fmt)}
                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded bg-white/[0.05] hover:bg-white/[0.12] font-mono text-[10px] uppercase text-[#a1a1aa]"
                title={`Export ${fmt.toUpperCase()}`}
              >
                <Download className="w-2.5 h-2.5" /> {fmt}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {spec.kpis.map((k) => (
          <div key={k.label} className="rounded-xl bg-[#0d0d11] border border-white/[0.06] p-2.5">
            <div className="text-[10px] text-[#7c7c85]">{k.label}</div>
            <div className="text-sm font-semibold text-[#ededef] mt-0.5 font-mono">{k.value}</div>
            {k.delta && <div className="text-[10px] text-emerald-400 font-mono mt-0.5">{k.delta}</div>}
          </div>
        ))}
      </div>

      {spec.jsonRenderTree && spec.jsonRenderTree.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {spec.jsonRenderTree.map((node, idx) => (
            <div key={idx} className="rounded-xl bg-[#18181f] border border-white/[0.07] p-2.5">
              <div className="font-mono text-[9.5px] uppercase text-[#f09b87]">{node.type}</div>
              <div className="font-medium text-[#ededef] mt-0.5">{node.title}</div>
              <div className="text-[11px] text-[#8c8c96] mt-0.5">{node.detail}</div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl bg-[#0d0d11] border border-white/[0.06] p-3">
        <div className="flex items-end gap-2.5 h-28">
          {filteredBars.map((bar, i) => (
            <div key={bar.label} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
              <span className="font-mono text-[10px] text-[#9898a1]">{bar.value}</span>
              <div
                style={{
                  height: `${Math.max(10, Math.round((bar.value / maxVal) * 76))}px`,
                  backgroundColor: bar.color || (i % 2 === 0 ? '#d96b52' : '#38bdf8'),
                }}
                className="w-full max-w-[44px] rounded-t-md transition-all"
              />
              <span className="font-mono text-[10px] text-[#8c8c96] truncate max-w-full">{bar.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
