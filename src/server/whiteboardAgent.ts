import {
  getStudioProject,
  listStudioProjects,
  saveStudioProject,
  type StudioProjectRecord,
} from './studioProjects.js';
import type { AgesMemoryDB } from './memory.js';
import type { AegisCloudHubManager } from './azureAndMail.js';
import type { AgesSubagentOrchestrator } from './subagents.js';
import { PROVIDER_CATALOG } from '../shared/providers.js';
import { runProviderCompletion } from './providers.js';
import { AGES_TOOL_CATALOG } from './tools.js';

export type WhiteboardChartType = 'bar' | 'line' | 'area' | 'pie' | 'kpi';
export type WhiteboardTone = 'cream' | 'rose' | 'sage' | 'sky' | 'amber';
export type WhiteboardItemKind =
  | 'sticky'
  | 'section'
  | 'frame'
  | 'chart'
  | 'text'
  | 'image'
  | 'rect'
  | 'diamond'
  | 'circle'
  | 'arrow';

export interface WhiteboardChartDatum {
  label: string;
  value: number;
  category?: string;
  delta?: string;
}

export interface WhiteboardItem {
  id: string;
  kind: WhiteboardItemKind;
  title: string;
  body: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: WhiteboardTone;
  chartType?: WhiteboardChartType;
  series?: WhiteboardChartDatum[];
  imageUrl?: string;
  zIndex?: number;
}

export interface WhiteboardEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: 'dashed' | 'solid';
}

export interface WhiteboardSketchStroke {
  id: string;
  color: string;
  width?: number;
  opacity?: number;
  points: Array<{ x: number; y: number }>;
}

export interface WhiteboardPayload {
  items: WhiteboardItem[];
  edges: WhiteboardEdge[];
  strokes: WhiteboardSketchStroke[];
}

export interface WhiteboardRuntimeDeps {
  db: AgesMemoryDB;
  cloudHub: AegisCloudHubManager;
  orchestrator?: AgesSubagentOrchestrator;
}

const VALID_TONES = new Set<WhiteboardTone>(['cream', 'rose', 'sage', 'sky', 'amber']);
const VALID_KINDS = new Set<WhiteboardItemKind>([
  'sticky',
  'section',
  'frame',
  'chart',
  'text',
  'image',
  'rect',
  'diamond',
  'circle',
  'arrow',
]);
const VALID_CHARTS = new Set<WhiteboardChartType>(['bar', 'line', 'area', 'pie', 'kpi']);

export function normalizePayload(raw: unknown): WhiteboardPayload {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<WhiteboardPayload>) : {};
  return {
    items: Array.isArray(obj.items) ? obj.items : [],
    edges: Array.isArray(obj.edges) ? obj.edges : [],
    strokes: Array.isArray(obj.strokes) ? obj.strokes : [],
  };
}

export function findOpenPosition(
  existing: WhiteboardItem[],
  w: number,
  h: number,
  preferredOrigin?: { x: number; y: number },
): { x: number; y: number } {
  const startX = preferredOrigin?.x ?? 80;
  const startY = preferredOrigin?.y ?? 80;
  const colW = Math.max(340, w + 48);
  const rowH = Math.max(220, h + 44);
  for (let idx = 0; idx < 64; idx++) {
    const cx = startX + (idx % 3) * colW;
    const cy = startY + Math.floor(idx / 3) * rowH;
    const overlaps = existing.some(
      (it) =>
        it.kind !== 'frame' &&
        !(cx + w + 24 < it.x || cx > it.x + it.w + 24 || cy + h + 24 < it.y || cy > it.y + it.h + 24),
    );
    if (!overlaps) return { x: Math.round(cx), y: Math.round(cy) };
  }
  const bottom = existing.reduce((acc, it) => Math.max(acc, it.y + it.h), startY);
  return { x: startX, y: Math.round(bottom + 48) };
}

