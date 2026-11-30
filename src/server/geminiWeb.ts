import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { extensionBridge, type ExtensionTabInfo } from './extensionBridge.js';

/**
 * Aegis Gemini Web engine.
 *
 * Drives the user's real, signed-in Gemini Web tab (`gemini.google.com`) through the
 * Ages Browser Companion extension (chrome.debugger -> Runtime.evaluate). No Gemini
 * API key is required — the browser session *is* the credential.
 *
 * Design mirrors the laptop MCP harness (`collab_hub`):
 *  - one dedicated Gemini chat thread per Aegis thread, its URL stored and reused;
 *  - a new chat thread is created only when asked (or when none exists);
 *  - in-thread model switching (Neon / Hydrogen / Argon / Carbon / Pro ...) with no
 *    thread reset and no focus theft;
 *  - prompt injected into the composer, reply captured from the finished DOM.
 */

export type GeminiWebModel = 'Neon' | 'Hydrogen' | 'Argon' | 'Carbon' | 'Pro' | 'Flash' | string;

export interface GeminiWebThread {
  aegisThreadId: string;
  threadUrl: string;
  conversationId: string;
  model?: string;
  thinking?: string;
  updatedAt: string;
}

export interface GeminiWebTurnRequest {
  prompt: string;
  /** Aegis-side thread id used to persist + reuse the Gemini conversation. */
  threadId?: string;
  /** Force a brand new Gemini chat thread. */
  newThread?: boolean;
  model?: GeminiWebModel;
  thinking?: 'Low' | 'Medium' | 'High' | 'xHigh' | string;
  /** Maximum time to wait for the finished reply. */
  timeoutMs?: number;
  /**
   * Optional `data:image/...;base64,...` crop of the user's marked region. When present it is
   * attached into the Gemini composer BEFORE the prompt is sent, so Gemini Web genuinely sees
   * the image (previously only the text prompt was sent, which is why Gemini said "No image was
   * attached to your message").
   */
  imageDataUrl?: string;
}

export interface GeminiWebTurnResult {
  ok: boolean;
  engine: 'gemini-web' | 'unavailable';
  text?: string;
  threadUrl?: string;
  conversationId?: string;
  model?: string;
  thinking?: string;
  sameThread?: boolean;
  warning?: string;
  error?: string;
  elapsedMs?: number;
}

const THREADS_FILE = join(process.cwd(), 'data', 'gemini-web-threads.json');
const GEMINI_NEW_CHAT_URL = 'https://gemini.google.com/app';
const DEFAULT_CDP_TAB_TIMEOUT_MS = 25_000;

function loadThreads(): GeminiWebThread[] {
  try {
    if (existsSync(THREADS_FILE)) {
      const parsed = JSON.parse(readFileSync(THREADS_FILE, 'utf8'));
      return Array.isArray(parsed) ? (parsed as GeminiWebThread[]) : [];
    }
  } catch {
    /* ignore */
  }
  return [];
}

