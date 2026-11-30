import { spawn } from 'node:child_process';

const host = '127.0.0.1';
const webPort = 5178;
const apiPort = 4320;
const webUrl = ['http', '://', host, ':', webPort].join('');
const healthUrl = ['http', '://', host, ':', apiPort, '/api/health'].join('');

async function waitForUrl(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

await Promise.all([waitForUrl(webUrl), waitForUrl(healthUrl)]);
const env = { ...process.env, AGES_DEV_URL: webUrl };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron', '.'], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
child.on('exit', (code) => process.exit(code ?? 0));