export function resolveTargetWhiteboardProject(opts?: {
  projectId?: string;
  threadId?: string;
  threadTitle?: string;
  botId?: string;
  botName?: string;
  createIfMissing?: boolean;
}): StudioProjectRecord<WhiteboardPayload> {
  const all = listStudioProjects('whiteboard') as StudioProjectRecord<WhiteboardPayload>[];

  if (opts?.projectId) {
    const exact = getStudioProject('whiteboard', opts.projectId) as StudioProjectRecord<WhiteboardPayload> | null;
    if (exact) {
      return { ...exact, payload: normalizePayload(exact.payload) };
    }
  }

  if (opts?.threadId) {
    const byThread = all.find((p) => p.linkMode === 'main_chat' && p.linkedThreadId === opts.threadId);
    if (byThread) return { ...byThread, payload: normalizePayload(byThread.payload) };
    if (opts.createIfMissing !== false) {
      return saveStudioProject<WhiteboardPayload>('whiteboard', {
        name: `${(opts.threadTitle || 'Chat Session').slice(0, 34)} Board`,
        linkMode: 'main_chat',
        linkedThreadId: opts.threadId,
        linkedThreadLabel: opts.threadTitle || opts.threadId,
        payload: { items: [], edges: [], strokes: [] },
      });
    }
  }

  if (opts?.botId) {
    const byBot = all.find((p) => p.linkMode === 'bot_chat' && p.linkedBotId === opts.botId);
    if (byBot) return { ...byBot, payload: normalizePayload(byBot.payload) };
    if (opts.createIfMissing !== false) {
      return saveStudioProject<WhiteboardPayload>('whiteboard', {
        name: `${(opts.botName || 'Bot').slice(0, 30)} Board`,
        linkMode: 'bot_chat',
        linkedBotId: opts.botId,
        linkedBotName: opts.botName || opts.botId,
        payload: { items: [], edges: [], strokes: [] },
      });
    }
  }

  if (all.length > 0) {
    return { ...all[0], payload: normalizePayload(all[0].payload) };
  }

  return saveStudioProject<WhiteboardPayload>('whiteboard', {
    name: 'Aegis Spatial Board',
    linkMode: 'standalone',
    payload: { items: [], edges: [], strokes: [] },
  });
}

export async function collectLiveAegisMetrics(deps: WhiteboardRuntimeDeps): Promise<WhiteboardChartDatum[]> {
  const bots = deps.db.listAgentBots();
  const jobs = deps.db.listBackgroundJobs();
  const runningJobs = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  const memories = deps.db.listMemories();
  const threads = deps.db.listThreads();
  const sandbox = await deps.cloudHub
    .callSandbox<{ diskFreeGb?: number; desktop?: { novnc?: string; xvfb?: string } }>('/health', {
      method: 'GET',
      timeoutMs: 4500,
    })
    .catch(() => ({ ok: false as const, status: 0, data: undefined }));

  const out: WhiteboardChartDatum[] = [
    { label: 'Tools', value: AGES_TOOL_CATALOG.length, category: 'Runtime', delta: 'Ready' },
    { label: 'Providers', value: PROVIDER_CATALOG.length, category: 'LLM', delta: 'Configured' },
    { label: 'Memories', value: memories.length, category: 'Vault', delta: `${threads.length} threads` },
    {
      label: 'Bots & Jobs',
      value: Math.max(bots.length, jobs.length),
      category: 'Agents',
      delta: `${bots.length} bots · ${runningJobs} active`,
    },
  ];
  if (sandbox.ok && sandbox.data && typeof sandbox.data.diskFreeGb === 'number') {
    out.push({
      label: 'VM Free GB',
      value: Math.round(sandbox.data.diskFreeGb),
      category: 'Cloud VM',
      delta: sandbox.data.desktop?.xvfb === 'running' ? 'GUI :99 live' : 'Online',
    });
  }
  return out;
}

