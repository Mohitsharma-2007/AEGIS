import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FileText,
  Filter,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Palette,
  Play,
  Plus,
  Presentation,
  Save,
  Search,
  Send,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { apiPost } from '../lib/api.js';
import {
  triggerArtifactDownload,
  type WorkspaceArtifact,
} from './WorkspaceArtifacts.js';

type StudioMode = 'hub' | 'docs' | 'slides' | 'design';
type DesignSystemTheme = 'Obsidian Coral' | 'Editorial Serif' | 'Executive Navy' | 'Clean Light';

interface SlideItem {
  id: string;
  title: string;
  subtitle: string;
  bullets: string[];
}

interface StudioMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const THEME_PALETTES: Record<DesignSystemTheme, { bg: string; card: string; fg: string; muted: string; accent: string }> = {
  'Obsidian Coral': { bg: '#0e0e11', card: '#16161c', fg: '#f4f4f6', muted: '#9898a1', accent: '#d96b52' },
  'Editorial Serif': { bg: '#141311', card: '#1d1b18', fg: '#f5f0e8', muted: '#a89f91', accent: '#c98a5b' },
  'Executive Navy': { bg: '#0b1220', card: '#131d33', fg: '#eef3ff', muted: '#94a3b8', accent: '#38bdf8' },
  'Clean Light': { bg: '#fafaf9', card: '#ffffff', fg: '#18181b', muted: '#52525b', accent: '#d96b52' },
};

function formatShortDate(iso?: string): string {
  if (!iso) return 'Just now';
  try {
    const d = new Date(iso);
    const diffMs = Date.now() - d.getTime();
    if (diffMs < 86400000) return 'Today';
    if (diffMs < 172800000) return 'Yesterday';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return 'Recent';
  }
}

function downloadBlob(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildHtmlDeckExport(title: string, slides: SlideItem[], theme: DesignSystemTheme): string {
  const p = THEME_PALETTES[theme];
  const sections = slides
    .map(
      (s, i) => `
      <section class="slide">
        <div class="meta">Slide ${i + 1} / ${slides.length}</div>
        <h1>${s.title.replace(/</g, '&lt;')}</h1>
        ${s.subtitle ? `<p class="sub">${s.subtitle.replace(/</g, '&lt;')}</p>` : ''}
        <ul>${s.bullets.map((b) => `<li>${b.replace(/</g, '&lt;')}</li>`).join('')}</ul>
      </section>`,
    )
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:${p.bg}; color:${p.fg}; }
  .slide { min-height: 100vh; box-sizing: border-box; padding: 64px 80px; display:flex; flex-direction:column; justify-content:center; border-bottom: 1px solid rgba(255,255,255,0.08); }
  .meta { font-family: monospace; font-size: 12px; color: ${p.accent}; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 16px; }
  h1 { font-size: 48px; margin: 0 0 12px; line-height: 1.1; }
  .sub { font-size: 20px; color: ${p.muted}; margin: 0 0 28px; }
  ul { font-size: 22px; line-height: 1.65; color: ${p.fg}; padding-left: 26px; }
  li { margin-bottom: 10px; }
  @media print { .slide { page-break-after: always; } }
</style></head><body>${sections}</body></html>`;
}

function parseSlidesFromAiText(raw: string, fallbackTitle: string): SlideItem[] {
  const trimmed = raw.trim();
  // Try JSON array extraction first
  const jsonMatch = trimmed.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Array<{ title?: string; subtitle?: string; bullets?: string[] }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 12).map((s, idx) => ({
          id: `sl-${Date.now()}-${idx}`,
          title: String(s.title || `Slide ${idx + 1}`),
          subtitle: String(s.subtitle || ''),
          bullets: Array.isArray(s.bullets) ? s.bullets.map(String).filter(Boolean) : [],
        }));
      }
    } catch {}
  }
  // Fallback markdown heading parser
  const chunks = trimmed.split(/(?=^#{1,3}\s+)/m).filter((c) => c.trim());
  if (chunks.length >= 2) {
    return chunks.slice(0, 10).map((chunk, idx) => {
      const lines = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const heading = (lines[0] || `Slide ${idx + 1}`).replace(/^#+\s*/, '').replace(/^Slide\s*\d+[:.\-\s]*/i, '');
      const bullets = lines.slice(1).map((l) => l.replace(/^[-*•\d.)]+\s*/, '')).filter(Boolean).slice(0, 5);
      return { id: `sl-${Date.now()}-${idx}`, title: heading || `Slide ${idx + 1}`, subtitle: '', bullets };
    });
  }
  return [
    {
      id: `sl-${Date.now()}-0`,
      title: fallbackTitle,
      subtitle: 'Generated by Aegis Slides Studio',
      bullets: trimmed.split(/\r?\n/).map((l) => l.replace(/^[-*•]+\s*/, '').trim()).filter(Boolean).slice(0, 5),
    },
  ];
}

function extractHtmlFromAiText(raw: string, prompt: string, theme: DesignSystemTheme): string {
  const fence = raw.match(/```(?:html|svg)\s*\n([\s\S]*?)```/i);
  if (fence && fence[1].trim().length > 40) return fence[1].trim();
  if (/<!doctype html|<html|<div|<section|<svg/i.test(raw)) return raw.trim();
  const p = THEME_PALETTES[theme];
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; font-family: system-ui, -apple-system, sans-serif; background:${p.bg}; color:${p.fg}; display:flex; align-items:center; justify-content:center; padding:32px; }
    .card { width:100%; max-width:760px; background:${p.card}; border:1px solid rgba(255,255,255,0.1); border-radius:20px; padding:32px; box-shadow:0 24px 64px rgba(0,0,0,0.45); }
    .tag { display:inline-block; padding:4px 10px; border-radius:999px; background:${p.accent}22; color:${p.accent}; font-size:11px; font-weight:600; letter-spacing:0.06em; text-transform:uppercase; }
    h1 { margin:14px 0 8px; font-size:28px; }
    p { color:${p.muted}; line-height:1.65; white-space:pre-wrap; font-size:14px; }
  </style></head><body><div class="card"><span class="tag">${theme}</span><h1>${prompt.slice(0, 68).replace(/</g, '&lt;')}</h1><p>${raw.slice(0, 1200).replace(/</g, '&lt;')}</p></div></body></html>`;
}

