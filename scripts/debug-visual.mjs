import fs from 'node:fs';
import { runCloudVisionOrJson } from '../dist/server/server/providers.js';
import { AGES_3D_BRAIN_SYSTEM_PROMPT } from '../dist/server/shared/threeBrain.js';

const imgB64 = 'data:image/png;base64,' + fs.readFileSync('D:/Ages/assets/icon.png').toString('base64');

const r2d = await runCloudVisionOrJson({
  systemPrompt: `Return ONLY valid JSON with keys: title, summary, steps (array of 4 objects with id, kind, x, y, w, h, label, color, note).`,
  userPrompt: 'Explain what is shown in this image and draw a 2D diagram.',
  imageDataUrl: imgB64,
  jsonMode: true,
});
console.log('=== 2D RAW ===', r2d.live, r2d.provider, r2d.model, r2d.text.slice(0, 400));

const r3d = await runCloudVisionOrJson({
  systemPrompt: AGES_3D_BRAIN_SYSTEM_PROMPT,
  userPrompt: 'Create a detailed interactive Three.js 3D scene specification JSON for the logo in this image.',
  imageDataUrl: imgB64,
  jsonMode: true,
});
console.log('=== 3D RAW ===', r3d.live, r3d.provider, r3d.model, r3d.text.slice(0, 400));
process.exit(0);
