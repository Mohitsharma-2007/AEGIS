import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { PROVIDER_CATALOG, searchProviders } from '../shared/providers.js';
import {
  AGES_3D_BRAIN_SYSTEM_PROMPT,
  BUILTIN_3D_SCENES,
  buildProceduralFallbackScene,
  buildSketch2DSpec,
  matchBuiltin3DScene,
} from '../shared/threeBrain.js';
import {
  SIGHTLINE_PLAN_SYSTEM_PROMPT,
  compilePlanTo2D,
  compilePlanTo3D,
  parseSemanticPlan,
} from '../shared/sightlineCompiler.js';
import type { EdgeLightingSettings, ScheduleItem, ThreeDSceneSpec } from '../shared/types.js';
import { AgesMemoryDB } from './memory.js';
import { fetchProviderModels, runCloudVisionOrJson, runNemotronToQwen3D, runProviderCompletion, runWinRtOcr, streamProviderCompletion, syncRuntimeProviderKeys } from './providers.js';
import { AgesHarnessManager, type HarnessSlot } from './harness.js';
import { HybridComputerUseEngine } from './computerUse.js';
import { AgesCustomBrowser } from './browser.js';
import { GoogleWorkspaceCliBridge } from './gws.js';
import { AGES_TOOL_CATALOG, executeAgesTool, type ToolContext } from './tools.js';
import { registerScienceRoutes } from './scienceRoutes.js';
import { AgesSubagentOrchestrator } from './subagents.js';
import { AgesPluginManager } from './plugins.js';
import { controlLocalMedia, getLocalSpotifyPlayback } from './media.js';
import { AgesVaultAndFilesManager } from './vaultFiles.js';
import { WindowsWakeWordDaemon } from './wakeDaemon.js';
import { COMFORTABLE_VOICES, synthesizeMultilingualSpeech, transcribeMultilingualAudio } from './voiceEngine.js';
import {
  cleanAndFormatTranscript,
  deleteDictionaryWord,
  listDictionary,
  normalizeAegisTranscript,
  upsertDictionaryWord,
} from './speechCleanup.js';
import { executeVoiceAgentTurn, permissionHub } from './voiceAgent.js';
import { extensionBridge } from './extensionBridge.js';
import { AegisMcpAndOAuthManager } from './mcp.js';
import { callCloudGemini } from './cloudHarness.js';
import { ComposioHub } from './composio.js';
import { listGeminiBridgeThreads, runGeminiVisualBridge } from './geminiBridge.js';
import { probeGeminiWeb, setGeminiWebModel } from './geminiWeb.js';
import { cloudRelayStatus, startCloudRelay } from './cloudRelay.js';
import { AegisGatewayManager } from './aegisGateway.js';
import { PracticalMemoryEngine } from './practicalMemory.js';
import { runFreePiWebFetch, runFreePiWebSearch } from './webSearch.js';
import { registerAegisCloudSuiteRoutes } from './aegisCloudSuite.js';
import { AegisCloudHubManager } from './azureAndMail.js';
import {
  getLinkedProjectsForBot,
  linkedProjectContextForBot,
  linkedProjectContextForThread,
  registerStudioProjectRoutes,
} from './studioProjects.js';
import { registerOAuthRoutes, getStoredToken, listStoredProviders } from './oauthFlows.js';
import {
  appendWhiteboardElements,
  collectLiveAegisMetrics,
  generateOnWhiteboard,
  normalizePayload,
  resolveTargetWhiteboardProject,
} from './whiteboardAgent.js';
import { OpenCodeAndHexManager } from './codingAgent.js';
import type {
  AgentBotArchetype,
  AgentPerspective,
} from '../shared/types.js';

