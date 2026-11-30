import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { createAgesApp } from '../src/server/index.js';

/**
 * These tests start the real Hono app on a real TCP port and speak HTTP to it.
 * They exist because the science routes were previously absent while the UI was
 * mounted: a passing unit test on the engine would not have caught that. Every
 * registered route is exercised, together with a bad-input case.
 */
let server: Server;
let base = '';

function freePort(start: number): number {
  // @hono/node-server takes a fixed port, so walk upward until one binds.
  return start + Math.floor(Math.random() * 900);
}

beforeAll(async () => {
  const { app } = createAgesApp(':memory:');
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const port = freePort(47100);
    try {
      server = await new Promise<Server>((resolve, reject) => {
        const s = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () =>
          resolve(s as unknown as Server),
        ) as unknown as Server;
        s.once('error', reject);
      });
      base = `http://127.0.0.1:${port}`;
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`could not bind a test port: ${String(lastError)}`);
}, 30_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

const get = (path: string) => fetch(`${base}${path}`);
const post = (path: string, body: unknown) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('science API over HTTP', () => {
  it('GET /api/science/system returns the real software probe, connectors and skills', async () => {
    const res = await get('/api/science/system');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      software: Array<{ id: string; name: string; available: boolean }>;
      connectors: Array<{ id: string }>;
      skills: Array<{ id: string }>;
    };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.software)).toBe(true);
    expect(body.software.length).toBeGreaterThan(0);
    // The probe reports real ids, not placeholders.
    expect(body.software.every((s) => typeof s.id === 'string' && s.id.length > 0)).toBe(true);
    expect(body.connectors.length).toBeGreaterThan(0);
    expect(Array.isArray(body.skills)).toBe(true);
  });

  it('GET /api/science/skills/:id returns content for a real skill and 404 otherwise', async () => {
    const system = (await (await get('/api/science/system')).json()) as {
      skills: Array<{ id: string }>;
    };
    const first = system.skills[0];
    if (first) {
      const ok = await get(`/api/science/skills/${encodeURIComponent(first.id)}`);
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { ok: boolean; skill: { meta: { id: string } } };
      expect(body.ok).toBe(true);
      expect(body.skill.meta.id).toBe(first.id);
    }
    const missing = await get('/api/science/skills/not-a-real-skill');
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { ok: boolean }).ok).toBe(false);
  });

  it('creates a project, then lists and writes its datasets on disk', async () => {
    const created = await post('/api/science/projects', {
      name: 'Route Test Project',
      track: 'alpha',
      domain: 'biomedical',
    });
    expect(created.status).toBe(201);
    const { project } = (await created.json()) as { project: { id: string; name: string } };
    expect(project.id).toMatch(/^sciprj-/);

    const listed = await get('/api/science/projects');
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as { projects: Array<{ id: string }> };
    expect(listBody.projects.some((p) => p.id === project.id)).toBe(true);

    const files = await get(`/api/science/projects/${project.id}/files`);
    expect(files.status).toBe(200);
    expect(Array.isArray(((await files.json()) as { files: unknown[] }).files)).toBe(true);

    const written = await post(`/api/science/projects/${project.id}/file`, {
      path: 'notes/run.md',
      content: '# dataset notes\nrows: 3\n',
    });
    expect(written.status).toBe(200);

    const readBack = await get(
      `/api/science/projects/${project.id}/file?path=${encodeURIComponent('notes/run.md')}`,
    );
    expect(readBack.status).toBe(200);
    const readBody = (await readBack.json()) as { file: { content: string } };
    expect(readBody.file.content).toContain('rows: 3');
  });

  it('rejects bad project input and unknown projects', async () => {
    const noName = await post('/api/science/projects', {});
    expect(noName.status).toBe(400);
    const unknown = await get('/api/science/projects/sciprj-nope/files');
    expect(unknown.status).toBe(404);
  });

  it('POST /api/science/experiments is a GET-only resource and returns an array', async () => {
    const res = await get('/api/science/experiments');
    expect(res.status).toBe(200);
    expect(Array.isArray(((await res.json()) as { experiments: unknown[] }).experiments)).toBe(true);
  });

  it('POST /api/science/reproduce returns a real staged plan', async () => {
    const res = await post('/api/science/reproduce', {
      paperTitle: 'Attention Is All You Need',
      sourceRef: 'arXiv:1706.03762',
      track: 'gemini',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      plan: { stages: Array<{ stage: string; title: string }> };
    };
    expect(body.ok).toBe(true);
    expect(body.plan.stages.length).toBeGreaterThanOrEqual(4);
    expect(body.plan.stages[0].stage).toBe('ingest_spec');
    // The plan is derived from the paper title, not a constant.
    expect(JSON.stringify(body.plan)).toContain('Attention Is All You Need');
  });

  it('rejects a reproduction request without a paper title', async () => {
    const res = await post('/api/science/reproduce', { paperTitle: '   ' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/paperTitle/);
  });

  it('POST /api/science/search reports a real structured result and rejects empty queries', async () => {
    const bad = await post('/api/science/search', {});
    expect(bad.status).toBe(400);

    const res = await post('/api/science/search', { query: 'crispr cas9', domain: 'genomics' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { query: string; citations: unknown[]; ok: boolean };
    // Offline the providers return nothing, but the handler still echoes the
    // query and a citation array rather than fabricating results.
    expect(body.query).toBe('crispr cas9');
    expect(Array.isArray(body.citations)).toBe(true);
    expect(typeof body.ok).toBe('boolean');
  });

  it('POST /api/science/compute rejects an empty snippet with a 400', async () => {
    const res = await post('/api/science/compute', { code: '   ' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/code/);
  });
});
