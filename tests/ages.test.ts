import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createAgesApp } from '../src/server/index.js';
import { PROVIDER_CATALOG, getProviderById, searchProviders } from '../src/shared/providers.js';
import { AGES_TOOL_CATALOG } from '../src/server/tools.js';
import { AgesPluginManager } from '../src/server/plugins.js';
import {
  BUILTIN_3D_SCENES,
  buildProceduralFallbackScene,
  buildSketch2DSpec,
  matchBuiltin3DScene,
} from '../src/shared/threeBrain.js';
import { computeLocalEmbedding, cosineSimilarity } from '../src/server/memory.js';
import {
  cosineVoiceSimilarity,
  extractSpectralVoiceprint,
  sanitizeSpeechText,
} from '../src/renderer/lib/wakeWord.js';

describe('Ages Desktop AI Workstation — Comprehensive Test Suite', () => {
  it('1. Registers all requested providers including Inception, Ollama, Custom OpenAI/Anthropic, and Stealth Keyless', () => {
    expect(PROVIDER_CATALOG.length).toBeGreaterThanOrEqual(18);
    const required = [
      'openrouter',
      'groq',
      'nvidia-nim',
      'gemini',
      'openai',
      'anthropic',
      'ollama',
      'inception',
      'stealth-pollinations',
      'cerebras',
      'mistral',
      'custom-openai',
      'custom-anthropic',
    ];
    for (const id of required) {
      expect(getProviderById(id)).toBeDefined();
    }
    const stealthHits = searchProviders('stealth');
    expect(stealthHits.some((p) => !p.requiresKey)).toBe(true);
    expect(searchProviders('nvidia').some((p) => p.id === 'nvidia-nim')).toBe(true);
    expect(searchProviders('mercury').some((p) => p.id === 'openrouter' || p.id === 'inception')).toBe(true);
  });

  it('2. Exposes ~60 dedicated Ages tools across all 7 categories with UIA vision-free flags & risk labels', () => {
    expect(AGES_TOOL_CATALOG.length).toBeGreaterThanOrEqual(58);
    const categories = new Set(AGES_TOOL_CATALOG.map((t) => t.category));
    expect(categories.has('desktop_uia')).toBe(true);
    expect(categories.has('ages_browser')).toBe(true);
    expect(categories.has('overlay_3d')).toBe(true);
    expect(categories.has('memory')).toBe(true);
    expect(categories.has('filesystem_shell')).toBe(true);
    expect(categories.has('subagents_harness')).toBe(true);
    expect(categories.has('mcp_gws_plugins')).toBe(true);

    const visionFreeCount = AGES_TOOL_CATALOG.filter((t) => t.visionFree).length;
    expect(visionFreeCount).toBeGreaterThanOrEqual(12);
    expect(AGES_TOOL_CATALOG.some((t) => t.name === 'desktop_vision_click' && !t.visionFree)).toBe(true);
  });

  it('3. Performs SQLite Hybrid RAG (FTS5 + local embeddings), Knowledge Graph, Threads, Messages & Transcripts', () => {
    const { db } = createAgesApp(':memory:');

    // Embedding sanity
    const e1 = computeLocalEmbedding('high bypass turbofan jet engine compressor');
    const e2 = computeLocalEmbedding('turbofan jet engine bypass ratio');
    const e3 = computeLocalEmbedding('chocolate cake baking recipe sugar');
    expect(cosineSimilarity(e1, e2)).toBeGreaterThan(cosineSimilarity(e1, e3));

    // Hybrid RAG Memory
    const mem = db.addMemory({
      tier: 'long',
      category: 'project',
      title: 'Turbofan Bypass Study',
      content: 'High-bypass turbofan engines push 80% of air around the core for fuel efficiency.',
      source: 'test',
      pinned: false,
      tags: ['aviation', 'jet-engine'],
    });
    db.togglePinMemory(mem.id, true);
    const hits = db.recallMemories('turbofan bypass efficiency', 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].title).toBe('Turbofan Bypass Study');
    expect(hits[0].pinned).toBe(true);

    // Temporal Knowledge Graph
    const edge = db.addKnowledgeEdge({
      sourceEntity: 'Turbofan',
      relation: 'contains',
      targetEntity: 'Axial Compressor',
      context: 'Jet engine cutaway session',
      confidence: 0.95,
    });
    expect(db.listKnowledgeEdges('Turbofan').some((e) => e.id === edge.id)).toBe(true);

    // Threads & Messages
    const thread = db.createThread('Jet Engine Research');
    db.addMessage({ threadId: thread.id, role: 'user', content: 'Explain jet engine', modality: 'voice' });
    db.addMessage({ threadId: thread.id, role: 'assistant', content: 'A turbofan accelerates bypass air.', modality: 'voice' });
    expect(db.listMessages(thread.id).length).toBe(2);

    // Multilingual Voice Transcripts
    db.addTranscript({
      threadId: thread.id,
      speaker: 'user',
      language: 'hi-IN',
      text: 'Hey Ages, 3D brain dikhao',
      engine: 'faster-whisper-turbo',
      durationMs: 1400,
    });
    const tr = db.listTranscripts('brain');
    expect(tr.length).toBe(1);
    expect(tr[0].language).toBe('hi-IN');

    // Delete memory cleanup
    db.deleteMemory(mem.id);
    expect(db.listMemories().some((m) => m.id === mem.id)).toBe(false);
  });

  it('4. Hybrid 3D Brain matches built-in parametric models, deep-dives Brain->Neurons, caches in SQLite & builds 2D sketches', () => {
    const { db } = createAgesApp(':memory:');
    expect(Object.keys(BUILTIN_3D_SCENES)).toEqual(
      expect.arrayContaining(['turbofan', 'brain', 'neurons', 'heart', 'dna', 'cpu', 'slam_bot']),
    );

    const turbofan = matchBuiltin3DScene('explain jet engine');
    expect(turbofan?.parts.some((p) => p.shape === 'lathe_cutaway')).toBe(true);
    expect(turbofan?.parts.some((p) => p.shape === 'radial_array')).toBe(true);
    expect(turbofan?.parts.some((p) => p.shape === 'flow_stream')).toBe(true);

    const brain = matchBuiltin3DScene('create a 3D brain');
    expect(brain).not.toBeNull();
    expect(brain!.parts.some((p) => p.shape === 'sculpted_organic')).toBe(true);
    expect(brain!.parts.some((p) => Boolean(p.deepDive))).toBe(true);
    db.save3DAsset(brain!);

    // Real-time microscopic drill-down: Brain -> Cortical Neurons
    const neurons = matchBuiltin3DScene('expand the human brain and show me the neurons');
    expect(neurons?.template).toBe('neurons');
    expect(neurons?.parentSceneSlug).toBe('human-brain-3d');
    expect(neurons!.parts.some((p) => p.shape === 'tube_curve')).toBe(true);

    const cached = db.findCached3DAsset('human brain 3d');
    expect(cached?.cached).toBe(true);
    expect(cached?.source).toBe('cache');

    const fallback = buildProceduralFallbackScene('Quantum Ion Thruster');
    expect(fallback.parts.length).toBeGreaterThanOrEqual(4);
    expect(fallback.walkthrough.length).toBeGreaterThanOrEqual(2);

    const sketch = buildSketch2DSpec('Photosynthesis Light Reaction');
    expect(sketch.steps.length).toBeGreaterThanOrEqual(4);
    expect(sketch.followUps.length).toBeGreaterThanOrEqual(2);
  });

  it('5. ONNX Wake-Word voiceprint extractor, cosine matcher, enrollment persistence & speech sanitizer work accurately', () => {
    const { db } = createAgesApp(':memory:');
    const sampleA = new Float32Array(2048).map((_, i) => Math.sin(i * 0.12) * 0.45);
    const sampleA2 = new Float32Array(2048).map((_, i) => Math.sin(i * 0.12 + 0.05) * 0.44);
    const sampleNoise = new Float32Array(2048).map((_, i) => (i % 2 === 0 ? 0.8 : -0.8));

    const vA = extractSpectralVoiceprint(sampleA, 32);
    const vA2 = extractSpectralVoiceprint(sampleA2, 32);
    const vNoise = extractSpectralVoiceprint(sampleNoise, 32);

    expect(vA.length).toBe(32);
    expect(cosineVoiceSimilarity(vA, vA2)).toBeGreaterThan(0.95);
    expect(cosineVoiceSimilarity(vA, vA2)).toBeGreaterThan(cosineVoiceSimilarity(vA, vNoise));

    db.addWakeWordSample('Hey Ages', vA, 1300);
    db.addWakeWordSample('Hey Ages', vA2, 1250);
    expect(db.getWakeWordSamples('Hey Ages').length).toBe(2);
    expect(db.getSettings().wakeWord.enrolledSamples).toBe(2);

    db.clearWakeWordSamples('Hey Ages');
    expect(db.getSettings().wakeWord.enrolledSamples).toBe(0);

    // Speech punctuation sanitizer
    const cleaned = sanitizeSpeechText('**Turbofan**: `Air` enters -> ```const x = 1;``` [cool]');
    expect(cleaned).not.toContain('**');
    expect(cleaned).not.toContain('```');
    expect(cleaned).toContain('Turbofan');
  });

  it('6. Everything-is-a-Plugin runtime, Harness² 8-component loader & Subagent charters operate cleanly', () => {
    const { db, harness } = createAgesApp(':memory:');
    const plugins = new AgesPluginManager(db);

    expect(plugins.isToolEnabledByPlugins('desktop_snapshot')).toBe(true);
    expect(plugins.collectTurnDirectives({ userInput: 'explain 3d brain', threadId: 't1', recalledMemories: 0 }).length).toBeGreaterThan(0);

    db.togglePlugin('plugin-uia-cua', false);
    expect(plugins.isToolEnabledByPlugins('desktop_snapshot')).toBe(false);

    const components = harness.listComponents();
    const slots = new Set(components.map((c) => c.slot));
    expect(slots.size).toBe(8);

    const charters = harness.listSubagentCharters();
    expect(charters.length).toBeGreaterThanOrEqual(6);
    expect(charters.some((c) => c.id === '3d-architect')).toBe(true);
    expect(charters.some((c) => c.id === 'desktop-operator')).toBe(true);
  });

  it('7. REST API endpoints handle health, settings, providers, chat, 3D generation, region Q&A, MCP CRUD, subagents & destructive guard', async () => {
    const { app } = createAgesApp(':memory:');

    // Health
    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; toolsCount: number; providersCount: number };
    expect(health.ok).toBe(true);
    expect(health.toolsCount).toBeGreaterThanOrEqual(58);
    expect(health.providersCount).toBeGreaterThanOrEqual(18);

    // Settings update
    const setRes = await app.request('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fallbackHotkey: 'Ctrl+Shift+A', renderStyleDefault: 'sketchy' }),
    });
    expect(setRes.status).toBe(200);
    const updatedSettings = (await setRes.json()) as { fallbackHotkey: string };
    expect(updatedSettings.fallbackHotkey).toBe('Ctrl+Shift+A');

    // Chat + zero hardcoded 3D hijack (3D is handled cleanly by Overlay + Gemini Visual Bridge)
    const threadsRes = await app.request('/api/threads');
    const { threads } = (await threadsRes.json()) as { threads: Array<{ id: string }> };
    const chatRes = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: threads[0].id, message: 'Create a 3D brain please' }),
    });
    expect(chatRes.status).toBe(200);
    const chat = (await chatRes.json()) as { visual3D: unknown; assistantMessage: { content: string } };
    expect(chat.visual3D).toBeNull();
    expect(chat.assistantMessage.content.length).toBeGreaterThan(5);

    // Ephemeral voice chat should NOT pollute workspace thread history
    const beforeMsgsRes = await app.request(`/api/threads/${threads[0].id}/messages`);
    const beforeCount = ((await beforeMsgsRes.json()) as { messages: unknown[] }).messages.length;
    const ephRes = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: threads[0].id, message: 'Quick voice status check', modality: 'voice', ephemeral: true }),
    });
    expect(ephRes.status).toBe(200);
    const afterMsgsRes = await app.request(`/api/threads/${threads[0].id}/messages`);
    const afterCount = ((await afterMsgsRes.json()) as { messages: unknown[] }).messages.length;
    expect(afterCount).toBe(beforeCount);

    // OAuth broker, Composio 2000+ catalog, and Gemini Visual Bridge thread APIs
    const oauthRes = await app.request('/api/oauth/status');
    expect(oauthRes.status).toBe(200);
    const compRes = await app.request('/api/composio/toolkits?limit=12');
    expect(compRes.status).toBe(200);
    const bridgeRes = await app.request('/api/bridge/threads');
    expect(bridgeRes.status).toBe(200);

    // Visual 2D endpoint (zero-fallback: returns 503 cleanly when offline/test without live cloud key)
    const sketchRes = await app.request('/api/visual/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Transformer Attention', mode: '2d' }),
    });
    expect(sketchRes.status).toBe(503);
    const sketchJson = (await sketchRes.json()) as { ok: boolean; mode: string; error: string };
    expect(sketchJson.ok).toBe(false);
    expect(sketchJson.mode).toBe('2d');
    expect(sketchJson.error.length).toBeGreaterThan(5);

    // Region Q&A endpoint
    const qaRes = await app.request('/api/visual/region-qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sceneTitle: 'Human Brain',
        partName: 'Frontal Lobe',
        partDescription: 'Executive reasoning and planning center.',
      }),
    });
    const qa = (await qaRes.json()) as { answer: string; followUps: string[]; shouldOfferZoom: boolean };
    expect(qa.answer).toContain('Frontal Lobe');
    expect(qa.shouldOfferZoom).toBe(true);
    expect(qa.followUps.length).toBeGreaterThan(0);

    // Dynamic MCP server CRUD
    const addMcp = await app.request('/api/integrations/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Custom MCP',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-memory'],
        enabled: true,
        description: 'Test MCP',
      }),
    });
    const mcpCreated = (await addMcp.json()) as { id: string };
    expect(mcpCreated.id).toBeTruthy();
    const delMcp = await app.request(`/api/integrations/mcp/${mcpCreated.id}`, { method: 'DELETE' });
    expect(delMcp.status).toBe(200);

    // Destructive tool guard (must refuse without confirmed: true)
    const guardRes = await app.request('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'shell_run_guarded', args: { command: 'Write-Output hi' }, confirmed: false }),
    });
    const guard = (await guardRes.json()) as { ok: boolean; requiresConfirmation: boolean };
    expect(guard.ok).toBe(false);
    expect(guard.requiresConfirmation).toBe(true);

    // Safe read tool execution + audit trail
    const telRes = await app.request('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'system_telemetry' }),
    });
    const tel = (await telRes.json()) as { ok: boolean; result: { cpus: number } };
    expect(tel.ok).toBe(true);
    expect(tel.result.cpus).toBeGreaterThan(0);

    // Subagent spawn & durable run record
    const spawnRes = await app.request('/api/subagents/spawn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'researcher', objective: 'Summarize cached memory' }),
    });
    expect(spawnRes.status).toBe(200);
    const run = (await spawnRes.json()) as { id: string; agentId: string };
    expect(run.agentId).toBe('researcher');
  });

  it('8. Validates Electron main/preload JS syntax, native Win+Shift PowerShell hook, SVG assets & Python voice sidecar syntax', () => {
    const root = process.cwd();
    const requiredFiles = [
      'electron/main.cjs',
      'electron/preload.cjs',
      'electron/native-hotkey.ps1',
      'notch.html',
      'src/notch/NotchApp.tsx',
      'src/overlay/threeEngine.ts',
      'assets/aegis-loader.svg',
      'assets/aegis-logo.svg',
      'assets/aegis-logo-dark.svg',
      'assets/aegis-logo-horizontal.svg',
      'assets/aegis-mark.svg',
      'services/voice/server.py',
      'services/voice/requirements.txt',
      'start.bat',
      'start.ps1',
      'ARCHITECTURE.md',
    ];
    for (const rel of requiredFiles) {
      expect(existsSync(join(root, rel))).toBe(true);
    }

    // Syntax check Electron CJS files using Node --check
    execFileSync(process.execPath, ['--check', join(root, 'electron/main.cjs')]);
    execFileSync(process.execPath, ['--check', join(root, 'electron/preload.cjs')]);

    // Check native Win+Shift hook contains WH_KEYBOARD_LL and clean trigger token
    const hookSrc = readFileSync(join(root, 'electron/native-hotkey.ps1'), 'utf8');
    expect(hookSrc).toContain('WH_KEYBOARD_LL');
    expect(hookSrc).toContain('AGES_HOTKEY_WIN_SHIFT');

    // Syntax check Python voice sidecar via py_compile
    execFileSync('python', ['-m', 'py_compile', join(root, 'services/voice/server.py')]);
  });

  it('9. Unifies shared Aegis Whiteboard projects/AI endpoints and Cloud VM interactive viewer route', async () => {
    const { app } = createAgesApp(':memory:');

    // Interactive Linux GUI viewer served cleanly (never {"detail":"Not Found"})
    const viewerRes = await app.request('/api/azure/sandbox/desktop/viewer');
    expect(viewerRes.status).toBe(200);
    const viewerHtml = await viewerRes.text();
    expect(viewerHtml).toContain('Ubuntu GUI (:99');
    expect(viewerHtml).toContain('VM Root Shell');
    expect(viewerHtml).toContain('/api/azure/sandbox/desktop/screenshot');

    // Live runtime metrics endpoint (real counts, never hardcoded zero-tool mocks)
    const liveRes = await app.request('/api/whiteboard/live-metrics');
    expect(liveRes.status).toBe(200);
    const liveJson = (await liveRes.json()) as { ok: boolean; series: Array<{ label: string; value: number }> };
    expect(liveJson.ok).toBe(true);
    expect(liveJson.series.some((s) => s.label === 'Tools' && s.value >= 58)).toBe(true);

    // Create isolated whiteboard project for test, mutate/read, then delete so workspace data stays clean
    const createdProjRes = await app.request('/api/studio/projects/whiteboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Vitest Temp Board', linkMode: 'standalone', payload: { items: [], edges: [], strokes: [] } }),
    });
    expect(createdProjRes.status).toBe(200);
    const createdProj = (await createdProjRes.json()) as { project: { id: string } };

    // Mutate + AI whiteboard routes persist to shared studio-projects whiteboard catalog
    const mutateRes = await app.request('/api/whiteboard/mutate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: createdProj.project.id,
        items: [
          { id: 'n1', kind: 'section', title: 'Test Node', body: 'Shared body', tone: 'cream' },
          { id: 'n2', kind: 'sticky', title: 'Test Followup', body: '- [ ] Verify edge', tone: 'amber' },
        ],
        edges: [{ from: 'n1', to: 'n2', label: 'next' }],
      }),
    });
    expect(mutateRes.status).toBe(200);
    const mutated = (await mutateRes.json()) as {
      ok: boolean;
      project: { id: string; payload: { items: Array<{ title: string }>; edges: Array<{ label?: string }> } };
    };
    expect(mutated.ok).toBe(true);
    expect(mutated.project.payload.items.some((it) => it.title === 'Test Node')).toBe(true);
    expect(mutated.project.payload.edges.some((ed) => ed.label === 'next')).toBe(true);

    // Read tool inspects that exact project
    const readTool = await app.request('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'studio_whiteboard_read', args: { projectId: mutated.project.id } }),
    });
    const readJson = (await readTool.json()) as { ok: boolean; result: { projectId: string; items: unknown[] } };
    expect(readJson.ok).toBe(true);
    expect(readJson.result.projectId).toBe(mutated.project.id);
    expect(readJson.result.items.length).toBeGreaterThanOrEqual(2);

    // Clean up temporary test board
    const delProj = await app.request(`/api/studio/projects/whiteboard/${mutated.project.id}`, { method: 'DELETE' });
    expect(delProj.status).toBe(200);
  });

  it('13. Executes live web_search in Workspace /api/chat for current-events queries', async () => {
    const { app } = createAgesApp(':memory:');
    const threadRes = await app.request('/api/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Web Search Test' }),
    });
    const threadJson = (await threadRes.json()) as { id?: string; thread?: { id: string } };
    const threadId = threadJson.thread?.id || threadJson.id || '';
    const chatRes = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId,
        message: 'Get latest news about AI solving Riemann hypothesis',
      }),
    });
    expect(chatRes.status).toBe(200);
    const chatJson = (await chatRes.json()) as {
      toolCards?: Array<{ tool: string; status: string; summary: string }>;
      chainOfThought?: string[];
    };
    expect(Array.isArray(chatJson.toolCards)).toBe(true);
    expect(chatJson.toolCards?.some((c) => c.tool === 'web_search')).toBe(true);
  });

  it('14. Dynamically decomposes goals and spawns bespoke multi-agent teams with scoped tools', async () => {
    const { app } = createAgesApp(':memory:');
    const res = await app.request('/api/agents/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        goal: 'Research AI math breakthroughs and build a summary web page',
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      agents: Array<{ identity: string; role: string; perspective: string; scopedTools: string[]; job: { id: string } }>;
    };
    expect(data.ok).toBe(true);
    expect(data.agents.length).toBeGreaterThanOrEqual(2);
    expect(data.agents[0]?.scopedTools.length).toBeGreaterThan(0);
    expect(data.agents[0]?.job?.id).toBeTruthy();
  });
});
