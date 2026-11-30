import React, { useEffect, useId, useState } from 'react';
import { Copy, Download, Maximize2, Minimize2, GitBranch } from 'lucide-react';
import mermaid from 'mermaid';

let mermaidInitialized = false;

function ensureMermaidInit() {
  if (mermaidInitialized) return;
  mermaidInitialized = true;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme: 'base',
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    themeVariables: {
      darkMode: true,
      background: '#141418',
      primaryColor: '#1f2028',
      primaryTextColor: '#f4f4f6',
      primaryBorderColor: '#3a3b48',
      lineColor: '#8e8ea0',
      secondaryColor: '#161820',
      tertiaryColor: '#121319',
      edgeLabelBackground: '#14151b',
      clusterBkg: '#14151c',
      clusterBorder: '#3b3e4c',
      nodeTextColor: '#f4f4f6',
      mainBkg: '#1f2028',
      textColor: '#f4f4f6',
      cScale0: '#1f2430',
      cScale1: '#2a2220',
      cScale2: '#1d2b26',
      cScale3: '#262133',
      cScale4: '#2d261c',
      cScaleLabel0: '#f4f4f6',
      cScaleLabel1: '#f4f4f6',
      cScaleLabel2: '#f4f4f6',
      cScaleLabel3: '#f4f4f6',
      cScaleLabel4: '#f4f4f6',
    },
  });
}

function normalizeMermaidSource(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:mermaid)?\s*/i, '').replace(/```$/, '').trim();
  if (!trimmed) return '';
  // Guard: if a flowchart header was omitted and lines look like `A --> B` or `Node[Label]`, prepend `flowchart TD`
  const hasHeader =
    /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|sankey|xychart|block-beta|architecture-beta|C4Context)/i.test(
      trimmed,
    );
  if (!hasHeader && /(-->|-\.->|==>|\[\s*[^\]]+\s*\])/.test(trimmed)) {
    return `flowchart TD\n${trimmed}`;
  }
  return trimmed;
}

export const MermaidDiagram: React.FC<{
  code: string;
  title?: string;
  compact?: boolean;
}> = ({ code, title, compact = false }) => {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);

  const normalized = normalizeMermaidSource(code);

  useEffect(() => {
    let cancelled = false;
    if (!normalized) {
      setSvg('');
      setError('');
      return;
    }
    ensureMermaidInit();
    const renderId = `aegis-mmd-${reactId}-${Math.random().toString(36).slice(2, 7)}`;
    mermaid
      .render(renderId, normalized)
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSvg('');
          setError(err instanceof Error ? err.message : 'Unable to parse Mermaid diagram');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [normalized, reactId]);

  const downloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'aegis-diagram').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      className={`rounded-xl border border-white/[0.09] bg-[#0c0c10] overflow-hidden ${
        expanded ? 'fixed inset-6 z-50 flex flex-col shadow-2xl' : 'my-2'
      }`}
    >
      <div className="flex items-center justify-between px-3 py-1.5 bg-white/[0.03] border-b border-white/[0.06] text-[10.5px]">
        <span className="inline-flex items-center gap-1.5 font-mono text-[#d4d4dc]">
          <GitBranch className="w-3 h-3 text-[#d96b52]" />
          <span>{title || 'Mermaid Diagram'}</span>
          <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/15 text-[#f09b87] text-[9px] uppercase">MERMAID</span>
        </span>
        <div className="flex items-center gap-1.5 text-[#8c8c96]">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] hover:text-white font-mono"
            title="Zoom out"
          >
            -
          </button>
          <span className="font-mono text-[10px] w-9 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] hover:text-white font-mono"
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(normalized);
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            }}
            className="p-1 rounded hover:bg-white/[0.08] hover:text-white transition"
            title="Copy Mermaid source"
          >
            <Copy className="w-3 h-3" />
          </button>
          {copied && <span className="text-[9.5px] text-emerald-400">Copied</span>}
          {svg && (
            <button
              type="button"
              onClick={downloadSvg}
              className="p-1 rounded hover:bg-white/[0.08] hover:text-white transition"
              title="Download SVG"
            >
              <Download className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded hover:bg-white/[0.08] hover:text-white transition"
            title={expanded ? 'Exit fullscreen' : 'Expand diagram'}
          >
            {expanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
        </div>
      </div>

      <div
        className={`overflow-auto p-4 flex items-center justify-center bg-[radial-gradient(circle_at_top,rgba(217,107,82,0.06),transparent_65%)] ${
          expanded ? 'flex-1' : compact ? 'max-h-[340px]' : 'min-h-[240px] max-h-[540px]'
        }`}
      >
        {svg ? (
          <div
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center top' }}
            className="transition-transform duration-150 [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : error ? (
          <div className="w-full space-y-2 text-left">
            <div className="text-[11px] text-amber-300 font-mono">Diagram preview fallback: {error}</div>
            <pre className="p-3 rounded-lg bg-[#121216] border border-white/[0.06] font-mono text-[11px] text-[#c4c4ce] overflow-x-auto">
              {normalized}
            </pre>
          </div>
        ) : (
          <div className="text-[11px] font-mono text-[#7c7c85]">Rendering diagram…</div>
        )}
      </div>
    </div>
  );
};