export async function appendWhiteboardElements(opts: {
  projectId?: string;
  threadId?: string;
  threadTitle?: string;
  botId?: string;
  botName?: string;
  items?: Array<Partial<WhiteboardItem>>;
  edges?: Array<{ from: string; to: string; label?: string; style?: 'dashed' | 'solid' }>;
  replace?: boolean;
}): Promise<{ project: StudioProjectRecord<WhiteboardPayload>; addedItems: WhiteboardItem[]; addedEdges: WhiteboardEdge[] }> {
  const project = resolveTargetWhiteboardProject({
    projectId: opts.projectId,
    threadId: opts.threadId,
    threadTitle: opts.threadTitle,
    botId: opts.botId,
    botName: opts.botName,
    createIfMissing: true,
  });

  const payload = normalizePayload(project.payload);
  const nextItems = opts.replace ? [] : [...payload.items];
  const nextEdges = opts.replace ? [] : [...payload.edges];
  const addedItems: WhiteboardItem[] = [];
  const addedEdges: WhiteboardEdge[] = [];
  const idAlias = new Map<string, string>();

  for (const raw of opts.items || []) {
    const kind: WhiteboardItemKind = raw.kind && VALID_KINDS.has(raw.kind) ? raw.kind : 'section';
    const w = Number.isFinite(raw.w) ? Math.max(160, Math.min(720, Number(raw.w))) : kind === 'chart' ? 370 : kind === 'circle' ? 180 : 290;
    const h = Number.isFinite(raw.h) ? Math.max(100, Math.min(540, Number(raw.h))) : kind === 'chart' ? 315 : kind === 'circle' ? 180 : 175;
    const pos =
      Number.isFinite(raw.x) && Number.isFinite(raw.y)
        ? { x: Math.round(Number(raw.x)), y: Math.round(Number(raw.y)) }
        : findOpenPosition(nextItems, w, h);

    const newId = `wb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    if (raw.id) idAlias.set(String(raw.id), newId);

    const item: WhiteboardItem = {
      id: newId,
      kind,
      title: String(raw.title || 'Card').slice(0, 64),
      body: String(raw.body || ''),
      x: pos.x,
      y: pos.y,
      w,
      h,
      tone: raw.tone && VALID_TONES.has(raw.tone) ? raw.tone : 'cream',
      ...(kind === 'chart'
        ? {
            chartType: raw.chartType && VALID_CHARTS.has(raw.chartType) ? raw.chartType : 'bar',
            series: Array.isArray(raw.series)
              ? raw.series.slice(0, 12).map((s) => ({
                  label: String(s.label || 'Item').slice(0, 22),
                  value: Number.isFinite(Number(s.value)) ? Number(s.value) : 0,
                  category: s.category ? String(s.category).slice(0, 18) : undefined,
                  delta: s.delta ? String(s.delta).slice(0, 20) : undefined,
                }))
              : [],
          }
        : {}),
      ...(raw.imageUrl ? { imageUrl: raw.imageUrl } : {}),
    };
    nextItems.push(item);
    addedItems.push(item);
  }

  for (const edge of opts.edges || []) {
    const resolvedFrom = idAlias.get(edge.from) || (nextItems.some((i) => i.id === edge.from) ? edge.from : undefined);
    const resolvedTo = idAlias.get(edge.to) || (nextItems.some((i) => i.id === edge.to) ? edge.to : undefined);
    if (!resolvedFrom || !resolvedTo || resolvedFrom === resolvedTo) continue;
    const created: WhiteboardEdge = {
      id: `ed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      from: resolvedFrom,
      to: resolvedTo,
      label: edge.label ? String(edge.label).slice(0, 32) : undefined,
      style: edge.style === 'solid' ? 'solid' : 'dashed',
    };
    nextEdges.push(created);
    addedEdges.push(created);
  }

  const saved = saveStudioProject<WhiteboardPayload>('whiteboard', {
    ...project,
    payload: { items: nextItems, edges: nextEdges, strokes: payload.strokes },
  });

  return { project: saved, addedItems, addedEdges };
}

