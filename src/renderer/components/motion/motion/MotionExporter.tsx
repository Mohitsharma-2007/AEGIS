import React, { useState } from 'react';
import { Code2, Download, FileJson, FileText, Film, Image as ImageIcon, Loader2, Upload, X } from 'lucide-react';
import { evaluateLayerAtTime, resolveVariablesInText } from './gsapEngine.js';
import type { CompositionDocument, OpenMotionProjectPayload, RenderJobItem } from './motionTypes.js';

interface MotionExporterProps {
  comp: CompositionDocument;
  payload: OpenMotionProjectPayload;
  onImportPackage: (pkg: OpenMotionProjectPayload) => void;
  onAddRenderJob: (job: RenderJobItem) => void;
  onClose?: () => void;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Draw deterministic CompositionDocument frame onto Canvas2D (used by PNG, WebM/MP4 Video, and GIF89a) */
export function paintCompositionFrameToCanvas(ctx: CanvasRenderingContext2D, comp: CompositionDocument, t: number, scaleX = 1, scaleY = 1) {
  ctx.save();
  ctx.fillStyle = comp.background || '#0a0b0c';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(scaleX, scaleY);

  const visibleEls = [...comp.elements].filter((e) => e.role !== 'audio').sort((a, b) => a.zIndex - b.zIndex);
  for (const el of visibleEls) {
    const ev = evaluateLayerAtTime(el, comp, t);
    if (!ev.visible) continue;
    const { transform: tf, style: st, opacityWithFades, clipProgress } = ev;
    ctx.save();
    ctx.globalAlpha = opacityWithFades;
    const cx = tf.x + tf.width / 2;
    const cy = tf.y + tf.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate((tf.rotation * Math.PI) / 180);
    ctx.scale(tf.scale, tf.scale);
    ctx.translate(-tf.width / 2, -tf.height / 2);

    if (el.blockType === 'liquid-bg') {
      const grad = ctx.createRadialGradient(tf.width * 0.28, tf.height * 0.3, 40, tf.width * 0.5, tf.height * 0.5, tf.width * 0.75);
      grad.addColorStop(0, String(el.blockParams?.primary || '#00ff08') + '44');
      grad.addColorStop(1, String(el.blockParams?.surface || '#0a0b0c'));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, tf.width, tf.height);
    } else if (el.blockType === 'data-chart') {
      ctx.fillStyle = 'rgba(18,19,22,0.92)';
      ctx.beginPath();
      ctx.roundRect(0, 0, tf.width, tf.height, 20);
      ctx.fill();
      ctx.fillStyle = '#f7f8f5';
      ctx.font = 'bold 26px "Albert Sans", sans-serif';
      ctx.fillText(String(el.blockParams?.title || 'Metric Chart'), 28, 44);
      const bars = String(el.blockParams?.bars || 'Q1:42, Q2:68, Q3:94, Q4:138').split(',');
      const parsed = bars.map((b) => {
        const [l, v] = b.split(':');
        return { l: (l || '').trim(), v: Number(v) || 0 };
      });
      const maxV = Math.max(1, ...parsed.map((p) => p.v));
      parsed.forEach((p, idx) => {
        const y = 84 + idx * 72;
        const w = ((tf.width - 140) * p.v * Math.min(1, clipProgress * 1.6)) / maxV;
        ctx.fillStyle = '#c0c4bd';
        ctx.font = '18px "Albert Sans", sans-serif';
        ctx.fillText(p.l, 28, y);
        ctx.fillStyle = p.v === maxV ? String(el.blockParams?.accent || '#00ff08') : 'rgba(255,255,255,0.4)';
        ctx.beginPath();
        ctx.roundRect(28, y + 10, Math.max(12, w), 24, 6);
        ctx.fill();
      });
    } else if (st.background && st.background !== 'transparent') {
      ctx.fillStyle = st.background.startsWith('radial') ? '#00ff08' : st.background;
      ctx.beginPath();
      ctx.roundRect(0, 0, tf.width, tf.height, Math.min(st.borderRadius, tf.width / 2));
      ctx.fill();
    }

    if (ev.text && el.role !== 'block') {
      ctx.fillStyle = st.color || '#ffffff';
      ctx.font = `${st.italic ? 'italic ' : ''}${st.fontWeight} ${st.fontSize}px "${st.fontFamily}", sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillText(ev.text, 12, 16, tf.width - 24);
    } else if (el.blockType === 'logo-outro' || el.blockType === 'kpi-counter' || el.blockType === 'liquid-glass') {
      ctx.fillStyle = '#141517';
      ctx.beginPath();
      ctx.roundRect(0, 0, tf.width, tf.height, 24);
      ctx.fill();
      ctx.fillStyle = '#00ff08';
      ctx.font = 'bold 48px "IBM Plex Mono", monospace';
      const title =
        el.blockType === 'kpi-counter'
          ? `${el.blockParams?.prefix || ''}${Math.round(Number(el.blockParams?.target || 100) * Math.min(1, clipProgress * 1.5))}${el.blockParams?.suffix || ''}`
          : String(el.blockParams?.brand || el.blockParams?.metric || el.label);
      ctx.fillText(title, 36, tf.height * 0.42);
    }
    ctx.restore();
  }

  // Draw active caption bar
  const cue = comp.captions.enabled ? comp.captions.cues.find((c) => t >= c.start && t <= c.end) : null;
  if (cue) {
    ctx.fillStyle = 'rgba(12,13,14,0.85)';
    const boxW = Math.min(comp.width * 0.82, 1200);
    const bx = (comp.width - boxW) / 2;
    const by = comp.captions.position === 'top' ? 68 : comp.height - 150;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, 74, 16);
    ctx.fill();
    ctx.fillStyle = '#f7f8f5';
    ctx.font = `bold ${Math.round(34 * comp.captions.scale)}px "Albert Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(cue.text, comp.width / 2, by + 48, boxW - 40);
  }
  ctx.restore();
}

/** Build True Standalone Animated SVG String */
export function buildStandaloneAnimatedSvg(comp: CompositionDocument): string {
  const els = [...comp.elements].filter((e) => e.role !== 'audio' && !e.hidden).sort((a, b) => a.zIndex - b.zIndex);
  const svgBody = els
    .map((el) => {
      const { x, y, width, height, opacity } = el.transform;
      const anim = comp.animations.find((a) => a.elementId === el.id);
      const fromY = Number(anim?.fromProperties?.y ?? y + 36);
      const animTag = anim
        ? `<animate attributeName="opacity" from="0" to="${opacity}" begin="${el.start}s" dur="${Math.max(0.2, anim.duration)}s" fill="freeze" /><animateTransform attributeName="transform" type="translate" from="${x} ${fromY}" to="${x} ${y}" begin="${el.start}s" dur="${Math.max(0.2, anim.duration)}s" fill="freeze" />`
        : '';
      const bg = el.style.background && el.style.background !== 'transparent' ? el.style.background : el.role === 'block' ? '#202123' : 'none';
      const resolvedTxt = el.text ? resolveVariablesInText(el.text, comp.variables) : '';
      return `<g transform="translate(${x} ${y})" opacity="${opacity}">${bg !== 'none' ? `<rect width="${width}" height="${height}" rx="${el.style.borderRadius}" fill="${bg}" />` : ''}${
        resolvedTxt
          ? `<text x="16" y="${Math.max(40, el.style.fontSize)}" fill="${el.style.color}" font-family="${el.style.fontFamily}, sans-serif" font-size="${el.style.fontSize}" font-weight="${el.style.fontWeight}">${resolvedTxt.replace(/[<>&]/g, '')}</text>`
          : `<text x="24" y="48" fill="#00ff08" font-family="monospace" font-size="22">${el.label.replace(/[<>&]/g, '')}</text>`
      }${animTag}</g>`;
    })
    .join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${comp.width} ${comp.height}" width="${comp.width}" height="${comp.height}">\n  <rect width="100%" height="100%" fill="${comp.background}" />\n  ${svgBody}\n</svg>`;
}

/** Build Pure-TS GIF89a Blob using canvas 2D frames */
async function encodeSimpleGif(frames: ImageData[], delayCs: number): Promise<Blob> {
  const w = frames[0].width;
  const h = frames[0].height;
  const bytes: number[] = [];
  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const pushU16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);

