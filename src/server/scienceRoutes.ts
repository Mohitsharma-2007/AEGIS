import type { Hono } from 'hono';
import type { AgesMemoryDB } from './memory.js';
import { AegisScienceEngine } from './science.js';
import {
  listOpenScienceConnectors,
  listOpenScienceSkills,
  readOpenScienceSkillContent,
} from './openScienceConnectors.js';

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

  // ---- Catalog: dock software probe, connectors, skills. No network. ----
  app.get('/api/science/system', (c) =>
    c.json({
      ok: true,
      software: engine.probeScientificSoftware(),
      connectors: listOpenScienceConnectors(),
      skills: listOpenScienceSkills(),
    }),
  );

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
