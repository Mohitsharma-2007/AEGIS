import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  AgentMailMessage,
  AppSettings,
  ChatMessage,
  ChatThread,
  EdgeLightingSettings,
  KnowledgeEdge,
  McpServerConfig,
  MemoryItem,
  PluginConfig,
  ScheduleItem,
  SubagentRun,
  ThreeDSceneSpec,
  VoiceTranscript,
} from '../shared/types.js';

const EMBED_DIM = 256;

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'with', 'by', 'as', 'it', 'this', 'that', 'be', 'are', 'was', 'were',
]);

export function chunkText(text: string, maxChars = 480, overlap = 80): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  const step = Math.max(1, maxChars - Math.min(overlap, Math.floor(maxChars / 2)));
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const lastSpace = clean.lastIndexOf(' ', end);
      if (lastSpace > start + Math.floor(maxChars * 0.5)) {
        end = lastSpace;
      }
    }
    const slice = clean.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function safeParseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim()).filter(Boolean);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function safeParseEmbedding(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw.map((v) => Number(v) || 0);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => Number(v) || 0) : [];
  } catch {
    return [];
  }
}

export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float32Array(EMBED_DIM);
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const token = tokens[tIdx];
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % EMBED_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * (1.15 + Math.min(token.length, 14) * 0.08);

    // Secondary hash projection to reduce collision noise
    let hAlt = 5381;
    for (let i = 0; i < token.length; i++) hAlt = ((hAlt << 5) + hAlt) ^ token.charCodeAt(i);
    vec[(hAlt >>> 0) % EMBED_DIM] += ((hAlt & 2) === 0 ? 1 : -1) * 0.65;

    // Word bigram feature for phrase semantics (e.g. "aegis science", "cloud vm")
    if (tIdx + 1 < tokens.length) {
      const bigram = `${token}_${tokens[tIdx + 1]}`;
      let hb = 2166136261;
      for (let i = 0; i < bigram.length; i++) {
        hb ^= bigram.charCodeAt(i);
        hb = Math.imul(hb, 16777619);
      }
      vec[(hb >>> 0) % EMBED_DIM] += ((hb & 1) === 0 ? 1 : -1) * 0.85;
    }

    // Character trigram boost for morphological / Hindi / Hinglish partial matches
    for (let i = 0; i < token.length - 2; i++) {
      const tri = token.slice(i, i + 3);
      let h2 = 5381;
      for (let j = 0; j < tri.length; j++) h2 = ((h2 << 5) + h2) ^ tri.charCodeAt(j);
      vec[(h2 >>> 0) % EMBED_DIM] += 0.32;
    }
  }

  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

export const DEFAULT_EDGE_LIGHTING: EdgeLightingSettings = {
  enabled: true,
  preset: 'phase_adaptive',
  customColor: '#38bdf8',
  phaseColors: {
    listening: '#38bdf8',
    thinking: '#a78bfa',
    working: '#d96b52',
    speaking: '#f5b544',
  },
  intensity: 0.85,
  thickness: 5,
  animationSpeed: 1.0,
  fullscreenAmbilight: true,
  videoEnhancerEnabled: false,
  videoEnhancerMode: 'svg',
  videoEnhancerStrength: 0.45,
};

export const DEFAULT_RSS_FEEDS: string[] = [
  'https://hnrss.org/frontpage',
  'https://feeds.arstechnica.com/arstechnica/technology-lab',
];

