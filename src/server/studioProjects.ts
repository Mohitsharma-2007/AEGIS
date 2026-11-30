import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Hono } from 'hono';

export type StudioKind = 'whiteboard' | 'motion' | 'sheets_docs' | 'meeting' | 'legal';
export type StudioLinkMode = 'standalone' | 'main_chat' | 'bot_chat' | 'meeting';

export interface StudioProjectRecord<T = unknown> {
  id: string;
  studio: StudioKind;
  name: string;
  workspacePath?: string;
  linkMode: StudioLinkMode;
  linkedThreadId?: string;
  linkedThreadLabel?: string;
  linkedBotId?: string;
  linkedBotName?: string;
  linkedMeetingId?: string;
  linkedMeetingLabel?: string;
  payload: T;
  createdAt: string;
  updatedAt: string;
}

export interface StudioProjectIndexEntry {
  id: string;
  studio: StudioKind;
  name: string;
  workspacePath: string;
  linkMode: StudioLinkMode;
  linkedThreadId?: string;
  linkedThreadLabel?: string;
  linkedBotId?: string;
  linkedBotName?: string;
  linkedMeetingId?: string;
  linkedMeetingLabel?: string;
  createdAt: string;
  updatedAt: string;
}

interface StudioProjectIndexFile {
  updatedAt: string;
  count: number;
  projects: StudioProjectIndexEntry[];
}

const STUDIO_KINDS: StudioKind[] = ['whiteboard', 'motion', 'sheets_docs', 'meeting', 'legal'];
const VALID_STUDIOS = new Set<StudioKind>(STUDIO_KINDS);

const PREFIX_MAP: Record<StudioKind, string> = {
  whiteboard: 'prj_wb',
  motion: 'prj_mot',
  sheets_docs: 'prj_doc',
  meeting: 'prj_mtg',
  legal: 'prj_leg',
};

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

