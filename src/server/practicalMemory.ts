import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { chunkText, computeLocalEmbedding, cosineSimilarity } from './memory.js';

export type PracticalMemoryType =
  | 'working'
  | 'user'
  | 'conversation'
  | 'task'
  | 'knowledge'
  | 'tool'
  | 'temporal';

export type MemorySensitivity = 'public' | 'private' | 'sensitive';

export interface StructuredMemoryRecord {
  id: string;
  userId: string;
  memoryType: PracticalMemoryType;
  title: string;
  content: string;
  sourceId: string;
  sourceType: 'chat' | 'voice' | 'document' | 'image' | 'task' | 'plugin' | 'manual';
  createdAt: string;
  validFrom: string;
  validTo: string | null;
  supersededBy: string | null;
  confidence: number;
  sensitivity: MemorySensitivity;
  untrusted: boolean;
  metadata: Record<string, unknown>;
}

export interface StructuredTaskRecord {
  id: string;
  userId: string;
  title: string;
  status: 'pending' | 'in_progress' | 'blocked' | 'completed' | 'failed';
  nextStep: string;
  dueDate: string | null;
  dependencies: string[];
  files: string[];
  result: string;
  createdAt: string;
  updatedAt: string;
  events: Array<{ id: string; kind: string; detail: string; createdAt: string }>;
}

export interface KnowledgeDocChunk {
  id: string;
  docId: string;
  userId: string;
  filename: string;
  pageOrSection: string;
  uploadedAt: string;
  aclUsers: string[];
  summary: string;
  content: string;
}

export interface KnowledgeImageRecord {
  id: string;
  userId: string;
  filePath: string;
  caption: string;
  ocrText: string;
  entities: string[];
  capturedAt: string;
  derivedOnly: true;
}

export interface ToolCatalogMemoryEntry {
  slug: string;
  provider: string;
  description: string;
  schemaJson: string;
  permissions: string[];
  reliabilityScore: number;
  successCount: number;
  failureCount: number;
  updatedAt: string;
}

export interface DeliberateRetrievalResult {
  scope: PracticalMemoryType[];
  query: string;
  items: Array<{
    id: string;
    memoryType: PracticalMemoryType;
    title: string;
    content: string;
    score: number;
    sourceId: string;
    citation: string;
    validFrom: string;
    validTo: string | null;
    confidence: number;
    untrusted: boolean;
  }>;
  candidateTools: ToolCatalogMemoryEntry[];
}

export class PracticalMemoryEngine {
  private readonly db: DatabaseSync;
  // Working memory stays fast & ephemeral in RAM (current conversation, recent tool outputs, short-lived voice)
  private readonly workingBuffer = new Map<
    string,
    Array<{ id: string; kind: 'chat' | 'tool' | 'voice' | 'task'; content: string; createdAt: string }>
  >();

