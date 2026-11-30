import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGeminiWebTurn } from './geminiWeb.js';

/**
 * Aegis ⇄ Render harness outbound relay connector.
 *
 * Render is a cloud box and can never reach this machine's browser. So Aegis opens an
 * outbound long-poll to the harness and executes relay jobs locally — most importantly
 * `gemini_web_chat`, which drives the user's real, signed-in Gemini Web tab through the
 * Ages Browser Companion extension (no Gemini API key).
 *
 *   Aegis  --GET  {harness}/aegis/relay/poll?client=…&wait=20000
 *   Aegis  --POST {harness}/aegis/relay/result  { jobId, result | error }
 *
 * The loop auto-reconnects with backoff and is safe to start on every boot.
 */

const DEFAULT_HARNESS_URL = 'https://aegis-mcp-harness.onrender.com';
const POLL_WAIT_MS = 20_000;
const RECONNECT_MS = 3_000;

let started = false;
let stopped = false;
let connected = false;
let lastPollAt: string | null = null;
let lastJobAt: string | null = null;
let lastError: string | null = null;
let jobsHandled = 0;

function harnessBase(): string {
  const raw =
    process.env.AEGIS_MCP_HARNESS_URL ||
    process.env.AEGIS_CLOUD_HARNESS_URL ||
    loadFromServersFile()?.url ||
    DEFAULT_HARNESS_URL;
  return raw.replace(/\/+$/, '').replace(/\/mcp$/, '');
}

/** Fall back to the stored AEGIS CLOUD HARNESS MCP entry so the token isn't duplicated. */
function loadFromServersFile(): { url: string; token: string } | null {
  try {
    const file = join(process.cwd(), 'data', 'mcp-servers.json');
    if (!existsSync(file)) return null;
    const list = JSON.parse(readFileSync(file, 'utf8')) as Array<{
      id?: string;
      url?: string;
      headers?: Record<string, string>;
    }>;
    const entry = list.find((s) => s.id === 'aegis-cloud-harness') || list.find((s) => /render|aegis-mcp-harness/i.test(s.url || ''));
    if (!entry?.url) return null;
    const auth = entry.headers?.Authorization || entry.headers?.authorization || '';
    const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    return { url: entry.url, token };
  } catch {
    return null;
  }
}

function harnessToken(): string {
  return (
    process.env.AEGIS_MCP_HARNESS_TOKEN ||
    process.env.MCP_AUTH_TOKEN ||
    loadFromServersFile()?.token ||
    ''
  ).trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function handleJob(job: {
  id: string;
  tool: string;
  args?: Record<string, unknown>;
}): Promise<{ result?: unknown; error?: string }> {
  const args = job.args || {};
  if (job.tool === 'gemini_web_chat') {
    const r = await runGeminiWebTurn({
      prompt: String(args.prompt || ''),
      model: args.model ? String(args.model) : undefined,
      thinking: args.thinking ? String(args.thinking) : undefined,
      threadId: args.threadId ? String(args.threadId) : 'cloud-gemini-web',
      newThread: Boolean(args.newThread),
      timeoutMs: Number(args.timeoutMs || 150_000),
    });
    if (!r.ok) return { error: r.error || 'Gemini Web turn failed.' };
    return {
      result: {
        text: r.text,
        model: r.model,
        threadUrl: r.threadUrl,
        conversationId: r.conversationId,
        warning: r.warning,
      },
    };
  }
  return { error: `Unknown relay tool "${job.tool}".` };
}

async function postResult(
  base: string,
  token: string,
  jobId: string,
  payload: { result?: unknown; error?: string },
): Promise<void> {
  try {
    await fetch(`${base}/aegis/relay/result`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jobId, ...payload }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    /* the harness will time the job out if the result never arrives */
  }
}

async function loop(): Promise<void> {
  const base = harnessBase();
  const token = harnessToken();
  const clientId = `aegis-${process.pid}`;
  let backoff = RECONNECT_MS;
  while (!stopped) {
    try {
      const res = await fetch(
        `${base}/aegis/relay/poll?client=${encodeURIComponent(clientId)}&wait=${POLL_WAIT_MS}`,
        {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(POLL_WAIT_MS + 8_000),
        },
      );
      if (!res.ok) {
        connected = false;
        lastError =
          res.status === 404
            ? 'Harness is reachable but the relay endpoint is not deployed yet (redeploy the Render service).'
            : `poll HTTP ${res.status}`;
        await sleep(backoff);
        backoff = Math.min(60_000, backoff * 2);
        continue;
      }
      connected = true;
      lastError = null;
      backoff = RECONNECT_MS;
      lastPollAt = new Date().toISOString();
      const data = (await res.json().catch(() => ({}))) as { job?: { id: string; tool: string; args?: Record<string, unknown> } };
      const job = data?.job;
      if (job) {
        lastJobAt = new Date().toISOString();
        const out = await handleJob(job).catch((err) => ({
          error: err instanceof Error ? err.message : String(err),
        }));
        await postResult(base, token, job.id, out);
        jobsHandled += 1;
      }
    } catch (err) {
      connected = false;
      lastError = err instanceof Error ? err.message : String(err);
      await sleep(backoff);
      backoff = Math.min(60_000, backoff * 2);
    }
  }
}

/** Start the connector loop (idempotent). */
export function startCloudRelay(): void {
  if (started) return;
  started = true;
  void loop();
}

export function cloudRelayStatus(): {
  running: boolean;
  connected: boolean;
  harnessUrl: string;
  hasToken: boolean;
  lastPollAt: string | null;
  lastJobAt: string | null;
  jobsHandled: number;
  lastError: string | null;
} {
  return {
    running: started,
    connected,
    harnessUrl: harnessBase(),
    hasToken: Boolean(harnessToken()),
    lastPollAt,
    lastJobAt,
    jobsHandled,
    lastError,
  };
}
