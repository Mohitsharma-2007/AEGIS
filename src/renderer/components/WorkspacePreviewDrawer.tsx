import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Globe,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Send,
  Command,
  Sun,
  Moon,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ThreeDStudio } from '../../overlay/ThreeDStudio.js';
import { MermaidDiagram } from './MermaidDiagram.js';
import { RichMarkdownMessage } from './RareUiKit.js';
import {
  getArtifactVisualStyle,
  triggerArtifactDownload,
  type WorkspaceArtifact,
} from './WorkspaceArtifacts.js';

export interface PreviewBrowserState {
  running: boolean;
  url: string;
  title: string;
  refs: Array<{ ref: string; tag: string; text: string; role: string }>;
  screenshotDataUrl?: string;
}

export interface PreviewExtensionState {
  online?: boolean;
  browser?: string;
  tabs?: Array<{ id: number; title: string; url: string; active: boolean; debugging: boolean }>;
}

interface WorkspacePreviewDrawerProps {
  artifact: WorkspaceArtifact;
  allArtifacts: WorkspaceArtifact[];
  fullScreen: boolean;
  onToggleFullScreen: () => void;
  onSelectArtifact: (art: WorkspaceArtifact) => void;
  onClose: () => void;
  onAskAegis: (prompt: string) => void;
  onUpdateArtifactContent?: (id: string, nextContent: string) => void;
  onDeleteArtifact?: (art: WorkspaceArtifact) => void;
  // Live Browser / Desktop callbacks
  browserState?: PreviewBrowserState;
  browserUrl?: string;
  setBrowserUrl?: (u: string) => void;
  browserLoading?: boolean;
  onBrowserNavigate?: (url: string) => Promise<void>;
  onBrowserBack?: () => Promise<void>;
  onBrowserForward?: () => Promise<void>;
  onBrowserReload?: () => Promise<void>;
  onBrowserScroll?: () => Promise<void>;
  onBrowserClickRef?: (ref: string) => Promise<void>;
  extState?: PreviewExtensionState;
  onSyncExtension?: () => void;
  onCaptureDesktop?: () => Promise<void>;
  onListDesktopWindows?: () => Promise<void>;
  onDesktopUiaSnapshot?: () => Promise<void>;
  desktopResult?: string;
  onOpenOverlay?: () => void;
}

function parseCsvRows(raw: string): string[][] {
  return raw
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((line) => {
      const cells: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    });
}

