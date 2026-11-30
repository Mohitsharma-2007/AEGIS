import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Box,
  CheckSquare,
  ChevronDown,
  Code2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Filter,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  Monitor,
  MoreHorizontal,
  Music,
  Palette,
  Play,
  Plus,
  Presentation,
  Save,
  Search,
  Send,
  Shapes,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { apiPost } from '../lib/api.js';
import type { ChatMessage, ThreeDSceneSpec } from '../../shared/types.js';
import type { WorkspaceToolCardLike } from './WorkspaceChainOfThought.js';

export type ArtifactKind =
  | 'pdf'
  | 'docx'
  | 'md'
  | 'latex'
  | 'excel'
  | 'ppt'
  | 'video'
  | 'audio'
  | 'image'
  | '3d'
  | 'html'
  | 'mermaid'
  | 'code'
  | 'desktop'
  | 'browser';

export interface WorkspaceArtifact {
  id: string;
  title: string;
  fileName: string;
  kind: ArtifactKind;
  categoryLabel: string;
  extLabel: string;
  content?: string;
  url?: string;
  previewImage?: string;
  scene3D?: ThreeDSceneSpec | null;
  slides?: Array<{ title: string; subtitle?: string; bullets: string[] }>;
  toolCard?: WorkspaceToolCardLike;
  createdAt: string;
  sourceMessageId?: string;
  source?: 'chat' | 'bot' | 'vault' | 'tool';
}

export function inferArtifactKindFromExt(nameOrExt: string): {
  kind: ArtifactKind;
  categoryLabel: string;
  extLabel: string;
} {
  const clean = nameOrExt.toLowerCase().trim();
  const ext = clean.includes('.') ? clean.split('.').pop() || '' : clean;
  switch (ext) {
    case 'pdf':
      return { kind: 'pdf', categoryLabel: 'Document', extLabel: 'PDF' };
    case 'doc':
    case 'docx':
    case 'rtf':
      return { kind: 'docx', categoryLabel: 'Document', extLabel: ext.toUpperCase() };
    case 'md':
    case 'markdown':
    case 'txt':
      return { kind: 'md', categoryLabel: 'Markdown', extLabel: ext === 'txt' ? 'TXT' : 'MD' };
    case 'tex':
    case 'latex':
      return { kind: 'latex', categoryLabel: 'LaTeX', extLabel: 'TEX' };
    case 'xls':
    case 'xlsx':
    case 'csv':
    case 'tsv':
      return { kind: 'excel', categoryLabel: 'Spreadsheet', extLabel: ext.toUpperCase() };
    case 'ppt':
    case 'pptx':
    case 'key':
      return { kind: 'ppt', categoryLabel: 'Presentation', extLabel: ext.toUpperCase() };
    case 'mp4':
    case 'webm':
    case 'mov':
    case 'mkv':
    case 'avi':
      return { kind: 'video', categoryLabel: 'Video', extLabel: ext.toUpperCase() };
    case 'mp3':
    case 'wav':
    case 'ogg':
    case 'm4a':
    case 'flac':
      return { kind: 'audio', categoryLabel: 'Audio', extLabel: ext.toUpperCase() };
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
    case 'svg':
    case 'bmp':
      return { kind: 'image', categoryLabel: 'Image', extLabel: ext === 'jpeg' ? 'JPG' : ext.toUpperCase() };
    case 'glb':
    case 'gltf':
    case 'obj':
    case 'stl':
    case 'fbx':
    case 'ply':
    case 'step':
    case '3mf':
      return { kind: '3d', categoryLabel: '3D Model', extLabel: ext.toUpperCase() };
    case 'html':
    case 'htm':
      return { kind: 'html', categoryLabel: 'Interactive Web', extLabel: 'HTML' };
    case 'mmd':
    case 'mermaid':
      return { kind: 'mermaid', categoryLabel: 'Mermaid Diagram', extLabel: 'MERMAID' };
    default:
      return {
        kind: 'code',
        categoryLabel: 'Code',
        extLabel: (ext || 'CODE').toUpperCase().slice(0, 5),
      };
  }
}

