import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UNAVAILABLE_FEATURES,
  readJsonGuarded,
  requestJsonGuarded,
  unavailableReason,
} from '../src/renderer/components/aegis-science/unavailableFeatures.js';

/**
 * The nine studio actions whose routes are deliberately unregistered answer 404
 * with a text body. These tests pin the guarded read that turns that into a
 * visible reason, so a click can never again escape as an unhandled rejection.
 */
const notFound = () =>
  new Response('404 Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });

const cases: Array<[string, string]> = [
  ['/api/science/terminal', 'no privileged shell executor'],
  ['/api/science/pdb/1M17', 'no RCSB client'],
  ['/api/science/alphafold/P00533', 'no AlphaFold DB client'],
  ['/api/science/fold/esmfold', 'no ESM Atlas client'],
  ['/api/science/disease/simulate', 'no simulation service'],
  ['/api/science/biotools/search', 'no tool index'],
  ['/api/science/bionemo/dispatch', 'NVIDIA NGC credentials'],
  ['/api/science/source/mcp/register', 'read-only'],
  ['/api/science/source/mcp/register/abc123', 'read-only'],
];

describe('unavailable studio features', () => {
  it.each(cases)('%s resolves to a reason instead of throwing', async (path, keyword) => {
    const result = await readJsonGuarded(notFound(), path);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(404);
    expect(result.unavailable).toBe(true);
    expect(result.reason).toContain(keyword);
  });

  it('maps a query string and trailing id to the same feature reason', () => {
    expect(unavailableReason('/api/science/pdb/1M17?format=pdb')).toBe(
      unavailableReason('/api/science/pdb/1M17'),
    );
    expect(unavailableReason('/api/science/source/mcp/register/xyz')).toContain('read-only');
  });

  it('covers every declared feature, so none can be added without a reason', () => {
    for (const feature of UNAVAILABLE_FEATURES) {
      expect(feature.reason.length).toBeGreaterThan(20);
      expect(unavailableReason(feature.match)).toBe(feature.reason);
    }
    expect(UNAVAILABLE_FEATURES.length).toBe(8); // nine paths, register POST+DELETE share one
  });

  it('does not throw when the body is not JSON, even on a 200', async () => {
    const result = await readJsonGuarded(new Response('<html>oops</html>', { status: 200 }), '/api/science/experiments');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.unavailable).toBe(false);
    expect(result.reason).toContain('not JSON');
  });

  it('reports a non-OK status it does not recognise as plain HTTP', async () => {
    const result = await readJsonGuarded(new Response('boom', { status: 500 }), '/api/science/experiments');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.unavailable).toBe(false);
    expect(result.reason).toContain('HTTP 500');
  });

  it('returns parsed JSON on success', async () => {
    const result = await readJsonGuarded(
      new Response(JSON.stringify({ ok: true, tools: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
      '/api/science/biotools/search',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.ok).toBe(true);
  });

  it('never rejects, even when fetch itself fails', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    try {
      const result = await requestJsonGuarded('/api/science/terminal', { method: 'POST' });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.unavailable).toBe(true);
      expect(result.reason).toContain('no privileged shell executor');
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('studio call sites', () => {
  // Every UI site that hits an unbacked path must go through the guard, so a
  // future edit cannot quietly reintroduce parse-before-status.
  const SOURCES = [
    'src/renderer/components/AegisScienceStudio.tsx',
    'src/renderer/components/aegis-science/Molecular3DViewport.tsx',
    'src/renderer/components/aegis-science/ScienceAtlasReportAndCellLab.tsx',
    'src/renderer/components/aegis-science/AegisScienceSettingsPanels.tsx',
  ];
  const PATHS = [
    '/api/science/terminal',
    '/api/science/pdb/',
    '/api/science/alphafold/',
    '/api/science/fold/esmfold',
    '/api/science/disease/simulate',
    '/api/science/biotools/search',
    '/api/science/bionemo/dispatch',
    '/api/science/source/mcp/register',
  ];

  it('routes every unbacked path through requestJsonGuarded', () => {
    let seen = 0;
    for (const file of SOURCES) {
      const text = readFileSync(join(process.cwd(), file), 'utf8');
      for (const path of PATHS) {
        let from = 0;
        for (;;) {
          const idx = text.indexOf(path, from);
          if (idx === -1) break;
          seen += 1;
          const window = text.slice(Math.max(0, idx - 120), idx + 200);
          expect(window, `${file} must guard ${path}`).toContain('requestJsonGuarded');
          from = idx + path.length;
        }
      }
    }
    // 8 literals plus the DELETE template that repeats the register path.
    expect(seen).toBeGreaterThanOrEqual(9);
  });
});
