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
import { join } from 'node:path';

/**
 * Science API.
 *
 * Every handler below forwards to logic that already existed in
 * `science.ts` / `openScienceConnectors.ts`; nothing here fabricates a
 * response. Where an endpoint depends on something outside this process it
 * still returns the engine's real result, including its real failure.
 *
 * Routes intentionally NOT registered, because they cannot be backed here:
 *  - BioNeMo dispatch (`dispatchBioNeMo`) requires an NVIDIA NGC endpoint and
 *    credentials; without them it can only fail.
 *  - Connector querying over the network (`queryOpenScienceConnectors`) is
 *    folded into /api/science/search instead of a separate route.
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