export interface ArtifactsStudioHubProps {
  artifacts: WorkspaceArtifact[];
  fullPage?: boolean;
  onClose?: () => void;
  onSelectArtifact: (art: WorkspaceArtifact) => void;
  onAskAegisCreate: (promptText: string) => void;
  onSaveArtifact?: (art: WorkspaceArtifact) => void;
  onDeleteArtifact?: (art: WorkspaceArtifact) => void;
  onClearAllArtifacts?: () => void;
}

export const ArtifactsStudioHub: React.FC<ArtifactsStudioHubProps> = ({
  artifacts,
  fullPage = true,
  onClose,
  onSelectArtifact,
  onAskAegisCreate,
  onSaveArtifact,
  onDeleteArtifact,
  onClearAllArtifacts,
}) => {
  const [mode, setMode] = useState<StudioMode>('hub');
  const [ownershipTab, setOwnershipTab] = useState<'all' | 'yours' | 'shared'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | 'docs' | 'slides' | 'design' | 'code'>('all');
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [confirmClear, setConfirmClear] = useState(false);

  // Shared Studio state
  const [designSystem, setDesignSystem] = useState<DesignSystemTheme>('Obsidian Coral');
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioStatus, setStudioStatus] = useState('');

  // Docs Studio state
  const [docTitle, setDocTitle] = useState('Untitled');
  const [docBody, setDocBody] = useState('');
  const [docChatOpen, setDocChatOpen] = useState(false);
  const [docPrompt, setDocPrompt] = useState('');
  const [docMessages, setDocMessages] = useState<StudioMessage[]>([]);

  // Slides Studio state
  const [deckTitle, setDeckTitle] = useState('Untitled presentation');
  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [slidePrompt, setSlidePrompt] = useState('');
  const [slideMessages, setSlideMessages] = useState<StudioMessage[]>([]);
  const [slideZoom, setSlideZoom] = useState(100);
  const [presenting, setPresenting] = useState(false);
  const slideFileRef = useRef<HTMLInputElement | null>(null);

  // Design Studio state
  const [designTitle, setDesignTitle] = useState('Untitled design');
  const [designHtml, setDesignHtml] = useState('');
  const [designPrompt, setDesignPrompt] = useState('');
  const [designMessages, setDesignMessages] = useState<StudioMessage[]>([]);
  const [designShowCode, setDesignShowCode] = useState(false);

  const filtered = useMemo(() => {
    return artifacts.filter((a) => {
      if (ownershipTab === 'yours' && a.source === 'tool') return false;
      if (ownershipTab === 'shared' && a.source !== 'bot' && a.source !== 'vault') return false;
      if (kindFilter === 'docs' && !['md', 'pdf', 'docx', 'latex', 'excel'].includes(a.kind)) return false;
      if (kindFilter === 'slides' && a.kind !== 'ppt') return false;
      if (kindFilter === 'design' && !['html', 'image', '3d', 'mermaid'].includes(a.kind)) return false;
      if (kindFilter === 'code' && a.kind !== 'code') return false;
      if (query.trim() && !`${a.title} ${a.fileName} ${a.categoryLabel} ${a.content || ''}`.toLowerCase().includes(query.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [artifacts, ownershipTab, kindFilter, query]);

  const openExistingArtifact = (art: WorkspaceArtifact) => {
    if (art.kind === 'md' || art.kind === 'docx' || art.kind === 'pdf') {
      setDocTitle(art.title || 'Untitled');
      setDocBody(art.content || '');
      setDocMessages([]);
      setMode('docs');
      return;
    }
    if (art.kind === 'ppt') {
      setDeckTitle(art.title || 'Presentation');
      if (Array.isArray(art.slides) && art.slides.length > 0) {
        setSlides(
          art.slides.map((s, i) => ({
            id: `sl-${i}`,
            title: s.title,
            subtitle: s.subtitle || '',
            bullets: s.bullets || [],
          })),
        );
      } else if (art.content) {
        setSlides(parseSlidesFromAiText(art.content, art.title));
      } else {
        setSlides([]);
      }
      setActiveSlideIdx(0);
      setMode('slides');
      return;
    }
    if (art.kind === 'html') {
      setDesignTitle(art.title || 'Design');
      setDesignHtml(art.content || '');
      setMode('design');
      return;
    }
    onSelectArtifact(art);
  };

  const persistArtifact = (art: WorkspaceArtifact) => {
    onSaveArtifact?.(art);
    setStudioStatus(`Saved "${art.title}" to Artifacts`);
    setTimeout(() => setStudioStatus(''), 2800);
  };

  // --- AI Generation Helpers ---
  const runDocAi = async (customInstruction?: string) => {
    const prompt = (customInstruction ?? docPrompt).trim();
    if (!prompt || studioBusy) return;
    setDocPrompt('');
    setDocChatOpen(true);
    setDocMessages((m) => [...m, { id: `u-${Date.now()}`, role: 'user', text: prompt }]);
    setStudioBusy(true);
    try {
      const res = await apiPost<{ reply?: string; message?: { content?: string } }>('/api/chat', {
        ephemeral: true,
        message: `You are writing inside Aegis Docs Studio. Current document title: "${docTitle}".\nExisting content:\n${docBody.slice(0, 2000)}\n\nUser instruction: ${prompt}\n\nReturn clean, well-structured Markdown prose directly (no outer code fence).`,
      });
      const text = (res.reply || res.message?.content || '').trim();
      if (text) {
        setDocBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${text}` : text));
        if (docTitle === 'Untitled') {
          const h1 = text.match(/^#\s+(.+)$/m);
          setDocTitle(h1 ? h1[1].trim().slice(0, 60) : prompt.slice(0, 48));
        }
        setDocMessages((m) => [...m, { id: `a-${Date.now()}`, role: 'assistant', text: 'Updated the document canvas with the drafted section.' }]);
      }
    } catch {
      setDocMessages((m) => [...m, { id: `e-${Date.now()}`, role: 'assistant', text: 'Could not reach the model provider. Check Settings -> Models.' }]);
    } finally {
      setStudioBusy(false);
    }
  };

  const runSlidesAi = async (customInstruction?: string) => {
    const prompt = (customInstruction ?? slidePrompt).trim();
    if (!prompt || studioBusy) return;
    setSlidePrompt('');
    setSlideMessages((m) => [...m, { id: `u-${Date.now()}`, role: 'user', text: prompt }]);
    setStudioBusy(true);
    try {
      const res = await apiPost<{ reply?: string; message?: { content?: string } }>('/api/chat', {
        ephemeral: true,
        message: `Create a presentation deck for: "${prompt}". Design system: ${designSystem}.
Return ONLY a JSON array of 5-7 slides in this exact format:
[{"title":"Slide title","subtitle":"Short subtitle","bullets":["Point 1","Point 2","Point 3"]}]`,
      });
      const raw = (res.reply || res.message?.content || '').trim();
      const nextSlides = parseSlidesFromAiText(raw, prompt.slice(0, 48));
      setSlides(nextSlides);
      setActiveSlideIdx(0);
      if (deckTitle === 'Untitled presentation') setDeckTitle(nextSlides[0]?.title || prompt.slice(0, 48));
      setSlideMessages((m) => [
        ...m,
        { id: `a-${Date.now()}`, role: 'assistant', text: `Created ${nextSlides.length} slides using ${designSystem}.` },
      ]);
    } catch {
      setSlideMessages((m) => [...m, { id: `e-${Date.now()}`, role: 'assistant', text: 'Generation failed — check your active provider in Settings.' }]);
    } finally {
      setStudioBusy(false);
    }
  };

  const runDesignAi = async (customInstruction?: string) => {
    const prompt = (customInstruction ?? designPrompt).trim();
    if (!prompt || studioBusy) return;
    setDesignPrompt('');
    setDesignMessages((m) => [...m, { id: `u-${Date.now()}`, role: 'user', text: prompt }]);
    setStudioBusy(true);
    try {
      const res = await apiPost<{ reply?: string; message?: { content?: string } }>('/api/chat', {
        ephemeral: true,
        message: `You are Aegis Design Studio. Design a complete, visually striking standalone HTML5 + embedded CSS UI mockup for: "${prompt}".
Use the "${designSystem}" visual theme. Return ONLY a single \`\`\`html code block with self-contained CSS (no external CDN required).`,
      });
      const raw = (res.reply || res.message?.content || '').trim();
      const html = extractHtmlFromAiText(raw, prompt, designSystem);
      setDesignHtml(html);
      if (designTitle === 'Untitled design') setDesignTitle(prompt.slice(0, 48));
      setDesignMessages((m) => [...m, { id: `a-${Date.now()}`, role: 'assistant', text: 'Rendered interactive preview on the canvas.' }]);
    } catch {
      setDesignMessages((m) => [...m, { id: `e-${Date.now()}`, role: 'assistant', text: 'Could not reach the model provider. Check Settings -> Models.' }]);
    } finally {
      setStudioBusy(false);
    }
  };

  const saveCurrentDoc = () => {
    const cleanTitle = docTitle.trim() || 'Untitled Doc';
    persistArtifact({
      id: `doc-${Date.now()}`,
      title: cleanTitle,
      fileName: `${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`,
      kind: 'md',
      categoryLabel: 'Docs',
      extLabel: 'DOC',
      content: docBody,
      createdAt: new Date().toISOString(),
      source: 'chat',
    });
  };

  const saveCurrentDeck = () => {
    const cleanTitle = deckTitle.trim() || 'Untitled presentation';
    const md = slides.map((s, i) => `## Slide ${i + 1}: ${s.title}\n${s.subtitle ? `*${s.subtitle}*\n` : ''}${s.bullets.map((b) => `- ${b}`).join('\n')}`).join('\n\n');
    persistArtifact({
      id: `slides-${Date.now()}`,
      title: cleanTitle,
      fileName: `${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`,
      kind: 'ppt',
      categoryLabel: 'Slides',
      extLabel: 'SLIDES',
      content: md,
      slides: slides.map((s) => ({ title: s.title, subtitle: s.subtitle, bullets: s.bullets })),
      createdAt: new Date().toISOString(),
      source: 'chat',
    });
  };

  const saveCurrentDesign = () => {
    const cleanTitle = designTitle.trim() || 'Untitled design';
    persistArtifact({
      id: `design-${Date.now()}`,
      title: cleanTitle,
      fileName: `${cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`,
      kind: 'html',
      categoryLabel: 'Design',
      extLabel: 'HTML',
      content: designHtml,
      createdAt: new Date().toISOString(),
      source: 'chat',
    });
  };

  // ==================== DOCS STUDIO (Matches Source 8) ====================
  if (mode === 'docs') {
    return (
      <div data-artifacts-studio="docs" className="h-full w-full flex flex-col bg-[#161618] text-[#ededef] overflow-hidden">
        {/* Top bar */}
        <div className="h-12 px-4 border-b border-white/[0.07] flex items-center justify-between gap-3 shrink-0 bg-[#141416]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMode('hub')}
              className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.07] transition"
              title="Back to Artifacts"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <FileText className="w-4 h-4 text-sky-400 shrink-0" />
            <input
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              className="bg-transparent text-[13px] font-medium text-[#ededef] focus:outline-none border-b border-transparent focus:border-white/20 px-1 py-0.5 w-52"
            />
            <button
              type="button"
              onClick={() => {
                setDocTitle('Untitled');
                setDocBody('');
              }}
              className="p-1 rounded-md text-[#7c7c85] hover:text-white hover:bg-white/[0.07]"
              title="New blank doc"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {studioStatus && <span className="text-[11px] text-emerald-400 ml-2">{studioStatus}</span>}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={saveCurrentDoc}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[12px] text-[#d4d4dc] transition"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
            <button
              type="button"
              onClick={() => downloadBlob(`${(docTitle || 'untitled').replace(/[^a-z0-9-_]+/gi, '_')}.md`, `# ${docTitle}\n\n${docBody}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f4f4f6] hover:bg-white text-[#111114] text-[12px] font-medium transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
            <button
              type="button"
              onClick={() => setDocChatOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] border transition ${
                docChatOpen
                  ? 'bg-white/[0.1] border-white/[0.14] text-white'
                  : 'bg-transparent border-white/[0.08] text-[#a1a1aa] hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#d96b52]" />
              <span>{docChatOpen ? 'Hide chat' : 'Show chat'}</span>
            </button>
          </div>
        </div>

        {/* Main Editor + Optional Chat Pane */}
        <div className="flex-1 min-h-0 flex overflow-hidden relative">
          <div className="flex-1 overflow-y-auto px-6 py-12 flex justify-center">
            <div className="w-full max-w-[740px] pb-24">
              <input
                value={docTitle === 'Untitled' ? '' : docTitle}
                onChange={(e) => setDocTitle(e.target.value || 'Untitled')}
                placeholder="Title"
                className="w-full bg-transparent text-[38px] font-serif tracking-tight text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none mb-3"
              />
              <textarea
                value={docBody}
                onChange={(e) => setDocBody(e.target.value)}
                placeholder="Start typing, or ask @Aegis to write"
                className="w-full min-h-[55vh] bg-transparent text-[15px] leading-[1.8] text-[#d4d4dc] placeholder:text-[#64646d] focus:outline-none resize-none"
              />
            </div>
          </div>

          {docChatOpen && (
            <div className="w-[340px] border-l border-white/[0.08] bg-[#121215] flex flex-col shrink-0">
              <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#ededef]">Aegis Writing Assistant</span>
                <button type="button" onClick={() => setDocChatOpen(false)} className="text-[#7c7c85] hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {docMessages.length === 0 ? (
                  <p className="text-[12px] text-[#7c7c85] leading-relaxed p-2">
                    Ask Aegis to draft sections, expand bullet points, add tables, or polish tone directly into this document.
                  </p>
                ) : (
                  docMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl px-3 py-2 text-[12px] leading-relaxed ${
                        m.role === 'user' ? 'bg-white/[0.08] text-[#ededef] ml-6' : 'bg-[#1a1a20] text-[#b4b4bd] mr-4'
                      }`}
                    >
                      {m.text}
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runDocAi();
                }}
                className="p-3 border-t border-white/[0.07]"
              >
                <div className="flex items-center gap-2 rounded-xl bg-[#1a1a1f] border border-white/[0.09] px-3 py-2">
                  <input
                    value={docPrompt}
                    onChange={(e) => setDocPrompt(e.target.value)}
                    placeholder="Ask Aegis to write..."
                    className="flex-1 bg-transparent text-[12px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={studioBusy || !docPrompt.trim()}
                    className="p-1.5 rounded-lg bg-[#d96b52] text-white disabled:opacity-40"
                  >
                    {studioBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Bottom Floating Formatting Pill (matches source 8) */}
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-[#1e1e22]/95 border border-white/[0.1] shadow-[0_14px_40px_rgba(0,0,0,0.65)] backdrop-blur-md">
            <button
              type="button"
              onClick={() => setDocBody((b) => `${b}\n\n## Section Heading\n`)}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Insert Heading"
            >
              <Type className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDocBody((b) => `${b}\n\n| Column A | Column B | Notes |\n| --- | --- | --- |\n| Item 1 | Value | Details |\n`)}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Insert Table"
            >
              <Table2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDocBody((b) => `${b}\n\n![Figure caption](https://example.com/image.png)\n`)}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Insert Image Placeholder"
            >
              <ImageIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDocBody((b) => `${b}\n- [ ] Action item 1\n- [ ] Action item 2\n`)}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Insert Checklist"
            >
              <CheckSquare className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDocBody((b) => `${b}\n> Key insight or callout note\n`)}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Insert Callout"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            <div className="w-px h-4 bg-white/[0.1] mx-1" />
            <button
              type="button"
              onClick={() => setDocChatOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] text-[12px] font-medium text-[#f4f4f6] transition"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#d96b52]" />
              <span>Ask Aegis</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== SLIDES STUDIO (Matches Source 7) ====================
  if (mode === 'slides') {
    const activeSlide = slides[activeSlideIdx] || null;
    const palette = THEME_PALETTES[designSystem];
    return (
      <div data-artifacts-studio="slides" className="h-full w-full flex bg-[#141416] text-[#ededef] overflow-hidden">
        {/* Left AI Composer Pane */}
        <div className="w-[340px] border-r border-white/[0.08] bg-[#141416] flex flex-col shrink-0">
          <div className="h-12 px-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMode('hub')}
                className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.07]"
                title="Back to Artifacts"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <input
                value={deckTitle}
                onChange={(e) => setDeckTitle(e.target.value)}
                className="bg-transparent text-[13px] font-medium text-[#ededef] focus:outline-none truncate w-44"
              />
            </div>
            <button
              type="button"
              onClick={saveCurrentDeck}
              className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.07]"
              title="Save deck to Artifacts"
            >
              <Save className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-6 flex flex-col">
            {slideMessages.length === 0 ? (
              <div className="my-auto flex flex-col items-center text-center space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-[#7a3114]/25 border border-[#d96b52]/35 flex items-center justify-center">
                  <Presentation className="w-8 h-8 text-[#d96b52]" />
                </div>
                <div className="text-[20px] font-serif leading-snug text-[#f4f4f6]">
                  Paste your ideas and<br />turn them into slides
                </div>
                <input
                  ref={slideFileRef}
                  type="file"
                  accept=".txt,.md,.csv,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const txt = await f.text();
                    void runSlidesAi(`Turn this file (${f.name}) into a crisp presentation:\n${txt.slice(0, 3500)}`);
                  }}
                />
                <button
                  type="button"
                  onClick={() => slideFileRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.08] text-left transition"
                >
                  <Upload className="w-4 h-4 text-[#9898a1] shrink-0" />
                  <div>
                    <div className="text-[12.5px] font-medium text-[#ededef]">Start from a file</div>
                    <div className="text-[11px] text-[#7c7c85]">Notes, a doc, Markdown, or CSV</div>
                  </div>
                </button>
                <div className="relative">
                  <select
                    value={designSystem}
                    onChange={(e) => setDesignSystem(e.target.value as DesignSystemTheme)}
                    className="appearance-none pl-3 pr-8 py-1.5 rounded-lg bg-[#1d1d22] border border-white/[0.1] text-[12px] text-[#d4d4dc] focus:outline-none cursor-pointer"
                  >
                    {(Object.keys(THEME_PALETTES) as DesignSystemTheme[]).map((t) => (
                      <option key={t} value={t} className="bg-[#141418]">
                        Design system: {t}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#8c8c96] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {slideMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl px-3 py-2 text-[12px] leading-relaxed ${
                      m.role === 'user' ? 'bg-white/[0.08] text-[#ededef] ml-4' : 'bg-[#1c1c22] text-[#b4b4bd] mr-4'
                    }`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSlidesAi();
            }}
            className="p-3 border-t border-white/[0.07]"
          >
            <div className="rounded-xl bg-[#1b1b20] border border-white/[0.09] px-3 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  value={slidePrompt}
                  onChange={(e) => setSlidePrompt(e.target.value)}
                  placeholder="Describe your presentation or paste an outline..."
                  className="flex-1 bg-transparent text-[12.5px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={studioBusy || !slidePrompt.trim()}
                  className="p-1.5 rounded-lg bg-white/[0.1] hover:bg-[#d96b52] text-white disabled:opacity-35 transition"
                >
                  {studioBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-[#7c7c85]">
                <div className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5" />
                  <Mic className="w-3.5 h-3.5" />
                </div>
                <span>Aegis Slides · {designSystem}</span>
              </div>
            </div>
          </form>
        </div>

        {/* Right Live Slide Canvas */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#18181b] relative">
          <div className="h-12 px-4 border-b border-white/[0.07] flex items-center justify-between shrink-0 bg-[#151518]">
            <div className="flex items-center gap-2 text-[12.5px] text-[#d4d4dc]">
              <Presentation className="w-4 h-4 text-[#d96b52]" />
              <span className="truncate max-w-xs">{deckTitle}</span>
              {studioStatus && <span className="text-[11px] text-emerald-400 ml-2">{studioStatus}</span>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPresenting((v) => !v)}
                disabled={slides.length === 0}
                className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.08] disabled:opacity-30"
                title="Present"
              >
                <Play className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const keys = Object.keys(THEME_PALETTES) as DesignSystemTheme[];
                  setDesignSystem(keys[(keys.indexOf(designSystem) + 1) % keys.length]);
                }}
                className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.08]"
                title="Cycle Design System Theme"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => downloadBlob(`${(deckTitle || 'deck').replace(/[^a-z0-9-_]+/gi, '_')}.html`, buildHtmlDeckExport(deckTitle, slides, designSystem), 'text/html')}
                disabled={slides.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f4f4f6] hover:bg-white text-[#111114] text-[12px] font-medium disabled:opacity-40 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 overflow-auto">
            {!activeSlide ? (
              <div className="text-center space-y-3">
                <Presentation className="w-10 h-10 text-[#4c4c56] mx-auto" />
                <p className="text-[13px] text-[#7c7c85]">This presentation has no slides yet. Add one, or let Aegis add some.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSlides([{ id: `sl-${Date.now()}`, title: 'Executive Overview', subtitle: 'Key narrative & goals', bullets: ['Core problem solved', 'System architecture', 'Next milestone'] }]);
                    setActiveSlideIdx(0);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#26262d] hover:bg-[#32323c] border border-white/[0.1] text-[12px] font-medium text-[#ededef] transition"
                >
                  Add slide
                </button>
              </div>
            ) : (
              <div className="w-full max-w-[820px] space-y-4">
                {/* 16:9 Editable Slide Canvas */}
                <div
                  style={{
                    background: palette.bg,
                    color: palette.fg,
                    transform: `scale(${slideZoom / 100})`,
                    transformOrigin: 'top center',
                  }}
                  className="w-full aspect-video rounded-2xl border border-white/[0.12] shadow-[0_24px_70px_rgba(0,0,0,0.65)] p-10 flex flex-col justify-between transition"
                >
                  <div>
                    <div className="flex items-center justify-between mb-4">
                      <span style={{ color: palette.accent }} className="font-mono text-[11px] uppercase tracking-widest">
                        Slide {activeSlideIdx + 1} / {slides.length}
                      </span>
                      <span style={{ color: palette.muted }} className="text-[11px]">{designSystem}</span>
                    </div>
                    <input
                      value={activeSlide.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSlides((prev) => prev.map((s, i) => (i === activeSlideIdx ? { ...s, title: val } : s)));
                      }}
                      className="w-full bg-transparent text-[30px] font-semibold tracking-tight focus:outline-none mb-2"
                    />
                    <input
                      value={activeSlide.subtitle}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSlides((prev) => prev.map((s, i) => (i === activeSlideIdx ? { ...s, subtitle: val } : s)));
                      }}
                      placeholder="Subtitle..."
                      style={{ color: palette.muted }}
                      className="w-full bg-transparent text-[15px] focus:outline-none mb-5"
                    />
                    <div className="space-y-2.5">
                      {activeSlide.bullets.map((b, bIdx) => (
                        <div key={bIdx} className="flex items-start gap-2.5">
                          <span style={{ background: palette.accent }} className="w-1.5 h-1.5 rounded-full mt-2 shrink-0" />
                          <input
                            value={b}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSlides((prev) =>
                                prev.map((s, i) =>
                                  i === activeSlideIdx
                                    ? { ...s, bullets: s.bullets.map((old, j) => (j === bIdx ? val : old)) }
                                    : s,
                                ),
                              );
                            }}
                            className="flex-1 bg-transparent text-[15px] leading-relaxed focus:outline-none"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Slide Filmstrip */}
                <div className="flex items-center gap-2 overflow-x-auto pb-12">
                  {slides.map((s, idx) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setActiveSlideIdx(idx)}
                      className={`px-3 py-2 rounded-xl border text-left min-w-[130px] max-w-[160px] transition ${
                        idx === activeSlideIdx
                          ? 'bg-[#222229] border-[#d96b52] text-white'
                          : 'bg-[#141418] border-white/[0.08] text-[#8c8c96] hover:text-white'
                      }`}
                    >
                      <div className="font-mono text-[9.5px] text-[#d96b52]">#{idx + 1}</div>
                      <div className="text-[11px] font-medium truncate">{s.title}</div>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const next = { id: `sl-${Date.now()}`, title: `Slide ${slides.length + 1}`, subtitle: '', bullets: ['New bullet point'] };
                      setSlides((prev) => [...prev, next]);
                      setActiveSlideIdx(slides.length);
                    }}
                    className="px-3 py-2 rounded-xl border border-dashed border-white/[0.15] text-[11px] text-[#9898a1] hover:text-white hover:border-white/30 shrink-0"
                  >
                    + Add slide
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Floating Slides Toolbar */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-[#202025]/95 border border-white/[0.1] shadow-xl">
            <button
              type="button"
              onClick={() => {
                if (!activeSlide) return;
                setSlides((prev) => prev.map((s, i) => (i === activeSlideIdx ? { ...s, bullets: [...s.bullets, 'New insight point'] } : s)));
              }}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Add bullet"
            >
              <Type className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void runSlidesAi('Add a visual architecture slide and refine the deck')}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Add visual slide"
            >
              <ImageIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void runSlidesAi('Add a metrics comparison table slide')}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]"
              title="Add data slide"
            >
              <Table2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (slides.length > 0) {
                  setSlides((prev) => prev.filter((_, i) => i !== activeSlideIdx));
                  setActiveSlideIdx((idx) => Math.max(0, idx - 1));
                }
              }}
              className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-rose-400 hover:bg-white/[0.08]"
              title="Delete current slide"
            >
              <Shapes className="w-4 h-4" />
            </button>
            <div className="w-px h-4 bg-white/[0.1] mx-1" />
            <button
              type="button"
              onClick={() => void runSlidesAi('Polish and strengthen all slide titles and bullets')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/[0.09] hover:bg-white/[0.16] text-[12px] font-medium text-white"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#d96b52]" />
              <span>Ask Aegis</span>
            </button>
          </div>

          <div className="absolute bottom-4 right-4 flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#202025] border border-white/[0.1] text-[11px] font-mono text-[#a1a1aa]">
            <button type="button" onClick={() => setSlideZoom((z) => Math.max(70, z - 10))} className="px-1 hover:text-white">-</button>
            <span>{slideZoom}%</span>
            <button type="button" onClick={() => setSlideZoom((z) => Math.min(120, z + 10))} className="px-1 hover:text-white">+</button>
          </div>

          {presenting && activeSlide && (
            <div className="fixed inset-0 z-[140] bg-black flex flex-col items-center justify-center p-10">
              <div style={{ background: palette.bg, color: palette.fg }} className="w-full max-w-[1160px] aspect-video rounded-2xl border border-white/15 p-14 flex flex-col justify-center">
                <div style={{ color: palette.accent }} className="font-mono text-xs uppercase tracking-widest mb-4">
                  Slide {activeSlideIdx + 1} / {slides.length}
                </div>
                <h1 className="text-5xl font-semibold mb-3">{activeSlide.title}</h1>
                {activeSlide.subtitle && <p style={{ color: palette.muted }} className="text-xl mb-8">{activeSlide.subtitle}</p>}
                <ul className="space-y-4 text-2xl list-disc pl-7">
                  {activeSlide.bullets.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
              </div>
              <div className="mt-5 flex items-center gap-3">
                <button type="button" onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))} className="p-2 rounded-lg bg-white/10 text-white"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" onClick={() => setPresenting(false)} className="px-4 py-1.5 rounded-lg bg-white text-black text-xs font-medium">Exit Present</button>
                <button type="button" onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))} className="p-2 rounded-lg bg-white/10 text-white"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== DESIGN STUDIO (Matches Source 6) ====================
  if (mode === 'design') {
    return (
      <div data-artifacts-studio="design" className="h-full w-full flex bg-[#141416] text-[#ededef] overflow-hidden">
        {/* Left AI Composer Pane */}
        <div className="w-[340px] border-r border-white/[0.08] bg-[#141416] flex flex-col shrink-0">
          <div className="h-12 px-3.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMode('hub')}
                className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.07]"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <input
                value={designTitle}
                onChange={(e) => setDesignTitle(e.target.value)}
                className="bg-transparent text-[13px] font-medium text-[#ededef] focus:outline-none truncate w-44"
              />
            </div>
            <button
              type="button"
              onClick={saveCurrentDesign}
              disabled={!designHtml.trim()}
              className="p-1.5 rounded-lg text-[#9898a1] hover:text-white hover:bg-white/[0.07] disabled:opacity-30"
              title="Save design to Artifacts"
            >
              <Save className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-6 flex flex-col">
            {designMessages.length === 0 ? (
              <div className="my-auto flex flex-col items-center text-center space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-[#4a2896]/25 border border-violet-400/35 flex items-center justify-center">
                  <Palette className="w-8 h-8 text-violet-300" />
                </div>
                <div className="text-[20px] font-serif leading-snug text-[#f4f4f6]">
                  Describe an idea and<br />turn it into a design
                </div>
                <div className="relative">
                  <select
                    value={designSystem}
                    onChange={(e) => setDesignSystem(e.target.value as DesignSystemTheme)}
                    className="appearance-none pl-3 pr-8 py-1.5 rounded-lg bg-[#1d1d22] border border-white/[0.1] text-[12px] text-[#d4d4dc] focus:outline-none cursor-pointer"
                  >
                    {(Object.keys(THEME_PALETTES) as DesignSystemTheme[]).map((t) => (
                      <option key={t} value={t} className="bg-[#141418]">
                        Design system: {t}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#8c8c96] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {designMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl px-3 py-2 text-[12px] leading-relaxed ${
                      m.role === 'user' ? 'bg-white/[0.08] text-[#ededef] ml-4' : 'bg-[#1c1c22] text-[#b4b4bd] mr-4'
                    }`}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runDesignAi();
            }}
            className="p-3 border-t border-white/[0.07]"
          >
            <div className="rounded-xl bg-[#1b1b20] border border-white/[0.09] px-3 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  value={designPrompt}
                  onChange={(e) => setDesignPrompt(e.target.value)}
                  placeholder="Describe a UI, landing page, poster, or dashboard..."
                  className="flex-1 bg-transparent text-[12.5px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={studioBusy || !designPrompt.trim()}
                  className="p-1.5 rounded-lg bg-white/[0.1] hover:bg-violet-500 text-white disabled:opacity-35 transition"
                >
                  {studioBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-[#7c7c85]">
                <span>HTML / CSS / SVG Sandbox</span>
                <span>{designSystem}</span>
              </div>
            </div>
          </form>
        </div>

        {/* Right Live Design Preview Canvas */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#18181b]">
          <div className="h-12 px-4 border-b border-white/[0.07] flex items-center justify-between bg-[#151518]">
            <div className="flex items-center gap-2 text-[12.5px] text-[#d4d4dc]">
              <Palette className="w-4 h-4 text-violet-400" />
              <span>{designTitle}</span>
              {studioStatus && <span className="text-[11px] text-emerald-400 ml-2">{studioStatus}</span>}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDesignShowCode((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] border transition ${
                  designShowCode ? 'bg-white/[0.12] border-white/20 text-white' : 'border-white/[0.08] text-[#9898a1] hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>{designShowCode ? 'Preview' : 'Code'}</span>
              </button>
              <button
                type="button"
                disabled={!designHtml.trim()}
                onClick={() => downloadBlob(`${(designTitle || 'design').replace(/[^a-z0-9-_]+/gi, '_')}.html`, designHtml, 'text/html')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#f4f4f6] hover:bg-white text-[#111114] text-[12px] font-medium disabled:opacity-40 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex items-center justify-center p-4">
            {!designHtml.trim() ? (
              <div className="text-center space-y-2">
                {studioBusy ? (
                  <>
                    <Loader2 className="w-6 h-6 text-violet-400 animate-spin mx-auto" />
                    <p className="text-[12.5px] text-[#8c8c96]">Generating live design canvas...</p>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-8 h-8 text-[#3f3f48] mx-auto" />
                    <p className="text-[12.5px] text-[#7c7c85]">Describe a UI or layout on the left to render it live here.</p>
                  </>
                )}
              </div>
            ) : designShowCode ? (
              <textarea
                value={designHtml}
                onChange={(e) => setDesignHtml(e.target.value)}
                className="w-full h-full rounded-xl bg-[#0e0e12] border border-white/[0.08] p-4 font-mono text-[12px] text-[#d4d4dc] focus:outline-none resize-none"
              />
            ) : (
              <iframe
                title={designTitle}
                sandbox="allow-scripts"
                srcDoc={designHtml}
                className="w-full h-full rounded-xl border border-white/[0.1] bg-[#0e0e11]"
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  // ==================== MAIN ARTIFACTS HUB (Matches Source 5) ====================
  const hubContent = (
    <div
      data-artifacts-gallery="true"
      className={fullPage ? 'h-full w-full overflow-y-auto bg-[#161618] text-[#ededef]' : 'w-full max-w-[1040px] max-h-[88vh] rounded-2xl bg-[#161618] border border-white/[0.1] shadow-[0_28px_90px_rgba(0,0,0,0.85)] overflow-y-auto text-[#ededef]'}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="max-w-[980px] mx-auto px-7 py-8 space-y-7">
        {/* Title Row */}
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-[28px] font-serif tracking-[-0.02em] text-[#f4f4f6]">Artifacts</h1>
          <div className="flex items-center gap-2">
            {artifacts.length > 0 && onClearAllArtifacts && (
              confirmClear ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[11px]">
                  <span className="text-rose-200">Delete all {artifacts.length}?</span>
                  <button type="button" onClick={() => { onClearAllArtifacts(); setConfirmClear(false); }} className="px-2 py-0.5 rounded bg-rose-500 text-white font-medium">Yes</button>
                  <button type="button" onClick={() => setConfirmClear(false)} className="px-1.5 py-0.5 text-[#a1a1aa]">No</button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] text-[#7c7c85] hover:text-rose-300 hover:bg-rose-500/10 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )
            )}
            {!fullPage && onClose && (
              <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.08]">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Tabs (All / Yours / Shared with you) + Right Utility Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 text-[13px]">
            {(
              [
                ['all', 'All'],
                ['yours', 'Yours'],
                ['shared', 'Shared with you'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setOwnershipTab(id)}
                className={`px-3 py-1 rounded-lg transition ${
                  ownershipTab === id ? 'bg-white/[0.11] text-[#f4f4f6] font-medium' : 'text-[#8c8c96] hover:text-[#ededef]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 relative">
            {searchOpen && (
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search artifacts..."
                className="w-48 px-3 py-1 rounded-lg bg-[#0e0e11] border border-white/[0.1] text-[12px] text-[#ededef] placeholder:text-[#64646d] focus:outline-none focus:border-[#d96b52]/60"
              />
            )}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              className={`p-1.5 rounded-lg transition ${searchOpen ? 'bg-white/[0.1] text-white' : 'text-[#8c8c96] hover:text-white hover:bg-white/[0.07]'}`}
              title="Search"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowFilterMenu((v) => !v)}
              className={`p-1.5 rounded-lg transition ${kindFilter !== 'all' ? 'bg-[#d96b52]/20 text-[#d96b52]' : 'text-[#8c8c96] hover:text-white hover:bg-white/[0.07]'}`}
              title="Filter by type"
            >
              <Filter className="w-4 h-4" />
            </button>
            {showFilterMenu && (
              <div className="absolute right-12 top-9 z-30 w-40 rounded-xl bg-[#1b1b20] border border-white/[0.1] shadow-2xl p-1 text-[12px]">
                {(['all', 'docs', 'slides', 'design', 'code'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setKindFilter(k);
                      setShowFilterMenu(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg capitalize ${
                      kindFilter === k ? 'bg-white/[0.1] text-white font-medium' : 'text-[#a1a1aa] hover:bg-white/[0.05]'
                    }`}
                  >
                    {k === 'all' ? 'All types' : k}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setLayout((l) => (l === 'grid' ? 'list' : 'grid'))}
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07] transition"
              title={layout === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            >
              {layout === 'grid' ? <List className="w-4 h-4" /> : <LayoutGrid className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMode('docs')}
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07] transition"
              title="Create new artifact"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Make something new — Iconic Colored Square Tiles (Matches Source 5) */}
        <div className="space-y-3">
          <div className="text-[12.5px] text-[#8c8c96]">Make something new</div>
          <div className="flex flex-wrap items-start gap-3">
            {/* Docs (Blue) */}
            <button
              type="button"
              onClick={() => {
                setDocTitle('Untitled');
                setDocBody('');
                setDocMessages([]);
                setMode('docs');
              }}
              className="group text-left space-y-2"
            >
              <div className="w-[126px] h-[94px] rounded-xl bg-gradient-to-br from-[#174b8f] to-[#0f3466] border border-sky-300/20 group-hover:border-sky-300/45 flex items-center justify-center shadow-lg transition-all group-hover:-translate-y-0.5 relative overflow-hidden">
                <div className="absolute inset-1.5 rounded-lg border border-sky-200/10 pointer-events-none" />
                <FileText className="w-8 h-8 text-sky-100/90 stroke-[1.6]" />
              </div>
              <div className="text-[12.5px] font-medium text-[#d4d4dc] group-hover:text-white">Docs</div>
            </button>

            {/* Slides (Terracotta) */}
            <button
              type="button"
              onClick={() => {
                setDeckTitle('Untitled presentation');
                setSlides([]);
                setSlideMessages([]);
                setMode('slides');
              }}
              className="group text-left space-y-2"
            >
              <div className="w-[126px] h-[94px] rounded-xl bg-gradient-to-br from-[#8c3b18] to-[#5e240d] border border-orange-300/20 group-hover:border-orange-300/45 flex items-center justify-center shadow-lg transition-all group-hover:-translate-y-0.5 relative overflow-hidden">
                <div className="absolute inset-1.5 rounded-lg border border-orange-200/10 pointer-events-none" />
                <Presentation className="w-8 h-8 text-orange-100/90 stroke-[1.6]" />
              </div>
              <div className="text-[12.5px] font-medium text-[#d4d4dc] group-hover:text-white">Slides</div>
            </button>

            {/* Design (Violet) */}
            <button
              type="button"
              onClick={() => {
                setDesignTitle('Untitled design');
                setDesignHtml('');
                setDesignMessages([]);
                setMode('design');
              }}
              className="group text-left space-y-2"
            >
              <div className="w-[126px] h-[94px] rounded-xl bg-gradient-to-br from-[#5b33b5] to-[#3a1f7a] border border-violet-300/20 group-hover:border-violet-300/45 flex items-center justify-center shadow-lg transition-all group-hover:-translate-y-0.5 relative overflow-hidden">
                <div className="absolute inset-1.5 rounded-lg border border-violet-200/10 pointer-events-none" />
                <Palette className="w-8 h-8 text-violet-100/90 stroke-[1.6]" />
              </div>
              <div className="text-[12.5px] font-medium text-[#d4d4dc] group-hover:text-white">Design</div>
            </button>

            {/* Quick Custom Prompt (+) */}
            <button
              type="button"
              onClick={() => onAskAegisCreate('Create a new structured technical report or interactive artifact in Workspace')}
              className="w-[46px] h-[94px] rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-[#9898a1] hover:text-white transition"
              title="Ask Aegis in Workspace to generate a custom artifact"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 3-Column Rich Preview Cards Grid (Matches Source 5) */}
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.09] bg-[#121215] py-14 px-6 text-center space-y-2">
            <MessageSquare className="w-7 h-7 text-[#52525b] mx-auto" />
            <div className="text-[14px] font-medium text-[#e4e4e7]">
              {artifacts.length === 0 ? 'No artifacts yet' : 'No matching artifacts'}
            </div>
            <p className="text-[12px] text-[#7c7c85] max-w-md mx-auto">
              Start a new Doc, Slides deck, or Design above — or generate code, tables, and reports in Workspace chat.
            </p>
          </div>
        ) : layout === 'grid' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((art) => {
              const isSlide = art.kind === 'ppt';
              const isDoc = ['md', 'pdf', 'docx', 'latex'].includes(art.kind);
              const isDesign = ['html', '3d', 'image'].includes(art.kind);
              const topBg = isSlide
                ? 'from-[#332717] to-[#211a11]'
                : isDoc
                  ? 'from-[#163159] to-[#112442]'
                  : isDesign
                    ? 'from-[#3a2a12] to-[#241b0c]'
                    : 'from-[#222226] to-[#1a1a1d]';
              return (
                <div
                  key={art.id}
                  onClick={() => openExistingArtifact(art)}
                  className="group rounded-2xl bg-[#1c1c1f] border border-white/[0.08] hover:border-white/[0.2] overflow-hidden cursor-pointer transition-all hover:-translate-y-0.5 flex flex-col"
                >
                  {/* Visual Preview Bay */}
                  <div className={`relative h-[156px] p-4 bg-gradient-to-b ${topBg} flex items-end justify-center overflow-hidden`}>
                    {onDeleteArtifact && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteArtifact(art);
                        }}
                        className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-black/55 text-[#a1a1aa] hover:text-rose-400 opacity-0 group-hover:opacity-100 transition z-10"
                        title="Delete artifact"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {art.previewImage ? (
                      <img src={art.previewImage} alt={art.title} className="w-full h-full object-cover rounded-lg border border-white/10" />
                    ) : isDoc ? (
                      <div className="w-[88%] h-[132px] translate-y-2 rounded-t-xl bg-[#141416] border border-white/[0.1] p-3.5 shadow-2xl overflow-hidden">
                        <div className="font-serif text-[13px] font-medium text-[#f4f4f6] leading-snug line-clamp-2 mb-1.5">
                          {art.title}
                        </div>
                        <div className="text-[9.5px] text-[#7c7c85] leading-relaxed line-clamp-4 whitespace-pre-wrap">
                          {art.content || art.fileName}
                        </div>
                      </div>
                    ) : isSlide ? (
                      <div className="w-[90%] h-[120px] rounded-xl bg-[#101215] border border-white/[0.12] p-3.5 shadow-2xl flex items-center justify-between gap-2 overflow-hidden">
                        <div className="min-w-0">
                          <div className="text-[14px] font-semibold text-white truncate">{art.title}</div>
                          <div className="text-[9px] text-[#8c8c96] mt-1 line-clamp-2">{art.slides?.[0]?.subtitle || 'Presentation deck'}</div>
                        </div>
                        <div className="w-12 h-12 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center shrink-0">
                          <Presentation className="w-5 h-5 text-[#d96b52]" />
                        </div>
                      </div>
                    ) : isDesign ? (
                      <div className="w-[88%] h-[126px] translate-y-2 rounded-t-xl bg-[#141416] border border-white/[0.1] p-3 shadow-2xl grid grid-cols-3 gap-2">
                        <div className="rounded-md bg-white/[0.08] h-14" />
                        <div className="rounded-md bg-white/[0.08] h-14" />
                        <div className="rounded-md bg-white/[0.08] h-14" />
                        <div className="col-span-3 rounded-md bg-white/[0.05] h-8" />
                      </div>
                    ) : (
                      <div className="w-[88%] h-[126px] translate-y-2 rounded-t-xl bg-[#111114] border border-white/[0.09] p-3 font-mono text-[9px] text-[#a1a1aa] leading-relaxed overflow-hidden shadow-2xl">
                        <div className="whitespace-pre-wrap line-clamp-6">
                          {art.content || `// ${art.fileName}\nexport default function main() {}`}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Clean Card Footer */}
                  <div className="px-4 py-3 flex items-center justify-between gap-2 bg-[#1c1c1f]">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#f4f4f6] truncate">{art.title}</div>
                      <div className="text-[11px] text-[#8c8c96] mt-0.5 truncate">
                        {art.categoryLabel} · {formatShortDate(art.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerArtifactDownload(art);
                      }}
                      className="p-1.5 rounded-lg text-[#7c7c85] hover:text-white hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 transition shrink-0"
                      title={`Download ${art.fileName}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] border-y border-white/[0.06]">
            {filtered.map((art) => (
              <div
                key={art.id}
                onClick={() => openExistingArtifact(art)}
                className="py-3 px-2 flex items-center justify-between gap-3 hover:bg-white/[0.03] cursor-pointer rounded-lg transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <FileCode2 className="w-4 h-4 text-[#9898a1] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#f4f4f6] truncate">{art.title}</div>
                    <div className="text-[11px] text-[#7c7c85]">{art.categoryLabel} · {formatShortDate(art.createdAt)}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerArtifactDownload(art);
                    }}
                    className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {onDeleteArtifact && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteArtifact(art);
                      }}
                      className="p-1.5 rounded-lg text-[#8c8c96] hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (fullPage) return hubContent;

  return (
    <div
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      {hubContent}
    </div>
  );
};