  constructor(db: DatabaseSync) {
    this.db = db;
    this.migrate();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pm_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'user-owner',
        memory_type TEXT NOT NULL,
        fact_key TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source_id TEXT NOT NULL DEFAULT '',
        source_type TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        superseded_by TEXT,
        confidence REAL NOT NULL DEFAULT 0.9,
        sensitivity TEXT NOT NULL DEFAULT 'private',
        untrusted INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        embedding_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS pm_records_fts USING fts5(
        record_id UNINDEXED,
        title,
        content,
        fact_key
      );

      CREATE TABLE IF NOT EXISTS pm_tasks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'user-owner',
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        next_step TEXT NOT NULL DEFAULT '',
        due_date TEXT,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        files_json TEXT NOT NULL DEFAULT '[]',
        result TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pm_task_events (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES pm_tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pm_doc_chunks (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT 'user-owner',
        filename TEXT NOT NULL,
        page_or_section TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        acl_users_json TEXT NOT NULL DEFAULT '["user-owner"]',
        summary TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        embedding_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS pm_doc_chunks_fts USING fts5(
        chunk_id UNINDEXED,
        filename,
        page_or_section,
        content
      );

      CREATE TABLE IF NOT EXISTS pm_images (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'user-owner',
        file_path TEXT NOT NULL,
        caption TEXT NOT NULL DEFAULT '',
        ocr_text TEXT NOT NULL DEFAULT '',
        entities_json TEXT NOT NULL DEFAULT '[]',
        captured_at TEXT NOT NULL,
        embedding_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS pm_tool_catalog (
        slug TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        description TEXT NOT NULL,
        schema_json TEXT NOT NULL DEFAULT '{}',
        permissions_json TEXT NOT NULL DEFAULT '[]',
        reliability_score REAL NOT NULL DEFAULT 1.0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        embedding_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pm_preferences (
        user_id TEXT PRIMARY KEY,
        voice_memory_opt_in INTEGER NOT NULL DEFAULT 0,
        retention_days INTEGER NOT NULL DEFAULT 365,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pm_records_user_type ON pm_records(user_id, memory_type, valid_to);
      CREATE INDEX IF NOT EXISTS idx_pm_records_fact_key ON pm_records(user_id, fact_key, valid_to);
      CREATE INDEX IF NOT EXISTS idx_pm_docs_user ON pm_doc_chunks(user_id, doc_id);
    `);
  }

  // ---- Privacy & Voice Opt-In Preferences ----
  getPreferences(userId = 'user-owner'): { userId: string; voiceMemoryOptIn: boolean; retentionDays: number } {
    const row = this.db.prepare('SELECT * FROM pm_preferences WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) return { userId, voiceMemoryOptIn: false, retentionDays: 365 };
    return {
      userId,
      voiceMemoryOptIn: Boolean(row.voice_memory_opt_in),
      retentionDays: Number(row.retention_days || 365),
    };
  }

  setPreferences(userId = 'user-owner', patch: { voiceMemoryOptIn?: boolean; retentionDays?: number }) {
    const cur = this.getPreferences(userId);
    const nextVoice = patch.voiceMemoryOptIn ?? cur.voiceMemoryOptIn;
    const nextDays = patch.retentionDays ?? cur.retentionDays;
    this.db
      .prepare(
        `INSERT INTO pm_preferences (user_id, voice_memory_opt_in, retention_days, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET voice_memory_opt_in=excluded.voice_memory_opt_in, retention_days=excluded.retention_days, updated_at=excluded.updated_at`,
      )
      .run(userId, nextVoice ? 1 : 0, nextDays, new Date().toISOString());
    return this.getPreferences(userId);
  }

  // ---- 1. Working Memory (Ephemeral RAM — default home for short-lived voice & active tool results) ----
  pushWorking(userId: string, kind: 'chat' | 'tool' | 'voice' | 'task', content: string) {
    const list = this.workingBuffer.get(userId) || [];
    list.push({ id: `wm-${randomUUID().slice(0, 8)}`, kind, content: content.slice(0, 1200), createdAt: new Date().toISOString() });
    if (list.length > 24) list.splice(0, list.length - 24);
    this.workingBuffer.set(userId, list);
  }

  getWorking(userId = 'user-owner') {
    return this.workingBuffer.get(userId) || [];
  }

  clearWorking(userId = 'user-owner') {
    this.workingBuffer.delete(userId);
  }

  // ---- 2, 3, 7. Source-Linked User, Conversation & Conservative Temporal Memory ----
  saveFact(input: {
    userId?: string;
    memoryType: 'user' | 'conversation' | 'temporal';
    factKey?: string;
    title: string;
    content: string;
    sourceId: string;
    sourceType?: StructuredMemoryRecord['sourceType'];
    validFrom?: string;
    confidence?: number;
    sensitivity?: MemorySensitivity;
    untrusted?: boolean;
    metadata?: Record<string, unknown>;
  }): StructuredMemoryRecord | null {
    const userId = input.userId || 'user-owner';
    // Voice memory is opt-in: keep short-lived voice in working memory unless opted in or explicitly requested
    if (input.sourceType === 'voice' && !this.getPreferences(userId).voiceMemoryOptIn) {
      this.pushWorking(userId, 'voice', `${input.title}: ${input.content}`);
      return null;
    }

    const now = new Date().toISOString();
    const validFrom = input.validFrom || now;
    const id = `pm-${randomUUID().slice(0, 10)}`;
    const factKey = (input.factKey || '').trim().toLowerCase();

    // Conservative Temporal Graph: supersede prior active fact with same factKey WITHOUT deleting history!
    if (factKey) {
      this.db
        .prepare(
          `UPDATE pm_records
           SET valid_to = ?, superseded_by = ?
           WHERE user_id = ? AND fact_key = ? AND valid_to IS NULL`,
        )
        .run(validFrom, id, userId, factKey);
    }

    const embedding = computeLocalEmbedding(`${input.title} ${input.content} ${factKey}`);
    const untrusted = Boolean(input.untrusted || input.sourceType === 'document' || input.sourceType === 'plugin');

    this.db
      .prepare(
        `INSERT INTO pm_records (
           id, user_id, memory_type, fact_key, title, content, source_id, source_type,
           created_at, valid_from, valid_to, superseded_by, confidence, sensitivity, untrusted, metadata_json, embedding_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input.memoryType,
        factKey,
        input.title,
        input.content,
        input.sourceId,
        input.sourceType || 'manual',
        now,
        validFrom,
        input.confidence ?? 0.92,
        input.sensitivity || 'private',
        untrusted ? 1 : 0,
        JSON.stringify(input.metadata || {}),
        JSON.stringify(embedding),
      );

    this.db.prepare('INSERT INTO pm_records_fts (record_id, title, content, fact_key) VALUES (?, ?, ?, ?)').run(id, input.title, input.content, factKey);

    return this.getFactById(id)!;
  }

  getFactById(id: string): StructuredMemoryRecord | null {
    const r = this.db.prepare('SELECT * FROM pm_records WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return this.mapRecord(r);
  }

  private mapRecord(r: Record<string, unknown>): StructuredMemoryRecord {
    return {
      id: String(r.id),
      userId: String(r.user_id),
      memoryType: String(r.memory_type) as PracticalMemoryType,
      title: String(r.title),
      content: String(r.content),
      sourceId: String(r.source_id),
      sourceType: String(r.source_type) as StructuredMemoryRecord['sourceType'],
      createdAt: String(r.created_at),
      validFrom: String(r.valid_from),
      validTo: r.valid_to ? String(r.valid_to) : null,
      supersededBy: r.superseded_by ? String(r.superseded_by) : null,
      confidence: Number(r.confidence ?? 0.9),
      sensitivity: String(r.sensitivity) as MemorySensitivity,
      untrusted: Boolean(r.untrusted),
      metadata: JSON.parse(String(r.metadata_json || '{}')),
    };
  }

  listFacts(opts?: { userId?: string; includeSuperseded?: boolean; memoryType?: PracticalMemoryType }): StructuredMemoryRecord[] {
    const userId = opts?.userId || 'user-owner';
    const clauses = ['user_id = ?'];
    const params: Array<string | number> = [userId];
    if (!opts?.includeSuperseded) clauses.push('valid_to IS NULL');
    if (opts?.memoryType) {
      clauses.push('memory_type = ?');
      params.push(opts.memoryType);
    }
    const rows = this.db
      .prepare(`SELECT * FROM pm_records WHERE ${clauses.join(' AND ')} ORDER BY valid_from DESC LIMIT 200`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRecord(r));
  }

  // What changed since a given ISO date?
  getTemporalChangesSince(sinceIso: string, userId = 'user-owner'): StructuredMemoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM pm_records
         WHERE user_id = ? AND (valid_from >= ? OR (valid_to IS NOT NULL AND valid_to >= ?))
         ORDER BY valid_from ASC`,
      )
      .all(userId, sinceIso, sinceIso) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRecord(r));
  }

  // User Controls: Edit & Hard-Delete (Forget)
  editFact(id: string, userId: string, patch: { title?: string; content?: string; sensitivity?: MemorySensitivity }): StructuredMemoryRecord | null {
    const existing = this.getFactById(id);
    if (!existing || existing.userId !== userId) return null;
    const title = patch.title ?? existing.title;
    const content = patch.content ?? existing.content;
    const sensitivity = patch.sensitivity ?? existing.sensitivity;
    const emb = computeLocalEmbedding(`${title} ${content}`);
    this.db
      .prepare('UPDATE pm_records SET title = ?, content = ?, sensitivity = ?, embedding_json = ? WHERE id = ? AND user_id = ?')
      .run(title, content, sensitivity, JSON.stringify(emb), id, userId);
    this.db.prepare('DELETE FROM pm_records_fts WHERE record_id = ?').run(id);
    this.db.prepare('INSERT INTO pm_records_fts (record_id, title, content, fact_key) VALUES (?, ?, ?, ?)').run(id, title, content, '');
    return this.getFactById(id);
  }

  forgetFact(id: string, userId = 'user-owner'): boolean {
    const res = this.db.prepare('DELETE FROM pm_records WHERE id = ? AND user_id = ?').run(id, userId);
    this.db.prepare('DELETE FROM pm_records_fts WHERE record_id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  // ---- 4. Structured Task Memory + Event History ----
  upsertTask(input: {
    id?: string;
    userId?: string;
    title: string;
    status?: StructuredTaskRecord['status'];
    nextStep?: string;
    dueDate?: string | null;
    dependencies?: string[];
    files?: string[];
    result?: string;
    eventDetail?: string;
    eventKind?: string;
  }): StructuredTaskRecord {
    const userId = input.userId || 'user-owner';
    const id = input.id || `tsk-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT * FROM pm_tasks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (existing) {
      this.db
        .prepare(
          `UPDATE pm_tasks SET title=?, status=?, next_step=?, due_date=?, dependencies_json=?, files_json=?, result=?, updated_at=?
           WHERE id = ? AND user_id = ?`,
        )
        .run(
          input.title || String(existing.title),
          input.status || String(existing.status),
          input.nextStep ?? String(existing.next_step),
          input.dueDate !== undefined ? input.dueDate : (existing.due_date ? String(existing.due_date) : null),
          JSON.stringify(input.dependencies ?? JSON.parse(String(existing.dependencies_json || '[]'))),
          JSON.stringify(input.files ?? JSON.parse(String(existing.files_json || '[]'))),
          input.result ?? String(existing.result),
          now,
          id,
          userId,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO pm_tasks (id, user_id, title, status, next_step, due_date, dependencies_json, files_json, result, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          userId,
          input.title,
          input.status || 'pending',
          input.nextStep || '',
          input.dueDate || null,
          JSON.stringify(input.dependencies || []),
          JSON.stringify(input.files || []),
          input.result || '',
          now,
          now,
        );
    }
    if (input.eventDetail) {
      this.db
        .prepare('INSERT INTO pm_task_events (id, task_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(`tev-${randomUUID().slice(0, 8)}`, id, input.eventKind || 'update', input.eventDetail, now);
    }
    return this.listTasks(userId).find((t) => t.id === id)!;
  }

  listTasks(userId = 'user-owner', status?: string): StructuredTaskRecord[] {
    const rows = (
      status
        ? this.db.prepare('SELECT * FROM pm_tasks WHERE user_id = ? AND status = ? ORDER BY updated_at DESC').all(userId, status)
        : this.db.prepare('SELECT * FROM pm_tasks WHERE user_id = ? ORDER BY updated_at DESC').all(userId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const evRows = this.db
        .prepare('SELECT * FROM pm_task_events WHERE task_id = ? ORDER BY created_at ASC LIMIT 30')
        .all(String(r.id)) as Array<Record<string, unknown>>;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        title: String(r.title),
        status: String(r.status) as StructuredTaskRecord['status'],
        nextStep: String(r.next_step || ''),
        dueDate: r.due_date ? String(r.due_date) : null,
        dependencies: JSON.parse(String(r.dependencies_json || '[]')),
        files: JSON.parse(String(r.files_json || '[]')),
        result: String(r.result || ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        events: evRows.map((e) => ({
          id: String(e.id),
          kind: String(e.kind),
          detail: String(e.detail),
          createdAt: String(e.created_at),
        })),
      };
    });
  }

  // ---- 5. Knowledge Memory (Documents with Page/Section Citations & Images with OCR/Metadata) ----
  indexDocument(input: {
    userId?: string;
    filename: string;
    summary?: string;
    aclUsers?: string[];
    sections: Array<{ pageOrSection: string; text: string }>;
  }): { docId: string; chunksIndexed: number } {
    const userId = input.userId || 'user-owner';
    const docId = `doc-${randomUUID().slice(0, 8)}`;
    const uploadedAt = new Date().toISOString();
    const acl = Array.from(new Set([userId, ...(input.aclUsers || [])]));
    let chunksIndexed = 0;

    for (const sec of input.sections) {
      const pieces = chunkText(sec.text, 460, 60);
      for (const piece of pieces) {
        const chunkId = `chk-${randomUUID().slice(0, 10)}`;
        const emb = computeLocalEmbedding(`${input.filename} ${sec.pageOrSection} ${piece}`);
        this.db
          .prepare(
            `INSERT INTO pm_doc_chunks (id, doc_id, user_id, filename, page_or_section, uploaded_at, acl_users_json, summary, content, embedding_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(chunkId, docId, userId, input.filename, sec.pageOrSection, uploadedAt, JSON.stringify(acl), input.summary || '', piece, JSON.stringify(emb));
        this.db
          .prepare('INSERT INTO pm_doc_chunks_fts (chunk_id, filename, page_or_section, content) VALUES (?, ?, ?, ?)')
          .run(chunkId, input.filename, sec.pageOrSection, piece);
        chunksIndexed++;
      }
    }
    return { docId, chunksIndexed };
  }

  deleteDocument(docId: string, userId = 'user-owner'): boolean {
    const chunks = this.db.prepare('SELECT id FROM pm_doc_chunks WHERE doc_id = ? AND user_id = ?').all(docId, userId) as Array<{ id: string }>;
    for (const c of chunks) {
      this.db.prepare('DELETE FROM pm_doc_chunks_fts WHERE chunk_id = ?').run(c.id);
    }
    const res = this.db.prepare('DELETE FROM pm_doc_chunks WHERE doc_id = ? AND user_id = ?').run(docId, userId);
    return Number(res.changes || 0) > 0;
  }

  indexImage(input: {
    userId?: string;
    filePath: string;
    caption: string;
    ocrText?: string;
    entities?: string[];
  }): KnowledgeImageRecord {
    const userId = input.userId || 'user-owner';
    const id = `img-${randomUUID().slice(0, 8)}`;
    const capturedAt = new Date().toISOString();
    const entities = input.entities || [];
    const emb = computeLocalEmbedding(`${input.caption} ${input.ocrText || ''} ${entities.join(' ')}`);
    this.db
      .prepare(
        `INSERT INTO pm_images (id, user_id, file_path, caption, ocr_text, entities_json, captured_at, embedding_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, userId, input.filePath, input.caption, input.ocrText || '', JSON.stringify(entities), capturedAt, JSON.stringify(emb));
    return {
      id,
      userId,
      filePath: input.filePath,
      caption: input.caption,
      ocrText: input.ocrText || '',
      entities,
      capturedAt,
      derivedOnly: true,
    };
  }

  // ---- 6. Separate Tool Memory Catalog (for 2,000+ plugins without bloating personal memory/prompts) ----
  upsertToolCatalogEntry(input: {
    slug: string;
    provider: string;
    description: string;
    schema?: Record<string, unknown>;
    permissions?: string[];
  }) {
    const now = new Date().toISOString();
    const emb = computeLocalEmbedding(`${input.slug} ${input.provider} ${input.description}`);
    this.db
      .prepare(
        `INSERT INTO pm_tool_catalog (slug, provider, description, schema_json, permissions_json, reliability_score, success_count, failure_count, embedding_json, updated_at)
         VALUES (?, ?, ?, ?, ?, 1.0, 0, 0, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET provider=excluded.provider, description=excluded.description, schema_json=excluded.schema_json, permissions_json=excluded.permissions_json, embedding_json=excluded.embedding_json, updated_at=excluded.updated_at`,
      )
      .run(input.slug, input.provider, input.description, JSON.stringify(input.schema || {}), JSON.stringify(input.permissions || []), JSON.stringify(emb), now);
  }

  recordToolOutcome(slug: string, ok: boolean) {
    const row = this.db.prepare('SELECT success_count, failure_count FROM pm_tool_catalog WHERE slug = ?').get(slug) as
      | { success_count: number; failure_count: number }
      | undefined;
    if (!row) return;
    const succ = Number(row.success_count || 0) + (ok ? 1 : 0);
    const fail = Number(row.failure_count || 0) + (ok ? 0 : 1);
    const score = Number(((succ + 1) / (succ + fail + 2)).toFixed(3));
    this.db
      .prepare('UPDATE pm_tool_catalog SET success_count = ?, failure_count = ?, reliability_score = ?, updated_at = ? WHERE slug = ?')
      .run(succ, fail, score, new Date().toISOString(), slug);
  }

  searchCandidateTools(query: string, limit = 6): ToolCatalogMemoryEntry[] {
    const qEmb = computeLocalEmbedding(query);
    const qLower = query.toLowerCase();
    const rows = this.db.prepare('SELECT * FROM pm_tool_catalog').all() as Array<Record<string, unknown>>;
    const scored = rows.map((r) => {
      const emb = JSON.parse(String(r.embedding_json || '[]')) as number[];
      const sim = cosineSimilarity(qEmb, emb);
      const hay = `${r.slug} ${r.provider} ${r.description}`.toLowerCase();
      const kwBoost = qLower
        .split(/\s+/)
        .filter((w) => w.length > 2)
        .reduce((acc, w) => acc + (hay.includes(w) ? 0.28 : 0), 0);
      const rel = Number(r.reliability_score ?? 1);
      return {
        score: sim * 0.65 + kwBoost + rel * 0.15,
        entry: {
          slug: String(r.slug),
          provider: String(r.provider),
          description: String(r.description),
          schemaJson: String(r.schema_json || '{}'),
          permissions: JSON.parse(String(r.permissions_json || '[]')),
          reliabilityScore: rel,
          successCount: Number(r.success_count || 0),
          failureCount: Number(r.failure_count || 0),
          updatedAt: String(r.updated_at),
        } as ToolCatalogMemoryEntry,
      };
    });
    return scored
      .filter((s) => s.score > 0.18)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.entry);
  }

  // ---- 5-Stage Deliberate Retrieval ----
  classifyScope(query: string): PracticalMemoryType[] {
    const q = query.toLowerCase();
    const scopes = new Set<PracticalMemoryType>();
    if (/(?:document|pdf|page|section|file|image|screenshot|citation|where in)/i.test(q)) scopes.add('knowledge');
    if (/(?:task|status|deadline|due|step|build|job|failed)/i.test(q)) scopes.add('task');
    if (/(?:changed|since|last month|moved|latest|version|before|history|superseded|when)/i.test(q)) scopes.add('temporal');
    if (/(?:decide|decided|decision|discussed|summary|yesterday|past chat)/i.test(q)) scopes.add('conversation');
    if (/(?:prefer|my name|i like|goal|profile|settings|language)/i.test(q)) scopes.add('user');
    if (/(?:tool|plugin|connect|send mail|github|canva|slack|notion|calendar)/i.test(q)) scopes.add('tool');
    if (scopes.size === 0) {
      scopes.add('user');
      scopes.add('conversation');
      scopes.add('temporal');
      scopes.add('knowledge');
      scopes.add('task');
    }
    return Array.from(scopes);
  }

  retrieveDeliberate(input: {
    query: string;
    userId?: string;
    limit?: number;
    includeSuperseded?: boolean;
    sinceIso?: string;
    scopes?: PracticalMemoryType[];
  }): DeliberateRetrievalResult {
    const userId = input.userId || 'user-owner';
    const limit = Math.max(1, Math.min(20, input.limit || 6));
    const scope = input.scopes && input.scopes.length ? input.scopes : this.classifyScope(input.query);
    const qEmb = computeLocalEmbedding(input.query);
    const tokens = input.query
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f\s]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1);

    const results: DeliberateRetrievalResult['items'] = [];

    // Stage 2+3: Facts (User / Conversation / Temporal)
    if (scope.some((s) => s === 'user' || s === 'conversation' || s === 'temporal')) {
      const ftsIds = new Set<string>();
      const safeFts = tokens.slice(0, 6).map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
      if (safeFts) {
        try {
          const hits = this.db.prepare('SELECT record_id FROM pm_records_fts WHERE pm_records_fts MATCH ? LIMIT 40').all(safeFts) as Array<{ record_id: string }>;
          hits.forEach((h) => ftsIds.add(String(h.record_id)));
        } catch {}
      }

      const wantHistory = Boolean(input.includeSuperseded || /(?:changed|since|history|before|previous|old)/i.test(input.query));
      const rows = this.db
        .prepare(
          `SELECT * FROM pm_records
           WHERE user_id = ? ${wantHistory ? '' : 'AND valid_to IS NULL'} ${input.sinceIso ? 'AND (valid_from >= ? OR valid_to >= ?)' : ''}`,
        )
        .all(...(input.sinceIso ? [userId, input.sinceIso, input.sinceIso] : [userId])) as Array<Record<string, unknown>>;

      for (const r of rows) {
        const rec = this.mapRecord(r);
        const emb = JSON.parse(String(r.embedding_json || '[]')) as number[];
        const vec = cosineSimilarity(qEmb, emb);
        const hay = `${rec.title} ${rec.content}`.toLowerCase();
        const exactHits = tokens.filter((t) => hay.includes(t)).length;
        const exactScore = tokens.length ? exactHits / tokens.length : 0;
        const ftsBoost = ftsIds.has(rec.id) ? 0.25 : 0;
        const activeBoost = rec.validTo === null ? 0.14 : 0;
        const score = vec * 0.45 + exactScore * 0.35 + ftsBoost + activeBoost + rec.confidence * 0.1;
        if (score > 0.22 || (wantHistory && input.sinceIso)) {
          results.push({
            id: rec.id,
            memoryType: rec.memoryType,
            title: rec.title,
            content: rec.content,
            score: Number(score.toFixed(4)),
            sourceId: rec.sourceId,
            citation: `${rec.sourceType}:${rec.sourceId} (valid ${rec.validFrom.slice(0, 10)}${rec.validTo ? ` -> ${rec.validTo.slice(0, 10)} [superseded]` : ' -> current'})`,
            validFrom: rec.validFrom,
            validTo: rec.validTo,
            confidence: rec.confidence,
            untrusted: rec.untrusted,
          });
        }
      }
    }

    // Knowledge: Documents (ACL enforced + exact page/section citations + untrusted=true)
    if (scope.includes('knowledge')) {
      const docRows = this.db.prepare('SELECT * FROM pm_doc_chunks').all() as Array<Record<string, unknown>>;
      for (const r of docRows) {
        const acl = JSON.parse(String(r.acl_users_json || '[]')) as string[];
        if (String(r.user_id) !== userId && !acl.includes(userId)) continue; // Strict permission boundary!
        const emb = JSON.parse(String(r.embedding_json || '[]')) as number[];
        const vec = cosineSimilarity(qEmb, emb);
        const hay = `${r.filename} ${r.page_or_section} ${r.content}`.toLowerCase();
        const exactScore = tokens.length ? tokens.filter((t) => hay.includes(t)).length / tokens.length : 0;
        const score = vec * 0.48 + exactScore * 0.42 + 0.08;
        if (score > 0.24) {
          results.push({
            id: String(r.id),
            memoryType: 'knowledge',
            title: `${r.filename} (${r.page_or_section})`,
            content: String(r.content),
            score: Number(score.toFixed(4)),
            sourceId: String(r.doc_id),
            citation: `Document "${r.filename}", ${r.page_or_section} (uploaded ${String(r.uploaded_at).slice(0, 10)})`,
            validFrom: String(r.uploaded_at),
            validTo: null,
            confidence: 0.9,
            untrusted: true,
          });
        }
      }

      // Knowledge: Images (derived descriptions linked back to original file_path)
      const imgRows = this.db.prepare('SELECT * FROM pm_images WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
      for (const r of imgRows) {
        const emb = JSON.parse(String(r.embedding_json || '[]')) as number[];
        const vec = cosineSimilarity(qEmb, emb);
        const hay = `${r.caption} ${r.ocr_text} ${r.entities_json}`.toLowerCase();
        const exactScore = tokens.length ? tokens.filter((t) => hay.includes(t)).length / tokens.length : 0;
        const score = vec * 0.48 + exactScore * 0.42;
        if (score > 0.24) {
          results.push({
            id: String(r.id),
            memoryType: 'knowledge',
            title: `Image: ${String(r.file_path)}`,
            content: `[Derived image description] ${String(r.caption)}${r.ocr_text ? ` | OCR: ${String(r.ocr_text)}` : ''}`,
            score: Number(score.toFixed(4)),
            sourceId: String(r.file_path),
            citation: `Image "${r.file_path}" (${String(r.captured_at).slice(0, 10)})`,
            validFrom: String(r.captured_at),
            validTo: null,
            confidence: 0.82,
            untrusted: true,
          });
        }
      }
    }

    // Tasks: structured task state
    if (scope.includes('task')) {
      const tasks = this.listTasks(userId);
      for (const t of tasks) {
        const hay = `${t.title} ${t.status} ${t.nextStep} ${t.result} ${t.events.map((e) => e.detail).join(' ')}`.toLowerCase();
        const exactScore = tokens.length ? tokens.filter((tk) => hay.includes(tk)).length / tokens.length : 0;
        const score = exactScore * 0.65 + (t.status === 'in_progress' ? 0.2 : 0.1);
        if (score > 0.22) {
          results.push({
            id: t.id,
            memoryType: 'task',
            title: `Task: ${t.title} [${t.status}]`,
            content: `Next: ${t.nextStep || 'None'} | Result: ${t.result || 'Pending'} | Files: ${t.files.join(', ') || 'None'}`,
            score: Number(score.toFixed(4)),
            sourceId: t.id,
            citation: `Task ${t.id} (updated ${t.updatedAt.slice(0, 10)})`,
            validFrom: t.createdAt,
            validTo: null,
            confidence: 0.98,
            untrusted: false,
          });
        }
      }
    }

    // Stage 4: Rerank & trim
    results.sort((a, b) => b.score - a.score);
    const candidateTools = scope.includes('tool') ? this.searchCandidateTools(input.query, 6) : [];

    return {
      scope,
      query: input.query,
      items: results.slice(0, limit),
      candidateTools,
    };
  }

  // Export all user memories cleanly (GDPR / user ownership)
  exportUserMemory(userId = 'user-owner') {
    return {
      exportedAt: new Date().toISOString(),
      userId,
      preferences: this.getPreferences(userId),
      working: this.getWorking(userId),
      facts: this.listFacts({ userId, includeSuperseded: true }),
      tasks: this.listTasks(userId),
      documents: this.db.prepare('SELECT id, doc_id, filename, page_or_section, uploaded_at, summary, content FROM pm_doc_chunks WHERE user_id = ?').all(userId),
      images: this.db.prepare('SELECT id, file_path, caption, ocr_text, entities_json, captured_at FROM pm_images WHERE user_id = ?').all(userId),
    };
  }
}
