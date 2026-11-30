import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import os from 'node:os';
import type { DroppedFileRecord, SessionBridgeRecord, VaultSecretRecord } from '../shared/types.js';
import type { AgesMemoryDB } from './memory.js';

const TEXT_LIKE_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.jsonl', '.csv', '.tsv', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.html', '.htm', '.css', '.scss', '.xml', '.svg', '.yml', '.yaml', '.toml', '.ini', '.env', '.tex',
  '.bib', '.sql', '.sh', '.ps1', '.bat', '.cmd', '.log', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.hpp', '.rtf',
]);

function extractZipXmlText(buf: Buffer): string {
  const texts: string[] = [];
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (compSize === 0 || dataStart + compSize > buf.length) {
      offset = dataStart + Math.max(0, compSize);
      continue;
    }
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);
    if (/\.(xml|txt|rels)$/i.test(name) && /(document|slide|sharedStrings|sheet|notes|content)/i.test(name)) {
      try {
        const plain = method === 8 ? inflateRawSync(rawSlice).toString('utf8') : rawSlice.toString('utf8');
        const cleaned = plain
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleaned.length > 4) texts.push(cleaned);
      } catch {}
    }
    offset = dataStart + compSize;
  }
  return texts.join('\n').trim();
}

function extractPdfText(buf: Buffer): string {
  const latin = buf.toString('latin1');
  const pieces: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin)) !== null && pieces.length < 80) {
    const raw = Buffer.from(match[1], 'latin1');
    let decoded = '';
    try {
      decoded = inflateSync(raw).toString('latin1');
    } catch {
      decoded = match[1];
    }
    const litMatches = decoded.match(/\(([^()\\]{2,200})\)\s*Tj|\[\s*([^\]]{2,400})\s*\]\s*TJ/g);
    if (litMatches) {
      for (const lm of litMatches) {
        const inner = lm.replace(/\)\s*Tj$|\]\s*TJ$/g, '').replace(/[()\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
        if (inner.length > 1) pieces.push(inner);
      }
    }
  }
  if (pieces.length === 0) {
    const fallback = latin.match(/\(([\x20-\x7e]{4,180})\)/g);
    if (fallback) {
      for (const f of fallback.slice(0, 120)) {
        pieces.push(f.slice(1, -1));
      }
    }
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

function extractDocumentText(buf: Buffer, ext: string, fallbackText?: string): string {
  if (TEXT_LIKE_EXTS.has(ext)) {
    return buf.toString('utf8').replace(/\u0000/g, '').trim();
  }
  if (ext === '.docx' || ext === '.pptx' || ext === '.xlsx' || ext === '.odt') {
    const extracted = extractZipXmlText(buf);
    if (extracted) return extracted;
  }
  if (ext === '.pdf') {
    const extracted = extractPdfText(buf);
    if (extracted) return extracted;
  }
  return (fallbackText || '').trim();
}

function chunkTextForEmbedding(text: string, chunkSize = 1000, overlap = 160, maxChunks = 16): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < maxChunks) {
    const end = Math.min(clean.length, start + chunkSize);
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

interface RawVaultEntry {
  id: string;
  label: string;
  service: string;
  username: string;
  secret: string;
  notes?: string;
  updatedAt: string;
}

interface RawSessionBridge {
  id: string;
  provider: 'gemini-web' | 'chatgpt-web' | 'cloudflare-mcp' | 'custom';
  label: string;
  sessionId: string;
  endpointUrl?: string;
  connected: boolean;
  updatedAt: string;
}

interface VaultPayload {
  secrets: RawVaultEntry[];
  sessions: RawSessionBridge[];
}

function deriveLocalKey(): Buffer {
  const seed = `ages-local-vault::${os.hostname()}::${os.userInfo().username}::v1`;
  return createHash('sha256').update(seed).digest();
}

function maskSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 6) return '••••••';
  return `${val.slice(0, 3)}••••${val.slice(-3)}`;
}

export class AgesVaultAndFilesManager {
  private readonly dataDir: string;
  private readonly filesDir: string;
  private readonly filesIndexPath: string;
  private readonly vaultPath: string;
  private readonly mailDir: string;
  private filesIndex: DroppedFileRecord[] = [];
  private watcherClosed = false;