function getRootDir(): string {
  const dir = join(process.cwd(), 'data', 'studio-projects');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function getStudioDir(studio: StudioKind): string {
  const dir = join(getRootDir(), studio);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Canonical Project -> Workspace folder hierarchy:
 * data/studio-projects/<studio>/<projectId>/
 *   ├── project.json
 *   └── workspace/
 */
export function getProjectDir(studio: StudioKind, projectId: string): string {
  const safeId = sanitizeId(projectId);
  const dir = join(getStudioDir(studio), safeId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function getProjectWorkspacePath(studio: StudioKind, projectId: string): string {
  const safeId = sanitizeId(projectId);
  const ws = join(getProjectDir(studio, safeId), 'workspace');
  if (!existsSync(ws)) mkdirSync(ws, { recursive: true });
  return ws;
}

function getProjectFilePath(studio: StudioKind, projectId: string): string {
  return join(getProjectDir(studio, projectId), 'project.json');
}

function getRelativeWorkspacePath(studio: StudioKind, projectId: string): string {
  return relative(process.cwd(), getProjectWorkspacePath(studio, projectId)).replace(/\\/g, '/');
}

function toIndexEntry(rec: StudioProjectRecord): StudioProjectIndexEntry {
  return {
    id: rec.id,
    studio: rec.studio,
    name: rec.name,
    workspacePath: rec.workspacePath || getRelativeWorkspacePath(rec.studio, rec.id),
    linkMode: rec.linkMode,
    linkedThreadId: rec.linkedThreadId || undefined,
    linkedThreadLabel: rec.linkedThreadLabel || undefined,
    linkedBotId: rec.linkedBotId || undefined,
    linkedBotName: rec.linkedBotName || undefined,
    linkedMeetingId: rec.linkedMeetingId || undefined,
    linkedMeetingLabel: rec.linkedMeetingLabel || undefined,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

function getIndexFilePath(): string {
  return join(getRootDir(), 'index.json');
}

function writeIndexEntries(entries: StudioProjectIndexEntry[]): void {
  const sorted = [...entries].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const doc: StudioProjectIndexFile = {
    updatedAt: new Date().toISOString(),
    count: sorted.length,
    projects: sorted,
  };
  writeFileSync(getIndexFilePath(), JSON.stringify(doc, null, 2), 'utf8');
}

/** Migrate any legacy flat `<studio>/<id>.json` file into `<studio>/<id>/project.json` + `workspace/`. */
function migrateLegacyFlatFile(studio: StudioKind, safeId: string): StudioProjectRecord | null {
  const legacyFile = join(getStudioDir(studio), `${safeId}.json`);
  if (!existsSync(legacyFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(legacyFile, 'utf8')) as StudioProjectRecord;
    if (!parsed || !parsed.id) return null;
    const workspacePath = getRelativeWorkspacePath(studio, safeId);
    const migrated: StudioProjectRecord = {
      ...parsed,
      studio,
      workspacePath: parsed.workspacePath || workspacePath,
    };
    writeFileSync(getProjectFilePath(studio, safeId), JSON.stringify(migrated, null, 2), 'utf8');
    unlinkSync(legacyFile);
    return migrated;
  } catch {
    return null;
  }
}

function readProjectFromDisk(studio: StudioKind, safeId: string): StudioProjectRecord | null {
  const projectFile = join(getStudioDir(studio), safeId, 'project.json');
  if (existsSync(projectFile)) {
    try {
      const parsed = JSON.parse(readFileSync(projectFile, 'utf8')) as StudioProjectRecord;
      if (!parsed || !parsed.id) return null;
      if (!parsed.workspacePath) {
        parsed.workspacePath = getRelativeWorkspacePath(studio, safeId);
      } else {
        getProjectWorkspacePath(studio, safeId);
      }
      return parsed;
    } catch {
      return null;
    }
  }
  return migrateLegacyFlatFile(studio, safeId);
}

export function rebuildProjectIndex(): StudioProjectIndexEntry[] {
  const entries: StudioProjectIndexEntry[] = [];
  for (const studio of STUDIO_KINDS) {
    const projects = listStudioProjects(studio, false);
    for (const p of projects) {
      entries.push(toIndexEntry(p));
    }
  }
  writeIndexEntries(entries);
  return entries;
}

export function readProjectIndex(studio?: StudioKind): StudioProjectIndexEntry[] {
  const indexPath = getIndexFilePath();
  let entries: StudioProjectIndexEntry[] | null = null;
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8')) as StudioProjectIndexFile;
      if (parsed && Array.isArray(parsed.projects)) entries = parsed.projects;
    } catch {
      entries = null;
    }
  }
  if (!entries) {
    entries = rebuildProjectIndex();
  }
  return studio ? entries.filter((e) => e.studio === studio) : entries;
}

function upsertProjectIndexEntry(rec: StudioProjectRecord): void {
  const entries = readProjectIndex().filter((e) => !(e.studio === rec.studio && e.id === rec.id));
  entries.push(toIndexEntry(rec));
  writeIndexEntries(entries);
}

function removeProjectIndexEntry(studio: StudioKind, projectId: string): void {
  const entries = readProjectIndex().filter((e) => !(e.studio === studio && e.id === projectId));
  writeIndexEntries(entries);
}

export function listStudioProjects(studio: StudioKind, syncIndex = true): StudioProjectRecord[] {
  const dir = getStudioDir(studio);
  const dirents = readdirSync(dir, { withFileTypes: true });
  const seen = new Set<string>();
  const items: StudioProjectRecord[] = [];

  for (const d of dirents) {
    if (d.isDirectory()) {
      const safeId = sanitizeId(d.name);
      if (!safeId || seen.has(safeId)) continue;
      const rec = readProjectFromDisk(studio, safeId);
      if (rec) {
        seen.add(safeId);
        items.push(rec);
      }
    } else if (d.isFile() && d.name.endsWith('.json')) {
      const safeId = sanitizeId(d.name.slice(0, -5));
      if (!safeId || seen.has(safeId)) continue;
      const rec = migrateLegacyFlatFile(studio, safeId);
      if (rec) {
        seen.add(safeId);
        items.push(rec);
      }
    }
  }

  const sorted = items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  if (syncIndex && sorted.length > 0 && !existsSync(getIndexFilePath())) {
    rebuildProjectIndex();
  }
  return sorted;
}

export function getStudioProject(studio: StudioKind, projectId: string): StudioProjectRecord | null {
  const safeId = sanitizeId(projectId);
  if (!safeId) return null;
  return readProjectFromDisk(studio, safeId);
}

export function saveStudioProject<T = unknown>(
  studio: StudioKind,
  input: Partial<StudioProjectRecord<T>> & { id?: string; name?: string; payload?: T },
): StudioProjectRecord<T> {
  const now = new Date().toISOString();
  const safeId = input.id
    ? sanitizeId(input.id)
    : `${PREFIX_MAP[studio]}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const existing = getStudioProject(studio, safeId) as StudioProjectRecord<T> | null;
  const workspacePath = getRelativeWorkspacePath(studio, safeId);

  const record: StudioProjectRecord<T> = {
    id: safeId,
    studio,
    name: (input.name ?? existing?.name ?? `Untitled ${studio.replace('_', ' ')}`).trim() || 'Untitled Project',
    workspacePath,
    linkMode: input.linkMode ?? existing?.linkMode ?? 'standalone',
    linkedThreadId: input.linkedThreadId !== undefined ? input.linkedThreadId : existing?.linkedThreadId,
    linkedThreadLabel: input.linkedThreadLabel !== undefined ? input.linkedThreadLabel : existing?.linkedThreadLabel,
    linkedBotId: input.linkedBotId !== undefined ? input.linkedBotId : existing?.linkedBotId,
    linkedBotName: input.linkedBotName !== undefined ? input.linkedBotName : existing?.linkedBotName,
    linkedMeetingId: input.linkedMeetingId !== undefined ? input.linkedMeetingId : existing?.linkedMeetingId,
    linkedMeetingLabel: input.linkedMeetingLabel !== undefined ? input.linkedMeetingLabel : existing?.linkedMeetingLabel,
    payload: (input.payload !== undefined ? input.payload : existing?.payload ?? null) as T,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  writeFileSync(getProjectFilePath(studio, safeId), JSON.stringify(record, null, 2), 'utf8');
  upsertProjectIndexEntry(record);
  return record;
}

export function deleteStudioProject(studio: StudioKind, projectId: string): boolean {
  const safeId = sanitizeId(projectId);
  if (!safeId) return false;
  let removed = false;
  const projectDir = join(getStudioDir(studio), safeId);
  if (existsSync(projectDir)) {
    rmSync(projectDir, { recursive: true, force: true });
    removed = true;
  }
  const legacyFile = join(getStudioDir(studio), `${safeId}.json`);
  if (existsSync(legacyFile)) {
    unlinkSync(legacyFile);
    removed = true;
  }
  if (removed) removeProjectIndexEntry(studio, safeId);
  return removed;
}

export function listProjectWorkspaceFiles(
  studio: StudioKind,
  projectId: string,
): Array<{ name: string; path: string; size: number; isDirectory: boolean; updatedAt: string }> {
  const safeId = sanitizeId(projectId);
  if (!safeId) return [];
  const ws = getProjectWorkspacePath(studio, safeId);
  const out: Array<{ name: string; path: string; size: number; isDirectory: boolean; updatedAt: string }> = [];
  for (const name of readdirSync(ws)) {
    const full = join(ws, name);
    try {
      const st = statSync(full);
      out.push({
        name,
        path: relative(process.cwd(), full).replace(/\\/g, '/'),
        size: st.size,
        isDirectory: st.isDirectory(),
        updatedAt: st.mtime.toISOString(),
      });
    } catch {}
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Projects linked to a Main Chat Thread (linkMode 'main_chat' + linkedThreadId).
 * Uses the lightweight index before loading matching project records.
 */
export function getLinkedProjectsForThread(threadId: string): StudioProjectRecord[] {
  if (!threadId) return [];
  const matches = readProjectIndex().filter((e) => e.linkMode === 'main_chat' && e.linkedThreadId === threadId);
  const out: StudioProjectRecord[] = [];
  for (const entry of matches) {
    const rec = getStudioProject(entry.studio, entry.id);
    if (rec) out.push(rec);
  }
  return out;
}

/** Projects linked to a Bot Chat (linkMode 'bot_chat' + linkedBotId). */
export function getLinkedProjectsForBot(botId: string): StudioProjectRecord[] {
  if (!botId) return [];
  const matches = readProjectIndex().filter((e) => e.linkMode === 'bot_chat' && e.linkedBotId === botId);
  const out: StudioProjectRecord[] = [];
  for (const entry of matches) {
    const rec = getStudioProject(entry.studio, entry.id);
    if (rec) out.push(rec);
  }
  return out;
}

/** Projects linked to a Meeting (linkMode 'meeting' + linkedMeetingId). */
export function getLinkedProjectsForMeeting(meetingId: string): StudioProjectRecord[] {
  if (!meetingId) return [];
  const matches = readProjectIndex().filter((e) => e.linkMode === 'meeting' && e.linkedMeetingId === meetingId);
  const out: StudioProjectRecord[] = [];
  for (const entry of matches) {
    const rec = getStudioProject(entry.studio, entry.id);
    if (rec) out.push(rec);
  }
  return out;
}

function formatProjectContextLine(r: StudioProjectRecord): string {
  const ws = r.workspacePath || getRelativeWorkspacePath(r.studio, r.id);
  const linkInfo =
    r.linkMode === 'main_chat'
      ? `Chat: ${r.linkedThreadLabel || r.linkedThreadId || 'Main Thread'}`
      : r.linkMode === 'bot_chat'
        ? `Bot: ${r.linkedBotName || r.linkedBotId || 'Bot'}`
        : r.linkMode === 'meeting'
          ? `Meeting: ${r.linkedMeetingLabel || r.linkedMeetingId || 'Meeting'}`
          : 'Standalone';
  return `[Linked Studio Project] ${r.name} (ID: ${r.id}, Workspace: ${ws}, ${linkInfo})`;
}

/** Compact LLM-visible context line for linked projects. */
export function linkedProjectContextForThread(threadId: string): string {
  const recs = getLinkedProjectsForThread(threadId);
  if (!recs.length) return '';
  return recs.map(formatProjectContextLine).join('\n');
}

export function linkedProjectContextForBot(botId: string): string {
  const recs = getLinkedProjectsForBot(botId);
  if (!recs.length) return '';
  return recs.map(formatProjectContextLine).join('\n');
}

export function registerStudioProjectRoutes(
  app: Hono,
  deps?: {
    listThreads?: () => Array<{ id: string; title: string }>;
    listBots?: () => Array<{ id: string; name: string }>;
  },
): void {
  app.get('/api/studio/link-targets', (c) => {
    const threads = deps?.listThreads ? deps.listThreads() : [];
    const bots = deps?.listBots ? deps.listBots() : [];
    const meetings = readProjectIndex('meeting').map((m) => ({ id: m.id, title: m.name }));
    return c.json({ ok: true, threads, bots, meetings });
  });

  app.get('/api/studio/projects', (c) => {
    const studioParam = c.req.query('studio') as StudioKind | undefined;
    if (studioParam && !VALID_STUDIOS.has(studioParam)) {
      return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    }
    const projects = readProjectIndex(studioParam);
    return c.json({ ok: true, count: projects.length, projects });
  });

  app.get('/api/studio/projects/:studio', (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    return c.json({ ok: true, studio, projects: listStudioProjects(studio) });
  });

  app.post('/api/studio/projects/:studio', async (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as Partial<StudioProjectRecord>;
    const project = saveStudioProject(studio, body);
    return c.json({ ok: true, project, projects: listStudioProjects(studio) });
  });

  app.get('/api/studio/projects/:studio/:projectId', (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    const project = getStudioProject(studio, c.req.param('projectId'));
    if (!project) return c.json({ ok: false, error: 'Project not found' }, 404);
    return c.json({ ok: true, project });
  });

  app.get('/api/studio/projects/:studio/:projectId/workspace', (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    const projectId = c.req.param('projectId');
    const project = getStudioProject(studio, projectId);
    if (!project) return c.json({ ok: false, error: 'Project not found' }, 404);
    const workspacePath = project.workspacePath || getRelativeWorkspacePath(studio, project.id);
    const files = listProjectWorkspaceFiles(studio, project.id);
    return c.json({ ok: true, projectId: project.id, studio, workspacePath, files });
  });

  app.put('/api/studio/projects/:studio/:projectId', async (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    const body = (await c.req.json().catch(() => ({}))) as Partial<StudioProjectRecord>;
    const project = saveStudioProject(studio, { ...body, id: c.req.param('projectId') });
    return c.json({ ok: true, project });
  });

  app.delete('/api/studio/projects/:studio/:projectId', (c) => {
    const studio = c.req.param('studio') as StudioKind;
    if (!VALID_STUDIOS.has(studio)) return c.json({ ok: false, error: 'Invalid studio kind' }, 400);
    const ok = deleteStudioProject(studio, c.req.param('projectId'));
    return c.json({ ok, projects: listStudioProjects(studio) });
  });
}
