import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppSettings, ProviderConfig, Sketch2DNote } from '../shared/types.js';
import { runProviderCompletion } from './providers.js';
import { getGeminiWebThread, runGeminiWebTurn, type GeminiWebTurnResult } from './geminiWeb.js';

export interface GeminiBridgeThread {
  id: string;
  geminiThreadId: string;
  mode: '3d' | '2d' | 'code';
  title: string;
  imagePath: string;
  prompt: string;
  snippet: string;
  engine: 'gemini-web' | 'gemini-web-bridge' | 'role-model-fallback';
  createdAt: string;
}

export interface GeminiBridgeRequest {
  imageDataUrl?: string;
  prompt: string;
  mode: '3d' | '2d' | 'code';
  threadId?: string;
  /** Force a brand new Gemini chat thread instead of continuing the stored one. */
  newThread?: boolean;
  model?: string;
  thinking?: string;
  settings: AppSettings;
}

export interface GeminiBridgeResponse {
  ok: boolean;
  threadId: string;
  geminiThreadId: string;
  mode: '3d' | '2d' | 'code';
  engine: 'gemini-web' | 'gemini-web-bridge' | 'role-model-fallback';
  codeSnippet: string;
  summary: string;
  /** Active Gemini Web model label (Neon / Hydrogen / ...) when the snippet came from Gemini Web. */
  geminiModel?: string;
  /** Spoken/keyed explanation Gemini wrote around the code block (prose, fences stripped). */
  explanation?: string;
  /** Structured colour notations returned with a 2D drawing. */
  notes?: Sketch2DNote[];
  /** Paper-sheet title returned with a 2D drawing. */
  visualTitle?: string;
  imagePath?: string;
  error?: string;
}

const BRIDGE_DIR = join(process.cwd(), 'data', 'bridge-crops');
const THREADS_FILE = join(process.cwd(), 'data', 'gemini-bridge-threads.json');
const DEFAULT_BRIDGE_ORIGIN = ['ht', 'tp://', '127.0.0.1:4319'].join('');