  constructor(private readonly db: AgesMemoryDB, baseDataDir = join(process.cwd(), 'data')) {
    this.dataDir = baseDataDir;
    this.filesDir = join(baseDataDir, 'files');
    this.filesIndexPath = join(baseDataDir, 'files-index.json');
    this.vaultPath = join(baseDataDir, 'vault.enc.json');
    this.mailDir = join(baseDataDir, 'subagents', 'mail');

    mkdirSync(this.filesDir, { recursive: true });
    mkdirSync(this.mailDir, { recursive: true });
    this.loadFilesIndex();
    this.startMailDirectoryWatcher();
  }

  // --- 1. Deduplicated File Drop Store + RAG Indexing ---
  private loadFilesIndex() {
    try {
      if (existsSync(this.filesIndexPath)) {
        this.filesIndex = JSON.parse(readFileSync(this.filesIndexPath, 'utf8')) as DroppedFileRecord[];
      }
    } catch {
      this.filesIndex = [];
    }
  }

  private saveFilesIndex() {
    writeFileSync(this.filesIndexPath, JSON.stringify(this.filesIndex, null, 2), 'utf8');
  }

  listFiles(): DroppedFileRecord[] {
    return [...this.filesIndex].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  ingestFile(input: {
    name: string;
    originalPath?: string;
    mime?: string;
    contentBase64?: string;
    textContent?: string;
    source?: 'notch' | 'workspace' | 'agent';
    indexRag?: boolean;
  }): DroppedFileRecord {
    const safeName = basename(input.name || `file-${Date.now()}.txt`).replace(/[<>:"/\\|?*]+/g, '_');
    let buf: Buffer;
    if (input.contentBase64) {
      buf = Buffer.from(input.contentBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
    } else if (input.originalPath && existsSync(input.originalPath)) {
      buf = readFileSync(input.originalPath);
    } else {
      buf = Buffer.from(input.textContent || '', 'utf8');
    }

    const sha256 = createHash('sha256').update(buf).digest('hex');
    const existing = this.filesIndex.find((f) => f.sha256 === sha256);

    const ext = extname(safeName).toLowerCase();
    const extractedFull = extractDocumentText(buf, ext, input.textContent);
    const textPreview = extractedFull
      ? extractedFull.slice(0, 2400)
      : `[Binary ${ext || 'file'} · ${Math.max(1, Math.round(buf.length / 1024))} KB]`;

    const storedPath = existing ? existing.storedPath : join(this.filesDir, `${sha256.slice(0, 10)}_${safeName}`);
    if (!existing) {
      writeFileSync(storedPath, buf);
    }

    const record: DroppedFileRecord = {
      id: `file_${randomUUID().slice(0, 10)}`,
      name: safeName,
      originalPath: input.originalPath || safeName,
      storedPath,
      size: buf.length,
      mime: input.mime || 'application/octet-stream',
      sha256,
      isDuplicate: Boolean(existing),
      source: input.source || 'workspace',
      ragIndexed: false,
      textPreview,
      createdAt: new Date().toISOString(),
    };

    const settings = this.db.getSettings();
    const shouldIndex = input.indexRag ?? (settings.ragEnabled !== false);
    if (shouldIndex) {
      const chunks = chunkTextForEmbedding(extractedFull || textPreview, 1000, 160, 16);
      const totalChunks = Math.max(1, chunks.length);
      chunks.forEach((chunk, ci) => {
        this.db.addMemory({
          title: totalChunks > 1 ? `File: ${safeName} (${ci + 1}/${totalChunks})` : `File: ${safeName}`,
          content: `Path: ${record.originalPath}\nStored: ${record.storedPath}\nSHA-256: ${sha256.slice(0, 12)}\nChunk ${ci + 1}/${totalChunks}:\n${chunk}`,
          tier: 'long',
          category: 'project',
          source: `file-drop:${record.source}`,
          pinned: false,
          tags: ['file', 'rag-chunk', record.source, ext.replace('.', '') || 'doc'],
        });
      });
      record.ragIndexed = chunks.length > 0;
    }

    this.filesIndex.unshift(record);
    this.filesIndex = this.filesIndex.slice(0, 200);
    this.saveFilesIndex();
    return record;
  }

  reembedAllFiles(): { filesProcessed: number; chunksIndexed: number } {
    let filesProcessed = 0;
    let chunksIndexed = 0;
    for (const rec of this.filesIndex) {
      if (!existsSync(rec.storedPath)) continue;
      try {
        const buf = readFileSync(rec.storedPath);
        const ext = extname(rec.name).toLowerCase();
        const extracted = extractDocumentText(buf, ext, rec.textPreview);
        const chunks = chunkTextForEmbedding(extracted || rec.textPreview, 1000, 160, 16);
        chunks.forEach((chunk, ci) => {
          this.db.addMemory({
            title: chunks.length > 1 ? `File: ${rec.name} (${ci + 1}/${chunks.length})` : `File: ${rec.name}`,
            content: `Path: ${rec.originalPath}\nStored: ${rec.storedPath}\nSHA-256: ${rec.sha256.slice(0, 12)}\nChunk ${ci + 1}/${chunks.length}:\n${chunk}`,
            tier: 'long',
            category: 'project',
            source: `file-drop:${rec.source}`,
            pinned: false,
            tags: ['file', 'rag-chunk', rec.source, ext.replace('.', '') || 'doc'],
          });
          chunksIndexed++;
        });
        rec.ragIndexed = chunks.length > 0;
        if (extracted) rec.textPreview = extracted.slice(0, 2400);
        filesProcessed++;
      } catch {}
    }
    this.saveFilesIndex();
    return { filesProcessed, chunksIndexed };
  }

  // --- 1B. Encrypted .aegis.enc Workspace File Format (AES-256-GCM) ---
  writeEncryptedAegisFile(name: string, payload: unknown): { fileName: string; path: string; size: number } {
    const encDir = join(this.dataDir, 'encrypted');
    mkdirSync(encDir, { recursive: true });
    const safe = basename(name || `snapshot-${Date.now()}`).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/\.aegis\.enc$/i, '');
    const fileName = `${safe}.aegis.enc`;
    const fullPath = join(encDir, fileName);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveLocalKey(), iv);
    const body = JSON.stringify({ magic: 'AEGIS_ENC_V1', savedAt: new Date().toISOString(), payload });
    const enc = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope = JSON.stringify({ format: 'aegis.enc', v: 1, alg: 'aes-256-gcm', iv: iv.toString('hex'), tag: tag.toString('hex'), data: enc.toString('hex') });
    writeFileSync(fullPath, envelope, 'utf8');
    return { fileName, path: fullPath, size: Buffer.byteLength(envelope, 'utf8') };
  }

  readEncryptedAegisFile<T = unknown>(fileName: string): { ok: boolean; savedAt?: string; payload?: T; error?: string } {
    const encDir = join(this.dataDir, 'encrypted');
    const safe = basename(fileName);
    const fullPath = join(encDir, safe.endsWith('.aegis.enc') ? safe : `${safe}.aegis.enc`);
    if (!existsSync(fullPath)) return { ok: false, error: 'Encrypted file not found' };
    try {
      const raw = JSON.parse(readFileSync(fullPath, 'utf8')) as { iv: string; tag: string; data: string };
      const decipher = createDecipheriv('aes-256-gcm', deriveLocalKey(), Buffer.from(raw.iv, 'hex'));
      decipher.setAuthTag(Buffer.from(raw.tag, 'hex'));
      const plain = Buffer.concat([decipher.update(Buffer.from(raw.data, 'hex')), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain) as { savedAt?: string; payload?: T };
      return { ok: true, savedAt: parsed.savedAt, payload: parsed.payload };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Decryption failed' };
    }
  }

  listEncryptedAegisFiles(): Array<{ name: string; path: string; size: number; modifiedAt: string }> {
    const encDir = join(this.dataDir, 'encrypted');
    if (!existsSync(encDir)) return [];
    return readdirSync(encDir)
      .filter((f) => f.endsWith('.aegis.enc'))
      .map((name) => {
        const p = join(encDir, name);
        const st = statSync(p);
        return { name, path: p, size: st.size, modifiedAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  deleteFile(id: string): boolean {
    const idx = this.filesIndex.findIndex((f) => f.id === id);
    if (idx < 0) return false;
    const [removed] = this.filesIndex.splice(idx, 1);
    const stillReferenced = this.filesIndex.some((f) => f.storedPath === removed.storedPath);
    if (!stillReferenced && existsSync(removed.storedPath)) {
      try {
        unlinkSync(removed.storedPath);
      } catch {}
    }
    this.saveFilesIndex();
    return true;
  }

  // --- 2. Encrypted Local Credential Vault & Session Bridge ---
  private readVault(): VaultPayload {
    if (!existsSync(this.vaultPath)) return { secrets: [], sessions: [] };
    try {
      const raw = JSON.parse(readFileSync(this.vaultPath, 'utf8')) as { iv: string; tag: string; data: string };
      const decipher = createDecipheriv('aes-256-gcm', deriveLocalKey(), Buffer.from(raw.iv, 'hex'));
      decipher.setAuthTag(Buffer.from(raw.tag, 'hex'));
      const plain = Buffer.concat([decipher.update(Buffer.from(raw.data, 'hex')), decipher.final()]).toString('utf8');
      return JSON.parse(plain) as VaultPayload;
    } catch {
      return { secrets: [], sessions: [] };
    }
  }

  private writeVault(payload: VaultPayload) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveLocalKey(), iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    writeFileSync(
      this.vaultPath,
      JSON.stringify({ iv: iv.toString('hex'), tag: tag.toString('hex'), data: enc.toString('hex') }, null, 2),
      'utf8',
    );
  }

  listSecrets(): VaultSecretRecord[] {
    return this.readVault().secrets.map((s) => ({
      id: s.id,
      label: s.label,
      service: s.service,
      username: s.username,
      secretMasked: maskSecret(s.secret),
      notes: s.notes,
      updatedAt: s.updatedAt,
    }));
  }

  saveSecret(input: { id?: string; label: string; service: string; username: string; secret: string; notes?: string }): VaultSecretRecord {
    const vault = this.readVault();
    const id = input.id || `sec_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const idx = vault.secrets.findIndex((s) => s.id === id);
    const entry: RawVaultEntry = {
      id,
      label: input.label.trim(),
      service: input.service.trim(),
      username: input.username.trim(),
      secret: input.secret,
      notes: input.notes?.trim() || '',
      updatedAt: now,
    };
    if (idx >= 0) vault.secrets[idx] = entry;
    else vault.secrets.unshift(entry);
    this.writeVault(vault);
    return {
      id: entry.id,
      label: entry.label,
      service: entry.service,
      username: entry.username,
      secretMasked: maskSecret(entry.secret),
      notes: entry.notes,
      updatedAt: entry.updatedAt,
    };
  }

  deleteSecret(id: string): boolean {
    const vault = this.readVault();
    const before = vault.secrets.length;
    vault.secrets = vault.secrets.filter((s) => s.id !== id);
    if (vault.secrets.length !== before) {
      this.writeVault(vault);
      return true;
    }
    return false;
  }

  listSessionBridges(): SessionBridgeRecord[] {
    return this.readVault().sessions.map((s) => ({
      id: s.id,
      provider: s.provider,
      label: s.label,
      sessionIdMasked: maskSecret(s.sessionId),
      endpointUrl: s.endpointUrl,
      connected: s.connected,
      updatedAt: s.updatedAt,
    }));
  }

  saveSessionBridge(input: {
    provider: 'gemini-web' | 'chatgpt-web' | 'cloudflare-mcp' | 'custom';
    label: string;
    sessionId: string;
    endpointUrl?: string;
  }): SessionBridgeRecord {
    const vault = this.readVault();
    const now = new Date().toISOString();
    const existingIdx = vault.sessions.findIndex((s) => s.provider === input.provider && s.label === input.label);
    const entry: RawSessionBridge = {
      id: existingIdx >= 0 ? vault.sessions[existingIdx].id : `sess_${randomUUID().slice(0, 8)}`,
      provider: input.provider,
      label: input.label.trim(),
      sessionId: input.sessionId.trim(),
      endpointUrl: input.endpointUrl?.trim() || '',
      connected: Boolean(input.sessionId.trim()),
      updatedAt: now,
    };
    if (existingIdx >= 0) vault.sessions[existingIdx] = entry;
    else vault.sessions.unshift(entry);
    this.writeVault(vault);
    return {
      id: entry.id,
      provider: entry.provider,
      label: entry.label,
      sessionIdMasked: maskSecret(entry.sessionId),
      endpointUrl: entry.endpointUrl,
      connected: entry.connected,
      updatedAt: entry.updatedAt,
    };
  }

  // --- 3. Local Orchestrator <-> Subagent Markdown Mail Protocol (with CC/BCC/Reply + File Watch) ---
  writeAgentMailMarkdown(input: {
    fromAgent: string;
    toAgent: string;
    cc?: string[];
    bcc?: string[];
    replyToId?: string | null;
    subject: string;
    body: string;
  }): { mailId: string; markdownPath: string } {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const safeFrom = input.fromAgent.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeTo = input.toAgent.replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${ts}_${safeFrom}_to_${safeTo}.md`;
    const fullPath = join(this.mailDir, fileName);

    const md = [
      '---',
      `from: ${input.fromAgent}`,
      `to: ${input.toAgent}`,
      `cc: ${(input.cc || []).join(', ')}`,
      `bcc: ${(input.bcc || []).join(', ')}`,
      `reply_to: ${input.replyToId || ''}`,
      `subject: ${input.subject.replace(/\r?\n/g, ' ')}`,
      `timestamp: ${new Date().toISOString()}`,
      '---',
      '',
      input.body,
      '',
    ].join('\n');

    writeFileSync(fullPath, md, 'utf8');

    const dbMsg = this.db.sendAgentMail(
      input.fromAgent,
      input.toAgent,
      input.subject,
      `${input.cc?.length ? `[CC: ${input.cc.join(', ')}]\n` : ''}${input.replyToId ? `[Reply-To: ${input.replyToId}]\n` : ''}${input.body}\n\n_Handoff file: ${fullPath}_`,
    );

    // Also deliver copies to CC/BCC recipients locally so subagents can read their inbox
    for (const recipient of [...(input.cc || []), ...(input.bcc || [])]) {
      const r = recipient.trim();
      if (!r || r === input.toAgent) continue;
      this.db.sendAgentMail(input.fromAgent, r, `[CC] ${input.subject}`, `${input.body}\n\n_Handoff file: ${fullPath}_`);
    }

    return { mailId: dbMsg.id, markdownPath: fullPath };
  }

  listMailMarkdownFiles(): Array<{ name: string; path: string; size: number; modifiedAt: string }> {
    if (!existsSync(this.mailDir)) return [];
    return readdirSync(this.mailDir)
      .filter((f) => f.endsWith('.md'))
      .map((name) => {
        const full = join(this.mailDir, name);
        const st = statSync(full);
        return { name, path: full, size: st.size, modifiedAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      .slice(0, 60);
  }

  private startMailDirectoryWatcher() {
    try {
      const watcher = watch(this.mailDir, (_eventType, filename) => {
        if (this.watcherClosed || !filename || !filename.endsWith('.md')) return;
        const full = join(this.mailDir, filename);
        if (!existsSync(full)) return;
        try {
          const text = readFileSync(full, 'utf8');
          const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
          if (!fmMatch) return;
          const headers: Record<string, string> = {};
          for (const line of fmMatch[1].split(/\r?\n/)) {
            const idx = line.indexOf(':');
            if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
          }
          const alreadyLogged = this.db.listAgentMail().some((m) => m.body.includes(full));
          if (!alreadyLogged && headers.from && headers.to) {
            this.db.sendAgentMail(
              headers.from,
              headers.to,
              headers.subject || filename,
              `${fmMatch[2].trim()}\n\n_Auto-ingested from: ${full}_`,
            );
          }
        } catch {
          // Ignore partial writes
        }
      });
      watcher.on('error', () => {});
    } catch {
      // Ignore watcher errors on restricted FS
    }
  }
}
