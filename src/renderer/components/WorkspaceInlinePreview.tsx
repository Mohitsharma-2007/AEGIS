import React, { useState } from 'react';
import {
  Box,
  Download,
  ExternalLink,
  Eye,
  Globe,
  LayoutGrid,
  Maximize2,
  Monitor,
  MousePointer2,
  PanelRight,
  Layers,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { WorkspaceToolCardLike } from './WorkspaceChainOfThought.js';

interface WorkspaceInlinePreviewProps {
  card: WorkspaceToolCardLike;
  onOpenSidePreview: (card: WorkspaceToolCardLike) => void;
  onOpenOverlay?: () => void;
  onOpenWhiteboard?: (projectId?: string) => void;
}

export const WorkspaceInlinePreview: React.FC<WorkspaceInlinePreviewProps> = ({
  card,
  onOpenSidePreview,
  onOpenOverlay,
  onOpenWhiteboard,
}) => {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState(1);

  const isBrowser = card.action === 'open_browser' || /browser/i.test(card.tool);
  const isDesktop = card.action === 'open_desktop' || /vision|screen|desktop|overlay/i.test(card.tool);
  const is3D = card.action === 'open_3d' || /3d/i.test(card.tool);
  const isWhiteboard = card.action === 'open_whiteboard' || /whiteboard/i.test(card.tool);

  const accentGlow = isBrowser
    ? 'from-sky-500/20 via-indigo-500/10 to-sky-500/20 border-sky-400/25'
    : isDesktop
      ? 'from-[#d96b52]/22 via-amber-500/10 to-[#d96b52]/20 border-[#d96b52]/25'
      : 'from-white/[0.08] via-white/[0.03] to-white/[0.08] border-white/[0.1]';

  const badgeIcon = isBrowser ? (
    <Globe className="w-3.5 h-3.5 text-sky-400" />
  ) : is3D ? (
    <Box className="w-3.5 h-3.5 text-[#d96b52]" />
  ) : isWhiteboard ? (
    <LayoutGrid className="w-3.5 h-3.5 text-emerald-400" />
  ) : (
    <Monitor className="w-3.5 h-3.5 text-[#d96b52]" />
  );

  const titleLabel = isBrowser
    ? card.url || 'Aegis Browser Preview'
    : isDesktop
      ? 'Desktop Screen Preview'
      : is3D
        ? 'Interactive 3D Scene'
        : isWhiteboard
          ? 'Aegis Whiteboard Update'
          : card.tool;

  // Compact non-visual action pill (e.g. 3D scene or whiteboard or app launch without screenshot)
  if (!card.previewImage) {
    return (
      <div className="w-full rounded-xl bg-[#16161b] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3 hover:border-white/[0.15] transition">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] flex items-center justify-center shrink-0">
            {badgeIcon}
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-medium text-[#ededef] truncate">{titleLabel}</div>
            <div className="text-[11px] text-[#8c8c96] truncate">{card.summary}</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isBrowser && (
            <button
              type="button"
              onClick={() => onOpenSidePreview(card)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#ededef] hover:bg-white text-[#0a0a0c] text-[11px] font-medium transition"
            >
              <PanelRight className="w-3 h-3" /> Take Control
            </button>
          )}
          {isDesktop && (
            <button
              type="button"
              onClick={() => onOpenSidePreview(card)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-[11px] text-[#ededef] transition"
            >
              <Eye className="w-3 h-3 text-[#d96b52]" /> Desktop Preview
            </button>
          )}
          {is3D && (
            <button
              type="button"
              onClick={() => (onOpenOverlay ? onOpenOverlay() : onOpenSidePreview(card))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#d96b52]/20 hover:bg-[#d96b52]/35 border border-[#d96b52]/40 text-[11px] text-[#f09b87] font-medium transition"
            >
              <Box className="w-3 h-3" /> Open 3D
            </button>
          )}
          {isWhiteboard && (
            <button
              type="button"
              onClick={() => onOpenWhiteboard?.(card.projectId)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#d96b52]/20 hover:bg-[#d96b52]/35 border border-[#d96b52]/40 text-[11px] text-[#f09b87] font-medium transition"
            >
              <LayoutGrid className="w-3 h-3" /> Open Board
            </button>
          )}
        </div>
      </div>
    );
  }

  // Operator-grade Full-Preview Visual Frame (ZERO vertical truncation!)
  return (
    <>
      <div className={`w-full rounded-2xl p-[1.5px] bg-gradient-to-br ${accentGlow} shadow-[0_14px_40px_rgba(0,0,0,0.42)]`}>
        <div className="rounded-[15px] bg-[#101014] overflow-hidden border border-white/[0.06]">
          {/* Browser / Desktop Mini Title Chrome */}
          <div className="h-10 px-3.5 bg-[#141419] border-b border-white/[0.065] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.07] text-[11px] font-medium text-[#ededef] shrink-0">
                {badgeIcon}
                <span>{isBrowser ? 'Browser Preview' : 'Desktop Preview'}</span>
              </span>
              <span className="text-[11.5px] text-[#8c8c96] truncate font-mono">
                {card.url || card.summary}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenSidePreview(card)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#ededef] transition"
                title="Open interactive preview panel on the right"
              >
                <PanelRight className="w-3 h-3 text-[#d96b52]" />
                <span>{isBrowser ? 'Take Control' : 'Inspect'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLightboxZoom(1);
                  setLightboxOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e27962] text-white text-[11px] font-medium transition"
                title="View complete full-size screen"
              >
                <Maximize2 className="w-3 h-3" />
                <span>Full Screen</span>
              </button>
            </div>
          </div>

          {/* Complete Uncropped Viewport Image */}
          <div
            className="relative group bg-[#09090c] cursor-zoom-in overflow-hidden"
            onClick={() => {
              setLightboxZoom(1);
              setLightboxOpen(true);
            }}
          >
            <img
              src={card.previewImage}
              alt={titleLabel}
              className="w-full h-auto max-h-[620px] object-contain mx-auto block"
            />
            {/* Operator-style Live Context Callout Pill (appears gently at bottom-left) */}
            <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-end justify-between gap-3">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0e0e12]/88 backdrop-blur-md border border-white/[0.12] shadow-lg max-w-[80%]">
                <MousePointer2 className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
                <span className="text-[11.5px] text-[#ededef] truncate">{card.summary}</span>
              </div>
              <span className="opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0e0e12]/90 backdrop-blur-md border border-white/[0.14] text-[10.5px] text-[#d4d4dc]">
                <Maximize2 className="w-3 h-3 text-[#d96b52]" /> Click for full size
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Complete Full-Size Screen Lightbox Modal */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/88 backdrop-blur-xl flex flex-col"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="h-12 px-5 border-b border-white/[0.08] bg-[#0e0e11]/95 flex items-center justify-between gap-4 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {badgeIcon}
              <span className="text-[13px] font-medium text-[#ededef] truncate">{titleLabel}</span>
              <span className="text-[11px] text-[#7c7c85] truncate hidden sm:inline">· {card.summary}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#d4d4dc]"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono text-[11px] text-[#9898a1] w-12 text-center tabular-nums">
                {Math.round(lightboxZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#d4d4dc]"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxZoom(1)}
                className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#d4d4dc]"
              >
                Fit
              </button>
              <a
                href={card.previewImage}
                download={`aegis-capture-${Date.now()}.png`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[11px] text-[#ededef]"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </a>
              <button
                type="button"
                onClick={() => {
                  setLightboxOpen(false);
                  onOpenSidePreview(card);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e27962] text-white text-[11px] font-medium"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Side Studio
              </button>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/[0.1] text-[#8c8c96] hover:text-white ml-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-auto p-6 flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={card.previewImage}
              alt={titleLabel}
              style={{ transform: `scale(${lightboxZoom})`, transformOrigin: 'center center' }}
              className="max-w-full max-h-full object-contain rounded-xl border border-white/[0.1] shadow-[0_24px_80px_rgba(0,0,0,0.75)] transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </>
  );
};