export function getArtifactVisualStyle(kind: ArtifactKind): {
  icon: React.ReactNode;
  iconBg: string;
  accentText: string;
  cardTint: string;
} {
  switch (kind) {
    case 'pdf':
      return {
        icon: <FileText className="w-3.5 h-3.5 text-rose-400" />,
        iconBg: 'bg-rose-500/15 border-rose-500/30',
        accentText: 'text-rose-300',
        cardTint: 'from-rose-500/15 to-rose-500/5',
      };
    case 'docx':
      return {
        icon: <FileText className="w-3.5 h-3.5 text-sky-400" />,
        iconBg: 'bg-sky-500/15 border-sky-500/30',
        accentText: 'text-sky-300',
        cardTint: 'from-sky-500/15 to-sky-500/5',
      };
    case 'md':
      return {
        icon: <FileText className="w-3.5 h-3.5 text-[#f09b87]" />,
        iconBg: 'bg-[#d96b52]/15 border-[#d96b52]/30',
        accentText: 'text-[#f09b87]',
        cardTint: 'from-[#d96b52]/15 to-[#d96b52]/5',
      };
    case 'latex':
      return {
        icon: <Sigma className="w-3.5 h-3.5 text-violet-400" />,
        iconBg: 'bg-violet-500/15 border-violet-500/30',
        accentText: 'text-violet-300',
        cardTint: 'from-violet-500/15 to-violet-500/5',
      };
    case 'excel':
      return {
        icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />,
        iconBg: 'bg-emerald-500/15 border-emerald-500/30',
        accentText: 'text-emerald-300',
        cardTint: 'from-emerald-500/15 to-emerald-500/5',
      };
    case 'ppt':
      return {
        icon: <Presentation className="w-3.5 h-3.5 text-amber-400" />,
        iconBg: 'bg-amber-500/15 border-amber-500/30',
        accentText: 'text-amber-300',
        cardTint: 'from-amber-500/15 to-amber-500/5',
      };
    case 'mermaid':
      return {
        icon: <Layers className="w-3.5 h-3.5 text-emerald-400" />,
        iconBg: 'bg-emerald-500/15 border-emerald-500/30',
        accentText: 'text-emerald-300',
        cardTint: 'from-emerald-500/15 to-emerald-500/5',
      };
    case 'video':
      return {
        icon: <Film className="w-3.5 h-3.5 text-cyan-400" />,
        iconBg: 'bg-cyan-500/15 border-cyan-500/30',
        accentText: 'text-cyan-300',
        cardTint: 'from-cyan-500/15 to-cyan-500/5',
      };
    case 'audio':
      return {
        icon: <Music className="w-3.5 h-3.5 text-teal-400" />,
        iconBg: 'bg-teal-500/15 border-teal-500/30',
        accentText: 'text-teal-300',
        cardTint: 'from-teal-500/15 to-teal-500/5',
      };
    case 'image':
      return {
        icon: <ImageIcon className="w-3.5 h-3.5 text-pink-400" />,
        iconBg: 'bg-pink-500/15 border-pink-500/30',
        accentText: 'text-pink-300',
        cardTint: 'from-pink-500/15 to-pink-500/5',
      };
    case '3d':
      return {
        icon: <Box className="w-3.5 h-3.5 text-[#d96b52]" />,
        iconBg: 'bg-[#d96b52]/18 border-[#d96b52]/35',
        accentText: 'text-[#f09b87]',
        cardTint: 'from-[#d96b52]/20 to-amber-500/5',
      };
    case 'html':
      return {
        icon: <Code2 className="w-3.5 h-3.5 text-orange-400" />,
        iconBg: 'bg-orange-500/15 border-orange-500/30',
        accentText: 'text-orange-300',
        cardTint: 'from-orange-500/15 to-orange-500/5',
      };
    case 'desktop':
      return {
        icon: <Monitor className="w-3.5 h-3.5 text-[#d96b52]" />,
        iconBg: 'bg-[#d96b52]/15 border-[#d96b52]/30',
        accentText: 'text-[#f09b87]',
        cardTint: 'from-[#d96b52]/18 to-transparent',
      };
    case 'browser':
      return {
        icon: <Globe className="w-3.5 h-3.5 text-sky-400" />,
        iconBg: 'bg-sky-500/15 border-sky-500/30',
        accentText: 'text-sky-300',
        cardTint: 'from-sky-500/18 to-transparent',
      };
    default:
      return {
        icon: <FileCode2 className="w-3.5 h-3.5 text-[#c4c4ce]" />,
        iconBg: 'bg-white/[0.06] border-white/[0.12]',
        accentText: 'text-[#d4d4dc]',
        cardTint: 'from-white/[0.08] to-white/[0.02]',
      };
  }
}

