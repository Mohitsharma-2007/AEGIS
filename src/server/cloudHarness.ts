import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Aegis Cloud Harness client.
 *
 * Heavy reasoning, hard coding and code review are routed to Gemini through the
 * Render-hosted Streamable-HTTP MCP harness (`aegis-cloud-harness`). The server
 * entry + bearer token are resolved from `data/mcp-servers.json` first (so the
 * desktop app and this client always agree), then the environment.
 *
 * When the harness is unreachable or has no Gemini key, calls fall back to a
 * direct Gemini API call using a local key, and finally to a clear error. Nothing
 * here silently pretends to have run.
 */

export interface CloudToolResult {
  ok: boolean;
  tool: string;
  engine: 'cloud-harness' | 'direct-gemini' | 'unavailable';
  text?: string;
  model?: string;
  error?: string;
  elapsedMs?: number;
}

const DEFAULT_HARNESS_URL = (
  process.env.AEGIS_MCP_HARNESS_URL || 'https://aegis-mcp-harness.onrender.com'
).replace(/\/+$/, '');

interface HarnessTarget {
  url: string;
  token: string;
}

function resolveHarness(dataDir = join(process.cwd(), 'data')): HarnessTarget {
  // 1. Live MCP registry (authoritative — what the app connects to).
  try {
    const file = join(dataDir, 'mcp-servers.json');
    if (existsSync(file)) {
      const list = JSON.parse(readFileSync(file, 'utf8')) as Array<{
        id?: string;
        url?: string;
        headers?: Record<string, string>;
      }>;
      const entry = Array.isArray(list) ? list.find((s) => s.id === 'aegis-cloud-harness') : undefined;
      if (entry?.url) {
        const auth = entry.headers?.Authorization || entry.headers?.authorization || '';
        const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth.trim();
        return { url: entry.url.replace(/\/+$/, ''), token };
      }
    }
  } catch {
    /* fall through to env */
  }
  // 2. Environment.
  const base = (process.env.AEGIS_MCP_HARNESS_URL || DEFAULT_HARNESS_URL).replace(/\/+$/, '');
  return { url: `${base}/mcp`, token: process.env.AEGIS_MCP_HARNESS_TOKEN || '' };
}

function localGeminiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();
}

/** Cached health probe so we do not pay a round-trip on every tool call. */
let healthCache: { at: number; ready: boolean; gemini: boolean } | null = null;

export async function probeCloudHarness(force = false): Promise<{ reachable: boolean; gemini: boolean; url: string }> {
  const target = resolveHarness();
  const base = target.url.replace(/\/mcp$/, '');
  if (!force && healthCache && Date.now() - healthCache.at < 30_000) {
    return { reachable: healthCache.ready, gemini: healthCache.gemini, url: target.url };
  }
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(6000) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; geminiConfigured?: boolean };
    const ready = res.ok && data.ok !== false;
    healthCache = { at: Date.now(), ready, gemini: Boolean(data.geminiConfigured) };
    return { reachable: ready, gemini: Boolean(data.geminiConfigured), url: target.url };
  } catch {
    healthCache = { at: Date.now(), ready: false, gemini: false };
    return { reachable: false, gemini: false, url: target.url };
  }
}

/** True when heavy routing can succeed (cloud harness with a Gemini key, or a local key). */
export async function cloudGeminiAvailable(): Promise<boolean> {
  const probe = await probeCloudHarness();
  return (probe.reachable && probe.gemini) || Boolean(localGeminiKey());
}

