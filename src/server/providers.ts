import { execFile } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { getProviderById } from '../shared/providers.js';
import type { ModelDescriptor, ProviderConfig } from '../shared/types.js';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));

export interface OcrLineBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export async function runWinRtOcr(imageDataUrl?: string): Promise<{ text: string; width: number; height: number; lines: OcrLineBox[] }> {
  if (!imageDataUrl || process.env.VITEST || process.env.NODE_ENV === 'test' || process.platform !== 'win32') {
    return { text: '', width: 0, height: 0, lines: [] };
  }
  const candidates = [
    join(process.cwd(), 'scripts', 'winrt-ocr.ps1'),
    resolve(THIS_DIR, '..', '..', '..', 'scripts', 'winrt-ocr.ps1'),
    resolve(THIS_DIR, '..', '..', 'scripts', 'winrt-ocr.ps1'),
  ];
  const scriptPath = candidates.find((p) => existsSync(p));
  if (!scriptPath) return { text: '', width: 0, height: 0, lines: [] };

  const match = imageDataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return { text: '', width: 0, height: 0, lines: [] };
  const ext = match[1].includes('png') ? 'png' : 'jpg';
  const tmpFile = join(tmpdir(), `ages-ocr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`);
  try {
    writeFileSync(tmpFile, Buffer.from(match[2], 'base64'));
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', tmpFile],
      { timeout: 5000, windowsHide: true },
    );
    const parsed = JSON.parse(stdout.trim() || '{}') as {
      ok?: boolean;
      text?: string;
      width?: number;
      height?: number;
      lines?: OcrLineBox[];
    };
    return {
      text: parsed.text || '',
      width: parsed.width || 0,
      height: parsed.height || 0,
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
    };
  } catch {
    return { text: '', width: 0, height: 0, lines: [] };
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {}
  }
}

let cachedDotEnv: Record<string, string> | null = null;

export function loadWorkspaceEnv(): Record<string, string> {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return {};
  if (cachedDotEnv) return cachedDotEnv;
  const out: Record<string, string> = {};
  const envPath = join(process.cwd(), '.env');
  if (existsSync(envPath)) {
    try {
      const lines = readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.replace(/^\uFEFF/, '').trim();
        if (!line || line.startsWith('#')) continue;
        const idx = line.indexOf('=');
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
        if (k && v) out[k] = v;
      }
    } catch {}
  }
  cachedDotEnv = out;
  return out;
}

export function resolveEnvApiKey(providerId: string): string {
  const env = loadWorkspaceEnv();
  const get = (name: string) => process.env[name] || env[name] || '';
  const map: Record<string, string[]> = {
    openrouter: ['OPENROUTER_API_KEY'],
    groq: ['GROQ_API_KEY'],
    'nvidia-nim': ['NVIDIA_API_KEY'],
    nvidia: ['NVIDIA_API_KEY'],
    inception: ['INCEPTION_API_KEY'],
    mercury: ['INCEPTION_API_KEY'],
    vercel: ['VERCEL_AI_KEY'],
    'vercel-ai': ['VERCEL_AI_KEY'],
    huggingface: ['HF_TOKEN'],
    conduit: ['CONDUIT_API_KEY'],
    tokenharbor: ['TOKENHARBOR_API_KEY'],
    'microsoft-foundry': ['AZURE_FOUNDRY_API_KEY', 'AZURE_OPENAI_API_KEY', 'FOUNDRY_API_KEY'],
    foundry: ['AZURE_FOUNDRY_API_KEY', 'AZURE_OPENAI_API_KEY'],
  };
  for (const k of map[providerId.toLowerCase()] || []) {
    const val = get(k);
    if (val) return val;
  }
  return '';
}

export interface LiveModelsResult {
  providerId: string;
  live: boolean;
  models: ModelDescriptor[];
  error?: string;
}

