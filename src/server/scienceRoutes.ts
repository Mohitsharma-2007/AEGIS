import type { Hono } from 'hono';
import type { AgesMemoryDB } from './memory.js';
import { AegisScienceEngine } from './science.js';
import {
  listOpenScienceConnectors,
  listOpenScienceSkills,
  queryOpenScienceConnectors,
  readOpenScienceSkillContent,
} from './openScienceConnectors.js';
import { searchPubMedAndPreprints } from './science.js';
import { OpenScienceRuntimeManager } from './openScienceRuntime.js';
import { AegisScienceSourceRegistry } from './aegisScienceSource.js';
import { join } from 'node:path';

/**
 * Science API.
 *
 * Every handler below forwards to logic that already existed in
 * `science.ts` / `openScienceConnectors.ts`; nothing here fabricates a
 * response. Where an endpoint depends on something outside this process it
 * still returns the engine's real result, including its real failure.
 *
 * `/api/os/*` is a same-origin proxy to the OpenScience engine the runtime
 * manager owns. The engine serves its routes unprefixed (`/file/raw`,
 * `/settings`, `/global/event`), so the proxy strips `/api/os` and streams the
 * response back verbatim, which keeps `/api/os/global/event` a live SSE feed
 * and `/api/os/file/raw` a byte-accurate download.
 *
 * Routes Science Studio calls that are intentionally NOT registered, because
 * no backing for them exists in this repository:
 *  - `/api/science/terminal` — needs a privileged shell executor; none exists.
 *  - `/api/science/pdb/:id`, `/api/science/alphafold/:id`,
 *    `/api/science/fold/esmfold` — need external structure services (RCSB,
 *    AlphaFold DB, ESM Atlas) and no client for them exists here.
 *  - `/api/science/disease/simulate` — needs a simulation service; none exists.
 *  - `/api/science/biotools/search` — needs a tool index; none exists.
 *  - `/api/science/source/mcp/register` (+ DELETE by id) — the restored
 *    registry is read-only (`listMcpServers`); there is no MCP config writer.
 *  - `/api/science/bionemo/dispatch` — requires NVIDIA NGC credentials.
 *  - Connector querying over the network (`queryOpenScienceConnectors`) is
 *    folded into /api/science/search instead of a separate route.
 *
 * All of the above are user-triggered actions, never mount-time calls, so a
 * mounted studio does not 404; they degrade honestly when a user asks for one.
 */