async function rpcCall(target: HarnessTarget, tool: string, args: Record<string, unknown>): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (target.token) headers.Authorization = `Bearer ${target.token}`;

  // initialize first (stateless servers tolerate this; it keeps session semantics correct).
  await fetch(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Aegis Motion', version: '1.0.0' } },
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);

  const res = await fetch(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tools/call',
      params: { name: tool, arguments: args },
    }),
    signal: AbortSignal.timeout(200_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Cloud harness HTTP ${res.status}: ${text.slice(0, 200)}`);

  // Accept both plain JSON and SSE-framed responses.
  const jsonLine = text.split(/\r?\n/).find((l) => l.startsWith('data:'))?.slice(5).trim() || text;
  const parsed = JSON.parse(jsonLine) as {
    result?: { content?: Array<{ type?: string; text?: string }>; isError?: boolean };
    error?: { message?: string };
  };
  if (parsed.error) throw new Error(parsed.error.message || 'Cloud harness error');
  const content = parsed.result?.content || [];
  const out = content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n').trim();
  if (parsed.result?.isError || !out) throw new Error(out || 'Cloud harness returned no content');
  return out;
}

async function directGemini(
  model: string,
  prompt: string,
  system: string,
  opts: { temperature?: number; maxOutputTokens?: number } = {},
): Promise<{ text: string; model: string }> {
  const key = localGeminiKey();
  if (!key) throw new Error('No local GEMINI_API_KEY and the cloud harness has no Gemini key.');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.3,
      maxOutputTokens: opts.maxOutputTokens || 8192,
    },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error(`Gemini returned no text (${data.candidates?.[0]?.finishReason || 'empty'}).`);
  return { text, model };
}

const CODE_SYSTEM =
  'You are Aegis, a senior staff software engineer. Write complete, runnable, production-quality code. No placeholders, no ellipses, no TODO stubs. Match the requested language/framework exactly, include imports and error handling, and return the code plus a one-line note on how to run it.';
const REVIEW_SYSTEM =
  'You are a meticulous code reviewer. Find real bugs, security issues, race conditions and logic errors. Rank by severity, quote the offending lines, and give concrete fixes.';

/**
 * Route a heavy request to Gemini through the cloud harness (preferred) with a
 * direct-Gemini fallback. `kind` picks the harness tool + system prompt.
 */
export async function callCloudGemini(
  kind: 'code' | 'reason' | 'review',
  args: { prompt?: string; code?: string; context?: string; language?: string; system?: string; model?: string; maxOutputTokens?: number },
): Promise<CloudToolResult> {
  const startedAt = Date.now();
  const tool = kind === 'code' ? 'gemini_code' : kind === 'review' ? 'gemini_review' : 'gemini_generate';
  const target = resolveHarness();

  const likelyReady = await probeCloudHarness();
  if (likelyReady.reachable && likelyReady.gemini) {
    try {
      const harnessArgs: Record<string, unknown> =
        kind === 'code'
          ? { task: args.prompt, language: args.language, context: args.context, model: args.model, maxOutputTokens: args.maxOutputTokens }
          : kind === 'review'
            ? { code: args.code || args.prompt, criteria: args.context, model: args.model }
            : { prompt: args.prompt, system: args.system, model: args.model, maxOutputTokens: args.maxOutputTokens };
      const text = await rpcCall(target, tool, harnessArgs);
      const modelMatch = text.match(/^\[([^\]]+)\]/);
      return {
        ok: true,
        tool,
        engine: 'cloud-harness',
        text: modelMatch ? text.slice(modelMatch[0].length).trim() : text,
        model: modelMatch?.[1],
        elapsedMs: Date.now() - startedAt,
      };
    } catch (err) {
      // fall through to direct Gemini below
      if (!localGeminiKey()) {
        return {
          ok: false,
          tool,
          engine: 'unavailable',
          error: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - startedAt,
        };
      }
    }
  }

  try {
    const model = args.model || (kind === 'reason' ? 'gemini-2.5-pro' : 'gemini-2.5-pro');
    const system = kind === 'code' ? CODE_SYSTEM : kind === 'review' ? REVIEW_SYSTEM : args.system || '';
    const prompt =
      kind === 'code'
        ? `${args.prompt || ''}${args.language ? `\nPreferred language: ${args.language}.` : ''}${args.context ? `\n\nExisting context:\n${args.context}` : ''}`
        : kind === 'review'
          ? `${args.context ? `Focus: ${args.context}\n\n` : ''}\`\`\`\n${args.code || args.prompt || ''}\n\`\`\``
          : args.prompt || '';
    const { text, model: usedModel } = await directGemini(model, prompt, system, {
      temperature: kind === 'review' ? 0.1 : kind === 'code' ? 0.2 : 0.35,
      maxOutputTokens: args.maxOutputTokens,
    });
    return { ok: true, tool, engine: 'direct-gemini', text, model: usedModel, elapsedMs: Date.now() - startedAt };
  } catch (err) {
    return {
      ok: false,
      tool,
      engine: 'unavailable',
      error: err instanceof Error ? err.message : String(err),
      elapsedMs: Date.now() - startedAt,
    };
  }
}