export const DEFAULT_SETTINGS: AppSettings = {
  activeProviderId: 'inception',
  providers: {
    inception: {
      providerId: 'inception',
      apiKey: '',
      selectedModel: 'mercury-3',
      visionModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      threeDModel: 'mercury-3',
    },
    openrouter: {
      providerId: 'openrouter',
      apiKey: '',
      selectedModel: 'openrouter/free',
      visionModel: 'openrouter/free',
      threeDModel: 'openrouter/free',
    },
    'nvidia-nim': {
      providerId: 'nvidia-nim',
      apiKey: '',
      selectedModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      visionModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      threeDModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    },
    tokenharbor: {
      providerId: 'tokenharbor',
      apiKey: '',
      selectedModel: 'deepseek-v4.1-flash:free',
      visionModel: 'deepseek-v4.1-flash:free',
      threeDModel: 'deepseek-v4.1-flash:free',
    },
    'stealth-pollinations': {
      providerId: 'stealth-pollinations',
      apiKey: '',
      selectedModel: 'openai',
      visionModel: 'openai',
      threeDModel: 'qwen-coder',
      keylessMode: true,
    },
    ollama: {
      providerId: 'ollama',
      apiKey: '',
      selectedModel: 'qwen3-vl:4b',
      visionModel: 'qwen3-vl:4b',
      threeDModel: 'qwen3:4b',
      keylessMode: true,
    },
  },
  modelRoles: {
    daily: { providerId: 'nvidia-nim', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
    vision: { providerId: 'nvidia-nim', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
    visual3d: {
      providerId: 'nvidia-nim',
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      useGeminiWebBridge: false,
    },
    coding: { providerId: 'nvidia-nim', model: 'nvidia/nemotron-3-ultra-550b-a55b' },
  },
  oauthBrokerUrl: 'https://auth.horridhenry.dev',
  hotkey: 'Ctrl+Alt',
  fallbackHotkey: 'Alt+Shift+A',
  renderStyleDefault: 'sketchy',
  shareScreenEnabled: true,
  wakeWord: {
    phrase: 'Hey Ages',
    enabled: true,
    threshold: 0.72,
    enrolledSamples: 0,
    onnxModelReady: true,
  },
  voice: {
    sttEngine: 'groq-whisper',
    ttsEngine: 'edge-tts-in',
    language: 'auto-in',
    voiceName: 'en-IN-NeerjaNeural',
    gpuDevice: 'NVIDIA RTX 5050 8GB (CUDA)',
    bargeInEnabled: true,
  },
  browserMode: 'embedded',
  computerUseMode: 'uia-first',
  permissions: {
    desktopControl: true,
    browserControl: true,
    shellExecution: true,
    fileWrites: true,
    googleWorkspace: true,
    confirmDestructive: true,
    autoApproveAll: false,
  },
  notch: {
    style: 'attached',
    glassOpacity: 0.86,
    enableMediaWidget: true,
    enableLyrics: true,
    enableCalendarWidget: true,
    enableTelemetryWidget: true,
    enableTasksWidget: true,
    enableFileTray: true,
    spotifyClientId: '',
  },
  edgeLighting: DEFAULT_EDGE_LIGHTING,
  rssFeeds: DEFAULT_RSS_FEEDS,
  ragEnabled: true,
  onboardingCompleted: false,
};

export class AgesMemoryDB {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath = join(process.cwd(), 'data', 'ages.db')) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedDefaults();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        modality TEXT NOT NULL DEFAULT 'text',
        metadata TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS transcripts (
        id TEXT PRIMARY KEY,
        thread_id TEXT,
        speaker TEXT NOT NULL,
        language TEXT NOT NULL,
        text TEXT NOT NULL,
        engine TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        tier TEXT NOT NULL DEFAULT 'long',
        category TEXT NOT NULL DEFAULT 'fact',
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'user',
        pinned INTEGER NOT NULL DEFAULT 0,
        tags TEXT NOT NULL DEFAULT '[]',
        embedding TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        memory_id UNINDEXED,
        title,
        content,
        tags
      );

      CREATE INDEX IF NOT EXISTS idx_messages_thread_created ON messages(thread_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_memories_tier_pinned ON memories(tier, pinned, updated_at);
      CREATE INDEX IF NOT EXISTS idx_transcripts_created ON transcripts(created_at);

      CREATE TABLE IF NOT EXISTS knowledge_edges (
        id TEXT PRIMARY KEY,
        source_entity TEXT NOT NULL,
        relation TEXT NOT NULL,
        target_entity TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT '',
        confidence REAL NOT NULL DEFAULT 0.85,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assets_3d (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '[]',
        embedding TEXT NOT NULL DEFAULT '[]',
        spec_json TEXT NOT NULL,
        use_count INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wake_word_samples (
        id TEXT PRIMARY KEY,
        phrase TEXT NOT NULL,
        vector_json TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        parent_run_id TEXT,
        objective TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_mail (
        id TEXT PRIMARY KEY,
        from_agent TEXT NOT NULL,
        to_agent TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_bots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_agent_id TEXT NOT NULL,
        archetype TEXT NOT NULL,
        perspective TEXT NOT NULL,
        description TEXT NOT NULL,
        tax_rate_pct REAL NOT NULL DEFAULT 8.0,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        tax_accrued_tokens INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        interval_sec INTEGER NOT NULL DEFAULT 120,
        last_action TEXT NOT NULL DEFAULT 'Initialized',
        last_run_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS background_jobs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        bot_id TEXT,
        title TEXT NOT NULL,
        objective TEXT NOT NULL,
        perspective TEXT NOT NULL DEFAULT 'operator',
        progress INTEGER NOT NULL DEFAULT 0,
        current_action TEXT NOT NULL DEFAULT 'Queued',
        status TEXT NOT NULL DEFAULT 'running',
        estimated_tokens INTEGER NOT NULL DEFAULT 1200,
        tax_tokens INTEGER NOT NULL DEFAULT 96,
        output TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_experiments (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        track TEXT NOT NULL DEFAULT 'alpha',
        domain TEXT NOT NULL DEFAULT 'biomedical',
        hypothesis TEXT NOT NULL,
        protocol_summary TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        verification_score REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_citations (
        id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        authors_or_sponsor TEXT NOT NULL,
        year_or_status TEXT NOT NULL,
        url TEXT NOT NULL,
        abstract_or_summary TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_artifacts (
        id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'markdown',
        content TEXT NOT NULL,
        provenance_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_journals (
        id TEXT PRIMARY KEY,
        experiment_id TEXT,
        title TEXT NOT NULL,
        journal_name TEXT NOT NULL,
        publication_date TEXT NOT NULL,
        pmid_or_doi TEXT NOT NULL,
        study_type TEXT NOT NULL DEFAULT 'rct',
        sample_size INTEGER,
        effect_summary TEXT NOT NULL,
        limitations TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS paper_reproductions (
        id TEXT PRIMARY KEY,
        experiment_id TEXT,
        project_id TEXT,
        paper_title TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        track TEXT NOT NULL DEFAULT 'gemini',
        stages_json TEXT NOT NULL,
        reproduction_script TEXT NOT NULL,
        execution_output TEXT,
        verified_score REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        track TEXT NOT NULL DEFAULT 'alpha',
        domain TEXT NOT NULL DEFAULT 'biomedical',
        description TEXT NOT NULL DEFAULT '',
        workspace_path TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        latest_version TEXT NOT NULL DEFAULT 'v1',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_versions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        version_tag TEXT NOT NULL,
        label TEXT NOT NULL,
        track TEXT NOT NULL DEFAULT 'alpha',
        domain TEXT NOT NULL DEFAULT 'biomedical',
        summary TEXT NOT NULL DEFAULT '',
        snapshot_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_literature_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        experiment_id TEXT,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        authors_or_sponsor TEXT NOT NULL,
        year_or_status TEXT NOT NULL,
        url TEXT NOT NULL,
        abstract_or_summary TEXT NOT NULL,
        evidence_tier TEXT NOT NULL DEFAULT 'peer-reviewed',
        verified INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_audit_logs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        experiment_id TEXT,
        action TEXT NOT NULL,
        perspective TEXT NOT NULL DEFAULT 'skeptic',
        score_impact INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_annotations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        experiment_id TEXT,
        artifact_title TEXT NOT NULL,
        version_tag TEXT NOT NULL DEFAULT 'v1',
        note TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_chats (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'research',
        perspective TEXT NOT NULL DEFAULT 'operator',
        active_skills_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS science_chat_messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        trace_json TEXT NOT NULL DEFAULT '[]',
        citations_json TEXT NOT NULL DEFAULT '[]',
        files_touched_json TEXT NOT NULL DEFAULT '[]',
        model TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL,
        command TEXT,
        args_json TEXT,
        url TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS plugins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        category TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        version TEXT NOT NULL DEFAULT '1.0.0'
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL,
        status TEXT NOT NULL,
        output_preview TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedule_items (
        id TEXT PRIMARY KEY,
        date_key TEXT NOT NULL,
        time_label TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'reminder',
        completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const existingSettings = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    if (!existingSettings) {
      this.db
        .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
        .run('app_settings', JSON.stringify(DEFAULT_SETTINGS), now);
    }

    const threadCount = (this.db.prepare('SELECT COUNT(*) as c FROM threads').get() as { c: number }).c;
    if (threadCount === 0) {
      const tid = 'thread-welcome';
      this.db
        .prepare('INSERT INTO threads (id, title, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(tid, 'Welcome to Ages Workstation', 1, now, now);
      this.db
        .prepare(
          'INSERT INTO messages (id, thread_id, role, content, modality, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          randomUUID(),
          tid,
          'assistant',
          'Ages is online. Press **Win + Shift** (or click **Open Aegis Drawing**) to annotate anything on your screen and generate a live sketchy 2D or interactive 3D explanation, say **"Hey Ages"**, or run autonomous desktop & browser tasks.',
          'text',
          JSON.stringify({ quickActions: ['Explain a Jet Engine in 3D', 'Create a 3D Brain', 'Open Chrome'] }),
          now,
        );
    }

    const mcpCount = (this.db.prepare('SELECT COUNT(*) as c FROM mcp_servers').get() as { c: number }).c;
    if (mcpCount === 0) {
      const defaults: McpServerConfig[] = [
        {
          id: 'mcp-agent-desktop',
          name: 'Vercel Agent Desktop (Windows UIA)',
          transport: 'stdio',
          command: 'agent-desktop',
          args: ['mcp'],
          enabled: true,
          description: 'Native Windows 11 accessibility-tree desktop automation without requiring vision screenshots.',
        },
        {
          id: 'mcp-google-workspace',
          name: 'Google Workspace CLI (gws / gog)',
          transport: 'stdio',
          command: 'gws',
          args: ['mcp'],
          enabled: true,
          description: 'Gmail, Drive, Docs, Sheets, and Calendar structured CLI + MCP bridge.',
        },
        {
          id: 'mcp-playwright',
          name: 'Ages Browser MCP (Playwright)',
          transport: 'stdio',
          command: 'npx',
          args: ['@playwright/mcp@latest'],
          enabled: true,
          description: 'Sandboxed Chromium browser control with custom Ages cursor and numbered DOM refs.',
        },
      ];
      const stmt = this.db.prepare(
        'INSERT INTO mcp_servers (id, name, transport, command, args_json, url, enabled, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const s of defaults) {
        stmt.run(s.id, s.name, s.transport, s.command ?? null, JSON.stringify(s.args ?? []), s.url ?? null, s.enabled ? 1 : 0, s.description);
      }
    }

    const pluginCount = (this.db.prepare('SELECT COUNT(*) as c FROM plugins').get() as { c: number }).c;
    if (pluginCount === 0) {
      const defaults: PluginConfig[] = [
        { id: 'plugin-sketch-3d', name: 'Hybrid Sketchy 2D/3D Studio', description: 'Inline Three.js sketchy/PBR engine + Rough.js animated pen overlays + asset library caching.', category: 'Visualization', enabled: true, version: '1.0.0' },
        { id: 'plugin-voice-india', name: 'Multilingual India Voice Pack', description: 'ONNX Hey Ages wake-word + faster-whisper Hindi/English STT + Edge/Kokoro/Qwen3 TTS.', category: 'Voice', enabled: true, version: '1.0.0' },
        { id: 'plugin-uia-cua', name: 'Vision-Free Windows UIA Computer Use', description: 'Controls native Windows 11 apps via accessibility trees with automatic Vision fallback.', category: 'Computer Use', enabled: true, version: '1.0.0' },
        { id: 'plugin-ages-browser', name: 'Custom Ages Browser + Cursor', description: 'Dedicated Playwright Chromium with live animated Ages cursor and @b1..@bN refs.', category: 'Browser', enabled: true, version: '1.0.0' },
        { id: 'plugin-gws-cli', name: 'Google Workspace CLI Connector', description: 'Connects gws/gog CLI for Gmail, Calendar, Drive, Docs, and Sheets workflows.', category: 'Connectors', enabled: true, version: '1.0.0' },
        { id: 'plugin-harness2', name: 'Harness² Self-Evolution Engine', description: 'Editable 8-component harness files + cue-indexed Experience Library.', category: 'Harness', enabled: true, version: '1.0.0' },
      ];
      const stmt = this.db.prepare(
        'INSERT INTO plugins (id, name, description, category, enabled, version) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const p of defaults) {
        stmt.run(p.id, p.name, p.description, p.category, p.enabled ? 1 : 0, p.version);
      }
    }
  }

  getSettings(): AppSettings {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings') as { value: string } | undefined;
    if (!row) return structuredClone(DEFAULT_SETTINGS);
    try {
      const parsed = JSON.parse(row.value) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        wakeWord: { ...DEFAULT_SETTINGS.wakeWord, ...(parsed.wakeWord ?? {}) },
        voice: { ...DEFAULT_SETTINGS.voice, ...(parsed.voice ?? {}) },
        permissions: { ...DEFAULT_SETTINGS.permissions, ...(parsed.permissions ?? {}) },
        providers: { ...DEFAULT_SETTINGS.providers, ...(parsed.providers ?? {}) },
        modelRoles: {
          daily: { ...(DEFAULT_SETTINGS.modelRoles!.daily), ...(parsed.modelRoles?.daily ?? {}) },
          vision: { ...(DEFAULT_SETTINGS.modelRoles!.vision), ...(parsed.modelRoles?.vision ?? {}) },
          visual3d: { ...(DEFAULT_SETTINGS.modelRoles!.visual3d), ...(parsed.modelRoles?.visual3d ?? {}) },
          coding: { ...(DEFAULT_SETTINGS.modelRoles!.coding), ...(parsed.modelRoles?.coding ?? {}) },
        },
        oauthBrokerUrl: parsed.oauthBrokerUrl || DEFAULT_SETTINGS.oauthBrokerUrl,
        edgeLighting: {
          ...DEFAULT_EDGE_LIGHTING,
          ...(parsed.edgeLighting ?? {}),
          phaseColors: {
            ...DEFAULT_EDGE_LIGHTING.phaseColors,
            ...(parsed.edgeLighting?.phaseColors ?? {}),
          },
        },
        rssFeeds: Array.isArray(parsed.rssFeeds) ? parsed.rssFeeds : [...DEFAULT_RSS_FEEDS],
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  saveSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const merged: AppSettings = {
      ...current,
      ...patch,
      wakeWord: { ...current.wakeWord, ...(patch.wakeWord ?? {}) },
      voice: { ...current.voice, ...(patch.voice ?? {}) },
      permissions: { ...current.permissions, ...(patch.permissions ?? {}) },
      providers: { ...current.providers, ...(patch.providers ?? {}) },
      edgeLighting: {
        ...(current.edgeLighting ?? DEFAULT_EDGE_LIGHTING),
        ...(patch.edgeLighting ?? {}),
        phaseColors: {
          ...(current.edgeLighting?.phaseColors ?? DEFAULT_EDGE_LIGHTING.phaseColors),
          ...(patch.edgeLighting?.phaseColors ?? {}),
        },
      },
      rssFeeds: Array.isArray(patch.rssFeeds)
        ? patch.rssFeeds
        : Array.isArray(current.rssFeeds)
          ? current.rssFeeds
          : [...DEFAULT_RSS_FEEDS],
    };
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run('app_settings', JSON.stringify(merged), now);
    return merged;
  }

  getEdgeLightingSettings(): EdgeLightingSettings {
    return this.getSettings().edgeLighting ?? structuredClone(DEFAULT_EDGE_LIGHTING);
  }

  saveEdgeLightingSettings(patch: Partial<EdgeLightingSettings>): EdgeLightingSettings {
    const current = this.getEdgeLightingSettings();
    const next: EdgeLightingSettings = {
      ...current,
      ...patch,
      phaseColors: {
        ...current.phaseColors,
        ...(patch.phaseColors ?? {}),
      },
    };
    const saved = this.saveSettings({ edgeLighting: next });
    return saved.edgeLighting ?? next;
  }

  getRssFeeds(): string[] {
    return this.getSettings().rssFeeds ?? [...DEFAULT_RSS_FEEDS];
  }

  saveRssFeeds(urls: string[]): string[] {
    const clean = Array.from(
      new Set(
        urls
          .map((u) => String(u || '').trim())
          .filter((u) => /^https?:\/\//i.test(u)),
      ),
    ).slice(0, 20);
    this.saveSettings({ rssFeeds: clean });
    return clean;
  }

  // --- Today's Schedule & Reminders (SQLite) ---
  listScheduleForDate(dateKey: string): ScheduleItem[] {
    const rows = this.db
      .prepare('SELECT * FROM schedule_items WHERE date_key = ? ORDER BY completed ASC, time_label ASC, created_at ASC')
      .all(dateKey) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      dateKey: String(r.date_key),
      timeLabel: String(r.time_label),
      title: String(r.title),
      kind: (String(r.kind) as ScheduleItem['kind']) || 'reminder',
      completed: Boolean(r.completed),
      createdAt: String(r.created_at),
    }));
  }

  addScheduleItem(input: { dateKey: string; timeLabel: string; title: string; kind?: ScheduleItem['kind'] }): ScheduleItem {
    const now = new Date().toISOString();
    const id = `sch-${randomUUID().slice(0, 8)}`;
    const kind = input.kind || 'reminder';
    const timeLabel = (input.timeLabel || '').trim() || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    this.db
      .prepare('INSERT INTO schedule_items (id, date_key, time_label, title, kind, completed, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(id, input.dateKey, timeLabel, input.title.trim(), kind, now);
    return {
      id,
      dateKey: input.dateKey,
      timeLabel,
      title: input.title.trim(),
      kind,
      completed: false,
      createdAt: now,
    };
  }

  toggleScheduleItem(id: string, completed?: boolean): boolean {
    const row = this.db.prepare('SELECT completed FROM schedule_items WHERE id = ?').get(id) as { completed: number } | undefined;
    if (!row) return false;
    const next = typeof completed === 'boolean' ? (completed ? 1 : 0) : row.completed ? 0 : 1;
    this.db.prepare('UPDATE schedule_items SET completed = ? WHERE id = ?').run(next, id);
    return true;
  }

  deleteScheduleItem(id: string): boolean {
    const res = this.db.prepare('DELETE FROM schedule_items WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  // --- Threads & Messages ---
  listThreads(): ChatThread[] {
    const rows = this.db.prepare('SELECT * FROM threads ORDER BY pinned DESC, updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      pinned: Boolean(r.pinned),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  createThread(title = 'New Conversation'): ChatThread {
    const now = new Date().toISOString();
    const id = `thread-${randomUUID().slice(0, 8)}`;
    this.db.prepare('INSERT INTO threads (id, title, pinned, created_at, updated_at) VALUES (?, ?, 0, ?, ?)').run(id, title, now, now);
    return { id, title, pinned: false, createdAt: now, updatedAt: now };
  }

  deleteThread(id: string): void {
    this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id);
    this.db.prepare('DELETE FROM transcripts WHERE thread_id = ?').run(id);
    this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
  }

  purgeAllThreads(): number {
    this.db.prepare('DELETE FROM messages').run();
    this.db.prepare('DELETE FROM transcripts').run();
    const res = this.db.prepare('DELETE FROM threads').run();
    return Number(res.changes ?? 0);
  }

  listMessages(threadId: string): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC')
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      threadId: String(r.thread_id),
      role: String(r.role) as ChatMessage['role'],
      content: String(r.content),
      modality: String(r.modality) as ChatMessage['modality'],
      metadata: r.metadata ? JSON.parse(String(r.metadata)) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  addMessage(input: Omit<ChatMessage, 'id' | 'createdAt'>): ChatMessage {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO messages (id, thread_id, role, content, modality, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.threadId, input.role, input.content, input.modality, input.metadata ? JSON.stringify(input.metadata) : null, now);
    this.db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(now, input.threadId);
    return { ...input, id, createdAt: now };
  }

  updateMessageContent(msgId: string, content: string): void {
    this.db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, msgId);
  }

  clearThreadMessages(threadId: string): void {
    this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(threadId);
  }

  // --- Transcripts ---
  addTranscript(input: Omit<VoiceTranscript, 'id' | 'createdAt'>): VoiceTranscript {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO transcripts (id, thread_id, speaker, language, text, engine, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.threadId, input.speaker, input.language, input.text, input.engine, input.durationMs, now);
    return { ...input, id, createdAt: now };
  }

  listTranscripts(query = ''): VoiceTranscript[] {
    const q = query.trim();
    const rows = (
      q
        ? this.db
            .prepare('SELECT * FROM transcripts WHERE text LIKE ? ORDER BY created_at DESC LIMIT 100')
            .all(`%${q}%`)
        : this.db.prepare('SELECT * FROM transcripts ORDER BY created_at DESC LIMIT 100').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      threadId: r.thread_id ? String(r.thread_id) : null,
      speaker: String(r.speaker) as 'user' | 'ages',
      language: String(r.language),
      text: String(r.text),
      engine: String(r.engine),
      durationMs: Number(r.duration_ms),
      createdAt: String(r.created_at),
    }));
  }

  // --- Hybrid RAG Memory (FTS5 + 256-dim Local Cosine Embeddings + Deduplication) ---
  shouldPersistLongTermMemory(input: Omit<MemoryItem, 'id' | 'createdAt' | 'updatedAt' | 'score'>): boolean {
    const cleanContent = String(input.content || '').trim();
    const cleanTitle = String(input.title || '').trim();
    const tags = (input.tags || []).map((t) => String(t).toLowerCase());
    if (tags.includes('transcript') || tags.includes('stt') || tags.includes('wake_word')) return false;
    if (/^\[(?:notch\s+voice|voice)\]/i.test(cleanContent)) return false;
    if (input.pinned) return cleanContent.length > 0;
    if (cleanContent.length < 18 && cleanTitle.length < 18) return false;
    if (/^(?:hi|hello|hey|ok|okay|thanks|thank you|yes|no|stop|cancel)\b[.!?]*$/i.test(cleanContent)) return false;
    return true;
  }

  addMemory(input: Omit<MemoryItem, 'id' | 'createdAt' | 'updatedAt' | 'score'>): MemoryItem {
    const now = new Date().toISOString();
    const cleanTitle = String(input.title || 'Untitled Memory').trim();
    const cleanContent = String(input.content || '').trim();
    const cleanTags = Array.from(new Set((input.tags || []).map((t) => String(t).trim()).filter(Boolean)));
    if (input.tier === 'long' && !this.shouldPersistLongTermMemory(input)) {
      return {
        ...input,
        id: 'mem-skipped',
        title: cleanTitle,
        content: cleanContent,
        tags: cleanTags,
        createdAt: now,
        updatedAt: now,
      };
    }
    const emb = computeLocalEmbedding(`${cleanTitle} ${cleanContent} ${cleanTags.join(' ')}`);

    // Semantic + exact-title deduplication: update existing near-duplicate instead of bloating SQLite
    const existingRows = this.db
      .prepare('SELECT id, title, content, tags, embedding, created_at, pinned, tier FROM memories WHERE category = ? ORDER BY updated_at DESC LIMIT 120')
      .all(input.category) as Array<Record<string, unknown>>;

    for (const row of existingRows) {
      const sameTitle = String(row.title || '').trim().toLowerCase() === cleanTitle.toLowerCase();
      const prevEmb = safeParseEmbedding(row.embedding);
      const sim = prevEmb.length === emb.length ? cosineSimilarity(emb, prevEmb) : 0;
      if ((sameTitle && cleanTitle.length > 3) || sim >= 0.88) {
        const mergedTags = Array.from(new Set([...safeParseStringArray(row.tags), ...cleanTags]));
        const nextPinned = Boolean(row.pinned) || Boolean(input.pinned);
        const existingId = String(row.id);
        this.db
          .prepare('UPDATE memories SET title = ?, content = ?, tags = ?, tier = ?, pinned = ?, embedding = ?, updated_at = ? WHERE id = ?')
          .run(cleanTitle, cleanContent, JSON.stringify(mergedTags), input.tier, nextPinned ? 1 : 0, JSON.stringify(emb), now, existingId);
        this.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(existingId);
        this.db
          .prepare('INSERT INTO memories_fts (memory_id, title, content, tags) VALUES (?, ?, ?, ?)')
          .run(existingId, cleanTitle, cleanContent, mergedTags.join(' '));
        return {
          ...input,
          id: existingId,
          title: cleanTitle,
          content: cleanContent,
          tags: mergedTags,
          pinned: nextPinned,
          createdAt: String(row.created_at),
          updatedAt: now,
        };
      }
    }

    const id = `mem-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        'INSERT INTO memories (id, tier, category, title, content, source, pinned, tags, embedding, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        input.tier,
        input.category,
        cleanTitle,
        cleanContent,
        input.source,
        input.pinned ? 1 : 0,
        JSON.stringify(cleanTags),
        JSON.stringify(emb),
        now,
        now,
      );
    this.db
      .prepare('INSERT INTO memories_fts (memory_id, title, content, tags) VALUES (?, ?, ?, ?)')
      .run(id, cleanTitle, cleanContent, cleanTags.join(' '));
    return { ...input, id, title: cleanTitle, content: cleanContent, tags: cleanTags, createdAt: now, updatedAt: now };
  }

  listMemories(tier?: 'short' | 'long'): MemoryItem[] {
    const rows = (
      tier
        ? this.db.prepare('SELECT * FROM memories WHERE tier = ? ORDER BY pinned DESC, updated_at DESC').all(tier)
        : this.db.prepare('SELECT * FROM memories ORDER BY pinned DESC, updated_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMemoryRow(r));
  }

  recallMemories(query: string, limit = 8, tier?: 'short' | 'long'): MemoryItem[] {
    const q = String(query || '').trim();
    if (!q) return this.listMemories(tier).slice(0, limit);
    const qEmb = computeLocalEmbedding(q);
    const ftsIds = new Set<string>();
    const safeFts = q
      .replace(/[^a-zA-Z0-9\u0900-\u097f\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !/^(and|or|not|near)$/i.test(w))
      .map((w) => `"${w}"*`)
      .join(' OR ');

    if (safeFts) {
      try {
        const hits = this.db
          .prepare('SELECT memory_id FROM memories_fts WHERE memories_fts MATCH ? LIMIT 30')
          .all(safeFts) as Array<{ memory_id: string }>;
        for (const h of hits) ftsIds.add(h.memory_id);
      } catch {}
    }

    const allRows = (
      tier
        ? this.db.prepare('SELECT * FROM memories WHERE tier = ?').all(tier)
        : this.db.prepare('SELECT * FROM memories').all()
    ) as Array<Record<string, unknown>>;

    const scored = allRows.map((r) => {
      const title = String(r.title || '');
      const content = String(r.content || '');
      const tagsArr = safeParseStringArray(r.tags);
      let emb = safeParseEmbedding(r.embedding);
      if (emb.length !== EMBED_DIM) {
        emb = computeLocalEmbedding(`${title} ${content} ${tagsArr.join(' ')}`);
        try {
          this.db.prepare('UPDATE memories SET embedding = ? WHERE id = ?').run(JSON.stringify(emb), String(r.id));
        } catch {}
      }
      let vecScore = cosineSimilarity(qEmb, emb);
      if (content.length > 560) {
        const chunks = chunkText(content, 480, 80);
        for (const chunk of chunks) {
          const chunkSim = cosineSimilarity(qEmb, computeLocalEmbedding(`${title} ${chunk}`));
          if (chunkSim > vecScore) vecScore = chunkSim;
        }
      }
      const ftsBoost = ftsIds.has(String(r.id)) ? 0.35 : 0;
      const pinBoost = r.pinned ? 0.08 : 0;
      const total = Number((vecScore * 0.65 + ftsBoost + pinBoost).toFixed(4));
      return { ...this.mapMemoryRow(r), score: total };
    });

    return scored
      .filter((m) => (m.score ?? 0) > 0.08)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, limit);
  }

  searchMemories(query: string, options?: { limit?: number; tier?: 'short' | 'long' }): MemoryItem[] {
    return this.recallMemories(query, options?.limit ?? 8, options?.tier);
  }

  togglePinMemory(id: string, pinned: boolean): void {
    this.db.prepare('UPDATE memories SET pinned = ?, updated_at = ? WHERE id = ?').run(pinned ? 1 : 0, new Date().toISOString(), id);
  }

  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(id);
  }

  promoteMemoryToLongTerm(id: string): boolean {
    const current = this.db.prepare('SELECT id FROM memories WHERE id = ?').get(id);
    if (!current) return false;
    this.db.prepare("UPDATE memories SET tier = 'long', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    return true;
  }

  pruneExpiredShortTermMemories(maxAgeHours = 24, maxUnpinned = 25): { pruned: number } {
    const cutoffIso = new Date(Date.now() - Math.max(1, maxAgeHours) * 3600 * 1000).toISOString();
    const expired = this.db
      .prepare("SELECT id FROM memories WHERE tier = 'short' AND pinned = 0 AND updated_at < ?")
      .all(cutoffIso) as Array<{ id: string }>;
    const overflow = this.db
      .prepare("SELECT id FROM memories WHERE tier = 'short' AND pinned = 0 ORDER BY updated_at DESC LIMIT -1 OFFSET ?")
      .all(Math.max(1, maxUnpinned)) as Array<{ id: string }>;
    const ids = new Set<string>([...expired.map((r) => r.id), ...overflow.map((r) => r.id)]);
    for (const id of ids) {
      this.deleteMemory(id);
    }
    return { pruned: ids.size };
  }

  clearShortTermMemories(): { cleared: number } {
    const rows = this.db.prepare("SELECT id FROM memories WHERE tier = 'short' AND pinned = 0").all() as Array<{ id: string }>;
    for (const r of rows) {
      this.deleteMemory(r.id);
    }
    return { cleared: rows.length };
  }

  cleanupNoiseMemories(): { removedMemories: number; removedTranscripts: number; removedEdges: number } {
    const noisy = this.db
      .prepare(
        `SELECT id FROM memories WHERE pinned = 0 AND (
           source IN ('voice', 'client-stt')
           OR title LIKE 'Bot Note ·%'
           OR title LIKE 'Compressed Context:%'
           OR tags LIKE '%"voice"%'
         )`,
      )
      .all() as Array<{ id: string }>;
    for (const r of noisy) {
      this.deleteMemory(r.id);
    }
    const txCount = (this.db.prepare('SELECT COUNT(*) as c FROM transcripts').get() as { c: number }).c;
    this.db.prepare('DELETE FROM transcripts').run();
    const removedEdges = this.cleanupJunkKnowledgeEdges();
    return { removedMemories: noisy.length, removedTranscripts: txCount, removedEdges };
  }

  cleanupJunkKnowledgeEdges(): number {
    const invalidTargets = new Set([
      'a', 'an', 'the', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'that',
      'doing', 'trying', 'working', 'building', 'going', 'having', 'getting', 'making', 'looking',
      'asking', 'using', 'running', 'testing', 'fixing', 'creating', 'writing', 'reading', 'sending',
      'sorry', 'not', 'here', 'ready', 'back', 'fine', 'good', 'great', 'okay', 'ok', 'done', 'busy',
      'just', 'also', 'still', 'now', 'very', 'really', 'sure', 'happy', 'glad',
    ]);
    const rows = this.db.prepare('SELECT id, relation, target_entity FROM knowledge_edges').all() as Array<{
      id: string;
      relation: string;
      target_entity: string;
    }>;
    let removed = 0;
    const seen = new Set<string>();
    const del = this.db.prepare('DELETE FROM knowledge_edges WHERE id = ?');
    for (const r of rows) {
      const target = String(r.target_entity || '').trim();
      const firstWord = target.split(/\s+/)[0]?.toLowerCase() || '';
      const rel = String(r.relation || '').trim().toLowerCase();
      const dedupKey = `${rel}::${target.toLowerCase()}`;
      if (!target || (rel === 'named' && invalidTargets.has(firstWord)) || seen.has(dedupKey)) {
        del.run(r.id);
        removed++;
      } else {
        seen.add(dedupKey);
      }
    }
    // Also clean bad "User's name is doing/my" memory rows
    const badMemRows = this.db
      .prepare("SELECT id, content FROM memories WHERE title = 'User name'")
      .all() as Array<{ id: string; content: string }>;
    for (const m of badMemRows) {
      const match = String(m.content || '').match(/name is\s+([A-Za-z'-]+)/i);
      if (match && invalidTargets.has(match[1].toLowerCase())) {
        this.deleteMemory(m.id);
      }
    }
    return removed;
  }

  updateMemory(id: string, patch: { title?: string; content?: string; tags?: string[]; tier?: 'short' | 'long'; pinned?: boolean }): void {
    const current = this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!current) return;
    const nextTitle = patch.title ?? String(current.title);
    const nextContent = patch.content ?? String(current.content);
    const nextTags = patch.tags ?? safeParseStringArray(current.tags);
    const nextTier = patch.tier ?? String(current.tier);
    const nextPinned = patch.pinned ?? Boolean(current.pinned);
    const nextEmb = computeLocalEmbedding(`${nextTitle} ${nextContent} ${nextTags.join(' ')}`);
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE memories SET title = ?, content = ?, tags = ?, tier = ?, pinned = ?, embedding = ?, updated_at = ? WHERE id = ?')
      .run(nextTitle, nextContent, JSON.stringify(nextTags), nextTier, nextPinned ? 1 : 0, JSON.stringify(nextEmb), now, id);
    this.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(id);
    this.db.prepare('INSERT INTO memories_fts (memory_id, title, content, tags) VALUES (?, ?, ?, ?)').run(id, nextTitle, nextContent, nextTags.join(' '));
  }

  reindexAllMemoryEmbeddings(): { reindexed: number; dimension: number; ftsSynced: number } {
    const rows = this.db.prepare('SELECT id, title, content, tags FROM memories').all() as Array<Record<string, unknown>>;
    let reindexed = 0;
    this.db.prepare('DELETE FROM memories_fts').run();
    const upd = this.db.prepare('UPDATE memories SET embedding = ? WHERE id = ?');
    const insFts = this.db.prepare('INSERT INTO memories_fts (memory_id, title, content, tags) VALUES (?, ?, ?, ?)');
    for (const r of rows) {
      const id = String(r.id);
      const title = String(r.title || '');
      const content = String(r.content || '');
      const tags = safeParseStringArray(r.tags);
      const emb = computeLocalEmbedding(`${title} ${content} ${tags.join(' ')}`);
      upd.run(JSON.stringify(emb), id);
      insFts.run(id, title, content, tags.join(' '));
      reindexed++;
    }
    return { reindexed, dimension: EMBED_DIM, ftsSynced: reindexed };
  }

  getMemoryStats(): {
    totalMemories: number;
    longTermCount: number;
    shortTermCount: number;
    embeddedCount: number;
    upgraded256Count: number;
    embeddingDimension: number;
    ftsIndexedCount: number;
    knowledgeEdgesCount: number;
    threadsCount: number;
    messagesCount: number;
    transcriptsCount: number;
    journalMode: string;
    dbPath: string;
  } {
    const totalMemories = (this.db.prepare('SELECT COUNT(*) as c FROM memories').get() as { c: number }).c;
    const longTermCount = (this.db.prepare("SELECT COUNT(*) as c FROM memories WHERE tier = 'long'").get() as { c: number }).c;
    const shortTermCount = (this.db.prepare("SELECT COUNT(*) as c FROM memories WHERE tier = 'short'").get() as { c: number }).c;
    const rows = this.db.prepare('SELECT embedding FROM memories').all() as Array<{ embedding: string }>;
    let embeddedCount = 0;
    let upgraded256Count = 0;
    for (const r of rows) {
      try {
        const arr = JSON.parse(r.embedding || '[]') as number[];
        if (arr.length > 0) embeddedCount++;
        if (arr.length === EMBED_DIM) upgraded256Count++;
      } catch {}
    }
    const ftsIndexedCount = (this.db.prepare('SELECT COUNT(*) as c FROM memories_fts').get() as { c: number }).c;
    const knowledgeEdgesCount = (this.db.prepare('SELECT COUNT(*) as c FROM knowledge_edges').get() as { c: number }).c;
    const threadsCount = (this.db.prepare('SELECT COUNT(*) as c FROM threads').get() as { c: number }).c;
    const messagesCount = (this.db.prepare('SELECT COUNT(*) as c FROM messages').get() as { c: number }).c;
    const transcriptsCount = (this.db.prepare('SELECT COUNT(*) as c FROM transcripts').get() as { c: number }).c;
    const jm = (this.db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string })?.journal_mode || 'wal';
    return {
      totalMemories,
      longTermCount,
      shortTermCount,
      embeddedCount,
      upgraded256Count,
      embeddingDimension: EMBED_DIM,
      ftsIndexedCount,
      knowledgeEdgesCount,
      threadsCount,
      messagesCount,
      transcriptsCount,
      journalMode: jm,
      dbPath: this.dbPath,
    };
  }

  private mapMemoryRow(r: Record<string, unknown>): MemoryItem {
    return {
      id: String(r.id),
      tier: String(r.tier) as 'short' | 'long',
      category: String(r.category) as MemoryItem['category'],
      title: String(r.title),
      content: String(r.content),
      source: String(r.source),
      pinned: Boolean(r.pinned),
      tags: safeParseStringArray(r.tags),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  // --- Knowledge Graph ---
  addKnowledgeEdge(input: Omit<KnowledgeEdge, 'id' | 'createdAt'>): KnowledgeEdge {
    const now = new Date().toISOString();
    const targetClean = String(input.targetEntity || '').trim();
    const relClean = String(input.relation || '').trim().toLowerCase();
    const invalidNames = new Set([
      'a', 'an', 'the', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'this', 'that',
      'doing', 'trying', 'working', 'building', 'going', 'having', 'getting', 'making', 'looking',
      'asking', 'using', 'running', 'testing', 'fixing', 'creating', 'writing', 'reading', 'sending',
      'sorry', 'not', 'here', 'ready', 'back', 'fine', 'good', 'great', 'okay', 'ok', 'done', 'busy',
    ]);
    const firstWord = targetClean.split(/\s+/)[0]?.toLowerCase() || '';
    if (!targetClean || (relClean === 'named' && invalidNames.has(firstWord))) {
      return { ...input, id: 'edge-ignored', createdAt: now };
    }
    const existing = this.db
      .prepare('SELECT id, created_at FROM knowledge_edges WHERE lower(source_entity) = lower(?) AND lower(relation) = lower(?) AND lower(target_entity) = lower(?) LIMIT 1')
      .get(input.sourceEntity, input.relation, targetClean) as { id: string; created_at: string } | undefined;
    if (existing) {
      return { ...input, targetEntity: targetClean, id: existing.id, createdAt: existing.created_at };
    }
    const id = `edge-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare('INSERT INTO knowledge_edges (id, source_entity, relation, target_entity, context, confidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.sourceEntity, input.relation, targetClean, input.context, input.confidence, now);
    return { ...input, targetEntity: targetClean, id, createdAt: now };
  }

  listKnowledgeEdges(entity?: string): KnowledgeEdge[] {
    this.cleanupJunkKnowledgeEdges();
    const rows = (
      entity
        ? this.db
            .prepare('SELECT * FROM knowledge_edges WHERE source_entity LIKE ? OR target_entity LIKE ? ORDER BY created_at DESC LIMIT 50')
            .all(`%${entity}%`, `%${entity}%`)
        : this.db.prepare('SELECT * FROM knowledge_edges ORDER BY created_at DESC LIMIT 80').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      sourceEntity: String(r.source_entity),
      relation: String(r.relation),
      targetEntity: String(r.target_entity),
      context: String(r.context),
      confidence: Number(r.confidence),
      createdAt: String(r.created_at),
    }));
  }

  // --- 3D Asset Memory Cache (0-token reuse!) ---
  save3DAsset(spec: ThreeDSceneSpec): ThreeDSceneSpec {
    const now = new Date().toISOString();
    const emb = computeLocalEmbedding(`${spec.title} ${spec.summary} ${spec.tags.join(' ')}`);
    const id = spec.id || `asset3d-${randomUUID().slice(0, 8)}`;
    const normalized: ThreeDSceneSpec = { ...spec, id, createdAt: spec.createdAt || now };
    this.db
      .prepare(
        `INSERT INTO assets_3d (id, slug, title, tags, embedding, spec_json, use_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title,
           tags = excluded.tags,
           embedding = excluded.embedding,
           spec_json = excluded.spec_json,
           use_count = assets_3d.use_count + 1,
           updated_at = excluded.updated_at`,
      )
      .run(id, normalized.slug, normalized.title, JSON.stringify(normalized.tags), JSON.stringify(emb), JSON.stringify(normalized), now, now);
    return normalized;
  }

  findCached3DAsset(query: string, minScore = 0.42): ThreeDSceneSpec | null {
    const rows = this.db.prepare('SELECT * FROM assets_3d').all() as Array<Record<string, unknown>>;
    if (!rows.length) return null;
    const qEmb = computeLocalEmbedding(query);
    const qLower = query.toLowerCase();
    let best: { spec: ThreeDSceneSpec; score: number; id: string } | null = null;

    for (const r of rows) {
      const emb = JSON.parse(String(r.embedding || '[]')) as number[];
      const title = String(r.title).toLowerCase();
      const slug = String(r.slug).toLowerCase();
      let score = cosineSimilarity(qEmb, emb);
      if (qLower.includes(title) || title.includes(qLower) || qLower.includes(slug.replace(/-/g, ' '))) {
        score = Math.max(score, 0.92);
      }
      if (!best || score > best.score) {
        best = { spec: JSON.parse(String(r.spec_json)) as ThreeDSceneSpec, score, id: String(r.id) };
      }
    }

    if (best && best.score >= minScore) {
      this.db.prepare('UPDATE assets_3d SET use_count = use_count + 1, updated_at = ? WHERE id = ?').run(new Date().toISOString(), best.id);
      return { ...best.spec, cached: true, source: 'cache' };
    }
    return null;
  }

  list3DAssets(): Array<ThreeDSceneSpec & { useCount: number }> {
    const rows = this.db.prepare('SELECT * FROM assets_3d ORDER BY use_count DESC, updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...(JSON.parse(String(r.spec_json)) as ThreeDSceneSpec),
      cached: true,
      useCount: Number(r.use_count),
    }));
  }

  // --- Wake Word Samples ---
  addWakeWordSample(phrase: string, vector: number[], durationMs: number): number {
    this.db
      .prepare('INSERT INTO wake_word_samples (id, phrase, vector_json, duration_ms, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(randomUUID(), phrase, JSON.stringify(vector), durationMs, new Date().toISOString());
    const count = (this.db.prepare('SELECT COUNT(*) as c FROM wake_word_samples WHERE phrase = ?').get(phrase) as { c: number }).c;
    const settings = this.getSettings();
    this.saveSettings({ wakeWord: { ...settings.wakeWord, phrase, enrolledSamples: count } });
    return count;
  }

  getWakeWordSamples(phrase = 'Hey Ages'): Array<{ id: string; vector: number[]; durationMs: number; createdAt: string }> {
    const rows = this.db.prepare('SELECT * FROM wake_word_samples WHERE phrase = ? ORDER BY created_at DESC').all(phrase) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      vector: JSON.parse(String(r.vector_json)),
      durationMs: Number(r.duration_ms),
      createdAt: String(r.created_at),
    }));
  }

  clearWakeWordSamples(phrase = 'Hey Ages'): void {
    this.db.prepare('DELETE FROM wake_word_samples WHERE phrase = ?').run(phrase);
    const settings = this.getSettings();
    this.saveSettings({ wakeWord: { ...settings.wakeWord, enrolledSamples: 0 } });
  }

  // --- Subagent Runs & Mail ---
  createAgentRun(agentId: string, objective: string, parentRunId: string | null = null): SubagentRun {
    const now = new Date().toISOString();
    const id = `run-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare('INSERT INTO agent_runs (id, agent_id, parent_run_id, objective, status, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, agentId, parentRunId, objective, 'queued', null, now, now);
    return { id, agentId, parentRunId, objective, status: 'queued', result: null, createdAt: now, updatedAt: now };
  }

  updateAgentRun(id: string, status: SubagentRun['status'], result: string | null): void {
    this.db.prepare('UPDATE agent_runs SET status = ?, result = ?, updated_at = ? WHERE id = ?').run(status, result, new Date().toISOString(), id);
  }

  listAgentRuns(): SubagentRun[] {
    const rows = this.db.prepare('SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT 40').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      agentId: String(r.agent_id),
      parentRunId: r.parent_run_id ? String(r.parent_run_id) : null,
      objective: String(r.objective),
      status: String(r.status) as SubagentRun['status'],
      result: r.result ? String(r.result) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  sendAgentMail(fromAgent: string, toAgent: string, subject: string, body: string): AgentMailMessage {
    const now = new Date().toISOString();
    const id = `mail-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare('INSERT INTO agent_mail (id, from_agent, to_agent, subject, body, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
      .run(id, fromAgent, toAgent, subject, body, now);
    return { id, fromAgent, toAgent, subject, body, read: false, createdAt: now };
  }

  listAgentMail(): AgentMailMessage[] {
    const rows = this.db.prepare('SELECT * FROM agent_mail ORDER BY created_at DESC LIMIT 50').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      fromAgent: String(r.from_agent),
      toAgent: String(r.to_agent),
      subject: String(r.subject),
      body: String(r.body),
      read: Boolean(r.read),
      createdAt: String(r.created_at),
    }));
  }

  // --- Agent Bots, Background Jobs & Agent Tax (zero pre-seeded bots; agents self-create on demand) ---
  listAgentBots(): import('../shared/types.js').AgentBotRecord[] {
    const rows = this.db.prepare('SELECT * FROM agent_bots ORDER BY created_at DESC LIMIT 60').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      parentAgentId: String(r.parent_agent_id),
      archetype: String(r.archetype) as import('../shared/types.js').AgentBotArchetype,
      perspective: String(r.perspective) as import('../shared/types.js').AgentPerspective,
      description: String(r.description),
      taxRatePct: Number(r.tax_rate_pct ?? 8),
      tokensUsed: Number(r.tokens_used ?? 0),
      taxAccruedTokens: Number(r.tax_accrued_tokens ?? 0),
      status: String(r.status) as 'active' | 'idle' | 'paused',
      intervalSec: Number(r.interval_sec ?? 120),
      lastAction: String(r.last_action ?? 'Ready'),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  createAgentBot(input: {
    name: string;
    parentAgentId: string;
    archetype?: import('../shared/types.js').AgentBotArchetype;
    perspective?: import('../shared/types.js').AgentPerspective;
    description?: string;
    taxRatePct?: number;
    intervalSec?: number;
  }): import('../shared/types.js').AgentBotRecord {
    const now = new Date().toISOString();
    const id = `bot-${randomUUID().slice(0, 8)}`;
    const archetype = input.archetype || 'scout';
    const perspective = input.perspective || 'zero-user-auto';
    const taxRatePct = Math.max(1, Math.min(35, Number(input.taxRatePct ?? 7.5)));
    const intervalSec = Math.max(15, Math.min(3600, Number(input.intervalSec ?? 120)));
    const description =
      input.description?.trim() ||
      `Autonomous ${archetype} bot spawned by ${input.parentAgentId} under ${perspective} perspective.`;
    this.db
      .prepare(
        `INSERT INTO agent_bots
         (id, name, parent_agent_id, archetype, perspective, description, tax_rate_pct, tokens_used, tax_accrued_tokens, status, interval_sec, last_action, last_run_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, 'Spawned & armed', ?, ?)`,
      )
      .run(id, input.name.trim(), input.parentAgentId, archetype, perspective, description, taxRatePct, intervalSec, now, now);
    return {
      id,
      name: input.name.trim(),
      parentAgentId: input.parentAgentId,
      archetype,
      perspective,
      description,
      taxRatePct,
      tokensUsed: 0,
      taxAccruedTokens: 0,
      status: 'active',
      intervalSec,
      lastAction: 'Spawned & armed',
      lastRunAt: now,
      createdAt: now,
    };
  }

  updateAgentBot(
    id: string,
    patch: Partial<{ status: 'active' | 'idle' | 'paused'; lastAction: string; addTokens: number; taxRatePct: number }>,
  ): void {
    const existing = this.db.prepare('SELECT * FROM agent_bots WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return;
    const now = new Date().toISOString();
    const nextStatus = patch.status || String(existing.status);
    const nextAction = patch.lastAction ?? String(existing.last_action);
    const rate = patch.taxRatePct !== undefined ? Math.max(1, Math.min(35, patch.taxRatePct)) : Number(existing.tax_rate_pct ?? 8);
    const added = Math.max(0, Math.round(patch.addTokens ?? 0));
    const taxAdded = Math.max(added > 0 ? 1 : 0, Math.round((added * rate) / 100));
    const nextTokens = Number(existing.tokens_used ?? 0) + added;
    const nextTax = Number(existing.tax_accrued_tokens ?? 0) + taxAdded;
    this.db
      .prepare(
        `UPDATE agent_bots
         SET status = ?, last_action = ?, tax_rate_pct = ?, tokens_used = ?, tax_accrued_tokens = ?, last_run_at = ?
         WHERE id = ?`,
      )
      .run(nextStatus, nextAction, rate, nextTokens, nextTax, now, id);
  }

  deleteAgentBot(id: string): boolean {
    const res = this.db.prepare('DELETE FROM agent_bots WHERE id = ?').run(id);
    return res.changes > 0;
  }

  createBackgroundJob(input: {
    agentId: string;
    botId?: string | null;
    title?: string;
    objective: string;
    perspective?: import('../shared/types.js').AgentPerspective;
    estimatedTokens?: number;
    taxRatePct?: number;
  }): import('../shared/types.js').BackgroundJobRecord {
    const now = new Date().toISOString();
    const id = `bgj-${randomUUID().slice(0, 8)}`;
    const title = (input.title || input.objective).trim().slice(0, 72);
    const perspective = input.perspective || 'zero-user-auto';
    const est = Math.max(200, Math.min(25000, Number(input.estimatedTokens ?? 1600)));
    const taxRate = Math.max(1, Math.min(35, Number(input.taxRatePct ?? 8)));
    const taxTokens = Math.max(12, Math.round((est * taxRate) / 100));
    const currentAction = `Booting ${input.agentId}${input.botId ? ` (${input.botId})` : ''} [${perspective}]`;
    this.db
      .prepare(
        `INSERT INTO background_jobs
         (id, agent_id, bot_id, title, objective, perspective, progress, current_action, status, estimated_tokens, tax_tokens, output, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 15, ?, 'running', ?, ?, NULL, ?, ?)`,
      )
      .run(id, input.agentId, input.botId || null, title, input.objective.trim(), perspective, currentAction, est, taxTokens, now, now);
    return {
      id,
      agentId: input.agentId,
      botId: input.botId || null,
      title,
      objective: input.objective.trim(),
      perspective,
      progress: 15,
      currentAction,
      status: 'running',
      estimatedTokens: est,
      taxTokens,
      output: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  updateBackgroundJob(
    id: string,
    patch: Partial<{
      progress: number;
      currentAction: string;
      status: import('../shared/types.js').BackgroundJobRecord['status'];
      output: string | null;
      addTokens: number;
    }>,
  ): void {
    const existing = this.db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return;
    const now = new Date().toISOString();
    const progress = patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : Number(existing.progress ?? 0);
    const currentAction = patch.currentAction ?? String(existing.current_action);
    const status = patch.status ?? (String(existing.status) as import('../shared/types.js').BackgroundJobRecord['status']);
    const output = patch.output !== undefined ? patch.output : existing.output ? String(existing.output) : null;
    const extraEst = Math.max(0, Math.round(patch.addTokens ?? 0));
    const estimatedTokens = Number(existing.estimated_tokens ?? 1200) + extraEst;
    const taxTokens = Math.max(12, Math.round(estimatedTokens * 0.08));
    this.db
      .prepare(
        `UPDATE background_jobs
         SET progress = ?, current_action = ?, status = ?, output = ?, estimated_tokens = ?, tax_tokens = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(progress, currentAction, status, output, estimatedTokens, taxTokens, now, id);
  }

  listBackgroundJobs(): import('../shared/types.js').BackgroundJobRecord[] {
    const rows = this.db.prepare('SELECT * FROM background_jobs ORDER BY updated_at DESC LIMIT 40').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      agentId: String(r.agent_id),
      botId: r.bot_id ? String(r.bot_id) : null,
      title: String(r.title),
      objective: String(r.objective),
      perspective: String(r.perspective) as import('../shared/types.js').AgentPerspective,
      progress: Number(r.progress ?? 0),
      currentAction: String(r.current_action ?? ''),
      status: String(r.status) as import('../shared/types.js').BackgroundJobRecord['status'],
      estimatedTokens: Number(r.estimated_tokens ?? 0),
      taxTokens: Number(r.tax_tokens ?? 0),
      output: r.output ? String(r.output) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  clearBackgroundJobs(opts?: { botId?: string; completedOnly?: boolean }): number {
    const botId = opts?.botId?.trim();
    const completedOnly = Boolean(opts?.completedOnly);
    if (botId && completedOnly) {
      const info = this.db
        .prepare(`DELETE FROM background_jobs WHERE (bot_id = ? OR bot_id IS NULL) AND status IN ('completed', 'failed')`)
        .run(botId);
      return Number(info.changes || 0);
    }
    if (botId) {
      const info = this.db
        .prepare(`DELETE FROM background_jobs WHERE bot_id = ? OR status IN ('completed', 'failed')`)
        .run(botId);
      return Number(info.changes || 0);
    }
    if (completedOnly) {
      const info = this.db
        .prepare(`DELETE FROM background_jobs WHERE status IN ('completed', 'failed')`)
        .run();
      return Number(info.changes || 0);
    }
    const info = this.db.prepare('DELETE FROM background_jobs').run();
    return Number(info.changes || 0);
  }

  clearExpiredBackgroundJobs(maxAgeMs = 90_000): number {
    const cutoff = new Date(Date.now() - Math.max(15_000, maxAgeMs)).toISOString();
    const info = this.db
      .prepare(`DELETE FROM background_jobs WHERE status IN ('completed', 'failed') AND updated_at < ?`)
      .run(cutoff);
    // Prune completed dynamically spawned worker bots that have no remaining jobs
    const activeBotIds = new Set(
      (this.db.prepare('SELECT DISTINCT bot_id FROM background_jobs WHERE bot_id IS NOT NULL').all() as Array<{ bot_id: string }>).map(
        (r) => String(r.bot_id),
      ),
    );
    const bots = this.listAgentBots();
    for (const b of bots) {
      if (b.status !== 'active' && !activeBotIds.has(b.id)) {
        this.deleteAgentBot(b.id);
      }
    }
    return Number(info.changes || 0);
  }

  getAgentTaxSummary(): import('../shared/types.js').AgentTaxSummary {
    const bots = this.listAgentBots();
    const jobs = this.listBackgroundJobs();
    const botTokens = bots.reduce((s, b) => s + b.tokensUsed, 0);
    const botTax = bots.reduce((s, b) => s + b.taxAccruedTokens, 0);
    const jobTokens = jobs.reduce((s, j) => s + j.estimatedTokens, 0);
    const jobTax = jobs.reduce((s, j) => s + j.taxTokens, 0);
    const totalTokensUsed = botTokens + jobTokens;
    const totalTaxTokens = botTax + jobTax;
    const effectiveTaxRatePct = totalTokensUsed > 0 ? Number(((totalTaxTokens / totalTokensUsed) * 100).toFixed(1)) : 8.0;

    const map = new Map<string, { agentId: string; tokensUsed: number; taxTokens: number; jobsCount: number; botsCount: number }>();
    const ensure = (agentId: string) => {
      if (!map.has(agentId)) {
        map.set(agentId, { agentId, tokensUsed: 0, taxTokens: 0, jobsCount: 0, botsCount: 0 });
      }
      return map.get(agentId)!;
    };
    for (const b of bots) {
      const entry = ensure(b.parentAgentId);
      entry.botsCount += 1;
      entry.tokensUsed += b.tokensUsed;
      entry.taxTokens += b.taxAccruedTokens;
    }
    for (const j of jobs) {
      const entry = ensure(j.agentId);
      entry.jobsCount += 1;
      entry.tokensUsed += j.estimatedTokens;
      entry.taxTokens += j.taxTokens;
    }
    return {
      totalTokensUsed,
      totalTaxTokens,
      effectiveTaxRatePct,
      activeBotsCount: bots.filter((b) => b.status === 'active').length,
      runningJobsCount: jobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
      byAgent: Array.from(map.values()).sort((a, b) => b.taxTokens - a.taxTokens),
    };
  }

  // --- Aegis Science Experiments, Citations & Artifacts ---
  createScienceExperiment(input: {
    title: string;
    track?: import('../shared/types.js').ScienceTrack;
    domain?: import('../shared/types.js').ScienceDomain;
    hypothesis: string;
    protocolSummary?: string;
  }): import('../shared/types.js').ScienceExperiment {
    const now = new Date().toISOString();
    const id = `sci-${randomUUID().slice(0, 8)}`;
    const track = input.track || 'alpha';
    const domain = input.domain || 'biomedical';
    const protocolSummary =
      input.protocolSummary?.trim() ||
      `Track: ${track.toUpperCase()} · Domain: ${domain} · Auditable citation + provenance verification enabled.`;
    this.db
      .prepare(
        `INSERT INTO science_experiments
         (id, title, track, domain, hypothesis, protocol_summary, status, verification_score, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
      )
      .run(id, input.title.trim(), track, domain, input.hypothesis.trim(), protocolSummary, now, now);
    return {
      id,
      title: input.title.trim(),
      track,
      domain,
      hypothesis: input.hypothesis.trim(),
      protocolSummary,
      status: 'active',
      verificationScore: 0,
      citations: [],
      artifacts: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  addScienceCitations(
    experimentId: string,
    items: Array<Omit<import('../shared/types.js').ScienceCitation, 'id'>>,
  ): import('../shared/types.js').ScienceCitation[] {
    const now = new Date().toISOString();
    const saved: import('../shared/types.js').ScienceCitation[] = [];
    for (const c of items) {
      const id = `cit-${randomUUID().slice(0, 8)}`;
      this.db
        .prepare(
          `INSERT INTO science_citations
           (id, experiment_id, source, external_id, title, authors_or_sponsor, year_or_status, url, abstract_or_summary, verified, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          experimentId,
          c.source,
          c.externalId,
          c.title,
          c.authorsOrSponsor,
          c.yearOrStatus,
          c.url,
          c.abstractOrSummary,
          c.verified ? 1 : 0,
          now,
        );
      saved.push({ id, ...c });
    }
    this.db.prepare('UPDATE science_experiments SET updated_at = ? WHERE id = ?').run(now, experimentId);
    return saved;
  }

  addScienceArtifact(input: {
    experimentId: string;
    kind: import('../shared/types.js').ScienceArtifact['kind'];
    title: string;
    language?: string;
    content: string;
    provenanceNote?: string;
  }): import('../shared/types.js').ScienceArtifact {
    const now = new Date().toISOString();
    const id = `art-${randomUUID().slice(0, 8)}`;
    const language = input.language || (input.kind === 'code' ? 'python' : 'markdown');
    const provenanceNote = input.provenanceNote || 'Generated by Aegis Science runtime';
    this.db
      .prepare(
        `INSERT INTO science_artifacts
         (id, experiment_id, kind, title, language, content, provenance_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.experimentId, input.kind, input.title, language, input.content, provenanceNote, now);
    this.db.prepare('UPDATE science_experiments SET updated_at = ? WHERE id = ?').run(now, input.experimentId);
    return {
      id,
      experimentId: input.experimentId,
      kind: input.kind,
      title: input.title,
      language,
      content: input.content,
      provenanceNote,
      createdAt: now,
    };
  }

  updateScienceVerificationScore(experimentId: string, score: number, status?: 'active' | 'verifying' | 'completed'): void {
    const now = new Date().toISOString();
    const clamped = Math.max(0, Math.min(100, Math.round(score)));
    if (status) {
      this.db
        .prepare('UPDATE science_experiments SET verification_score = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(clamped, status, now, experimentId);
    } else {
      this.db
        .prepare('UPDATE science_experiments SET verification_score = ?, updated_at = ? WHERE id = ?')
        .run(clamped, now, experimentId);
    }
  }

  listScienceExperiments(trackFilter?: import('../shared/types.js').ScienceTrack): import('../shared/types.js').ScienceExperiment[] {
    const expRows = (
      trackFilter
        ? this.db.prepare('SELECT * FROM science_experiments WHERE track = ? ORDER BY updated_at DESC LIMIT 30').all(trackFilter)
        : this.db.prepare('SELECT * FROM science_experiments ORDER BY updated_at DESC LIMIT 40').all()
    ) as Array<Record<string, unknown>>;

    const citRows = this.db
      .prepare('SELECT * FROM science_citations ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    const artRows = this.db
      .prepare('SELECT * FROM science_artifacts ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    return expRows.map((e) => {
      const eid = String(e.id);
      return {
        id: eid,
        title: String(e.title),
        track: String(e.track) as import('../shared/types.js').ScienceTrack,
        domain: String(e.domain) as import('../shared/types.js').ScienceDomain,
        hypothesis: String(e.hypothesis),
        protocolSummary: String(e.protocol_summary || ''),
        status: String(e.status) as 'active' | 'verifying' | 'completed',
        verificationScore: Number(e.verification_score ?? 0),
        citations: citRows
          .filter((c) => String(c.experiment_id) === eid)
          .map((c) => ({
            id: String(c.id),
            source: String(c.source) as import('../shared/types.js').ScienceCitation['source'],
            externalId: String(c.external_id),
            title: String(c.title),
            authorsOrSponsor: String(c.authors_or_sponsor),
            yearOrStatus: String(c.year_or_status),
            url: String(c.url),
            abstractOrSummary: String(c.abstract_or_summary),
            verified: Boolean(c.verified),
          })),
        artifacts: artRows
          .filter((a) => String(a.experiment_id) === eid)
          .map((a) => ({
            id: String(a.id),
            experimentId: eid,
            kind: String(a.kind) as import('../shared/types.js').ScienceArtifact['kind'],
            title: String(a.title),
            language: String(a.language || 'markdown'),
            content: String(a.content),
            provenanceNote: String(a.provenance_note || ''),
            createdAt: String(a.created_at),
          })),
        createdAt: String(e.created_at),
        updatedAt: String(e.updated_at),
      };
    });
  }

  saveJournalRecord(input: {
    experimentId?: string | null;
    title: string;
    journalName: string;
    publicationDate?: string;
    pmidOrDoi: string;
    studyType?: import('../shared/types.js').ScienceJournalRecord['studyType'];
    sampleSize?: number;
    effectSummary: string;
    limitations?: string;
    url?: string;
  }): import('../shared/types.js').ScienceJournalRecord {
    const now = new Date().toISOString();
    const id = `jrn-${randomUUID().slice(0, 8)}`;
    const studyType = input.studyType || 'rct';
    const publicationDate = input.publicationDate || now.slice(0, 10);
    const sampleSize = input.sampleSize !== undefined && Number.isFinite(Number(input.sampleSize)) ? Number(input.sampleSize) : undefined;
    this.db
      .prepare(
        `INSERT INTO science_journals
         (id, experiment_id, title, journal_name, publication_date, pmid_or_doi, study_type, sample_size, effect_summary, limitations, url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.experimentId || null,
        input.title.trim(),
        input.journalName.trim(),
        publicationDate,
        input.pmidOrDoi.trim(),
        studyType,
        sampleSize ?? null,
        input.effectSummary.trim(),
        (input.limitations || '').trim(),
        (input.url || '').trim(),
        now,
      );
    return {
      id,
      experimentId: input.experimentId || null,
      title: input.title.trim(),
      journalName: input.journalName.trim(),
      publicationDate,
      pmidOrDoi: input.pmidOrDoi.trim(),
      studyType,
      sampleSize,
      effectSummary: input.effectSummary.trim(),
      limitations: (input.limitations || '').trim(),
      url: (input.url || '').trim(),
      createdAt: now,
    };
  }

  listJournalRecords(experimentId?: string): import('../shared/types.js').ScienceJournalRecord[] {
    const rows = (
      experimentId
        ? this.db.prepare('SELECT * FROM science_journals WHERE experiment_id = ? ORDER BY created_at DESC LIMIT 60').all(experimentId)
        : this.db.prepare('SELECT * FROM science_journals ORDER BY created_at DESC LIMIT 80').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      experimentId: r.experiment_id ? String(r.experiment_id) : null,
      title: String(r.title),
      journalName: String(r.journal_name),
      publicationDate: String(r.publication_date),
      pmidOrDoi: String(r.pmid_or_doi),
      studyType: String(r.study_type) as import('../shared/types.js').ScienceJournalRecord['studyType'],
      sampleSize: r.sample_size !== null && r.sample_size !== undefined ? Number(r.sample_size) : undefined,
      effectSummary: String(r.effect_summary),
      limitations: String(r.limitations || ''),
      url: String(r.url || ''),
      createdAt: String(r.created_at),
    }));
  }

  savePaperReproduction(run: import('../shared/types.js').PaperReproductionRun): void {
    this.db
      .prepare(
        `INSERT INTO paper_reproductions
         (id, experiment_id, paper_title, source_ref, track, stages_json, reproduction_script, execution_output, verified_score, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           stages_json = excluded.stages_json,
           reproduction_script = excluded.reproduction_script,
           execution_output = excluded.execution_output,
           verified_score = excluded.verified_score`,
      )
      .run(
        run.id,
        run.experimentId || null,
        run.paperTitle,
        run.sourceRef,
        run.track,
        JSON.stringify(run.stages),
        run.reproductionScript,
        run.executionOutput ?? null,
        run.verifiedScore,
        run.createdAt,
      );
  }

  listPaperReproductions(): import('../shared/types.js').PaperReproductionRun[] {
    const rows = this.db.prepare('SELECT * FROM paper_reproductions ORDER BY created_at DESC LIMIT 40').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      experimentId: r.experiment_id ? String(r.experiment_id) : null,
      projectId: r.project_id ? String(r.project_id) : null,
      paperTitle: String(r.paper_title),
      sourceRef: String(r.source_ref),
      track: String(r.track) as import('../shared/types.js').ScienceTrack,
      stages: r.stages_json ? JSON.parse(String(r.stages_json)) : [],
      reproductionScript: String(r.reproduction_script || ''),
      executionOutput: r.execution_output ? String(r.execution_output) : null,
      verifiedScore: Number(r.verified_score ?? 0),
      createdAt: String(r.created_at),
    }));
  }

  listScienceProjects(): import('../shared/types.js').ScienceProject[] {
    const rows = this.db.prepare('SELECT * FROM science_projects ORDER BY updated_at DESC LIMIT 50').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      code: String(r.code),
      track: String(r.track) as import('../shared/types.js').ScienceTrack,
      domain: String(r.domain) as import('../shared/types.js').ScienceDomain,
      description: String(r.description || ''),
      workspacePath: String(r.workspace_path || ''),
      status: String(r.status || 'active') as 'active' | 'archived',
      latestVersion: String(r.latest_version || 'v1'),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  createScienceProject(input: {
    name: string;
    code?: string;
    track?: import('../shared/types.js').ScienceTrack;
    domain?: import('../shared/types.js').ScienceDomain;
    description?: string;
    workspacePath?: string;
  }): import('../shared/types.js').ScienceProject {
    const now = new Date().toISOString();
    const short = randomUUID().slice(0, 6);
    const id = `sciprj-${randomUUID().slice(0, 8)}`;
    const name = input.name.trim();
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 36) || id;
    const code = (input.code || `SCI-${short.toUpperCase()}`).trim();
    const track = input.track || 'alpha';
    const domain = input.domain || 'biomedical';
    const description =
      input.description?.trim() ||
      `Project-scoped Ages Science workspace (${code}) under ${track.toUpperCase()} track.`;
    const workspacePath = input.workspacePath?.trim() || `D:\\Ages\\data\\science-projects\\${slug}-${short}`;
    this.db
      .prepare(
        `INSERT INTO science_projects
         (id, name, code, track, domain, description, workspace_path, status, latest_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'v1', ?, ?)`,
      )
      .run(id, name, code, track, domain, description, workspacePath, now, now);

    const project: import('../shared/types.js').ScienceProject = {
      id,
      name,
      code,
      track,
      domain,
      description,
      workspacePath,
      status: 'active',
      latestVersion: 'v1',
      createdAt: now,
      updatedAt: now,
    };
    this.createScienceVersion({
      projectId: id,
      label: 'Initial project workspace baseline',
      track,
      domain,
      summary: description,
      snapshot: { project, createdAt: now },
    });
    // Auto-create initial research session inside the project
    this.createScienceChat({
      projectId: id,
      title: `${name} — Main Research Session`,
      mode: 'research',
      perspective: 'operator',
    });
    return project;
  }

  getScienceProject(projectId: string): import('../shared/types.js').ScienceProject | null {
    const r = this.db.prepare('SELECT * FROM science_projects WHERE id = ?').get(projectId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      code: String(r.code),
      track: String(r.track) as import('../shared/types.js').ScienceTrack,
      domain: String(r.domain) as import('../shared/types.js').ScienceDomain,
      description: String(r.description || ''),
      workspacePath: String(r.workspace_path || ''),
      status: String(r.status || 'active') as 'active' | 'archived',
      latestVersion: String(r.latest_version || 'v1'),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  updateScienceProjectFolder(projectId: string, workspacePath: string): void {
    this.db
      .prepare('UPDATE science_projects SET workspace_path = ?, updated_at = ? WHERE id = ?')
      .run(workspacePath.trim(), new Date().toISOString(), projectId);
  }

  deleteScienceProject(projectId: string): boolean {
    this.db.prepare('DELETE FROM science_chat_messages WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM science_chats WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM science_versions WHERE project_id = ?').run(projectId);
    const res = this.db.prepare('DELETE FROM science_projects WHERE id = ?').run(projectId);
    return res.changes > 0;
  }

  // --- Project-Scoped Science Chats & Messages (OpenScience session model) ---
  createScienceChat(input: {
    projectId: string;
    title?: string;
    mode?: 'research' | 'plan';
    perspective?: import('../shared/types.js').AgentPerspective;
    activeSkills?: string[];
  }): import('../shared/types.js').ScienceProjectChat {
    const now = new Date().toISOString();
    const id = `scichat-${randomUUID().slice(0, 8)}`;
    const title = (input.title || 'New Research Chat').trim();
    const mode = input.mode || 'research';
    const perspective = input.perspective || 'operator';
    const activeSkills = Array.isArray(input.activeSkills) ? input.activeSkills : [];
    this.db
      .prepare(
        `INSERT INTO science_chats
         (id, project_id, title, mode, perspective, active_skills_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, title, mode, perspective, JSON.stringify(activeSkills), now, now);
    this.db.prepare('UPDATE science_projects SET updated_at = ? WHERE id = ?').run(now, input.projectId);
    return {
      id,
      projectId: input.projectId,
      title,
      mode,
      perspective,
      activeSkills,
      createdAt: now,
      updatedAt: now,
    };
  }

  listScienceChats(projectId?: string): import('../shared/types.js').ScienceProjectChat[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM science_chats WHERE project_id = ? ORDER BY updated_at DESC LIMIT 80').all(projectId)
        : this.db.prepare('SELECT * FROM science_chats ORDER BY updated_at DESC LIMIT 120').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      title: String(r.title),
      mode: (String(r.mode || 'research') === 'plan' ? 'plan' : 'research') as 'research' | 'plan',
      perspective: String(r.perspective || 'operator') as import('../shared/types.js').AgentPerspective,
      activeSkills: r.active_skills_json ? JSON.parse(String(r.active_skills_json)) : [],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  updateScienceChat(
    chatId: string,
    patch: Partial<{ title: string; mode: 'research' | 'plan'; perspective: import('../shared/types.js').AgentPerspective; activeSkills: string[] }>,
  ): void {
    const existing = this.db.prepare('SELECT * FROM science_chats WHERE id = ?').get(chatId) as Record<string, unknown> | undefined;
    if (!existing) return;
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE science_chats SET title = ?, mode = ?, perspective = ?, active_skills_json = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.title?.trim() || String(existing.title),
        patch.mode || String(existing.mode || 'research'),
        patch.perspective || String(existing.perspective || 'operator'),
        patch.activeSkills ? JSON.stringify(patch.activeSkills) : String(existing.active_skills_json || '[]'),
        now,
        chatId,
      );
  }

  deleteScienceChat(chatId: string): boolean {
    this.db.prepare('DELETE FROM science_chat_messages WHERE chat_id = ?').run(chatId);
    const res = this.db.prepare('DELETE FROM science_chats WHERE id = ?').run(chatId);
    return res.changes > 0;
  }

  appendScienceChatMessage(input: {
    chatId: string;
    projectId: string;
    role: 'user' | 'assistant';
    content: string;
    trace?: import('../shared/types.js').ScienceTraceStep[];
    citations?: import('../shared/types.js').ScienceCitation[];
    filesTouched?: string[];
    model?: string;
  }): import('../shared/types.js').ScienceChatMessage {
    const now = new Date().toISOString();
    const id = `scimsg-${randomUUID().slice(0, 8)}`;
    const trace = input.trace || [];
    const citations = input.citations || [];
    const filesTouched = input.filesTouched || [];
    this.db
      .prepare(
        `INSERT INTO science_chat_messages
         (id, chat_id, project_id, role, content, trace_json, citations_json, files_touched_json, model, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.chatId,
        input.projectId,
        input.role,
        input.content,
        JSON.stringify(trace),
        JSON.stringify(citations),
        JSON.stringify(filesTouched),
        input.model || null,
        now,
      );
    this.db.prepare('UPDATE science_chats SET updated_at = ? WHERE id = ?').run(now, input.chatId);
    this.db.prepare('UPDATE science_projects SET updated_at = ? WHERE id = ?').run(now, input.projectId);
    return {
      id,
      chatId: input.chatId,
      projectId: input.projectId,
      role: input.role,
      content: input.content,
      trace,
      citations,
      filesTouched,
      model: input.model,
      createdAt: now,
    };
  }

  listScienceChatMessages(chatId: string): import('../shared/types.js').ScienceChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM science_chat_messages WHERE chat_id = ? ORDER BY created_at ASC LIMIT 200')
      .all(chatId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      chatId: String(r.chat_id),
      projectId: String(r.project_id),
      role: (String(r.role) === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: String(r.content),
      trace: r.trace_json ? JSON.parse(String(r.trace_json)) : [],
      citations: r.citations_json ? JSON.parse(String(r.citations_json)) : [],
      filesTouched: r.files_touched_json ? JSON.parse(String(r.files_touched_json)) : [],
      model: r.model ? String(r.model) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  createScienceVersion(input: {
    projectId: string;
    label: string;
    track?: import('../shared/types.js').ScienceTrack;
    domain?: import('../shared/types.js').ScienceDomain;
    summary?: string;
    snapshot?: unknown;
  }): import('../shared/types.js').ScienceVersionRecord {
    const now = new Date().toISOString();
    const existing = this.listScienceVersions(input.projectId);
    const verNum = existing.length + 1;
    const versionTag = `v${verNum}`;
    const id = `sciver-${randomUUID().slice(0, 8)}`;
    const track = input.track || 'alpha';
    const domain = input.domain || 'biomedical';
    const summary = input.summary?.trim() || input.label.trim();
    const snapshotJson = JSON.stringify(input.snapshot ?? { versionTag, label: input.label, createdAt: now });

    this.db
      .prepare(
        `INSERT INTO science_versions
         (id, project_id, version_tag, label, track, domain, summary, snapshot_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, versionTag, input.label.trim(), track, domain, summary, snapshotJson, now);

    this.db
      .prepare('UPDATE science_projects SET latest_version = ?, updated_at = ? WHERE id = ?')
      .run(versionTag, now, input.projectId);

    return {
      id,
      projectId: input.projectId,
      versionTag,
      label: input.label.trim(),
      track,
      domain,
      summary,
      snapshotJson,
      createdAt: now,
    };
  }

  listScienceVersions(projectId?: string): import('../shared/types.js').ScienceVersionRecord[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM science_versions WHERE project_id = ? ORDER BY created_at DESC LIMIT 60').all(projectId)
        : this.db.prepare('SELECT * FROM science_versions ORDER BY created_at DESC LIMIT 80').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      versionTag: String(r.version_tag),
      label: String(r.label),
      track: String(r.track) as import('../shared/types.js').ScienceTrack,
      domain: String(r.domain) as import('../shared/types.js').ScienceDomain,
      summary: String(r.summary || ''),
      snapshotJson: String(r.snapshot_json || '{}'),
      createdAt: String(r.created_at),
    }));
  }

  saveScienceLiterature(
    projectId: string,
    experimentId: string | null | undefined,
    items: Array<Omit<import('../shared/types.js').ScienceLiteratureEntry, 'id' | 'projectId' | 'experimentId' | 'createdAt'>>,
  ): import('../shared/types.js').ScienceLiteratureEntry[] {
    const now = new Date().toISOString();
    const saved: import('../shared/types.js').ScienceLiteratureEntry[] = [];
    for (const item of items) {
      const id = `scilit-${randomUUID().slice(0, 8)}`;
      this.db
        .prepare(
          `INSERT INTO science_literature_entries
           (id, project_id, experiment_id, source, external_id, title, authors_or_sponsor, year_or_status, url, abstract_or_summary, evidence_tier, verified, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          projectId,
          experimentId || null,
          item.source,
          item.externalId,
          item.title,
          item.authorsOrSponsor,
          item.yearOrStatus,
          item.url,
          item.abstractOrSummary,
          item.evidenceTier,
          item.verified ? 1 : 0,
          now,
        );
      saved.push({
        id,
        projectId,
        experimentId: experimentId || null,
        ...item,
        createdAt: now,
      });
    }
    return saved;
  }

  listScienceLiterature(projectId?: string): import('../shared/types.js').ScienceLiteratureEntry[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM science_literature_entries WHERE project_id = ? ORDER BY created_at DESC LIMIT 120').all(projectId)
        : this.db.prepare('SELECT * FROM science_literature_entries ORDER BY created_at DESC LIMIT 160').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      experimentId: r.experiment_id ? String(r.experiment_id) : null,
      source: String(r.source) as import('../shared/types.js').ScienceLiteratureEntry['source'],
      externalId: String(r.external_id),
      title: String(r.title),
      authorsOrSponsor: String(r.authors_or_sponsor),
      yearOrStatus: String(r.year_or_status),
      url: String(r.url),
      abstractOrSummary: String(r.abstract_or_summary),
      evidenceTier: String(r.evidence_tier || 'peer-reviewed') as import('../shared/types.js').ScienceLiteratureEntry['evidenceTier'],
      verified: Boolean(r.verified),
      createdAt: String(r.created_at),
    }));
  }

  recordScienceAudit(input: {
    projectId: string;
    experimentId?: string | null;
    action: import('../shared/types.js').ScienceAuditLogEntry['action'];
    perspective?: import('../shared/types.js').AgentPerspective;
    scoreImpact?: number;
    summary: string;
  }): import('../shared/types.js').ScienceAuditLogEntry {
    const now = new Date().toISOString();
    const id = `sciaud-${randomUUID().slice(0, 8)}`;
    const perspective = input.perspective || 'skeptic';
    const scoreImpact = Number(input.scoreImpact ?? 0);
    this.db
      .prepare(
        `INSERT INTO science_audit_logs
         (id, project_id, experiment_id, action, perspective, score_impact, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, input.experimentId || null, input.action, perspective, scoreImpact, input.summary.trim(), now);
    return {
      id,
      projectId: input.projectId,
      experimentId: input.experimentId || null,
      action: input.action,
      perspective,
      scoreImpact,
      summary: input.summary.trim(),
      createdAt: now,
    };
  }

  listScienceAuditLogs(projectId?: string): import('../shared/types.js').ScienceAuditLogEntry[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM science_audit_logs WHERE project_id = ? ORDER BY created_at DESC LIMIT 120').all(projectId)
        : this.db.prepare('SELECT * FROM science_audit_logs ORDER BY created_at DESC LIMIT 160').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      experimentId: r.experiment_id ? String(r.experiment_id) : null,
      action: String(r.action) as import('../shared/types.js').ScienceAuditLogEntry['action'],
      perspective: String(r.perspective || 'skeptic') as import('../shared/types.js').AgentPerspective,
      scoreImpact: Number(r.score_impact ?? 0),
      summary: String(r.summary),
      createdAt: String(r.created_at),
    }));
  }

  addScienceAnnotation(input: {
    projectId: string;
    experimentId?: string | null;
    artifactTitle: string;
    versionTag?: string;
    note: string;
  }): import('../shared/types.js').ScienceArtifactAnnotation {
    const now = new Date().toISOString();
    const id = `scian-${randomUUID().slice(0, 8)}`;
    const versionTag = input.versionTag || 'v1';
    this.db
      .prepare(
        `INSERT INTO science_annotations
         (id, project_id, experiment_id, artifact_title, version_tag, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.projectId, input.experimentId || null, input.artifactTitle.trim(), versionTag, input.note.trim(), now);
    return {
      id,
      projectId: input.projectId,
      experimentId: input.experimentId || null,
      artifactTitle: input.artifactTitle.trim(),
      versionTag,
      note: input.note.trim(),
      createdAt: now,
    };
  }

  listScienceAnnotations(projectId?: string): import('../shared/types.js').ScienceArtifactAnnotation[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM science_annotations WHERE project_id = ? ORDER BY created_at DESC LIMIT 120').all(projectId)
        : this.db.prepare('SELECT * FROM science_annotations ORDER BY created_at DESC LIMIT 160').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      experimentId: r.experiment_id ? String(r.experiment_id) : null,
      artifactTitle: String(r.artifact_title),
      versionTag: String(r.version_tag || 'v1'),
      note: String(r.note),
      createdAt: String(r.created_at),
    }));
  }

  // --- MCP Servers & Plugins ---
  listMcpServers(): McpServerConfig[] {
    const rows = this.db.prepare('SELECT * FROM mcp_servers ORDER BY name ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      transport: String(r.transport) as 'stdio' | 'http',
      command: r.command ? String(r.command) : undefined,
      args: r.args_json ? JSON.parse(String(r.args_json)) : [],
      url: r.url ? String(r.url) : undefined,
      enabled: Boolean(r.enabled),
      description: String(r.description),
    }));
  }

  upsertMcpServer(server: Omit<McpServerConfig, 'id'> & { id?: string }): McpServerConfig {
    const id = server.id || `mcp-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO mcp_servers (id, name, transport, command, args_json, url, enabled, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, transport=excluded.transport, command=excluded.command, args_json=excluded.args_json, url=excluded.url, enabled=excluded.enabled, description=excluded.description`,
      )
      .run(id, server.name, server.transport, server.command ?? null, JSON.stringify(server.args ?? []), server.url ?? null, server.enabled ? 1 : 0, server.description);
    return { ...server, id };
  }

  deleteMcpServer(id: string): void {
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id);
  }

  listPlugins(): PluginConfig[] {
    const rows = this.db.prepare('SELECT * FROM plugins ORDER BY category ASC, name ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description),
      category: String(r.category),
      enabled: Boolean(r.enabled),
      version: String(r.version),
    }));
  }

  togglePlugin(id: string, enabled: boolean): void {
    this.db.prepare('UPDATE plugins SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  }

  logAudit(toolName: string, args: unknown, status: string, outputPreview: string): void {
    this.db
      .prepare('INSERT INTO audit_log (id, tool_name, args_json, status, output_preview, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), toolName, JSON.stringify(args ?? {}), status, outputPreview.slice(0, 500), new Date().toISOString());
  }

  listAuditLog(limit = 40): Array<{ id: string; toolName: string; args: unknown; status: string; outputPreview: string; createdAt: string }> {
    const rows = this.db.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      toolName: String(r.tool_name),
      args: JSON.parse(String(r.args_json || '{}')),
      status: String(r.status),
      outputPreview: String(r.output_preview),
      createdAt: String(r.created_at),
    }));
  }
}
