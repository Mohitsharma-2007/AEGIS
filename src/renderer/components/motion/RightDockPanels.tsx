import React, { useState } from 'react';
import { Eye, EyeOff, Film, Layers, Lock, Plus, Sliders, Command, Unlock, Variable, Wind, Presentation } from 'lucide-react';
import { AudioFxRack, ColorGradingSection, VisualFxRack } from './ColorGradingAndFx.js';
import { EaseCurveEditor, KeyframeNavRow, Transform3DCubeGizmo } from './EaseCurveEditor.js';
import { MotionExporterPanel } from './MotionExporter.js';
import type {
  CompositionDocument,
  GsapAnimation,
  OpenMotionProjectPayload,
  RenderJobItem,
  RightDockTabId,
  TimelineElement,
} from './motionTypes.js';

interface RightDockPanelsProps {
  activeTab: RightDockTabId;
  onSelectTab: (t: RightDockTabId) => void;
  comp: CompositionDocument;
  compositions: CompositionDocument[];
  payload: OpenMotionProjectPayload;
  liveTime: number;
  selectedElement: TimelineElement | null;
  selectedKeyframeId: string | null;
  onSelectElements: (ids: string[]) => void;
  onUpdateComp: (updater: (c: CompositionDocument) => CompositionDocument) => void;
  onUpdateElement: (elId: string, updater: (el: TimelineElement) => TimelineElement) => void;
  onToggleKeyframeForProp: (elId: string, prop: string) => void;
  onAddTween: (elId: string, preset: 'fade-up' | 'pop' | 'arc-path') => void;
  onUpdateTween: (animId: string, updater: (a: GsapAnimation) => GsapAnimation) => void;
  onImportPackage: (pkg: OpenMotionProjectPayload) => void;
  onAddRenderJob: (job: RenderJobItem) => void;
  onAskAiOnElement: (el: TimelineElement, instruction: string) => Promise<void>;
}