export async function fetchProviderModels(
  providerId: string,
  apiKey?: string,
  customBaseUrl?: string,
): Promise<LiveModelsResult> {
  const def = getProviderById(providerId);
  if (!def) {
    return { providerId, live: false, models: [], error: `Unknown provider: ${providerId}` };
  }

  const baseUrl = (customBaseUrl || def.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      providerId,
      live: false,
      models: def.defaultModels,
      error: 'Enter a Base URL to fetch live models.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    if (def.protocol === 'ollama') {
      const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
      const data = (await res.json()) as { models?: Array<{ name: string; size?: number }> };
      const models: ModelDescriptor[] = (data.models ?? []).map((m) => ({
        id: m.name,
        name: m.name,
        vision: /vl|vision|llava|minicpm|gemma3/i.test(m.name),
        tools: true,
        free: true,
      }));
      return {
        providerId,
        live: true,
        models: models.length ? models : def.defaultModels,
      };
    }

    if (def.protocol === 'gemini') {
      if (!apiKey) {
        return { providerId, live: false, models: def.defaultModels, error: 'Add Gemini API key to load live models.' };
      }
      const res = await fetch(`${baseUrl}/models?key=${encodeURIComponent(apiKey)}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`Gemini returned HTTP ${res.status}`);
      const data = (await res.json()) as { models?: Array<{ name: string; displayName?: string }> };
      const models: ModelDescriptor[] = (data.models ?? [])
        .filter((m) => m.name.includes('gemini'))
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          return { id, name: m.displayName || id, vision: true, tools: true };
        });
      return { providerId, live: true, models: models.length ? models : def.defaultModels };
    }

    if (def.protocol === 'anthropic') {
      if (!apiKey && def.requiresKey) {
        return { providerId, live: false, models: def.defaultModels, error: 'Add Anthropic API key to load live models.' };
      }
      const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
      if (apiKey) headers['x-api-key'] = apiKey;
      const res = await fetch(`${baseUrl}/models`, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(`Anthropic returned HTTP ${res.status}`);
      const data = (await res.json()) as { data?: Array<{ id: string; display_name?: string }> };
      const models: ModelDescriptor[] = (data.data ?? []).map((m) => ({
        id: m.id,
        name: m.display_name || m.id,
        vision: true,
        tools: true,
      }));
      return { providerId, live: true, models: models.length ? models : def.defaultModels };
    }

    // OpenAI-compatible & keyless stealth routers
    const resolvedKey = apiKey?.trim() || resolveEnvApiKey(providerId);
    if (!resolvedKey && def.requiresKey) {
      return { providerId, live: false, models: def.defaultModels, error: `Add ${def.name} API key to load live models.` };
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (resolvedKey) {
      headers.Authorization = `Bearer ${resolvedKey}`;
      if (providerId === 'microsoft-foundry' || /azure\.com/i.test(baseUrl)) {
        headers['api-key'] = resolvedKey;
      }
    }
    const modelsEndpoint =
      providerId === 'microsoft-foundry' && /\/models$/i.test(baseUrl)
        ? baseUrl
        : `${baseUrl}${def.modelsPath || '/models'}`;
    const res = await fetch(modelsEndpoint, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`${def.name} returned HTTP ${res.status}`);
    const data = (await res.json()) as
      | { data?: Array<{ id: string; name?: string; context_length?: number }> }
      | Array<{ name?: string; id?: string; description?: string }>;
    const rawList = Array.isArray(data) ? data : (data.data ?? []);
    const models: ModelDescriptor[] = rawList
      .map((item) => {
        const id = String((item as { id?: string; name?: string }).id || (item as { name?: string }).name || '');
        const label = String((item as { name?: string; description?: string }).name || id);
        return {
          id,
          name: label,
          vision: /vision|vl|omni|gemini|gpt-4|gpt-5|claude|pixtral|llama-4|deepseek-v4|mimo|kimi-k3|openai/i.test(id),
          tools: true,
          free: /:free|free|stealth/i.test(id) || !def.requiresKey,
          contextLength: (item as { context_length?: number }).context_length,
        };
      })
      .filter((m) => Boolean(m.id))
      .slice(0, 150);

    return {
      providerId,
      live: true,
      models: models.length ? models : def.defaultModels,
    };
  } catch (err) {
    return {
      providerId,
      live: false,
      models: def.defaultModels,
      error: err instanceof Error ? err.message : 'Failed to connect to provider',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface ChatTurnInput {
  config: ProviderConfig;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageDataUrl?: string }>;
  jsonMode?: boolean;
  /** Override the default request timeout (long generations such as full-site builds). */
  timeoutMs?: number;
  /** Ask the provider for a larger completion budget. */
  maxTokens?: number;
}

export async function runProviderCompletion(
  input: ChatTurnInput,
): Promise<{ text: string; live: boolean; model: string; error?: string }> {
  const def = getProviderById(input.config.providerId);
  const model = input.config.selectedModel || def?.defaultModels[0]?.id || 'default';
  if (!def) {
    return { text: 'Provider not configured.', live: false, model };
  }
  const baseUrl = (input.config.baseUrl || def.baseUrl || '').replace(/\/+$/, '');
  const apiKey = input.config.apiKey?.trim() || resolveEnvApiKey(input.config.providerId);

  if (!baseUrl || (def.requiresKey && !apiKey && !input.config.keylessMode)) {
    return {
      text: '',
      live: false,
      model,
    };
  }

  const isLocalProvider = def.protocol === 'ollama' || /127\.0\.0\.1|localhost/i.test(baseUrl);
  const requestTimeoutMs = input.timeoutMs ?? (isLocalProvider ? 120_000 : 25_000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);

  try {
    if (def.protocol === 'ollama') {
      const ollamaMessages = [
        { role: 'system', content: input.systemPrompt },
        ...input.messages.map((m) => ({
          role: m.role,
          content: m.content,
          ...(m.imageDataUrl ? { images: [m.imageDataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')] } : {}),
        })),
      ];
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: ollamaMessages, stream: false, keep_alive: '30m', think: false, ...(input.jsonMode ? { format: 'json' } : {}) }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const json = (await res.json()) as { message?: { content?: string; thinking?: string } };
      const text = (json.message?.content || json.message?.thinking || '').trim();
      return {
        text,
        live: Boolean(text),
        model,
        ...(text ? {} : { error: 'Local model returned an empty response' }),
      };
    }

    if (def.protocol === 'gemini') {
      const contents = input.messages.map((m) => {
        const parts: Array<Record<string, unknown>> = [{ text: m.content }];
        if (m.imageDataUrl) {
          const match = m.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
          if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
        }
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      });
      const res = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: input.systemPrompt }] },
          contents,
          ...(input.jsonMode ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      return { text, live: true, model };
    }

    if (def.protocol === 'anthropic') {
      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          ...(apiKey ? { 'x-api-key': apiKey } : {}),
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          system: input.systemPrompt,
          messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      return { text: json.content?.map((c) => c.text ?? '').join('') ?? '', live: true, model };
    }

    // OpenAI-compatible
    const messages = [
      { role: 'system', content: input.systemPrompt },
      ...input.messages.map((m) => {
        if (m.imageDataUrl) {
          return {
            role: m.role,
            content: [
              { type: 'text', text: m.content },
              { type: 'image_url', image_url: { url: m.imageDataUrl } },
            ],
          };
        }
        return { role: m.role, content: m.content };
      }),
    ];

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const isFoundry = input.config.providerId === 'microsoft-foundry' || /azure\.com/i.test(baseUrl);
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      if (isFoundry) headers['api-key'] = apiKey;
    }

    // Normalize Microsoft Foundry / Azure OpenAI chat completion URLs seamlessly
    let completionUrl = `${baseUrl}/chat/completions`;
    if (isFoundry) {
      if (/\/chat\/completions/i.test(baseUrl)) {
        completionUrl = baseUrl;
      } else if (/\.openai\.azure\.com$/i.test(baseUrl) || /\.cognitiveservices\.azure\.com$/i.test(baseUrl)) {
        completionUrl = `${baseUrl}/openai/deployments/${encodeURIComponent(model)}/chat/completions?api-version=2025-04-01-preview`;
      } else if (/\/models$/i.test(baseUrl)) {
        completionUrl = `${baseUrl}/chat/completions?api-version=2024-05-01-preview`;
      }
    }

    const res = await fetch(completionUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
        ...(input.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`${def.name} HTTP ${res.status}`);
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };
    const msg = json.choices?.[0]?.message;
    const text = (msg?.content || msg?.reasoning_content || '').trim();
    return { text, live: Boolean(text), model };
  } catch (err) {
    // Fast automatic fallback to Groq if primary remote model times out or errors during normal chat
    const groqKey = resolveEnvApiKey('groq');
    if (
      input.config.providerId !== 'groq' &&
      groqKey &&
      !input.messages.some((m) => Boolean(m.imageDataUrl)) &&
      !process.env.VITEST &&
      process.env.NODE_ENV !== 'test'
    ) {
      try {
        const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            messages: [
              { role: 'system', content: input.systemPrompt },
              ...input.messages.map((m) => ({ role: m.role, content: m.content })),
            ],
            ...(input.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: AbortSignal.timeout(Math.min(input.timeoutMs ?? 18_000, 90_000)),
        });
        if (gRes.ok) {
          const gj = (await gRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const gt = (gj.choices?.[0]?.message?.content || '').trim();
          if (gt) return { text: gt, live: true, model: 'groq/llama-3.3-70b-versatile' };
        }
      } catch {}
    }
    return {
      text: '',
      live: false,
      model,
      error: err instanceof Error ? err.message : 'Request timed out or failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Streams real-time text deltas from OpenAI-compatible providers (Groq, NVIDIA NIM, OpenRouter, etc.)
 * or Ollama, falling back seamlessly to `runProviderCompletion` for non-streaming protocols.
 */
export async function streamProviderCompletion(
  input: ChatTurnInput,
  onDelta: (delta: string, accumulated: string) => void,
): Promise<{ text: string; live: boolean; model: string; error?: string }> {
  const def = getProviderById(input.config.providerId);
  const model = input.config.selectedModel || def?.defaultModels[0]?.id || 'default';
  if (!def) return { text: 'Provider not configured.', live: false, model };

  const baseUrl = (input.config.baseUrl || def.baseUrl || '').replace(/\/+$/, '');
  const apiKey = input.config.apiKey?.trim() || resolveEnvApiKey(input.config.providerId);
  if (!baseUrl || (def.requiresKey && !apiKey && !input.config.keylessMode)) {
    return { text: '', live: false, model };
  }

  if (def.protocol !== 'openai') {
    const res = await runProviderCompletion(input);
    if (res.text) onDelta(res.text, res.text);
    return res;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 35_000);
  // Hoisted so a mid-stream abort can still return the tokens received so far.
  let acc = '';
  try {
    const messages = [
      { role: 'system', content: input.systemPrompt },
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ];
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const isFoundry = input.config.providerId === 'microsoft-foundry' || /azure\.com/i.test(baseUrl);
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      if (isFoundry) headers['api-key'] = apiKey;
    }
    const completionUrl = isFoundry && /\/chat\/completions/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
    const res = await fetch(completionUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(input.maxTokens ? { max_tokens: input.maxTokens } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const fb = await runProviderCompletion(input);
      if (fb.text) onDelta(fb.text, fb.text);
      return fb;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split(/\r?\n/);
      sseBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') break;
        try {
          const j = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
          const d = j.choices?.[0]?.delta?.content;
          if (d) {
            acc += d;
            onDelta(d, acc);
          }
        } catch {}
      }
    }

    // Some OpenAI-compatible routers ignore `stream: true` and answer with a single JSON
    // body, which leaves no deltas. Fall back to the non-streaming path instead of
    // silently returning an empty completion (this previously broke full-site builds).
    if (!acc.trim()) {
      const fb = await runProviderCompletion(input);
      if (fb.text) onDelta(fb.text, fb.text);
      return fb;
    }
    return { text: acc.trim(), live: true, model };
  } catch (err) {
    // Aborted mid-stream: keep whatever tokens were already received.
    if (acc.trim()) {
      onDelta(acc, acc);
      return { text: acc.trim(), live: true, model, error: err instanceof Error ? err.message : 'Stream interrupted' };
    }
    const fb = await runProviderCompletion(input);
    if (fb.text) onDelta(fb.text, fb.text);
    return fb.live ? fb : { text: '', live: false, model, error: err instanceof Error ? err.message : 'Stream failed' };
  } finally {
    clearTimeout(timeout);
  }
}

export interface AgentToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Selects the highest-relevance subset of tools for a user query so the LLM stays sharp,
 * fast, and accurate instead of drowning in 130+ raw schemas on every turn.
 */
export function selectRelevantTools(
  allTools: AgentToolSpec[],
  query: string,
  mode: 'workspace' | 'bot' = 'workspace',
): AgentToolSpec[] {
  const q = query.toLowerCase();
  const coreNames = new Set([
    'web_search',
    'web_fetch',
    'memory_recall_hybrid',
    'memory_store',
    'desktop_capture_screen',
    'desktop_list_windows',
    'desktop_launch_app',
    'browser_open',
    'browser_snapshot',
    'opencode_run',
    'fs_read',
    'fs_search',
    'shell_run_guarded',
    'studio_whiteboard_diagram',
    'studio_create_document',
  ]);
  if (mode === 'bot') {
    coreNames.add('bot_create');
    coreNames.add('bot_dispatch_task');
    coreNames.add('desktop_snapshot');
    coreNames.add('browser_click');
  }

  const wantedPrefixes: string[] = [];
  if (/\b(browse|browser|website|url|http|click|tab|web|google|youtube|github|login|page|scrape)\b/.test(q)) {
    wantedPrefixes.push('browser_', 'web_');
  }
  if (/\b(screen|desktop|window|app|open|launch|minimize|maximize|snap|volume|brightness|hotkey|click|type|pc|windows|spotify|explorer)\b/.test(q)) {
    wantedPrefixes.push('desktop_', 'win32_', 'device_', 'workspace_');
  }
  if (/\b(code|bug|fix|refactor|repo|file|typescript|python|react|build|test|git|opencode|script|function|error|compile)\b/.test(q)) {
    wantedPrefixes.push('opencode_', 'fs_', 'shell_', 'git_', 'hex_', 'cloud_', 'gemini_web_');
  }
  if (/\b(architecture|plan|planning|design|research|analy[sz]e|deep|strategy|compare|reason|review|audit)\b/.test(q)) {
    wantedPrefixes.push('cloud_', 'web_', 'gemini_web_');
  }
  if (/\b(memory|remember|recall|graph|vault|transcript|history|hex|rewrite|dictat)\b/.test(q)) {
    wantedPrefixes.push('memory_', 'hex_', 'transcript_');
  }
  if (/\b(whiteboard|diagram|chart|motion|video|sheet|doc|pdf|docx|pptx|slide|project|meeting)\b/.test(q)) {
    wantedPrefixes.push('studio_');
  }
  if (/\b(gmail|mail|email|drive|calendar|workspace|gws|oauth)\b/.test(q)) {
    wantedPrefixes.push('gws_');
  }
  if (/\b(vm|cloud|azure|linux|sandbox|docker|server|bot|agent|task|schedule)\b/.test(q)) {
    wantedPrefixes.push('azure_', 'bot_', 'harness_');
  }
  if (/\b(protein|pdb|alphafold|esm|paper|arxiv|pubmed|disease|bio|science|molecule)\b/.test(q)) {
    wantedPrefixes.push('science_');
  }

  const picked: AgentToolSpec[] = [];
  const seen = new Set<string>();
  for (const t of allTools) {
    const matchCore = coreNames.has(t.name);
    const matchPrefix = wantedPrefixes.some((p) => t.name.startsWith(p));
    if ((matchCore || matchPrefix) && !seen.has(t.name)) {
      seen.add(t.name);
      picked.push(t);
    }
    if (picked.length >= 38) break;
  }
  return picked.length > 0 ? picked : allTools.slice(0, 28);
}

/**
 * Multi-step tool-calling agent loop boosting Workspace & Aegis Bot intelligence across ALL providers
 * using clean JSON tool-call dispatch (`[TOOL_CALL]{"tool":"...","args":{...}}[/TOOL_CALL]`).
 */
export async function runProviderToolAgent(params: {
  config: ProviderConfig;
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; imageDataUrl?: string }>;
  tools: AgentToolSpec[];
  onExecuteTool: (tool: string, args: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  maxSteps?: number;
}): Promise<{
  text: string;
  live: boolean;
  model: string;
  toolSteps: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; summary: string; raw?: unknown }>;
  error?: string;
}> {
  const maxSteps = Math.max(1, Math.min(6, params.maxSteps ?? 4));
  const toolCatalogBlock = params.tools
    .map((t) => `- ${t.name}(${JSON.stringify(t.parameters)}): ${t.description}`)
    .join('\n');

  const sysWithTools = `${params.systemPrompt}

=== ACTIVE TOOLS AVAILABLE TO YOU ===
You HAVE direct execution access to ALL tools below right now. NEVER claim you cannot perform web search, open apps, inspect windows/screens, control desktop/browser/VM, run OpenCode coding tasks, create/update files/documents/whiteboards, or assign background bots.
To invoke a tool, output ONLY a tool call block:
[TOOL_CALL]{"tool":"exact_tool_name","args":{...}}[/TOOL_CALL]
You will immediately receive [TOOL_RESULT]...[/TOOL_RESULT] and can chain multiple tool calls cleanly, then write your crisp final answer once done.
If you do NOT need any tool (e.g. conceptual question, greeting, explanation), answer directly without outputting [TOOL_CALL].

Tools:
${toolCatalogBlock}`;

  const conv: Array<{ role: 'user' | 'assistant'; content: string; imageDataUrl?: string }> = [...params.messages];
  const toolSteps: Array<{ tool: string; args: Record<string, unknown>; ok: boolean; summary: string; raw?: unknown }> = [];
  let lastModel = params.config.selectedModel || 'auto';
  let lastError: string | undefined;

  for (let step = 0; step < maxSteps; step++) {
    const res = await runProviderCompletion({
      config: params.config,
      systemPrompt: sysWithTools,
      messages: conv,
    });
    lastModel = res.model;
    lastError = res.error;
    if (!res.live || !res.text.trim()) {
      return { text: '', live: false, model: lastModel, toolSteps, error: lastError };
    }
    const rawText = cleanModelOutput(res.text);
    const match = rawText.match(/\[TOOL_CALL\]([\s\S]*?)\[\/TOOL_CALL\]/i);
    if (!match) {
      return { text: rawText, live: true, model: lastModel, toolSteps };
    }
    let parsed: { tool?: string; args?: Record<string, unknown> } | null = null;
    try {
      const jsonBody = match[1].trim().replace(/,\s*([}\]])/g, '$1');
      parsed = JSON.parse(jsonBody) as { tool?: string; args?: Record<string, unknown> };
    } catch {
      const extracted = extractJsonString(match[1]);
      if (extracted) {
        try {
          parsed = JSON.parse(extracted) as { tool?: string; args?: Record<string, unknown> };
        } catch {}
      }
    }
    const toolName = String(parsed?.tool || '').trim();
    const args = parsed?.args && typeof parsed.args === 'object' ? parsed.args : {};
    if (!toolName) {
      return { text: rawText.replace(match[0], '').trim() || rawText, live: true, model: lastModel, toolSteps };
    }
    const execRes = await params.onExecuteTool(toolName, args).catch((e) => ({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      result: undefined,
    }));
    // Truncate huge base64 strings before feeding back into LLM context while keeping raw image on toolSteps
    const sanitizedForLlm = JSON.stringify(
      execRes.ok ? execRes.result ?? { ok: true } : { ok: false, error: execRes.error },
      (k, v) => (typeof v === 'string' && v.startsWith('data:image/') && v.length > 200 ? `[image:${v.length}chars]` : v),
    );
    toolSteps.push({
      tool: toolName,
      args,
      ok: execRes.ok,
      summary: sanitizedForLlm.slice(0, 260),
      raw: execRes.result,
    });
    conv.push({ role: 'assistant', content: rawText });
    conv.push({
      role: 'user',
      content: execRes.ok
        ? `[TOOL_RESULT tool="${toolName}" ok=true]\n${sanitizedForLlm.slice(0, 3400)}\n[/TOOL_RESULT]\nContinue with the next [TOOL_CALL] if needed, or write your concise final answer grounded in this result.`
        : `[TOOL_RESULT tool="${toolName}" ok=false]\n${sanitizedForLlm.slice(0, 1200)}\n[/TOOL_RESULT]\nThat tool call returned an error. Adjust arguments, try a valid alternative tool from the list, or clearly explain what happened.`,
    });
  }

  const finalRes = await runProviderCompletion({
    config: params.config,
    systemPrompt: params.systemPrompt,
    messages: conv,
  });
  return {
    text: cleanModelOutput(finalRes.text || '').replace(/\[TOOL_CALL\][\s\S]*?\[\/TOOL_CALL\]/gi, '').trim(),
    live: finalRes.live,
    model: finalRes.model || lastModel,
    toolSteps,
    error: finalRes.error,
  };
}

function cleanModelOutput(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

export function extractJsonString(raw: string): string | null {
  const cleaned = cleanModelOutput(raw)
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    JSON.parse(cleaned);
    return cleaned;
  } catch {}
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const slice = cleaned.slice(first, last + 1);
    try {
      JSON.parse(slice);
      return slice;
    } catch {}
  }
  return null;
}

let runtimeProviderKeyMap: Record<string, string> = {};

/** Syncs user-saved provider API keys from SQLite settings so Vision, 2D/3D & Tool Router always use live keys. */
export function syncRuntimeProviderKeys(providers: Record<string, { apiKey?: string }> | undefined): void {
  if (!providers) return;
  const next: Record<string, string> = {};
  for (const [id, cfg] of Object.entries(providers)) {
    const k = cfg?.apiKey?.trim();
    if (k) next[id] = k;
  }
  runtimeProviderKeyMap = next;
}

export function resolveRuntimeApiKey(providerId: string): string {
  const aliases =
    providerId === 'nvidia' || providerId === 'nvidia-nim'
      ? ['nvidia-nim', 'nvidia']
      : [providerId];
  for (const id of aliases) {
    if (runtimeProviderKeyMap[id]) return runtimeProviderKeyMap[id];
  }
  for (const id of aliases) {
    const envVal = resolveEnvApiKey(id);
    if (envVal) return envVal;
  }
  return '';
}

/**
 * Multi-provider Cloud Vision + Structured JSON Engine.
 * Reads live keys from BOTH SQLite settings (syncRuntimeProviderKeys) and .env.
 * Live-verified Vision order:
 * 1) NVIDIA NIM Nemotron 3 Nano Omni 30B (~3.1s HTTP 200 native vision)
 * 2) NVIDIA NIM Nemotron 3.5 Super VL 120B (~6.5s HTTP 200 native vision)
 * 3) OpenRouter Free Vision (openrouter/free, HTTP 200 native vision)
 */
export async function runCloudVisionOrJson(params: {
  systemPrompt: string;
  userPrompt: string;
  imageDataUrl?: string;
  jsonMode?: boolean;
  preferredApiKey?: string;
  allowTextFallbackOnImage?: boolean;
  preferLocalQwen?: boolean;
  localQwenModel?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; live: boolean; model: string; provider: string; aborted?: boolean; sawImage?: boolean }> {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return { text: '', live: false, model: 'test', provider: 'test', sawImage: false };
  }
  if (params.signal?.aborted) {
    return { text: '', live: false, model: 'aborted', provider: 'aborted', aborted: true, sawImage: false };
  }
  const groqKey = resolveRuntimeApiKey('groq');
  const openRouterKey = resolveRuntimeApiKey('openrouter');
  const nvidiaKey = resolveRuntimeApiKey('nvidia-nim');
  const tokenHarborKey = resolveRuntimeApiKey('tokenharbor');
  const inceptionKey = resolveRuntimeApiKey('inception');

  const tryOpenAiCompatible = async (
    provider: string,
    url: string,
    apiKey: string,
    model: string,
    includeImage: boolean,
    extraBody?: Record<string, unknown>,
    useJsonResponseFormat = true,
  ): Promise<{ text: string; live: boolean; model: string; provider: string; sawImage: boolean } | null> => {
    if (!apiKey || params.signal?.aborted) return null;
    try {
      const userContent =
        includeImage && params.imageDataUrl
          ? [
              { type: 'text', text: params.userPrompt },
              { type: 'image_url', image_url: { url: params.imageDataUrl } },
            ]
          : params.userPrompt;

      const timeoutSig = AbortSignal.timeout(includeImage ? 22000 : 20000);
      const combinedSignal = params.signal
        ? typeof AbortSignal.any === 'function'
          ? AbortSignal.any([params.signal, timeoutSig])
          : params.signal
        : timeoutSig;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: userContent },
          ],
          max_tokens: 3200,
          ...(params.jsonMode && useJsonResponseFormat ? { response_format: { type: 'json_object' } } : {}),
          ...(extraBody || {}),
        }),
        signal: combinedSignal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      };
      const msg = json.choices?.[0]?.message;
      const rawContent = cleanModelOutput(msg?.content || '');
      if (params.jsonMode) {
        const validJson = extractJsonString(rawContent) || extractJsonString(msg?.reasoning_content || '');
        if (!validJson) return null;
        return { text: validJson, live: true, model, provider, sawImage: Boolean(includeImage && params.imageDataUrl) };
      }
      const text = rawContent || cleanModelOutput(msg?.reasoning_content || '');
      if (!text) return null;
      return { text, live: true, model, provider, sawImage: Boolean(includeImage && params.imageDataUrl) };
    } catch {
      return null;
    }
  };

  const tryLocalOllamaQwen = async (): Promise<{
    text: string;
    live: boolean;
    model: string;
    provider: string;
    sawImage: boolean;
  } | null> => {
    if (params.signal?.aborted) return null;
    const modelName = params.localQwenModel || 'aegis-local:0.8b';
    try {
      const timeoutSig = AbortSignal.timeout(18000);
      const combinedSignal = params.signal
        ? typeof AbortSignal.any === 'function'
          ? AbortSignal.any([params.signal, timeoutSig])
          : params.signal
        : timeoutSig;
      const res = await fetch('http://127.0.0.1:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          stream: false,
          think: false,
          ...(params.jsonMode ? { format: 'json' } : {}),
          options: { temperature: 0.25, num_predict: 2600 },
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
        signal: combinedSignal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { message?: { content?: string } };
      const rawContent = cleanModelOutput(json.message?.content || '');
      if (!rawContent) return null;
      if (params.jsonMode) {
        const validJson = extractJsonString(rawContent);
        if (!validJson) return null;
        return { text: validJson, live: true, model: modelName, provider: 'ollama', sawImage: false };
      }
      return { text: rawContent, live: true, model: modelName, provider: 'ollama', sawImage: false };
    } catch {
      return null;
    }
  };

  if (params.preferLocalQwen && (!params.imageDataUrl || params.allowTextFallbackOnImage)) {
    const localFirst = await tryLocalOllamaQwen();
    if (localFirst) return localFirst;
  }

  if (params.imageDataUrl) {
    // 1. NVIDIA NIM Nemotron 3.5 Super VL 120B (strongest spatial/3D/diagram vision model)
    const nvSuperVl = await tryOpenAiCompatible(
      'nvidia-nim',
      'https://integrate.api.nvidia.com/v1/chat/completions',
      nvidiaKey,
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      true,
      { chat_template_kwargs: { enable_thinking: false } },
      false,
    );
    if (nvSuperVl) return nvSuperVl;

    // 2. OpenRouter Qwen 2.5 VL 72B Free (best free vision + structured JSON model in catalog)
    const orQwenVl = await tryOpenAiCompatible(
      'openrouter',
      'https://openrouter.ai/api/v1/chat/completions',
      openRouterKey,
      'qwen/qwen2.5-vl-72b-instruct:free',
      true,
      undefined,
      false,
    );
    if (orQwenVl) return orQwenVl;

    // 3. TokenHarbor DeepSeek V4.1 Flash Free (fast multimodal vision + JSON)
    const thDeepSeek = await tryOpenAiCompatible(
      'tokenharbor',
      'https://tokenharbor.ai/v1/chat/completions',
      tokenHarborKey,
      'deepseek-v4.1-flash:free',
      true,
    );
    if (thDeepSeek) return thDeepSeek;

    // 4. NVIDIA NIM Nemotron 3 Nano Omni 30B (fast fallback)
    const nvOmni = await tryOpenAiCompatible(
      'nvidia-nim',
      'https://integrate.api.nvidia.com/v1/chat/completions',
      nvidiaKey,
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      true,
      { chat_template_kwargs: { enable_thinking: false } },
      false,
    );
    if (nvOmni) return nvOmni;

    // 5. OpenRouter Auto Free Vision & TokenHarbor MiMo backup
    const orFreeVision = await tryOpenAiCompatible(
      'openrouter',
      'https://openrouter.ai/api/v1/chat/completions',
      openRouterKey,
      'openrouter/free',
      true,
      undefined,
      false,
    );
    if (orFreeVision) return orFreeVision;

    const thMimo = await tryOpenAiCompatible(
      'tokenharbor',
      'https://tokenharbor.ai/v1/chat/completions',
      tokenHarborKey,
      'mimo-v2.6-flash:free',
      true,
    );
    if (thMimo) return thMimo;

    // CRITICAL ANTI-HALLUCINATION GUARD: never fall through to a blind text-only LLM unless OCR fallback is opted in!
    if (!params.allowTextFallbackOnImage) {
      return { text: '', live: false, model: 'vision-unavailable', provider: 'none', sawImage: false };
    }
  }

  const nvUltra = await tryOpenAiCompatible(
    'nvidia-nim',
    'https://integrate.api.nvidia.com/v1/chat/completions',
    nvidiaKey,
    'nvidia/nemotron-3-ultra-550b-a55b',
    false,
    { chat_template_kwargs: { enable_thinking: false } },
    false,
  );
  if (nvUltra) return nvUltra;

  const mercury = await tryOpenAiCompatible(
    'inception',
    'https://api.inceptionlabs.ai/v1/chat/completions',
    inceptionKey,
    'mercury-3',
    false,
    undefined,
    false,
  );
  if (mercury) return mercury;

  const nvText = await tryOpenAiCompatible(
    'nvidia-nim',
    'https://integrate.api.nvidia.com/v1/chat/completions',
    nvidiaKey,
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    false,
    { chat_template_kwargs: { enable_thinking: false } },
    false,
  );
  if (nvText) return nvText;

  const orText = await tryOpenAiCompatible(
    'openrouter',
    'https://openrouter.ai/api/v1/chat/completions',
    openRouterKey,
    'openrouter/free',
    false,
    undefined,
    false,
  );
  if (orText) return orText;

  const thText = await tryOpenAiCompatible(
    'tokenharbor',
    'https://tokenharbor.ai/v1/chat/completions',
    tokenHarborKey,
    'deepseek-v4.1-flash:free',
    false,
  );
  if (thText) return thText;

  const groqText = await tryOpenAiCompatible(
    'groq',
    'https://api.groq.com/openai/v1/chat/completions',
    groqKey,
    'llama-3.3-70b-versatile',
    false,
  );
  if (groqText) return groqText;

  const localFallback = await tryLocalOllamaQwen();
  if (localFallback) return localFallback;

  return { text: '', live: false, model: 'offline', provider: 'none', sawImage: false };
}

const STRICT_CLOUD_3D_CONSTRAINTS = `Mandatory Spatial, Size & Leveling Constraints for Every 3D Part:
1. "level": 1 (primary chassis/spine), 2 (attached wings/stages/walls), or 3 (internal/fine details like fans, nozzles, chip, rungs).
2. "parentId": null for level 1, or the exact parent part id it attaches to.
3. "size": { "width": number, "height": number, "length": number } in world units (strictly bounded within [-4, 4]).
4. "correlatesWith": ID of the parent/neighbor part whose dimensions bound this part.
5. "sizeJustification": Explicit geometric justification proving why this part is smaller/larger than its correlated parent (e.g., "Fan radius 0.32 fits strictly inside nacelle radius 0.42").
6. "position": [x, y, z] exact attachment coordinate (never floating disconnected).
7. "rotation": [rx, ry, rz], "scale": [sx, sy, sz], "geometryData", "animation": { "type": "spin_x"|"spin_y"|"spin_z"|"pulse"|"float"|"flow_curve", "speed": number }, and "description".
Supported shapes: helix_ribbon, base_pair_rungs, coiled_coil, beta_sheet_arrow, nurbs_ribbon, curve_extra, fuselage_cone, canopy_capsule, wing_swept, stabilizer_fin, torus_nozzle, radial_array, lathe_cutaway, flow_stream, sculpted_organic, cylinder, cone, torus, sphere, capsule, rounded_box.
Return ONLY valid JSON.`;

/**
 * Direct Flagship Cloud 3D Router:
 * Routes 3D generation directly to NVIDIA Nemotron (Ultra 550B / Super VL 120B),
 * Gemini 2.5 Flash, or DeepSeek V4.1 Flash when API keys are available,
 * enforcing strict spatial/size/leveling constraints without a 0.8B local Qwen bottleneck.
 */
export async function runFlagshipCloud3D(params: {
  systemPrompt: string;
  userPrompt: string;
  imageDataUrl?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; live: boolean; model: string; provider: string; aborted?: boolean } | null> {
  if (params.signal?.aborted) {
    return { text: '', live: false, model: 'aborted', provider: 'aborted', aborted: true };
  }

  const nvidiaKey = resolveRuntimeApiKey('nvidia-nim');
  const geminiKey = resolveRuntimeApiKey('gemini');
  const tokenHarborKey = resolveRuntimeApiKey('tokenharbor');
  if (!nvidiaKey && !geminiKey && !tokenHarborKey) return null;

  const constrainedSystemPrompt = `${params.systemPrompt}\n\n${STRICT_CLOUD_3D_CONSTRAINTS}`;

  const makeSignal = (ms: number): AbortSignal => {
    const timeoutSig = AbortSignal.timeout(ms);
    return params.signal
      ? typeof AbortSignal.any === 'function'
        ? AbortSignal.any([params.signal, timeoutSig])
        : params.signal
      : timeoutSig;
  };

  const tryOpenAi3D = async (
    provider: string,
    url: string,
    apiKey: string,
    model: string,
    includeImage: boolean,
    extraBody?: Record<string, unknown>,
  ): Promise<{ text: string; live: boolean; model: string; provider: string } | null> => {
    if (!apiKey || params.signal?.aborted) return null;
    try {
      const userContent =
        includeImage && params.imageDataUrl
          ? [
              { type: 'text', text: params.userPrompt },
              { type: 'image_url', image_url: { url: params.imageDataUrl } },
            ]
          : params.userPrompt;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: constrainedSystemPrompt },
            { role: 'user', content: userContent },
          ],
          max_tokens: 4096,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          ...(extraBody || {}),
        }),
        signal: makeSignal(30000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      };
      const msg = json.choices?.[0]?.message;
      const valid =
        extractJsonString(cleanModelOutput(msg?.content || '')) ||
        extractJsonString(msg?.reasoning_content || '');
      if (!valid) return null;
      return { text: valid, live: true, model, provider };
    } catch {
      return null;
    }
  };

  // 1. NVIDIA NIM Flagship (Super VL 120B for image+3D, Ultra 550B for text-to-3D)
  if (nvidiaKey) {
    const nvModel = params.imageDataUrl
      ? 'nvidia/nemotron-3.5-super-vl-120b-a12b'
      : 'nvidia/nemotron-3-ultra-550b-a55b';
    const nvRes = await tryOpenAi3D(
      'nvidia-nim',
      'https://integrate.api.nvidia.com/v1/chat/completions',
      nvidiaKey,
      nvModel,
      Boolean(params.imageDataUrl),
      { chat_template_kwargs: { enable_thinking: false } },
    );
    if (nvRes) return nvRes;
  }

  // 2. Google Gemini 2.5 Flash (native multimodal + strict JSON mime type)
  if (geminiKey && !params.signal?.aborted) {
    try {
      const parts: Array<Record<string, unknown>> = [{ text: params.userPrompt }];
      if (params.imageDataUrl) {
        const match = params.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (match) parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
      }
      const model = 'gemini-2.5-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: constrainedSystemPrompt }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
          }),
          signal: makeSignal(30000),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const raw = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
        const valid = extractJsonString(cleanModelOutput(raw));
        if (valid) return { text: valid, live: true, model, provider: 'gemini' };
      }
    } catch {}
  }

  // 3. TokenHarbor DeepSeek V4.1 Flash
  if (tokenHarborKey) {
    const dsRes = await tryOpenAi3D(
      'tokenharbor',
      'https://tokenharbor.ai/v1/chat/completions',
      tokenHarborKey,
      'deepseek-v4.1-flash:free',
      Boolean(params.imageDataUrl),
    );
    if (dsRes) return dsRes;
  }

  return null;
}

/**
 * 3D Generation Router:
 * 1) Prefers Flagship Cloud 3D models (NVIDIA Nemotron 550B/120B VL, Gemini 2.5, DeepSeek V4.1) directly
 *    with strict spatial/size/leveling constraints when cloud keys are available.
 * 2) Falls back to Local Qwen (`aegis-local:0.8b`) + generic cloud vision/JSON fallback when offline.
 */
export async function runNemotronToQwen3D(params: {
  userRequest: string;
  ocrBlock?: string;
  imageDataUrl?: string;
  qwenSystemPrompt: string;
  qwenModel?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; live: boolean; model: string; provider: string; aborted?: boolean; promptUsed?: string }> {
  const baseUserPrompt = `${params.userRequest}${params.ocrBlock || ''}`;

  // Stage 1 (Preferred): Flagship Cloud 3D direct routing (NVIDIA / Gemini / DeepSeek V4.1)
  const cloudDirect = await runFlagshipCloud3D({
    systemPrompt: params.qwenSystemPrompt,
    userPrompt: baseUserPrompt,
    imageDataUrl: params.imageDataUrl,
    signal: params.signal,
  });
  if (cloudDirect?.aborted) {
    return { text: '', live: false, model: 'aborted', provider: 'aborted', aborted: true };
  }
  if (cloudDirect?.live && cloudDirect.text) {
    return {
      text: cloudDirect.text,
      live: true,
      model: cloudDirect.model,
      provider: cloudDirect.provider,
      promptUsed: baseUserPrompt,
    };
  }

  const nvidiaKey = resolveRuntimeApiKey('nvidia-nim');
  const qwenModel = params.qwenModel || 'aegis-local:0.8b';

  let synthesizedSystemPrompt = params.qwenSystemPrompt;
  let synthesizedUserPrompt = baseUserPrompt;
  let plannerModel = 'direct-prompt';

  if (nvidiaKey && !params.signal?.aborted) {
    const planner = await runCloudVisionOrJson({
      systemPrompt: `You are NVIDIA Nemotron (550B), the Visual Spatial & Proportion Architect for a Three.js 3D Drawing Engine.
Inspect the user's request, any attached image/screenshot, and OCR text.
Generate BOTH a tailored "systemPrompt" and a strict spatially-constrained "userPrompt" for Qwen to draw.
Every part MUST obey these mandatory JSON fields & geometric constraints:
1. "level": 1 (primary chassis/spine), 2 (attached wings/stages/walls), or 3 (internal/fine details like fans, nozzles, chip, rungs).
2. "parentId": null for level 1, or the exact parent part id it attaches to.
3. "size": { "width": number, "height": number, "length": number } in world units (within [-4, 4]).
4. "correlatesWith": ID of the parent/neighbor part whose dimensions bound this part.
5. "sizeJustification": Explicit geometric justification proving why this part is smaller/larger than its correlated parent (e.g., "Fan radius 0.32 fits strictly inside nacelle radius 0.42", "Wing span 6.2 exceeds fuselage width 1.4 and attaches flush at x=±0.7").
6. "position": [x, y, z] exact attachment coordinate (never floating disconnected).
7. "animation": { "type": "spin_x"|"spin_y"|"spin_z"|"pulse"|"float"|"flow_curve", "speed": number }.
Supported shapes: helix_ribbon, base_pair_rungs, coiled_coil, beta_sheet_arrow, nurbs_ribbon, curve_extra, fuselage_cone, canopy_capsule, wing_swept, stabilizer_fin, torus_nozzle, radial_array, lathe_cutaway, flow_stream, sculpted_organic, cylinder, cone, torus, sphere, capsule, rounded_box.
Return ONLY one valid JSON object:
{
  "title": "Exact 3D subject title",
  "systemPrompt": "System prompt instructing Qwen to output ONLY valid JSON with level, parentId, size, correlatesWith, sizeJustification, position, rotation, scale, geometryData, animation, and description.",
  "userPrompt": "Detailed part-by-part blueprint with exact [x,y,z] coordinates, dimensions, leveling, and size correlations."
}`,
      userPrompt: `User request: "${params.userRequest}"${params.ocrBlock || ''}`,
      imageDataUrl: params.imageDataUrl,
      jsonMode: true,
      allowTextFallbackOnImage: true,
      signal: params.signal,
    });
    if (planner.aborted) return { text: '', live: false, model: 'aborted', provider: 'aborted', aborted: true };
    if (planner.live && planner.text) {
      try {
        const parsed = JSON.parse(planner.text) as { title?: string; systemPrompt?: string; userPrompt?: string; qwenPrompt?: string };
        if (parsed.systemPrompt && parsed.systemPrompt.trim().length > 20) {
          synthesizedSystemPrompt = `${parsed.systemPrompt.trim()}\n\n${params.qwenSystemPrompt}`;
        }
        const up = parsed.userPrompt || parsed.qwenPrompt;
        if (up && up.trim().length > 12) {
          synthesizedUserPrompt = `${parsed.title ? `Subject: ${parsed.title}. ` : ''}${up.trim()}`;
          plannerModel = planner.model;
        }
      } catch {}
    }
  }

  // Stage 2: Local Qwen (`aegis-local:0.8b`) executes the 3D JSON drawing using Nemotron's synthesized System + User prompts
  if (!params.signal?.aborted) {
    try {
      const timeoutSig = AbortSignal.timeout(35000);
      const combinedSignal = params.signal
        ? typeof AbortSignal.any === 'function'
          ? AbortSignal.any([params.signal, timeoutSig])
          : params.signal
        : timeoutSig;
      const res = await fetch('http://127.0.0.1:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: qwenModel,
          stream: false,
          think: false,
          format: 'json',
          options: { temperature: 0.25, num_predict: 2600 },
          messages: [
            { role: 'system', content: synthesizedSystemPrompt },
            { role: 'user', content: synthesizedUserPrompt },
          ],
        }),
        signal: combinedSignal,
      });
      if (res.ok) {
        const json = (await res.json()) as { message?: { content?: string } };
        const raw = cleanModelOutput(json.message?.content || '');
        const valid = extractJsonString(raw);
        if (valid) {
          return {
            text: valid,
            live: true,
            model: `${plannerModel} -> ${qwenModel}`,
            provider: 'nemotron+qwen',
            promptUsed: synthesizedUserPrompt,
          };
        }
      }
    } catch {}
  }

  // Fallback to Nemotron direct 3D JSON if local Ollama is offline
  const fallback = await runCloudVisionOrJson({
    systemPrompt: params.qwenSystemPrompt,
    userPrompt: synthesizedUserPrompt,
    imageDataUrl: params.imageDataUrl,
    jsonMode: true,
    allowTextFallbackOnImage: true,
    signal: params.signal,
  });
  return { ...fallback, promptUsed: synthesizedUserPrompt };
}