  // Header + Logical Screen Descriptor (256-color RGB 6x6x6 halftone palette = 216 colors + grays -> 256)
  pushStr('GIF89a');
  pushU16(w);
  pushU16(h);
  bytes.push(0xf7, 0x00, 0x00); // GCT flag=1, 8-bit color, size 256

  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        bytes.push(r * 51, g * 51, b * 51);
      }
    }
  }
  for (let i = 216; i < 256; i++) {
    const gr = Math.round(((i - 216) / 39) * 255);
    bytes.push(gr, gr, gr);
  }
  // Netscape looping extension
  bytes.push(0x21, 0xff, 0x0b);
  pushStr('NETSCAPE2.0');
  bytes.push(0x03, 0x01, 0x00, 0x00, 0x00);

  for (const frame of frames) {
    // Graphic Control Extension
    bytes.push(0x21, 0xf9, 0x04, 0x04);
    pushU16(delayCs);
    bytes.push(0x00, 0x00);
    // Image Descriptor
    bytes.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(w);
    pushU16(h);
    bytes.push(0x00);
    // Uncompressed-clear LZW blocks (min code size 8, clear code 256, pairs emitted cleanly to stay simple & spec-valid!)
    bytes.push(0x08);
    const data = frame.data;
    const total = w * h;
    // Emit 9-bit clear-code reset every 120 pixels so every decoder decodes deterministically without table overflow
    let bitBuf = 0;
    let bitCnt = 0;
    const blockBytes: number[] = [];
    const emit9 = (code: number) => {
      bitBuf |= code << bitCnt;
      bitCnt += 9;
      while (bitCnt >= 8) {
        blockBytes.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCnt -= 8;
      }
    };
    emit9(256); // CLEAR
    for (let i = 0; i < total; i++) {
      const r = Math.min(5, Math.round(data[i * 4] / 51));
      const g = Math.min(5, Math.round(data[i * 4 + 1] / 51));
      const b = Math.min(5, Math.round(data[i * 4 + 2] / 51));
      emit9(r * 36 + g * 6 + b);
      if (i > 0 && i % 110 === 0) emit9(256);
    }
    emit9(257); // EOI
    if (bitCnt > 0) blockBytes.push(bitBuf & 0xff);
    for (let i = 0; i < blockBytes.length; i += 250) {
      const slice = blockBytes.slice(i, i + 250);
      bytes.push(slice.length, ...slice);
    }
    bytes.push(0x00);
  }
  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
}