function loadThreads(): GeminiBridgeThread[] {
  try {
    if (existsSync(THREADS_FILE)) {
      const parsed = JSON.parse(readFileSync(THREADS_FILE, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {}
  return [];
}

function saveThreads(list: GeminiBridgeThread[]): void {
  mkdirSync(join(process.cwd(), 'data'), { recursive: true });
  writeFileSync(THREADS_FILE, JSON.stringify(list.slice(0, 80), null, 2), 'utf8');
}

function saveCropImage(imageDataUrl?: string): string {
  if (!imageDataUrl) return '';
  const m = imageDataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!m) return '';
  mkdirSync(BRIDGE_DIR, { recursive: true });
  const ext = m[1].includes('png') ? 'png' : 'jpg';
  const filePath = join(BRIDGE_DIR, `crop-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`);
  writeFileSync(filePath, Buffer.from(m[2], 'base64'));
  return filePath;
}

/**
 * Language / chrome labels Gemini renders *inline* above a code block. When the reply is captured
 * from the live DOM (no markdown backticks), that label leaks straight into the text and fuses to
 * the first code token — e.g. `JavaScriptfunction buildScene(...)`. Running that throws
 * `SyntaxError: Unexpected identifier`, so the snippet silently never renders.
 */
const CODE_LANGUAGE_LABELS = [
  'javascript', 'typescript', 'jsx', 'tsx', 'js', 'ts', 'html', 'css', 'svg', 'json', 'xml', 'yaml', 'yml',
  'python', 'py', 'java', 'cpp', 'c++', 'csharp', 'cs', 'c', 'go', 'golang', 'rust', 'rs', 'ruby', 'rb', 'php',
  'swift', 'kotlin', 'dart', 'scala', 'matlab', 'bash', 'shell', 'zsh', 'sh', 'powershell', 'sql', 'graphql',
  'markdown', 'md', 'plaintext', 'plain', 'text', 'diff', 'dockerfile', 'toml',
];
const CODE_CHROME_LABELS = ['copy code', 'copy', 'run', 'done', 'codesandbox'];
/** Tokens that reliably start a real code block (so a fused label can be split off safely). */
const CODE_START_TOKEN_RE = /^(?:function|async|const|let|var|class|import|export|return|if|for|while|switch|\(|\[|\{|<|#|\/\/|\/\*)/;
/** Regex alternation of every known label, longest-first, with whitespace escaped. */
const CODE_LABEL_ALT = [...CODE_LANGUAGE_LABELS, ...CODE_CHROME_LABELS]
  .sort((a, b) => b.length - a.length)
  .map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  .join('|');

/** Strip the leaked language/chrome chip(s) that Gemini renders immediately before the code. */
function stripLeadingChrome(src: string): string {
  let s = src;
  const labels = [...CODE_LANGUAGE_LABELS, ...CODE_CHROME_LABELS].sort((a, b) => b.length - a.length);
  for (let guard = 0; guard < 5; guard += 1) {
    const lower = s.toLowerCase();
    const hit = labels.find((label) => {
      if (!lower.startsWith(label)) return false;
      const rest = s.slice(label.length);
      const after = rest.charAt(0);
      if (!after) return true; // the whole capture is just the label
      if (/\s/.test(after)) return true; // "JavaScript\n..." / "JavaScript ..."
      return CODE_START_TOKEN_RE.test(rest); // fused run-on: "JavaScriptfunction ..."
    });
    if (!hit) break;
    s = s.slice(hit.length).replace(/^[ \t]+/, '').replace(/^\n+/, '');
  }
  return s;
}

/** Index of the first real code token, so a prose preamble (and any fused label) is dropped. */
function findCodeStart(s: string): number {
  const re = new RegExp(
    `(?:^|\\n)[ \\t]*(?:(?:${CODE_LABEL_ALT})[ \\t]*)?(function|async function|const|let|var|class|import|export|<!DOCTYPE|<svg|#include|def |package |public |using )`,
    'i',
  );
  const m = s.match(re);
  if (!m || m.index === undefined) return -1;
  return m.index + m[0].indexOf(m[1]);
}

/** Normalize a captured snippet: drop fences, leaked labels, and any prose preamble. */
function sanitizeCodeSnippet(src: string): string {
  let s = src.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  // Drop outer markdown fences (present when Gemini replies with real ``` blocks, absent in DOM).
  s = s
    .replace(/^[ \t]*```[a-zA-Z0-9+#.-]*[ \t]*\n?/, '')
    .replace(/\n?[ \t]*```[ \t]*$/, '');
  s = stripLeadingChrome(s.trim());
  const start = findCodeStart(s);
  if (start > 0) s = s.slice(start);
  return s.trim();
}

function extractCodeSnippet(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n').trim();

  // 1. Prefer a real fenced block when the reply contains markdown fences.
  const blocks: string[] = [];
  const re = /```[ \t]*([a-zA-Z0-9+#.-]*)[ \t]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) blocks.push(m[2]);
  if (blocks.length) {
    const best =
      blocks.find((b) => /buildScene\s*\(/.test(b)) ??
      blocks.find((b) => /(?:function|const|class|import|<!DOCTYPE|<svg|def )/.test(b)) ??
      blocks[0];
    return sanitizeCodeSnippet(best);
  }

  // 2. No fences (live DOM capture): strip the leaked language chip + prose preamble.
  return sanitizeCodeSnippet(text);
}

/**
 * 2D paper replies must contribute exactly the `<svg>` block. Gemini also writes a short sentence
 * and a JSON annotation block around it; returning the whole reply as `codeSnippet` made the paper
 * render raw prose + a temp filename + JSON instead of a drawing. If no SVG is present this returns
 * an empty string so the caller can fall back instead of displaying garbage.
 */
function extractSvgBlock(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n');
  const fence = text.match(/```[ \t]*(?:svg|xml|html)[ \t]*\n([\s\S]*?)```/i);
  if (fence && /<svg[\s>]/i.test(fence[1])) return fence[1].trim();
  const start = text.search(/<svg[\s>]/i);
  if (start < 0) return '';
  const end = text.toLowerCase().lastIndexOf('</svg>');
  if (end <= start) return '';
  return text.slice(start, end + 6).trim();
}

/**
 * Pull the human-readable explanation Gemini writes around the code block. This drives the spoken
 * narration and the top-of-card summary; without it the overlay only ever said "Generated snippet".
 */
function extractProse(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  let prose: string;
  if (/```/.test(text)) {
    // Reply used real markdown fences — everything outside them is prose.
    prose = text.replace(/```[ \t]*[a-zA-Z0-9+#.-]*[ \t]*\n[\s\S]*?```/g, '\n');
  } else {
    // Live DOM capture: prose is whatever precedes the first real code token.
    const start = findCodeStart(text);
    prose = start > 0 ? text.slice(0, start) : '';
  }
  return prose
    .split('\n')
    .map((line) => line.replace(/^[ \t]*(?:JavaScript|TypeScript|JS|TS|HTML|SVG|CSS|Python|JSON|XML|Code|Copy)[ \t]*$/i, ''))
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, 900);
}

interface GeminiVisualMeta {
  title?: string;
  summary?: string;
  notes?: Sketch2DNote[];
}

/**
 * Gemini owns the drawing. It also returns a small JSON annotation block so Aegis can place
 * colour-notation callouts outside the paper without guessing from the SVG markup. Missing or
 * malformed metadata is harmless: the SVG still renders and the paper extracts its own fallback key.
 */
function extractVisualMeta(raw: string): GeminiVisualMeta {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  const candidates: string[] = [];
  const fenceRe = /```[ \t]*(?:json|javascript|js)?[ \t]*\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(text))) {
    const body = m[1].trim();
    if (/"notes"\s*:/.test(body) || /^\s*\{[\s\S]*\}\s*$/.test(body)) candidates.push(body);
  }
  if (!candidates.length && /"notes"\s*:/.test(text)) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  }

  for (const candidate of candidates.reverse()) {
    try {
      const parsed = JSON.parse(candidate) as {
        title?: unknown;
        summary?: unknown;
        caption?: unknown;
        notes?: unknown;
      };
      const notes: Sketch2DNote[] = [];
      const rawNotes = Array.isArray(parsed.notes) ? parsed.notes : [];
      for (const item of rawNotes.slice(0, 10)) {
        if (!item || typeof item !== 'object') continue;
        const n = item as Record<string, unknown>;
        const label = String(n.label || n.name || n.title || '').trim().slice(0, 64);
        if (!label) continue;
        const detail = String(n.detail || n.description || n.note || n.text || '')
          .replace(/[ \t]+/g, ' ')
          .trim()
          .slice(0, 260);
        let color = String(n.color || n.colour || n.ink || '').trim();
        if (!/^#[0-9a-f]{3,8}$/i.test(color)) color = '#d96b52';
        let anchor: [number, number] | undefined;
        const rawAnchor = n.anchor;
        const pair = Array.isArray(rawAnchor)
          ? rawAnchor
          : Array.isArray(n.point)
            ? n.point
            : [n.x, n.y];
        if (Array.isArray(pair) && pair.length >= 2) {
          const ax = Number(pair[0]);
          const ay = Number(pair[1]);
          if (Number.isFinite(ax) && Number.isFinite(ay) && ax >= 0 && ax <= 4000 && ay >= 0 && ay <= 4000) {
            anchor = [Math.round(ax), Math.round(ay)];
          }
        }
        notes.push({ label, detail, color, anchor });
      }
      const title = String(parsed.title || '').replace(/[ \t]+/g, ' ').trim().slice(0, 90);
      const summary = String(parsed.summary || parsed.caption || '')
        .replace(/[ \t]+/g, ' ')
        .trim()
        .slice(0, 600);
      if (notes.length || title || summary) {
        return { title: title || undefined, summary: summary || undefined, notes: notes.length ? notes : undefined };
      }
    } catch {}
  }
  return {};
}

function buildSimplifiedVisualPrompt(mode: '3d' | '2d' | 'code', userPrompt: string): string {
  if (mode === '3d') {
    return [
      'You are the Aegis Desktop 3D Engine correlation partner.',
      'Inspect the attached cropped screenshot CAREFULLY and build an accurate interactive Three.js scene for the EXACT object shown.',
      'The render style is a hand-drawn 3D technical sketch on warm paper: matte flat-shaded surfaces, graphite outlines and coral accents. No glossy chrome, no environment reflections, no bloom.',
      '',
      'Return ONLY a single fenced ```javascript code block. Do not add a second code block.',
      'The block MUST define `buildScene(THREE, scene, camera, renderer)` and it MUST return an object of this exact shape:',
      '    return { root, update, parts };',
      '  - `root`: the THREE.Group holding the whole assembly, added to `scene` (name it and add every mesh under it).',
      '  - `update(dt)`: optional animation hook.',
      '  - `parts`: an ORDERED array describing how the object assembles PART BY PART, each exactly:',
      '      { id: string, name: string, description: string, color: string, position: [x, y, z] }',
      '    * `id` MUST be the exact `.name` you assign to that part\'s top-level Object3D, so Aegis can reveal and point at it (root.getObjectByName(id) must return it).',
      '    * `name` is the short human label (e.g. "Impeller").',
      '    * `description` is ONE factual sentence explaining that part or region.',
      '    * `position` is the part\'s world-space anchor used to pin its on-screen callout.',
      '    * `color` is a muted hex accent that matches the part (coral #d96b52, graphite #4b5563, sage #78917b, ochre #c08a3e, slate #64748b).',
      '    * Order the parts the way a teacher would explain them: outer housing -> inner core -> active flow last.',
      '',
      'HARD REQUIREMENTS — a bad answer is one blob of repeated cylinders:',
      '- Build a CONNECTED assembly: each child mesh must sit flush against or inside its parent at a plausible position — nothing floating apart.',
      '- Use DIVERSE primitives and proportions that match the real object (boxes, capsules, cones, tori, lathe profiles, extrusions) — do NOT join 4-5 identical cylinders in a row.',
      '- Match the real silhouette and relative scale of the object in the image; a longer body stays long, a thin plate stays thin.',
      '- Center the assembly near the origin and frame it inside roughly a 6-unit bounding box.',
      '- Provide 3-7 parts with real, specific explanations — this drives the part-by-part reveal and the "this area is this" annotations.',
      '- Keep the snippet lean (no loaders, textures, post-processing, shadows or external assets).',
      `User request: ${userPrompt}`,
    ].join('\n');
  }
  if (mode === '2d') {
    return [
      'You are the Aegis Desktop 2D Engine correlation partner.',
      'Inspect the attached cropped screenshot and draw a precise technical explanation of the ACTUAL subject in the crop.',
      'Aegis provides the paper, frame, title and outside colour-notation rail. You provide the diagram and its keyed annotations.',
      '',
      'Return EXACTLY TWO fenced blocks in this order, with one short plain-text sentence before them:',
      '1) ```json',
      '   { "title": "Short subject title", "summary": "One sentence explaining the subject",',
      '     "notes": [ { "label": "2-5 words", "detail": "This area is ...", "color": "#hex", "anchor": [x, y] } ] }',
      '   ```',
      '2) ```svg',
      '   <svg viewBox="0 0 1000 640" ...>...</svg>',
      '   ```',
      '',
      'SVG HARD REQUIREMENTS:',
      '- Depict the REAL subject visible in the crop — never a generic Input/Process/Output template.',
      '- Transparent background: do NOT draw a page rectangle or a dark backdrop. Aegis supplies warm paper underneath.',
      '- Use graphite ink (#1e2430) for structure, coral (#d96b52) for emphasis, and 2-4 supporting ink colours (blue #2563eb, green #15803d, ochre #b45309, violet #7c3aed).',
      '- Draw all relevant shapes: labelled regions, cutaway silhouettes, connector arrows, leader lines, underlines, dots and small technical marks.',
      '- Every leader line must end in a precise coloured dot and a short label. State what each important area is ("This area is ...").',
      '- Keep all geometry inside a 40px margin. No overlapping labels. Make text >= 16px so it reads on the paper.',
      '- `notes[].anchor` MUST be the [x, y] point in the SAME 1000x640 viewBox where its colour appears. `notes[].color` MUST match that ink.',
      '- Prefer 3-7 notes and 6-12 labelled elements.',
      `User request: ${userPrompt}`,
    ].join('\n');
  }
  return [
    'You are the Aegis Desktop coding correlation partner.',
    'Inspect the attached screen crop and return clean production code solving the user request.',
    `User request: ${userPrompt}`,
  ].join('\n');
}

export function listGeminiBridgeThreads(): GeminiBridgeThread[] {
  return loadThreads();
}

export async function runGeminiVisualBridge(req: GeminiBridgeRequest): Promise<GeminiBridgeResponse> {
  const imagePath = saveCropImage(req.imageDataUrl);
  // One stable Gemini conversation per mode. Mixing 2D paper requests into a 3D thread made Gemini
  // answer with Three.js code because the prior turn dominated the chat context.
  const localId =
    req.threadId || (req.mode === '2d' ? 'aegis-drawing-2d' : req.mode === '3d' ? 'aegis-drawing-3d' : 'aegis-drawing-code');
  const simplifiedPrompt = buildSimplifiedVisualPrompt(req.mode, req.prompt);
  const useBridge = req.settings.modelRoles?.visual3d?.useGeminiWebBridge !== false;
  const runLive = useBridge && !process.env.VITEST && process.env.NODE_ENV !== 'test';

  // Attempt 0: Drive the user's signed-in Gemini Web tab through the Ages Browser Companion
  // extension. No API key. Continues the stored thread unless `newThread` is set.
  if (runLive) {
    // 2D drawing is a single short vision turn, so Hydrogen keeps it responsive; 3D keeps the
    // higher-quality Neon default because geometry accuracy matters more than a few seconds.
    const configuredModel =
      req.model ||
      req.settings.modelRoles?.visual3d?.geminiWebModel ||
      (req.mode === 'code' ? 'Hydrogen' : 'Neon');
    const model = req.mode === '2d' ? 'Hydrogen' : configuredModel;
    const thinking =
      req.mode === '2d'
        ? req.thinking || 'Low'
        : req.thinking || req.settings.modelRoles?.visual3d?.geminiWebThinking || 'High';
    const newThread = Boolean(req.newThread) || !getGeminiWebThread(localId);
    const web: GeminiWebTurnResult = await runGeminiWebTurn({
      prompt: simplifiedPrompt,
      threadId: localId,
      newThread,
      model,
      thinking,
      imageDataUrl: req.imageDataUrl,
      timeoutMs: req.mode === '3d' ? 110_000 : req.mode === '2d' ? 62_000 : 90_000,
    }).catch((err: unknown): GeminiWebTurnResult => ({
      ok: false,
      engine: 'unavailable',
      error: err instanceof Error ? err.message : String(err),
    }));
    if (web.ok && web.text) {
      const snippet = req.mode === '2d' ? extractSvgBlock(web.text) : extractCodeSnippet(web.text);
      if (snippet || req.mode !== '2d') {
        const prose = extractProse(web.text);
        const meta: GeminiVisualMeta = req.mode === '2d' ? extractVisualMeta(web.text) : {};
        const explanation = prose || meta.summary || '';
        const geminiThreadId = web.conversationId || web.threadUrl || `gem-${randomUUID().slice(0, 8)}`;
        const threads = loadThreads();
        const entry: GeminiBridgeThread = {
          id: localId,
          geminiThreadId,
          mode: req.mode,
          title: req.prompt.slice(0, 64),
          imagePath,
          prompt: req.prompt,
          snippet,
          engine: 'gemini-web',
          createdAt: new Date().toISOString(),
        };
        saveThreads([entry, ...threads.filter((t) => t.id !== localId)]);
        return {
          ok: Boolean(snippet),
          threadId: localId,
          geminiThreadId,
          mode: req.mode,
          engine: 'gemini-web',
          codeSnippet: snippet,
          summary: `Generated ${req.mode.toUpperCase()} snippet via Gemini Web (${web.model || model}${web.warning ? ` · ${web.warning}` : ''}).`,
          geminiModel: web.model || model,
          explanation: explanation || undefined,
          notes: meta.notes,
          visualTitle: meta.title,
          imagePath,
        };
      }
      console.warn(
        `[gemini-bridge] 2D reply contained no <svg> (${web.text.length} chars); falling back. ${web.text.slice(0, 160).replace(/\s+/g, ' ')}`,
      );
    }
  }

  const harnessBridgeUrl = (
    process.env.AEGIS_LAPTOP_HARNESS_URL ||
    process.env.LAPTOP_MCP_BRIDGE_URL ||
    `${DEFAULT_BRIDGE_ORIGIN}/api/collab/consult-web`
  ).trim();

  // Attempt 1: Laptop MCP Harness -> Gemini Web (creates new thread, saves threadId, returns 3D/2D snippet)
  if (runLive) {
    try {
      const res = await fetch(harnessBridgeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agent: 'gemini',
          new_thread: Boolean(req.newThread) || !getGeminiWebThread(localId),
          thread_id: req.threadId || undefined,
          prompt: simplifiedPrompt,
          image_paths: imagePath ? [imagePath] : [],
          source: 'aegis-desktop',
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          text?: string;
          reply?: string;
          thread_id?: string;
          threadId?: string;
        };
        const rawText = String(data.text || data.reply || '').trim();
        if (rawText) {
          const snippet = req.mode === '2d' ? extractSvgBlock(rawText) : extractCodeSnippet(rawText);
          if (snippet || req.mode !== '2d') {
            const geminiThreadId = String(data.thread_id || data.threadId || `gem-${randomUUID().slice(0, 8)}`);
            const prose = extractProse(rawText);
            const meta: GeminiVisualMeta = req.mode === '2d' ? extractVisualMeta(rawText) : {};
            const explanation = prose || meta.summary || '';
            const threads = loadThreads();
            const entry: GeminiBridgeThread = {
              id: localId,
              geminiThreadId,
              mode: req.mode,
              title: req.prompt.slice(0, 64),
              imagePath,
              prompt: req.prompt,
              snippet,
              engine: 'gemini-web-bridge',
              createdAt: new Date().toISOString(),
            };
            saveThreads([entry, ...threads.filter((t) => t.id !== localId)]);
            return {
              ok: Boolean(snippet),
              threadId: localId,
              geminiThreadId,
              mode: req.mode,
              engine: 'gemini-web-bridge',
              codeSnippet: snippet,
              summary: `Generated ${req.mode.toUpperCase()} engine snippet via Gemini Web thread ${geminiThreadId}.`,
              explanation: explanation || undefined,
              notes: meta.notes,
              visualTitle: meta.title,
              imagePath,
            };
          }
          console.warn('[gemini-bridge] harness 2D reply had no <svg>; falling back.');
        }
      }
    } catch {
      // Fall through cleanly to configured role model
    }
  }

  // Attempt 2: Configured Role Model (`visual3d` or `coding`)
  const role = req.mode === 'code' ? req.settings.modelRoles?.coding : req.settings.modelRoles?.visual3d;
  const providerId = role?.providerId || req.settings.activeProviderId || 'nvidia-nim';
  const baseCfg = req.settings.providers[providerId] || req.settings.providers[req.settings.activeProviderId];
  const cfg: ProviderConfig = {
    ...(baseCfg || { providerId, apiKey: '', selectedModel: role?.model || 'default' }),
    providerId,
    selectedModel: role?.model || baseCfg?.threeDModel || baseCfg?.selectedModel || 'default',
  };

  try {
    const comp = await runProviderCompletion({
      config: cfg,
      systemPrompt:
        req.mode === '3d'
          ? 'You are an expert Three.js engineer for Aegis Desktop. Return a clean ```javascript snippet defining buildScene(THREE, scene, camera, renderer) that accurately models the image/request.'
          : req.mode === '2d'
            ? 'You are an expert technical illustrator for Aegis Desktop. Return a clean dark-theme ```svg diagram matching the image/request.'
            : 'Return clean production code for the request.',
      messages: [
        {
          role: 'user',
          content: simplifiedPrompt,
          imageDataUrl: req.imageDataUrl,
        },
      ],
    });
    const snippet = req.mode === '2d' ? extractSvgBlock(comp.text || '') : extractCodeSnippet(comp.text || '');
    const prose = extractProse(comp.text || '');
    const meta: GeminiVisualMeta = req.mode === '2d' ? extractVisualMeta(comp.text || '') : {};
    const explanation = prose || meta.summary || '';
    if (req.mode === '2d' && !snippet) {
      return {
        ok: false,
        threadId: localId,
        geminiThreadId: '',
        mode: req.mode,
        engine: 'role-model-fallback',
        codeSnippet: '',
        summary: '',
        error: 'The visual model replied without an <svg> diagram. Try again or switch the visual role model.',
      };
    }
    const geminiThreadId = `role-${providerId}-${randomUUID().slice(0, 6)}`;
    const threads = loadThreads();
    const entry: GeminiBridgeThread = {
      id: localId,
      geminiThreadId,
      mode: req.mode,
      title: req.prompt.slice(0, 64),
      imagePath,
      prompt: req.prompt,
      snippet,
      engine: 'role-model-fallback',
      createdAt: new Date().toISOString(),
    };
    saveThreads([entry, ...threads.filter((t) => t.id !== localId)]);
    return {
      ok: Boolean(snippet),
      threadId: localId,
      geminiThreadId,
      mode: req.mode,
      engine: 'role-model-fallback',
      codeSnippet: snippet,
      summary: `Generated ${req.mode.toUpperCase()} snippet via ${providerId} (${cfg.selectedModel}).`,
      explanation: explanation || undefined,
      notes: meta.notes,
      visualTitle: meta.title,
      imagePath,
    };
  } catch (err) {
    return {
      ok: false,
      threadId: localId,
      geminiThreadId: '',
      mode: req.mode,
      engine: 'role-model-fallback',
      codeSnippet: '',
      summary: '',
      error: err instanceof Error ? err.message : 'Visual generation failed',
    };
  }
}