export function triggerArtifactDownload(artifact: WorkspaceArtifact): void {
  if (artifact.url && (artifact.url.startsWith('data:') || artifact.url.startsWith('blob:') || artifact.url.startsWith('/'))) {
    const a = document.createElement('a');
    a.href = artifact.url;
    a.download = artifact.fileName || `${artifact.title}.txt`;
    a.click();
    return;
  }
  if (artifact.previewImage && artifact.previewImage.startsWith('data:')) {
    const a = document.createElement('a');
    a.href = artifact.previewImage;
    a.download = artifact.fileName.endsWith('.png') ? artifact.fileName : `${artifact.title.replace(/\s+/g, '-')}.png`;
    a.click();
    return;
  }
  const mime =
    artifact.kind === 'html'
      ? 'text/html;charset=utf-8'
      : artifact.kind === 'excel'
        ? 'text/csv;charset=utf-8'
        : artifact.kind === 'md' || artifact.kind === 'docx'
          ? 'text/markdown;charset=utf-8'
          : 'text/plain;charset=utf-8';
  const blob = new Blob([artifact.content || artifact.title], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.fileName || `${artifact.title.replace(/\s+/g, '-').toLowerCase()}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Extract all file, document, media, 3D, code, desktop & browser artifacts from a chat message */
export function extractArtifactsFromMessage(msg: ChatMessage): WorkspaceArtifact[] {
  const results: WorkspaceArtifact[] = [];
  const seen = new Set<string>();
  const ts = msg.createdAt || new Date().toISOString();

  // 1. Explicit artifacts attached in metadata
  const metaArtifacts = Array.isArray(msg.metadata?.artifacts)
    ? (msg.metadata.artifacts as Array<Partial<WorkspaceArtifact>>)
    : [];
  for (let i = 0; i < metaArtifacts.length; i++) {
    const raw = metaArtifacts[i];
    const fileName = raw.fileName || raw.title || `artifact-${i + 1}.md`;
    const inferred = inferArtifactKindFromExt(raw.kind || fileName);
    const id = raw.id || `art-meta-${msg.id}-${i}`;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({
      id,
      title: raw.title || fileName,
      fileName,
      kind: raw.kind || inferred.kind,
      categoryLabel: raw.categoryLabel || inferred.categoryLabel,
      extLabel: raw.extLabel || inferred.extLabel,
      content: raw.content,
      url: raw.url,
      previewImage: raw.previewImage,
      scene3D: raw.scene3D,
      slides: raw.slides,
      createdAt: ts,
      sourceMessageId: msg.id,
      source: 'chat',
    });
  }

  // 2. Tool cards that created files or generated previews
  const cards = (msg.metadata?.toolCards as WorkspaceToolCardLike[] | undefined) ?? [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (card.fileName || card.filePath) {
      const fName = card.fileName || card.filePath?.split(/[\\/]/).pop() || `file-${i + 1}`;
      const inferred = inferArtifactKindFromExt(card.format || fName);
      const id = `art-tool-${msg.id}-${i}-${fName}`;
      if (!seen.has(id)) {
        seen.add(id);
        results.push({
          id,
          title: fName.replace(/\.[^.]+$/, ''),
          fileName: fName,
          kind: inferred.kind,
          categoryLabel: inferred.categoryLabel,
          extLabel: inferred.extLabel,
          content: card.summary,
          url: card.url,
          previewImage: card.previewImage,
          toolCard: card,
          createdAt: ts,
          sourceMessageId: msg.id,
          source: 'tool',
        });
      }
    }
  }

  // 3. 3D scene attached to message metadata
  if (msg.metadata?.visual3D && typeof msg.metadata.visual3D === 'object') {
    const sc = msg.metadata.visual3D as ThreeDSceneSpec;
    const id = `art-3d-${msg.id}`;
    if (!seen.has(id)) {
      seen.add(id);
      results.push({
        id,
        title: sc.title || 'Interactive 3D Scene',
        fileName: `${(sc.title || 'scene').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.glb`,
        kind: '3d',
        categoryLabel: '3D Scene',
        extLabel: '3D',
        scene3D: sc,
        createdAt: ts,
        sourceMessageId: msg.id,
        source: 'chat',
      });
    }
  }

  // 4. Fenced substantial blocks in assistant messages (Mermaid, HTML, LaTeX, CSV, Markdown docs, Slides, SVG, Code)
  if (msg.role === 'assistant' && msg.content && msg.content.includes('```')) {
    // CRITICAL: use [ \t]+ (NOT \s+) so we never swallow the first line after the opening fence (e.g. `flowchart TD`)
    const fenceRe = /```([a-zA-Z0-9_-]*)(?:[ \t]+([^\n]+))?\r?\n([\s\S]*?)```/g;
    let m: RegExpExecArray | null;
    let blockIdx = 0;
    while ((m = fenceRe.exec(msg.content)) !== null) {
      const lang = (m[1] || '').toLowerCase().trim();
      const hintTitle = (m[2] || '').trim();
      const body = (m[3] || '').trim();
      if (body.length < 90 && !['html', 'svg', 'latex', 'tex', 'csv', 'mermaid', 'mmd', 'slides', 'pptx'].includes(lang)) {
        blockIdx++;
        continue;
      }
      let kind: ArtifactKind = 'code';
      let ext = lang || 'txt';
      let categoryLabel = 'Code';
      let extLabel = (lang || 'CODE').toUpperCase().slice(0, 7);
      if (lang === 'mermaid' || lang === 'mmd') {
        kind = 'mermaid';
        ext = 'mmd';
        categoryLabel = 'Mermaid Diagram';
        extLabel = 'MERMAID';
      } else if (lang === 'html' || body.startsWith('<!DOCTYPE html') || body.startsWith('<html')) {
        kind = 'html';
        ext = 'html';
        categoryLabel = 'Interactive Web';
        extLabel = 'HTML';
      } else if (lang === 'svg' || body.startsWith('<svg')) {
        kind = 'image';
        ext = 'svg';
        categoryLabel = 'Vector Graphic';
        extLabel = 'SVG';
      } else if (lang === 'latex' || lang === 'tex' || body.includes('\\documentclass')) {
        kind = 'latex';
        ext = 'tex';
        categoryLabel = 'LaTeX';
        extLabel = 'TEX';
      } else if (lang === 'csv') {
        kind = 'excel';
        ext = 'csv';
        categoryLabel = 'Spreadsheet';
        extLabel = 'CSV';
      } else if (lang === 'markdown' || lang === 'md') {
        kind = 'md';
        ext = 'md';
        categoryLabel = 'Document';
        extLabel = 'MD';
      } else if (lang === 'slides' || lang === 'pptx') {
        kind = 'ppt';
        ext = 'pptx';
        categoryLabel = 'Presentation';
        extLabel = 'PPTX';
      }

      const firstHeading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
      const mermaidKind =
        kind === 'mermaid'
          ? (body.match(/^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|timeline|mindmap)/i)?.[1] || 'Diagram')
          : '';
      const title =
        hintTitle ||
        firstHeading ||
        (kind === 'mermaid' ? `Mermaid ${mermaidKind.charAt(0).toUpperCase() + mermaidKind.slice(1)}` : `${categoryLabel} ${blockIdx + 1}`);
      const fileName = title.includes('.') ? title : `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}.${ext}`;
      const id = `art-fence-${msg.id}-${blockIdx}`;
      if (!seen.has(id)) {
        seen.add(id);
        results.push({
          id,
          title,
          fileName,
          kind,
          categoryLabel,
          extLabel,
          content: body,
          createdAt: ts,
          sourceMessageId: msg.id,
          source: 'chat',
        });
      }
      blockIdx++;
    }
  }

  // 5. Auto-package multi-slide decks written in assistant markdown (`### Slide 1 ...`, `## Slide 2 ...`) into an interactive 16:9 Slide Deck artifact
  if (msg.role === 'assistant' && msg.content && !results.some((r) => r.kind === 'ppt')) {
    const slideHeadingMatches = [...msg.content.matchAll(/(?:^|\n)(?:#{1,4}\s+|\*\*)Slide\s+(\d+)\s*(?:[:—–-]\s*([^\n*]+))?(?:\*\*)?/gi)];
    if (slideHeadingMatches.length >= 2) {
      const parsedSlides: Array<{ title: string; subtitle?: string; bullets: string[] }> = [];
      for (let si = 0; si < slideHeadingMatches.length; si++) {
        const cur = slideHeadingMatches[si];
        const startPos = (cur.index ?? 0) + cur[0].length;
        const endPos = si + 1 < slideHeadingMatches.length ? (slideHeadingMatches[si + 1].index ?? msg.content.length) : msg.content.length;
        const sectionRaw = msg.content.slice(startPos, endPos).replace(/```[\s\S]*?```/g, '').trim();
        const rawLines = sectionRaw
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && !/^-{3,}$/.test(l));
        const cleanMd = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
        const headingLabel = cleanMd(cur[2] || `Slide ${cur[1]}`);
        let subtitle: string | undefined;
        const bullets: string[] = [];
        for (const ln of rawLines) {
          if (/^[-*•\d.]+\s+/.test(ln)) {
            bullets.push(cleanMd(ln.replace(/^[-*•]\s+/, '').replace(/^\d+\.\s+/, '')));
          } else if (!subtitle && ln.length <= 120) {
            subtitle = cleanMd(ln.replace(/^#+\s*/, ''));
          } else {
            bullets.push(cleanMd(ln.replace(/^#+\s*/, '')));
          }
        }
        parsedSlides.push({
          title: headingLabel,
          subtitle,
          bullets: bullets.slice(0, 7),
        });
      }
      if (parsedSlides.length >= 2) {
        const deckTitle = parsedSlides[0].subtitle || parsedSlides[0].title || 'Aegis Presentation Deck';
        const deckId = `art-deck-${msg.id}`;
        if (!seen.has(deckId)) {
          seen.add(deckId);
          results.unshift({
            id: deckId,
            title: deckTitle.slice(0, 56),
            fileName: `${deckTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'presentation'}.pptx`,
            kind: 'ppt',
            categoryLabel: `${parsedSlides.length} Slides`,
            extLabel: 'PPTX',
            content: msg.content,
            slides: parsedSlides,
            createdAt: ts,
            sourceMessageId: msg.id,
            source: 'chat',
          });
        }
      }
    }
  }

  return results;
}

export function buildToolPreviewArtifact(card: WorkspaceToolCardLike): WorkspaceArtifact {
  const isBrowser = card.action === 'open_browser' || /browser/i.test(card.tool);
  const isDesktop = card.action === 'open_desktop' || /vision|screen|desktop|overlay/i.test(card.tool);
  const is3D = card.action === 'open_3d' || /3d/i.test(card.tool);

  if (card.fileName || card.filePath) {
    const fName = card.fileName || card.filePath?.split(/[\\/]/).pop() || 'document.md';
    const inferred = inferArtifactKindFromExt(card.format || fName);
    return {
      id: `tool-file-${Date.now()}-${fName}`,
      title: fName.replace(/\.[^.]+$/, ''),
      fileName: fName,
      kind: inferred.kind,
      categoryLabel: inferred.categoryLabel,
      extLabel: inferred.extLabel,
      content: card.summary,
      url: card.url,
      previewImage: card.previewImage,
      toolCard: card,
      createdAt: new Date().toISOString(),
      source: 'tool',
    };
  }

  if (isBrowser) {
    return {
      id: `tool-browser-${card.url || 'live'}`,
      title: card.url ? card.url.replace(/^https?:\/\//, '').slice(0, 42) : 'Aegis Browser',
      fileName: 'browser-session.html',
      kind: 'browser',
      categoryLabel: 'Live Browser',
      extLabel: 'WEB',
      url: card.url,
      previewImage: card.previewImage,
      toolCard: card,
      createdAt: new Date().toISOString(),
      source: 'tool',
    };
  }
  if (is3D) {
    return {
      id: `tool-3d-${Date.now()}`,
      title: card.summary || '3D Scene',
      fileName: 'aegis-scene.glb',
      kind: '3d',
      categoryLabel: '3D Model',
      extLabel: '3D',
      content: card.summary,
      toolCard: card,
      createdAt: new Date().toISOString(),
      source: 'tool',
    };
  }
  return {
    id: `tool-desktop-${isDesktop ? 'live' : card.tool}`,
    title: 'Desktop Screen Preview',
    fileName: 'desktop-screen.png',
    kind: 'desktop',
    categoryLabel: 'Live Desktop',
    extLabel: 'SCREEN',
    previewImage: card.previewImage,
    content: card.summary,
    toolCard: card,
    createdAt: new Date().toISOString(),
    source: 'tool',
  };
}

/** Claude-style crisp inline file / artifact chip inside the Chat stream (Reference Image 4) */
export const WorkspaceInlineArtifactStack: React.FC<{
  artifacts: WorkspaceArtifact[];
  activeArtifactId?: string | null;
  onOpenArtifact: (art: WorkspaceArtifact) => void;
}> = ({ artifacts, activeArtifactId, onOpenArtifact }) => {
  if (!artifacts.length) return null;
  return (
    <div className="w-full max-w-[460px] space-y-2 pt-1">
      {artifacts.map((art) => {
        const style = getArtifactVisualStyle(art.kind);
        const isActive = activeArtifactId === art.id;
        return (
          <div
            key={art.id}
            onClick={() => onOpenArtifact(art)}
            className={`group flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border cursor-pointer transition ${
              isActive
                ? 'bg-[#1a1a22] border-[#d96b52]/55 ring-1 ring-[#d96b52]/25'
                : 'bg-[#16161b] hover:bg-[#1b1b22] border-white/[0.08] hover:border-white/[0.16]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${style.iconBg}`}>
                {style.icon}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#ededef] truncate">{art.title}</div>
                <div className="text-[11px] text-[#8c8c96] flex items-center gap-1.5">
                  <span>{art.categoryLabel}</span>
                  <span>·</span>
                  <span className={`font-mono text-[10px] ${style.accentText}`}>{art.extLabel}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerArtifactDownload(art);
                }}
                title={`Download ${art.fileName}`}
                className="p-1.5 rounded-lg text-[#7c7c85] hover:text-white hover:bg-white/[0.08] transition"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })}

      {artifacts.length >= 2 && (
        <button
          type="button"
          onClick={() => artifacts.forEach((a) => triggerArtifactDownload(a))}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#16161b] hover:bg-[#1e1e26] border border-white/[0.08] text-[11.5px] text-[#d4d4dc] transition"
        >
          <Download className="w-3.5 h-3.5 text-[#8c8c96]" />
          <span>Download all ({artifacts.length})</span>
        </button>
      )}
    </div>
  );
};

/** Aegis Artifacts & Generated Files Gallery Modal — Aegis-created only, with Delete & Clean Layout */
export const WorkspaceArtifactsGallery: React.FC<{
  artifacts: WorkspaceArtifact[];
  onClose: () => void;
  onSelectArtifact: (art: WorkspaceArtifact) => void;
  onAskAegisCreate: (promptText: string) => void;
  onDeleteArtifact?: (art: WorkspaceArtifact) => void;
  onClearAllArtifacts?: () => void;
}> = ({ artifacts, onClose, onSelectArtifact, onAskAegisCreate, onDeleteArtifact, onClearAllArtifacts }) => {
  const [filter, setFilter] = useState<'all' | 'docs' | 'media' | 'code'>('all');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [askPrompt, setAskPrompt] = useState('');
  const askInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const counts = useMemo(() => {
    const docs = artifacts.filter((a) => ['pdf', 'docx', 'md', 'latex', 'excel', 'ppt'].includes(a.kind)).length;
    const media = artifacts.filter((a) => ['image', 'video', 'audio', 'desktop', 'browser'].includes(a.kind)).length;
    const code = artifacts.filter((a) => ['code', 'html', '3d'].includes(a.kind)).length;
    return { all: artifacts.length, docs, media, code };
  }, [artifacts]);

  const filtered = useMemo(() => {
    return artifacts.filter((a) => {
      if (query.trim() && !`${a.title} ${a.fileName} ${a.categoryLabel} ${a.extLabel}`.toLowerCase().includes(query.toLowerCase())) {
        return false;
      }
      if (filter === 'docs') return ['pdf', 'docx', 'md', 'latex', 'excel', 'ppt'].includes(a.kind);
      if (filter === 'media') return ['image', 'video', 'audio', 'desktop', 'browser'].includes(a.kind);
      if (filter === 'code') return ['code', 'html', '3d'].includes(a.kind);
      return true;
    });
  }, [artifacts, filter, query]);

  const formatDate = (iso?: string) => {
    if (!iso) return 'Just now';
    try {
      return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Recent';
    }
  };

  const quickPrompts = [
    { label: 'Presentation Deck', prompt: 'Create a clean 6-slide presentation deck on our project architecture and milestones', icon: <Presentation className="w-3.5 h-3.5 text-[#d96b52]" /> },
    { label: 'PDF / Report Doc', prompt: 'Draft a formatted executive summary report document ready for PDF/DOCX export', icon: <FileText className="w-3.5 h-3.5 text-sky-400" /> },
    { label: 'Spreadsheet Table', prompt: 'Build a structured budget and KPI tracker CSV spreadsheet with summary totals', icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" /> },
    { label: 'Markdown Spec', prompt: 'Write a detailed technical Markdown specification with architecture diagram notes', icon: <Palette className="w-3.5 h-3.5 text-violet-400" /> },
  ];

  return (
    <div
      data-artifacts-gallery="true"
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[960px] max-h-[86vh] rounded-2xl bg-[#0e0e11] border border-white/[0.1] shadow-[0_28px_90px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.07] bg-[#121216] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#d96b52]/15 border border-[#d96b52]/30 flex items-center justify-center">
              <Layers className="w-4.5 h-4.5 text-[#d96b52]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[16px] font-semibold tracking-tight text-[#ededef]">Artifacts &amp; Generated Files</h2>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.07] font-mono text-[10.5px] text-[#a1a1aa]">
                  {artifacts.length}
                </span>
              </div>
              <p className="text-[11.5px] text-[#7c7c85]">
                Files created by Aegis across Docs, Slides, Sheets, Code, LaTeX, Media, 3D &amp; Live Previews
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {artifacts.length > 0 && onClearAllArtifacts && (
              confirmClear ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[11px]">
                  <span className="text-rose-200">Delete all {artifacts.length}?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllArtifacts();
                      setConfirmClear(false);
                    }}
                    className="px-2 py-0.5 rounded bg-rose-500 text-white font-medium hover:bg-rose-400 transition"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-1.5 py-0.5 rounded text-[#a1a1aa] hover:text-white"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.07] hover:border-rose-500/30 text-[11.5px] text-[#9898a1] hover:text-rose-300 transition"
                  title="Delete all artifacts"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.08] transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Ask Aegis to Generate Bar (Aegis creates files — no blank Untitled templates) */}
        <div className="px-6 py-3.5 border-b border-white/[0.06] bg-[#101014] space-y-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!askPrompt.trim()) return;
              onAskAegisCreate(askPrompt.trim());
              setAskPrompt('');
            }}
            className="flex items-center gap-2 rounded-xl bg-[#0b0b0e] border border-white/[0.09] focus-within:border-[#d96b52]/55 px-3 py-2 transition"
          >
            <Layers className="w-4 h-4 text-[#d96b52] shrink-0" />
            <input
              ref={askInputRef}
              value={askPrompt}
              onChange={(e) => setAskPrompt(e.target.value)}
              placeholder="Ask Aegis to generate a document, presentation, spreadsheet, code file, or report..."
              className="flex-1 bg-transparent text-[12.5px] text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!askPrompt.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e37860] text-white text-[11.5px] font-medium disabled:opacity-35 transition shrink-0"
            >
              <Send className="w-3 h-3" />
              <span>Ask Aegis</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] text-[#64646d] mr-1">Draft templates (fills input — does not send):</span>
            {quickPrompts.map((qp) => (
              <button
                key={qp.label}
                type="button"
                onClick={() => {
                  setAskPrompt(qp.prompt);
                  requestAnimationFrame(() => askInputRef.current?.focus());
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#16161c] hover:bg-[#1e1e26] border border-white/[0.07] hover:border-[#d96b52]/40 text-[11px] text-[#d4d4dc] hover:text-white transition"
              >
                {qp.icon}
                <span>{qp.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Filter + Search + Layout Toolbar */}
        <div className="px-6 py-2.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 text-xs">
            {(
              [
                ['all', 'All', counts.all],
                ['docs', 'Docs & Data', counts.docs],
                ['media', 'Media & Previews', counts.media],
                ['code', 'Code & 3D', counts.code],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition ${
                  filter === id ? 'bg-white/[0.1] text-[#ededef] font-medium' : 'text-[#7c7c85] hover:text-[#ededef]'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono text-[10px] opacity-65">{count}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-[#64646d] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter files..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0b0b0f] border border-white/[0.08] text-xs text-[#ededef] placeholder:text-[#5c5c66] focus:outline-none focus:border-[#d96b52]/50"
              />
            </div>
            <div className="inline-flex rounded-lg bg-[#0b0b0f] border border-white/[0.08] p-0.5">
              <button
                type="button"
                onClick={() => setLayout('grid')}
                className={`p-1 rounded-md transition ${layout === 'grid' ? 'bg-white/[0.1] text-white' : 'text-[#64646d] hover:text-[#d4d4dc]'}`}
                title="Grid view"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLayout('list')}
                className={`p-1 rounded-md transition ${layout === 'list' ? 'bg-white/[0.1] text-white' : 'text-[#64646d] hover:text-[#d4d4dc]'}`}
                title="List view"
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Artifact Grid / List */}
        <div className="flex-1 overflow-y-auto p-6">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.09] bg-[#131318] py-12 px-6 text-center space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#d96b52]/12 border border-[#d96b52]/25 flex items-center justify-center mx-auto">
                <Layers className="w-4 h-4 text-[#d96b52]" />
              </div>
              <div className="text-[13.5px] font-semibold text-[#f4f4f6]">
                {artifacts.length === 0 ? 'No generated files yet' : 'No matching artifacts'}
              </div>
              <p className="text-xs text-[#8c8c96] max-w-md mx-auto leading-relaxed">
                Ask Aegis above or in Workspace chat to generate PDFs, DOCX, Markdown, Excel/CSV, Slides, LaTeX, code, media, or live previews.
              </p>
            </div>
          ) : layout === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((art) => {
                const st = getArtifactVisualStyle(art.kind);
                return (
                  <div
                    key={art.id}
                    onClick={() => {
                      onSelectArtifact(art);
                      onClose();
                    }}
                    className="group relative rounded-2xl bg-[#141419] border border-white/[0.08] hover:border-[#d96b52]/50 overflow-hidden cursor-pointer transition-all hover:-translate-y-0.5 flex flex-col"
                  >
                    {/* Visual Thumbnail Header */}
                    <div className={`relative h-36 p-3 bg-gradient-to-br ${st.cardTint} border-b border-white/[0.06] flex items-center justify-center overflow-hidden`}>
                      <span className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#0e0e11]/85 border border-white/[0.1] font-mono text-[9.5px] font-semibold ${st.accentText}`}>
                        {art.extLabel}
                      </span>
                      {onDeleteArtifact && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteArtifact(art);
                          }}
                          className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-[#0e0e11]/85 border border-white/[0.1] text-[#9898a1] hover:text-rose-400 hover:border-rose-500/40 opacity-80 group-hover:opacity-100 transition"
                          title={`Delete ${art.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {art.previewImage ? (
                        <img src={art.previewImage} alt={art.title} className="w-full h-full object-cover rounded-xl border border-white/[0.08]" />
                      ) : (
                        <div className="w-full h-full rounded-xl bg-[#0c0c10]/92 border border-white/[0.08] p-3 pt-6 overflow-hidden text-[10.5px] font-mono text-[#9898a1] leading-relaxed">
                          <div className="font-sans text-[11.5px] font-semibold text-[#ededef] truncate mb-1">{art.title}</div>
                          <div className="line-clamp-4 whitespace-pre-wrap opacity-80">
                            {art.content || `${art.categoryLabel} · ${art.fileName}`}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Footer Metadata + Actions */}
                    <div className="p-3.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${st.iconBg}`}>
                          {st.icon}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-[#ededef] truncate">{art.title}</div>
                          <div className="text-[10.5px] text-[#7c7c85] flex items-center gap-1.5 mt-0.5 truncate">
                            <span>{art.categoryLabel}</span>
                            <span>·</span>
                            <span>{formatDate(art.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerArtifactDownload(art);
                          }}
                          className="p-1.5 rounded-lg text-[#7c7c85] hover:text-white hover:bg-white/[0.08] transition"
                          title={`Download ${art.fileName}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <span className="p-1 rounded-lg text-[#64646d] group-hover:text-[#d96b52] transition">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((art) => {
                const st = getArtifactVisualStyle(art.kind);
                return (
                  <div
                    key={art.id}
                    onClick={() => {
                      onSelectArtifact(art);
                      onClose();
                    }}
                    className="group flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#141419] border border-white/[0.08] hover:border-[#d96b52]/45 cursor-pointer transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${st.iconBg}`}>
                        {st.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#ededef] truncate">{art.title}</div>
                        <div className="text-[11px] text-[#7c7c85] flex items-center gap-2">
                          <span className="truncate font-mono text-[10px]">{art.fileName}</span>
                          <span>·</span>
                          <span>{art.categoryLabel}</span>
                          <span>·</span>
                          <span>{formatDate(art.createdAt)}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`px-2 py-0.5 rounded-md bg-white/[0.05] font-mono text-[10px] ${st.accentText}`}>
                        {art.extLabel}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerArtifactDownload(art);
                        }}
                        className="p-1.5 rounded-lg text-[#7c7c85] hover:text-white hover:bg-white/[0.08]"
                        title="Download"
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
                          className="p-1.5 rounded-lg text-[#7c7c85] hover:text-rose-400 hover:bg-rose-500/12"
                          title="Delete artifact"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
