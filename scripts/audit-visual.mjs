import fs from 'node:fs';
import { createAgesApp } from '../dist/server/server/index.js';
import { runCloudVisionOrJson, runWinRtOcr } from '../dist/server/server/providers.js';

// Load a real screenshot or icon
const imgPath = 'D:/Ages/Vision Refences/Aegis-Visualization-Engine-1.0.0/Aegis-Visualization-Engine-1.0.0/PREVIEW.png';
const imgB64 = 'data:image/png;base64,' + fs.readFileSync(imgPath).toString('base64');
console.log('IMG_B64_LEN:', imgB64.length);

// 1. Test OCR
const tOcr = Date.now();
const ocr = await runWinRtOcr(imgB64);
console.log('OCR_MS:', Date.now() - tOcr, 'TEXT_LEN:', ocr.text.length, 'LINES:', ocr.lines.length, 'SAMPLE:', ocr.text.slice(0, 120));

// 2. Test live /api/visual/generate (2D & 3D) and /api/visual/annotate
const { app } = createAgesApp(':memory:');

const t2 = Date.now();
const res2d = await app.request('/api/visual/generate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    prompt: 'Explain this screen and visualize it',
    mode: '2d',
    croppedRegionDataUrl: imgB64,
  }),
});
const j2d = await res2d.json();
console.log('\n=== LIVE 2D ===', `${Date.now() - t2}ms`, JSON.stringify({
  provider: j2d.provider,
  model: j2d.model,
  title: j2d.sketch?.title,
  summary: j2d.sketch?.summary?.slice(0, 140),
  stepsCount: j2d.sketch?.steps?.length,
  labels: j2d.sketch?.steps?.map((s) => s.label).filter(Boolean),
}));

const t3 = Date.now();
const res3d = await app.request('/api/visual/generate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    prompt: 'Explain this screen and visualize it',
    mode: '3d',
    croppedRegionDataUrl: imgB64,
  }),
});
const j3d = await res3d.json();
console.log('\n=== LIVE 3D ===', `${Date.now() - t3}ms`, JSON.stringify({
  provider: j3d.provider,
  model: j3d.model,
  source: j3d.scene?.source,
  title: j3d.scene?.title,
  partsCount: j3d.scene?.parts?.length,
  partNames: j3d.scene?.parts?.map((p) => p.name),
}));

const tA = Date.now();
const resAnn = await app.request('/api/visual/annotate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    prompt: 'Explain this screen step by step',
    croppedRegionDataUrl: imgB64,
    cropBox: { x: 100, y: 100, w: 600, h: 400 },
  }),
});
const jAnn = await resAnn.json();
console.log('\n=== LIVE TEACH ===', `${Date.now() - tA}ms`, JSON.stringify({
  provider: jAnn.provider,
  model: jAnn.model,
  title: jAnn.title,
  stepsCount: jAnn.steps?.length,
  stepLabels: jAnn.steps?.map((s) => s.label),
}));

process.exit(0);
