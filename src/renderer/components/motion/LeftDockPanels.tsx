import React, { useState } from 'react';
import { Code2, Copy, Film, Layers, MessageSquareQuote, Package, Plus, Trash2, Upload } from 'lucide-react';
import { CAPTION_PRESETS, OPENMOTION_BLOCKS, type OpenMotionBlockSpec } from './motionTemplates.js';
import { buildStandaloneAnimatedSvg } from './MotionExporter.js';
import type {
  CaptionPresetId,
  CompositionDocument,
  LeftDockTabId,
  MediaAssetItem,
  TimelineElement,
} from './motionTypes.js';

interface LeftDockPanelsProps {
  activeTab: LeftDockTabId;
  onSelectTab: (t: LeftDockTabId) => void;
  compositions: CompositionDocument[];
  activeComp: CompositionDocument;
  assets: MediaAssetItem[];
  liveTime: number;
  selectedElement: TimelineElement | null;
  onSelectComp: (id: string) => void;
  onAddComp: () => void;
  onUpdateComp: (updater: (c: CompositionDocument) => CompositionDocument) => void;
  onInsertBlock: (spec: OpenMotionBlockSpec) => void;
  onInsertAsset: (asset: MediaAssetItem) => void;
  onUploadAsset: (file: File) => void;
  onGenerateAiAsset: (prompt: string) => Promise<void>;
  onOpenTemplates: () => void;
}

