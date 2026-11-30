import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:8315', { timeout: 15000 });
const pages = [];
for (const ctx of browser.contexts()) for (const p of ctx.pages()) pages.push(p);
const app = pages.find(p => p.url() === 'http://127.0.0.1:4320/');
console.log('show', await app.evaluate(async () => {
  const api = window.agesDesktop || {};
  try { await api.windowControl?.('maximize'); } catch (e) {}
  try { await api.showMainWindow?.('chat'); } catch (e) {}
  return { keys: Object.keys(api).slice(0, 30), size: [innerWidth, innerHeight] };
}));
await app.waitForTimeout(1800);
const cdp = await app.context().newCDPSession(app);
const r = await Promise.race([
  cdp.send('Page.captureScreenshot', { format: 'png' }),
  new Promise((_, rej) => setTimeout(() => rej(new Error('capture timeout')), 20000)),
]).catch(e => ({ error: e.message }));
console.log('capture', r.error || (r.data ? r.data.length : 'none'));
if (r.data) writeFileSync('website/assets/shots/workspace.png', Buffer.from(r.data, 'base64'));
const triggers = await app.evaluate(() => {
  const out = [];
  document.querySelectorAll('button, a, [role="button"]').forEach((el) => {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (/judge|tour|onboard|setup|guided/i.test(text)) out.push(text.slice(0, 90));
  });
  return out.slice(0, 40);
});
console.log('triggers', JSON.stringify(triggers));
await browser.close();