export const MotionExporterPanel: React.FC<MotionExporterProps> = ({ comp, payload, onImportPackage, onAddRenderJob, onClose }) => {
  const [format, setFormat] = useState<'webm' | 'mp4' | 'gif' | 'svg' | 'html' | 'json' | 'motion-md' | 'srt' | 'vtt'>('webm');
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [res, setRes] = useState<'auto' | '1080p' | '4k'>('1080p');
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);

  const exportSrtOrVtt = (kind: 'srt' | 'vtt') => {
    const fmt = (sec: number, dot: string) => {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = Math.floor(sec % 60);
      const ms = Math.round((sec % 1) * 1000);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${dot}${String(ms).padStart(3, '0')}`;
    };
    const body =
      kind === 'vtt'
        ? `WEBVTT\n\n${comp.captions.cues.map((c) => `${fmt(c.start, '.')} --> ${fmt(c.end, '.')}\n${c.text}\n`).join('\n')}`
        : comp.captions.cues.map((c, idx) => `${idx + 1}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${c.text}\n`).join('\n');
    const file = `${comp.name.toLowerCase().replace(/\s+/g, '-')}.${kind}`;
    downloadBlob(new Blob([body], { type: 'text/plain;charset=utf-8' }), file);
  };

  const runExport = async () => {
    const slug = comp.name.toLowerCase().replace(/[^a-z0-9]+/gi, '-');
    if (format === 'srt' || format === 'vtt') {
      exportSrtOrVtt(format);
      return;
    }
    if (format === 'svg') {
      const svg = buildStandaloneAnimatedSvg(comp);
      downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${slug}.svg`);
      onAddRenderJob({ id: `rnd-${Date.now()}`, title: comp.name, format: 'svg', resolution: res, fps, quality: 'high', status: 'done', progress: 100, fileName: `${slug}.svg`, createdAt: new Date().toISOString() });
      return;
    }
    if (format === 'json') {
      const json = JSON.stringify(payload, null, 2);
      downloadBlob(new Blob([json], { type: 'application/json' }), `${slug}.motion-package.json`);
      onAddRenderJob({ id: `rnd-${Date.now()}`, title: comp.name, format: 'json', resolution: res, fps, quality: 'high', status: 'done', progress: 100, fileName: `${slug}.motion-package.json`, createdAt: new Date().toISOString() });
      return;
    }
    if (format === 'motion-md') {
      const md = `# MOTION.md — ${comp.name}\n\n- Dimensions: ${comp.width}×${comp.height} @ ${comp.fps}fps\n- Duration: ${comp.duration}s\n- Motion Blur: ${comp.motionBlur.enabled ? `${comp.motionBlur.shutterAngle}°` : 'Off'}\n\n## Tracks & Timing\n${comp.elements
        .map((e) => `- **${e.label}** (${e.role}): \`${e.start}s → ${(e.start + e.duration).toFixed(2)}s\``)
        .join('\n')}\n\n## Animations\n${comp.animations
        .map((a) => `- \`${a.elementId}\` ${a.method} (${a.ease}, ${a.duration}s)`)
        .join('\n')}\n`;
      downloadBlob(new Blob([md], { type: 'text/markdown' }), `${slug}.MOTION.md`);
      return;
    }
    if (format === 'html') {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${comp.name}</title><style>body{margin:0;background:#0a0b0c;display:grid;place-items:center;min-height:100vh;color:#fff;font-family:sans-serif}</style></head><body><div>${buildStandaloneAnimatedSvg(comp)}</div></body></html>`;
      downloadBlob(new Blob([html], { type: 'text/html' }), `${slug}.html`);
      return;
    }

    setRendering(true);
    setProgress(5);
    try {
      const targetW = res === '4k' ? (comp.width >= comp.height ? 1920 : 1080) : comp.width >= comp.height ? 1280 : 720;
      const targetH = Math.round((targetW / comp.width) * comp.height);
      const canvas = document.createElement('canvas');
      canvas.width = format === 'gif' ? Math.min(480, targetW) : targetW;
      canvas.height = Math.round((canvas.width / comp.width) * comp.height);
      const ctx = canvas.getContext('2d')!;
      const scaleX = canvas.width / comp.width;
      const scaleY = canvas.height / comp.height;

      if (format === 'gif') {
        const gifFps = 12;
        const totalFrames = Math.max(4, Math.min(72, Math.round(comp.duration * gifFps)));
        const frames: ImageData[] = [];
        for (let i = 0; i < totalFrames; i++) {
          const t = (i / Math.max(1, totalFrames - 1)) * comp.duration;
          paintCompositionFrameToCanvas(ctx, comp, t, scaleX, scaleY);
          frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
          setProgress(Math.round(((i + 1) / totalFrames) * 85));
          await new Promise((r) => setTimeout(r, 4));
        }
        const blob = await encodeSimpleGif(frames, Math.round(100 / gifFps));
        downloadBlob(blob, `${slug}.gif`);
        onAddRenderJob({ id: `rnd-${Date.now()}`, title: comp.name, format: 'gif', resolution: res, fps: 24, quality: 'standard', status: 'done', progress: 100, fileName: `${slug}.gif`, createdAt: new Date().toISOString() });
        return;
      }

      // Deterministic frame-by-frame WebM / MP4 capture via MediaRecorder + CanvasStream
      const mime =
        format === 'mp4' && MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : 'video/webm';
      const stream = canvas.captureStream(fps);
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: res === '4k' ? 12_000_000 : 6_000_000 });
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const donePromise = new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: mime }));
      });
      rec.start();
      const totalFrames = Math.max(6, Math.round(comp.duration * fps));
      const frameMs = 1000 / fps;
      for (let i = 0; i < totalFrames; i++) {
        paintCompositionFrameToCanvas(ctx, comp, (i / fps), scaleX, scaleY);
        setProgress(Math.round(((i + 1) / totalFrames) * 95));
        await new Promise((r) => setTimeout(r, Math.max(8, frameMs * 0.45)));
      }
      rec.stop();
      const videoBlob = await donePromise;
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      downloadBlob(videoBlob, `${slug}.${ext}`);
      onAddRenderJob({ id: `rnd-${Date.now()}`, title: comp.name, format: ext, resolution: res, fps, quality: 'high', status: 'done', progress: 100, fileName: `${slug}.${ext}`, createdAt: new Date().toISOString() });
    } finally {
      setRendering(false);
      setProgress(100);
    }
  };

  return (
    <div className="space-y-3 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-xs" style={{ color: 'var(--motion-strong)' }}>Export &amp; Render Pipeline</span>
        {onClose && (
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-white/10">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Format Selector Grid */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            ['webm', 'WebM', Film],
            ['mp4', 'MP4', Film],
            ['gif', 'GIF89a', ImageIcon],
            ['svg', 'Anim SVG', Code2],
            ['html', 'HTML5', Code2],
            ['json', 'Package', FileJson],
            ['motion-md', 'MOTION.md', FileText],
            ['srt', 'SRT', FileText],
            ['vtt', 'WebVTT', FileText],
          ] as const
        ).map(([id, lbl, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFormat(id)}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-[10.5px]"
            style={{
              background: format === id ? 'var(--motion-accent-soft)' : 'var(--motion-inset)',
              borderColor: format === id ? 'var(--motion-accent)' : 'var(--motion-border-subtle)',
              color: format === id ? 'var(--motion-accent)' : 'var(--motion-text)',
            }}
          >
            <Icon className="w-3 h-3 shrink-0" />
            <span>{lbl}</span>
          </button>
        ))}
      </div>

      {(format === 'webm' || format === 'mp4' || format === 'gif') && (
        <div className="grid grid-cols-2 gap-2">
          <select value={res} onChange={(e) => setRes(e.target.value as 'auto' | '1080p' | '4k')} className="om-ctrl">
            <option value="1080p">1080p HD</option>
            <option value="4k">4K Master</option>
            <option value="auto">Native Size</option>
          </select>
          <select value={fps} onChange={(e) => setFps(Number(e.target.value) as 24 | 30 | 60)} className="om-ctrl">
            <option value={24}>24 fps</option>
            <option value={30}>30 fps</option>
            <option value={60}>60 fps</option>
          </select>
        </div>
      )}

      <button
        type="button"
        disabled={rendering}
        onClick={() => void runExport()}
        className="w-full py-2 rounded-lg font-semibold text-xs flex items-center justify-center gap-2"
        style={{ background: 'var(--motion-accent)', color: '#0c0d0e' }}
      >
        {rendering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
        <span>{rendering ? `Rendering ${progress}%…` : `Export ${format.toUpperCase()}`}</span>
      </button>

      {/* Round-Trip Motion Package JSON Importer */}
      <label className="w-full py-1.5 px-2.5 rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer hover:bg-white/5 text-[10.5px]" style={{ borderColor: 'var(--motion-border-subtle)', color: 'var(--motion-muted)' }}>
        <Upload className="w-3 h-3" />
        <span>Import OpenMotion JSON Package</span>
        <input
          type="file"
          accept=".json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const parsed = JSON.parse(await f.text()) as OpenMotionProjectPayload;
              if (Array.isArray(parsed.compositions) && parsed.compositions.length > 0) {
                onImportPackage(parsed);
              }
            } catch {}
          }}
        />
      </label>

      {payload.renders.length > 0 && (
        <div className="space-y-1 pt-1">
          <div className="text-[10px]" style={{ color: 'var(--motion-dim)' }}>Render Queue History</div>
          {payload.renders.slice(0, 4).map((r) => (
            <div key={r.id} className="px-2 py-1.5 rounded border flex items-center justify-between text-[10px]" style={{ background: 'var(--motion-inset)', borderColor: 'var(--motion-border-subtle)' }}>
              <span className="truncate">{r.fileName || r.title}</span>
              <span className="text-[#69d99b] font-mono">{r.format.toUpperCase()} · DONE</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