function saveThreads(list: GeminiWebThread[]): void {
  try {
    mkdirSync(join(process.cwd(), 'data'), { recursive: true });
    writeFileSync(THREADS_FILE, JSON.stringify(list.slice(0, 120), null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

export function getGeminiWebThread(aegisThreadId: string): GeminiWebThread | null {
  if (!aegisThreadId) return null;
  return loadThreads().find((t) => t.aegisThreadId === aegisThreadId) ?? null;
}

export function listGeminiWebThreads(): GeminiWebThread[] {
  return loadThreads();
}

export function saveGeminiWebThread(entry: GeminiWebThread): void {
  const list = loadThreads().filter((t) => t.aegisThreadId !== entry.aegisThreadId);
  saveThreads([entry, ...list]);
}

function conversationIdFromUrl(url: string): string {
  const m = url.match(/\/app\/([^/?#]+)/);
  return m?.[1] ?? '';
}

function isGeminiTab(tab: ExtensionTabInfo): boolean {
  return /gemini\.google\.com/i.test(tab.url || '');
}

function findGeminiTab(): ExtensionTabInfo | null {
  const status = extensionBridge.getStatus();
  if (!status.online) return null;
  return (status.tabs || []).find(isGeminiTab) ?? null;
}

interface DebugEvalResult {
  ok?: boolean;
  result?: unknown;
  error?: string;
}

async function extEval(
  tabId: number,
  expression: string,
  opts: { awaitPromise?: boolean; timeoutMs?: number } = {},
): Promise<unknown> {
  const res = (await extensionBridge.sendCommand(
    'debug_eval',
    { tabId, expression, awaitPromise: Boolean(opts.awaitPromise) },
    opts.timeoutMs ?? 15_000,
  )) as DebugEvalResult;
  if (!res || res.ok === false) {
    throw new Error(res?.error || 'Extension debug_eval failed');
  }
  return res.result;
}

async function extNavigate(tabId: number, url: string): Promise<void> {
  const res = (await extensionBridge.sendCommand('navigate_tab', { tabId, url }, 15_000)) as {
    ok?: boolean;
    error?: string;
  };
  if (!res || res.ok === false) throw new Error(res?.error || 'Extension navigate_tab failed');
}

/** Native CDP `DOM.setFileInputFiles` attach — writes the crop to disk and hands the path to the browser. */
async function extSetFile(
  tabId: number,
  filePath: string,
): Promise<{ ok: boolean; error?: string; selector?: string }> {
  try {
    const res = (await extensionBridge.sendCommand('debug_set_file', { tabId, filePath }, 15_000)) as {
      ok?: boolean;
      error?: string;
      selector?: string;
    };
    return { ok: Boolean(res?.ok), error: res?.error, selector: res?.selector };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function writeImageDataUrlToTempFile(
  imageDataUrl: string,
): { filePath: string; name: string; mime: string; ext: string } | null {
  const m = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
  if (!m) return null;
  const mime = m[1];
  const ext = mime.includes('png') ? 'png' : 'jpg';
  const dir = join(process.cwd(), 'data', 'gemini-web-uploads');
  try {
    mkdirSync(dir, { recursive: true });
    const name = `aegis-crop-${Date.now()}.${ext}`;
    const filePath = join(dir, name);
    writeFileSync(filePath, Buffer.from(m[2], 'base64'));
    return { filePath, name, mime, ext };
  } catch {
    return null;
  }
}

/** In-page DataTransfer paste + drag-drop fallback (no OS clipboard) for when no file input exists. */
function buildPasteImageScript(name: string, mime: string, b64: string): string {
  return `(async () => {
    const name = ${JSON.stringify(name)};
    const mime = ${JSON.stringify(mime)};
    const b64 = ${JSON.stringify(b64)};
    const composer = document.querySelector('rich-textarea .ql-editor, rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]');
    if (!composer) return { ok: false, error: 'Gemini composer not found for image paste' };
    try { composer.focus(); } catch {}
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: mime, lastModified: Date.now() }));
    let ok = false;
    try { composer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); ok = true; } catch {}
    const dropTarget = document.querySelector('xap-deferred-drop-zone') || composer.closest('form, input-area-v2, .input-area-container') || composer;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      try { dropTarget.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true })); ok = true; } catch {}
    }
    return { ok };
  })()`;
}

/** Auto-accept Gemini's one-time "Creating content from images and files" consent dialog. */
function buildAcceptConsentScript(): string {
  return `(() => {
    let accepted = 0;
    for (const dlg of document.querySelectorAll('mat-dialog-container, [role="dialog"]')) {
      const r = dlg.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      const txt = (dlg.textContent || '').toLowerCase();
      if (txt.includes('images and files') || txt.includes('upload')) {
        const agree = Array.from(dlg.querySelectorAll('button')).find((b) => /^(agree|accept|ok|got it|continue)$/i.test((b.textContent || '').trim()));
        if (agree) { try { agree.click(); accepted += 1; } catch {} }
      }
    }
    return { accepted };
  })()`;
}

/** Click the composer attach "plus"/"Upload & tools" trigger so Gemini mounts its hidden file input. */
function buildOpenUploaderScript(): string {
  return `(() => {
    const isVis = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const iconOf = (btn) => {
      const ic = btn.querySelector('mat-icon, .mat-icon, [fonticon], [data-mat-icon-name]');
      if (!ic) return '';
      return (ic.getAttribute('fonticon') || ic.getAttribute('data-mat-icon-name') || (ic.textContent || '').trim()).toLowerCase();
    };
    const composer = document.querySelector('rich-textarea .ql-editor, div.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]');
    const attachIcons = new Set(['plus', 'add', 'add_2', 'attach_file', 'add_photo_alternate', 'upload_file']);
    let node = composer;
    for (let d = 0; node && d < 12; d++) {
      const btns = Array.from(node.querySelectorAll('button')).filter(isVis);
      const hit = btns.find((b) => {
        if (b.closest('bard-mode-switcher')) return false;
        if (attachIcons.has(iconOf(b))) return true;
        const aria = (b.getAttribute('aria-label') || b.getAttribute('mattooltip') || '').toLowerCase();
        return /add files|upload file|upload & tools|open upload|attach/i.test(aria);
      });
      if (hit) { hit.click(); return { opened: true }; }
      node = node.parentElement;
    }
    return { opened: false };
  })()`;
}

/**
 * Assign a File into the mounted `<input type="file">` and fire change (works in-page, no CDP).
 *
 * Gemini mounts THREE hidden file inputs inside its upload menu: two document inputs (long
 * `accept` list) and one image input (`accept="image/*,video/*"`). Setting the image on a
 * document input is silently ignored, so we must prefer the image-accepting input.
 */
function buildSetInputFileScript(name: string, mime: string, b64: string): string {
  return `(() => {
    const name = ${JSON.stringify(name)};
    const mime = ${JSON.stringify(mime)};
    const b64 = ${JSON.stringify(b64)};
    const isImageAccept = (el) => {
      const a = (el.getAttribute('accept') || '').toLowerCase();
      return a.includes('image') || /\\.(png|jpe?g|webp|heic|gif|bmp)/.test(a);
    };
    const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
    if (!inputs.length) return { ok: false, error: 'no file input mounted' };
    const input =
      inputs.find((el) => !el.disabled && isImageAccept(el)) ||
      inputs.find((el) => !el.disabled) ||
      inputs[0];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: mime, lastModified: Date.now() }));
    try { input.files = dt.files; } catch (e) { return { ok: false, error: 'cannot set files: ' + e }; }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, count: input.files ? input.files.length : 0, imageAccept: isImageAccept(input), total: inputs.length };
  })()`;
}

/** Dismiss the upload menu overlay with Escape so it never blocks the composer / send button. */
function buildCloseUploaderScript(): string {
  return `(() => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
    const menu = Array.from(document.querySelectorAll('.cdk-overlay-pane [role="menu"], .mat-mdc-menu-panel, [data-test-id*="upload-menu"]')).find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (menu) menu.dispatchEvent(ev);
    document.dispatchEvent(ev);
    return { closed: Boolean(menu) };
  })()`;
}

/**
 * Reads the composer's pending-attachment state.
 *
 * A *pending* upload is NOT an `img[data-test-id="uploaded-img"]` — that test-id only shows up in
 * already-sent history. While staging, Gemini shows:
 *   - `button[aria-label="close attachment"]` (the remove control), and
 *   - a `blob:` preview image.
 * Both are the reliable "something is staged" signals; the uploaded-img count is only useful for
 * diagnostics. `blobImgs` is read document-wide and compared against a pre-stage baseline because
 * unrelated Gemini chrome can also paint blob images.
 */
function buildAttachmentStateScript(): string {
  return `(() => {
    const composer = document.querySelector('rich-textarea .ql-editor, rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"]');
    if (!composer) return { hasComposer: false, closeAttachments: 0, blobImgs: 0, busy: 0, uploaded: 0 };
    let scope = composer.closest('form, input-area-v2, .input-area-container, .input-area, fieldset');
    if (!scope) scope = composer;
    const closeAttachments = document.querySelectorAll('button[aria-label="close attachment"]').length;
    const blobImgs = Array.from(document.querySelectorAll('img')).filter((img) => {
      const src = (img.currentSrc || img.src || '').trim();
      return src.startsWith('blob:');
    }).length;
    const uploaded = document.querySelectorAll('img[data-test-id="uploaded-img"]').length;
    const busy = Array.from(scope.querySelectorAll('mat-progress-spinner, mat-spinner, mat-progress-bar, [role="progressbar"], [aria-label*="Uploading" i]')).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).length;
    return { hasComposer: true, closeAttachments, blobImgs, busy, uploaded };
  })()`;
}

/** Snapshot the blob-preview baseline so we can tell a NEW staged upload from background chrome. */
async function attachmentSnapshot(tabId: number): Promise<{ blobImgs: number } | null> {
  try {
    const st = (await extEval(tabId, buildAttachmentStateScript(), { timeoutMs: 8_000 })) as {
      hasComposer?: boolean;
      blobImgs?: number;
    } | null;
    if (!st || !st.hasComposer) return null;
    return { blobImgs: Number(st.blobImgs) || 0 };
  } catch {
    return null;
  }
}

/**
 * Wait until the composer holds a staged attachment and no upload is in flight. A pending chip
 * (`close attachment`) is the primary signal; a blob preview beyond the baseline is the fallback.
 */
async function waitForAttachment(tabId: number, timeoutMs: number, blobBaseline = 0): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let settled = 0;
  let consentTries = 0;
  while (Date.now() < deadline) {
    let st: { hasComposer?: boolean; closeAttachments?: number; blobImgs?: number; busy?: number } | null = null;
    try {
      st = (await extEval(tabId, buildAttachmentStateScript(), { timeoutMs: 8_000 })) as {
        hasComposer?: boolean;
        closeAttachments?: number;
        blobImgs?: number;
        busy?: number;
      };
    } catch {
      st = null;
    }
    const hasChip = Boolean(st && st.hasComposer && (Number(st.closeAttachments) >= 1 || Number(st.blobImgs) > blobBaseline));
    if (hasChip && Number(st?.busy) === 0) {
      settled += 1;
      if (settled >= 2) return true;
    } else {
      settled = 0;
      if (consentTries < 2) {
        consentTries += 1;
        await extEval(tabId, buildAcceptConsentScript(), { timeoutMs: 6_000 }).catch(() => {});
      }
    }
    await sleep(500);
  }
  return false;
}

/**
 * Attach a marked-region crop into the Gemini composer so a follow-up prompt genuinely sees the
 * image (never "No image was attached to your message").
 *
 * Primary path is native CDP `DOM.setFileInputFiles` after opening Gemini's uploader; in-page
 * synthetic `input.files` assignment and paste/drop remain fallbacks. Hard-capped so a broken
 * uploader can never eat the whole 2D turn budget.
 */
async function attachImageToComposer(
  tabId: number,
  imageDataUrl: string,
): Promise<{ ok: boolean; via?: string; error?: string }> {
  const m = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
  if (!m) return { ok: false, error: 'not a base64 image data URL' };
  const mime = m[1];
  const b64 = m[2];
  const tmp = writeImageDataUrlToTempFile(imageDataUrl);
  if (!tmp) return { ok: false, error: 'could not write the crop to disk' };

  const deadline = Date.now() + 26_000;
  const budget = (max: number) => Math.max(1_200, Math.min(max, deadline - Date.now()));
  const outOfTime = () => Date.now() >= deadline;

  await extEval(tabId, buildAcceptConsentScript(), { timeoutMs: budget(5_000) }).catch(() => {});
  const snap = await attachmentSnapshot(tabId);
  const blobBaseline = snap?.blobImgs ?? 0;
  const failures: string[] = [];

  // Path A (primary): open Gemini's uploader so its hidden image input mounts, then hand the real
  // file path to Chrome through CDP `DOM.setFileInputFiles`. This is the only path that bypasses
  // Gemini's synthetic-File checks — an in-page `input.files = dt.files` assignment is ignored.
  try {
    const opened = (await extEval(tabId, buildOpenUploaderScript(), { timeoutMs: budget(7_000) })) as {
      opened?: boolean;
    } | null;
    if (opened?.opened) {
      await sleep(700);
      const set = await extSetFile(tabId, tmp.filePath);
      if (set.ok && (await waitForAttachment(tabId, budget(9_000), blobBaseline))) {
        await extEval(tabId, buildCloseUploaderScript(), { timeoutMs: budget(4_000) }).catch(() => {});
        return { ok: true, via: 'cdp-set-file' };
      }
      // The one-time "Creating content from images and files" consent can appear after staging.
      await extEval(tabId, buildAcceptConsentScript(), { timeoutMs: budget(4_000) }).catch(() => {});
      if (set.ok && (await waitForAttachment(tabId, budget(5_000), blobBaseline))) {
        await extEval(tabId, buildCloseUploaderScript(), { timeoutMs: budget(4_000) }).catch(() => {});
        return { ok: true, via: 'cdp-set-file-consent' };
      }
      await extEval(tabId, buildCloseUploaderScript(), { timeoutMs: budget(4_000) }).catch(() => {});
      failures.push(`cdp: ${set.error || 'file staged but no attachment chip appeared'}`);
    } else {
      failures.push('cdp: uploader button not found');
    }
  } catch (err) {
    failures.push(`cdp: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (outOfTime()) return { ok: false, error: failures.join(' | ') };

  // Path B: reopen the uploader so its image input is mounted, assign the File in-page, and fire
  // input/change. The menu must stay open while Gemini's Angular uploader reads `input.files`.
  try {
    const reopened = (await extEval(tabId, buildOpenUploaderScript(), { timeoutMs: budget(5_000) })) as {
      opened?: boolean;
    } | null;
    await sleep(reopened?.opened ? 700 : 200);
    const assign = (await extEval(tabId, buildSetInputFileScript(tmp.name, mime, b64), {
      awaitPromise: true,
      timeoutMs: budget(12_000),
    })) as { ok?: boolean; error?: string } | null;
    if (assign?.ok && (await waitForAttachment(tabId, budget(8_000), blobBaseline))) {
      await extEval(tabId, buildCloseUploaderScript(), { timeoutMs: budget(4_000) }).catch(() => {});
      return { ok: true, via: 'input-files' };
    }
    await extEval(tabId, buildCloseUploaderScript(), { timeoutMs: budget(4_000) }).catch(() => {});
    failures.push(`input: ${assign?.error || 'no attachment chip appeared'}`);
  } catch (err) {
    failures.push(`input: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (outOfTime()) return { ok: false, error: failures.join(' | ') };

  // Path C (last resort): in-page DataTransfer paste + drag-drop.
  try {
    await extEval(tabId, buildPasteImageScript(tmp.name, mime, b64), {
      awaitPromise: true,
      timeoutMs: budget(10_000),
    }).catch(() => {});
    if (await waitForAttachment(tabId, budget(7_000), blobBaseline)) {
      return { ok: true, via: 'paste-drop' };
    }
    failures.push('paste: no attachment chip appeared');
  } catch (err) {
    failures.push(`paste: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { ok: false, error: failures.join(' | ') };
}

async function openGeminiTab(url: string): Promise<ExtensionTabInfo | null> {
  const res = (await extensionBridge.sendCommand('open_tab', { url }, 15_000)) as {
    ok?: boolean;
    tabId?: number;
    error?: string;
  };
  if (!res?.ok || !res.tabId) return null;
  // The extension reports the new tab on its next sync (~1s). Wait briefly for it.
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    await sleep(600);
    const tab = (extensionBridge.getStatus().tabs || []).find((t) => t.id === res.tabId);
    if (tab) return tab;
  }
  return null;
}

/**
 * Chrome's Memory Saver can freeze a backgrounded Gemini tab, which makes `Runtime.evaluate`
 * hang forever. Probe briefly and, if the renderer is unresponsive, reload the tab (the
 * conversation URL is preserved) so the next evaluate works instead of stalling the turn.
 */
async function wakeTab(tabId: number, forceReload = false): Promise<void> {
  if (!forceReload) {
    try {
      await extEval(tabId, '1', { timeoutMs: 4_000 });
      return;
    } catch {
      /* wedged or frozen — recover below */
    }
  }
  try {
    await extensionBridge.sendCommand('reload_tab', { tabId }, 8_000);
  } catch {
    /* ignore */
  }
  await sleep(2_500);
}

async function waitForTabUrl(tabId: number, previousUrl: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let current = previousUrl;
  while (Date.now() < deadline) {
    try {
      const href = (await extEval(tabId, 'location.href', { timeoutMs: 5_000 })) as string;
      if (typeof href === 'string' && href.startsWith('http')) {
        current = href;
        if (href !== previousUrl) return href;
      }
    } catch {
      /* navigation in flight */
    }
    await sleep(400);
  }
  return current;
}

async function waitForComposer(tabId: number, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ready = (await extEval(
        tabId,
        `(() => {
          const input = document.querySelector('rich-textarea div.ql-editor[contenteditable="true"], div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"], textarea');
          return Boolean(input && document.readyState !== 'loading');
        })()`,
        { timeoutMs: 6_000 },
      )) as boolean;
      if (ready) return true;
    } catch {
      /* page still navigating */
    }
    await sleep(800);
  }
  return false;
}

function buildInjectAndSendScript(promptText: string): string {
  const safePrompt = JSON.stringify(promptText);
  return `(async () => {
    const text = ${safePrompt};
    const isBusy = () => Boolean(document.querySelector('button[aria-label*="Stop response"], .stop-icon, mat-icon[data-mat-icon-name="stop"]'));
    for (let i = 0; i < 40 && isBusy(); i++) await new Promise(r => setTimeout(r, 1000));

    const countMessages = () => {
      const mr = document.querySelectorAll('model-response');
      return mr.length > 0 ? mr.length : document.querySelectorAll('message-content, .model-response-text').length;
    };
    const beforeCount = countMessages();

    const selectors = ['rich-textarea div.ql-editor[contenteditable="true"]', 'div.ql-editor[contenteditable="true"]', 'div[role="textbox"][contenteditable="true"]', 'textarea'];
    let input = null;
    for (const s of selectors) { const el = document.querySelector(s); if (el) { input = el; break; } }
    if (!input) return { ok: false, error: 'Composer input not found (sign in to gemini.google.com in this tab)', beforeCount };

    input.focus();
    if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(input, text); else input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      let inserted = false;
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(input);
        sel?.removeAllRanges();
        sel?.addRange(range);
        inserted = document.execCommand('insertText', false, text);
      } catch {}
      if (!inserted || !(input.textContent || '').trim()) {
        // Never clear the editor — an attached-image chip may live inside it. Only append when empty.
        if (!(input.textContent || '').trim()) {
          for (const line of text.split('\\n')) {
            const p = document.createElement('p');
            p.textContent = line || '\\u200b';
            input.appendChild(p);
          }
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        }
      }
    }

    await new Promise(r => setTimeout(r, 320));

    const sendSelectors = ['button.send-button:not([disabled])', 'button[aria-label="Send message"]:not([disabled])', 'button[aria-label*="Send" i]:not([disabled])', '.send-button button:not([disabled])', 'button:has(mat-icon[fonticon="arrow_upward"]):not([disabled])'];
    const findReadySend = () => {
      for (const s of sendSelectors) { const btn = document.querySelector(s); if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') return btn; }
      return null;
    };
    let sendBtn = findReadySend();
    for (let i = 0; i < 20 && !sendBtn; i++) { await new Promise(r => setTimeout(r, 250)); sendBtn = findReadySend(); }

    let sent = false;
    if (sendBtn) { sendBtn.click(); sent = true; }
    else { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })); sent = true; }
    return { ok: sent, beforeCount };
  })()`;
}

function buildReadReplyScript(beforeCount: number): string {
  return `(() => {
    const isBusy = Boolean(document.querySelector('button[aria-label*="Stop response"], .stop-icon'));
    const mr = Array.from(document.querySelectorAll('model-response'));
    const nodes = mr.length > 0 ? mr.map(n => n.querySelector('message-content, .model-response-text') || n) : Array.from(document.querySelectorAll('message-content, .model-response-text'));
    const last = nodes[nodes.length - 1];
    const text = last ? (last.innerText || last.textContent || '').trim() : '';
    return { busy: isBusy, count: nodes.length, hasNew: nodes.length > ${beforeCount}, text: text.slice(0, 60000) };
  })()`;
}

function buildModelSwitchScript(model: string | null): string {
  return `(async () => {
    const target = ${JSON.stringify(model)};
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const threadUrlBefore = location.href;
    let btn = null;
    const findModeBtn = () => {
      const scopes = [
        document.querySelector('input-area-v2'),
        document.querySelector('rich-textarea')?.closest('form'),
        document,
      ].filter(Boolean);
      const sels = [
        '[data-test-id="bard-mode-menu-button"]',
        'bard-mode-switcher button',
        'button[aria-label*="mode picker" i]',
        'button[aria-label*="model picker" i]',
        'button[aria-label*="choose model" i]',
        'button[aria-label*="select a model" i]',
        'button[aria-label*="model" i]',
        'button[aria-label*="mode" i]',
      ];
      for (const scope of scopes) {
        for (const sel of sels) {
          const found = scope.querySelector(sel);
          if (found) return found;
        }
      }
      return null;
    };
    for (let i = 0; i < 12 && !btn; i += 1) {
      btn = findModeBtn();
      if (!btn) await sleep(250);
    }
    if (!btn) return { ok: false, error: 'Gemini model selector not found', previousModel: null, activeModel: null, sameThread: true, threadUrl: location.href };
    const previous = ((btn.innerText || btn.textContent || '').trim().split('\\n')[0] || '').trim();
    if (target && previous.toLowerCase().includes(target.toLowerCase())) {
      return { ok: true, previousModel: previous, activeModel: previous, sameThread: true, threadUrl: location.href };
    }
    btn.click();
    await sleep(450);
    const candidates = Array.from(document.querySelectorAll('gem-menu-item, [role="menuitem"], gem-menu button, button'));
    const match = candidates.find((el) => {
      const t = ((el.innerText || el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim();
      const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
      return !disabled && t && target && t.toLowerCase().includes(target.toLowerCase());
    });
    if (!match) {
      const available = candidates.map(e => ((e.innerText || e.textContent || '').trim().split('\\n')[0] || '')).filter(Boolean).slice(0, 40);
      return { ok: false, error: 'Model "' + target + '" not found in the Gemini menu', previousModel: previous, activeModel: previous, available, sameThread: true, threadUrl: location.href };
    }
    match.click();
    await sleep(600);
    return { ok: true, previousModel: previous, activeModel: target, sameThread: location.href === threadUrlBefore, threadUrl: location.href };
  })()`;
}

interface ModelSwitchResult {
  ok?: boolean;
  error?: string;
  previousModel?: string | null;
  activeModel?: string | null;
  available?: string[];
  sameThread?: boolean;
  threadUrl?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Report what the extension + Gemini Web tab can do right now. */
export async function probeGeminiWeb(): Promise<{
  extensionOnline: boolean;
  geminiTab: { id: number; url: string; title: string } | null;
  threadCount: number;
}> {
  const status = extensionBridge.getStatus();
  const tab = findGeminiTab();
  return {
    extensionOnline: Boolean(status.online),
    geminiTab: tab ? { id: tab.id, url: tab.url, title: tab.title } : null,
    threadCount: loadThreads().length,
  };
}

/**
 * Switch the model (and thinking level) inside the current Gemini Web thread without
 * resetting it. Used by the Plugins / Drawing UI to pick Neon (quality) or Hydrogen (fast).
 */
export async function setGeminiWebModel(
  model: string,
  thinking?: string,
): Promise<{
  ok: boolean;
  tabId?: number;
  activeModel?: string;
  previousModel?: string | null;
  sameThread?: boolean;
  available?: string[];
  warning?: string;
  error?: string;
}> {
  const status = extensionBridge.getStatus();
  if (!status.online) return { ok: false, error: 'Ages Browser Companion extension is not connected.' };
  let tab = findGeminiTab();
  if (!tab) {
    tab = await openGeminiTab(GEMINI_NEW_CHAT_URL);
    if (!tab) return { ok: false, error: 'Could not open a Gemini Web tab.' };
  }
  if (!(await waitForComposer(tab.id, 15_000))) {
    return { ok: false, error: 'Gemini Web composer is not ready. Sign in at gemini.google.com/app.' };
  }
  const sw = (await extEval(tab.id, buildModelSwitchScript(model), {
    awaitPromise: true,
    timeoutMs: 25_000,
  })) as ModelSwitchResult;
  return {
    ok: Boolean(sw?.ok),
    tabId: tab.id,
    activeModel: sw?.activeModel || undefined,
    previousModel: sw?.previousModel ?? null,
    sameThread: sw?.sameThread,
    available: sw?.available,
    warning: sw?.ok ? undefined : sw?.error,
    error: sw?.ok ? undefined : sw?.error,
  };
}

/**
 * Run one Gemini Web turn. Creates or reuses a thread, switches model in-thread,
 * injects the prompt, and captures the finished reply.
 */
export async function runGeminiWebTurn(req: GeminiWebTurnRequest): Promise<GeminiWebTurnResult> {
  const startedAt = Date.now();
  const mark = (stage: string) =>
    console.log(`[gemini-web] ${stage} +${Math.round((Date.now() - startedAt) / 100) / 10}s`);
  const timeoutMs = Math.max(20_000, Math.min(240_000, req.timeoutMs ?? 150_000));

  const status = extensionBridge.getStatus();
  if (!status.online) {
    return {
      ok: false,
      engine: 'unavailable',
      error:
        'Ages Browser Companion extension is not connected. Load D:\\Ages\\extension as an unpacked extension in chrome://extensions, sign in to gemini.google.com in that browser, then retry.',
      elapsedMs: Date.now() - startedAt,
    };
  }

  const stored = req.threadId ? getGeminiWebThread(req.threadId) : null;
  const wantsNew = Boolean(req.newThread) || !stored;
  const targetUrl = wantsNew ? GEMINI_NEW_CHAT_URL : stored!.threadUrl;

  // 1. Resolve the Gemini tab (reuse, navigate, or open).
  let tab = findGeminiTab();
  if (!tab) {
    tab = await openGeminiTab(targetUrl);
    if (!tab) {
      return { ok: false, engine: 'unavailable', error: 'Could not open a Gemini Web tab in the connected browser.', elapsedMs: Date.now() - startedAt };
    }
  } else if (wantsNew || (stored && stored.threadUrl && tab.url !== stored.threadUrl)) {
    const previousUrl = tab.url;
    try {
      await extNavigate(tab.id, targetUrl);
    } catch (err) {
      return { ok: false, engine: 'unavailable', error: err instanceof Error ? err.message : String(err), elapsedMs: Date.now() - startedAt };
    }
    // The extension only *requests* navigation. Wait for the tab to actually commit the new URL
    // before touching the composer, otherwise a reload or evaluate races the old conversation.
    await waitForTabUrl(tab.id, previousUrl, 12_000);
  }

  // Intentionally do NOT focus/raise the Gemini tab: chrome.debugger drives background tabs,
// and Aegis Drawing must never steal the user's OS focus mid-work.

  // Recover a frozen (Memory Saver) or wedged renderer before driving the composer. Do NOT force a
  // reload here: image turns now attach through CDP `DOM.setFileInputFiles`, and reloading a tab that
  // just navigated can bounce it back to the previous conversation.
  await wakeTab(tab.id, false);

  if (!(await waitForComposer(tab.id, DEFAULT_CDP_TAB_TIMEOUT_MS))) {
    return {
      ok: false,
      engine: 'unavailable',
      error: 'Gemini Web composer never became ready. Make sure you are signed in at gemini.google.com/app in the connected browser.',
      elapsedMs: Date.now() - startedAt,
    };
  }
  mark('composer ready');

  // A requested new chat must actually leave the stored conversation before we send anything.
  if (wantsNew && stored?.conversationId) {
    const href = (await extEval(tab.id, 'location.href', { timeoutMs: 6_000 }).catch(() => '')) as string;
    if (href && conversationIdFromUrl(href) === stored.conversationId) {
      await extNavigate(tab.id, GEMINI_NEW_CHAT_URL).catch(() => {});
      const after = await waitForTabUrl(tab.id, href, 10_000);
      if (after !== href) {
        await wakeTab(tab.id, false);
        await waitForComposer(tab.id, DEFAULT_CDP_TAB_TIMEOUT_MS);
      }
    }
  }

  // 2. In-thread model switch (never resets the thread).
  let warning: string | undefined;
  let activeModel: string | undefined;
  if (req.model) {
    try {
      const sw = (await extEval(tab.id, buildModelSwitchScript(String(req.model)), {
        awaitPromise: true,
        timeoutMs: 25_000,
      })) as ModelSwitchResult;
      if (sw?.ok) {
        activeModel = sw.activeModel || String(req.model);
      } else {
        warning = sw?.error || `Could not switch to ${req.model}; used the current model.`;
        if (Array.isArray(sw?.available) && sw.available.length) {
          warning += ` Available: ${sw.available.slice(0, 12).join(', ')}.`;
        }
      }
    } catch (err) {
      warning = `Model switch skipped: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  mark('model ready');

  // 2.5 Attach the marked screen crop so Gemini Web actually sees the image (not just text).
  if (req.imageDataUrl) {
    const attachment = await attachImageToComposer(tab.id, req.imageDataUrl).catch((err: unknown) => ({
      ok: false,
      via: undefined as string | undefined,
      error: err instanceof Error ? err.message : String(err),
    }));
    if (attachment.ok) {
      console.log(`[gemini-web] screenshot attached via ${attachment.via || 'unknown'}`);
    } else {
      console.warn(`[gemini-web] screenshot attach failed: ${attachment.error || 'unknown reason'}`);
      const note = 'Gemini Web did not accept the attached screenshot; sent the prompt text-only.';
      warning = warning ? `${warning} ${note}` : note;
    }
    mark('screenshot staged');
  }

  // 3. Inject + send.
  let injected: { ok?: boolean; beforeCount?: number; error?: string } = {};
  try {
    injected = (await extEval(tab.id, buildInjectAndSendScript(req.prompt), {
      awaitPromise: true,
      timeoutMs: 70_000,
    })) as { ok?: boolean; beforeCount?: number; error?: string };
  } catch (err) {
    return { ok: false, engine: 'unavailable', error: err instanceof Error ? err.message : String(err), elapsedMs: Date.now() - startedAt };
  }
  if (!injected?.ok) {
    return {
      ok: false,
      engine: 'unavailable',
      error: injected?.error || 'Failed to inject the prompt into the Gemini composer.',
      elapsedMs: Date.now() - startedAt,
    };
  }
  mark('prompt sent');

  // 4. Poll until the reply is finished and stable.
  const before = injected.beforeCount ?? 0;
  const deadline = Date.now() + timeoutMs;
  let lastText = '';
  let stableTicks = 0;
  await sleep(2_200);
  while (Date.now() < deadline) {
    let snap: { busy?: boolean; hasNew?: boolean; text?: string } | null = null;
    try {
      snap = (await extEval(tab.id, buildReadReplyScript(before), { timeoutMs: 10_000 })) as {
        busy?: boolean;
        hasNew?: boolean;
        text?: string;
      };
    } catch {
      snap = null;
    }
    if (snap && !snap.busy && snap.hasNew && (snap.text || '').length > 0) {
      if (snap.text === lastText) {
        stableTicks += 1;
        if (stableTicks >= 2) {
          const threadUrl = String(
            (await extEval(tab.id, 'location.href', { timeoutMs: 6_000 }).catch(() => tab!.url)) ?? tab!.url,
          );
          const conversationId = conversationIdFromUrl(threadUrl);
          if (req.threadId) {
            saveGeminiWebThread({
              aegisThreadId: req.threadId,
              threadUrl,
              conversationId,
              model: activeModel,
              thinking: req.thinking,
              updatedAt: new Date().toISOString(),
            });
          }
          return {
            ok: true,
            engine: 'gemini-web',
            text: (snap.text || '').trim(),
            threadUrl,
            conversationId,
            model: activeModel,
            thinking: req.thinking,
            sameThread: !wantsNew,
            warning,
            elapsedMs: Date.now() - startedAt,
          };
        }
      } else {
        lastText = snap.text || '';
        stableTicks = 0;
      }
    }
    await sleep(1_500);
  }

  console.warn(
    `[gemini-web] reply timed out after ${Math.round(timeoutMs / 1000)}s (partial ${lastText.length} chars): ${lastText.slice(0, 220).replace(/\s+/g, ' ')}`,
  );
  return {
    ok: false,
    engine: 'unavailable',
    text: lastText || undefined,
    warning,
    error: `Gemini Web did not finish within ${Math.round(timeoutMs / 1000)}s. Try a faster model (Hydrogen) or a shorter prompt.`,
    elapsedMs: Date.now() - startedAt,
  };
}