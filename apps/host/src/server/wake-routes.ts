// Host proxy for the daemon's wake-word model.
//
// The model, the microphone and the always-on listener all live in the Python
// daemon: it is the process that outlives the window and it owns pyaudio. The
// browser only ever talks to the host origin, so these routes forward to it.
//
// Two things are worth noting:
//
// * Training clips go up as raw 16 kHz PCM. The host's global /api/* guard
//   requires a JSON content type, so these routes are mounted outside that
//   guard and validate the body themselves by size.
// * Nothing here echoes audio back or stores it; the daemon keeps only feature
//   vectors.

import { Hono } from 'hono';
import { aegisDaemonUrl } from './aegis-daemon.js';

const MAX_CLIP_BYTES = 3_000_000; // ~90 s of 16 kHz mono PCM; clips are 1.6 s

export function wakeRoutes(env: Record<string, string | undefined> = process.env) {
  const app = new Hono();

  const forward = async (
    path: string,
    init: { method: string; body?: ArrayBuffer; contentType?: string },
    timeoutMs = 20_000,
  ) => {
    const base = aegisDaemonUrl(env);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${base}${path}`, {
        method: init.method,
        headers: init.contentType ? { 'content-type': init.contentType } : undefined,
        body: init.body,
        signal: controller.signal,
      });
      const text = await response.text();
      return { status: response.status, text };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        status: 503,
        text: JSON.stringify({
          ok: false,
          reason: `The Aegis daemon is not reachable: ${reason}`,
        }),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const json = (text: string, status: number) =>
    new Response(text, {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });

  app.get('/wake/status', async () => {
    const result = await forward('/api/wake/status', { method: 'GET' }, 4_000);
    return json(result.text, result.status);
  });

  app.post('/wake/enable', async (c) => {
    const body = await c.req.text();
    const result = await forward('/api/wake/enable', {
      method: 'POST',
      body: new TextEncoder().encode(body).buffer,
      contentType: 'application/json',
    });
    return json(result.text, result.status);
  });

  app.post('/wake/train', async () => {
    const result = await forward('/api/wake/train', { method: 'POST' }, 60_000);
    return json(result.text, result.status);
  });

  app.post('/wake/reset', async () => {
    const result = await forward('/api/wake/reset', { method: 'POST' }, 20_000);
    return json(result.text, result.status);
  });

  for (const name of ['sample', 'preview'] as const) {
    app.post(`/wake/${name}`, async (c) => {
      const body = await c.req.arrayBuffer();
      if (body.byteLength === 0)
        return json(JSON.stringify({ ok: false, reason: 'No audio was sent.' }), 400);
      if (body.byteLength > MAX_CLIP_BYTES)
        return json(JSON.stringify({ ok: false, reason: 'Recording is too long.' }), 413);
      const query = new URL(c.req.url).search;
      const result = await forward(`/api/wake/${name}${query}`, {
        method: 'POST',
        body,
        contentType: 'audio/pcm',
      });
      return json(result.text, result.status);
    });
  }

  return app;
}
