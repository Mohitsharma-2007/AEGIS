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

const imgB64 = 'data:image/png;base64,' + fs.readFileSync('D:/Ages/assets/icon.png').toString('base64');

async function probe(name, model, extra) {
  const t0 = Date.now();
  try {
    const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.NVIDIA_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Return ONLY valid JSON: {"title":"...","steps":[{"id":"s1","label":"..."}]}' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Describe this image as JSON.' },
              { type: 'image_url', image_url: { url: imgB64 } },
            ],
          },
        ],
        max_tokens: 400,
        ...extra,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json();
    const m = j.choices?.[0]?.message || {};
    console.log(name, '| HTTP', r.status, '|', `${Date.now() - t0}ms | content=`, JSON.stringify((m.content || '').slice(0, 140)));
  } catch (e) {
    console.log(name, '| ERR |', e.message);
  }
}

await probe('NV_SUPER_NO_THINK', 'nvidia/nemotron-3.5-super-vl-120b-a12b', { chat_template_kwargs: { enable_thinking: false } });
await probe('NV_OMNI_NO_THINK', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', { chat_template_kwargs: { enable_thinking: false } });
