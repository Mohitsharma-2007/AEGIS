import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';

const out = 'website/assets/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.connectOverCDP('http://127.0.0.1:8315');
const pages = [];
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p);
const app = pages.find((p) => p.url() === 'http://127.0.0.1:4320/');
if (!app) throw new Error('main window not found');

const shot = async (name) => {
  const cdp = await app.context().newCDPSession(app);
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${out}/${name}.png`, Buffer.from(r.data, 'base64'));
  await cdp.detach().catch(() => {});
};

const errors = [];
app.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
app.on('pageerror', (e) => errors.push(e.message));
await app.bringToFront().catch(() => {});
await app.waitForTimeout(1200);
await shot('workspace');

const triggers = await app.evaluate(() => {
  const out = [];
  document.querySelectorAll('button, a, [role="button"]').forEach((el) => {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (/judge|tour|onboard|setup|settings|guided|api key/i.test(text)) {
      out.push({ text: text.slice(0, 100), tag: el.tagName, aria: el.getAttribute('aria-label') || '' });
    }
  });
  return out.slice(0, 60);
});

const nav = await app.evaluate(() => {
  return Array.from(document.querySelectorAll('nav button, aside button, [class*="rail"] button'))
    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 60);
});

console.log(JSON.stringify({ errors, triggers, nav }, null, 2));
await browser.close();
