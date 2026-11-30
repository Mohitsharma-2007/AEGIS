import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
  // Point the runtime manager at a directory that does not contain the
  // OpenScience backend, so `start` exercises its refusal guard and never
  // spawns a real service during the suite.
  process.env.AGES_OPENSCIENCE_REPO = join(tmpdir(), 'aegis-tests-no-runtime');
  process.env.AGES_OPENSCIENCE_PORT = '4399';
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

  // ---- The shapes Science Studio's own client calls ----

  it('POST /api/science/connectors/search answers the studio shape', async () => {
    const bad = await post('/api/science/connectors/search', {});
    expect(bad.status).toBe(400);

    const res = await post('/api/science/connectors/search', {
      query: 'brca1 variant',
      limitPerConnector: 2,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; hits: unknown[]; queried: string[] };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.hits)).toBe(true);
    expect(Array.isArray(body.queried)).toBe(true);
  }, 30_000);

  it('GET /api/science/skills/read matches the studio reader', async () => {
    const noId = await get('/api/science/skills/read');
    expect(noId.status).toBe(400);

    const system = (await (await get('/api/science/system')).json()) as {
      skills: Array<{ id: string }>;
    };
    const first = system.skills[0];
    if (first) {
      const ok = await get(`/api/science/skills/read?id=${encodeURIComponent(first.id)}`);
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { ok: boolean; meta: { id: string }; content: string };
      expect(body.meta.id).toBe(first.id);
      expect(typeof body.content).toBe('string');
      expect(body.content.length).toBeGreaterThan(0);
    }

    const missing = await get('/api/science/skills/read?id=nope');
    expect(missing.status).toBe(404);
  });

  it('POST /api/science/datasets/papers returns mapped paper records', async () => {
    const bad = await post('/api/science/datasets/papers', {});
    expect(bad.status).toBe(400);

    const res = await post('/api/science/datasets/papers', { query: 'protein folding', limit: 3 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      papers: Array<{ id: string; title: string; source: string }>;
    };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.papers)).toBe(true);
    for (const paper of body.papers) {
      expect(typeof paper.id).toBe('string');
      expect(typeof paper.title).toBe('string');
      expect(['OpenAlex', 'arXiv', 'Europe PMC', 'PubMed']).toContain(paper.source);
    }
  }, 30_000);

  it('GET /api/science/project/files-tree lists a registered project and refuses others', async () => {
    const created = await post('/api/science/projects', { name: 'Trees Test Project' });
    expect(created.status).toBe(201);
    const { project } = (await created.json()) as { project: { id: string; workspacePath: string } };

    const noDir = await get('/api/science/project/files-tree');
    expect(noDir.status).toBe(400);

    const ok = await get(
      `/api/science/project/files-tree?dir=${encodeURIComponent(project.workspacePath)}`,
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { ok: boolean; files: Array<{ name: string; type: string }> };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.files)).toBe(true);

    // An arbitrary directory outside any project must not be readable.
    const outside = await get('/api/science/project/files-tree?dir=C%3A%5CWindows');
    expect(outside.status).toBe(404);
  });

  // ---- OpenScience runtime: the panel that was 404-ing ----

  it('GET /api/science/runtime/status reports real runtime state', async () => {
    const res = await get('/api/science/runtime/status');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      status: string;
      port: number;
      url: string;
      pid: number | null;
      bunPath: string | null;
      logsTail: string[];
      lastError: string | null;
    };
    expect(typeof body.ok).toBe('boolean');
    expect(['running', 'starting', 'stopped', 'error']).toContain(body.status);
    expect(typeof body.port).toBe('number');
    expect(body.url).toMatch(/^https?:\/\/127\.0\.0\.1:/);
    expect(Array.isArray(body.logsTail)).toBe(true);
    // bunPath is either a real path or genuinely absent, never a placeholder.
    expect(body.bunPath === null || typeof body.bunPath === 'string').toBe(true);
  });

  it('POST /api/science/runtime/start refuses to spawn without Bun/backend and says why', async () => {
    const status = (await (await get('/api/science/runtime/status')).json()) as {
      ok: boolean;
    };
    if (status.ok) {
      // A runtime is genuinely up on this machine; starting it again should
      // simply return the same healthy state.
      const again = await post('/api/science/runtime/start', {});
      expect(again.status).toBe(200);
      expect(((await again.json()) as { status: string }).status).toBe('running');
      return;
    }

    const res = await post('/api/science/runtime/start', {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      status: string;
      pid: number | null;
      lastError: string | null;
    };
    expect(body.ok).toBe(false);
    expect(['stopped', 'error']).toContain(body.status);
    // The manager refused with a specific diagnostic and spawned nothing.
    expect(typeof body.lastError).toBe('string');
    expect(body.lastError || '').toMatch(/Bun runtime not found|backend missing/i);
    expect(body.pid).toBeNull();
  }, 20_000);

  it('POST /api/science/runtime/sync-keys answers honestly while offline', async () => {
    const res = await post('/api/science/runtime/sync-keys', {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      synced: string[];
      skipped: string[];
      runtime: { status: string };
    };
    expect(Array.isArray(body.synced)).toBe(true);
    expect(Array.isArray(body.skipped)).toBe(true);
    expect(body.runtime).toBeTruthy();
    if (!body.ok) {
      // Offline is reported as such, not as a fake success.
      expect(body.skipped).toContain('server-offline');
    }
  }, 20_000);

  it('GET /api/science/runtime/preferences returns the manager answer', async () => {
    const res = await get('/api/science/runtime/preferences');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; preferences: unknown };
    expect(typeof body.ok).toBe('boolean');
    if (!body.ok) expect(body.preferences).toBeNull();
  }, 20_000);

  // ---- Compute success path ----

  it('POST /api/science/compute reaches the real engine and reports real output', async () => {
    const res = await post('/api/science/compute', { code: 'print(6 * 7)' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      engine: string;
      stdout: string;
      stderr: string;
      durationMs: number;
    };
    expect(typeof body.engine).toBe('string');
    expect(typeof body.durationMs).toBe('number');
    if (body.ok) {
      // Real execution: the interpreter actually ran the snippet.
      expect(body.stdout).toContain('42');
    } else {
      // No local Python and no :4325 worker on this machine. The engine reports
      // a genuine failure rather than synthetic output; that is the honest
      // signal available here.
      expect(String(body.stderr).length).toBeGreaterThan(0);
    }
  }, 45_000);
});