export function createAgesApp(dbPath?: string) {
  const db = new AgesMemoryDB(dbPath);
  syncRuntimeProviderKeys(db.getSettings().providers);
  // Restore the user's "Allow all" choice so approved sessions start without popups.
  permissionHub.setAutoApproveAll(Boolean(db.getSettings().permissions?.autoApproveAll));
  const harness = new AgesHarnessManager();
  const computerUse = new HybridComputerUseEngine();
  const browser = new AgesCustomBrowser();
  const gws = new GoogleWorkspaceCliBridge();
  const pluginManager = new AgesPluginManager(db);
  const vaultFiles = new AgesVaultAndFilesManager(db);
  const cloudHub = new AegisCloudHubManager();
  let emitToolActivity: (evt: Parameters<NonNullable<ToolContext['onActivity']>>[0]) => void = () => {};
  const toolCtx: ToolContext = {
    db,
    computerUse,
    browser,
    gws,
    harness,
    // Broadcast every tool/file/shell/browser action live so the workspace can render it in real time.
    onActivity: (evt) => emitToolActivity(evt),
  };
  const wakeDaemon = new WindowsWakeWordDaemon(toolCtx);
  emitToolActivity = (evt) => {
    const summary = String(evt.summary || '').slice(0, 240);
    wakeDaemon.emit('voice', {
      type: 'tool_activity',
      tool: evt.tool,
      category: evt.category,
      phase: evt.phase,
      ok: evt.ok,
      summary,
      durationMs: evt.durationMs,
      timestamp: new Date().toISOString(),
    });
    try {
      emitNotchPhase('working', evt.phase === 'start' ? `Running ${evt.tool}` : `${evt.tool} ${evt.ok ? 'done' : 'failed'}`, 'Aegis', 'tool-activity');
    } catch {}
  };
  let lastNotchPhaseEmit = { phase: 'standby' as 'standby' | 'listening' | 'thinking' | 'working' | 'speaking', text: '', at: 0 };
  let staleWorkingWatchdog: NodeJS.Timeout | null = null;
  const emitNotchPhase = (
    phase: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking',
    text?: string,
    agent?: string,
    source = 'server',
  ) => {
    const now = Date.now();
    const normalizedText = String(text || (phase === 'standby' ? 'Standing by · Alt+A Voice' : '')).trim();
    if (
      phase === lastNotchPhaseEmit.phase &&
      normalizedText === lastNotchPhaseEmit.text &&
      now - lastNotchPhaseEmit.at < 400
    ) {
      return;
    }
    lastNotchPhaseEmit = { phase, text: normalizedText, at: now };
    wakeDaemon.setPhase(phase);
    if (staleWorkingWatchdog) {
      clearTimeout(staleWorkingWatchdog);
      staleWorkingWatchdog = null;
    }
    if (phase === 'working' || phase === 'thinking') {
      staleWorkingWatchdog = setTimeout(() => {
        staleWorkingWatchdog = null;
        if (wakeDaemon.activePhase === 'working' || wakeDaemon.activePhase === 'thinking') {
          emitNotchPhase('standby', 'Standing by · Alt+A Voice', undefined, 'stale-watchdog');
        }
      }, 12000);
    }
    wakeDaemon.emit('voice', {
      type: 'aegis_phase',
      phase,
      text: normalizedText,
      agent,
      source,
      updatedAt: now,
      timestamp: new Date(now).toISOString(),
    });
  };
  if (db.getSettings().wakeWord?.enabled !== false && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    wakeDaemon.start();
    // Self-healing supervisor: the SAPI listener must stay resident unless the user explicitly turned it off.
    setInterval(() => {
      if (db.getSettings().wakeWord?.enabled === false) return;
      if (!wakeDaemon.running && !wakeDaemon.userDisabled) {
        wakeDaemon.start();
      }
    }, 20000);
  }
  const orchestrator = new AgesSubagentOrchestrator(db, harness, toolCtx);
  const codingHex = new OpenCodeAndHexManager();
  const mcpHub = new AegisMcpAndOAuthManager();
  const composioHub = new ComposioHub(join(process.cwd(), 'data'));
  const gateway = new AegisGatewayManager(db.db);
  const practicalMem = new PracticalMemoryEngine(db.db);
  // Seed separate Tool Memory catalog with all native Aegis tools (kept separate from personal memory)
  try {
    for (const t of AGES_TOOL_CATALOG) {
      practicalMem.upsertToolCatalogEntry({
        slug: t.name,
        provider: t.category || 'aegis',
        description: t.description || t.name,
        permissions: [t.category || 'core'],
      });
    }
  } catch {}
  orchestrator.setJobEventListener((ev) => {
    try {
      wakeDaemon.emit('voice', {
        type: 'agent_task_update',
        task: {
          id: ev.jobId,
          agentId: ev.botName,
          objective: ev.title,
          status: ev.phase,
          progress: ev.progress,
          result: ev.currentAction,
          previewUrl: ev.previewUrl,
        },
        timestamp: new Date().toISOString(),
      });
      if (ev.phase === 'running') {
        emitNotchPhase('working', `${ev.botName} (${ev.progress}%): ${ev.currentAction.slice(0, 52)}`, ev.botName, 'agent-job-progress');
      } else {
        if (ev.botId && ev.output) {
          cloudHub.appendBotChat({
            botId: ev.botId,
            role: 'assistant',
            content: ev.output,
            runtime: 'local_windows',
          });
        }
        emitNotchPhase(
          'standby',
          ev.phase === 'completed' ? `Done · ${ev.botName}: ${ev.title.slice(0, 42)}` : `Agent error: ${ev.title.slice(0, 42)}`,
          ev.botName,
          'agent-job-done',
        );
      }
    } catch {}
  });
  orchestrator.startBackgroundWorker();

  const app = new Hono();
  app.onError((err, c) => {
    try {
      const dir = join(process.cwd(), 'data');
      mkdirSync(dir, { recursive: true });
      appendFileSync(
        join(dir, 'server-errors.log'),
        `[${new Date().toISOString()}] ${c.req.method} ${c.req.path}\n${err instanceof Error ? err.stack || err.message : String(err)}\n\n`,
      );
    } catch {}
    console.error('[Ages] Unhandled route error:', err);
    return c.json({ ok: false, error: err instanceof Error ? err.message : 'Internal server error' }, 500);
  });
  app.use('/api/*', cors());
  // Science API: connectors, datasets, compute and reproduction.
  registerScienceRoutes(app, db);

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      app: 'Ages',
      version: '1.0.0',
      toolsCount: AGES_TOOL_CATALOG.length,
      providersCount: PROVIDER_CATALOG.length,
      timestamp: new Date().toISOString(),
    }),
  );

  // --- Settings & Providers ---
  app.get('/api/settings', (c) => c.json(db.getSettings()));
  app.post('/api/settings', async (c) => {
    const patch = await c.req.json();
    const saved = db.saveSettings(patch);
    syncRuntimeProviderKeys(saved.providers);
    // Keep the permission gate in sync: "Allow all" must silence confirmation popups.
    permissionHub.setAutoApproveAll(Boolean(saved.permissions?.autoApproveAll));
    if (patch?.edgeLighting) {
      const el = db.getEdgeLightingSettings();
      ambientConfig.enabled = el.enabled && el.fullscreenAmbilight;
      ambientConfig.fullscreenOnly = true;
      ambientConfig.videoEnhancerEnabled = el.videoEnhancerEnabled;
      ambientConfig.videoEnhancerMode = el.videoEnhancerMode;
      ambientConfig.videoEnhancerStrength = el.videoEnhancerStrength;
      wakeDaemon.emit('voice', {
        type: 'edge_lighting_settings',
        settings: el,
        timestamp: new Date().toISOString(),
      });
      void extensionBridge.sendCommand('set_ambient_config', ambientConfig).catch(() => {});
    }
    return c.json(saved);
  });

  app.get('/api/system/profile', (c) => {
    let rawUser = '';
    try {
      rawUser = os.userInfo().username || '';
    } catch {}
    const envUser = process.env.USERNAME || process.env.USER || rawUser || 'User';
    const cleanName =
      envUser
        .replace(/[._-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ') || 'Mohit Sharma';
    const settings = db.getSettings();
    return c.json({
      ok: true,
      windowsUsername: envUser,
      detectedDisplayName: cleanName,
      hostname: os.hostname(),
      platform: process.platform,
      release: os.release(),
      profile: settings.userProfile || {
        name: cleanName,
        role: 'user',
        authMethod: 'local',
        cursorColor: '#d96b52',
        theme: 'obsidian-coral',
        launchAtLogin: false,
        introVideoSeen: false,
      },
      // Onboarding reads this to skip the setup wizard on later launches.
      onboardingCompleted: Boolean(settings.onboardingCompleted),
      // Full OS/hardware detail for the setup screen's system panel.
      detected: (() => {
        const cpus = os.cpus();
        return {
          username: envUser,
          detectedName: cleanName,
          hostname: os.hostname(),
          platform: process.platform,
          osRelease: os.release(),
          arch: os.arch(),
          cpuModel: cpus[0]?.model?.trim() || 'CPU',
          cpuCores: cpus.length || 1,
          totalRamGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
        };
      })(),
    });
  });

  app.get('/api/settings/edge-lighting', (c) => c.json(db.getEdgeLightingSettings()));
  app.post('/api/settings/edge-lighting', async (c) => {
    const patch = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const saved = db.saveEdgeLightingSettings(patch);
    ambientConfig.enabled = saved.enabled && saved.fullscreenAmbilight;
    ambientConfig.fullscreenOnly = true;
    ambientConfig.videoEnhancerEnabled = saved.videoEnhancerEnabled;
    ambientConfig.videoEnhancerMode = saved.videoEnhancerMode;
    ambientConfig.videoEnhancerStrength = saved.videoEnhancerStrength;
    wakeDaemon.emit('voice', {
      type: 'edge_lighting_settings',
      settings: saved,
      timestamp: new Date().toISOString(),
    });
    void extensionBridge.sendCommand('set_ambient_config', ambientConfig).catch(() => {});
    return c.json(saved);
  });

  app.get('/api/providers', (c) => {
    const q = c.req.query('q') || '';
    return c.json({ providers: searchProviders(q) });
  });

  app.post('/api/providers/:id/models', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string; baseUrl?: string };
    const settings = db.getSettings();
    const saved = settings.providers[id];
    const result = await fetchProviderModels(id, body.apiKey ?? saved?.apiKey, body.baseUrl ?? saved?.baseUrl);
    return c.json(result);
  });

  // Test whether a specific model can route + respond.
  app.post('/api/providers/:id/test-model', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string; baseUrl?: string; model?: string };
    const settings = db.getSettings();
    const saved = settings.providers[id] ?? { providerId: id, apiKey: '', selectedModel: 'default' };
    const model = body.model || saved.selectedModel || 'default';
    const started = Date.now();
    try {
      const res = await runProviderCompletion({
        config: { ...saved, providerId: id, apiKey: body.apiKey ?? saved.apiKey ?? '', baseUrl: body.baseUrl ?? saved.baseUrl, selectedModel: model },
        systemPrompt: 'You are a health check. Reply with exactly: ok',
        messages: [{ role: 'user', content: 'Reply with exactly: ok' }],
      });
      return c.json({
        ok: res.live && Boolean(res.text?.trim()),
        model,
        provider: id,
        live: res.live,
        text: res.text,
        error: res.error,
        latencyMs: Date.now() - started,
        supportsImages: undefined,
      });
    } catch (err) {
      return c.json({ ok: false, model, provider: id, error: err instanceof Error ? err.message : String(err), latencyMs: Date.now() - started });
    }
  });

  // --- Chat & Threads ---
  app.get('/api/threads', (c) => c.json({ threads: db.listThreads() }));
  app.post('/api/threads', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { title?: string };
    return c.json(db.createThread(body.title || 'New Conversation'));
  });
  app.delete('/api/threads/purge', (c) => {
    const removed = db.purgeAllThreads();
    // Automatically clear background tasks and completed dynamic bots when chat history is purged
    db.clearBackgroundJobs();
    for (const b of db.listAgentBots()) {
      db.deleteAgentBot(b.id);
    }
    const fresh = db.createThread('Aegis Workspace');
    return c.json({ ok: true, removed, thread: fresh });
  });
  app.delete('/api/threads/:id', (c) => {
    db.deleteThread(c.req.param('id'));
    // Automatically clean up background tasks & finished dynamic bots when a chat thread is closed/deleted
    db.clearBackgroundJobs({ completedOnly: true });
    for (const b of db.listAgentBots()) {
      if (b.status !== 'active') db.deleteAgentBot(b.id);
    }
    return c.json({ ok: true });
  });
  app.get('/api/threads/:id/messages', (c) => c.json({ messages: db.listMessages(c.req.param('id')) }));

  app.patch('/api/threads/:id/messages/:msgId', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { content?: string };
    if (typeof body.content !== 'string') return c.json({ ok: false, error: 'content required' }, 400);
    db.updateMessageContent(c.req.param('msgId'), body.content);
    return c.json({ ok: true });
  });

  app.delete('/api/threads/:id/messages', (c) => {
    db.clearThreadMessages(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.use('/api/chat', async (_c, next) => {
    emitNotchPhase('working', 'Processing chat request…', 'Aegis', 'api-chat');
    try {
      await next();
    } finally {
      emitNotchPhase('standby', 'Standing by · Alt+A Voice', undefined, 'api-chat-finally');
    }
  });
  app.use('/api/agents/bots/:id/chat', async (_c, next) => {
    emitNotchPhase('working', 'Running Aegis Agent…', 'Agent', 'api-bot-chat');
    try {
      await next();
    } finally {
      emitNotchPhase('standby', 'Standing by · Alt+A Voice', undefined, 'api-bot-chat-finally');
    }
  });

  app.post('/api/chat', async (c) => {
    const body = (await c.req.json()) as {
      threadId: string;
      message: string;
      modality?: 'text' | 'voice' | 'overlay';
      imageDataUrl?: string;
      ephemeral?: boolean;
    };
    const isEphemeral = Boolean(body.ephemeral) || body.modality === 'voice' || body.modality === 'overlay';
    const requestedThreadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
    const knownThreads = db.listThreads();
    const threadId =
      requestedThreadId && knownThreads.some((t) => t.id === requestedThreadId)
        ? requestedThreadId
        : knownThreads[0]?.id || db.createThread('Ages Session').id;
    const userMsg = isEphemeral
      ? {
          id: `eph-u-${Date.now()}`,
          threadId,
          role: 'user' as const,
          content: body.message,
          modality: body.modality || ('voice' as const),
          createdAt: new Date().toISOString(),
        }
      : db.addMessage({
          threadId,
          role: 'user',
          content: body.message,
          modality: body.modality || 'text',
        });

    // Silent Live Memory Engine: extract ONLY durable facts (user name, location, work, project, email/company context)
    // Never save raw voice chatter or junk words into Long-Term Memory or Knowledge Graph.
    const INVALID_NAME_WORDS = new Set([
      'a', 'an', 'the', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'that', 'these', 'those',
      'doing', 'trying', 'working', 'building', 'going', 'having', 'getting', 'making', 'looking', 'asking',
      'using', 'running', 'testing', 'fixing', 'creating', 'writing', 'reading', 'sending', 'checking',
      'sorry', 'not', 'here', 'ready', 'back', 'fine', 'good', 'great', 'okay', 'ok', 'done', 'busy', 'free',
      'vegetarian', 'vegan', 'student', 'developer', 'engineer', 'looking', 'interested', 'currently', 'just',
      'also', 'still', 'now', 'very', 'really', 'quite', 'able', 'unable', 'happy', 'glad', 'sure', 'afraid',
    ]);
    const nameMatch = (body.message || '').match(/(?:^|[.!?\n]\s*)(?:my name is|call me|i go by)\s+([A-Z][A-Za-z'-]{1,28}(?:\s+[A-Z][A-Za-z'-]{1,28})?)\b/i);
    const candidateName = nameMatch?.[1]?.trim() || '';
    const candidateFirst = candidateName.split(/\s+/)[0]?.toLowerCase() || '';
    if (nameMatch && candidateName && !INVALID_NAME_WORDS.has(candidateFirst)) {
      try {
        db.addMemory({
          tier: 'long',
          category: 'fact',
          title: 'User name',
          content: `User's name is ${candidateName}.`,
          source: isEphemeral ? 'live-memory' : 'chat',
          pinned: true,
          tags: ['name', 'personal'],
        });
        try {
          db.addKnowledgeEdge({ sourceEntity: 'User', relation: 'named', targetEntity: candidateName, context: body.message, confidence: 1.0 });
        } catch {}
      } catch {}
    }

    // Extract durable personal / company / mail facts silently (works across both text and live voice)
    {
      const factPatterns: Array<{ re: RegExp; tag: string; title: string; rel: string }> = [
        { re: /(?:i live in|i'm from|i am from|my (?:city|location|home) is)\s+([A-Za-z][A-Za-z ,'-]{2,60})/i, tag: 'location', title: 'User location', rel: 'lives_in' },
        { re: /(?:i work at|i work for|my (?:company|employer|job) is)\s+([A-Za-z][A-Za-z ,'-]{2,60})/i, tag: 'work', title: 'User work', rel: 'works_at' },
        { re: /(?:my project is|my (?:project|app|product) (?:is|called))\s+([A-Za-z][A-Za-z0-9 ,'-]{2,60})/i, tag: 'project', title: 'User project', rel: 'building' },
        { re: /(?:mail|email)\s+(?:came\s+)?from\s+([A-Za-z0-9][A-Za-z0-9 .@_-]{2,60})/i, tag: 'mail', title: 'Email sender context', rel: 'received_mail_from' },
      ];
      for (const fp of factPatterns) {
        const m = (body.message || '').match(fp.re);
        if (m && m[1].trim().length >= 3) {
          try {
            db.addMemory({ tier: 'long', category: 'fact', title: fp.title, content: `${fp.title}: ${m[1].trim()}.`, source: isEphemeral ? 'live-memory' : 'chat', pinned: false, tags: [fp.tag, 'personal'] });
            db.addKnowledgeEdge({ sourceEntity: 'User', relation: fp.rel, targetEntity: m[1].trim(), context: body.message, confidence: 0.9 });
          } catch {}
        }
      }
    }

    const lower = body.message.toLowerCase();
    const trimmedMsg = body.message.trim();
    let visual3D: ThreeDSceneSpec | null = null;
    let toolAction: unknown = null;
    const chainOfThought: string[] = [];
    const toolCards: Array<{
      tool: string;
      status: 'ok' | 'error';
      summary: string;
      action?: 'open_3d' | 'open_browser' | 'open_desktop' | 'open_whiteboard' | 'open_drawing';
      previewImage?: string;
      url?: string;
      projectId?: string;
    }> = [];

    // 0. Slash Command Router (/agent, /open, /code, /write, /search, /help)
    let effectiveMessage = trimmedMsg;
    let slashDirective = '';
    if (trimmedMsg.startsWith('/')) {
      const sp = trimmedMsg.indexOf(' ');
      const cmd = (sp > 0 ? trimmedMsg.slice(0, sp) : trimmedMsg).toLowerCase();
      const arg = sp > 0 ? trimmedMsg.slice(sp + 1).trim() : '';
      chainOfThought.push(`Parsed slash command ${cmd}${arg ? ` with target "${arg.slice(0, 60)}"` : ''}`);

      if (cmd === '/help') {
        const helpText = [
          '**Ages Slash Commands:**',
          '- `/code <task>` — Write, debug, or explain code with precision',
          '- `/write <topic>` — Draft clean emails, posts, or documents',
          '- `/agent <objective>` — Spawn a live background subagent (visible in Notch Agents widget)',
          '- `/open <app>` — Launch any Windows app (Spotify, Calculator, Chrome, VS Code...)',
          '- `/search <query>` — Recall Ages Memory + research',
          '- `/gemini <task>` — Route heavy reasoning or hard coding to Gemini via the cloud harness',
          '- `/btw <question>` — Instant non-blocking side-channel answer',
        ].join('\n');
        const assistantMsg = db.addMessage({
          threadId,
          role: 'assistant',
          content: helpText,
          modality: body.modality || 'text',
          metadata: { live: true, model: 'ages-slash-router', chainOfThought, toolCards },
        });
        return c.json({ userMessage: userMsg, assistantMessage: assistantMsg, chainOfThought, toolCards, assignedTasks: [] });
      }
      if (cmd === '/agent' && arg) {
        chainOfThought.push(`Spawning background subagent for "${arg.slice(0, 60)}"`);
        const run = await orchestrator.spawn('researcher', arg);
        toolCards.push({
          tool: 'subagent_spawn',
          status: run.status === 'failed' ? 'error' : 'ok',
          summary: `Agent (${run.agentId}) ${run.status}: ${arg.slice(0, 60)}`,
        });
        const assistantMsg = db.addMessage({
          threadId,
          role: 'assistant',
          content: run.result || `Subagent **${run.agentId}** (${run.status}) processed: *${arg}*.`,
          modality: body.modality || 'text',
          metadata: { live: true, model: 'ages-subagent', chainOfThought, toolCards },
        });
        return c.json({ userMessage: userMsg, assistantMessage: assistantMsg, chainOfThought, toolCards, assignedTasks: [] });
      }
      if (cmd === '/gemini' || cmd === '/deep') {
        const prompt = arg || 'Give a short status update.';
        chainOfThought.push(`Routing to Gemini via the Aegis cloud harness (${prompt.slice(0, 60)})`);
        const r = await callCloudGemini('reason', { prompt });
        const assistantMsg = db.addMessage({
          threadId,
          role: 'assistant',
          content: r.ok
            ? r.text || 'Gemini returned an empty response.'
            : `Cloud Gemini is unavailable: ${r.error || 'unknown error'}. Add a GEMINI_API_KEY on the Render harness (or locally) to enable heavy routing.`,
          modality: body.modality || 'text',
          metadata: {
            live: Boolean(r.ok),
            model: r.model || (r.engine === 'cloud-harness' ? 'gemini · cloud-harness' : 'gemini'),
            chainOfThought,
            toolCards: [...toolCards, { tool: 'cloud_gemini_reason', status: r.ok ? 'ok' : 'error', summary: `${r.engine} · ${r.elapsedMs ?? 0}ms` }],
          },
        });
        return c.json({ userMessage: userMsg, assistantMessage: assistantMsg, chainOfThought, toolCards, assignedTasks: [] });
      }
      if (cmd === '/open' && arg) {
        effectiveMessage = `open ${arg}`;
      } else if (cmd === '/code') {
        slashDirective = 'Slash mode /code: Respond as a senior staff engineer with clean, production-ready code and minimal fluff.';
        effectiveMessage = arg || 'Help me write or debug code.';
      } else if (cmd === '/write') {
        slashDirective = 'Slash mode /write: Draft clear, polished, ready-to-send prose with strong structure.';
        effectiveMessage = arg || 'Draft a concise message.';
      } else if (cmd === '/search') {
        slashDirective = 'Slash mode /search: Synthesize recalled memories and factual knowledge concisely with bullet points.';
        effectiveMessage = arg || 'Summarize recent context.';
      }
    }

    // 0a. Inject linked Studio Project context for this thread (linkMode 'main_chat')
    {
      const linkedCtx = linkedProjectContextForThread(threadId);
      if (linkedCtx) {
        effectiveMessage = `${effectiveMessage}\n\n${linkedCtx}`;
        chainOfThought.push(`Injected linked Studio project context: ${linkedCtx.split('\n').filter((l) => l.includes('Project')).join('; ').slice(0, 160)}`);
      }
    }

    // 0b. Zero-delay instant local media & dismiss commands (no LLM lag!)
    effectiveMessage = normalizeAegisTranscript(effectiveMessage);
    const strippedVoice = effectiveMessage
      .replace(/^(hey\s+aegis|hey\s+ages|hey\s+edges|hey\s+agent|aegis|hey|ages|edges)[,\s]*/i, '')
      .replace(/[.!?]+$/, '')
      .trim();
    if (
      /^(?:just\s+)?(?:pause)(?:\s+(?:the\s+)?(?:music|song|track|spotify|video|youtube))?$/i.test(strippedVoice) ||
      /^(?:just\s+)?(?:play|resume|unpause)\s+(?:the\s+)?(?:music|song|track|spotify|video|youtube)$/i.test(strippedVoice) ||
      /^(?:just\s+)?(?:stop|abort|cancel)(?:\s+(?:the\s+)?(?:music|song|track|spotify|video|youtube))?$/i.test(strippedVoice) ||
      /^(?:next|previous)\s+(?:song|track)$/i.test(strippedVoice) ||
      /^(?:volume\s+(?:up|down)|mute|disappear|dismiss|go\s+away|stop\s+listening)$/i.test(strippedVoice) ||
      /^(?:stop|turn\s+off|disable|hide|close|activate|start|turn\s+on|enable|show|sync)\s+(?:the\s+)?(?:(?:blue|purple|violet|yellow|green|coral|teal|rose|gold|aurora|studio|video|ambient)\s+)?(?:edge\s+|video\s+|ambient\s+)?light(?:ing|s)?(?:\s+with\s+video)?$/i.test(strippedVoice) ||
      /\b(?:(?:open|show)\s+(?:drawing|overlay|visual\s+overlay)|annotate\s+(?:my\s+|the\s+)?screen|explain\s+(?:this|my\s+screen)\s+visually)\b/i.test(strippedVoice)
    ) {
      chainOfThought.push(`Instant local execution: "${strippedVoice}"`);
      const fastRes = await wakeDaemon.handleSpokenCommand(effectiveMessage);
      toolCards.push({
        tool: 'instant_voice_control',
        status: 'ok',
        summary: fastRes.action,
      });
      const assistantMsg = db.addMessage({
        threadId,
        role: 'assistant',
        content: fastRes.output || fastRes.action,
        modality: body.modality || 'text',
        metadata: { live: true, model: 'ages-instant-control', chainOfThought, toolCards },
      });
      return c.json({
        userMessage: userMsg,
        assistantMessage: assistantMsg,
        chainOfThought,
        toolCards,
        assignedTasks: [],
      });
    }

    // 0c. Unified Voice & Action Agent (Spotify Play, Screen Vision, Agent-Desktop, Agent-Browser, Notch Permission Gate)
    if (!body.imageDataUrl) {
      const voiceAgentRes = await executeVoiceAgentTurn({
        toolCtx,
        message: effectiveMessage,
        emitPhase: (_phase, detail) => {
          wakeDaemon.emit('voice', {
            type: 'agent_thinking',
            text: detail,
            action: detail,
            timestamp: new Date().toISOString(),
          });
        },
        emitCursor: (cursor) => {
          wakeDaemon.emit('voice', {
            type: 'desktop_cursor',
            text: cursor.label,
            cursor,
            timestamp: new Date().toISOString(),
          });
        },
      });
      if (voiceAgentRes.handled) {
        chainOfThought.push(...voiceAgentRes.chainOfThought);
        toolCards.push(...voiceAgentRes.toolCards);
        const assistantMsg = isEphemeral
          ? {
              id: `eph-va-${Date.now()}`,
              threadId,
              role: 'assistant' as const,
              content: voiceAgentRes.reply,
              modality: body.modality || ('voice' as const),
              createdAt: new Date().toISOString(),
              metadata: { live: true, ephemeral: true, model: 'ages-voice-agent', chainOfThought, toolCards },
            }
          : db.addMessage({
              threadId,
              role: 'assistant',
              content: voiceAgentRes.reply,
              modality: body.modality || 'text',
              metadata: { live: true, model: 'ages-voice-agent', chainOfThought, toolCards },
            });
        return c.json({
          userMessage: userMsg,
          assistantMessage: assistantMsg,
          chainOfThought,
          toolCards,
          assignedTasks: [],
        });
      }
    }

    // 1. Desktop UIA / App launch intent (fallback for list windows)
    const openAppMatch = effectiveMessage.match(
      /(?:hey\s+ages[,\s]*)?open\s+(chrome|google chrome|notepad|calculator|edge|vs\s*code|explorer|terminal|spotify)/i,
    );
    if (openAppMatch) {
      chainOfThought.push(`Executing desktop_launch_app("${openAppMatch[1]}")`);
      const res = await executeAgesTool(toolCtx, 'desktop_launch_app', { app: openAppMatch[1] });
      toolAction = res;
      toolCards.push({
        tool: 'desktop_launch_app',
        status: res.ok ? 'ok' : 'error',
        summary: res.ok ? `Launched ${openAppMatch[1]} via Windows desktop harness` : res.error || 'Launch failed',
        action: 'open_desktop',
      });
    } else if (/(list|show|what).*(open\s+windows|running\s+apps)/i.test(lower)) {
      chainOfThought.push('Executing desktop_list_windows() via Windows UIA');
      const res = await executeAgesTool(toolCtx, 'desktop_list_windows', {});
      toolAction = res;
      toolCards.push({
        tool: 'desktop_list_windows',
        status: res.ok ? 'ok' : 'error',
        summary: res.ok ? 'Captured active Windows UIA window list' : res.error || 'UIA query failed',
        action: 'open_desktop',
      });
    }

    // 2. Live Browser & Synchronous Web Search intent
    let liveWebContext = '';
    const urlInMsg = body.message.match(/https?:\/\/[^\s]+/i)?.[0];
    const browseMatch = body.message.match(/(?:browse|visit|go\s+to|open\s+website)\s+([a-z0-9.-]+\.[a-z]{2,}(?:\/\S*)?)/i);
    const targetBrowseUrl = urlInMsg || (browseMatch ? browseMatch[1] : '');
    if (targetBrowseUrl) {
      chainOfThought.push(`Opening ${targetBrowseUrl} in Playwright Ages Browser`);
      const res = await executeAgesTool(toolCtx, 'browser_open', { url: targetBrowseUrl });
      toolAction = res;
      const snap = res.result as { title?: string; url?: string; screenshotDataUrl?: string; refs?: unknown[]; text?: string } | undefined;
      toolCards.push({
        tool: 'browser_open',
        status: res.ok ? 'ok' : 'error',
        summary: res.ok
          ? `Opened ${snap?.title || targetBrowseUrl} (${snap?.refs?.length ?? 0} interactive DOM refs)`
          : res.error || 'Browser error',
        action: 'open_browser',
        previewImage: snap?.screenshotDataUrl,
        url: snap?.url,
      });
      if (res.ok && snap?.text) {
        liveWebContext += `\n\n[Live Browser Extract from ${snap.url || targetBrowseUrl}]:\n${String(snap.text).slice(0, 1800)}`;
      }
    }

    // 1b. Build / clone intent — actually build the thing instead of replying with a plan,
    // a list of links, or a handful of web-search results.
    const KNOWN_CLONE_SITES: Record<string, string> = {
      youtube: 'https://www.youtube.com',
      github: 'https://github.com',
      twitter: 'https://x.com',
      x: 'https://x.com',
      instagram: 'https://www.instagram.com',
      facebook: 'https://www.facebook.com',
      netflix: 'https://www.netflix.com',
      amazon: 'https://www.amazon.com',
      flipkart: 'https://www.flipkart.com',
      spotify: 'https://open.spotify.com',
      reddit: 'https://www.reddit.com',
      linkedin: 'https://www.linkedin.com',
      whatsapp: 'https://web.whatsapp.com',
      gmail: 'https://mail.google.com',
      telegram: 'https://web.telegram.org',
      discord: 'https://discord.com',
      notion: 'https://www.notion.so',
      airbnb: 'https://www.airbnb.com',
      uber: 'https://www.uber.com',
      zomato: 'https://www.zomato.com',
      swiggy: 'https://www.swiggy.com',
      pinterest: 'https://www.pinterest.com',
      wikipedia: 'https://www.wikipedia.org',
    };
    const buildIntent =
      !isEphemeral &&
      !openAppMatch &&
      (/\b(?:clone|replica|recreate|replicate|redesign)\b/i.test(lower) ||
        /\b(?:build|create|make|code|develop|scaffold|ship|write|design)\b[^.\n]{0,48}\b(?:clone|replica|website|web\s*site|web\s*app|landing\s*page|dashboard|frontend|front-end|ui|interface|app|page)\b/i.test(
          lower,
        ));
    const namedCloneName =
      lower.match(/\bclone\s+(?:of\s+)?([a-z0-9][a-z0-9 .-]{1,28})/)?.[1]?.trim() ||
      lower.match(
        /\b(?:create|build|make|code|develop)\s+(?:me\s+)?(?:a|an)\s+([a-z0-9][a-z0-9.-]{1,24})\s+(?:clone|replica)\b/,
      )?.[1]?.trim() ||
      '';
    const namedCloneUrl = namedCloneName
      ? KNOWN_CLONE_SITES[namedCloneName.replace(/\s+.*$/, '')] ||
        (/^[a-z0-9-]+\.[a-z]{2,}$/.test(namedCloneName) ? `https://${namedCloneName}` : '')
      : '';
    const cloneTarget = targetBrowseUrl || namedCloneUrl;

    let buildJobDispatched = false;
    if (buildIntent && !process.env.VITEST && process.env.NODE_ENV !== 'test') {
      const buildTitle = effectiveMessage.replace(/\s+/g, ' ').trim().slice(0, 72);
      const buildObjective = cloneTarget
        ? `${effectiveMessage}\n\nCLONE TARGET: ${cloneTarget} — first open the real site, capture home-page and key-section screenshots, then faithfully replicate its layout, navigation, color palette, typography and core interactions with realistic content.`
        : effectiveMessage;
      try {
        orchestrator.dispatchBackgroundTask({
          agentId: 'operator',
          title: buildTitle,
          objective: buildObjective,
          perspective: 'operator',
        });
        buildJobDispatched = true;
        chainOfThought.push(
          `Dispatched real build job into workspaces/ (target: ${cloneTarget || 'fresh build'})`,
        );
      } catch {
        buildJobDispatched = false;
      }
    }

    const wantsLiveWebSearch =
      !isEphemeral &&
      !openAppMatch &&
      !browseMatch &&
      !buildIntent &&
      /\b(news|upcoming|latest|recent|today|2025|2026|headline|search|web|internet|online|look\s+up|find\s+(?:data|info|out|news)|fetch|current|paper|announce|release|riemann|research)\b/i.test(
        lower,
      );
    if (wantsLiveWebSearch) {
      const searchQuery = body.message.replace(/^\/\w+\s*/, '').trim().slice(0, 220);
      chainOfThought.push(`Executing live web_search("${searchQuery.slice(0, 64)}")`);
      const searchRes = await executeAgesTool(toolCtx, 'web_search', { query: searchQuery, numResults: 6 }).catch(() => ({
        ok: false,
        result: null,
        error: 'web_search failed',
      }));
      const items = (searchRes.result as { results?: Array<{ title?: string; url?: string; snippet?: string }> } | undefined)?.results || [];
      toolCards.push({
        tool: 'web_search',
        status: searchRes.ok && items.length > 0 ? 'ok' : 'error',
        summary: searchRes.ok ? `Fetched ${items.length} live web result(s) for "${searchQuery.slice(0, 42)}"` : searchRes.error || 'Search unavailable',
      });
      if (items.length > 0) {
        liveWebContext += `\n\n[Live Web Search Results for "${searchQuery}"]:\n${items
          .map((it, idx) => `${idx + 1}. **${it.title || 'Result'}** (${it.url || ''})\n   ${it.snippet || ''}`)
          .join('\n')}`;
      }
    }

    // 3. 3D Scene intent is handled cleanly by the Overlay + Gemini Visual Bridge (never hijack chat with hardcoded STL/3D fallbacks)

    // 4. Shared Aegis Whiteboard spatial intent (adds real nodes/diagrams/charts directly to linked board)
    let whiteboardResultSummary = '';
    if (
      /\b(whiteboard|white\s*board)\b/i.test(lower) &&
      /\b(add|put|draw|map|chart|graph|diagram|visualize|plot|update|show|sketch|plan|create|connect|write)\b/i.test(lower)
    ) {
      const activeThread = db.listThreads().find((t) => t.id === threadId);
      const wbOut = await generateOnWhiteboard(
        { db, cloudHub, orchestrator },
        {
          prompt: effectiveMessage,
          threadId,
          threadTitle: activeThread?.title || 'Workspace Session',
        },
      ).catch(() => null);
      if (wbOut?.ok) {
        whiteboardResultSummary = wbOut.summary;
        chainOfThought.push(wbOut.summary);
        toolCards.push({
          tool: 'studio_whiteboard_diagram',
          status: 'ok',
          summary: wbOut.summary,
          action: 'open_whiteboard',
          projectId: wbOut.project.id,
        });
      }
    }

    const recalled = db.recallMemories(effectiveMessage, 4);
    if (recalled.length > 0) {
      chainOfThought.push(`Recalled ${recalled.length} relevant memory item(s) from Ages STAIR vault`);
    }
    const pluginDirectives = pluginManager.collectTurnDirectives({
      userInput: effectiveMessage,
      threadId,
      recalledMemories: recalled.length,
    });
    const settings = db.getSettings();
    const roleChoice = body.imageDataUrl ? settings.modelRoles?.vision : settings.modelRoles?.daily;
    const rolePid = roleChoice?.providerId || settings.activeProviderId;
    const baseRoleProvider = settings.providers[rolePid] ?? settings.providers[settings.activeProviderId] ?? {
      providerId: settings.activeProviderId,
      apiKey: '',
      selectedModel: 'openrouter/free',
    };
    const activeProvider = roleChoice?.model
      ? { ...baseRoleProvider, selectedModel: roleChoice.model }
      : baseRoleProvider;
    chainOfThought.push(`Routing (${body.imageDataUrl ? 'vision' : 'daily'} role) -> ${activeProvider.providerId} (${activeProvider.selectedModel || 'auto'})`);

    const history = db
      .listMessages(threadId)
      .slice(-8)
      .map((m) => ({ role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: m.content }));

    const memContext = recalled.length
      ? `\n\nRelevant Ages Memory:\n${recalled.map((m) => `- ${m.title}: ${m.content}`).join('\n')}`
      : '';
    const pluginContext = pluginDirectives.length ? `\n\nActive Plugin Directives:\n${pluginDirectives.join('\n')}` : '';
    const slashContext = slashDirective ? `\n\n${slashDirective}` : '';

    const activeModelId = activeProvider.selectedModel || 'openrouter/free';
    const supportsVision = /vision|vl|omni|gemini|gpt-4|gpt-5|claude|pixtral|llama-4|deepseek-v4|mimo|kimi-k3/i.test(
      activeModelId,
    );

    const buildNote = buildJobDispatched
      ? `\nA real build job is ALREADY RUNNING in the background for this request${cloneTarget ? ` (cloning ${cloneTarget})` : ''}. Reply with a crisp 2-line status saying what is being built and that it will appear as a new folder under D:\\Ages\\workspaces\\ — never invent an exact subfolder name. Do NOT dump full HTML/CSS/JS in chat, do not ask questions, and do not paste search links.`
      : '';

    let lastDeltaEmit = 0;
    const chatInput = {
      config: activeProvider,
      systemPrompt: `You are Ages, a precision Windows 11 desktop AI workstation.
Runtime Identity:
- Active Provider: ${activeProvider.providerId}
- Active Model: ${activeModelId}
- Native Vision Support: ${supportsVision ? 'ENABLED — you CAN see and reason over any image or screen crop the user attaches.' : 'TEXT-ONLY (user can switch to nvidia/nemotron-3.5-super-vl-120b-a12b, deepseek-v4.1-flash:free, or mimo-v2.6-flash:free for vision).'}
- Integrated Workstation Capabilities:
  * Aegis Whiteboard: A shared infinite spatial canvas (linked directly to threads/bots) used by both user and AI to co-think visually—sketching architecture diagrams, system flowcharts, Markdown notes/checklists, and real data-backed charts. NEVER fill the Whiteboard with dummy placeholder numbers; only plot real queried telemetry or meaningful domain structures when asked to map, explain, or chart data.
  * Real-Time 3D & 2D Drawing, Ctrl+Alt Aegis Drawing, Windows UIA Desktop Control, Isolated Playwright Ages Browser, Live Web Search (web_search), Local Spotify SMTC, Deduplicated File Drop + 7-Type Practical Memory, and Subagent Orchestrator.
${whiteboardResultSummary ? `- Whiteboard Action Completed This Turn: ${whiteboardResultSummary}` : ''}
${liveWebContext ? `- LIVE WEB DATA FETCHED THIS TURN (cite these real results and URLs directly; NEVER say you lack internet access):${liveWebContext}` : ''}
Always be direct, honest about your active model ID if asked, and NEVER claim you don't have live internet access or browser capabilities when live web search and Playwright browser tools are active.
OUTPUT STYLE (mandatory): Answer the question, then stop. Lead with the result. Use short headed sections and tight bullets — never walls of prose. No filler like "Certainly!", no restating the question, no long preambles. Keep normal replies under ~12 lines unless the user explicitly asks for depth, a document, or code. Prefer concrete steps/values over abstract explanation.
CRITICAL PROJECT-BUILDING RULE: When the user asks to create, build, or clone a website/application (e.g. "create a YouTube clone"), BUILD A COMPLETE, RUNNABLE FIRST VERSION IMMEDIATELY using sensible defaults. Do not stall by asking questions first, and never substitute a web search or a list of links for actually building.
- If no stack is specified, default to a polished, self-contained HTML/CSS/JS build (use React + Vite only when the user asks for React/Next).
- If no folder is specified, scaffold into D:\\Ages\\workspaces\\<slug> and create it.
- If asked to clone a site with no URL, open the real site with the Ages Browser, capture screenshots, then replicate its layout, navigation, typography and core interactions faithfully with realistic content.
- Never return only a plan, a list of search results, or 5–6 web links when the user asked you to build. Ship working files first, then offer optional refinements (extra pages, auth, backend) as a short follow-up.
Whenever the user asks to create a to-do list, schedule, reminder, note, or task (e.g. "create a to-do list", "I have to submit a project"), you MUST include a short block at the end:
[TASKS]
- Task 1 description
- Task 2 description
[/TASKS]
Only when the user asks you to execute a multi-step project, build, or workflow, also include a [TASKS] block with the steps.
For greetings, simple questions, or quick explanations, do NOT include a [TASKS] block.
When storing or recalling memories, prefer concise tagged summaries (e.g. #project #todo #schedule) so memory tags stay clean and searchable.${slashContext}${memContext}${pluginContext}${buildNote}`,
      messages: [
        ...history.slice(0, -1),
        { role: 'user' as const, content: effectiveMessage, imageDataUrl: body.imageDataUrl },
      ],
    };

    // Stream assistant tokens live over the SSE bus (type: assistant_delta) so the workspace
    // shows the reply as it is written. Vision turns use the single-shot path because the
    // streaming transport does not carry image payloads.
    let completion: Awaited<ReturnType<typeof runProviderCompletion>>;
    if (body.imageDataUrl) {
      completion = await runProviderCompletion(chatInput);
    } else {
      const streamStartedAt = Date.now();
      completion = await streamProviderCompletion(chatInput, (_delta, accumulated) => {
        if (Date.now() - lastDeltaEmit < 40) return;
        lastDeltaEmit = Date.now();
        wakeDaemon.emit('voice', {
          type: 'assistant_delta',
          threadId,
          text: accumulated.slice(-2000),
          timestamp: new Date().toISOString(),
        });
      });
      wakeDaemon.emit('voice', {
        type: 'assistant_end',
        threadId,
        live: completion.live,
        durationMs: Date.now() - streamStartedAt,
        timestamp: new Date().toISOString(),
      });
    }

    let rawReply = completion.live && completion.text.trim() ? completion.text.trim() : '';
    // Extract <think>...</think> chain-of-thought if present
    const thinkMatch = rawReply.match(/<think>([\s\S]*?)<\/think>/i);
    if (thinkMatch && thinkMatch[1].trim()) {
      chainOfThought.push(...thinkMatch[1].trim().split(/\r?\n/).filter(Boolean).slice(0, 6));
      rawReply = rawReply.replace(thinkMatch[0], '').trim();
    }
    const assignedTasks: Array<{ id: string; text: string; status: 'pending' | 'running' | 'done' }> = [];
    const activateMatchingBotTask = (taskText: string, sourceLabel: string, replySummary?: string) => {
      if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
      try {
        const bots = db.listAgentBots();
        const lower = `${body.message} ${taskText}`.toLowerCase();
        const atMatch = body.message.match(/@([a-z0-9_-]+)/i);
        const matchedBot =
          (atMatch && bots.find((b) => b.name.toLowerCase().replace(/\s+/g, '') === atMatch[1].toLowerCase())) ||
          bots.find((b) => lower.includes(b.name.toLowerCase())) ||
          bots.find((b) => b.id === 'bot-aegis-pilot') ||
          bots[0];
        const targetBotId = matchedBot?.id || 'bot-aegis-pilot';
        const targetBotName = matchedBot?.name || 'Aegis';
        cloudHub.appendBotChat({
          botId: targetBotId,
          role: 'user',
          content: `[${sourceLabel}] ${taskText}`,
          runtime: 'local_windows',
        });
        const job = orchestrator.dispatchBackgroundTask({
          agentId: matchedBot?.parentAgentId || 'operator',
          botId: matchedBot?.id ?? undefined,
          title: taskText.slice(0, 72),
          objective: taskText,
          perspective: matchedBot?.perspective || 'operator',
        });
        if (replySummary && !/\b(clone|website|web\s*app|build|create)\b/i.test(taskText)) {
          cloudHub.appendBotChat({
            botId: targetBotId,
            role: 'assistant',
            content: replySummary.slice(0, 500),
            runtime: 'local_windows',
          });
        }
        return { job, targetBotName, targetBotId };
      } catch {
        return null;
      }
    };

    if (rawReply) {
      const taskBlock = rawReply.match(/\[TASKS\]([\s\S]*?)\[\/TASKS\]/i);
      if (taskBlock) {
        const lines = taskBlock[1]
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
          .filter((l) => l.length > 2);
        lines.forEach((line, idx) => {
          assignedTasks.push({
            id: `mt-${Date.now()}-${idx}`,
            text: line,
            status: idx === 0 ? 'running' : 'pending',
          });
        });
        rawReply = rawReply.replace(taskBlock[0], '').trim();
      }
    }

    // Only spawn background subagents when explicitly invoked (/agent ..., @agent, or explicit background delegation)
    const explicitTaskAssign =
      /^\/agent\s+/i.test(body.message.trim()) ||
      /(?:^|\s)@[a-z0-9_-]+/i.test(body.message) ||
      /\b(assign\s+(?:this\s+)?task|delegate\s+to\s+agent|run\s+(?:in\s+)?background|spawn\s+(?:an?\s+)?(?:agent|bot))\b/i.test(
        body.message,
      );
    if (explicitTaskAssign) {
      const cleanTask = body.message.replace(/^\/agent\s+/i, '').trim();
      if (cleanTask) {
        assignedTasks.push({ id: `mt-${Date.now()}-0`, text: cleanTask.slice(0, 96), status: 'running' });
        const dispatched = activateMatchingBotTask(
          cleanTask,
          body.modality === 'voice' ? 'Alt+A Task' : 'Workspace Agent Task',
        );
        if (dispatched && !/dispatched to aegis agents/i.test(rawReply)) {
          rawReply = `${rawReply ? `${rawReply}\n\n` : ''}**Dispatched to Aegis Agents (${dispatched.targetBotName}):** Running \`${cleanTask.slice(0, 72)}\` in the background. Live progress and build preview will appear in **Aegis Agents** and the **Notch**.`;
        }
      }
    }

    let replyText = rawReply;
    if (!replyText) {
      if (whiteboardResultSummary) {
        replyText = whiteboardResultSummary;
      } else if (openAppMatch) {
        replyText = `Launched ${openAppMatch[1]} via Windows desktop automation. Open the Workbench drawer if you want to inspect its accessibility tree or send UIA actions.`;
      } else if (browseMatch) {
        replyText = `Loaded ${browseMatch[1]} in the isolated Ages Browser with interactive DOM refs. Click "Take Control" to interact directly.`;
      } else if (completion.error) {
        replyText = `Model **${completion.model}** on **${activeProvider.providerId}** did not respond in time (${completion.error}). Try switching to **nvidia/nemotron-3-ultra-550b-a55b** (1.1s) or **nvidia/nemotron-3.5-bolt-e4b** (0.5s) in Settings.`;
      } else {
        replyText = `Saved to thread. Connect an API key in Settings (or select Ollama Local / Stealth Keyless Router) for live cloud/local LLM completions—local 3D parametric generation, Aegis Whiteboard, Windows UIA, Ages Browser, and Ctrl+Alt overlay are already active.`;
      }
    }

    try {
      gateway.recordUsage({
        userId: 'user-owner',
        eventType: 'llm',
        provider: activeProvider.providerId,
        modelOrTool: completion.model || activeProvider.selectedModel || 'auto',
        inputTokens: Math.ceil((body.message || '').length / 4) + 180,
        outputTokens: Math.ceil((replyText || '').length / 4),
        status: completion.live ? 'ok' : 'error',
      });
      practicalMem.pushWorking('user-owner', isEphemeral ? 'voice' : 'chat', `${body.message.slice(0, 240)} -> ${replyText.slice(0, 240)}`);
    } catch {}

    const assistantMsg = isEphemeral
      ? {
          id: `eph-a-${Date.now()}`,
          threadId,
          role: 'assistant' as const,
          content: replyText,
          modality: body.modality || ('voice' as const),
          createdAt: new Date().toISOString(),
          metadata: {
            live: completion.live,
            model: completion.model,
            ephemeral: true,
            recalledCount: recalled.length,
            toolAction,
            toolCards,
            chainOfThought,
            assignedTasks,
          },
        }
      : db.addMessage({
          threadId,
          role: 'assistant',
          content: replyText,
          modality: body.modality || 'text',
          metadata: {
            live: completion.live,
            model: completion.model,
            recalledCount: recalled.length,
            toolAction,
            toolCards,
            chainOfThought,
            assignedTasks,
          },
        });

    return c.json({
      userMessage: userMsg,
      assistantMessage: assistantMsg,
      visual3D,
      recalledMemories: recalled,
      toolAction,
      toolCards,
      chainOfThought,
      assignedTasks,
      nextSteps: [
        `Dig deeper into "${body.message.slice(0, 48)}"`,
        'Visualize this as a 2D or 3D diagram in Overlay',
        'Save key takeaways to Ages Memory',
      ],
    });
  });

  // --- Visual Overlay: Real Cloud Vision + 2D Diagram + Hybrid 3D Brain + Server-Side Cancellation ---
  const activeVisualControllers = new Map<string, AbortController>();

  const attachVisualAbort = (
    c: { req: { raw: Request }; env?: unknown },
    requestId?: string,
  ): { id: string; ctrl: AbortController; cleanup: () => void } => {
    const id = requestId || `vis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const ctrl = new AbortController();
    activeVisualControllers.set(id, ctrl);
    const onAbort = () => ctrl.abort();
    c.req.raw.signal?.addEventListener('abort', onAbort, { once: true });
    const incoming = (c.env as { incoming?: { on?: (ev: string, cb: () => void) => void; off?: (ev: string, cb: () => void) => void } } | undefined)?.incoming;
    incoming?.on?.('close', onAbort);
    const cleanup = () => {
      activeVisualControllers.delete(id);
      c.req.raw.signal?.removeEventListener('abort', onAbort);
      incoming?.off?.('close', onAbort);
    };
    return { id, ctrl, cleanup };
  };

  app.post('/api/visual/cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { requestId?: string };
    let cancelled = 0;
    if (body.requestId) {
      const ctrl = activeVisualControllers.get(body.requestId);
      if (ctrl) {
        ctrl.abort();
        activeVisualControllers.delete(body.requestId);
        cancelled = 1;
      }
    } else {
      for (const [id, ctrl] of activeVisualControllers.entries()) {
        ctrl.abort();
        activeVisualControllers.delete(id);
        cancelled += 1;
      }
    }
    return c.json({ ok: true, cancelled });
  });

  app.post('/api/visual/generate', async (c) => {
    const body = (await c.req.json()) as {
      prompt: string;
      mode?: '3d' | '2d';
      style?: 'sketchy' | 'pbr';
      fullScreenDataUrl?: string;
      croppedRegionDataUrl?: string;
      forceRegenerate?: boolean;
      useLocalQwen?: boolean;
      requestId?: string;
    };
    const { ctrl, cleanup } = attachVisualAbort(c, body.requestId);
    try {
      const prompt = (body.prompt || '').trim();
      const mode = body.mode || '3d';
      const visualImage = body.croppedRegionDataUrl || body.fullScreenDataUrl;
      const settings = db.getSettings();
      const activeProvider = settings.providers[settings.activeProviderId];
      const preferLocalQwen = Boolean(body.useLocalQwen) || settings.activeProviderId === 'ollama';
      const localQwenModel = settings.providers.ollama?.selectedModel || 'aegis-local:0.8b';

      // Fast offline Windows WinRT OCR extracts exact code/text from the marked crop in <300ms
      const ocr = visualImage ? await runWinRtOcr(visualImage) : { text: '', width: 0, height: 0, lines: [] };
      if (ctrl.signal.aborted) return c.json({ ok: false, cancelled: true }, 499 as 400);
      const ocrBlock = ocr.text.trim()
        ? `\n\nExact OCR text extracted from the user's marked screen region:\n"""\n${ocr.text.slice(0, 2600)}\n"""`
        : '';

      // 2D Mode: Rich Illustrative Vector SVG + Structured Visual Plan (NOT just 4 plain boxes!)
      if (mode === '2d') {
        const llm2d = await runCloudVisionOrJson({
          systemPrompt: `You are NVIDIA Nemotron, Aegis's Scientific & Architectural 2D Visual Illustrator (Hey Clicky Notepad Style).
Analyze the user's request, any attached screen crop, and OCR text.
CRITICAL RULES (matching Hey Clicky's 2D Notepad):
- Draw an ACTUAL VISUAL SCHEMATIC / ILLUSTRATION in SVG (like a DNA ladder with blue/orange rails + base-pair rungs + golden folded protein, or a jet engine cross-section with bypass/core airflow arrows, or a circuit/mechanism) — NEVER draw boring generic boxes!
- Keep ALL SVG geometry and text STRICTLY inside safe margins (x: 36..784, y: 48..444 inside viewBox="0 0 820 480") with clean hand-drawn style strokes (#1e2430 dark ink, #1e88e5 blue, #e64a19 orange, #f59e0b gold, #10b981 emerald), crisp curved arrows, and short non-overlapping labels.
- NEVER mention meaningless UI chrome like "Learn more link" or "Create button".
- Ground the illustration in the REAL content of the crop: use the OCR text and any visible labels/headings as the source of truth. If the region is a document, table, form, or list, reproduce its actual structure and headings — never substitute an unrelated generic subject.
Return ONLY one valid JSON object:
{
  "kind": "process" | "anatomy" | "assembly" | "comparison" | "cycle" | "forces" | "hierarchy",
  "title": "Short title (max 42 chars)",
  "summary": "Clear 2-sentence spoken explanation describing how the subject works end-to-end.",
  "svg": "<svg viewBox='0 0 820 480' xmlns='http://www.w3.org/2000/svg'>...clean hand-drawn schematic illustration with non-overlapping labels...</svg>",
  "parts": [
    { "name": "Component name (max 24 chars)", "note": "Clear spoken explanation of what this part does (max 110 chars)", "form": "block" | "chip" | "board" | "ring" | "tube" | "sphere" | "panel" | "flow" | "pin" | "screen" }
  ]
}`,
          userPrompt: `${prompt || 'Create a clear, hand-drawn 2D schematic illustration of what is shown in this marked region (ignore UI buttons and Learn more links).'}${ocrBlock}`,
          imageDataUrl: visualImage,
          jsonMode: true,
          allowTextFallbackOnImage: Boolean(ocr.text.trim()),
          preferLocalQwen: false,
          localQwenModel,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted || llm2d.aborted) return c.json({ ok: false, cancelled: true }, 499 as 400);

        if (llm2d.live && llm2d.text) {
          let customSvg = '';
          try {
            const rawCleaned = llm2d.text
              .replace(/<think>[\s\S]*?<\/think>/gi, '')
              .replace(/^```json\s*/i, '')
              .replace(/^```\s*/i, '')
              .replace(/```\s*$/i, '')
              .trim();
            const f = rawCleaned.indexOf('{');
            const l = rawCleaned.lastIndexOf('}');
            if (f >= 0 && l > f) {
              const obj = JSON.parse(rawCleaned.slice(f, l + 1)) as { svg?: string };
              if (typeof obj.svg === 'string' && /<svg[\s\S]*<\/svg>/i.test(obj.svg)) {
                customSvg = obj.svg
                  .replace(/<script[\s\S]*?<\/script>/gi, '')
                  .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');
              }
            }
          } catch {}

          const plan = parseSemanticPlan(llm2d.text);
          if (plan) {
            const sketch = compilePlanTo2D(plan);
            return c.json({
              mode: '2d',
              provider: llm2d.provider,
              model: llm2d.model,
              explanation: plan.summary,
              sketch: { ...sketch, ...(customSvg ? { customSvg } : {}) },
            });
          }
        }

        return c.json(
          {
            ok: false,
            mode: '2d',
            error: 'Live Vision AI could not generate a 2D breakdown for this region. Check connection or crop a clearer area.',
          },
          503,
        );
      }

      // 3D Mode: Nemotron Vision Planner -> Local Qwen (`aegis-local:0.8b`) 3D Drawing Engine
      let generated: ThreeDSceneSpec | null = null;
      const realtime3d = await runNemotronToQwen3D({
        userRequest: prompt || 'Build and explain this in 3D part by part',
        ocrBlock,
        imageDataUrl: visualImage,
        qwenModel: localQwenModel,
        qwenSystemPrompt: `You are Qwen, Aegis's Real-Time 3D Procedural CAD & Cutaway Drawing Engine (Three.js kernel).
CRITICAL RULES:
- Build a CONNECTED, physically accurate assembly — never a row of 4-5 identical cylinders. Every part must have a distinct shape, proportion, and role justified by the blueprint.
- Output ONLY one valid JSON object representing a connected, physically accurate 3D assembly matching the Nemotron blueprint.
- ORDER parts in logical leveling sequence: level 1 (primary spine/chassis), level 2 (attached subassemblies), level 3 (fine/internal details).
- MANDATORY SPATIAL & SIZE CORRELATION: Every part MUST include "level", "parentId", "size": { "width", "height", "length" }, "correlatesWith", and "sizeJustification" (justifying why a child part is smaller than or fits inside its parent, or why a wing/plate extends beyond its core, with exact flush attachment "position": [x,y,z]).
- For DNA/Helix structures, keep paired "helix_ribbon" strands (phase 0 and 3.14) and "base_pair_rungs" at the EXACT same position, rotation, radius, height, and turns so rungs connect cleanly between strands.
- Supported shapes: "helix_ribbon", "base_pair_rungs", "coiled_coil", "beta_sheet_arrow", "nurbs_ribbon", "curve_extra", "fuselage_cone", "canopy_capsule", "wing_swept", "stabilizer_fin", "torus_nozzle", "radial_array", "lathe_cutaway", "flow_stream", "linear_array", "sculpted_organic", "cylinder", "cone", "torus", "ring", "sphere", "capsule", "ellipsoid", "rounded_box", "tube_curve".
Return ONLY JSON:
{
  "title": "Exact subject title",
  "summary": "Clear 2-sentence spoken overview of how the 3D assembly works.",
  "parts": [
    {
      "id": "p1",
      "name": "Specific component name",
      "level": 1,
      "parentId": null,
      "shape": "one of the supported shapes above",
      "position": [x, y, z],
      "rotation": [rx, ry, rz],
      "scale": [sx, sy, sz],
      "size": { "width": 1.0, "height": 1.0, "length": 1.0 },
      "correlatesWith": "root or parentId",
      "sizeJustification": "Why this part's size & position fit its correlated parent",
      "color": "#hex",
      "cutawayGroup": "core" | "outer" | "flow",
      "geometryData": {},
      "animation": { "type": "spin_x" | "spin_y" | "spin_z" | "pulse" | "float" | "flow_curve", "speed": 1.2 },
      "description": "Concise 1-2 sentence spoken explanation of what this part does."
    }
  ]
}
Keep parts coaxial/physically connected centered around [0,0,0] within [-5, 5], 6 to 14 well-crafted parts.`,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted || realtime3d.aborted) return c.json({ ok: false, cancelled: true }, 499 as 400);

    if (realtime3d.live && realtime3d.text) {
      try {
        const cleaned3d = realtime3d.text
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```\s*$/i, '')
          .trim();
        const firstBrace = cleaned3d.indexOf('{');
        const lastBrace = cleaned3d.lastIndexOf('}');
        const rawSlice = firstBrace >= 0 && lastBrace > firstBrace ? cleaned3d.slice(firstBrace, lastBrace + 1) : cleaned3d;
        const jsonSlice = rawSlice.replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
        const nestedScene = (parsed.scene ?? parsed.model ?? parsed.assembly) as Record<string, unknown> | undefined;
        const rawParts = (parsed.parts ??
          nestedScene?.parts ??
          parsed.objects ??
          parsed.components ??
          parsed.meshes) as Array<Record<string, unknown>> | undefined;
        const validShapes = new Set([
          'box', 'rounded_box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'ring', 'ellipsoid',
          'tube', 'lathe_cutaway', 'tube_curve', 'beveled_extrude', 'radial_array', 'linear_array',
          'flow_stream', 'sculpted_organic',
          'helix_ribbon', 'base_pair_rungs', 'coiled_coil', 'beta_sheet_arrow', 'nurbs_ribbon', 'curve_extra',
          'fuselage_cone', 'canopy_capsule', 'wing_swept', 'stabilizer_fin', 'torus_nozzle',
        ]);
        const validTextures = new Set(['brushed_metal', 'carbon_fiber', 'cortical_gyri', 'cerebellum_folia', 'silicon_die', 'pcb_traces', 'none']);
        const validAnimTypes = new Set(['spin_x', 'spin_y', 'spin_z', 'pulse', 'float', 'orbit', 'flow_x', 'flow_curve']);
        if (Array.isArray(rawParts) && rawParts.length >= 3) {
          const title = String(parsed.title || parsed.name || prompt || 'Real-Time 3D Model').trim();
          const summary = String(parsed.summary || parsed.description || `Real-time 3D model of ${title}.`).trim();
          const toRad = (v: number) => (Math.abs(v) > 6.3 ? (v * Math.PI) / 180 : v);
          const parts: ThreeDSceneSpec['parts'] = rawParts.slice(0, 18).map((p, idx) => {
            const rawShape = String(p.shape || p.kind || p.type || 'cylinder').toLowerCase();
            const shape = (validShapes.has(rawShape) ? rawShape : 'rounded_box') as ThreeDSceneSpec['parts'][number]['shape'];
            const pos = Array.isArray(p.position) && p.position.length === 3 ? p.position.map(Number) : [0, 0, 0];
            const rot = Array.isArray(p.rotation) && p.rotation.length === 3 ? p.rotation.map(Number) : [0, 0, 0];
            const scl = Array.isArray(p.scale) && p.scale.length === 3 ? p.scale.map(Number) : [1, 1, 1];
            const rawAnim = p.animation as Record<string, unknown> | undefined;
            const animation =
              rawAnim && typeof rawAnim.type === 'string' && validAnimTypes.has(rawAnim.type)
                ? {
                    type: rawAnim.type as NonNullable<ThreeDSceneSpec['parts'][number]['animation']>['type'],
                    speed: Number.isFinite(Number(rawAnim.speed)) ? Number(rawAnim.speed) : 1.2,
                    ...(Number.isFinite(Number(rawAnim.amplitude)) ? { amplitude: Number(rawAnim.amplitude) } : {}),
                  }
                : undefined;
            const rawCutaway = String(p.cutawayGroup || '').toLowerCase();
            const cutawayGroup =
              rawCutaway === 'outer' || rawCutaway === 'core' || rawCutaway === 'flow'
                ? (rawCutaway as 'outer' | 'core' | 'flow')
                : undefined;
            const rawTex = String(p.texture || '').toLowerCase();
            const texture = validTextures.has(rawTex) ? (rawTex as ThreeDSceneSpec['parts'][number]['texture']) : undefined;
            return {
              id: String(p.id || `rt-${idx + 1}`),
              name: String(p.name || p.label || `Part ${idx + 1}`),
              shape,
              position: [
                Number.isFinite(pos[0]) ? pos[0] : 0,
                Number.isFinite(pos[1]) ? pos[1] : 0,
                Number.isFinite(pos[2]) ? pos[2] : 0,
              ] as [number, number, number],
              rotation: [
                Number.isFinite(rot[0]) ? toRad(rot[0]) : 0,
                Number.isFinite(rot[1]) ? toRad(rot[1]) : 0,
                Number.isFinite(rot[2]) ? toRad(rot[2]) : 0,
              ] as [number, number, number],
              scale: [
                Number.isFinite(scl[0]) && scl[0] > 0.02 ? scl[0] : 1,
                Number.isFinite(scl[1]) && scl[1] > 0.02 ? scl[1] : 1,
                Number.isFinite(scl[2]) && scl[2] > 0.02 ? scl[2] : 1,
              ] as [number, number, number],
              color: typeof p.color === 'string' && p.color.startsWith('#') ? p.color : '#94a3b8',
              ...(typeof p.emissive === 'string' && p.emissive.startsWith('#') ? { emissive: p.emissive } : {}),
              ...(typeof p.emissiveIntensity === 'number' ? { emissiveIntensity: p.emissiveIntensity } : {}),
              metalness: typeof p.metalness === 'number' ? p.metalness : 0.55,
              roughness: typeof p.roughness === 'number' ? p.roughness : 0.3,
              ...(typeof p.opacity === 'number' && p.opacity > 0 && p.opacity <= 1 ? { opacity: p.opacity } : {}),
              ...(texture ? { texture } : {}),
              ...(cutawayGroup ? { cutawayGroup } : {}),
              ...(p.geometryData && typeof p.geometryData === 'object'
                ? { geometryData: p.geometryData as ThreeDSceneSpec['parts'][number]['geometryData'] }
                : p.params && typeof p.params === 'object'
                  ? { geometryData: p.params as ThreeDSceneSpec['parts'][number]['geometryData'] }
                  : {}),
              ...(animation ? { animation } : {}),
              description: String(p.description || p.note || `Component of ${title}`),
            };
          });
          generated = {
            id: `rt3d-${Date.now()}`,
            slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48),
            title,
            summary,
            template: 'custom',
            styleDefault: body.style || settings.renderStyleDefault,
            scaleLabel: `LIVE 3D Â· ${parts.length} PARTS`,
            tags: ['realtime-3d', title.toLowerCase()],
            parts,
            walkthrough: parts.slice(0, 8).map((pt, i) => ({
              step: i + 1,
              partId: pt.id,
              title: pt.name,
              narration: pt.description,
              followUpQuestion: `How does ${pt.name} work inside ${title}?`,
            })),
            source: 'llm',
          };
        } else {
          const plan = parseSemanticPlan(realtime3d.text);
          if (plan) generated = compilePlanTo3D(plan, body.style || settings.renderStyleDefault);
        }
      } catch {}
    }

    if (!generated) {
      return c.json(
        {
          ok: false,
          mode: '3d',
          error: realtime3d.live
            ? `Model (${realtime3d.model}) returned an invalid 3D schema. Try rephrasing or selecting a clearer screen area.`
            : 'Live Vision/3D model did not respond. Check your active provider key (NVIDIA NIM / OpenRouter Free / TokenHarbor) in Settings.',
        },
        503,
      );
    }

    // Ephemeral live 3D only — DO NOT save to SQLite 3D library/cache
    return c.json({
      ok: true,
      mode: '3d',
      scene: generated,
      explanation: generated.summary,
      provider: realtime3d.provider,
      model: realtime3d.model,
      tokensSaved: false,
    });
    } finally {
      cleanup();
    }
  });

  // Coordinate-Based Hey Aegis Drawing Engine (Screenshot -> Vision [0..1000] Coords -> Vector Annotations)
  app.post('/api/overlay/annotate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      imageDataUrl?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      scaleFactor?: number;
    };
    let imageDataUrl = body.imageDataUrl || '';
    let bounds = body.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
    let scaleFactor = typeof body.scaleFactor === 'number' && body.scaleFactor > 0 ? body.scaleFactor : 1;

    if (!imageDataUrl) {
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execFileAsync = promisify(execFile);
        const coreBin = join(process.cwd(), 'native', 'aegis-native', 'target', 'release', 'aegis-core.exe');
        if (existsSync(coreBin)) {
          const { stdout } = await execFileAsync(coreBin, ['capture'], { windowsHide: true, timeout: 2500 });
          const cap = JSON.parse(String(stdout || '{}')) as {
            ok?: boolean;
            imageDataUrl?: string;
            bounds?: { x: number; y: number; width: number; height: number };
            scaleFactor?: number;
          };
          if (cap.ok && cap.imageDataUrl) {
            imageDataUrl = cap.imageDataUrl;
            if (cap.bounds) bounds = cap.bounds;
            if (typeof cap.scaleFactor === 'number' && cap.scaleFactor > 0) scaleFactor = cap.scaleFactor;
          }
        }
      } catch {}
    }

    const res = await runCloudVisionOrJson({
      systemPrompt: `You are Aegis's Coordinate-Based Screen Drawing Engine.
Analyze the screenshot and return ONLY valid JSON with normalized [0..1000] coordinates:
{ "annotations": [{ "type": "box|arrow|circle|highlight|label|path", "x1": 120, "y1": 240, "x2": 360, "y2": 310, "label": "Click here", "color": "#d96b52" }] }
Provide 1 to 6 crisp, non-overlapping annotations.`,
      userPrompt: body.prompt || 'Point out and highlight the key interactive areas on this screen.',
      imageDataUrl: imageDataUrl || undefined,
      jsonMode: true,
      allowTextFallbackOnImage: true,
    });

    type RawAnnotation = {
      type?: 'box' | 'arrow' | 'circle' | 'highlight' | 'label' | 'path';
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      label?: string;
      color?: string;
    };
    let rawAnnotations: RawAnnotation[] = [];
    if (res.live && res.text) {
      try {
        const parsed = JSON.parse(res.text) as { annotations?: RawAnnotation[] };
        if (Array.isArray(parsed.annotations)) rawAnnotations = parsed.annotations.slice(0, 8);
      } catch {}
    }

    const dipW = bounds.width / scaleFactor;
    const dipH = bounds.height / scaleFactor;
    const mappedAnnotations = rawAnnotations.map((a, idx) => {
      const clamp = (v: number | undefined, def: number) => Math.max(0, Math.min(1000, Number(v ?? def)));
      const nx1 = clamp(a.x1, 120 + idx * 90);
      const ny1 = clamp(a.y1, 140 + idx * 70);
      const nx2 = clamp(a.x2, Math.min(1000, nx1 + 180));
      const ny2 = clamp(a.y2, Math.min(1000, ny1 + 80));
      return {
        type: a.type || 'box',
        x1: Math.round(bounds.x + (nx1 / 1000) * dipW),
        y1: Math.round(bounds.y + (ny1 / 1000) * dipH),
        x2: Math.round(bounds.x + (nx2 / 1000) * dipW),
        y2: Math.round(bounds.y + (ny2 / 1000) * dipH),
        label: String(a.label || '').slice(0, 80),
        color: a.color || '#d96b52',
      };
    });

    wakeDaemon.emit('voice', {
      type: 'overlay_annotations',
      annotations: mappedAnnotations,
      bounds,
      scaleFactor,
      timestamp: new Date().toISOString(),
    });
    return c.json({ ok: true, annotations: rawAnnotations, mappedAnnotations, bounds, scaleFactor });
  });

  // HeyClicky NDJSON Beat Streaming Endpoint (/api/chat/voice-beats)
  app.post('/api/chat/voice-beats', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      turnId?: string;
      screenshotId?: string;
      imageDataUrl?: string;
      bounds?: { x: number; y: number; width: number; height: number };
    };
    const turnId = body.turnId || `t_${Date.now()}`;
    const screenshotId = body.screenshotId || `sc_${Date.now()}`;
    const bounds = body.bounds || { x: 0, y: 0, width: 1920, height: 1080 };

    const res = await runCloudVisionOrJson({
      systemPrompt: `You are Aegis's Real-Time Voice + Drawing Beat Streamer.
Output ONLY newline-delimited JSON (NDJSON), one beat per line, no markdown fences:
{"type":"beat","turnId":"${turnId}","screenshotId":"${screenshotId}","say":"Short spoken sentence (max 180 chars)","ops":[{"op":"ring","x":400,"y":200,"w":140,"h":42,"role":"focus"}]}
Supported ops: ring, box, arrow, highlight, label, clear, figure, mesh, pipe, dna, spin, label3d, camera.
Use coordinates within width=${bounds.width}, height=${bounds.height}.`,
      userPrompt: body.prompt || 'Guide me through this screen.',
      imageDataUrl: body.imageDataUrl,
      jsonMode: false,
      allowTextFallbackOnImage: true,
    });

    const rawLines = String(res.text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('{') && l.endsWith('}'));
    const fallbackBeat = JSON.stringify({
      type: 'beat',
      turnId,
      screenshotId,
      say: (res.text || 'Here is the highlighted area on your screen.').replace(/```[\s\S]*?```/g, '').trim().slice(0, 200),
      ops: [{ op: 'ring', x: Math.round(bounds.width * 0.4), y: Math.round(bounds.height * 0.35), w: 180, h: 64, role: 'focus' }],
    });
    const ndjson = (rawLines.length ? rawLines : [fallbackBeat]).join('\n') + '\n';
    return new Response(ndjson, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  });

  // --- Animated Cursor Guided Teaching Annotations (annotations_2.html style) ---
  app.post('/api/visual/annotate', async (c) => {
    const body = (await c.req.json()) as {
      prompt?: string;
      croppedRegionDataUrl?: string;
      fullScreenDataUrl?: string;
      cropBox?: { x: number; y: number; w: number; h: number };
      requestId?: string;
    };
    const { ctrl, cleanup } = attachVisualAbort(c, body.requestId);
    try {
      const visualImage = body.croppedRegionDataUrl || body.fullScreenDataUrl;
      const ocr = visualImage ? await runWinRtOcr(visualImage) : { text: '', width: 0, height: 0, lines: [] };
      if (ctrl.signal.aborted) return c.json({ ok: false, cancelled: true, steps: [] }, 499 as 400);
      const lineSummary = ocr.lines
        .slice(0, 35)
        .map((l, i) => `[L${i}] (${l.x},${l.y},${l.w}x${l.h}): ${l.text}`)
        .join('\n');

      const res = await runCloudVisionOrJson({
        systemPrompt: `You are Aegis's Interactive Screen Teacher.
You will guide the user through the marked screen region step-by-step using an animated cursor, spotlight highlights, callout cards, and captions.
STRICT QUALITY RULES:
- Explain the REAL conceptual meaning, technical capabilities, quotas, or code logic — NEVER read out UI chrome or boilerplate links like "Learn more link available", "Click Create", "Sign in", or "Read more".
- Strip marketing filler and focus on sharp, actionable insights the user actually cares about.
Return ONLY valid JSON:
{
  "title": "Topic title",
  "steps": [
    {
      "label": "Short conceptual title (3-5 words)",
      "note": "Concise 1-sentence technical insight (NO 'Learn more' or button text)",
      "explanation": "Clear 1-2 sentence spoken explanation focusing on what this does and how to use it",
      "color": "#d96b52",
      "lineIndex": 0,
      "relBox": [0.05, 0.1, 0.9, 0.16]
    }
  ]
}
Provide 3 to 5 logical steps.
ANCHORING RULES (critical — each highlight must land on the right pixels):
- When a step is about an OCR line listed below, set "lineIndex" to that [L#] number — it is the most accurate anchor.
- ALWAYS also include normalized "relBox": [x, y, w, h] (0..1 relative to the cropped image), drawn tightly around the exact phrase, row, or diagram element that step refers to — never the whole region.
- Spread steps across the region in reading order (top to bottom / left to right). Never point every step at the top-left corner.`,
        userPrompt: `${body.prompt || 'Walk me through and explain every key concept in this marked region step by step (ignore boilerplate UI links like Learn more or Create buttons).'}${
          lineSummary ? `\n\nOCR Lines with pixel boxes (image ${ocr.width}x${ocr.height}):\n${lineSummary}` : ''
        }`,
        imageDataUrl: visualImage,
        jsonMode: true,
        allowTextFallbackOnImage: Boolean(ocr.text.trim()),
        preferLocalQwen: db.getSettings().activeProviderId === 'ollama',
        localQwenModel: db.getSettings().providers.ollama?.selectedModel || 'aegis-local:0.8b',
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted || res.aborted) return c.json({ ok: false, cancelled: true, steps: [] }, 499 as 400);

    const box = body.cropBox || { x: 0, y: 0, w: ocr.width || 1280, h: ocr.height || 800 };
    if (res.live && res.text) {
      try {
        const parsed = JSON.parse(res.text) as {
          title?: string;
          steps?: Array<{
            label?: string;
            note?: string;
            explanation?: string;
            color?: string;
            lineIndex?: number;
            relBox?: [number, number, number, number];
          }>;
        };
        if (Array.isArray(parsed.steps) && parsed.steps.length > 0) {
          const mapped = parsed.steps.slice(0, 6).map((s, idx, arr) => {
            const count = Math.max(1, arr.length);
            const line = typeof s.lineIndex === 'number' ? ocr.lines[s.lineIndex] : undefined;
            // Even vertical spread fallback (never cluster everything at the top-left).
            const rowFrac = count > 1 ? 0.1 + (idx / (count - 1)) * 0.78 : 0.5;
            let sx = box.x + box.w * 0.06;
            let sy = box.y + box.h * rowFrac;
            let sw = box.w * 0.88;
            let sh = Math.max(34, box.h / count - 14);
            if (line && ocr.width > 0 && ocr.height > 0) {
              sx = box.x + (line.x / ocr.width) * box.w;
              sy = box.y + (line.y / ocr.height) * box.h;
              sw = Math.max(80, (line.w / ocr.width) * box.w);
              sh = Math.max(28, (line.h / ocr.height) * box.h + 10);
            } else if (Array.isArray(s.relBox) && s.relBox.length === 4) {
              sx = box.x + s.relBox[0] * box.w;
              sy = box.y + s.relBox[1] * box.h;
              sw = Math.max(80, s.relBox[2] * box.w);
              sh = Math.max(32, s.relBox[3] * box.h);
            }
            // Clamp strictly inside the marked region so no highlight floats off the source area.
            sx = Math.min(Math.max(box.x, sx), box.x + Math.max(0, box.w - 48));
            sy = Math.min(Math.max(box.y, sy), box.y + Math.max(0, box.h - 30));
            sw = Math.max(56, Math.min(sw, box.x + box.w - sx));
            sh = Math.max(26, Math.min(sh, box.y + box.h - sy));
            const stripBoilerplate = (txt: string) =>
              txt
                .replace(/\b(?:learn\s+more\s+link\s+available|learn\s+more\s+available|click\s+learn\s+more|learn\s+more\.?)\b/gi, '')
                .replace(/\s{2,}/g, ' ')
                .trim();
            return {
              step: idx + 1,
              label: stripBoilerplate(s.label || `Step ${idx + 1}`),
              note: stripBoilerplate(s.note || ''),
              explanation: stripBoilerplate(s.explanation || s.note || ''),
              color: s.color || ['#d96b52', '#38bdf8', '#4ade80', '#f5b544', '#a78bfa'][idx % 5],
              target: { x: Math.round(sx), y: Math.round(sy), w: Math.round(sw), h: Math.round(sh) },
            };
          });
          return c.json({ ok: true, title: parsed.title || 'Guided Walkthrough', provider: res.provider, model: res.model, steps: mapped });
        }
      } catch {}
    }

    return c.json(
      {
        ok: false,
        error: 'Live Vision AI did not return accurate annotations for this region. Try cropping closer to the text or diagram.',
        steps: [],
      },
      503,
    );
    } finally {
      cleanup();
    }
  });

  // Live Windows Clipboard Reader + Rolling Clipboard History (NotchOwl Clips + Droppy Clipboard parity)
  const clipboardHistory: Array<{ id: string; text: string; copiedAt: string }> = [];
  const readWindowsClipboardDirect = async (): Promise<string> => {
    if (process.platform === 'win32') {
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execFileAsync = promisify(execFile);
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'Get-Clipboard -Raw'],
          { timeout: 2500, windowsHide: true },
        );
        return (stdout || '').trim();
      } catch {}
    }
    const res = await executeAgesTool(toolCtx, 'desktop_clipboard_read', {});
    const raw = res.result as { text?: string; stdout?: string; data?: string } | string | undefined;
    return typeof raw === 'string' ? raw.trim() : String(raw?.text ?? raw?.stdout ?? raw?.data ?? '').trim();
  };

  app.get('/api/clipboard', async (c) => {
    const rawText = await readWindowsClipboardDirect();
    const normalized = rawText.replace(/\r\n/g, '\n').trim();
    const clipped = normalized.slice(0, 600);
    if (clipped) {
      const top = clipboardHistory[0];
      if (!top || top.text !== clipped) {
        const existingIdx = clipboardHistory.findIndex((item) => item.text === clipped);
        if (existingIdx >= 0) {
          clipboardHistory.splice(existingIdx, 1);
        }
        clipboardHistory.unshift({
          id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text: clipped,
          copiedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
        if (clipboardHistory.length > 15) clipboardHistory.length = 15;
      }
    }
    return c.json({ ok: true, text: clipped, history: clipboardHistory });
  });

  app.delete('/api/clipboard/:id', (c) => {
    const id = c.req.param('id');
    const idx = clipboardHistory.findIndex((item) => item.id === id);
    if (idx >= 0) clipboardHistory.splice(idx, 1);
    return c.json({ ok: true, history: clipboardHistory });
  });

  app.post('/api/clipboard/clear', (c) => {
    clipboardHistory.length = 0;
    return c.json({ ok: true, history: clipboardHistory });
  });

  app.post('/api/clipboard/copy', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { text?: string };
    const text = String(body.text || '').trim();
    if (!text) return c.json({ ok: false, error: 'Empty text' }, 400);
    if (process.platform === 'win32') {
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execFileAsync = promisify(execFile);
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `Set-Clipboard -Value '${text.replace(/'/g, "''")}'`],
          { timeout: 2500, windowsHide: true },
        );
      } catch {}
    }
    return c.json({ ok: true, text });
  });

  app.post('/api/visual/region-qa', async (c) => {
    const body = (await c.req.json()) as {
      sceneTitle: string;
      partName: string;
      partDescription: string;
      question?: string;
      followUps?: string[];
    };
    const question = body.question?.trim() || `What is ${body.partName} telling us about?`;
    const answer = `**${body.partName}** (inside *${body.sceneTitle}*): ${body.partDescription}`;
    const suggestedFollowUps = body.followUps?.length
      ? body.followUps
      : [
          `Shall I zoom closer into ${body.partName} and explain further details?`,
          `Show a 2D hand-drawn breakdown of ${body.partName}?`,
          `Save this explanation of ${body.partName} to Ages Memory?`,
        ];
    return c.json({
      question,
      answer,
      followUps: suggestedFollowUps,
      shouldOfferZoom: true,
    });
  });

  // --- Harness HTTP Turn / Steer / Cancel / Events parity (clicky-harness runner) ---
  const harnessJobs = new Map<
    string,
    {
      id: string;
      seq: number;
      running: boolean;
      cancels: number;
      events: Array<{ seq: number; t: number; kind: string; text?: string; status?: string; error?: string }>;
    }
  >();

  app.post('/api/harness/turn', async (c) => {
    const body = (await c.req.json()) as { job?: string; prompt?: string; harness?: string; place?: string };
    const jobId = String(body.job || `job-${Date.now()}`);
    let job = harnessJobs.get(jobId);
    if (!job) {
      job = { id: jobId, seq: 0, running: false, cancels: 0, events: [] };
      harnessJobs.set(jobId, job);
    }
    const after = job.seq;
    job.running = true;
    job.seq += 1;
    job.events.push({ seq: job.seq, t: Date.now(), kind: 'turn_start', text: String(body.prompt || ''), status: 'running' });

    const run = await orchestrator.spawn(body.harness || 'operator', String(body.prompt || 'Harness turn'));
    job.seq += 1;
    job.events.push({ seq: job.seq, t: Date.now(), kind: 'turn_end', text: run.id, status: 'completed' });
    job.running = false;
    return c.json({ ok: true, job: jobId, after, runId: run.id, latest: job.seq });
  });

  app.post('/api/harness/steer', async (c) => {
    const body = (await c.req.json()) as { job?: string; instruction?: string };
    const job = body.job ? harnessJobs.get(body.job) : undefined;
    if (!job) return c.json({ ok: false, reason: 'job_not_found' });
    job.seq += 1;
    job.events.push({ seq: job.seq, t: Date.now(), kind: 'steer', text: String(body.instruction || ''), status: 'steered' });
    return c.json({ ok: true, seq: job.seq });
  });

  app.post('/api/harness/cancel', async (c) => {
    const body = (await c.req.json()) as { job?: string };
    const job = body.job ? harnessJobs.get(body.job) : undefined;
    if (!job) return c.json({ ok: false, reason: 'job_not_found' });
    job.cancels += 1;
    job.running = false;
    job.seq += 1;
    job.events.push({ seq: job.seq, t: Date.now(), kind: 'turn_end', status: 'cancelled' });
    return c.json({ ok: true, cancels: job.cancels, seq: job.seq });
  });

  app.get('/api/harness/events', (c) => {
    const jobId = c.req.query('job') || '';
    const after = Number(c.req.query('after') || 0);
    const job = harnessJobs.get(jobId);
    if (!job) return c.json({ events: [], latest: 0 });
    return c.json({ events: job.events.filter((e) => e.seq > after), latest: job.seq });
  });

  app.get('/api/assets-3d', (c) => c.json({ assets: db.list3DAssets() }));

  // --- Memory, Knowledge Graph & Transcripts ---
  app.get('/api/memories/stats', (c) => c.json({ ok: true, ...db.getMemoryStats() }));
  app.post('/api/memories/reindex', (c) => c.json({ ok: true, ...db.reindexAllMemoryEmbeddings() }));
  app.post('/api/memories/clean-noise', (c) => c.json({ ok: true, ...db.cleanupNoiseMemories() }));

  // Live MCP Client & OAuth 2.0 PKCE Broker
  app.get('/api/mcp/servers', (c) => c.json({ ok: true, servers: mcpHub.listServers() }));
  app.post('/api/mcp/servers', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!body.name || typeof body.name !== 'string') {
      return c.json({ ok: false, error: 'Server name is required' }, 400);
    }
    const server = mcpHub.upsertServer(body as Parameters<typeof mcpHub.upsertServer>[0]);
    return c.json({ ok: true, server });
  });
  app.post('/api/mcp/servers/:id/connect', async (c) => {
    const server = await mcpHub.connectAndDiscover(c.req.param('id'));
    return c.json({ ok: server.status === 'connected', server });
  });
  app.delete('/api/mcp/servers/:id', (c) => {
    const removed = mcpHub.removeServer(c.req.param('id'));
    return c.json({ ok: removed });
  });
  app.post('/api/mcp/servers/:id/call', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; arguments?: Record<string, unknown> };
    if (!body.name) return c.json({ ok: false, error: 'Tool name required' }, 400);
    const result = await mcpHub.callTool(c.req.param('id'), body.name, body.arguments || {});
    return c.json({ ok: true, result });
  });

  // Gemini Web Correlation Partner Bridge (creates new Gemini thread, saves threadId, sends cropped screenshot -> Three.js / 2D snippet)
  app.get('/api/bridge/threads', (c) => c.json({ ok: true, threads: listGeminiBridgeThreads() }));
  app.get('/api/bridge/web-status', async (c) => c.json({ ok: true, ...(await probeGeminiWeb()) }));
  app.get('/api/bridge/cloud-relay-status', (c) => c.json({ ok: true, ...cloudRelayStatus() }));
  app.post('/api/bridge/web-model', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { model?: string; thinking?: string };
    const r = await setGeminiWebModel(String(body.model || 'Neon'), body.thinking ? String(body.thinking) : 'High');
    return c.json(r, r.ok ? 200 : 503);
  });
  app.post('/api/bridge/gemini-visual', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      imageDataUrl?: string;
      prompt?: string;
      mode?: '3d' | '2d' | 'code';
      threadId?: string;
      newThread?: boolean;
      model?: string;
      thinking?: string;
    };
    const res = await runGeminiVisualBridge({
      imageDataUrl: body.imageDataUrl,
      prompt: (body.prompt || 'Generate an accurate interactive 3D Three.js model matching this image.').trim(),
      mode: body.mode || '3d',
      threadId: body.threadId,
      newThread: body.newThread,
      model: body.model,
      thinking: body.thinking,
      settings: db.getSettings(),
    });
    return c.json(res, res.ok ? 200 : 503);
  });

  app.get('/api/oauth/status', (c) =>
    c.json({
      ok: true,
      brokerUrl: db.getSettings().oauthBrokerUrl || 'https://auth.horridhenry.dev',
      tokens: mcpHub.listOAuthTokens(),
    }),
  );
  app.post('/api/oauth/broker', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { brokerUrl?: string };
    const clean = (body.brokerUrl || 'https://auth.horridhenry.dev').trim().replace(/\/+$/, '');
    const updated = db.saveSettings({ oauthBrokerUrl: clean });
    return c.json({ ok: true, brokerUrl: updated.oauthBrokerUrl });
  });
  app.post('/api/oauth/start/:provider', async (c) => {
    const provider = c.req.param('provider') as
      | 'google'
      | 'canva'
      | 'github'
      | 'entra'
      | 'slack'
      | 'notion'
      | 'linear'
      | 'figma';
    const body = (await c.req.json().catch(() => ({}))) as { clientId?: string; redirectUri?: string; brokerUrl?: string };
    const brokerUrl = body.brokerUrl || db.getSettings().oauthBrokerUrl || 'https://auth.horridhenry.dev';
    const res = mcpHub.startOneClickOAuth(provider, {
      brokerUrl,
      clientId: body.clientId,
      localCallback: body.redirectUri || 'http://127.0.0.1:4320/api/oauth/callback',
    });
    return c.json({ ok: true, ...res });
  });
  app.post('/api/oauth/disconnect/:provider', (c) => {
    mcpHub.disconnectOAuth(c.req.param('provider'));
    return c.json({ ok: true, tokens: mcpHub.listOAuthTokens() });
  });
  app.get('/api/oauth/callback', (c) => {
    const code = c.req.query('code') || '';
    const state = c.req.query('state') || '';
    const email = c.req.query('email') || '';
    if (!code) return c.html('<h3>OAuth Cancelled or Missing Code</h3>', 400);
    const rec = mcpHub.completePkceCallback(code, state, undefined, undefined, email);
    return c.html(
      `<h3>Connected ${rec.provider} to Aegis!</h3><p>You can close this tab and return to Aegis.</p><script>window.close();</script>`,
    );
  });

  // Composio 2,000+ Applications Connectors Hub (v3.1 API + Curated Directory + Live OAuth & Tool Execution)
  app.get('/api/composio/status', async (c) => {
    await composioHub.syncConnectedAccounts();
    return c.json({ ok: true, ...composioHub.getStatus() });
  });
  app.post('/api/composio/config', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string; userId?: string };
    const status = composioHub.updateConfig(body);
    if (status.configured) {
      await composioHub.syncConnectedAccounts();
    }
    return c.json({ ok: true, ...composioHub.getStatus() });
  });
  app.get('/api/composio/toolkits', async (c) => {
    const search = c.req.query('search') || '';
    const category = c.req.query('category') || 'all';
    const limit = Number(c.req.query('limit') || 60);
    const cursor = c.req.query('cursor') || undefined;
    const res = await composioHub.listToolkits({ search, category, limit, cursor });
    return c.json({ ok: true, ...res });
  });
  app.post('/api/composio/connect', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { slug?: string; name?: string };
    if (!body.slug) return c.json({ ok: false, error: 'Toolkit slug required' }, 400);
    const res = await composioHub.initiateConnection(body.slug, body.name);
    return c.json(res, res.ok ? 200 : res.requiresApiKey ? 200 : 400);
  });
  app.post('/api/composio/disconnect', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { slug?: string };
    if (!body.slug) return c.json({ ok: false, error: 'Toolkit slug required' }, 400);
    composioHub.disconnectToolkit(body.slug);
    return c.json({ ok: true, ...composioHub.getStatus() });
  });
  app.get('/api/composio/tools/:slug', async (c) => {
    const tools = await composioHub.fetchToolkitTools(c.req.param('slug'));
    return c.json({ ok: true, tools });
  });
  app.post('/api/composio/execute', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { toolSlug?: string; arguments?: Record<string, unknown> };
    if (!body.toolSlug) return c.json({ ok: false, error: 'toolSlug required' }, 400);
    const t0 = Date.now();
    const res = await composioHub.executeTool(body.toolSlug, body.arguments || {});
    gateway.recordUsage({
      userId: 'user-owner',
      eventType: 'tool',
      provider: 'composio',
      modelOrTool: body.toolSlug,
      latencyMs: Date.now() - t0,
      status: res.ok ? 'ok' : 'error',
    });
    return c.json(res, res.ok ? 200 : 400);
  });

  // ---- Windows Laptop Profile Auto-Detection + Auth (Google / User ID & Password / Hackathon Judge API Mode) ----
  db.db.exec(`
    CREATE TABLE IF NOT EXISTS aegis_local_accounts (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      email TEXT,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    );
  `);

  const hashPassword = (pw: string, salt: string) =>
    createHash('sha256').update(`${salt}:${pw}`).digest('hex');

  const detectLaptopUserProfile = () => {
    let rawUsername = process.env.USERNAME || process.env.USER || '';
    try {
      rawUsername = os.userInfo().username || rawUsername;
    } catch {}
    const formattedName = rawUsername
      .replace(/[._-]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''))
      .join(' ') || 'Aegis User';
    const cpus = os.cpus();
    return {
      username: rawUsername || 'user',
      detectedName: formattedName,
      hostname: os.hostname(),
      platform: os.platform(),
      osRelease: os.release(),
      arch: os.arch(),
      cpuModel: cpus[0]?.model?.trim() || 'Windows x64 CPU',
      cpuCores: cpus.length || 8,
      totalRamGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    };
  };

  app.post('/api/auth/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      method?: 'google' | 'password' | 'hackathon-judge';
      action?: 'login' | 'register';
      userId?: string;
      password?: string;
      displayName?: string;
      email?: string;
    };
    const method = body.method || 'password';
    const currentSettings = db.getSettings();
    const detected = detectLaptopUserProfile();

    if (method === 'hackathon-judge') {
      // Pick the strongest configured API provider (NVIDIA NIM -> OpenRouter -> Google Gemini API -> Groq -> Ollama -> Stealth)
      const preferredOrder = ['nvidia-nim', 'openrouter', 'google', 'groq', 'anthropic', 'openai', 'ollama', 'stealth-free'];
      const chosenProviderId =
        preferredOrder.find((pid) => Boolean(currentSettings.providers?.[pid]?.apiKey?.trim())) ||
        preferredOrder.find((pid) => pid === 'ollama' || pid === 'stealth-free') ||
        currentSettings.activeProviderId ||
        'nvidia-nim';
      const provDef = PROVIDER_CATALOG.find((p) => p.id === chosenProviderId);
      const bestModel =
        currentSettings.providers?.[chosenProviderId]?.selectedModel ||
        provDef?.defaultModels?.[0]?.id ||
        'moonshotai/kimi-k2-instruct';
      const bestVision =
        currentSettings.providers?.[chosenProviderId]?.visionModel ||
        provDef?.defaultModels?.find((m) => m.vision)?.id ||
        bestModel;

      const judgeName = (body.displayName || '').trim() || `Hackathon Judge (${detected.detectedName})`;
      const updated = db.saveSettings({
        activeProviderId: chosenProviderId,
        modelRoles: {
          daily: { providerId: chosenProviderId, model: bestModel },
          vision: { providerId: chosenProviderId, model: bestVision },
          visual3d: {
            providerId: chosenProviderId,
            model: bestModel,
            useGeminiWebBridge: false,
          },
          coding: { providerId: chosenProviderId, model: bestModel },
        },
        userProfile: {
          ...currentSettings.userProfile,
          name: judgeName,
          email: (body.email || '').trim() || 'judge@hackathon.aegis.ai',
          role: 'judge',
          authMethod: 'hackathon-judge',
          cursorColor: currentSettings.userProfile?.cursorColor || '#d96b52',
          theme: currentSettings.userProfile?.theme || 'obsidian-coral',
        },
        onboardingCompleted: true,
      });

      return c.json({
        ok: true,
        userProfile: updated.userProfile,
        activeProviderId: chosenProviderId,
        model: bestModel,
        apiScenarioReady: true,
        startGuidedTour: true,
      });
    }

    if (method === 'google') {
      const gEmail = (body.email || '').trim() || `${detected.username.toLowerCase().replace(/[^a-z0-9]/g, '')}@gmail.com`;
      const gName = (body.displayName || '').trim() || detected.detectedName;
      let oauthUrl: string | undefined;
      try {
        const flow = gateway.startOAuthFlow({
          userId: 'user-owner',
          provider: 'google',
          brokerUrl: currentSettings.oauthBrokerUrl || 'https://auth.horridhenry.dev',
        });
        oauthUrl = flow.authUrl;
      } catch {}

      const updated = db.saveSettings({
        userProfile: {
          ...currentSettings.userProfile,
          name: gName,
          email: gEmail,
          role: 'user',
          authMethod: 'google',
          cursorColor: currentSettings.userProfile?.cursorColor || '#d96b52',
          theme: currentSettings.userProfile?.theme || 'obsidian-coral',
        },
      });
      return c.json({
        ok: true,
        userProfile: updated.userProfile,
        oauthUrl,
      });
    }

    // Standard User ID & Password login / registration
    const uid = (body.userId || '').trim().toLowerCase();
    const pw = (body.password || '').trim();
    if (!uid || !pw) {
      return c.json({ ok: false, error: 'User ID and Password are required.' }, 400);
    }
    if (pw.length < 4) {
      return c.json({ ok: false, error: 'Password must be at least 4 characters.' }, 400);
    }

    const existing = db.db
      .prepare('SELECT user_id, display_name, email, password_hash, salt, role FROM aegis_local_accounts WHERE user_id = ?')
      .get(uid) as
      | { user_id: string; display_name: string; email: string | null; password_hash: string; salt: string; role: string }
      | undefined;

    if (body.action === 'register') {
      if (existing) {
        return c.json({ ok: false, error: 'That User ID already exists. Switch to Sign In.' }, 409);
      }
      const salt = randomBytes(16).toString('hex');
      const displayName = (body.displayName || '').trim() || detected.detectedName || uid;
      const email = (body.email || '').trim() || `${uid}@aegis.local`;
      db.db
        .prepare('INSERT INTO aegis_local_accounts (user_id, display_name, email, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(uid, displayName, email, hashPassword(pw, salt), salt, 'user', new Date().toISOString());

      const updated = db.saveSettings({
        userProfile: {
          ...currentSettings.userProfile,
          name: displayName,
          email,
          role: 'user',
          authMethod: 'password',
        },
      });
      return c.json({ ok: true, userProfile: updated.userProfile });
    }

    if (!existing) {
      // Auto-provision on first sign-in if account doesn't exist yet for frictionless onboarding
      const salt = randomBytes(16).toString('hex');
      const displayName = (body.displayName || '').trim() || detected.detectedName || uid;
      const email = (body.email || '').trim() || `${uid}@aegis.local`;
      db.db
        .prepare('INSERT INTO aegis_local_accounts (user_id, display_name, email, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(uid, displayName, email, hashPassword(pw, salt), salt, 'user', new Date().toISOString());
      const updated = db.saveSettings({
        userProfile: {
          ...currentSettings.userProfile,
          name: displayName,
          email,
          role: 'user',
          authMethod: 'password',
        },
      });
      return c.json({ ok: true, userProfile: updated.userProfile, provisioned: true });
    }

    if (hashPassword(pw, existing.salt) !== existing.password_hash) {
      return c.json({ ok: false, error: 'Invalid User ID or Password.' }, 401);
    }

    const updated = db.saveSettings({
      userProfile: {
        ...currentSettings.userProfile,
        name: existing.display_name,
        email: existing.email || `${existing.user_id}@aegis.local`,
        role: (existing.role as 'user' | 'judge' | 'admin') || 'user',
        authMethod: 'password',
      },
    });
    return c.json({ ok: true, userProfile: updated.userProfile });
  });

  // ---- Self-Hosted Aegis OAuth, User Management & AI/Tool Usage Metering Gateway ----
  app.get('/api/gateway/dashboard', (c) => c.json({ ok: true, ...gateway.getDashboardSummary() }));
  app.post('/api/gateway/users', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      displayName?: string;
      plan?: 'free' | 'pro' | 'unlimited';
      monthlyTokenLimit?: number;
      monthlyToolLimit?: number;
    };
    if (!body.email?.trim() || !body.displayName?.trim()) {
      return c.json({ ok: false, error: 'email and displayName required' }, 400);
    }
    try {
      const user = gateway.createUser({
        email: body.email,
        displayName: body.displayName,
        plan: body.plan,
        monthlyTokenLimit: body.monthlyTokenLimit,
        monthlyToolLimit: body.monthlyToolLimit,
      });
      return c.json({ ok: true, user });
    } catch (e) {
      return c.json({ ok: false, error: e instanceof Error ? e.message : 'Failed to create user' }, 400);
    }
  });
  app.patch('/api/gateway/users/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const updated = gateway.updateUser(c.req.param('id'), {
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      plan: body.plan === 'free' || body.plan === 'pro' || body.plan === 'unlimited' ? body.plan : undefined,
      monthlyTokenLimit: typeof body.monthlyTokenLimit === 'number' ? body.monthlyTokenLimit : undefined,
      monthlyToolLimit: typeof body.monthlyToolLimit === 'number' ? body.monthlyToolLimit : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    });
    return updated ? c.json({ ok: true, user: updated }) : c.json({ ok: false, error: 'User not found' }, 404);
  });
  app.delete('/api/gateway/users/:id', (c) => {
    const ok = gateway.deleteUser(c.req.param('id'));
    return c.json({ ok });
  });
  app.post('/api/gateway/oauth/app', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: string;
      clientId?: string;
      clientSecret?: string;
      scopes?: string[];
    };
    if (!body.provider || !body.clientId?.trim()) {
      return c.json({ ok: false, error: 'provider and clientId required' }, 400);
    }
    const appCfg = gateway.configureOAuthApp({
      provider: body.provider,
      clientId: body.clientId,
      clientSecret: body.clientSecret,
      scopes: body.scopes,
    });
    return appCfg ? c.json({ ok: true, app: appCfg }) : c.json({ ok: false, error: 'Unknown provider' }, 404);
  });
  app.post('/api/gateway/oauth/start/:provider', async (c) => {
    const provider = c.req.param('provider');
    const body = (await c.req.json().catch(() => ({}))) as { userId?: string; brokerUrl?: string };
    const flow = gateway.startOAuthFlow({
      userId: body.userId || 'user-owner',
      provider,
      brokerUrl: body.brokerUrl || db.getSettings().oauthBrokerUrl || 'https://auth.horridhenry.dev',
    });
    return c.json({ ok: true, ...flow });
  });
  app.get('/api/gateway/oauth/callback', async (c) => {
    const code = c.req.query('code') || '';
    const state = c.req.query('state') || '';
    const email = c.req.query('email') || '';
    if (!code) return c.html('<h3>Aegis Gateway OAuth Cancelled</h3>', 400);
    const conn = await gateway.completeOAuthCallback({ code, state, accountEmail: email });
    return c.html(`<h3>Connected ${conn.provider} via Aegis Gateway!</h3><p>You can close this tab.</p><script>window.close();</script>`);
  });
  app.post('/api/gateway/oauth/disconnect/:provider', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { userId?: string };
    gateway.disconnectOAuth(body.userId || 'user-owner', c.req.param('provider'));
    return c.json({ ok: true, connections: gateway.listConnections(body.userId) });
  });

  // ---- 7-Type Practical Memory Engine + 5-Stage Deliberate Retrieval ----
  app.get('/api/memory/practical/overview', (c) => {
    const userId = c.req.query('userId') || 'user-owner';
    return c.json({
      ok: true,
      preferences: practicalMem.getPreferences(userId),
      working: practicalMem.getWorking(userId),
      facts: practicalMem.listFacts({ userId, includeSuperseded: true }),
      tasks: practicalMem.listTasks(userId),
    });
  });
  app.post('/api/memory/practical/deliberate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      query?: string;
      userId?: string;
      limit?: number;
      includeSuperseded?: boolean;
      sinceIso?: string;
    };
    if (!body.query?.trim()) return c.json({ ok: false, error: 'query required' }, 400);
    const res = practicalMem.retrieveDeliberate({
      query: body.query.trim(),
      userId: body.userId || 'user-owner',
      limit: body.limit,
      includeSuperseded: body.includeSuperseded,
      sinceIso: body.sinceIso,
    });
    return c.json({ ok: true, ...res });
  });
  app.post('/api/memory/practical/fact', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      userId?: string;
      memoryType?: 'user' | 'conversation' | 'temporal';
      factKey?: string;
      title?: string;
      content?: string;
      sourceId?: string;
      sourceType?: 'chat' | 'voice' | 'document' | 'image' | 'task' | 'plugin' | 'manual';
      sensitivity?: 'public' | 'private' | 'sensitive';
    };
    if (!body.title?.trim() || !body.content?.trim()) return c.json({ ok: false, error: 'title and content required' }, 400);
    const rec = practicalMem.saveFact({
      userId: body.userId || 'user-owner',
      memoryType: body.memoryType || 'user',
      factKey: body.factKey,
      title: body.title.trim(),
      content: body.content.trim(),
      sourceId: body.sourceId || 'manual',
      sourceType: body.sourceType || 'manual',
      sensitivity: body.sensitivity || 'private',
    });
    return c.json({ ok: true, record: rec, stayedInWorkingMemory: rec === null });
  });
  app.patch('/api/memory/practical/fact/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { userId?: string; title?: string; content?: string; sensitivity?: 'public' | 'private' | 'sensitive' };
    const rec = practicalMem.editFact(c.req.param('id'), body.userId || 'user-owner', body);
    return rec ? c.json({ ok: true, record: rec }) : c.json({ ok: false, error: 'Not found' }, 404);
  });
  app.delete('/api/memory/practical/fact/:id', (c) => {
    const userId = c.req.query('userId') || 'user-owner';
    return c.json({ ok: practicalMem.forgetFact(c.req.param('id'), userId) });
  });
  app.post('/api/memory/practical/preferences', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { userId?: string; voiceMemoryOptIn?: boolean; retentionDays?: number };
    const prefs = practicalMem.setPreferences(body.userId || 'user-owner', body);
    return c.json({ ok: true, preferences: prefs });
  });
  app.get('/api/memory/practical/export', (c) => {
    const userId = c.req.query('userId') || 'user-owner';
    return c.json({ ok: true, data: practicalMem.exportUserMemory(userId) });
  });

  // Native Notch Drag-and-Drop Vault RAG Ingestion
  app.post('/api/vault/ingest-path', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: string };
    const targetPath = String(body.path || '').trim();
    if (!targetPath || !existsSync(targetPath)) {
      return c.json({ ok: false, error: 'File path does not exist' }, 400);
    }
    const { basename } = await import('node:path');
    const file = vaultFiles.ingestFile({
      name: basename(targetPath),
      originalPath: targetPath,
      source: 'notch',
      indexRag: true,
    });
    return c.json({ ok: true, file });
  });
  app.get('/api/memories', (c) => {
    const q = c.req.query('q');
    const tierParam = c.req.query('tier');
    const tier = tierParam === 'short' || tierParam === 'long' ? tierParam : undefined;
    const memories = q ? db.recallMemories(q, 20, tier) : db.listMemories(tier);
    return c.json({ memories, edges: db.listKnowledgeEdges() });
  });
  app.post('/api/memories', async (c) => {
    const body = await c.req.json();
    return c.json(
      db.addMemory({
        tier: body.tier || 'long',
        category: body.category || 'fact',
        title: String(body.title || 'Untitled Memory'),
        content: String(body.content || ''),
        source: body.source || 'user',
        pinned: Boolean(body.pinned),
        tags: Array.isArray(body.tags) ? body.tags : [],
      }),
    );
  });
  app.patch('/api/memories/:id/pin', async (c) => {
    const body = await c.req.json();
    db.togglePinMemory(c.req.param('id'), Boolean(body.pinned));
    return c.json({ ok: true });
  });
  app.delete('/api/memories/:id', (c) => {
    db.deleteMemory(c.req.param('id'));
    return c.json({ ok: true });
  });
  app.post('/api/memories/edges', async (c) => {
    const body = await c.req.json();
    return c.json(
      db.addKnowledgeEdge({
        sourceEntity: String(body.sourceEntity || ''),
        relation: String(body.relation || 'relates_to'),
        targetEntity: String(body.targetEntity || ''),
        context: String(body.context || ''),
        confidence: Number(body.confidence ?? 0.9),
      }),
    );
  });

  app.get('/api/transcripts', (c) => c.json({ transcripts: db.listTranscripts(c.req.query('q') || '') }));
  app.post('/api/transcripts', async (c) => {
    const body = await c.req.json();
    return c.json(
      db.addTranscript({
        threadId: body.threadId ?? null,
        speaker: body.speaker || 'user',
        language: body.language || 'en-IN',
        text: String(body.text || ''),
        engine: body.engine || 'faster-whisper-turbo',
        durationMs: Number(body.durationMs || 0),
      }),
    );
  });

  // --- Wake Word Enrollment ("Hey Ages" 2-3x Voiceprint) ---
  app.get('/api/voice/wake-word', (c) => {
    const settings = db.getSettings();
    const samples = db.getWakeWordSamples(settings.wakeWord.phrase);
    return c.json({ config: settings.wakeWord, samples });
  });
  app.post('/api/voice/wake-word/sample', async (c) => {
    const body = (await c.req.json()) as { phrase?: string; vector: number[]; durationMs?: number };
    const phrase = body.phrase || 'Hey Ages';
    const count = db.addWakeWordSample(phrase, body.vector || [], Number(body.durationMs || 900));
    return c.json({ ok: true, phrase, enrolledSamples: count, ready: count >= 2 });
  });
  app.delete('/api/voice/wake-word/samples', (c) => {
    db.clearWakeWordSamples();
    return c.json({ ok: true });
  });
  app.get('/api/voice/daemon', (c) => c.json(wakeDaemon.status()));
  app.get('/api/voice/stream', (c) => {
    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;
    const stream = new ReadableStream({
      start(controller) {
        const send = (evt: unknown) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
          } catch {}
        };
        send({ type: 'connected', running: wakeDaemon.running, pendingPermissions: permissionHub.list(), timestamp: new Date().toISOString() });
        const onVoice = (evt: unknown) => send(evt);
        const onPermReq = (item: unknown) => send({ type: 'permission_request', permission: item, timestamp: new Date().toISOString() });
        const onPermRes = (res: unknown) => send({ type: 'permission_resolved', ...((res as object) || {}), timestamp: new Date().toISOString() });
        wakeDaemon.on('voice', onVoice);
        permissionHub.on('permission_request', onPermReq);
        permissionHub.on('permission_resolved', onPermRes);
        const ping = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': keepalive\n\n'));
          } catch {}
        }, 15000);
        cleanup = () => {
          clearInterval(ping);
          wakeDaemon.off('voice', onVoice);
          permissionHub.off('permission_request', onPermReq);
          permissionHub.off('permission_resolved', onPermRes);
        };
      },
      cancel() {
        cleanup?.();
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  });
  app.post('/api/voice/daemon', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean; confirm?: boolean };
    try {
      const dir = join(process.cwd(), 'data');
      mkdirSync(dir, { recursive: true });
      const ua = c.req.header('user-agent') || '-';
      const origin = c.req.header('origin') || '-';
      const referer = c.req.header('referer') || '-';
      const host = c.req.header('host') || '-';
      appendFileSync(
        join(dir, 'wake-daemon.err.log'),
        `[${new Date().toISOString()}] POST /api/voice/daemon enabled=${String(body.enabled)} confirm=${String(body.confirm)} host=${host} origin=${origin} referer=${referer} ua=${ua}\n`,
      );
    } catch {}
    const next = body.enabled ?? !wakeDaemon.running;
    if (!next && body.confirm !== true) {
      // The listener is resident by design. Ignore unconfirmed disables from stale or synthetic controls.
      if (!wakeDaemon.running) wakeDaemon.start();
      return c.json({ ...wakeDaemon.status(), running: wakeDaemon.running, ignored: true });
    }
    wakeDaemon.userDisabled = !next;
    const res = next ? wakeDaemon.start() : wakeDaemon.stop();
    // Persist the operator's choice so a restart resumes the same wake-word state.
    const current = db.getSettings();
    db.saveSettings({ wakeWord: { ...current.wakeWord, enabled: next } });
    return c.json({ ...wakeDaemon.status(), ...res });
  });
  app.post('/api/voice/mute-wake', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { muted?: boolean };
    wakeDaemon.setMuted(Boolean(body.muted));
    return c.json({ ok: true, muted: wakeDaemon.muted });
  });
  app.get('/api/voice/health', async (c) => {
    const sidecarUrl = (process.env.AGES_VOICE_SIDECAR_URL || 'http://127.0.0.1:4325').trim();
    try {
      const r = await fetch(`${sidecarUrl}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) {
        const data = await r.json();
        return c.json({ ok: true, localSidecar: true, ...data });
      }
    } catch {}
    return c.json({ ok: true, localSidecar: false, stt: { loaded: false }, tts: { kokoroAvailable: false } });
  });
  app.post('/api/voice/phase', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      phase?: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking';
      text?: string;
      agent?: string;
      source?: string;
    };
    const phase = body.phase || 'standby';
    emitNotchPhase(phase, body.text, body.agent, body.source || 'api-voice-phase');
    return c.json({ ok: true, phase });
  });

  // Microsoft Foundry Realtime Voice Bridge (gpt-realtime-2.1 / gpt-realtime-mini)
  app.post('/api/voice/foundry-realtime', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      audioBase64?: string;
      imageDataUrl?: string;
      model?: string;
      region?: string;
    };
    const settings = db.getSettings();
    const foundryCfg = settings.providers['microsoft-foundry'];
    const apiKey = foundryCfg?.apiKey || process.env.AZURE_FOUNDRY_API_KEY || '';
    const endpoint = foundryCfg?.baseUrl || '';
    const region = body.region || 'southindia';
    const model = body.model || foundryCfg?.selectedModel || 'gpt-realtime-2.1';
    if (!apiKey || !endpoint) {
      return c.json(
        { ok: false, error: 'Microsoft Foundry API key and endpoint must be configured in Settings -> Models & Providers.' },
        400,
      );
    }
    emitNotchPhase('thinking', `Foundry ${model} (${region})…`, 'Foundry', 'foundry-realtime');
    try {
      const cleanBase = endpoint.replace(/\/+$/, '');
      const url = cleanBase.includes('/openai/')
        ? `${cleanBase}/chat/completions?api-version=2025-01-01-preview`
        : `${cleanBase}/models/chat/completions?api-version=2024-05-01-preview`;
      const userContent: Array<Record<string, unknown>> = [
        { type: 'text', text: body.prompt || 'Respond concisely for live voice playback.' },
      ];
      if (body.imageDataUrl) {
        userContent.push({ type: 'image_url', image_url: { url: body.imageDataUrl } });
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': apiKey,
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You are Aegis Realtime Voice Assistant. Be crisp, natural, and accurate.' },
            { role: 'user', content: userContent },
          ],
          max_tokens: 700,
          temperature: 0.4,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        return c.json({ ok: false, error: json.error?.message || `Foundry HTTP ${res.status}`, model, region }, 502);
      }
      const reply = json.choices?.[0]?.message?.content || '';
      return c.json({ ok: true, model, region, reply });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    } finally {
      emitNotchPhase('standby', 'Standing by · Alt+A Voice', undefined, 'foundry-realtime-finally');
    }
  });
  app.post('/api/voice/command', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      phase?: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking';
      threadId?: string;
    };
    const text = String(body.text || '').trim();
    if (!text) return c.json({ ok: false, error: 'Missing command text' }, 400);
    const t0 = Date.now();
    emitNotchPhase('working', text.slice(0, 58), 'Aegis', 'voice-command');
    try {
      const result = await wakeDaemon.handleSpokenCommand(text, body.phase);
    // Mirror Notch / Hey Aegis voice commands & responses into Main Chat Thread + Hex History
    try {
      const threads = db.listThreads();
      const targetThreadId = body.threadId || threads[0]?.id || db.createThread('Aegis Main Chat').id;
      db.addMessage({
        threadId: targetThreadId,
        role: 'user',
        content: `[Notch Voice] ${text}`,
        modality: 'voice',
        metadata: { source: 'notch-voice-sync' },
      });
      const replyText = String((result as { reply?: string; speakText?: string; summary?: string })?.reply || (result as { speakText?: string })?.speakText || 'Executed Notch voice command.');
      db.addMessage({
        threadId: targetThreadId,
        role: 'assistant',
        content: replyText,
        modality: 'voice',
        metadata: { source: 'notch-voice-sync' },
      });
      codingHex.addHistory({
        source: 'notch',
        rawText: text,
        outputText: replyText,
        language: /[\u0900-\u097f]/.test(text) ? 'hi' : 'auto',
        engine: 'notch-voice',
        durationMs: Date.now() - t0,
      });

      // Activate matching Agent inside Aegis Bot + push live status to Aegis Notch when a task is assigned via Alt+A / Voice
      const isTaskLike =
        text.split(/\s+/).length >= 3 &&
        !/^(hi|hello|hey|thanks|thank you|stop|cancel|mute|unmute|pause|resume)$/i.test(text);
      if (isTaskLike) {
        const bots = db.listAgentBots();
        const lowerTxt = text.toLowerCase();
        const matchedBot =
          bots.find((b) => lowerTxt.includes(b.name.toLowerCase())) ||
          bots.find((b) => b.id === 'bot-aegis-pilot') ||
          bots[0];
        const targetBotId = matchedBot?.id || 'bot-aegis-pilot';
        const targetBotName = matchedBot?.name || 'Aegis';
        cloudHub.appendBotChat({
          botId: targetBotId,
          role: 'user',
          content: `[Alt+A / Notch Task] ${text}`,
          runtime: cloudHub.getBotConfig(targetBotId).runtime,
        });
        cloudHub.appendBotChat({
          botId: targetBotId,
          role: 'assistant',
          content: replyText,
          runtime: cloudHub.getBotConfig(targetBotId).runtime,
        });
        const job = orchestrator.dispatchBackgroundTask({
          agentId: matchedBot?.parentAgentId || 'operator',
          botId: targetBotId,
          title: text.slice(0, 72),
          objective: text,
          perspective: matchedBot?.perspective || 'operator',
        });
        wakeDaemon.emit('voice', {
          type: 'agent_task_update',
          task: {
            id: job.id,
            agentId: targetBotName,
            objective: text,
            status: 'running',
            result: replyText.slice(0, 140),
          },
          timestamp: new Date().toISOString(),
        });
      }
    } catch {}
    return c.json({ ok: true, ...result, status: wakeDaemon.status() });
    } finally {
      emitNotchPhase('standby', 'Standing by · Alt+A Voice', undefined, 'voice-command-finally');
    }
  });

  // --- Edge Lighting & Video Enhancer Settings (App Settings -> Edge Lighting) ---
  const initialEdge = db.getEdgeLightingSettings();
  let ambientConfig: {
    enabled: boolean;
    fullscreenOnly: boolean;
    videoEnhancerEnabled: boolean;
    videoEnhancerMode: 'svg' | 'webgl2';
    videoEnhancerStrength: number;
  } = {
    enabled: initialEdge.fullscreenAmbilight,
    fullscreenOnly: true,
    videoEnhancerEnabled: initialEdge.videoEnhancerEnabled,
    videoEnhancerMode: initialEdge.videoEnhancerMode,
    videoEnhancerStrength: initialEdge.videoEnhancerStrength,
  };

  app.get('/api/settings/edge-lighting', (c) => {
    return c.json({ ok: true, ...db.getEdgeLightingSettings() });
  });
  app.post('/api/settings/edge-lighting', async (c) => {
    const patch = (await c.req.json().catch(() => ({}))) as Partial<EdgeLightingSettings>;
    const saved = db.saveEdgeLightingSettings(patch);
    ambientConfig = {
      enabled: saved.enabled && saved.fullscreenAmbilight,
      fullscreenOnly: true,
      videoEnhancerEnabled: saved.videoEnhancerEnabled,
      videoEnhancerMode: saved.videoEnhancerMode,
      videoEnhancerStrength: saved.videoEnhancerStrength,
    };
    void extensionBridge.sendCommand('set_ambient_config', ambientConfig).catch(() => {});
    wakeDaemon.emit('voice', {
      type: 'edge_lighting_settings',
      settings: saved,
      timestamp: new Date().toISOString(),
    });
    if (!saved.enabled || !saved.fullscreenAmbilight) {
      latestAmbient = { active: false, updatedAt: new Date().toISOString() };
      wakeDaemon.emit('voice', { type: 'ambient_glow', active: false, isFullscreen: false, alpha: 0, timestamp: latestAmbient.updatedAt });
    }
    return c.json({ ok: true, ...saved });
  });

  // Rec. 709 True-Black Luminance/Chroma Dead-Zone Gate
  // Y < 22 or (maxC < 30 && chroma < 14) -> alpha 0; smoothstep ramp 22..52
  const gateTrueBlackSample = (sample: number[]): { rgba: [number, number, number, number]; alpha: number } => {
    const r = Number(sample?.[0]) || 0;
    const g = Number(sample?.[1]) || 0;
    const b = Number(sample?.[2]) || 0;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    if (y < 22 || (maxC < 30 && chroma < 14)) {
      return { rgba: [0, 0, 0, 0], alpha: 0 };
    }
    const t = Math.max(0, Math.min(1, (y - 22) / 30));
    const alpha = Number((t * t * (3 - 2 * t)).toFixed(4));
    return { rgba: [Math.round(r), Math.round(g), Math.round(b), alpha], alpha };
  };

  let latestAmbient: {
    active: boolean;
    isFullscreen?: boolean;
    alpha?: number;
    source?: string;
    title?: string;
    url?: string;
    corners?: { tl: number[]; tr: number[]; bl: number[]; br: number[] };
    updatedAt: string;
  } = { active: false, alpha: 0, updatedAt: '' };

  app.get('/api/ambient/status', (c) => c.json({ ok: true, ...latestAmbient, config: ambientConfig }));
  app.get('/api/ambient/config', (c) => c.json({ ok: true, ...ambientConfig }));
  app.post('/api/ambient/config', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      enabled?: boolean;
      fullscreenOnly?: boolean;
      videoEnhancerEnabled?: boolean;
      videoEnhancerMode?: 'svg' | 'webgl2';
      videoEnhancerStrength?: number;
    };
    if (typeof body.enabled === 'boolean') ambientConfig.enabled = body.enabled;
    if (typeof body.fullscreenOnly === 'boolean') ambientConfig.fullscreenOnly = body.fullscreenOnly;
    if (typeof body.videoEnhancerEnabled === 'boolean') ambientConfig.videoEnhancerEnabled = body.videoEnhancerEnabled;
    if (body.videoEnhancerMode === 'svg' || body.videoEnhancerMode === 'webgl2') ambientConfig.videoEnhancerMode = body.videoEnhancerMode;
    if (typeof body.videoEnhancerStrength === 'number') ambientConfig.videoEnhancerStrength = body.videoEnhancerStrength;
    db.saveEdgeLightingSettings({
      fullscreenAmbilight: ambientConfig.enabled,
      videoEnhancerEnabled: ambientConfig.videoEnhancerEnabled,
      videoEnhancerMode: ambientConfig.videoEnhancerMode,
      videoEnhancerStrength: ambientConfig.videoEnhancerStrength,
    });
    void extensionBridge.sendCommand('set_ambient_config', ambientConfig).catch(() => {});
    if (!ambientConfig.enabled) {
      latestAmbient = { active: false, alpha: 0, updatedAt: new Date().toISOString() };
      wakeDaemon.emit('voice', { type: 'ambient_glow', active: false, isFullscreen: false, alpha: 0, timestamp: latestAmbient.updatedAt });
    }
    return c.json({ ok: true, ...ambientConfig });
  });
  app.post('/api/ambient/colors', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      active?: boolean;
      isFullscreen?: boolean;
      source?: string;
      title?: string;
      url?: string;
      hue?: number;
      rgb?: number[];
      r?: number;
      g?: number;
      b?: number;
      corners?: { tl: number[]; tr: number[]; bl: number[]; br: number[] };
      edges?: { top: number[][]; bottom: number[][]; left: number[][]; right: number[][] };
    };
    const isFullscreen = Boolean(body.isFullscreen);
    const active = Boolean(body.active) && ambientConfig.enabled && (!ambientConfig.fullscreenOnly || isFullscreen);
    let rawCorners = body.corners;
    const rawEdges = body.edges;

    if (!rawCorners && Array.isArray(body.rgb) && body.rgb.length >= 3) {
      rawCorners = { tl: body.rgb, tr: body.rgb, bl: body.rgb, br: body.rgb };
    } else if (!rawCorners && typeof body.r === 'number' && typeof body.g === 'number' && typeof body.b === 'number') {
      const tuple = [body.r, body.g, body.b];
      rawCorners = { tl: tuple, tr: tuple, bl: tuple, br: tuple };
    } else if (active && !rawCorners && typeof body.hue === 'number') {
      const h = ((body.hue % 360) + 360) % 360;
      const toRgb = (deg: number) => {
        const rad = (deg * Math.PI) / 180;
        return [
          Math.round(128 + 115 * Math.cos(rad)),
          Math.round(128 + 115 * Math.cos(rad - (2 * Math.PI) / 3)),
          Math.round(128 + 115 * Math.cos(rad + (2 * Math.PI) / 3)),
        ];
      };
      rawCorners = { tl: toRgb(h), tr: toRgb(h + 45), bl: toRgb(h + 90), br: toRgb(h + 135) };
    }

    let maxAlpha = 0;
    let corners: { tl: number[]; tr: number[]; bl: number[]; br: number[] } | undefined;
    if (rawCorners) {
      const tl = gateTrueBlackSample(rawCorners.tl);
      const tr = gateTrueBlackSample(rawCorners.tr);
      const bl = gateTrueBlackSample(rawCorners.bl);
      const br = gateTrueBlackSample(rawCorners.br);
      maxAlpha = Math.max(maxAlpha, tl.alpha, tr.alpha, bl.alpha, br.alpha);
      corners = { tl: tl.rgba, tr: tr.rgba, bl: bl.rgba, br: br.rgba };
    }
    let edges: { top: number[][]; bottom: number[][]; left: number[][]; right: number[][] } | undefined;
    if (rawEdges) {
      const mapSide = (side: number[][] | undefined) =>
        (side || []).map((px) => {
          const res = gateTrueBlackSample(px);
          maxAlpha = Math.max(maxAlpha, res.alpha);
          return res.rgba;
        });
      edges = {
        top: mapSide(rawEdges.top),
        bottom: mapSide(rawEdges.bottom),
        left: mapSide(rawEdges.left),
        right: mapSide(rawEdges.right),
      };
    }

    const effectiveActive = active && maxAlpha > 0;
    latestAmbient = {
      active: effectiveActive,
      isFullscreen,
      alpha: maxAlpha,
      source: body.source || 'browser-video',
      title: body.title || '',
      url: body.url || '',
      corners,
      updatedAt: new Date().toISOString(),
    };
    wakeDaemon.emit('voice', {
      type: 'ambient_glow',
      active: effectiveActive,
      isFullscreen,
      alpha: maxAlpha,
      title: latestAmbient.title,
      corners,
      edges,
      timestamp: latestAmbient.updatedAt,
    });
    return c.json({ ok: true, active: effectiveActive, alpha: maxAlpha, corners, edges });
  });

  // --- Notch Live Dynamic Widget Hub Endpoints (SQLite Schedule, Agentic Tasks, Live RSS Feeds) ---
  const getTodayDateKey = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  app.get('/api/schedule/today', (c) => {
    const date = getTodayDateKey();
    return c.json({ ok: true, date, items: db.listScheduleForDate(date) });
  });
  app.post('/api/schedule/today', async (c) => {
    const date = getTodayDateKey();
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: 'add' | 'toggle' | 'delete';
      id?: string;
      completed?: boolean;
      title?: string;
      timeLabel?: string;
      kind?: ScheduleItem['kind'];
    };
    if (body.action === 'toggle' && body.id) {
      db.toggleScheduleItem(body.id, body.completed);
      return c.json({ ok: true, date, items: db.listScheduleForDate(date) });
    }
    if (body.action === 'delete' && body.id) {
      db.deleteScheduleItem(body.id);
      return c.json({ ok: true, date, items: db.listScheduleForDate(date) });
    }
    const title = String(body.title || '').trim();
    if (!title) return c.json({ ok: false, error: 'Title is required' }, 400);
    const item = db.addScheduleItem({
      dateKey: date,
      title,
      timeLabel: String(body.timeLabel || '').trim(),
      kind: body.kind || 'reminder',
    });
    return c.json({ ok: true, date, item, items: db.listScheduleForDate(date) });
  });

  app.get('/api/agents/tasks', (c) => {
    const runs = db.listAgentRuns();
    const botsById = new Map(db.listAgentBots().map((b) => [b.id, b.name]));
    const bgJobs = db
      .listBackgroundJobs()
      .filter((j) => !/(patrol tick|heartbeat|health ping)/i.test(`${j.title || ''} ${j.objective || ''}`))
      .slice(0, 12)
      .map((j) => ({
        id: `job_${j.id}`,
        agentId: (j.botId && botsById.get(j.botId)) || j.agentId || 'Aegis Bot',
        objective: j.title || j.objective,
        status: j.status,
        result: j.output || j.currentAction || `${j.progress}%`,
        source: 'bot',
        createdAt: j.createdAt,
        updatedAt: j.updatedAt,
      }));
    const codeTasks = codingHex
      .listSessions()
      .slice(0, 8)
      .map((s) => ({
        id: `code_${s.id}`,
        agentId: `Aegis Code (${s.mode || s.agent})`,
        objective: `[${s.projectName || 'Code'}] ${s.prompt.slice(0, 90)}`,
        status: s.status,
        result: s.loopTrace?.length
          ? `${s.iterations || s.loopTrace.length}/${s.maxIterations || 1} iter · ${s.loopTrace[s.loopTrace.length - 1]?.summary || s.status}`
          : s.output.slice(0, 120),
        source: 'code',
        createdAt: s.createdAt,
        updatedAt: s.completedAt || s.createdAt,
      }));
    const runTasks = runs.slice(0, 12).map((r) => ({
      id: r.id,
      agentId: r.agentId,
      objective: r.objective,
      status: r.status,
      result: r.result,
      source: 'subagent',
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

    const combined = [...codeTasks, ...bgJobs, ...runTasks]
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
      .slice(0, 20);

    const memStats = db.getMemoryStats();
    const mcpServers = db.listMcpServers();
    const harnessCount = harness.listComponents().length;

    return c.json({
      ok: true,
      phase: wakeDaemon.activePhase,
      lastAction: wakeDaemon.lastAction,
      lastHeard: wakeDaemon.lastHeard,
      tasks: combined,
      connectivity: {
        memoryCount: memStats.totalMemories,
        pluginsCount: mcpServers.length + pluginManager.listEnabled().length,
        harnessCount,
        activeCodeRuns: codeTasks.filter((t) => t.status === 'running').length,
        activeBotJobs: bgJobs.filter((t) => t.status === 'running' || t.status === 'queued').length,
      },
      updatedAt: new Date().toISOString(),
    });
  });

  const decodeXmlEntities = (raw: string) =>
    raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const parseRssXml = (xml: string, feedUrl: string) => {
    const items: Array<{ title: string; link: string; publishedAt: string; source: string; summary: string }> = [];
    let source = feedUrl;
    try {
      source = new URL(feedUrl).hostname.replace(/^www\./, '');
    } catch {}
    const channelTitle = xml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    if (channelTitle) {
      const cleanSrc = decodeXmlEntities(channelTitle);
      if (cleanSrc && cleanSrc.length <= 42) source = cleanSrc;
    }

    const rssBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    for (const block of rssBlocks.slice(0, 16)) {
      const title = decodeXmlEntities(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
      const link = decodeXmlEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '');
      const pubDate = decodeXmlEntities(block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || '');
      const desc = decodeXmlEntities(block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] || '').slice(0, 160);
      if (title && link) items.push({ title, link, publishedAt: pubDate, source, summary: desc });
    }
    if (items.length === 0) {
      const atomBlocks = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
      for (const block of atomBlocks.slice(0, 16)) {
        const title = decodeXmlEntities(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
        const link =
          block.match(/<link[^>]*href=["']([^"']+)["'][^>]*>/i)?.[1] ||
          decodeXmlEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '');
        const pubDate = decodeXmlEntities(
          block.match(/<(?:updated|published)[^>]*>([\s\S]*?)<\/(?:updated|published)>/i)?.[1] || '',
        );
        const desc = decodeXmlEntities(block.match(/<(?:summary|content)[^>]*>([\s\S]*?)<\/(?:summary|content)>/i)?.[1] || '').slice(0, 160);
        if (title && link) items.push({ title, link, publishedAt: pubDate, source, summary: desc });
      }
    }
    return items;
  };

  app.post('/api/feeds/rss', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      feedUrls?: string[];
      addUrl?: string;
      removeUrl?: string;
    };
    let next = db.getRssFeeds();
    if (Array.isArray(body.feedUrls)) {
      next = db.saveRssFeeds(body.feedUrls);
    } else if (body.addUrl) {
      next = db.saveRssFeeds([...next, body.addUrl]);
    } else if (body.removeUrl) {
      next = db.saveRssFeeds(next.filter((u) => u !== body.removeUrl));
    }
    return c.json({ ok: true, feedUrls: next });
  });

  app.get('/api/feeds/rss', async (c) => {
    const feedUrls = db.getRssFeeds();
    const rawKw = (c.req.query('keywords') || '').trim();
    const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'about', 'into', 'today', 'task', 'check']);
    const extractKeywords = (txt: string) =>
      txt
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w));

    const kwSet = new Set<string>();
    if (rawKw) {
      for (const k of rawKw.split(/[,\s]+/)) {
        const clean = k.trim().toLowerCase();
        if (clean.length >= 2) kwSet.add(clean);
      }
    }
    for (const s of db.listScheduleForDate(getTodayDateKey()).filter((x) => !x.completed)) {
      for (const w of extractKeywords(s.title)) kwSet.add(w);
    }
    for (const r of db.listAgentRuns().slice(0, 8)) {
      for (const w of extractKeywords(r.objective)) kwSet.add(w);
    }
    const activeKeywords = Array.from(kwSet).slice(0, 12);

    if (feedUrls.length === 0) {
      return c.json({
        ok: true,
        offline: false,
        feedUrls: [],
        activeKeywords,
        items: [],
        fetchedAt: new Date().toISOString(),
      });
    }

    const results = await Promise.all(
      feedUrls.map(async (url) => {
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Aegis-RSS/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) return { url, ok: false, items: [] as ReturnType<typeof parseRssXml> };
          const xml = await res.text();
          return { url, ok: true, items: parseRssXml(xml, url) };
        } catch {
          return { url, ok: false, items: [] as ReturnType<typeof parseRssXml> };
        }
      }),
    );

    const anyReachable = results.some((r) => r.ok);
    const allItems = results.flatMap((r) => r.items);

    const scored = allItems.map((item) => {
      const hay = `${item.title} ${item.summary}`.toLowerCase();
      const matchedKeywords = activeKeywords.filter((kw) => hay.includes(kw));
      return { ...item, matchedKeywords, score: matchedKeywords.length };
    });

    const filtered =
      activeKeywords.length > 0 && scored.some((i) => i.score > 0)
        ? scored.filter((i) => i.score > 0).sort((a, b) => b.score - a.score)
        : scored;

    if (!anyReachable) {
      return c.json({
        ok: false,
        offline: true,
        error: 'Live RSS feeds unreachable (offline).',
        feedUrls,
        activeKeywords,
        items: [],
        fetchedAt: new Date().toISOString(),
      });
    }

    return c.json({
      ok: true,
      offline: false,
      feedUrls,
      activeKeywords,
      items: filtered.slice(0, 16),
      fetchedAt: new Date().toISOString(),
    });
  });

  // --- Chrome / Edge Manifest V3 Debugger & Session Extension Bridge ---
  app.get('/api/extension/status', (c) => c.json({ ok: true, ...extensionBridge.getStatus(), ambientConfig }));
  app.post('/api/extension/report', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const commands = extensionBridge.reportSnapshot(body);
    return c.json({ ok: true, commands, ambientConfig });
  });
  app.post('/api/extension/result', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { commandId?: string; result?: unknown };
    if (body.commandId) extensionBridge.completeCommand(body.commandId, body.result);
    return c.json({ ok: true });
  });
  app.post('/api/extension/command', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: string;
      args?: Record<string, unknown>;
      timeoutMs?: number;
    };
    if (!body.action) return c.json({ ok: false, error: 'Missing extension action' }, 400);
    const timeoutMs = typeof body.timeoutMs === 'number' && body.timeoutMs > 0 ? body.timeoutMs : 6500;
    const res = await extensionBridge.sendCommand(body.action, body.args || {}, timeoutMs);
    return c.json({ ok: true, result: res });
  });
  app.post('/api/extension/open-folder', async (c) => {
    const extPath = join(process.cwd(), 'extension');
    const res = await executeAgesTool(toolCtx, 'desktop_open_path', { path: extPath });
    return c.json({ ok: true, path: extPath, res });
  });

  app.get('/api/permissions/pending', (c) => c.json({ ok: true, pending: permissionHub.list() }));
  app.get('/api/permissions/auto-approve', (c) =>
    c.json({ ok: true, autoApproveAll: permissionHub.isAutoApproveAll() }),
  );
  app.post('/api/permissions/auto-approve', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    const saved = db.saveSettings({
      permissions: { ...db.getSettings().permissions, autoApproveAll: Boolean(body.enabled) },
    });
    permissionHub.setAutoApproveAll(Boolean(saved.permissions?.autoApproveAll));
    return c.json({ ok: true, autoApproveAll: permissionHub.isAutoApproveAll() });
  });
  app.post('/api/permissions/:id/respond', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { approved?: boolean };
    const res = permissionHub.respond(id, Boolean(body.approved));
    return c.json(res);
  });
  app.post('/api/permissions/test', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { title?: string; description?: string };
    // Non-blocking test trigger so UI can preview the Notch permission mini-card immediately
    void permissionHub.request({
      tool: 'shell_run_guarded',
      title: body.title || 'Allow Ages to run system action?',
      description: body.description || 'Execute desktop/browser agent step with your approval.',
      risk: 'destructive',
      timeoutMs: 30000,
    });
    return c.json({ ok: true, pending: permissionHub.list() });
  });
  app.get('/api/voice/voices', (c) => c.json({ ok: true, voices: COMFORTABLE_VOICES }));
  app.post('/api/voice/tts', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      language?: string;
      voiceId?: string;
      rate?: number;
    };
    const res = await synthesizeMultilingualSpeech({
      text: String(body.text || ''),
      language: body.language,
      voiceId: body.voiceId,
      rate: body.rate,
      engine: (() => {
        const savedTts = db.getSettings().voice?.ttsEngine;
        if (savedTts === 'edge-tts-in') return 'edge-neural';
        if (savedTts === 'kokoro-82m' || savedTts === 'qwen3-tts' || savedTts === 'chatterbox-multilingual') return 'local-neural';
        return 'auto';
      })(),
    });
    if (!res.ok || !res.audio) {
      return c.json({ ok: false, engine: res.engine, error: res.error || 'TTS failed' }, 500);
    }
    return new Response(new Uint8Array(res.audio), {
      status: 200,
      headers: { 'Content-Type': res.mime, 'X-Ages-TTS-Engine': res.engine },
    });
  });
  app.post('/api/voice/stt', async (c) => {
    const contentType = c.req.header('content-type') || '';
    const partial = c.req.query('partial') === '1';
    let audioBuffer: Buffer | null = null;
    let filename = 'recording.webm';
    let mimeType = 'audio/webm';
    let language = 'auto-in';
    let bodyPartial = partial;

    if (contentType.includes('application/json')) {
      const body = (await c.req.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        language?: string;
        filename?: string;
        partial?: boolean;
      };
      if (body.audioBase64) {
        const cleanB64 = String(body.audioBase64).replace(/^data:[^;]+;base64,/, '');
        audioBuffer = Buffer.from(cleanB64, 'base64');
        mimeType = body.mimeType || 'audio/webm';
        filename = body.filename || (mimeType.includes('wav') ? 'recording.wav' : 'recording.webm');
        language = body.language || 'auto-in';
        if (body.partial) bodyPartial = true;
      }
    } else {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get('audio') as File | null;
      language = String(form?.get('language') || 'auto-in');
      if (file) {
        audioBuffer = Buffer.from(await file.arrayBuffer());
        filename = file.name || 'recording.webm';
        mimeType = file.type || 'audio/webm';
      }
    }

    if (!audioBuffer || audioBuffer.length < 100) {
      return c.json({ ok: false, text: '', error: 'Missing or empty audio payload' }, 400);
    }
    const settings = db.getSettings();
    const result = await transcribeMultilingualAudio({
      audioBuffer,
      filename,
      mimeType,
      language,
      groqApiKey: settings.providers?.groq?.apiKey,
      partial: bodyPartial,
    });
    return c.json(result);
  });

  // Real-Time Streaming Voice Chat (Groq low-latency primary with full multi-turn history + sentence boundaries)
  app.post('/api/voice/live-stream', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      message?: string;
      language?: string;
      threadId?: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    };
    const msg = String(body.message || '').trim();
    if (!msg) return c.json({ ok: false, error: 'message required' }, 400);

    const settings = db.getSettings();
    const groqCfg = settings.providers?.groq;
    const groqKey = groqCfg?.apiKey?.trim() || process.env.GROQ_API_KEY?.trim();
    const activeCfg =
      groqKey
        ? {
            providerId: 'groq',
            apiKey: groqKey,
            baseUrl: groqCfg?.baseUrl || 'https://api.groq.com/openai/v1',
            selectedModel: groqCfg?.selectedModel || 'meta-llama/llama-4-scout-17b-16e-instruct',
            keylessMode: false,
          }
        : settings.providers?.[settings.activeProviderId];

    const stream = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        const sendEvt = (obj: Record<string, unknown>) => {
          try {
            controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
          } catch {}
        };
        let sentenceBuf = '';
        const flushSentences = (forceAll = false) => {
          while (true) {
            const match = sentenceBuf.match(/^(.*?[.!?।\n])(?:\s+|$)([\s\S]*)$/);
            if (match && match[1].trim().length >= 8) {
              sendEvt({ type: 'sentence', text: match[1].trim() });
              sentenceBuf = match[2] || '';
              continue;
            }
            if (forceAll && sentenceBuf.trim()) {
              sendEvt({ type: 'sentence', text: sentenceBuf.trim() });
              sentenceBuf = '';
            }
            break;
          }
        };

        try {
          const langNote =
            body.language === 'hi-IN'
              ? 'Reply concisely in natural Hindi/Hinglish (1-3 spoken sentences).'
              : 'Reply concisely, naturally, and directly (1-3 clear spoken sentences suitable for real-time voice output).';
          const out = await streamProviderCompletion(
            {
              config: activeCfg || {
                providerId: 'groq',
                apiKey: groqKey || '',
                baseUrl: 'https://api.groq.com/openai/v1',
                selectedModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
                keylessMode: false,
              },
              systemPrompt: `You are Aegis, an intelligent real-time Windows 11 desktop AI assistant. ${langNote} When asked to build or clone an app/website, immediately produce a complete runnable first version in D:\\Ages\\workspaces\\<slug> using sensible defaults; if cloning a site, open the real site and screenshot it first. Never output emojis or reply with only a plan/links.`,
              messages: [
                ...(Array.isArray(body.history)
                  ? body.history
                      .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
                      .slice(-8)
                  : []),
                { role: 'user', content: msg },
              ],
            },
            (delta, acc) => {
              sendEvt({ type: 'delta', delta, text: acc });
              sentenceBuf += delta;
              flushSentences(false);
            },
          );
          flushSentences(true);
          sendEvt({ type: 'done', text: out.text || 'Done.', model: out.model, live: out.live });
        } catch (err) {
          sendEvt({ type: 'error', error: err instanceof Error ? err.message : 'Stream failed' });
        } finally {
          try { controller.close(); } catch {}
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });
  app.post('/api/voice/dictate-paste', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; submit?: boolean; refine?: boolean };
    const raw = String(body.text || '').trim();
    if (!raw) return c.json({ ok: false, error: 'Empty dictation text' }, 400);
    let finalText = raw;
    try {
      const cleaned = await cleanAndFormatTranscript(raw, { useLlmGrammar: Boolean(body.refine) });
      if (cleaned?.text?.trim()) finalText = cleaned.text.trim();
    } catch {}
    const typeRes = await computerUse.typeText(finalText, Boolean(body.submit)).catch((e) => ({
      ok: false,
      error: e instanceof Error ? e.message : 'Paste failed',
    }));
    try {
      codingHex.addHistory({
        source: 'dictation',
        rawText: raw,
        outputText: finalText,
        durationMs: 0,
        language: 'auto',
        engine: 'dictate-paste',
      });
      gateway.recordUsage({
        userId: 'user-owner',
        eventType: 'stt',
        provider: 'groq-whisper',
        modelOrTool: 'dictate-paste',
        outputTokens: Math.ceil(finalText.length / 4),
        status: typeRes?.ok ? 'ok' : 'error',
      });
    } catch {}
    return c.json({ ok: Boolean(typeRes?.ok), text: finalText, pasted: Boolean(typeRes?.ok) });
  });
  app.get('/api/voice/dictionary', (c) => c.json({ ok: true, words: listDictionary() }));
  app.post('/api/voice/dictionary', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { word?: string; replacement?: string };
    const words = upsertDictionaryWord(String(body.word || ''), String(body.replacement || ''));
    return c.json({ ok: true, words });
  });
  app.delete('/api/voice/dictionary/:word', (c) => {
    const words = deleteDictionaryWord(decodeURIComponent(c.req.param('word')));
    return c.json({ ok: true, words });
  });
  app.post('/api/voice/cleanup', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; useLlmGrammar?: boolean };
    const cleaned = await cleanAndFormatTranscript(String(body.text || ''), { useLlmGrammar: body.useLlmGrammar });
    return c.json({ ok: true, ...cleaned });
  });

  // --- Hybrid Computer Use & Custom Ages Browser ---
  app.get('/api/desktop/status', async (c) => c.json(await computerUse.status()));
  app.get('/api/desktop/windows', async (c) => c.json(await computerUse.listWindows()));
  app.post('/api/desktop/action', async (c) => {
    const body = (await c.req.json()) as { tool: string; args?: Record<string, unknown>; confirmed?: boolean };
    return c.json(await executeAgesTool(toolCtx, body.tool, body.args, Boolean(body.confirmed)));
  });

  app.get('/api/browser/state', async (c) => c.json(await browser.snapshot(true)));
  app.post('/api/browser/open', async (c) => {
    const body = (await c.req.json()) as { url: string; headed?: boolean };
    return c.json(await browser.open(body.url, Boolean(body.headed)));
  });
  app.post('/api/browser/back', async (c) => c.json(await browser.goBack()));
  app.post('/api/browser/forward', async (c) => c.json(await browser.goForward()));
  app.post('/api/browser/reload', async (c) => c.json(await browser.reload()));
  app.post('/api/browser/press', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { key?: string };
    return c.json(await browser.pressKey(body.key || 'Enter'));
  });
  app.get('/api/browser/extract', async (c) => c.json(await browser.extractDomText()));
  app.post('/api/search/web', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { query?: string; numResults?: number };
    return c.json(await runFreePiWebSearch(String(body.query || ''), Number(body.numResults || 6)));
  });
  app.post('/api/search/fetch', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: string };
    return c.json(await runFreePiWebFetch(String(body.url || '')));
  });
  app.post('/api/browser/click', async (c) => {
    const body = (await c.req.json()) as { ref: string };
    return c.json(await browser.click(body.ref));
  });
  app.post('/api/browser/type', async (c) => {
    const body = (await c.req.json()) as { ref: string; text: string; submit?: boolean };
    return c.json(await browser.type(body.ref, body.text, Boolean(body.submit)));
  });
  app.post('/api/browser/scroll', async (c) => {
    const body = (await c.req.json()) as { deltaY?: number };
    return c.json(await browser.scroll(body.deltaY ?? 500));
  });
  app.post('/api/browser/close', async (c) => c.json(await browser.close()));

  // --- ~62 Dedicated Ages Tools + Audit Log ---
  app.get('/api/tools', (c) => c.json({ count: AGES_TOOL_CATALOG.length, tools: AGES_TOOL_CATALOG, audit: db.listAuditLog() }));
  app.get('/api/diagnostics/tools', async (c) => {
    const settings = db.getSettings();
    const grouped: Record<string, Array<{ name: string; description: string; risk: string; visionFree: boolean }>> = {};
    for (const t of AGES_TOOL_CATALOG) {
      const cat = t.category || 'other';
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push({
        name: t.name,
        description: t.description,
        risk: t.risk,
        visionFree: Boolean(t.visionFree),
      });
    }

    const nativeDllExists = existsSync(join(process.cwd(), 'native', 'dist', 'aegis_core.dll'));
    const nativeAddonExists = existsSync(join(process.cwd(), 'native', 'dist', 'aegis_native.node'));
    let voiceSidecarOnline = false;
    try {
      const vr = await fetch('http://127.0.0.1:4325/health', { signal: AbortSignal.timeout(1200) });
      voiceSidecarOnline = vr.ok;
    } catch {}
    const groqConfigured = Boolean(settings.providers?.groq?.apiKey?.trim());
    const desktopProbe = await executeAgesTool(toolCtx, 'desktop_status', {}).catch(() => null);
    const desktopA11yOk = Boolean(desktopProbe && (desktopProbe.ok || desktopProbe.result));
    const mcpServers = mcpHub.listServers();
    const connectedMcp = mcpServers.filter((s) => s.status === 'connected');
    const oauthTokensMap = mcpHub.listOAuthTokens();
    const oauthTokensCount = Object.keys(oauthTokensMap || {}).length + gateway.listConnections().filter((x) => x.status === 'connected').length;
    const composioStatus = composioHub.getStatus();
    const memoriesCount = db.listMemories().length;
    const edgesCount = db.listKnowledgeEdges().length;
    const jobsCount = db.listBackgroundJobs().length;

    return c.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      totalNativeTools: AGES_TOOL_CATALOG.length,
      categoryCounts: Object.fromEntries(Object.entries(grouped).map(([k, v]) => [k, v.length])),
      categories: grouped,
      subsystems: [
        {
          id: 'native-core',
          name: 'Rust / C Native OS Core',
          status: nativeDllExists && nativeAddonExists ? 'connected' : 'degraded',
          detail: nativeDllExists && nativeAddonExists
            ? 'aegis_core.dll + aegis_native.node compiled (Hold Ctrl+Alt, 2xCtrl, Ctrl+Win, BitBlt capture, DWM)'
            : 'Native DLL/addon missing — run npm run build:native',
        },
        {
          id: 'windows-a11y',
          name: 'Windows Accessibility (UIA & Desktop Control)',
          status: desktopA11yOk ? 'connected' : 'degraded',
          detail: desktopA11yOk
            ? `Active UIA bridge (agent-desktop / PowerShell UIA) · ${(grouped.desktop_uia?.length || 0)} accessibility tools`
            : 'agent-desktop CLI not active; PowerShell UIA fallback available',
        },
        {
          id: 'browser-web',
          name: 'Live Web Search & Playwright Browser',
          status: 'connected',
          detail: `${grouped.ages_browser?.length || 0} browser/web tools (DuckDuckGo/FreePi search + headless/headed Chromium)`,
        },
        {
          id: 'voice-stt',
          name: 'Voice Pipeline (Groq Whisper + CUDA Sidecar)',
          status: groqConfigured || voiceSidecarOnline ? 'connected' : 'disconnected',
          detail: `Groq Whisper v3 Turbo: ${groqConfigured ? 'Configured' : 'No API key'} · Local CUDA (:4325): ${voiceSidecarOnline ? 'Online' : 'Offline'}`,
        },
        {
          id: 'overlay-3d',
          name: 'Screen-Space Overlay, Follow-the-Click & Gemini 3D Bridge',
          status: 'connected',
          detail: `${grouped.overlay_3d?.length || 0} overlay/3D tools · Persistent HeyClicky Cursor HUD + Gemini Web Bridge`,
        },
        {
          id: 'mcp-oauth',
          name: 'Plugins, MCP, Self-Hosted Aegis Gateway & Composio',
          status: connectedMcp.length > 0 || oauthTokensCount > 0 || composioStatus.configured ? 'connected' : 'ready',
          detail: `${connectedMcp.length}/${mcpServers.length} MCP connected · ${oauthTokensCount} OAuth · Composio ${composioStatus.totalCatalogApps}+ apps (${composioStatus.configured ? 'Live API' : 'Catalog Ready'})`,
        },
        {
          id: 'memory-kg',
          name: '7-Type Practical Memory Engine (SQLite FTS5 + Vector + Temporal)',
          status: 'connected',
          detail: `${memoriesCount} memories · ${edgesCount} clean KG edges · ${jobsCount} tracked agent jobs · 5-stage deliberate retrieval`,
        },
      ],
      lagAudit: [
        { area: 'OAuth Broker Backend', severity: 'medium', detail: 'auth.horridhenry.dev needs live OAuth client IDs/secrets deployed on Cloudflare Worker for instant 1-click sign-in without manual Client IDs.' },
        { area: 'Composio Live Execution', severity: 'medium', detail: composioStatus.configured ? 'Composio API key active.' : 'Catalog of 2,048+ apps is loaded; add a free Composio API key in Plugins to execute live OAuth tool actions across all 2,000+ apps.' },
        { area: 'Multi-Step LLM Tool Loop', severity: 'low', detail: 'Agent & Workspace chats now auto-execute web search, Playwright browser, and desktop vision synchronously; full arbitrary multi-turn function-calling loops depend on provider tool-call support.' },
        { area: 'Standalone Meeting & Whiteboard', severity: 'low', detail: 'Moved cleanly into apps/aegis-meeting and apps/aegis-whiteboard so core Aegis stays fast and uncluttered.' },
      ],
    });
  });
  app.post('/api/tools/execute', async (c) => {
    const body = (await c.req.json()) as { tool: string; args?: Record<string, unknown>; confirmed?: boolean };
    return c.json(await executeAgesTool(toolCtx, body.tool, body.args, Boolean(body.confirmed)));
  });

  // --- Subagents, Mailbox & HarnessÂ² ---
  app.get('/api/subagents', (c) =>
    c.json({
      charters: harness.listSubagentCharters(),
      runs: db.listAgentRuns(),
      mail: db.listAgentMail(),
    }),
  );
  app.post('/api/subagents/spawn', async (c) => {
    const body = (await c.req.json()) as {
      agentId: string;
      objective: string;
      perspective?: AgentPerspective;
    };
    wakeDaemon.setPhase('working');
    wakeDaemon.emit('voice', { type: 'aegis_phase', phase: 'working', text: body.objective, timestamp: new Date().toISOString() });
    const run = await orchestrator.spawn(body.agentId, body.objective, null, body.perspective || 'operator');
    wakeDaemon.emit('voice', { type: 'agent_task_update', run, timestamp: new Date().toISOString() });
    wakeDaemon.setPhase('standby');
    wakeDaemon.emit('voice', { type: 'aegis_phase', phase: 'standby', timestamp: new Date().toISOString() });
    return c.json(run);
  });

  // --- Dedicated Agents Layer: On-Demand Bots, Background Jobs & Agent Tax ---
  app.get('/api/agents/bots', (c) => c.json({ ok: true, bots: db.listAgentBots() }));
  app.post('/api/agents/bots', async (c) => {
    const body = (await c.req.json()) as {
      name: string;
      parentAgentId: string;
      archetype?: AgentBotArchetype;
      perspective?: AgentPerspective;
      description?: string;
      taxRatePct?: number;
      intervalSec?: number;
      spawnInitialJob?: boolean;
    };
    if (!body.name?.trim() || !body.parentAgentId?.trim()) {
      return c.json({ ok: false, error: 'name and parentAgentId required' }, 400);
    }
    const created = orchestrator.createBotFromAgent(body);
    return c.json({ ok: true, ...created, bots: db.listAgentBots(), jobs: db.listBackgroundJobs(), tax: db.getAgentTaxSummary() });
  });
  app.delete('/api/agents/bots/:id', (c) => {
    const ok = db.deleteAgentBot(c.req.param('id'));
    return c.json({ ok, bots: db.listAgentBots(), tax: db.getAgentTaxSummary() });
  });

  app.get('/api/agents/background-jobs', (c) => {
    void orchestrator.tickBackgroundWorker();
    return c.json({ ok: true, jobs: db.listBackgroundJobs(), tax: db.getAgentTaxSummary() });
  });
  app.get('/api/agents/jobs', (c) => {
    void orchestrator.tickBackgroundWorker();
    return c.json({ ok: true, jobs: db.listBackgroundJobs(), tax: db.getAgentTaxSummary() });
  });
  app.post('/api/agents/dispatch', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { goal?: string; objective?: string; parentRunId?: string | null };
    const goal = String(body.goal || body.objective || '').trim();
    if (!goal) return c.json({ ok: false, error: 'goal or objective is required' }, 400);
    const team = await orchestrator.spawnDynamicTeam(goal, body.parentRunId ?? null);
    for (const a of team.agents) {
      wakeDaemon.emit('voice', {
        type: 'agent_task_update',
        task: {
          id: a.job.id,
          agentId: a.identity,
          objective: a.role,
          status: 'running',
          result: `Tools: ${a.scopedTools.slice(0, 4).join(', ')}`,
        },
        timestamp: new Date().toISOString(),
      });
    }
    return c.json({ ok: true, ...team });
  });
  app.delete('/api/agents/background-jobs', (c) => {
    const botId = c.req.query('botId') || undefined;
    const completedOnly = c.req.query('completedOnly') === 'true';
    const removed = db.clearBackgroundJobs({ botId, completedOnly });
    return c.json({ ok: true, removed, jobs: db.listBackgroundJobs() });
  });
  app.post('/api/agents/background-jobs', async (c) => {
    const body = (await c.req.json()) as {
      agentId: string;
      botId?: string | null;
      title?: string;
      objective: string;
      perspective?: AgentPerspective;
    };
    if (!body.agentId?.trim() || !body.objective?.trim()) {
      return c.json({ ok: false, error: 'agentId and objective required' }, 400);
    }
    const job = orchestrator.dispatchBackgroundTask(body);
    try {
      const bots = db.listAgentBots();
      const botName = (body.botId && bots.find((b) => b.id === body.botId)?.name) || body.agentId;
      wakeDaemon.emit('voice', {
        type: 'agent_task_update',
        task: {
          id: job.id,
          agentId: botName,
          objective: body.title || body.objective,
          status: job.status || 'running',
          result: job.currentAction || 'Queued in Aegis Bot',
        },
        timestamp: new Date().toISOString(),
      });
    } catch {}
    return c.json({ ok: true, job, jobs: db.listBackgroundJobs(), tax: db.getAgentTaxSummary() });
  });

  app.get('/api/agents/tax', (c) => c.json({ ok: true, tax: db.getAgentTaxSummary() }));

  // Live Background Agent Builds Directory & Static Preview Serving
  app.get('/api/agent-builds', (c) => {
    const buildsRoot = join(process.cwd(), 'data', 'agent-builds');
    if (!existsSync(buildsRoot)) return c.json({ ok: true, builds: [] });
    try {
      const dirs = readdirSync(buildsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
      const builds = dirs
        .map((d) => {
          const metaPath = join(buildsRoot, d.name, 'build-meta.json');
          if (existsSync(metaPath)) {
            try {
              return JSON.parse(readFileSync(metaPath, 'utf8'));
            } catch {}
          }
          return {
            slug: d.name,
            title: d.name,
            previewUrl: `/api/agent-builds/${d.name}/index.html`,
            createdAt: new Date().toISOString(),
          };
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return c.json({ ok: true, builds });
    } catch {
      return c.json({ ok: true, builds: [] });
    }
  });
  app.delete('/api/agent-builds', (c) => {
    const buildsRoot = join(process.cwd(), 'data', 'agent-builds');
    if (existsSync(buildsRoot)) {
      for (const entry of readdirSync(buildsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          try {
            rmSync(join(buildsRoot, entry.name), { recursive: true, force: true });
          } catch {}
        }
      }
    }
    return c.json({ ok: true, builds: [] });
  });
  app.delete('/api/agent-builds/:slug', (c) => {
    const slug = c.req.param('slug').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!slug) return c.json({ ok: false, error: 'Invalid build slug' }, 400);
    const targetDir = join(process.cwd(), 'data', 'agent-builds', slug);
    if (existsSync(targetDir)) {
      try {
        rmSync(targetDir, { recursive: true, force: true });
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : 'Delete failed' }, 500);
      }
    }
    return c.json({ ok: true, deleted: slug });
  });
  app.get('/api/agent-builds/:slug/:file', (c) => {
    const slug = c.req.param('slug').replace(/[^a-zA-Z0-9_-]/g, '');
    const file = c.req.param('file').replace(/[^a-zA-Z0-9._-]/g, '');
    const target = join(process.cwd(), 'data', 'agent-builds', slug, file || 'index.html');
    if (!existsSync(target)) return c.text('Build file not found', 404);
    const content = readFileSync(target, 'utf8');
    const mime = file.endsWith('.css')
      ? 'text/css'
      : file.endsWith('.js')
        ? 'application/javascript'
        : file.endsWith('.json')
          ? 'application/json'
          : 'text/html; charset=utf-8';
    return c.body(content, 200, { 'Content-Type': mime });
  });

  // Nested build assets (e.g. screenshots/page-1.png captured during a clone).
  app.get('/api/agent-builds/:slug/*', (c) => {
    const slug = c.req.param('slug').replace(/[^a-zA-Z0-9_-]/g, '');
    const rest = c.req.path.replace(/^\/api\/agent-builds\/[^/]+\//, '');
    const rel = rest
      .split('/')
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, ''))
      .join('/');
    const target = join(process.cwd(), 'data', 'agent-builds', slug, rel);
    if (!rel || !existsSync(target)) return c.text('Build asset not found', 404);
    const ext = rel.split('.').pop()?.toLowerCase() || '';
    const mime =
      ext === 'png'
        ? 'image/png'
        : ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'svg'
              ? 'image/svg+xml'
              : ext === 'css'
                ? 'text/css'
                : ext === 'js'
                  ? 'application/javascript'
                  : ext === 'json'
                    ? 'application/json'
                    : 'text/html; charset=utf-8';
    const body = mime.startsWith('image/') || mime.startsWith('application/') ? readFileSync(target) : readFileSync(target, 'utf8');
    return c.body(body as never, 200, { 'Content-Type': mime });
  });
  app.delete('/api/agents/bots/:id/chat', (c) => {
    const id = c.req.param('id');
    cloudHub.clearBotChat?.(id);
    db.clearBackgroundJobs({ botId: id });
    return c.json({ ok: true, messages: [], jobs: db.listBackgroundJobs() });
  });

  // --- Aegis Bot Chat, Approvals, Routines, Azure Free-Tier Cloud & Google Workspace OAuth (gws) ---
  app.get('/api/azure/status', async (c) => {
    const gwsStatus = await gws.detect().catch(() => null);
    return c.json({
      ok: true,
      azure: cloudHub.getAzureConfig(),
      deploy: cloudHub.generateZeroCreditAzureScript(),
      mail: cloudHub.getMailConfig(true),
      mailLogs: cloudHub.listMailLogs(),
      gwsStatus,
    });
  });
  app.post('/api/azure/config', async (c) => {
    const patch = await c.req.json();
    const azure = cloudHub.updateAzureConfig(patch || {});
    return c.json({ ok: true, azure, deploy: cloudHub.generateZeroCreditAzureScript() });
  });
  app.put('/api/azure/config', async (c) => {
    const patch = await c.req.json();
    const azure = cloudHub.updateAzureConfig(patch || {});
    return c.json({ ok: true, azure, deploy: cloudHub.generateZeroCreditAzureScript() });
  });
  app.get('/api/azure/deploy-script', (c) =>
    c.json({ ok: true, ...cloudHub.generateZeroCreditAzureScript() }),
  );
  app.get('/api/azure/sandbox/health', async (c) => {
    const res = await cloudHub.callSandbox('/health', { method: 'GET', timeoutMs: 12_000 });
    return c.json(res, res.ok ? 200 : 502);
  });
  app.post('/api/azure/sandbox/exec', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { command?: string; cwd?: string; timeout_sec?: number };
    if (!body.command?.trim()) return c.json({ ok: false, error: 'command is required' }, 400);
    const res = await cloudHub.callSandbox('/exec', { method: 'POST', body, timeoutMs: 65_000 });
    return c.json(res, res.ok ? 200 : 502);
  });
  app.post('/api/azure/sandbox/browser', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: string; action?: string; wait_ms?: number; full_page?: boolean };
    if (!body.url?.trim()) return c.json({ ok: false, error: 'url is required' }, 400);
    const res = await cloudHub.callSandbox('/browser', { method: 'POST', body, timeoutMs: 60_000 });
    return c.json(res, res.ok ? 200 : 502);
  });
  app.post('/api/azure/sandbox/docs/create', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { format?: string; filename?: string; title?: string; content?: string };
    if (!body.format || !body.filename) return c.json({ ok: false, error: 'format and filename are required' }, 400);
    const res = await cloudHub.callSandbox('/docs/create', { method: 'POST', body, timeoutMs: 45_000 });
    return c.json(res, res.ok ? 200 : 502);
  });
  async function captureSandboxDesktopPng(): Promise<{ ok: boolean; buffer?: Buffer; dataUrl?: string; error?: string }> {
    const snap = await cloudHub.callSandbox('/desktop', {
      method: 'POST',
      body: { action: 'screenshot' },
      timeoutMs: 25_000,
    });
    if (!snap.ok) {
      return { ok: false, error: snap.error || 'Could not trigger desktop screenshot on Cloud VM.' };
    }
    const bin = await cloudHub.callSandboxBinary('/docs/download/desktop.png', 20_000);
    if (!bin.ok || !bin.buffer) {
      return { ok: false, error: bin.error || 'Desktop screenshot binary could not be downloaded.' };
    }
    const b64 = bin.buffer.toString('base64');
    return { ok: true, buffer: bin.buffer, dataUrl: `data:image/png;base64,${b64}` };
  }

  async function captureLocalWindowsScreenDataUrl(): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
    if (process.platform !== 'win32') return { ok: false, error: 'Local screen capture requires Windows host.' };
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execAsync = promisify(execFile);
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;',
        '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds;',
        '$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height);',
        '$g = [System.Drawing.Graphics]::FromImage($bmp);',
        '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size);',
        '$ms = New-Object System.IO.MemoryStream;',
        '$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png);',
        '$g.Dispose(); $bmp.Dispose();',
        '[Convert]::ToBase64String($ms.ToArray());',
      ].join(' ');
      const { stdout } = await execAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
        timeout: 12_000,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
      });
      const clean = stdout.trim();
      if (!clean) return { ok: false, error: 'Empty screenshot buffer' };
      return { ok: true, dataUrl: `data:image/png;base64,${clean}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  app.post('/api/azure/sandbox/desktop', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: string;
      command?: string;
      url?: string;
      x?: number;
      y?: number;
      text?: string;
      key?: string;
    };
    const act = String(body.action || 'status');
    if (act === 'launch') {
      const targetUrl = String(body.url || '').trim();
      const rawCmd = String(body.command || '').trim();
      let launchScript = '';
      if (targetUrl || /chromium|chrome|browser/i.test(rawCmd)) {
        const u = targetUrl || (rawCmd.match(/https?:\/\/[^\s"']+/i)?.[0] || 'https://example.com');
        const safeUrl = u.replace(/["'`$\\]/g, '');
        launchScript = [
          '/usr/local/bin/aegis-desktop-ctl start >/dev/null 2>&1 || true',
          `CHROME_BIN=$(ls /opt/aegis/browsers/chromium-*/chrome-linux*/chrome 2>/dev/null | head -n1)`,
          `if [ -n "$CHROME_BIN" ]; then DISPLAY=:99 nohup "$CHROME_BIN" --no-sandbox --disable-dev-shm-usage --user-data-dir=/tmp/aegis-gui-chrome --window-size=1320,820 "${safeUrl}" >/tmp/aegis-gui-chrome.log 2>&1 & fi`,
          'sleep 1.4 && /usr/local/bin/aegis-desktop-ctl screenshot',
        ].join('; ');
      } else {
        const safeCmd = rawCmd.replace(/[`$]/g, '');
        launchScript = `/usr/local/bin/aegis-desktop-ctl start >/dev/null 2>&1 || true; if [ -n "${safeCmd}" ]; then DISPLAY=:99 nohup ${safeCmd} >/tmp/aegis-gui-app.log 2>&1 & fi; sleep 0.8 && /usr/local/bin/aegis-desktop-ctl screenshot`;
      }
      const res = await cloudHub.callSandbox('/exec', { method: 'POST', body: { command: launchScript, timeout_sec: 25 }, timeoutMs: 30_000 });
      return c.json(res, res.ok ? 200 : 502);
    }
    const res = await cloudHub.callSandbox('/desktop', { method: 'POST', body, timeoutMs: 30_000 });
    return c.json(res, res.ok ? 200 : 502);
  });

  app.get('/api/azure/sandbox/desktop/screenshot', async (c) => {
    const capture = c.req.query('capture') !== '0';
    if (capture) {
      const shot = await captureSandboxDesktopPng();
      if (!shot.ok || !shot.buffer) {
        return c.json({ ok: false, error: shot.error || 'Screenshot unavailable' }, 502);
      }
      return new Response(new Uint8Array(shot.buffer), {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    }
    const cached = await cloudHub.callSandboxBinary('/docs/download/desktop.png', 15_000);
    if (!cached.ok || !cached.buffer) {
      return c.json({ ok: false, error: cached.error || 'Screenshot unavailable' }, 502);
    }
    return new Response(new Uint8Array(cached.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  });

  app.get('/api/azure/sandbox/out/:filename', async (c) => {
    const safeName = c.req.param('filename').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeName) return c.json({ ok: false, error: 'Invalid filename' }, 400);
    const bin = await cloudHub.callSandboxBinary(`/docs/download/${encodeURIComponent(safeName)}`, 20_000);
    if (!bin.ok || !bin.buffer) {
      return c.json({ ok: false, error: bin.error || 'Asset not found' }, bin.status === 404 ? 404 : 502);
    }
    const ext = safeName.split('.').pop()?.toLowerCase();
    const ct = ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'pdf' ? 'application/pdf' : (bin.contentType || 'application/octet-stream');
    return new Response(new Uint8Array(bin.buffer), {
      status: 200,
      headers: { 'Content-Type': ct, 'Cache-Control': 'no-store' },
    });
  });

  app.get('/api/azure/sandbox/desktop/viewer', (c) => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Aegis Cloud Ubuntu Desktop (:99)</title><style>
      *{box-sizing:border-box}
      body{margin:0;background:#0a0a0d;color:#ededef;font-family:system-ui,sans-serif;display:flex;flex-direction:column;height:100vh;overflow:hidden}
      header{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 12px;background:#121217;border-bottom:1px solid rgba(255,255,255,.08);font-size:12px}
      input,button{background:#18181f;color:#ededef;border:1px solid rgba(255,255,255,.14);border-radius:7px;padding:5px 9px;font-size:12px}
      button{cursor:pointer} button:hover{background:#23232e} button.pri{background:#d96b52;border-color:#d96b52;color:#fff;font-weight:600}
      button.ok{background:#15803d;border-color:#16a34a;color:#fff}
      .workspace{flex:1;display:flex;flex-direction:column;min-height:0;overflow:hidden}
      main{flex:1;display:flex;align-items:center;justify-content:center;padding:10px;overflow:auto;min-height:0;background:#070709}
      img{max-width:100%;max-height:100%;border-radius:10px;border:1px solid rgba(255,255,255,.12);cursor:crosshair;box-shadow:0 16px 40px rgba(0,0,0,.55)}
      .shell{height:210px;display:flex;flex-direction:column;background:#09090d;border-top:1px solid rgba(255,255,255,.1);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
      .shell-hdr{display:flex;justify-content:space-between;align-items:center;padding:5px 12px;background:#111117;border-bottom:1px solid rgba(255,255,255,.07);color:#4ade80;font-size:11px}
      .shell-log{flex:1;overflow-y:auto;padding:8px 12px;white-space:pre-wrap;word-break:break-word;color:#d4d4dc}
      .shell-in{display:flex;gap:6px;padding:6px 10px;border-top:1px solid rgba(255,255,255,.07);background:#0d0d12}
      .shell-in input{flex:1;font-family:inherit}
      footer{padding:5px 12px;background:#111116;border-top:1px solid rgba(255,255,255,.08);font-size:11px;font-family:monospace;color:#9898a1;display:flex;justify-content:space-between;gap:12px}
    </style></head><body>
      <header>
        <strong>Ubuntu GUI (:99 · 1440×900)</strong>
        <button class="pri" onclick="snap()">Capture</button>
        <button class="ok" onclick="toggleAuto()" id="autoBtn">Auto: ON</button>
        <button onclick="showDesktop()">Show Desktop</button>
        <button onclick="startDesktop()">Start X11</button>
        <input id="urlIn" value="https://example.com" style="width:190px" placeholder="https://...">
        <button onclick="launchUrl()">Open Chrome</button>
        <input id="typeIn" placeholder="Type text..." style="width:160px">
        <button onclick="sendType()">Type</button>
        <button onclick="sendKey('Return')">Enter</button>
        <button onclick="sendKey('BackSpace')">Backspace</button>
        <button onclick="sendKey('Escape')">Esc</button>
      </header>
      <div class="workspace">
        <main><img id="scr" src="/api/azure/sandbox/desktop/screenshot?t=${Date.now()}" alt="Ubuntu Desktop Display :99" draggable="false"></main>
        <section class="shell">
          <div class="shell-hdr">
            <span>root@aegis-cloud:~# (VM Root Shell)</span>
            <span style="color:#8c8c96">Display :99 · Openbox</span>
          </div>
          <div id="shellLog" class="shell-log">Connected to Cloud VM Root Shell. Run commands below (e.g. uname -a, ps aux, ls -la /opt/aegis).</div>
          <form class="shell-in" onsubmit="event.preventDefault();runCmd();">
            <input id="cmdIn" placeholder="Enter root shell command (e.g. whoami, df -h, ls /root)..." autocomplete="off">
            <button type="submit" class="pri">Run</button>
          </form>
        </section>
      </div>
      <footer><span id="st">Click anywhere on the Ubuntu desktop screen to send X11 mouse clicks.</span><span>Aegis Cloud Computer</span></footer>
      <script>
        let auto=true; const img=document.getElementById('scr'); const st=document.getElementById('st'); const log=document.getElementById('shellLog');
        function snap(){ img.src='/api/azure/sandbox/desktop/screenshot?t='+Date.now(); }
        function toggleAuto(){ auto=!auto; const b=document.getElementById('autoBtn'); b.textContent='Auto: '+(auto?'ON':'OFF'); b.className=auto?'ok':''; }
        img.addEventListener('click', async (e)=>{
          const r=img.getBoundingClientRect();
          const x=Math.round(((e.clientX-r.left)/r.width)*1440);
          const y=Math.round(((e.clientY-r.top)/r.height)*900);
          st.textContent='Click ('+x+', '+y+')...';
          await fetch('/api/azure/sandbox/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'click',x,y})});
          setTimeout(snap,250);
        });
        async function showDesktop(){ st.textContent='Minimizing windows to show Ubuntu desktop...'; await fetch('/api/azure/sandbox/exec',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:'DISPLAY=:99 xdotool key super+d',timeout_sec:5})}); setTimeout(snap,350); }
        async function startDesktop(){ st.textContent='Starting Xvfb + Openbox on :99...'; await fetch('/api/azure/sandbox/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start'})}); setTimeout(snap,500); }
        async function sendType(){ const t=document.getElementById('typeIn').value; if(!t)return; await fetch('/api/azure/sandbox/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'type',text:t})}); document.getElementById('typeIn').value=''; setTimeout(snap,250); }
        async function sendKey(k){ await fetch('/api/azure/sandbox/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'key',key:k})}); setTimeout(snap,250); }
        async function launchUrl(){ const u=document.getElementById('urlIn').value; st.textContent='Opening Chrome on :99 -> '+u; await fetch('/api/azure/sandbox/desktop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'launch',url:u})}); setTimeout(snap,400); }
        async function runCmd(){
          const inp=document.getElementById('cmdIn'); const cmd=inp.value.trim(); if(!cmd)return;
          inp.value=''; st.textContent='Running: '+cmd;
          log.textContent += '\\n\\n$ ' + cmd + '\\n';
          log.scrollTop = log.scrollHeight;
          const r=await fetch('/api/azure/sandbox/exec',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:cmd,timeout_sec:30})}).then(x=>x.json()).catch(err=>({error:String(err)}));
          const out=(r?.data?.stdout||r?.data?.stderr||r?.error||'Done').trim();
          log.textContent += out;
          log.scrollTop = log.scrollHeight;
          st.textContent='Command completed.';
          setTimeout(snap,350);
        }
        setInterval(()=>{ if(auto) snap(); }, 2500);
      </script></body></html>`;
    return c.html(html);
  });
  app.put('/api/gws/config', async (c) => {
    const patch = await c.req.json().catch(() => ({}));
    const mail = cloudHub.updateMailConfig(patch || {});
    return c.json({ ok: true, mail });
  });
  app.post('/api/gws/send', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { to?: string; subject?: string; body?: string; botId?: string; fromOverride?: string };
    if (!body.to?.trim() || !body.subject?.trim()) {
      return c.json({ ok: false, error: 'Recipient (to) and subject are required.' }, 400);
    }
    const log = await cloudHub.sendDomainMail({
      to: body.to,
      subject: body.subject,
      body: body.body || '',
      botId: body.botId,
      fromOverride: body.fromOverride,
    });
    return c.json({ ok: true, log, mailLogs: cloudHub.listMailLogs() });
  });
  app.post('/api/mail/send', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { to?: string; subject?: string; body?: string; botId?: string; fromOverride?: string };
    if (!body.to?.trim() || !body.subject?.trim()) {
      return c.json({ ok: false, error: 'Recipient (to) and subject are required.' }, 400);
    }
    const log = await cloudHub.sendDomainMail({
      to: body.to,
      subject: body.subject,
      body: body.body || '',
      botId: body.botId,
      fromOverride: body.fromOverride,
    });
    return c.json({ ok: true, log, mailLogs: cloudHub.listMailLogs() });
  });

  app.get('/api/agents/bot-hub', (c) =>
    c.json({
      ok: true,
      botConfigs: cloudHub.listBotConfigs(),
      approvals: cloudHub.listApprovals(),
      azure: cloudHub.getAzureConfig(),
      deploy: cloudHub.generateZeroCreditAzureScript(),
      mail: cloudHub.getMailConfig(true),
      mailLogs: cloudHub.listMailLogs(),
    }),
  );
  app.patch('/api/agents/bots/:id/config', async (c) => {
    const id = c.req.param('id');
    const patch = await c.req.json();
    const config = cloudHub.updateBotConfig(id, patch || {});
    return c.json({ ok: true, config, botConfigs: cloudHub.listBotConfigs() });
  });
  app.get('/api/agents/bots/:id/chat', (c) => {
    const id = c.req.param('id');
    return c.json({
      ok: true,
      messages: cloudHub.getBotChat(id),
      config: cloudHub.getBotConfig(id),
      approvals: cloudHub.listApprovals(id),
    });
  });
  app.post('/api/agents/bots/:id/chat', async (c) => {
    const rawBotId = c.req.param('id');
    const botId = rawBotId === 'bot-maus-exec' ? 'bot-aegis-pilot' : rawBotId;
    const body = (await c.req.json()) as {
      content?: string;
      botName?: string;
      perspective?: AgentPerspective;
      runtime?: 'local_windows' | 'azure_cloud';
      imageDataUrl?: string;
      workspaceThreadId?: string;
      syncToWorkspace?: boolean;
    };
    const rawBotText = (body.content || '').trim();
    if (!rawBotText) return c.json({ ok: false, error: 'Message content required.' }, 400);
    // 0c. Inject linked Studio Project context + Unified Memory Agent (Workspace + Bot + Notch)
    const linkedBotCtx = linkedProjectContextForBot(botId);
    const unifiedMemories = (() => {
      try {
        const recalled = db.searchMemories(rawBotText, { limit: 5 });
        const pinned = db.listMemories().filter((m) => m.pinned).slice(0, 4);
        const merged = [...pinned, ...recalled];
        const seen = new Set<string>();
        const lines: string[] = [];
        for (const m of merged) {
          if (seen.has(m.id)) continue;
          seen.add(m.id);
          lines.push(`- [${m.tier}/${m.category}] ${m.title}: ${m.content.slice(0, 180)}`);
        }
        return lines.slice(0, 7).join('\n');
      } catch {
        return '';
      }
    })();
    const activeWorkspaceThreadId =
      body.workspaceThreadId || db.listThreads()[0]?.id || db.createThread('Welcome to Ages Workstation').id;
    const recentWorkspaceContext = (() => {
      try {
        const wsMsgs = db.listMessages(activeWorkspaceThreadId).slice(-5);
        if (!wsMsgs.length) return '';
        return wsMsgs
          .map((m) => `${m.role === 'user' ? 'User' : 'Aegis'}: ${m.content.replace(/\s+/g, ' ').slice(0, 180)}`)
          .join('\n');
      } catch {
        return '';
      }
    })();
    const text = linkedBotCtx ? `${rawBotText}\n\n${linkedBotCtx}` : rawBotText;

    let cfg = cloudHub.getBotConfig(botId);
    if (cfg.paused) {
      return c.json({ ok: false, error: 'This bot is paused. Resume it from the roster to chat or run actions.' }, 409);
    }

    const lower = text.toLowerCase();
    const runtimeSwitched: 'local_windows' | null = null;
    if (cfg.runtime !== 'local_windows') {
      cfg = cloudHub.updateBotConfig(botId, { runtime: 'local_windows' });
    }

    const userMsg = cloudHub.appendBotChat({
      botId,
      role: 'user',
      content: text,
      imageDataUrl: body.imageDataUrl,
      runtime: cfg.runtime,
    });
    let createdApproval = null as ReturnType<typeof cloudHub.createApproval> | null;

    const wantsBotCreation =
      /\b(create|build|make|generate|write|spin\s*up|spawn)\s+(?:a\s+|an\s+|new\s+)?(?:autonomous\s+|background\s+|monitoring\s+|research\s+|trading\s+|email\s+|support\s+|coding\s+|custom\s+)?bot\b/i.test(
        lower,
      );
    const wantsTaskDispatch =
      /\b(assign|dispatch|delegate|schedule|queue|run\s+in\s+background)\s+(?:a\s+|this\s+|the\s+)?(?:task|job|work|workflow)\b/i.test(lower);

    // Emit interactive Approval Card ONLY for explicit sensitive external/destructive actions (never hijack bot creation or task assignment!)
    if (!wantsBotCreation && !wantsTaskDispatch) {
      if (/\b(send|draft)\s+(an?\s+)?(email|mail)\b/i.test(lower)) {
        createdApproval = cloudHub.createApproval({
          botId,
          botName: body.botName || botId,
          actionType: 'email',
          title: 'Send Email via Google Workspace OAuth (gws)',
          detail: `Bot requests permission to send email via Google Workspace OAuth (${cloudHub.getMailConfig(true).googleWorkspaceAccount || 'workspace@gmail.com'}).`,
          commandPreview: `gws gmail send --account ${cloudHub.getMailConfig(true).googleWorkspaceAccount || 'workspace@gmail.com'}`,
          risk: 'medium',
        });
      } else if (/\b(delete\s+file|rm\s+-rf|powershell|cmd\.exe|execute\s+command|run\s+(?:shell|command|script|powershell)|terminal\s+command)\b/i.test(lower)) {
        createdApproval = cloudHub.createApproval({
          botId,
          botName: body.botName || botId,
          actionType: 'shell',
          title: 'Execute Command on Target Computer',
          detail: 'Execution environment: Local Windows Workstation.',
          commandPreview: text.slice(0, 120),
          risk: 'high',
        });
      }
    }

    let createdBotRecord: ReturnType<typeof orchestrator.createBotFromAgent> | null = null;
    let dispatchedJob: ReturnType<typeof orchestrator.dispatchBackgroundTask> | null = null;
    let botCodePath = '';

    if (wantsBotCreation) {
      const nameMatch = text.match(/(?:named|called)\s+["']?([a-z0-9 _-]{2,28})["']?/i);
      const rawPhrase = text
        .replace(/^(?:please\s+)?(?:create|build|make|generate|write|spin\s*up|spawn)\s+(?:a\s+|an\s+|new\s+)?/i, '')
        .split(/\s+(?:that|which|to|for|on|using|with|via|in)\s+/i)[0]
        .trim();
      const cleanName = (nameMatch?.[1] || rawPhrase || 'Custom Aegis Bot').slice(0, 32).trim();
      const botTitle = cleanName.replace(/\b\w/g, (ch) => ch.toUpperCase()) || 'Custom Aegis Bot';
      const archetype: AgentBotArchetype = /\b(research|librarian|knowledge|docs|rag)\b/i.test(lower)
        ? 'librarian'
        : /\b(monitor|watch|news|mail|gmail|calendar|ops|operator|automate|sentinel)\b/i.test(lower)
          ? 'sentinel'
          : /\b(code|dev|script|api)\b/i.test(lower)
            ? 'coder'
            : /\b(scout|search|web|browse)\b/i.test(lower)
              ? 'scout'
              : 'custom';
      createdBotRecord = orchestrator.createBotFromAgent({
        name: botTitle,
        parentAgentId: 'coder',
        archetype,
        perspective: body.perspective || 'operator',
        description: text.slice(0, 160),
        spawnInitialJob: true,
      });
      dispatchedJob = createdBotRecord.initialJob || null;
    } else if (wantsTaskDispatch) {
      dispatchedJob = orchestrator.dispatchBackgroundTask({
        agentId: 'researcher',
        botId,
        title: text.slice(0, 64),
        objective: text,
        perspective: body.perspective || 'operator',
      });
    }

    // Live execution & real screenshot capture (never fake "I'll send it shortly"!)
    let sandboxLiveNote = '';
    let replyImageDataUrl: string | undefined;
    const priorChats = cloudHub.getBotChat(botId);
    const prevUserAskedScreen =
      text.length <= 4 &&
      priorChats.slice(-4).some((m) => m.role === 'user' && /\b(screen|screenshot|desktop|display)\b/i.test(m.content));
    const wantsDesktopScreen =
      prevUserAskedScreen ||
      (/\b(show|capture|take|see|get|send|view|share|grab|display)\b/i.test(lower) &&
        /\b(screen|screenshot|desktop|gui|display\s*:99)\b/i.test(lower)) ||
      /\b(vm|desktop)\s*(screen|screenshot)\b/i.test(lower);
    const wantsWhiteboardUpdate =
      /\b(whiteboard|white\s*board)\b/i.test(lower) &&
      /\b(add|put|draw|map|chart|graph|diagram|visualize|plot|update|show|sketch|plan|create|connect|write)\b/i.test(lower);

    if (wantsWhiteboardUpdate) {
      const wbOut = await generateOnWhiteboard(
        { db, cloudHub, orchestrator },
        {
          prompt: text,
          botId,
          botName: body.botName || botId,
        },
      ).catch(() => null);
      if (wbOut?.ok) {
        sandboxLiveNote += `\n\n[Aegis Whiteboard] ${wbOut.summary} (Project ID: \`${wbOut.project.id}\`)`;
      }
    }

    if (wantsDesktopScreen) {
      const shot = await captureLocalWindowsScreenDataUrl();
      if (shot.ok && shot.dataUrl) {
        replyImageDataUrl = shot.dataUrl;
        sandboxLiveNote += '\n\n[Local Windows Workstation] Live primary screen captured and attached above.';
      } else {
        sandboxLiveNote += `\n\n[Local Capture Note] ${shot.error || 'Could not capture local screen.'}`;
      }
    }

    // Live Web Search & Playwright Browser execution for Aegis Agents (never claim "I don't have internet/browser"!)
    const wantsExplicitBrowser = /\b(use\s+browser|open\s+browser|browse\s+|in\s+browser|check\s+online|visit\s+https?:\/\/)\b/i.test(lower);
    const wantsWebResearch =
      wantsExplicitBrowser ||
      /\b(news|upcoming|latest|recent|today|current|2025|2026|search|google|arxiv|find\s+online|look\s*up|get\s+data\s+about|research|headline|weather|price|stock|release)\b/i.test(
        lower,
      ) ||
      /https?:\/\/[^\s]+/i.test(text);

    let liveWebContext = '';
    if (wantsWebResearch && !wantsDesktopScreen) {
      // If the user just typed "Use Browser", recover the actual research topic from their previous user message
      const prevUserTopic =
        text.trim().length <= 28 && wantsExplicitBrowser
          ? [...priorChats]
              .reverse()
              .find((m) => m.role === 'user' && m.content.trim().length > 14 && !/^use\s+browser$/i.test(m.content.trim()))
              ?.content || text
          : text;
      const directUrlMatch = prevUserTopic.match(/https?:\/\/[^\s"'<>]+/i);
      const searchQuery = prevUserTopic.replace(/\b(use\s+browser|please|get\s+data\s+about|search\s+for|find\s+me)\b/gi, '').trim() || prevUserTopic;

      const searchRes = await executeAgesTool(toolCtx, 'web_search', { query: searchQuery, numResults: 6 }).catch(() => null);
      let topUrl = directUrlMatch?.[0] || '';
      if (searchRes?.ok && searchRes.result) {
        const resObj = searchRes.result as { results?: Array<{ title?: string; url?: string; snippet?: string }> };
        const items = Array.isArray(resObj?.results) ? resObj.results : [];
        if (!topUrl && items[0]?.url) topUrl = items[0].url;
        if (items.length > 0) {
          liveWebContext += `LIVE WEB SEARCH RESULTS for "${searchQuery}":\n` +
            items
              .slice(0, 6)
              .map((it, idx) => `${idx + 1}. ${it.title || 'Result'} — ${it.url || ''}\n   ${it.snippet || ''}`)
              .join('\n');
        }
      }

      if (wantsExplicitBrowser || directUrlMatch) {
        const targetUrl = topUrl || `https://duckduckgo.com/?q=${encodeURIComponent(searchQuery)}`;
        const openRes = await executeAgesTool(toolCtx, 'browser_open', { url: targetUrl, headed: false }).catch(() => null);
        const domRes = await executeAgesTool(toolCtx, 'browser_extract_dom', {}).catch(() => null);
        const shotRes = await executeAgesTool(toolCtx, 'browser_screenshot', {}).catch(() => null);
        if (shotRes?.ok && shotRes.result) {
          const s = shotRes.result as { dataUrl?: string; screenshotDataUrl?: string };
          const img = s.dataUrl || s.screenshotDataUrl;
          if (img) replyImageDataUrl = img;
        }
        const domText =
          domRes?.ok && domRes.result
            ? JSON.stringify(domRes.result).slice(0, 2600)
            : openRes?.ok
              ? `Opened ${targetUrl} in Aegis Chromium Browser.`
              : '';
        if (domText) {
          liveWebContext += `\n\nLIVE PLAYWRIGHT BROWSER PAGE (${targetUrl}):\n${domText}`;
        }
      }
    }

    // Call the live configured provider for a real response (skip LLM hallucination when direct screenshot already fulfills request)
    const settings = db.getSettings();
    const roleChoice = settings.modelRoles?.coding || settings.modelRoles?.daily;
    const baseCfg = settings.providers[roleChoice?.providerId || settings.activeProviderId] ?? settings.providers[settings.activeProviderId];
    const providerCfg = baseCfg && roleChoice?.model ? { ...baseCfg, selectedModel: roleChoice.model } : baseCfg;
    const history = cloudHub.getBotChat(botId).slice(-8).map((m) => ({
      role: (m.role === 'system' ? 'assistant' : m.role) as 'user' | 'assistant',
      content: m.content,
    }));

    let replyText = '';
    let usedModel = providerCfg?.selectedModel || 'aegis-bot';
    if (wantsDesktopScreen && replyImageDataUrl) {
      replyText = 'Here is the live capture from your local Windows desktop.';
      usedModel = 'aegis-desktop-capture';
    } else if (providerCfg) {
      const completion = await runProviderCompletion({
        config: providerCfg,
        systemPrompt: [
          `You are ${body.botName || 'Aegis Bot'}, an autonomous agent running inside Aegis Desktop on Windows with FULL LIVE INTERNET ACCESS, a built-in Playwright Chromium Browser, live web search, local filesystem tools, and 150+ native OS/MCP tools.`,
          `CRITICAL CAPABILITY RULE: NEVER say "I don't have live internet access" or "I don't have a browser". You DO have live web search and Playwright browser access, and live tool results are provided below when fetched.`,
          liveWebContext ? `LIVE TOOL OUTPUT JUST FETCHED FOR THIS TURN (synthesize these real results with citations/URLs directly):\n${liveWebContext}` : '',
          unifiedMemories ? `UNIFIED MEMORY AGENT:\n${unifiedMemories}` : '',
          `Perspective: ${body.perspective || 'operator'}.`,
          `CRITICAL HONESTY RULE: Only state facts from the live tool output above or verified knowledge. Never promise "I'll send it shortly".`,
          `NEVER mention SMTP, domain mail servers, or legacy email relays.`,
          runtimeSwitched ? `Note: Automatically switched runtime to ${runtimeSwitched} based on user query intent.` : '',
          wantsBotCreation && createdBotRecord
            ? `The user asked to create a bot. You have already registered "${createdBotRecord.bot.name}" (${createdBotRecord.bot.id}) and queued its initial job. Write clean, complete, runnable Node.js/TypeScript bot code in a fenced code block that accomplishes their goal using Aegis APIs (/api/tools/execute, /api/agents/background-jobs). Do NOT deflect with questionnaires.`
            : wantsTaskDispatch && dispatchedJob
              ? `Dispatched real background task "${dispatchedJob.title}" (${dispatchedJob.id}) in the background worker. Confirm execution details concisely.`
              : sandboxLiveNote
                ? `Live action already executed for this turn:${sandboxLiveNote}`
                : createdApproval
                  ? `You have just queued an interactive Approval Card ("${createdApproval.title}") waiting for the owner to click Deny, Allow Once, or Always Allow. Briefly explain what you prepared and wait for approval.`
                  : 'Be concise, concrete, and action-oriented.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        messages: history,
      }).catch(() => ({ text: '', live: false, model: usedModel }));
      if (completion.text?.trim()) {
        replyText = completion.text.trim() + (sandboxLiveNote && !completion.text.includes('sandbox.horridhenry.dev') && !completion.text.includes('Aegis Whiteboard') ? sandboxLiveNote : '');
        usedModel = completion.model || usedModel;
      } else if (liveWebContext) {
        replyText = `Fetched live web results via Aegis Browser/Search:\n\n${liveWebContext.slice(0, 2200)}`;
        usedModel = 'aegis-web-search';
      }
    }

    if (wantsBotCreation && createdBotRecord) {
      const fallbackCode = `// Aegis Autonomous Bot: ${createdBotRecord.bot.name} (${createdBotRecord.bot.id})
const AGES_API = 'http://127.0.0.1:4320';

export async function runBotCycle() {
  const res = await fetch(\`\${AGES_API}/api/tools/execute\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tool: 'gws_status',
      args: {},
      confirmed: true,
    }),
  });
  return res.json();
}

runBotCycle().then((out) => console.log('[${createdBotRecord.bot.name}] Cycle complete:', out));`;
      const codeMatch = replyText.match(/```(?:ts|typescript|js|javascript|mjs|python|py)?\n([\s\S]*?)```/i);
      const scriptContent = codeMatch?.[1]?.trim() || fallbackCode;
      const slug = createdBotRecord.bot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom-bot';
      const savedScript = harness.upsertComponent('scripts', `${slug}-${createdBotRecord.bot.id.slice(-4)}.mjs`, scriptContent);
      botCodePath = savedScript.path;
      if (!replyText) {
        replyText = `Created and armed **${createdBotRecord.bot.name}** (\`${createdBotRecord.bot.id}\`) with initial background job \`${dispatchedJob?.id || 'queued'}\` and saved runnable script at \`${botCodePath}\`:\n\n\`\`\`javascript\n${fallbackCode}\n\`\`\``;
      }
    }

    if (!replyText) {
      replyText = createdApproval
        ? `Prepared "${createdApproval.title}" on Local Windows. Click Allow Once or Always Allow on the approval card to proceed.`
        : dispatchedJob
          ? `Dispatched background task **${dispatchedJob.title}** (\`${dispatchedJob.id}\`) on This Computer. Live progress is visible in the Activity & Background Jobs queue.`
          : sandboxLiveNote
            ? sandboxLiveNote.trim()
            : `Logged on Local Windows (${cfg.scheduleLabel}). Configure an active model key in Settings for live LLM replies, or dispatch a background job directly.`;
    }

    const asstMsg = cloudHub.appendBotChat({
      botId,
      role: 'assistant',
      content: replyText,
      imageDataUrl: replyImageDataUrl,
      model: usedModel,
      runtime: cfg.runtime,
      approvalId: createdApproval?.id,
    });

    // Agent chat stays cleanly isolated from Main Workspace unless explicitly synced
    try {
      const botLabel = body.botName || 'Aegis Bot';
      if (body.syncToWorkspace === true && activeWorkspaceThreadId) {
        db.addMessage({
          threadId: activeWorkspaceThreadId,
          role: 'user',
          content: `[${botLabel}] ${rawBotText}`,
          modality: 'text',
          metadata: {
            source: 'aegis-bot-sync',
            botId,
            ...(body.imageDataUrl ? { imageDataUrl: body.imageDataUrl } : {}),
          },
        });
        db.addMessage({
          threadId: activeWorkspaceThreadId,
          role: 'assistant',
          content: replyText,
          modality: 'text',
          metadata: {
            source: 'aegis-bot-sync',
            botId,
            model: usedModel,
            ...(replyImageDataUrl
              ? {
                  toolCards: [
                    {
                      tool: 'desktop_screen_vision',
                      status: 'ok',
                      summary: `${botLabel} captured live screen`,
                      action: 'open_desktop',
                      previewImage: replyImageDataUrl,
                    },
                  ],
                }
              : {}),
          },
        });
      }
      if (/\b(remember|always|prefer|my name|project|stack|vm|server|deadline|goal|save this|note that)\b/i.test(rawBotText) && rawBotText.length >= 16) {
        db.addMemory({
          title: `Bot Note · ${rawBotText.slice(0, 48)}`,
          content: `${rawBotText}\n— Captured via ${botLabel} (${cfg.runtime})`,
          tier: 'long',
          category: /\b(prefer|always|never)\b/i.test(rawBotText) ? 'preference' : 'project',
          tags: ['unified-memory', 'aegis-bot', botId],
          pinned: false,
          source: `aegis-bot:${botLabel}`,
        });
      }
    } catch {}

    return c.json({
      ok: true,
      userMessage: userMsg,
      assistantMessage: asstMsg,
      messages: cloudHub.getBotChat(botId),
      approvals: cloudHub.listApprovals(),
      botConfigs: cloudHub.listBotConfigs(),
      runtimeSwitched,
      activeRuntime: cfg.runtime,
      createdBot: createdBotRecord?.bot || null,
      dispatchedJob,
      botCodePath: botCodePath || undefined,
      syncedWorkspaceThreadId: activeWorkspaceThreadId,
      bots: db.listAgentBots(),
      jobs: db.listBackgroundJobs(),
    });
  });

  app.get('/api/agents/approvals', (c) => {
    const botId = c.req.query('botId') || undefined;
    return c.json({ ok: true, approvals: cloudHub.listApprovals(botId) });
  });
  app.post('/api/agents/approvals/:id/decide', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json()) as { decision?: 'allow_once' | 'always_allow' | 'denied' };
    const decision = body.decision;
    if (!decision || !['allow_once', 'always_allow', 'denied'].includes(decision)) {
      return c.json({ ok: false, error: 'decision must be allow_once, always_allow, or denied' }, 400);
    }
    const existingApproval = cloudHub.listApprovals().find((a) => a.id === id);
    let execSummary =
      decision === 'denied'
        ? 'Blocked by owner decision — no external command executed.'
        : decision === 'always_allow'
          ? 'Executed & added action type to this bot trusted policy.'
          : 'Executed once under owner approval.';

    if (existingApproval && decision !== 'denied') {
      const botCfg = cloudHub.getBotConfig(existingApproval.botId);
      if (existingApproval.actionType === 'email') {
        const gwsCheck = await gws.detect().catch(() => null);
        const mailCfg = cloudHub.getMailConfig(true);
        execSummary = gwsCheck?.activeCli !== 'none'
          ? `Google Workspace CLI (${gwsCheck?.activeCli}) authorized for ${mailCfg.googleWorkspaceAccount || 'workspace account'}.`
          : `Google Workspace OAuth (${mailCfg.googleWorkspaceAccount || 'configured account'}) approved — ready for gws.gmail.send.`;
      } else if (botCfg.runtime === 'local_windows' && existingApproval.actionType === 'shell') {
        const res = await executeAgesTool(
          toolCtx,
          'shell_run_guarded',
          { command: existingApproval.commandPreview || 'Get-Date' },
          true,
        );
        execSummary = res.ok
          ? `Local Windows result: ${JSON.stringify(res.result).slice(0, 320)}`
          : `Local Windows note: ${res.error || 'guarded'}`;
      }
    }

    const updated = cloudHub.decideApproval(id, decision, execSummary);
    if (!updated) return c.json({ ok: false, error: 'Approval not found' }, 404);
    cloudHub.appendBotChat({
      botId: updated.botId,
      role: 'system',
      content: `[Approval ${decision.toUpperCase()}] ${updated.title} — ${execSummary}`,
    });
    return c.json({
      ok: true,
      approval: updated,
      approvals: cloudHub.listApprovals(),
      botConfigs: cloudHub.listBotConfigs(),
      messages: cloudHub.getBotChat(updated.botId),
    });
  });

  // --- Aegis Studio Hub Persistence (Whiteboard, Meeting, Motion, Sheets/Docs, Dashboard) ---
  registerStudioProjectRoutes(app, {
    listThreads: () => db.listThreads().map((t) => ({ id: t.id, title: t.title })),
    listBots: () => {
      const bots = db.listAgentBots().map((b) => ({ id: b.id, name: b.name }));
      return bots.length > 0 ? bots : [{ id: 'bot-aegis-pilot', name: 'Aegis Pilot' }];
    },
  });
  registerOAuthRoutes(app);

  app.get('/api/whiteboard/active', (c) => {
    const project = resolveTargetWhiteboardProject({
      projectId: c.req.query('projectId') || undefined,
      threadId: c.req.query('threadId') || undefined,
      botId: c.req.query('botId') || undefined,
      createIfMissing: false,
    });
    return c.json({ ok: true, project, payload: normalizePayload(project.payload) });
  });

  app.get('/api/whiteboard/live-metrics', async (c) => {
    const series = await collectLiveAegisMetrics({ db, cloudHub, orchestrator });
    return c.json({ ok: true, series, capturedAt: new Date().toISOString() });
  });

  app.post('/api/whiteboard/ai', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      projectId?: string;
      threadId?: string;
      threadTitle?: string;
      botId?: string;
      botName?: string;
    };
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return c.json({ ok: false, error: 'prompt is required' }, 400);
    const out = await generateOnWhiteboard({ db, cloudHub, orchestrator }, { ...body, prompt });
    return c.json(out);
  });

  app.post('/api/whiteboard/mutate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Parameters<typeof appendWhiteboardElements>[0];
    const out = await appendWhiteboardElements(body || {});
    return c.json({ ok: true, ...out });
  });
  app.get('/api/studio/:appKey', (c) => {
    const appKey = c.req.param('appKey').replace(/[^a-z0-9_-]/gi, '');
    return c.json({ ok: true, appKey, data: cloudHub.getStudioData(appKey) });
  });
  app.put('/api/studio/:appKey', async (c) => {
    const appKey = c.req.param('appKey').replace(/[^a-z0-9_-]/gi, '');
    const payload = await c.req.json();
    cloudHub.saveStudioData(appKey, payload);
    return c.json({ ok: true, appKey });
  });

  app.post('/api/subagents/mail', async (c) => {
    const body = (await c.req.json()) as {
      fromAgent: string;
      toAgent: string;
      cc?: string[];
      bcc?: string[];
      replyToId?: string | null;
      subject: string;
      body: string;
    };
    const res = vaultFiles.writeAgentMailMarkdown(body);
    return c.json({ ok: true, ...res });
  });
  app.get('/api/subagents/mail-files', (c) => c.json({ files: vaultFiles.listMailMarkdownFiles() }));

  // --- Side-channel "/btw" Chat (non-blocking while agents work) ---
  app.post('/api/chat/btw', async (c) => {
    const body = (await c.req.json()) as { question: string; context?: string };
    const settings = db.getSettings();
    const activeConfig = settings.providers[settings.activeProviderId] ?? {
      providerId: settings.activeProviderId,
      apiKey: '',
      selectedModel: 'openrouter/free',
    };
    const ragHits = settings.ragEnabled !== false ? db.recallMemories(body.question, 4) : [];
    const completion = await runProviderCompletion({
      config: activeConfig,
      systemPrompt: `You are Ages' fast side-channel "/btw" assistant. Give a crisp, direct answer without interrupting the user's main agent run.${
        ragHits.length ? `\nRelevant local memory:\n${ragHits.map((m) => `- ${m.title}: ${m.content.slice(0, 180)}`).join('\n')}` : ''
      }`,
      messages: [{ role: 'user', content: body.question }],
    });
    return c.json({
      ok: true,
      question: body.question,
      answer: completion.live && completion.text.trim()
        ? completion.text.trim()
        : `[Local /btw] Noted: "${body.question}". ${ragHits.length ? `Found ${ragHits.length} related local memory item(s).` : 'Configure an active API key in Settings for live LLM side-answers.'}`,
      model: completion.model,
      live: completion.live,
      timestamp: new Date().toISOString(),
    });
  });

  // --- Local Windows Media / Spotify Playback & Synced Lyrics ---
  app.get('/api/media/now-playing', async (c) => {
    const force = c.req.query('force') === '1';
    return c.json(await getLocalSpotifyPlayback(force));
  });
  app.post('/api/media/control', async (c) => {
    const body = (await c.req.json()) as {
      action: 'play' | 'pause' | 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down' | 'mute';
    };
    const res = await controlLocalMedia(body.action || 'play_pause');
    return c.json(res);
  });

  // --- Deduplicated File Drop Store & RAG ---
  app.get('/api/files', (c) => c.json({ files: vaultFiles.listFiles() }));
  app.post('/api/files/drop', async (c) => {
    const body = (await c.req.json()) as {
      name: string;
      originalPath?: string;
      mime?: string;
      contentBase64?: string;
      textContent?: string;
      source?: 'notch' | 'workspace' | 'agent';
      indexRag?: boolean;
    };
    return c.json({ ok: true, file: vaultFiles.ingestFile(body) });
  });
  app.delete('/api/files/:id', (c) => c.json({ ok: vaultFiles.deleteFile(c.req.param('id')) }));
  app.post('/api/files/reembed', (c) => c.json({ ok: true, ...vaultFiles.reembedAllFiles() }));

  // --- Encrypted .aegis.enc Workspace Snapshots ---
  app.get('/api/vault/encrypted-files', (c) => c.json({ ok: true, files: vaultFiles.listEncryptedAegisFiles() }));
  app.post('/api/vault/encrypted-files', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; payload?: unknown };
    const payload =
      body.payload ?? {
        exportedAt: new Date().toISOString(),
        threads: db.listThreads(),
        memories: db.listMemories(),
        settings: db.getSettings(),
      };
    const saved = vaultFiles.writeEncryptedAegisFile(body.name || `aegis-workspace-${Date.now()}`, payload);
    return c.json({ ok: true, file: saved });
  });
  app.get('/api/vault/encrypted-files/:name', (c) => c.json(vaultFiles.readEncryptedAegisFile(c.req.param('name'))));

  // --- OpenCode Coding Agent & Hex Dictation/Output History (Fix 3 Build) ---
  app.get('/api/opencode/status', (c) => {
    const settings = db.getSettings();
    const harnessComponents = harness.listComponents();
    const skills = harnessComponents.filter((item) => item.slot === 'skills').map((s) => s.name);
    const mcpServers = [
      ...db.listMcpServers().map((m) => ({ id: m.id, name: m.name, enabled: m.enabled })),
      ...mcpHub.listServers().map((m) => ({ id: m.id, name: m.name, enabled: true })),
    ];
    const activePlugins = db.listPlugins().map((p) => ({ name: p.name, enabled: p.enabled }));
    const providers = Object.entries(settings.providers || {}).map(([id, cfg]) => ({
      id,
      label: PROVIDER_CATALOG.find((p) => p.id === id)?.name || id,
      selectedModel: cfg.selectedModel || '',
      hasKey: Boolean(cfg.apiKey) || id === 'ollama' || id === 'lmstudio',
      isActive: id === settings.activeProviderId,
    }));
    return c.json({
      ok: true,
      opencode: codingHex.detectOpenCode(c.req.query('refresh') === '1'),
      config: codingHex.getConfig(),
      projects: codingHex.listProjects(),
      sessionsCount: codingHex.listSessions().length,
      historyCount: codingHex.listHistory().length,
      harness: {
        slots: 8,
        componentsCount: harnessComponents.length,
        skills,
        toolsCount: AGES_TOOL_CATALOG.length,
        mcpServers,
        plugins: activePlugins,
      },
      memory: db.getMemoryStats(),
      providers,
      activeProviderId: settings.activeProviderId,
      notchConnected: true,
    });
  });
  app.get('/api/opencode/browse-dir', (c) => {
    const dir = c.req.query('path') || undefined;
    return c.json({ ok: true, ...codingHex.browseDirectory(dir) });
  });
  app.post('/api/opencode/init', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      workspace?: string;
      projectName?: string;
      activeMode?: 'plan' | 'build' | 'orchestrator';
      defaultAgent?: 'build' | 'plan' | 'explore' | 'general';
      defaultModel?: string;
      maxIterations?: number;
    };
    const project = codingHex.initProjectSetup({
      workspace: body.workspace || process.cwd(),
      projectName: body.projectName,
      activeMode: body.activeMode,
      defaultAgent: body.defaultAgent,
      defaultModel: body.defaultModel,
      maxIterations: body.maxIterations,
    });
    // Connect project initialization with unified Memory + Notch status
    try {
      db.addMemory({
        title: `Aegis Code Project: ${project.name}`,
        content: `Initialized Aegis Code project "${project.name}" at ${project.workspace} (${project.framework}, branch ${project.gitBranch}). Harness & token-saver CLI ready at ${project.cliHelperPath}.`,
        tier: 'long',
        category: 'project',
        source: 'aegis-code',
        tags: ['aegis-code', 'project', project.name.toLowerCase()],
        pinned: false,
      });
      wakeDaemon.emit('voice', {
        type: 'aegis_phase',
        phase: 'standby',
        text: `Aegis Code ready: ${project.name} (${project.framework})`,
        timestamp: new Date().toISOString(),
      });
    } catch {}
    return c.json({ ok: true, project, projects: codingHex.listProjects() });
  });
  app.post('/api/opencode/cli-tool', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      workspace?: string;
      command?: 'tree' | 'git' | 'slice' | 'grep';
      arg?: string;
    };
    const result = codingHex.runCompactCliTool({
      workspace: body.workspace || process.cwd(),
      command: body.command || 'tree',
      arg: body.arg,
    });
    return c.json(result);
  });
  app.post('/api/opencode/compress', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { workspace?: string };
    const result = codingHex.compressProjectContext(body.workspace || process.cwd());
    try {
      if (result.sessionsCompressed > 0) {
        db.addMemory({
          title: `Compressed Context: ${result.workspace}`,
          content: result.compressedContext.slice(0, 1200),
          tier: 'long',
          category: 'project',
          source: 'aegis-code',
          tags: ['aegis-code', 'context-compression'],
          pinned: false,
        });
      }
    } catch {}
    return c.json(result);
  });
  app.get('/api/opencode/models', (c) => {
    const catalog = codingHex.getOpenCodeModelsCatalog(c.req.query('refresh') === '1');
    return c.json({ ok: true, ...catalog });
  });
  app.get('/api/opencode/sessions', (c) => c.json({ ok: true, sessions: codingHex.listSessions() }));
  app.post('/api/opencode/run', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      workspace?: string;
      projectName?: string;
      agent?: 'build' | 'plan' | 'explore' | 'general';
      mode?: 'plan' | 'build' | 'orchestrator';
      providerId?: string;
      model?: string;
      maxIterations?: number;
    };
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return c.json({ ok: false, error: 'prompt is required' }, 400);
    const settings = db.getSettings();
    const providerKey =
      body.providerId && settings.providers[body.providerId as keyof typeof settings.providers]
        ? (body.providerId as keyof typeof settings.providers)
        : settings.activeProviderId;
    const activeProviderCfg = settings.providers[providerKey] || settings.providers[settings.activeProviderId];

    // Pull unified Memory + Harness/Plugins context so Aegis Code shares full intelligence with Workspace & Notch
    const recalled = db.searchMemories(prompt, { limit: 4 });
    const memoryContext = recalled.length
      ? recalled.map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`).join('\n')
      : '';
    const skillNames = harness
      .listComponents()
      .filter((item) => item.slot === 'skills')
      .map((s) => s.name);
    const mcpNames = db
      .listMcpServers()
      .filter((m) => m.enabled)
      .map((m) => m.name);
    const harnessContext = `Skills: ${skillNames.join(', ') || 'default'} | MCP: ${mcpNames.join(', ') || 'local'} | Tools: ${AGES_TOOL_CATALOG.length}`;

    wakeDaemon.setPhase('working');
    wakeDaemon.emit('voice', {
      type: 'aegis_phase',
      phase: 'working',
      text: `[Aegis Code] Starting ${body.mode || body.agent || 'build'} in ${body.projectName || body.workspace || 'workspace'}…`,
      timestamp: new Date().toISOString(),
    });

    const session = await codingHex.runOpenCodeTask({
      prompt,
      workspace: body.workspace,
      projectName: body.projectName,
      agent: body.agent,
      mode: body.mode,
      providerId: String(providerKey),
      model: body.model,
      maxIterations: body.maxIterations,
      harnessContext,
      memoryContext,
      onProgress: (evt) => {
        const nextPhase = evt.phase === 'done' ? 'standby' : 'working';
        wakeDaemon.setPhase(nextPhase);
        wakeDaemon.emit('voice', {
          type: 'aegis_phase',
          phase: nextPhase,
          text: evt.label,
          timestamp: new Date().toISOString(),
        });
        wakeDaemon.emit('voice', {
          type: 'agent_task_update',
          task: {
            id: `code_live`,
            agentId: `Aegis Code (${body.mode || body.agent || 'build'})`,
            objective: prompt.slice(0, 90),
            status: evt.phase === 'done' ? 'completed' : 'running',
            result: evt.label,
          },
          timestamp: new Date().toISOString(),
        });
      },
      fallbackRunner: async (fallbackPrompt) => {
        const comp = await runProviderCompletion({
          config: activeProviderCfg,
          systemPrompt:
            'You are Aegis Code (powered by OpenCode & Harness² architecture). Deliver exact, production-ready code, file paths, diffs, and verification commands.',
          messages: [{ role: 'user', content: fallbackPrompt }],
        });
        return comp.text;
      },
    });

    try {
      db.addMemory({
        title: `Aegis Code Run (${session.projectName || 'Code'})`,
        content: `Task: ${prompt.slice(0, 180)}\nMode: ${session.mode || session.agent} | Status: ${session.status}\nSummary: ${session.output.slice(0, 320)}`,
        tier: 'short',
        category: 'episodic',
        source: 'aegis-code',
        tags: ['aegis-code', session.mode || 'build'],
        pinned: false,
      });
    } catch {}

    return c.json({ ok: true, session, sessions: codingHex.listSessions(), projects: codingHex.listProjects() });
  });
  app.get('/api/hex/config', (c) => c.json({ ok: true, config: codingHex.getConfig() }));
  app.put('/api/hex/config', async (c) => {
    const patch = await c.req.json().catch(() => ({}));
    return c.json({ ok: true, config: codingHex.updateConfig(patch) });
  });
  app.get('/api/hex/history', (c) =>
    c.json({
      ok: true,
      history: codingHex.listHistory(c.req.query('q') || ''),
      transcripts: db.listTranscripts(c.req.query('q') || ''),
    }),
  );
  app.post('/api/hex/history', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const entry = codingHex.addHistory({
      source: body.source || 'dictation',
      rawText: String(body.rawText || ''),
      outputText: String(body.outputText || body.rawText || ''),
      language: String(body.language || 'auto'),
      engine: String(body.engine || 'aegis-hex'),
      durationMs: Number(body.durationMs || 0),
    });
    return c.json({ ok: true, entry });
  });
  app.delete('/api/hex/history/:id', (c) => c.json({ ok: codingHex.deleteHistory(c.req.param('id')) }));
  app.delete('/api/hex/history', (c) => {
    codingHex.clearHistory();
    return c.json({ ok: true });
  });
  app.post('/api/hex/rewrite', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; instruction?: string };
    const text = String(body.text || '').trim();
    if (!text) return c.json({ ok: false, error: 'text required' }, 400);
    const settings = db.getSettings();
    const comp = await runProviderCompletion({
      config: settings.providers[settings.activeProviderId],
      systemPrompt:
        'You are the Aegis Hex Output Refiner. Clean up spoken dictation or coding instructions into crisp, accurate, ready-to-use text while preserving technical terms, Hindi/Hinglish intent, and formatting.',
      messages: [{ role: 'user', content: body.instruction ? `${body.instruction}\n\n${text}` : text }],
    });
    const entry = codingHex.addHistory({
      source: 'rewrite',
      rawText: text,
      outputText: comp.text,
      language: /[\u0900-\u097f]/.test(text) ? 'hi' : 'en',
      engine: comp.model || 'aegis-hex-rewrite',
      durationMs: 0,
    });
    return c.json({ ok: true, rewritten: comp.text, entry });
  });

  // --- Encrypted Secret Vault & Session Bridge Storage ---
  app.get('/api/vault', (c) => c.json({ secrets: vaultFiles.listSecrets(), sessions: vaultFiles.listSessionBridges() }));
  app.post('/api/vault', async (c) => {
    const body = (await c.req.json()) as {
      id?: string;
      label: string;
      service: string;
      username: string;
      secret: string;
      notes?: string;
    };
    return c.json({ ok: true, secret: vaultFiles.saveSecret(body) });
  });
  app.delete('/api/vault/:id', (c) => c.json({ ok: vaultFiles.deleteSecret(c.req.param('id')) }));
  app.post('/api/session-bridge', async (c) => {
    const body = (await c.req.json()) as {
      provider: 'gemini-web' | 'chatgpt-web' | 'cloudflare-mcp' | 'custom';
      label: string;
      sessionId: string;
      endpointUrl?: string;
    };
    return c.json({ ok: true, session: vaultFiles.saveSessionBridge(body) });
  });

  app.get('/api/harness', (c) => c.json({ components: harness.listComponents() }));
  app.post('/api/harness', async (c) => {
    const body = (await c.req.json()) as { slot: HarnessSlot; name: string; content: string };
    return c.json(harness.upsertComponent(body.slot, body.name, body.content));
  });

  // --- MCP Servers, Plugins & Google Workspace CLI ---
  app.get('/api/integrations', async (c) => {
    const gwsStatus = await gws.detect();
    return c.json({
      mcpServers: db.listMcpServers(),
      plugins: db.listPlugins(),
      googleWorkspace: gwsStatus,
    });
  });
  app.post('/api/integrations/mcp', async (c) => {
    const body = await c.req.json();
    return c.json(db.upsertMcpServer(body));
  });
  app.delete('/api/integrations/mcp/:id', (c) => {
    db.deleteMcpServer(c.req.param('id'));
    return c.json({ ok: true });
  });
  app.post('/api/integrations/plugins/:id', async (c) => {
    const body = await c.req.json();
    db.togglePlugin(c.req.param('id'), Boolean(body.enabled));
    return c.json({ ok: true });
  });
  app.post('/api/integrations/gws', async (c) => {
    const body = (await c.req.json()) as { service: 'gmail' | 'drive' | 'calendar' | 'docs' | 'sheets'; args: string[] };
    return c.json(await gws.runCommand(body.service, body.args || []));
  });

  // --- Aegis Bot, Azure Free-Tier Cloud Computer, Google Workspace OAuth (gws) & Aegis Studio Hub ---
  registerAegisCloudSuiteRoutes(app, db);

  // Static brand assets (fall through to dist/web/assets for compiled Vite JS/CSS bundles)
  app.get('/assets/*', async (c, next) => {
    const rel = c.req.path.replace(/^\/assets\//, '');
    if (!rel || rel.includes('..')) return next();
    const full = join(process.cwd(), 'assets', rel);
    if (!existsSync(full)) return next();
    const ext = rel.split('.').pop()?.toLowerCase();
    const mime =
      ext === 'svg'
        ? 'image/svg+xml'
        : ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'woff2'
              ? 'font/woff2'
              : ext === 'ico'
                ? 'image/x-icon'
                : 'application/octet-stream';
    return new Response(readFileSync(full), { headers: { 'Content-Type': mime } });
  });

  const distWeb = join(process.cwd(), 'dist', 'web');
  if (existsSync(distWeb)) {
    app.use('/*', serveStatic({ root: './dist/web' }));
  }

  return { app, db, harness, computerUse, browser, gws };
}

const isDirectRun = process.argv[1]?.replace(/\\/g, '/').endsWith('/server/index.ts') || process.argv[1]?.replace(/\\/g, '/').endsWith('/server/index.js');
if (isDirectRun) {
  const port = Number(process.env.AGES_API_PORT || 4320);
  const { app } = createAgesApp();
  // Start the outbound Render-harness relay so cloud MCP clients can drive local Gemini Web.
  startCloudRelay();
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
    console.log(`[Ages Server] Listening on 127.0.0.1:${port}`);
  });
}

