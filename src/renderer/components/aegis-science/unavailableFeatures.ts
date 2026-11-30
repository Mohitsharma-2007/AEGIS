/**
 * Honest failure for studio features whose server route is deliberately not
 * registered.
 *
 * Nine Science Studio actions call endpoints that cannot be backed on this
 * machine (no shell executor, no structure service clients, no simulation
 * service, no tool index, no NGC credentials, read-only MCP registry). Their
 * routes stay unregistered on purpose, so the request comes back 404 with a
 * text body. The old call sites did `response.json()` on that body inside a
 * try/finally with no catch, so the parse error escaped as an unhandled
 * rejection and the panel just went dead.
 *
 * These helpers check the status before parsing and never throw, which lets a
 * click produce a visible "not available on this build" message carrying the
 * concrete reason instead of a console error.
 */

export interface UnavailableFeature {
  /** Path prefix exactly as the UI calls it. */
  match: string;
  /** User-facing explanation of why this build cannot serve the feature. */
  reason: string;
}

export const UNAVAILABLE_FEATURES: UnavailableFeature[] = [
  {
    match: '/api/science/terminal',
    reason:
      'Terminal is not available on this build: the local server registers no privileged shell executor.',
  },
  {
    match: '/api/science/pdb/',
    reason:
      'RCSB PDB lookup is not available on this build: no RCSB client is registered on the local server.',
  },
  {
    match: '/api/science/alphafold/',
    reason:
      'AlphaFold DB lookup is not available on this build: no AlphaFold DB client is registered on the local server.',
  },
  {
    match: '/api/science/fold/esmfold',
    reason:
      'ESMFold prediction is not available on this build: no ESM Atlas client is registered on the local server.',
  },
  {
    match: '/api/science/disease/simulate',
    reason:
      'Disease simulation is not available on this build: no simulation service is registered on the local server.',
  },
  {
    match: '/api/science/biotools/search',
    reason:
      'bio.tools search is not available on this build: no tool index is registered on the local server.',
  },
  {
    match: '/api/science/bionemo/dispatch',
    reason:
      'BioNeMo dispatch is not available on this build: NVIDIA NGC credentials are unavailable here.',
  },
  {
    match: '/api/science/source/mcp/register',
    reason:
      'MCP registration is not available on this build: the science registry is read-only and has no MCP config writer.',
  },
];

/** The reason a path is unbacked, or null when it is expected to exist. */
export function unavailableReason(path: string): string | null {
  const clean = String(path).split('?')[0].split('#')[0];
  for (const feature of UNAVAILABLE_FEATURES) {
    if (clean === feature.match || clean.startsWith(feature.match)) return feature.reason;
  }
  return null;
}

export type GuardedJson =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; unavailable: boolean; reason: string };

/**
 * Read a response as JSON without ever throwing. A non-OK status becomes a
 * reason-bearing failure, and so does an OK status with a non-JSON body.
 */
export async function readJsonGuarded(res: Response, path: string): Promise<GuardedJson> {
  if (!res.ok) {
    const known = unavailableReason(path);
    return {
      ok: false,
      status: res.status,
      unavailable: Boolean(known),
      reason: known ?? `${path} answered HTTP ${res.status}.`,
    };
  }
  try {
    const data = (await res.json()) as Record<string, unknown>;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      status: res.status,
      unavailable: false,
      reason: `${path} returned a body that is not JSON.`,
    };
  }
}

/** fetch + readJsonGuarded. Never throws, not even on a network failure. */
export async function requestJsonGuarded(path: string, init?: RequestInit): Promise<GuardedJson> {
  try {
    const res = await fetch(path, init);
    return await readJsonGuarded(res, path);
  } catch (err) {
    const known = unavailableReason(path);
    return {
      ok: false,
      status: 0,
      unavailable: Boolean(known),
      reason:
        known ??
        (err instanceof Error ? `${path} could not be reached: ${err.message}` : `${path} could not be reached.`),
    };
  }
}