export async function generateOnWhiteboard(
  deps: WhiteboardRuntimeDeps,
  opts: {
    prompt: string;
    projectId?: string;
    threadId?: string;
    threadTitle?: string;
    botId?: string;
    botName?: string;
  },
): Promise<{
  ok: boolean;
  project: StudioProjectRecord<WhiteboardPayload>;
  addedItems: WhiteboardItem[];
  addedEdges: WhiteboardEdge[];
  summary: string;
}> {
  const prompt = opts.prompt.trim();
  const project = resolveTargetWhiteboardProject({
    projectId: opts.projectId,
    threadId: opts.threadId,
    threadTitle: opts.threadTitle,
    botId: opts.botId,
    botName: opts.botName,
    createIfMissing: true,
  });
  const payload = normalizePayload(project.payload);

  const wantsLiveMetrics =
    /\b(telemetry|health|runtime|metrics|tools|memory|bots?|status|workstation|system\s+stats)\b/i.test(prompt) &&
    !/\b(custom|my\s+csv)\b/i.test(prompt);
  const wantsChart = /\b(chart|graph|bar|pie|donut|line|area|kpi|metric|breakdown|compare)\b/i.test(prompt);

  if (wantsLiveMetrics && wantsChart) {
    const liveSeries = await collectLiveAegisMetrics(deps);
    const inferredChart: WhiteboardChartType = /\bpie|donut\b/i.test(prompt)
      ? 'pie'
      : /\bline\b/i.test(prompt)
        ? 'line'
        : /\barea\b/i.test(prompt)
          ? 'area'
          : /\bkpi\b/i.test(prompt)
            ? 'kpi'
            : 'bar';
    const res = await appendWhiteboardElements({
      projectId: project.id,
      items: [
        {
          id: 'n1',
          kind: 'chart',
          chartType: inferredChart,
          title: 'Live Aegis Workstation Metrics',
          body: `Queried directly from Ages runtime at ${new Date().toLocaleTimeString()}.`,
          tone: 'sky',
          series: liveSeries,
        },
      ],
    });
    return {
      ok: true,
      project: res.project,
      addedItems: res.addedItems,
      addedEdges: res.addedEdges,
      summary: `Plotted ${liveSeries.length} real runtime metrics onto "${res.project.name}".`,
    };
  }

  // Context summary of what is already on the board (read-before-write perception loop)
  const boardSnapshot = payload.items
    .slice(-16)
    .map((it) => `- id=${it.id} kind=${it.kind} title="${it.title}" at (${it.x},${it.y})`)
    .join('\n');

  const settings = deps.db.getSettings();
  const providerCfg = settings.providers[settings.activeProviderId];
  let aiItems: Array<Partial<WhiteboardItem>> = [];
  let aiEdges: Array<{ from: string; to: string; label?: string; style?: 'dashed' | 'solid' }> = [];

  if (providerCfg) {
    const schemaPrompt = wantsChart
      ? `You are updating Aegis Whiteboard (a visual spatial canvas shared with the user).
Existing board items:
${boardSnapshot || '(empty board)'}

User request: "${prompt}"
Return ONLY strict JSON (no markdown fences) for a chart with real/meaningful domain items (never generic placeholder words like "Core/UI/API" unless specifically asked about software architecture):
{"items":[{"id":"n1","kind":"chart","chartType":"bar|line|area|pie|kpi","title":"...","body":"Concise description","tone":"sky|sage|amber|rose|cream","series":[{"label":"...","value":42,"delta":"..."}]}],"edges":[]}`
      : `You are updating Aegis Whiteboard (an interactive spatial canvas for architecture diagrams, workflows, checklists, and concept maps shared between user and AI).
Existing board items:
${boardSnapshot || '(empty board)'}

User request: "${prompt}"
Return ONLY strict JSON (no markdown fences) with 2 to 5 concise, high-signal nodes (kinds: "section", "sticky", "rect", "diamond", "circle", "text") arranged cleanly and connected by labeled edges:
{"items":[{"id":"n1","kind":"section","title":"...","body":"- concise point","tone":"cream|sky|sage|amber|rose"}],"edges":[{"from":"n1","to":"n2","label":"flows to"}]}`;

    const completion = await runProviderCompletion({
      config: providerCfg,
      systemPrompt:
        'You design crisp spatial diagrams, workflows, and analytical charts for Aegis Whiteboard. Output valid JSON only.',
      messages: [{ role: 'user', content: schemaPrompt }],
    }).catch(() => ({ text: '', live: false }));

    const raw = String(completion.text || '').trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as {
          items?: Array<Partial<WhiteboardItem>>;
          edges?: Array<{ from: string; to: string; label?: string; style?: 'dashed' | 'solid' }>;
        };
        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          aiItems = parsed.items.slice(0, 8);
          aiEdges = Array.isArray(parsed.edges) ? parsed.edges.slice(0, 12) : [];
        }
      } catch {
        // Fallback below
      }
    }
  }

  if (aiItems.length === 0) {
    if (wantsChart) {
      const liveSeries = await collectLiveAegisMetrics(deps);
      aiItems = [
        {
          id: 'n1',
          kind: 'chart',
          chartType: /\bpie|donut\b/i.test(prompt) ? 'pie' : /\bkpi\b/i.test(prompt) ? 'kpi' : 'bar',
          title: prompt.slice(0, 48),
          body: 'Live Aegis runtime series (click any row to customize or import CSV).',
          tone: 'sky',
          series: liveSeries,
        },
      ];
    } else {
      const cleanTopic = prompt.replace(/^(add|draw|create|make|map|visualize|diagram|put)\s+/i, '').trim() || prompt;
      aiItems = [
        {
          id: 'n1',
          kind: 'section',
          title: cleanTopic.slice(0, 42),
          body: `## Objective\n- ${cleanTopic}\n- Click edit or double-click to refine`,
          tone: 'cream',
        },
        {
          id: 'n2',
          kind: 'sticky',
          title: 'Next Steps',
          body: '- [ ] Break into components\n- [ ] Connect dependencies\n- [ ] Attach real data or links',
          tone: 'amber',
        },
      ];
      aiEdges = [{ from: 'n1', to: 'n2', label: 'next' }];
    }
  }

  // Lay out AI nodes cleanly in a left-to-right flow when coordinates were omitted
  const basePos = findOpenPosition(payload.items, 310, 190);
  const arranged = aiItems.map((item, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    return {
      ...item,
      x: item.x ?? basePos.x + col * 340,
      y: item.y ?? basePos.y + row * 235,
    };
  });

  const saved = await appendWhiteboardElements({
    projectId: project.id,
    items: arranged,
    edges: aiEdges,
  });

  return {
    ok: true,
    project: saved.project,
    addedItems: saved.addedItems,
    addedEdges: saved.addedEdges,
    summary: `Added ${saved.addedItems.length} item(s) and ${saved.addedEdges.length} connection(s) to Whiteboard "${saved.project.name}".`,
  };
}