function parseSlidesFromArtifact(art: WorkspaceArtifact): Array<{ title: string; subtitle?: string; bullets: string[] }> {
  if (art.slides && art.slides.length > 0) return art.slides;
  const text = art.content || '';
  if (!text.trim()) {
    return [
      {
        title: art.title,
        subtitle: 'Aegis Presentation Canvas',
        bullets: ['Ask Aegis below to generate or refine slides for this deck.'],
      },
    ];
  }
  const cleanMd = (s: string) =>
    s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
  const chunks = text.split(/\n---+\n|\n(?=#{1,3}\s+Slide\b)|(?=#{1,2}\s)/i).map((c) => c.trim()).filter(Boolean);
  return chunks.map((chunk, idx) => {
    const lines = chunk.replace(/```[\s\S]*?```/g, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^-{3,}$/.test(l));
    let title = cleanMd((lines[0] || `Slide ${idx + 1}`).replace(/^#+\s*/, ''));
    if (idx === 0 && /^slide\s*1\b[\s:—–-]*(?:title)?$/i.test(title)) {
      title = art.title && !/^slide\s*1/i.test(art.title) ? art.title : 'Presentation Overview';
    } else {
      title = title.replace(/^slide\s*\d+\s*[:—–-]\s*(?:title\s*[:—–-]\s*)?/i, '').trim() || title;
    }
    let subtitle: string | undefined;
    const bullets: string[] = [];
    for (const ln of lines.slice(1)) {
      if (/^[-*•]\s+|^\d+\.\s+/.test(ln)) {
        bullets.push(cleanMd(ln.replace(/^[-*•]\s+/, '').replace(/^\d+\.\s+/, '')));
      } else if (!subtitle && ln.length <= 120) {
        subtitle = cleanMd(ln.replace(/^#+\s*/, ''));
      } else {
        bullets.push(cleanMd(ln.replace(/^#+\s*/, '')));
      }
    }
    return { title, subtitle, bullets: bullets.length ? bullets : ['Key highlight'] };
  });
}

export const WorkspacePreviewDrawer: React.FC<WorkspacePreviewDrawerProps> = ({
  artifact,
  allArtifacts,
  fullScreen,
  onToggleFullScreen,
  onSelectArtifact,
  onClose,
  onAskAegis,
  onUpdateArtifactContent,
  onDeleteArtifact,
  browserState,
  browserUrl = '',
  setBrowserUrl,
  browserLoading = false,
  onBrowserNavigate,
  onBrowserBack,
  onBrowserForward,
  onBrowserReload,
  onBrowserScroll,
  onBrowserClickRef,
  extState,
  onSyncExtension,
  onCaptureDesktop,
  onListDesktopWindows,
  onDesktopUiaSnapshot,
  desktopResult,
  onOpenOverlay,
}) => {
  const [viewMode, setViewMode] = useState<'preview' | 'source' | 'edit'>('preview');
  const [paperLight, setPaperLight] = useState(false);
  const [copied, setCopied] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [imageZoom, setImageZoom] = useState(1);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [askText, setAskText] = useState('');
  const [tableFilter, setTableFilter] = useState('');
  const [capturingScreen, setCapturingScreen] = useState(false);

  const visualStyle = getArtifactVisualStyle(artifact.kind);

  const csvRows = useMemo(() => {
    if (artifact.kind !== 'excel') return [];
    return parseCsvRows(artifact.content || 'Metric,Value,Notes\nActive Workspace,100%,Live');
  }, [artifact.kind, artifact.content]);

  const slides = useMemo(() => {
    if (artifact.kind !== 'ppt') return [];
    return parseSlidesFromArtifact(artifact);
  }, [artifact]);

  const safeSlideIdx = Math.min(activeSlideIdx, Math.max(0, slides.length - 1));

  const copyContent = () => {
    const txt = artifact.content || artifact.url || artifact.title;
    void navigator.clipboard?.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const supportsSourceToggle = ['md', 'docx', 'latex', 'html', 'mermaid', 'code', 'excel', 'ppt'].includes(artifact.kind);
  const supportsEditable = ['md', 'docx', 'latex', 'html', 'mermaid', 'code', 'excel', 'ppt'].includes(artifact.kind);

  const liveDesktopImg = artifact.previewImage || artifact.toolCard?.previewImage;
  const liveBrowserImg = browserState?.screenshotDataUrl || artifact.previewImage || artifact.toolCard?.previewImage;
  const autoCapturedRef = useRef<string | null>(null);

  // Auto-capture live Windows desktop immediately when Desktop Preview opens without an image (fixes empty Refresh Screen state)
  useEffect(() => {
    if (artifact.kind === 'desktop' && !liveDesktopImg && onCaptureDesktop && autoCapturedRef.current !== artifact.id) {
      autoCapturedRef.current = artifact.id;
      setCapturingScreen(true);
      void onCaptureDesktop().finally(() => setCapturingScreen(false));
    }
  }, [artifact.id, artifact.kind, liveDesktopImg, onCaptureDesktop]);

  return (
    <aside
      className={`${
        fullScreen ? 'fixed inset-2 z-[95]' : 'w-[52%] xl:w-[55%] min-w-[440px] max-w-[920px] shrink-0'
      } rounded-xl bg-[#111115] border border-white/[0.08] flex flex-col min-h-0 overflow-hidden shadow-[0_18px_60px_rgba(0,0,0,0.55)] transition-all`}
      data-aegis-preview-studio="true"
    >
      {/* Top Minimal Header — Claude / Linear Artifact Studio Style */}
      <div className="h-11 px-3.5 border-b border-white/[0.07] bg-[#141419] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 relative">
          <div className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${visualStyle.iconBg}`}>
            {visualStyle.icon}
          </div>
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 min-w-0 px-1.5 py-1 rounded-md hover:bg-white/[0.06] transition text-left"
          >
            <span className="text-[12.5px] font-medium text-[#ededef] truncate max-w-[240px]">
              {artifact.title}
            </span>
            <span className={`font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.05] ${visualStyle.accentText} shrink-0`}>
              {artifact.extLabel}
            </span>
            {allArtifacts.length > 1 && <ChevronDown className="w-3.5 h-3.5 text-[#7c7c85] shrink-0" />}
          </button>

          {switcherOpen && allArtifacts.length > 1 && (
            <div className="absolute left-0 top-10 z-50 w-72 max-h-72 overflow-y-auto rounded-xl bg-[#16161c] border border-white/[0.12] shadow-2xl p-1.5 space-y-0.5">
              {allArtifacts.map((item) => {
                const st = getArtifactVisualStyle(item.kind);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectArtifact(item);
                      setSwitcherOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition ${
                      item.id === artifact.id ? 'bg-[#d96b52]/18 text-white' : 'hover:bg-white/[0.06] text-[#d4d4dc]'
                    }`}
                  >
                    <span className="shrink-0">{st.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium truncate">{item.title}</div>
                      <div className="text-[10px] text-[#7c7c85] truncate">{item.categoryLabel} · {item.extLabel}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {supportsSourceToggle && (
            <div className="inline-flex rounded-lg bg-[#0c0c10] border border-white/[0.07] p-0.5 text-[11px] mr-1">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition ${
                  viewMode === 'preview' ? 'bg-white/[0.11] text-white font-medium' : 'text-[#7c7c85] hover:text-[#ededef]'
                }`}
              >
                <Eye className="w-3 h-3" /> Preview
              </button>
              <button
                type="button"
                onClick={() => setViewMode('source')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition ${
                  viewMode === 'source' ? 'bg-white/[0.11] text-white font-medium' : 'text-[#7c7c85] hover:text-[#ededef]'
                }`}
              >
                <Code2 className="w-3 h-3" /> Source
              </button>
              {supportsEditable && onUpdateArtifactContent && (
                <button
                  type="button"
                  onClick={() => setViewMode('edit')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition ${
                    viewMode === 'edit' ? 'bg-white/[0.11] text-white font-medium' : 'text-[#7c7c85] hover:text-[#ededef]'
                  }`}
                >
                  <Edit3 className="w-3 h-3" /> Edit
                </button>
              )}
            </div>
          )}

          {['md', 'docx', 'latex'].includes(artifact.kind) && viewMode === 'preview' && (
            <button
              type="button"
              onClick={() => setPaperLight((v) => !v)}
              title="Toggle editorial paper / obsidian dark surface"
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07]"
            >
              {paperLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={copyContent}
            title="Copy content"
            className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => triggerArtifactDownload(artifact)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] text-[11px] font-medium transition"
          >
            <Download className="w-3 h-3" /> Export
          </button>

          {onDeleteArtifact && (
            <button
              type="button"
              onClick={() => onDeleteArtifact(artifact)}
              title={`Delete ${artifact.title}`}
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-rose-400 hover:bg-rose-500/12 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleFullScreen}
            title={fullScreen ? 'Show chat split view' : 'Expand full screen'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#ededef] transition"
          >
            {fullScreen ? (
              <>
                <Minimize2 className="w-3 h-3" /> <span>Show chat</span>
              </>
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close preview"
            className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Contextual Renderer Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative bg-[#0e0e12]">
        {/* EDIT MODE */}
        {viewMode === 'edit' && supportsEditable && onUpdateArtifactContent ? (
          <textarea
            value={artifact.content || ''}
            onChange={(e) => onUpdateArtifactContent(artifact.id, e.target.value)}
            className="flex-1 w-full bg-[#0c0c10] p-5 font-mono text-[12.5px] leading-relaxed text-[#ededef] focus:outline-none resize-none"
          />
        ) : viewMode === 'source' && supportsSourceToggle ? (
          <div className="flex-1 overflow-auto p-5 bg-[#0b0b0f]">
            <pre className="font-mono text-[12px] leading-relaxed text-[#d4d4dc] whitespace-pre-wrap">
              {artifact.content || '// No raw text content available'}
            </pre>
          </div>
        ) : artifact.kind === 'desktop' ? (
          /* LIVE DESKTOP PREVIEW STUDIO */
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="px-3.5 py-2 border-b border-white/[0.06] bg-[#131318] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={capturingScreen}
                  onClick={async () => {
                    if (!onCaptureDesktop) return;
                    setCapturingScreen(true);
                    try {
                      await onCaptureDesktop();
                    } finally {
                      setCapturingScreen(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e27962] text-white font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${capturingScreen ? 'animate-spin' : ''}`} />
                  <span>Refresh Screen</span>
                </button>
                {onListDesktopWindows && (
                  <button
                    type="button"
                    onClick={() => void onListDesktopWindows()}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
                  >
                    Windows
                  </button>
                )}
                {onDesktopUiaSnapshot && (
                  <button
                    type="button"
                    onClick={() => void onDesktopUiaSnapshot()}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
                  >
                    UIA Tree
                  </button>
                )}
                {onOpenOverlay && (
                  <button
                    type="button"
                    onClick={onOpenOverlay}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#f09b87]"
                  >
                    Annotate with Aegis Drawing
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setImageZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]">
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-[10px] text-[#8c8c96] w-9 text-center">{Math.round(imageZoom * 100)}%</span>
                <button type="button" onClick={() => setImageZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]">
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 flex flex-col gap-3">
              {liveDesktopImg ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#08080b] p-2 overflow-auto flex items-center justify-center">
                  <img
                    src={liveDesktopImg}
                    alt="Desktop Preview"
                    style={{ transform: `scale(${imageZoom})`, transformOrigin: 'top center' }}
                    className="w-full h-auto object-contain rounded-lg transition-transform"
                  />
                </div>
              ) : capturingScreen ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 text-[#8c8c96]">
                  <RefreshCw className="w-6 h-6 text-[#d96b52] animate-spin" />
                  <span className="text-xs">Capturing live Windows desktop via UIA &amp; DPI bridge…</span>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 text-[#7c7c85]">
                  <Monitor className="w-8 h-8 text-[#d96b52]/60" />
                  <span className="text-xs">Click Refresh Screen to capture live Windows desktop.</span>
                </div>
              )}
              {desktopResult && (
                <pre className="p-3 rounded-xl bg-[#0a0a0d] border border-white/[0.07] font-mono text-[10.5px] text-[#b4b4be] max-h-52 overflow-auto whitespace-pre-wrap">
                  {desktopResult}
                </pre>
              )}
            </div>
          </div>
        ) : artifact.kind === 'browser' ? (
          /* LIVE BROWSER PREVIEW STUDIO (Comet / Operator Style) */
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (onBrowserNavigate && browserUrl.trim()) void onBrowserNavigate(browserUrl.trim());
              }}
              className="px-3 py-2 border-b border-white/[0.06] bg-[#131318] flex items-center gap-1.5 text-xs shrink-0"
            >
              <button type="button" onClick={() => void onBrowserBack?.()} className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[#d4d4dc]">
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => void onBrowserForward?.()} className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[#d4d4dc]">
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => void onBrowserReload?.()} className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[#d4d4dc]">
                <RefreshCw className={`w-3.5 h-3.5 ${browserLoading ? 'animate-spin text-[#d96b52]' : ''}`} />
              </button>
              <div className="flex-1 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0b0b0f] border border-white/[0.08] focus-within:border-sky-400/50">
                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <input
                  value={browserUrl}
                  onChange={(e) => setBrowserUrl?.(e.target.value)}
                  placeholder="Enter URL to browse..."
                  className="flex-1 bg-transparent text-[11.5px] font-mono text-[#ededef] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={browserLoading}
                className="px-3 py-1.5 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] text-[11px] font-medium"
              >
                Go
              </button>
              <button
                type="button"
                onClick={() => void onBrowserScroll?.()}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#ededef]"
              >
                Scroll
              </button>
            </form>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              <div className="rounded-xl border border-sky-400/20 bg-[#08080b] overflow-hidden min-h-[260px] flex items-center justify-center shadow-lg">
                {liveBrowserImg ? (
                  <img src={liveBrowserImg} alt="Aegis Browser Live" className="w-full h-auto object-contain block" />
                ) : (
                  <div className="text-center space-y-2 py-10 text-[#7c7c85]">
                    <Globe className="w-7 h-7 text-sky-400/60 mx-auto" />
                    <div className="text-xs">Enter a URL above or ask Aegis to visit any site</div>
                  </div>
                )}
              </div>

              {extState?.online && Array.isArray(extState.tabs) && extState.tabs.length > 0 && (
                <div className="rounded-xl bg-[#15151a] border border-white/[0.07] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#ededef]">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      {extState.browser || 'Chrome/Edge'} Live Tabs
                    </span>
                    {onSyncExtension && (
                      <button type="button" onClick={onSyncExtension} className="text-[10.5px] text-[#8c8c96] hover:text-white">
                        Sync
                      </button>
                    )}
                  </div>
                  <div className="max-h-28 overflow-y-auto divide-y divide-white/[0.05]">
                    {extState.tabs.slice(0, 8).map((t) => (
                      <div key={t.id} className="py-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className={`truncate ${t.active ? 'text-sky-300 font-medium' : 'text-[#a1a1aa]'}`}>{t.title || t.url}</span>
                        {t.debugging && <span className="font-mono text-[9px] text-emerald-400">CDP</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {browserState && browserState.refs.length > 0 && (
                <div className="rounded-xl bg-[#15151a] border border-white/[0.07] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-medium text-[#8c8c96]">Interactive Elements ({browserState.refs.length})</div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-white/[0.05]">
                    {browserState.refs.slice(0, 20).map((r) => (
                      <button
                        key={r.ref}
                        type="button"
                        onClick={() => void onBrowserClickRef?.(r.ref)}
                        className="w-full flex items-center justify-between gap-2 py-1.5 px-1 hover:bg-white/[0.04] rounded text-left text-[11px]"
                      >
                        <span className="font-mono text-[#d96b52] shrink-0">{r.ref}</span>
                        <span className="flex-1 truncate text-[#d4d4dc]">{r.text || `<${r.tag}>`}</span>
                        <span className="font-mono text-[9.5px] text-[#64646d]">{r.role}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : artifact.kind === 'pdf' ? (
          /* PDF VIEWER */
          <div className="flex-1 flex flex-col min-h-0">
            {artifact.url ? (
              <iframe src={artifact.url} title={artifact.title} className="flex-1 w-full border-0 bg-[#1a1a20]" />
            ) : (
              <div className="flex-1 overflow-y-auto p-6">
                <div className="max-w-2xl mx-auto rounded-2xl bg-white text-[#18181b] p-8 shadow-2xl space-y-4">
                  <h1 className="text-xl font-bold tracking-tight">{artifact.title}</h1>
                  <div className="text-sm leading-relaxed whitespace-pre-wrap">{artifact.content || 'PDF document ready for export.'}</div>
                </div>
              </div>
            )}
          </div>
        ) : artifact.kind === 'ppt' ? (
          /* PRESENTATION / SLIDES STUDIO (Reference Image 6 Dark Canvas!) */
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left Slide Thumbnail Rail */}
            <div className="w-36 shrink-0 border-r border-white/[0.07] bg-[#0c0c10] p-2.5 overflow-y-auto space-y-2">
              {slides.map((sl, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveSlideIdx(idx)}
                  className={`w-full rounded-lg p-2 text-left border transition ${
                    idx === safeSlideIdx
                      ? 'bg-[#17171f] border-[#d96b52] ring-1 ring-[#d96b52]/40'
                      : 'bg-[#121216] border-white/[0.07] hover:border-white/[0.16]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[9px] font-mono text-[#7c7c85] mb-1">
                    <span>{idx + 1}</span>
                    <span>16:9</span>
                  </div>
                  <div className="text-[10.5px] font-medium text-[#ededef] line-clamp-2 leading-snug">{sl.title}</div>
                </button>
              ))}
              {onUpdateArtifactContent && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateArtifactContent(
                      artifact.id,
                      `${artifact.content || ''}\n\n---\n# Slide ${slides.length + 1}\n- Key point 1\n- Key point 2`,
                    )
                  }
                  className="w-full py-1.5 rounded-lg border border-dashed border-white/[0.14] hover:border-[#d96b52]/60 text-[11px] text-[#8c8c96] hover:text-white inline-flex items-center justify-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Add Slide
                </button>
              )}
            </div>

            {/* Center 16:9 Slide Stage */}
            <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#0a0a0d] relative overflow-hidden">
              <div className="w-full max-w-[780px] aspect-video rounded-2xl bg-gradient-to-br from-[#14171d] via-[#101216] to-[#0d0d11] border border-white/[0.1] p-10 flex flex-col justify-between shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
                <div className="space-y-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-[#d96b52]">
                    {artifact.title} · Slide {safeSlideIdx + 1} / {slides.length}
                  </div>
                  <h2 className="text-3xl font-bold tracking-tight text-white leading-tight">
                    {slides[safeSlideIdx]?.title}
                  </h2>
                  {slides[safeSlideIdx]?.subtitle && (
                    <p className="text-sm text-[#9898a1]">{slides[safeSlideIdx]?.subtitle}</p>
                  )}
                  <ul className="space-y-2.5 pt-2">
                    {(slides[safeSlideIdx]?.bullets || []).map((b, bi) => (
                      <li key={bi} className="flex items-start gap-2.5 text-[14px] text-[#d4d4dc] leading-relaxed">
                        <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#d96b52] shrink-0" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="flex items-center justify-between text-[10.5px] font-mono text-[#64646d] pt-4 border-t border-white/[0.06]">
                  <span>AEGIS STUDIO DECK</span>
                  <span>{safeSlideIdx + 1} / {slides.length}</span>
                </div>
              </div>

              <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#15151b] border border-white/[0.1] text-xs">
                <button
                  type="button"
                  disabled={safeSlideIdx === 0}
                  onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                  className="p-1 rounded-full hover:bg-white/[0.08] disabled:opacity-30"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono text-[11px] text-[#9898a1] px-1">
                  {safeSlideIdx + 1} / {slides.length}
                </span>
                <button
                  type="button"
                  disabled={safeSlideIdx >= slides.length - 1}
                  onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                  className="p-1 rounded-full hover:bg-white/[0.08] disabled:opacity-30"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ) : artifact.kind === 'excel' ? (
          /* CLEAN SPREADSHEET / CSV TABLE VIEWER */
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-4 py-2 border-b border-white/[0.06] bg-[#131318] flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[#8c8c96]">
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>{Math.max(0, csvRows.length - 1)} rows · {csvRows[0]?.length || 0} columns</span>
              </div>
              <input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter rows..."
                className="w-44 px-2.5 py-1 rounded-lg bg-[#0c0c10] border border-white/[0.08] text-[11.5px] text-[#ededef] focus:outline-none focus:border-emerald-400/50"
              />
            </div>
            <div className="flex-1 overflow-auto p-4">
              <div className="rounded-xl border border-white/[0.08] overflow-hidden bg-[#131317]">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-[#18181f] border-b border-white/[0.08]">
                      {(csvRows[0] || ['Column A']).map((h, i) => (
                        <th key={i} className="px-3.5 py-2.5 font-semibold text-[#ededef] border-r border-white/[0.05] last:border-r-0">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {csvRows
                      .slice(1)
                      .filter((r) => !tableFilter.trim() || r.join(' ').toLowerCase().includes(tableFilter.toLowerCase()))
                      .map((row, ri) => (
                        <tr key={ri} className="hover:bg-white/[0.03]">
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-3.5 py-2 text-[#d4d4dc] font-mono text-[11.5px] border-r border-white/[0.04] last:border-r-0">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : artifact.kind === 'image' ? (
          /* PHOTO / IMAGE / SVG VIEWER */
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-4 py-2 border-b border-white/[0.06] bg-[#131318] flex items-center justify-end gap-1.5 text-xs">
              <button type="button" onClick={() => setImageZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]">
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[11px] text-[#9898a1] w-11 text-center">{Math.round(imageZoom * 100)}%</span>
              <button type="button" onClick={() => setImageZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} className="p-1 rounded hover:bg-white/[0.08] text-[#9898a1]">
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-[#09090c]">
              {artifact.previewImage || artifact.url ? (
                <img
                  src={artifact.previewImage || artifact.url}
                  alt={artifact.title}
                  style={{ transform: `scale(${imageZoom})` }}
                  className="max-w-full max-h-full object-contain rounded-xl border border-white/[0.08] shadow-2xl transition-transform"
                />
              ) : artifact.content?.trim().startsWith('<svg') ? (
                <div
                  className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08]"
                  dangerouslySetInnerHTML={{ __html: artifact.content }}
                />
              ) : (
                <span className="text-xs text-[#7c7c85]">Image preview unavailable</span>
              )}
            </div>
          </div>
        ) : artifact.kind === 'video' ? (
          /* VIDEO PLAYER */
          <div className="flex-1 flex items-center justify-center p-6 bg-[#08080b]">
            {artifact.url ? (
              <video src={artifact.url} controls className="max-w-full max-h-full rounded-xl border border-white/[0.1] shadow-2xl" />
            ) : (
              <div className="text-center space-y-2 text-[#8c8c96]">
                <Play className="w-8 h-8 text-cyan-400 mx-auto" />
                <div className="text-xs">Video file ready: {artifact.fileName}</div>
              </div>
            )}
          </div>
        ) : artifact.kind === 'audio' ? (
          /* AUDIO PLAYER */
          <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4 bg-[#0b0b0f]">
            <div className="w-16 h-16 rounded-2xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center">
              {visualStyle.icon}
            </div>
            <div className="text-sm font-medium text-[#ededef]">{artifact.title}</div>
            {artifact.url && <audio src={artifact.url} controls className="w-full max-w-md" />}
          </div>
        ) : artifact.kind === '3d' ? (
          /* 3D FILE / LIVE SCENE VIEWPORT */
          <div className="flex-1 min-h-0 flex flex-col bg-[#09090c]">
            {artifact.scene3D ? (
              <ThreeDStudio scene={artifact.scene3D} styleMode="pbr" />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-[#d96b52]/15 border border-[#d96b52]/30 flex items-center justify-center">
                  {visualStyle.icon}
                </div>
                <div className="text-sm font-semibold text-[#ededef]">{artifact.fileName}</div>
                <p className="text-xs text-[#8c8c96] max-w-sm">
                  3D asset detected ({artifact.extLabel}). Export or open in Aegis 3D Drawing to inspect geometry.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => triggerArtifactDownload(artifact)}
                    className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e27962] text-white text-xs font-medium"
                  >
                    Download {artifact.extLabel}
                  </button>
                  {onOpenOverlay && (
                    <button
                      type="button"
                      onClick={onOpenOverlay}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-[#ededef]"
                    >
                      Open Aegis 3D Drawing
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : artifact.kind === 'mermaid' ? (
          /* LIVE INTERACTIVE MERMAID SVG DIAGRAM VIEWER */
          <div className="flex-1 overflow-auto p-5 bg-[#0b0b0f]">
            <MermaidDiagram code={artifact.content || ''} title={artifact.title} />
          </div>
        ) : artifact.kind === 'html' ? (
          /* SANDBOXED LIVE HTML PREVIEW */
          <iframe
            srcDoc={artifact.content || '<html><body style="background:#0e0e11;color:#fff;font-family:sans-serif;padding:24px;">Empty HTML</body></html>'}
            sandbox="allow-scripts"
            title={artifact.title}
            className="flex-1 w-full border-0 bg-white"
          />
        ) : artifact.kind === 'code' ? (
          /* CODE VIEWER WITH LINE NUMBERS */
          <div className="flex-1 overflow-auto p-5 bg-[#0b0b0f]">
            <pre className="font-mono text-[12px] leading-relaxed text-[#e4e4e7]">
              {(artifact.content || '').split('\n').map((line, i) => (
                <div key={i} className="flex gap-4 hover:bg-white/[0.025] px-2 -mx-2 rounded">
                  <span className="w-8 text-right text-[#52525b] select-none shrink-0 tabular-nums">{i + 1}</span>
                  <span className="whitespace-pre-wrap break-all">{line}</span>
                </div>
              ))}
            </pre>
          </div>
        ) : (
          /* EDITORIAL DOCUMENT CANVAS (Markdown / DOCX / LaTeX — Reference Image 4) */
          <div className={`flex-1 overflow-y-auto p-6 ${paperLight ? 'bg-[#f4f1ea]' : 'bg-[#0e0e12]'}`}>
            <article
              className={`max-w-[720px] mx-auto rounded-2xl p-8 border shadow-xl space-y-4 ${
                paperLight
                  ? 'bg-white border-[#e5dfd2] text-[#1c1917]'
                  : 'bg-[#141419] border-white/[0.07] text-[#e4e4e7]'
              }`}
            >
              <div className="pb-3 border-b border-current/10 space-y-1">
                <div className="flex items-center gap-2 text-[11px] font-mono opacity-60">
                  <span>{artifact.categoryLabel}</span>
                  <span>·</span>
                  <span>{artifact.extLabel}</span>
                </div>
                <h1 className="text-2xl font-semibold tracking-tight">{artifact.title}</h1>
              </div>

              {artifact.kind === 'latex' ? (
                <div className="space-y-3 text-[13.5px] leading-relaxed font-serif">
                  {(artifact.content || '')
                    .replace(/\\documentclass[\s\S]*?\\begin\{document\}/g, '')
                    .replace(/\\end\{document\}/g, '')
                    .split(/\n{2,}/)
                    .map((para, idx) => (
                      <p key={idx} className="whitespace-pre-wrap">
                        {para
                          .replace(/\\section\*?\{([^}]+)\}/g, '\n$1\n')
                          .replace(/\\textbf\{([^}]+)\}/g, '$1')
                          .replace(/\\textit\{([^}]+)\}/g, '$1')
                          .trim()}
                      </p>
                    ))}
                </div>
              ) : (
                <div className={paperLight ? 'text-[#1c1917]' : 'text-[#d6d6dc]'}>
                  <RichMarkdownMessage content={artifact.content || 'Document ready.'} />
                </div>
              )}
            </article>
          </div>
        )}

        {/* Floating Bottom "Ask Aegis" Pill (Matching Reference Image 4 & 6) */}
        <div className="px-4 py-2.5 border-t border-white/[0.06] bg-[#131318] flex items-center gap-2 shrink-0">
          <Command className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
          <form
            className="flex-1 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!askText.trim()) return;
              onAskAegis(`Regarding "${artifact.title}" (${artifact.fileName}): ${askText.trim()}`);
              setAskText('');
            }}
          >
            <input
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              placeholder={`Ask Aegis to refine, convert, or explain ${artifact.title}...`}
              className="flex-1 bg-transparent text-[12px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!askText.trim()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e27962] text-white text-[11px] font-medium disabled:opacity-35 transition"
            >
              <Send className="w-3 h-3" /> Ask Aegis
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
};
