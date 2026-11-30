import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const out = 'website/assets/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.connectOverCDP('http://127.0.0.1:8315', { timeout: 20000 });
const pages = [];
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p);
const app = pages.find((p) => p.url() === 'http://127.0.0.1:4320/');
if (!app) throw new Error('Aegis main window not found');

const cdp = await app.context().newCDPSession(app);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  for (let i = 0; i < 3; i += 1) {
    const r = await Promise.race([
      cdp.send('Page.captureScreenshot', { format: 'png' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('capture timeout')), 15000)),
    ]).catch((e) => ({ error: e.message }));
    if (r.data) {
      writeFileSync(`${out}/${name}.png`, Buffer.from(r.data, 'base64'));
      console.log('saved', name);
      return true;
    }
    await sleep(800);
  }
  console.log('capture failed', name);
  return false;
};
const clickText = (text) =>
  app.evaluate((needle) => {
    const el = [...document.querySelectorAll('button, a, [role="button"]')].find((b) =>
      (b.textContent || '').replace(/\s+/g, ' ').includes(needle),
    );
    if (el) el.click();
    return Boolean(el);
  }, text);

await app.evaluate(async () => {
  try { await window.agesDesktop?.windowControl?.('maximize'); } catch {}
  try { await window.agesDesktop?.showMainWindow?.('chat'); } catch {}
});
await sleep(1800);

await clickText('Workspace');
await sleep(700);
await shot('workspace');

await clickText('Aegis Agents');
await sleep(1200);
await shot('agents');

await clickText('Plugins');
await sleep(1200);
await shot('plugins');

await clickText('Artifacts');
await sleep(900);
await shot('artifacts');

await clickText('Memory');
await sleep(900);
await shot('memory');

await clickText('Settings');
await sleep(1200);
await shot('settings');

await clickText('Workspace');
await sleep(900);
let opened = await clickText('Judge setup');
if (!opened) opened = await clickText('Hackathon Judge Mode');
await sleep(1000);
await shot('onboarding');
if (opened) {
  await clickText('Judge Quick-Start');
  await sleep(700);
  await shot('onboarding-judge');
  const closed = await app.locator('[aria-label="Close setup"]').first().click({ timeout: 5000 }).then(() => true).catch(() => false);
  if (!closed) await app.keyboard.press('Escape').catch(() => {});
  await sleep(800);
}

await clickText('Start guided tour');
await sleep(1200);
await shot('guided-tour');

const tourNext = await app.locator('button').filter({ hasText: /Next|Continue|Got it/i }).last().click({ timeout: 3000 }).then(() => true).catch(() => false);
if (tourNext) {
  await sleep(900);
  await shot('guided-tour-step2');
}

await browser.close();
console.log('done');