export const RightDockPanels: React.FC<RightDockPanelsProps> = ({
  activeTab,
  onSelectTab,
  comp,
  compositions,
  payload,
  liveTime,
  selectedElement,
  selectedKeyframeId,
  onSelectElements,
  onUpdateComp,
  onUpdateElement,
  onToggleKeyframeForProp,
  onAddTween,
  onUpdateTween,
  onImportPackage,
  onAddRenderJob,
  onAskAiOnElement,
}) => {
  const [designSub, setDesignSub] = useState<'transform' | 'motion' | 'grade' | 'fx'>('transform');
  const [askText, setAskText] = useState('');
  const [asking, setAsking] = useState(false);

  const tabs: Array<{ id: RightDockTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'design', label: 'Inspect', icon: Sliders },
    { id: 'layers', label: 'Layers', icon: Layers },
    { id: 'variables', label: 'Vars', icon: Variable },
    { id: 'motionBlur', label: 'Blur', icon: Wind },
    { id: 'slideshow', label: 'Deck', icon: Presentation },
    { id: 'renders', label: 'Export', icon: Film },
  ];

  const elAnims = selectedElement ? comp.animations.filter((a) => a.elementId === selectedElement.id) : [];
  const primaryAnim = elAnims[0] || null;
  const activeKf =
    primaryAnim?.keyframes.find((k) => k.id === selectedKeyframeId) || primaryAnim?.keyframes[0] || null;

  const pctAtPlayhead = selectedElement
    ? Math.round(Math.max(0, Math.min(100, ((liveTime - selectedElement.start) / Math.max(0.1, selectedElement.duration)) * 100)))
    : 0;
  const hasKfAtPlayhead = Boolean(primaryAnim?.keyframes.some((k) => Math.abs(k.percentage - pctAtPlayhead) <= 4));

  return (
    <div className="om-dock-card w-[304px] shrink-0 h-full">
      <div className="om-dock-tabs">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" data-active={activeTab === id} onClick={() => onSelectTab(id)} className="om-tab-btn">
            <Icon className="w-3 h-3" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[11.5px]">
        {activeTab === 'design' && (
          <>
            {!selectedElement ? (
              <div className="space-y-3">
                <div className="rounded-lg border p-3 text-center space-y-1" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="font-medium" style={{ color: 'var(--motion-strong)' }}>Composition Stage</div>
                  <div className="text-[10.5px]" style={{ color: 'var(--motion-dim)' }}>Select any layer on Stage or Timeline to inspect transforms, keyframes, 3D cube, grading &amp; shader FX.</div>
                </div>
                <label className="flex items-center justify-between text-[11px]">
                  <span style={{ color: 'var(--motion-muted)' }}>Stage Background</span>
                  <input
                    type="color"
                    value={comp.background.startsWith('#') ? comp.background : '#0a0b0c'}
                    onChange={(e) => onUpdateComp((c) => ({ ...c, background: e.target.value }))}
                    className="w-10 h-7 rounded cursor-pointer bg-transparent"
                  />
                </label>
              </div>
            ) : (
              <>
                {/* Element Identity + Element-Scoped Ask Agent */}
                <div className="rounded-lg border p-2 space-y-1.5" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate" style={{ color: 'var(--motion-strong)' }}>{selectedElement.label}</span>
                    <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded uppercase" style={{ background: 'var(--motion-raised)', color: '#b79ae8' }}>
                      {selectedElement.role}
                    </span>
                  </div>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!askText.trim() || asking) return;
                      setAsking(true);
                      try {
                        await onAskAiOnElement(selectedElement, askText.trim());
                        setAskText('');
                      } finally {
                        setAsking(false);
                      }
                    }}
                    className="flex gap-1"
                  >
                    <input
                      value={askText}
                      onChange={(e) => setAskText(e.target.value)}
                      placeholder="Ask AI to animate or style this layer…"
                      className="om-ctrl flex-1 h-7 text-[10.5px]"
                    />
                    <button type="submit" disabled={asking} className="px-2 rounded text-[10px] font-semibold" style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}>
                      <Command className="w-3 h-3" />
                    </button>
                  </form>
                </div>

                {/* Inspector Sub-Sections */}
                <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg border" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                  {(
                    [
                      ['transform', 'Layout'],
                      ['motion', 'Motion'],
                      ['grade', 'Color'],
                      ['fx', 'Effects'],
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDesignSub(id)}
                      className="py-1 rounded text-[10.5px] font-medium"
                      style={{
                        background: designSub === id ? 'var(--motion-raised)' : 'transparent',
                        color: designSub === id ? 'var(--motion-accent)' : 'var(--motion-dim)',
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {designSub === 'transform' && (
                  <div className="space-y-2.5">
                    {selectedElement.role === 'text' && (
                      <div className="space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                        <textarea
                          rows={2}
                          value={selectedElement.text || ''}
                          onChange={(e) => onUpdateElement(selectedElement.id, (el) => ({ ...el, text: e.target.value }))}
                          className="om-ctrl w-full h-auto py-1.5"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            value={selectedElement.style.fontSize}
                            onChange={(e) =>
                              onUpdateElement(selectedElement.id, (el) => ({
                                ...el,
                                style: { ...el.style, fontSize: Math.max(10, Number(e.target.value) || 32) },
                              }))
                            }
                            className="om-ctrl"
                            title="Font Size"
                          />
                          <input
                            type="color"
                            value={selectedElement.style.color.startsWith('#') ? selectedElement.style.color : '#ffffff'}
                            onChange={(e) =>
                              onUpdateElement(selectedElement.id, (el) => ({ ...el, style: { ...el.style, color: e.target.value } }))
                            }
                            className="om-ctrl p-0.5 cursor-pointer"
                            title="Text Color"
                          />
                        </div>
                      </div>
                    )}

                    {/* Block Params Customizer when selecting an Animated Block */}
                    {selectedElement.role === 'block' && selectedElement.blockParams && (
                      <div className="space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--motion-border-subtle)' }}>
                        <div className="text-[10px]" style={{ color: 'var(--motion-accent)' }}>Block Parameters</div>
                        {Object.entries(selectedElement.blockParams).map(([k, v]) => (
                          <label key={k} className="block space-y-0.5 text-[10.5px]">
                            <span style={{ color: 'var(--motion-dim)' }}>{k}</span>
                            <input
                              type={typeof v === 'number' ? 'number' : 'text'}
                              value={String(v)}
                              onChange={(e) =>
                                onUpdateElement(selectedElement.id, (el) => ({
                                  ...el,
                                  blockParams: {
                                    ...el.blockParams,
                                    [k]: typeof v === 'number' ? Number(e.target.value) : e.target.value,
                                  },
                                }))
                              }
                              className="om-ctrl w-full h-7"
                            />
                          </label>
                        ))}
                      </div>
                    )}

                    <KeyframeNavRow
                      label="X Pos"
                      value={selectedElement.transform.x}
                      unit="px"
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'x')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, x: v } }))}
                    />
                    <KeyframeNavRow
                      label="Y Pos"
                      value={selectedElement.transform.y}
                      unit="px"
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'y')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, y: v } }))}
                    />
                    <KeyframeNavRow
                      label="Width"
                      value={selectedElement.transform.width}
                      unit="px"
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'width')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, width: Math.max(20, v) } }))}
                    />
                    <KeyframeNavRow
                      label="Height"
                      value={selectedElement.transform.height}
                      unit="px"
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'height')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, height: Math.max(20, v) } }))}
                    />
                    <KeyframeNavRow
                      label="Scale"
                      value={selectedElement.transform.scale}
                      step={0.05}
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'scale')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, scale: v } }))}
                    />
                    <KeyframeNavRow
                      label="Angle"
                      value={selectedElement.transform.rotation}
                      unit="°"
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'rotation')}
                      onChange={(v) => onUpdateElement(selectedElement.id, (el) => ({ ...el, transform: { ...el.transform, rotation: v } }))}
                    />
                    <KeyframeNavRow
                      label="Opacity"
                      value={selectedElement.transform.opacity}
                      step={0.05}
                      hasKeyAtPlayhead={hasKfAtPlayhead}
                      onToggleKeyframe={() => onToggleKeyframeForProp(selectedElement.id, 'opacity')}
                      onChange={(v) =>
                        onUpdateElement(selectedElement.id, (el) => ({
                          ...el,
                          transform: { ...el.transform, opacity: Math.max(0, Math.min(1, v)) },
                        }))
                      }
                    />

                    {/* Pure SVG 3D Orientation Cube Gizmo */}
                    <Transform3DCubeGizmo
                      rotationX={selectedElement.transform.rotationX}
                      rotationY={selectedElement.transform.rotationY}
                      rotationZ={selectedElement.transform.rotation}
                      zDepth={selectedElement.transform.z}
                      onChange={(patch) =>
                        onUpdateElement(selectedElement.id, (el) => ({
                          ...el,
                          transform: {
                            ...el.transform,
                            rotationX: patch.rotationX ?? el.transform.rotationX,
                            rotationY: patch.rotationY ?? el.transform.rotationY,
                            rotation: patch.rotationZ ?? el.transform.rotation,
                            z: patch.z ?? el.transform.z,
                          },
                        }))
                      }
                    />
                  </div>
                )}

                {designSub === 'motion' && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => onAddTween(selectedElement.id, 'fade-up')}
                        className="px-2 py-1 rounded border text-[10px]"
                        style={{ borderColor: 'var(--motion-border-subtle)' }}
                      >
                        + Fade Up
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddTween(selectedElement.id, 'pop')}
                        className="px-2 py-1 rounded border text-[10px]"
                        style={{ borderColor: 'var(--motion-border-subtle)' }}
                      >
                        + Spring Pop
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddTween(selectedElement.id, 'arc-path')}
                        className="px-2 py-1 rounded border text-[10px]"
                        style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-accent)' }}
                      >
                        + Arc Path
                      </button>
                    </div>

                    {primaryAnim ? (
                      <>
                        <div className="text-[10.5px] font-medium" style={{ color: 'var(--motion-strong)' }}>
                          {primaryAnim.label || 'Tween Timeline'} ({primaryAnim.keyframes.length} keys)
                        </div>
                        <EaseCurveEditor
                          ease={activeKf?.ease || primaryAnim.ease}
                          onChange={(nextEase) => {
                            if (activeKf) {
                              onUpdateTween(primaryAnim.id, (a) => ({
                                ...a,
                                ease: nextEase,
                                keyframes: a.keyframes.map((k) => (k.id === activeKf.id ? { ...k, ease: nextEase } : k)),
                              }));
                            } else {
                              onUpdateTween(primaryAnim.id, (a) => ({ ...a, ease: nextEase }));
                            }
                          }}
                        />
                      </>
                    ) : (
                      <div className="text-[10.5px] p-2 rounded border" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-dim)' }}>
                        No GSAP tween on this layer yet. Click + Fade Up, + Spring Pop, or press K on timeline to add keyframes.
                      </div>
                    )}
                  </div>
                )}

                {designSub === 'grade' && selectedElement.colorGrading && (
                  <ColorGradingSection
                    grading={selectedElement.colorGrading}
                    onChange={(next) => onUpdateElement(selectedElement.id, (el) => ({ ...el, colorGrading: next }))}
                  />
                )}

                {designSub === 'fx' && (
                  <div className="space-y-3">
                    {selectedElement.role === 'audio' ? (
                      <AudioFxRack
                        audioFx={selectedElement.audioFx}
                        volume={selectedElement.volume}
                        onChange={(audioFx, nextVol) =>
                          onUpdateElement(selectedElement.id, (el) => ({ ...el, audioFx, volume: nextVol ?? el.volume }))
                        }
                      />
                    ) : (
                      <VisualFxRack
                        effects={selectedElement.visualEffects}
                        onChange={(visualEffects) => onUpdateElement(selectedElement.id, (el) => ({ ...el, visualEffects }))}
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {activeTab === 'layers' && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] mb-1" style={{ color: 'var(--motion-dim)' }}>Z-Order Layer Stack (Top = Front)</div>
            {[...comp.elements]
              .sort((a, b) => b.zIndex - a.zIndex)
              .map((el) => (
                <div
                  key={el.id}
                  onClick={() => onSelectElements([el.id])}
                  className="p-2 rounded-lg border flex items-center justify-between gap-2 cursor-pointer"
                  style={{
                    background: selectedElement?.id === el.id ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                    borderColor: selectedElement?.id === el.id ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                  }}
                >
                  <span className="truncate flex-1">{el.label}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateElement(el.id, (x) => ({ ...x, hidden: !x.hidden }));
                      }}
                    >
                      {el.hidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateElement(el.id, (x) => ({ ...x, locked: !x.locked }));
                      }}
                    >
                      {el.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}

        {activeTab === 'variables' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--motion-strong)' }}>Template Variables</span>
              <button
                type="button"
                onClick={() =>
                  onUpdateComp((c) => ({
                    ...c,
                    variables: [
                      ...c.variables,
                      { id: `var_${Date.now().toString(36).slice(-4)}`, type: 'string', label: 'New Variable', defaultValue: 'Dynamic Value' },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px]"
                style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            {comp.variables.map((v) => (
              <div key={v.id} className="rounded-lg border p-2 space-y-1" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-mono text-[#b79ae8]">{`{{${v.id}}}`}</span>
                  <span>{v.label}</span>
                </div>
                <input
                  type={v.type === 'color' ? 'color' : 'text'}
                  value={String(v.overrideValue ?? v.defaultValue)}
                  onChange={(e) =>
                    onUpdateComp((c) => ({
                      ...c,
                      variables: c.variables.map((x) => (x.id === v.id ? { ...x, overrideValue: e.target.value } : x)),
                    }))
                  }
                  className="om-ctrl w-full"
                />
              </div>
            ))}
          </div>
        )}

        {activeTab === 'motionBlur' && (
          <div className="space-y-3">
            <label className="flex items-center justify-between p-2.5 rounded-lg border cursor-pointer" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
              <span className="font-medium">Composition Motion Blur</span>
              <input
                type="checkbox"
                checked={comp.motionBlur.enabled}
                onChange={(e) => onUpdateComp((c) => ({ ...c, motionBlur: { ...c.motionBlur, enabled: e.target.checked } }))}
                className="accent-[#00ff08]"
              />
            </label>
            <div className="grid grid-cols-4 gap-1">
              {([0, 90, 180, 360] as const).map((ang) => (
                <button
                  key={ang}
                  type="button"
                  onClick={() => onUpdateComp((c) => ({ ...c, motionBlur: { ...c.motionBlur, enabled: ang > 0, shutterAngle: ang } }))}
                  className="py-1.5 rounded border text-[10.5px] font-mono"
                  style={{
                    background: comp.motionBlur.shutterAngle === ang ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
                    borderColor: comp.motionBlur.shutterAngle === ang ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
                  }}
                >
                  {ang}°
                </button>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'slideshow' && (
          <div className="space-y-2.5">
            <label className="flex items-center justify-between p-2 rounded-lg border cursor-pointer" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
              <span className="font-medium">Interactive Slideshow Mode</span>
              <input
                type="checkbox"
                checked={comp.slideshow.enabled}
                onChange={(e) => onUpdateComp((c) => ({ ...c, slideshow: { ...c.slideshow, enabled: e.target.checked } }))}
                className="accent-[#00ff08]"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onUpdateComp((c) => ({
                  ...c,
                  slideshow: {
                    ...c.slideshow,
                    hotspots: [
                      ...c.slideshow.hotspots,
                      {
                        id: `hs-${Date.now()}`,
                        label: 'Go to Next Scene →',
                        targetCompositionId: compositions[0]?.id || comp.id,
                        x: 1320,
                        y: 860,
                        width: 440,
                        height: 96,
                      },
                    ],
                  },
                }))
              }
              className="w-full py-1.5 rounded border text-[10.5px] hover:bg-white/5"
              style={{ borderColor: 'var(--motion-border-subtle)', color: '#cefa29' }}
            >
              + Add Clickable Scene Hotspot
            </button>
            <textarea
              rows={4}
              value={comp.slideshow.speakerNotes}
              onChange={(e) => onUpdateComp((c) => ({ ...c, slideshow: { ...c.slideshow, speakerNotes: e.target.value } }))}
              placeholder="Presenter speaker notes…"
              className="om-ctrl w-full h-auto py-2"
            />
          </div>
        )}

        {activeTab === 'renders' && (
          <MotionExporterPanel
            comp={comp}
            payload={payload}
            onImportPackage={onImportPackage}
            onAddRenderJob={onAddRenderJob}
          />
        )}
      </div>
    </div>
  );
};
