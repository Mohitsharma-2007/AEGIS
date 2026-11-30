import fs from 'node:fs';

const env = Object.fromEntries(
  fs
    .readFileSync('D:/Ages/.env', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const t0 = Date.now();
const res = await fetch('https://api.inceptionlabs.ai/v1/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${env.INCEPTION_API_KEY}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'mercury-3',
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Return ONLY valid JSON with keys: title, summary, parts (array of {id, name, shape, position:[x,y,z], scale:[x,y,z], color, description} with at least 8 detailed parts).',
      },
      {
        role: 'user',
        content:
          'Generate a detailed 3D assembly of an RPLIDAR A1M8 SLAM Robot with differential drive chassis, encoder wheels, caster, microcontroller PCB, battery pack, RPLIDAR turret base, spinning optical head, and 360 laser scan ring.',
      },
    ],
    max_tokens: 1400,
  }),
  signal: AbortSignal.timeout(20000),
});
const data = await res.json();
const ms = Date.now() - t0;
const content = data.choices?.[0]?.message?.content || '';
const parsed = JSON.parse(content);
console.log(
  JSON.stringify(
    {
      ok: true,
      model: 'mercury-3',
      latencyMs: ms,
      tokens: data.usage?.total_tokens || null,
      title: parsed.title,
      partsCount: Array.isArray(parsed.parts) ? parsed.parts.length : 0,
      partNames: (parsed.parts || []).map((p) => p.name),
    },
    null,
    2,
  ),
);