export const LeftDockPanels: React.FC<LeftDockPanelsProps> = ({
  activeTab,
  onSelectTab,
  compositions,
  activeComp,
  assets,
  liveTime,
  selectedElement,
  onSelectComp,
  onAddComp,
  onUpdateComp,
  onInsertBlock,
  onInsertAsset,
  onUploadAsset,
  onGenerateAiAsset,
  onOpenTemplates,
}) => {
  const [blockFilter, setBlockFilter] = useState<'all' | OpenMotionBlockSpec['category']>('all');
  const [aiImgPrompt, setAiImgPrompt] = useState('');
  const [generatingImg, setGeneratingImg] = useState(false);

  const tabs: Array<{ id: LeftDockTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'compositions', label: 'Comps', icon: Layers },
    { id: 'assets', label: 'Assets', icon: Film },
    { id: 'catalog', label: 'Blocks', icon: Package },
    { id: 'captions', label: 'Captions', icon: MessageSquareQuote },
    { id: 'code', label: 'Code', icon: Code2 },
  ];

  return (
    <div className="om-dock-card w-[268px] shrink-0 h-full">
      <div className="om-dock-tabs">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" data-active={activeTab === id} onClick={() => onSelectTab(id)} className="om-tab-btn">
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[11.5px]">
        {activeTab === 'compositions' && (
          <>
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--motion-strong)' }}>Compositions</span>
              <button type="button" onClick={onAddComp} className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium" style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}>
                <Plus className="w-3 h-3" /> New
              </button>
            </div>

            <div className="space-y-1.5">
              {compositions.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectComp(c.id)}
                  className="w-full p-2 rounded-lg border text-left transition"
                  style={{
                    background: c.id === activeComp.id ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                    borderColor: c.id === activeComp.id ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                  }}
                >
                  <div className="font-medium truncate" style={{ color: 'var(--motion-strong)' }}>{c.name}</div>
                  <div className="text-[10px] om-tabular mt-0.5" style={{ color: 'var(--motion-dim)' }}>
                    {c.width}×{c.height} · {c.fps}fps · {c.duration}s ({c.elements.length} tracks)
                  </div>
                </button>
              ))}
            </div>

            <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--motion-border-subtle)' }}>
              <div className="text-[10.5px]" style={{ color: 'var(--motion-dim)' }}>Canvas Format &amp; Duration</div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  ['16:9 HD', 1920, 1080],
                  ['9:16 Reel', 1080, 1920],
                  ['1:1 Square', 1080, 1080],
                  ['4:5 Social', 1080, 1350],
                ].map(([lbl, w, h]) => (
                  <button
                    key={String(lbl)}
                    type="button"
                    onClick={() => onUpdateComp((c) => ({ ...c, width: Number(w), height: Number(h) }))}
                    className="px-2 py-1 rounded border text-[10px]"
                    style={{
                      background: activeComp.width === Number(w) && activeComp.height === Number(h) ? 'var(--motion-raised)' : 'var(--motion-inset)',
                      borderColor: 'var(--motion-border-subtle)',
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between gap-2 text-[10.5px]">
                <span style={{ color: 'var(--motion-muted)' }}>Duration (sec)</span>
                <input
                  type="number"
                  min={2}
                  max={120}
                  value={activeComp.duration}
                  onChange={(e) => {
                    const dur = Math.max(2, Number(e.target.value) || 10);
                    onUpdateComp((c) => ({ ...c, duration: dur, outPoint: Math.min(c.outPoint, dur) }));
                  }}
                  className="om-ctrl w-20 text-right"
                />
              </label>
              <button
                type="button"
                onClick={onOpenTemplates}
                className="w-full py-2 rounded-lg border font-medium flex items-center justify-center gap-1.5 hover:bg-white/5"
                style={{ borderColor: 'var(--motion-border)', color: 'var(--motion-accent)' }}
              >
                <Layers className="w-3.5 h-3.5" /> Open Template Gallery
              </button>
            </div>
          </>
        )}

        {activeTab === 'assets' && (
          <>
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--motion-strong)' }}>Media &amp; AI Assets</span>
              <label className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[10.5px] cursor-pointer hover:bg-white/5" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                <Upload className="w-3 h-3" /> Upload
                <input
                  type="file"
                  accept="image/*,video/*,audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadAsset(f);
                  }}
                />
              </label>
            </div>

            <div className="rounded-lg border p-2 space-y-1.5" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
              <input
                value={aiImgPrompt}
                onChange={(e) => setAiImgPrompt(e.target.value)}
                placeholder="Generate SVG/visual card via AI…"
                className="om-ctrl w-full"
              />
              <button
                type="button"
                disabled={generatingImg || !aiImgPrompt.trim()}
                onClick={async () => {
                  setGeneratingImg(true);
                  try {
                    await onGenerateAiAsset(aiImgPrompt.trim());
                    setAiImgPrompt('');
                  } finally {
                    setGeneratingImg(false);
                  }
                }}
                className="w-full py-1.5 rounded font-medium text-[10.5px] disabled:opacity-40"
                style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}
              >
                {generatingImg ? 'Generating Asset…' : 'Generate AI Visual'}
              </button>
            </div>

            <div className="space-y-1.5">
              {assets.map((ast) => (
                <div key={ast.id} className="p-2 rounded-lg border flex items-center justify-between gap-2" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="min-w-0">
                    <div className="font-medium truncate" style={{ color: 'var(--motion-strong)' }}>{ast.name}</div>
                    <div className="text-[10px] uppercase font-mono" style={{ color: 'var(--motion-dim)' }}>{ast.kind}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInsertAsset(ast)}
                    className="px-2 py-1 rounded text-[10px] font-medium shrink-0"
                    style={{ background: 'var(--motion-raised)', color: 'var(--motion-accent)' }}
                  >
                    + Track
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'catalog' && (
          <>
            <div className="flex flex-wrap gap-1">
              {(['all', 'data', 'scenes', 'vfx', 'text-effects', 'code-animation'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setBlockFilter(cat)}
                  className="px-2 py-0.5 rounded text-[10px] capitalize border"
                  style={{
                    background: blockFilter === cat ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                    borderColor: blockFilter === cat ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                    color: blockFilter === cat ? 'var(--motion-accent)' : 'var(--motion-muted)',
                  }}
                >
                  {cat.replace('-', ' ')}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {OPENMOTION_BLOCKS.filter((b) => blockFilter === 'all' || b.category === blockFilter).map((b) => (
                <div key={b.id} className="rounded-lg border p-2.5 space-y-1.5" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[11px]" style={{ color: 'var(--motion-strong)' }}>{b.title}</span>
                    <button
                      type="button"
                      onClick={() => onInsertBlock(b)}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold shrink-0"
                      style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}
                    >
                      + Add
                    </button>
                  </div>
                  <p className="text-[10.5px] leading-snug" style={{ color: 'var(--motion-dim)' }}>{b.description}</p>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'captions' && (
          <>
            <label className="flex items-center justify-between px-2.5 py-2 rounded-lg border cursor-pointer" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
              <span className="font-medium">Show Captions Overlay</span>
              <input
                type="checkbox"
                checked={activeComp.captions.enabled}
                onChange={(e) => onUpdateComp((c) => ({ ...c, captions: { ...c.captions, enabled: e.target.checked } }))}
                className="accent-[#00ff08]"
              />
            </label>

            <div className="space-y-1">
              <div className="text-[10px]" style={{ color: 'var(--motion-dim)' }}>Artwork Style Preset</div>
              <div className="grid grid-cols-2 gap-1">
                {CAPTION_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onUpdateComp((c) => ({ ...c, captions: { ...c.captions, preset: p.id as CaptionPresetId } }))}
                    className="px-2 py-1 rounded border text-[10px] text-left truncate"
                    style={{
                      background: activeComp.captions.preset === p.id ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                      borderColor: activeComp.captions.preset === p.id ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={activeComp.captions.position}
                onChange={(e) => onUpdateComp((c) => ({ ...c, captions: { ...c.captions, position: e.target.value as 'bottom' | 'center' | 'top' } }))}
                className="om-ctrl"
              >
                <option value="bottom">Bottom</option>
                <option value="center">Center</option>
                <option value="top">Top</option>
              </select>
              <select
                value={activeComp.captions.pacing}
                onChange={(e) => onUpdateComp((c) => ({ ...c, captions: { ...c.captions, pacing: e.target.value as 'sentence' | 'word' } }))}
                className="om-ctrl"
              >
                <option value="word">Word Karaoke</option>
                <option value="sentence">Full Line</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px]" style={{ color: 'var(--motion-dim)' }}>Subtitle Cues</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateComp((c) => ({
                      ...c,
                      captions: {
                        ...c.captions,
                        cues: [...c.captions.cues, { id: `cue-${Date.now()}`, start: Number(liveTime.toFixed(1)), end: Number((liveTime + 2.5).toFixed(1)), text: 'New caption subtitle…' }],
                      },
                    }))
                  }
                  className="text-[10px] text-[#00ff08] hover:underline"
                >
                  + Add at Playhead
                </button>
              </div>
              {activeComp.captions.cues.map((cue) => (
                <div key={cue.id} className="rounded-lg border p-2 space-y-1" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="flex items-center justify-between text-[10px] om-tabular" style={{ color: 'var(--motion-dim)' }}>
                    <span>{cue.start}s → {cue.end}s</span>
                    <button
                      type="button"
                      onClick={() => onUpdateComp((c) => ({ ...c, captions: { ...c.captions, cues: c.captions.cues.filter((x) => x.id !== cue.id) } }))}
                    >
                      <Trash2 className="w-3 h-3 text-[#ff9898]" />
                    </button>
                  </div>
                  <input
                    value={cue.text}
                    onChange={(e) =>
                      onUpdateComp((c) => ({
                        ...c,
                        captions: {
                          ...c.captions,
                          cues: c.captions.cues.map((x) => (x.id === cue.id ? { ...x, text: e.target.value } : x)),
                        },
                      }))
                    }
                    className="om-ctrl w-full"
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'code' && (
          <>
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--motion-strong)' }}>Composition Source</span>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(buildStandaloneAnimatedSvg(activeComp))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
                style={{ borderColor: 'var(--motion-border-subtle)' }}
              >
                <Copy className="w-3 h-3" /> Copy SVG
              </button>
            </div>
            <pre className="p-2.5 rounded-lg border text-[10px] font-mono overflow-auto max-h-[360px] whitespace-pre-wrap" style={{ background: 'var(--motion-canvas)', borderColor: 'var(--motion-border-subtle)', color: '#c0c4bd' }}>
              {JSON.stringify(
                {
                  id: activeComp.id,
                  dimensions: `${activeComp.width}x${activeComp.height}`,
                  fps: activeComp.fps,
                  duration: activeComp.duration,
                  selectedElement: selectedElement ? { id: selectedElement.id, label: selectedElement.label, transform: selectedElement.transform } : null,
                  animations: activeComp.animations,
                },
                null,
                2,
              )}
            </pre>
          </>
        )}
      </div>
    </div>
  );
};