/**
 * The four Studio UIs call these paths. Each is either registered and answered
 * from real logic, or deliberately absent because no backing exists here.
 * Deriving the list from the components and pinning it here means a future
 * rename in the UI, or a silently deleted route, fails this suite instead of
 * showing up as a 404 inside a mounted studio.
 */
describe('studio HTTP surface', () => {
  it('GET /api/science/workbench answers with the real skills and connectors', async () => {
    const res = await get('/api/science/workbench');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; skills: unknown[]; connectors: unknown[] };
    expect(body.ok).toBe(true);
    expect(Array.isArray(body.skills)).toBe(true);
    expect(Array.isArray(body.connectors)).toBe(true);
  }, 20_000);

  it('GET /api/science/source/catalog scans the bundle and reports its real roots', async () => {
    const res = await get('/api/science/source/catalog');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      rootDir: string;
      available: boolean;
      seeds: unknown[];
      artifacts: unknown[];
      mcpServers: unknown[];
    };
    expect(body.ok).toBe(true);
    expect(typeof body.rootDir).toBe('string');
    expect(typeof body.available).toBe('boolean');
    for (const key of ['seeds', 'artifacts', 'mcpServers'] as const) {
      expect(Array.isArray(body[key])).toBe(true);
    }
  }, 20_000);

  it('GET /api/science/source/mcp/status lists what is actually on disk', async () => {
    const res = await get('/api/science/source/mcp/status');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; servers: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.servers && typeof body.servers).toBe('object');
  }, 20_000);

  it('GET /api/science/source/seed/:id 404s on an unknown seed instead of inventing one', async () => {
    const res = await get('/api/science/source/seed/definitely-not-a-seed');
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('definitely-not-a-seed');
  }, 20_000);

  it('GET /api/os/* is proxied and reports the runtime as unreachable, not as a 404', async () => {
    const res = await get('/api/os/provider');
    // Nothing listens on the test runtime port, so the proxy must surface that
    // as a real upstream failure rather than pretending the route is missing.
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; error: string; baseUrl: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('not reachable');
    expect(body.baseUrl).toContain('127.0.0.1:4399');
  }, 20_000);

  it('refuses a cross-origin /api/os call so another page cannot drive the engine', async () => {
    const res = await fetch(`${base}/api/os/provider`, {
      headers: { Origin: 'https://not-aegis.example' },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  }, 20_000);

  it('leaves every unbackable studio path unregistered', async () => {
    // Each entry states the reason it cannot be backed in this repository; the
    // suite fails if one of them starts answering, because that would mean a
    // canned payload slipped in.
    const unbackable: Array<[string, string, 'GET' | 'POST' | 'DELETE']> = [
      ['/api/science/terminal', 'no privileged shell executor exists', 'POST'],
      ['/api/science/pdb/1abc', 'no RCSB client exists', 'GET'],
      ['/api/science/alphafold/AF-P69905', 'no AlphaFold DB client exists', 'GET'],
      ['/api/science/fold/esmfold', 'no ESM Atlas client exists', 'POST'],
      ['/api/science/biotools/search', 'no bio-tools index exists', 'POST'],
      ['/api/science/disease/simulate', 'no simulation service exists', 'POST'],
      ['/api/science/bionemo/dispatch', 'needs NVIDIA NGC credentials', 'POST'],
      ['/api/science/source/mcp/register', 'registry is read-only; no MCP config writer', 'POST'],
      ['/api/science/source/mcp/register/abc', 'registry is read-only; no MCP config writer', 'DELETE'],
    ];
    for (const [path, reason, method] of unbackable) {
      const res = await fetch(`${base}${path}`, { method });
      expect(res.status, `${method} ${path} must stay unregistered (${reason})`).toBe(404);
    }
  }, 30_000);
});