export function registerScienceRoutes(app: Hono, db: AgesMemoryDB) {
  const engine = new AegisScienceEngine(db);
  // One manager per app: it owns the child process, so a second instance would
  // mean two competing runtimes on the same port.
  const runtime = new OpenScienceRuntimeManager(db);

  // ---- Catalog: dock software probe, connectors, skills. No network. ----
  app.get('/api/science/system', (c) =>
    c.json({
      ok: true,
      software: engine.probeScientificSoftware(),
      connectors: listOpenScienceConnectors(),
      skills: listOpenScienceSkills(),
    }),
  );

  app.get('/api/science/skills/read', (c) => {
    const id = c.req.query('id');
    if (!id) return c.json({ ok: false, error: 'id is required' }, 400);
    const skill = readOpenScienceSkillContent(id);
    if (!skill) return c.json({ ok: false, error: 'Unknown skill' }, 404);
    return c.json({ ok: true, meta: skill.meta, content: skill.content });
  });

  app.get('/api/science/skills/:id', (c) => {
    const skill = readOpenScienceSkillContent(c.req.param('id'));
    if (!skill) return c.json({ ok: false, error: 'Unknown skill' }, 404);
    return c.json({ ok: true, skill });
  });

  // ---- Projects & datasets (real files on disk) ----
  app.get('/api/science/projects', (c) => c.json({ ok: true, projects: db.listScienceProjects() }));

  app.post('/api/science/projects', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      track?: string;
      domain?: string;
      description?: string;
    };
    if (!body.name || !body.name.trim()) {
      return c.json({ ok: false, error: 'name is required' }, 400);
    }
    const project = db.createScienceProject({
      name: body.name,
      track: body.track as never,
      domain: body.domain as never,
      description: body.description,
    });
    return c.json({ ok: true, project }, 201);
  });

  app.get('/api/science/projects/:id/files', (c) => {
    const project = db.getScienceProject(c.req.param('id'));
    if (!project) return c.json({ ok: false, error: 'Unknown project' }, 404);
    try {
      engine.ensureProjectWorkspace(project);
      return c.json({ ok: true, files: engine.listProjectFiles(project) });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Could not read workspace' },
        500,
      );
    }
  });

  app.get('/api/science/projects/:id/file', (c) => {
    const project = db.getScienceProject(c.req.param('id'));
    if (!project) return c.json({ ok: false, error: 'Unknown project' }, 404);
    const relPath = c.req.query('path');
    if (!relPath) return c.json({ ok: false, error: 'path is required' }, 400);
    try {
      return c.json({ ok: true, file: engine.readProjectFile(project, relPath) });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Could not read file' },
        404,
      );
    }
  });

  app.post('/api/science/projects/:id/file', async (c) => {
    const project = db.getScienceProject(c.req.param('id'));
    if (!project) return c.json({ ok: false, error: 'Unknown project' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { path?: string; content?: string };
    if (!body.path || typeof body.content !== 'string') {
      return c.json({ ok: false, error: 'path and content are required' }, 400);
    }
    try {
      return c.json({ ok: true, written: engine.writeProjectFile(project, body.path, body.content) });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Could not write file' },
        400,
      );
    }
  });

  // ---- Experiments (Research Studio's `experiments` prop) ----
  app.get('/api/science/experiments', (c) => {
    const track = c.req.query('track') as never | undefined;
    return c.json({ ok: true, experiments: db.listScienceExperiments(track) });
  });

  // ---- Literature search (real providers; reports its own failure) ----
  app.post('/api/science/search', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      query?: string;
      track?: string;
      domain?: string;
      limit?: number;
      projectId?: string;
    };
    if (!body.query || !body.query.trim()) {
      return c.json({ ok: false, error: 'query is required' }, 400);
    }
    const result = await engine.runLiteratureAndTrialSearch({
      query: body.query,
      track: body.track as never,
      domain: body.domain as never,
      limit: body.limit,
      projectId: body.projectId,
    });
    return c.json(result);
  });

  // ---- Reproduction plan (pure) ----
  app.post('/api/science/reproduce', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      paperTitle?: string;
      sourceRef?: string;
      track?: string;
      experimentId?: string;
    };
    if (!body.paperTitle || !body.paperTitle.trim()) {
      return c.json({ ok: false, error: 'paperTitle is required' }, 400);
    }
    const plan = engine.buildPaperReproductionPlan({
      paperTitle: body.paperTitle,
      sourceRef: body.sourceRef,
      track: body.track as never,
      experimentId: body.experimentId,
    });
    return c.json({ ok: true, plan });
  });

  // ---- Shapes the Science Studio actually calls ----
  // The studio predates these routes, so its client uses different names for the
  // same data. These handlers map its request shape onto the engine rather than
  // making the UI speak a new dialect.

  app.post('/api/science/connectors/search', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      query?: string;
      connectorIds?: string[];
      domain?: string;
      limitPerConnector?: number;
    };
    if (!body.query || !body.query.trim()) {
      return c.json({ ok: false, error: 'query is required' }, 400);
    }
    const { hits, queried } = await queryOpenScienceConnectors({
      query: body.query,
      connectorIds: body.connectorIds,
      domain: body.domain as never,
      limitPerConnector: body.limitPerConnector,
    });
    return c.json({ ok: true, hits, queried });
  });

  app.post('/api/science/datasets/papers', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { query?: string; limit?: number };
    if (!body.query || !body.query.trim()) {
      return c.json({ ok: false, error: 'query is required' }, 400);
    }
    const citations = await searchPubMedAndPreprints(body.query, Math.max(2, Math.min(8, body.limit || 6)));
    // Map the citation records onto the paper-dataset shape the studio renders.
    const papers = citations.map((cit, index) => ({
      id: cit.externalId || `paper-${index}`,
      source: /arxiv/i.test(cit.source)
        ? 'arXiv'
        : /europe/i.test(cit.source)
          ? 'Europe PMC'
          : /openalex/i.test(cit.source)
            ? 'OpenAlex'
            : 'PubMed',
      title: cit.title,
      authors: String(cit.authorsOrSponsor || '')
        .split(/[,;]/)
        .map((a) => a.trim())
        .filter(Boolean),
      year: Number.parseInt(String(cit.yearOrStatus || '').slice(0, 4), 10) || null,
      venue: cit.source,
      citations: 0,
      abstract: cit.abstractOrSummary || '',
      url: cit.url,
    }));
    return c.json({ ok: true, papers });
  });

  app.get('/api/science/project/files-tree', (c) => {
    const dir = c.req.query('dir');
    if (!dir) return c.json({ ok: false, error: 'dir is required' }, 400);
    // Only list a directory that belongs to a registered project. This avoids
    // turning the route into an arbitrary filesystem reader.
    const project = db
      .listScienceProjects()
      .find((p) => p.workspacePath && p.workspacePath.replace(/\\/g, '/') === dir.replace(/\\/g, '/'));
    if (!project) return c.json({ ok: false, error: 'Unknown project directory' }, 404);
    try {
      engine.ensureProjectWorkspace(project);
      const files = engine.listProjectFiles(project).map((entry) => ({
        name: entry.name,
        path: entry.relPath,
        absolute: join(project.workspacePath, entry.relPath),
        type: entry.kind === 'dir' ? 'directory' : 'file',
      }));
      return c.json({ ok: true, files });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Could not list directory' },
        500,
      );
    }
  });

  // ---- OpenScience runtime: the paths Science Studio actually polls ----
  // Every handler reports genuine state from the manager. `start`/`restart`
  // refuse to spawn when Bun or the backend directory is absent, returning that
  // as lastError rather than pretending to be running.

  app.get('/api/science/runtime/status', async (c) => c.json(await runtime.getStatus()));

  app.post('/api/science/runtime/start', async (c) => c.json(await runtime.ensureStarted()));

  app.post('/api/science/runtime/restart', async (c) => c.json(await runtime.restart()));

  app.post('/api/science/runtime/sync-keys', async (c) => {
    const sync = await runtime.syncProviderKeys();
    return c.json({ ...sync, runtime: await runtime.getStatus() });
  });

  app.get('/api/science/runtime/preferences', async (c) => c.json(await runtime.getPreferences()));

  app.post('/api/science/runtime/preferences', async (c) => {
    const patch = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return c.json(await runtime.updatePreferences(patch));
  });

  // ---- Aegis Science Source catalog: a real directory scan of the bundle ----
  const scienceSource = new AegisScienceSourceRegistry();

  app.get('/api/science/workbench', (c) =>
    c.json({
      ok: true,
      skills: listOpenScienceSkills(),
      connectors: listOpenScienceConnectors(),
    }),
  );

  app.get('/api/science/source/catalog', (c) => c.json(scienceSource.getCatalogSummary()));

  app.get('/api/science/source/seed/:id', (c) => {
    const seed = scienceSource.getSeedById(c.req.param('id'));
    if (!seed) return c.json({ ok: false, error: `Unknown seed: ${c.req.param('id')}` }, 404);
    return c.json({ ok: true, seed });
  });

  app.get('/api/science/source/mcp/status', (c) =>
    c.json({
      ok: true,
      servers: Object.fromEntries(scienceSource.listMcpServers().map((s) => [s.id, s])),
    }),
  );

  // ---- OpenScience engine proxy (/api/os/*) ----
  // Same-origin only: a page from another origin must not be able to drive the
  // local engine through this server.
  app.all('/api/os/*', async (c) => {
    const origin = c.req.header('origin');
    const host = c.req.header('host');
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = '';
      }
      if (!host || originHost !== host) {
        return c.json({ ok: false, error: 'Cross-origin /api/os calls are refused' }, 403);
      }
    }

    const incoming = new URL(c.req.url);
    const tail = incoming.pathname.slice('/api/os'.length) || '/';
    const target = runtime.baseUrl + tail + incoming.search;
    // The event feed is long-lived; everything else gets a bounded upstream wait.
    const streaming = tail.startsWith('/global/event');

    const headers = new Headers();
    for (const name of ['content-type', 'accept', 'authorization', 'range']) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    const method = c.req.method.toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? undefined : await c.req.raw.arrayBuffer();

    try {
      const upstream = await fetch(target, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: streaming ? undefined : AbortSignal.timeout(120_000),
      });
      const outHeaders = new Headers();
      for (const name of ['content-type', 'content-disposition', 'cache-control', 'last-event-id']) {
        const value = upstream.headers.get(name);
        if (value) outHeaders.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: 'OpenScience runtime is not reachable',
          detail: err instanceof Error ? err.message : 'unknown error',
          baseUrl: runtime.baseUrl,
        },
        503,
      );
    }
  });

  // ---- Compute (real execution; :4325 worker first, then local python) ----
  app.post('/api/science/compute', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      code?: string;
      title?: string;
      projectId?: string;
      experimentId?: string;
    };
    if (!body.code || !body.code.trim()) {
      return c.json({ ok: false, error: 'code is required' }, 400);
    }
    const result = await engine.executeScienceCompute({
      code: body.code,
      title: body.title,
      projectId: body.projectId,
      experimentId: body.experimentId,
    });
    return c.json(result);
  });
}
