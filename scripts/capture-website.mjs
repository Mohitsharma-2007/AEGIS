import { chromium } from 'playwright';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.AEGIS_SITE_URL || 'http://127.0.0.1:3100';
const out = 'website/assets/shots';
const videoDir = 'data/playwright-videos';
mkdirSync(out, { recursive: true });
mkdirSync(videoDir, { recursive: true });

const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
  recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('response', (res) => {
  if (res.status() >= 400) errors.push(`http ${res.status()} ${res.url()}`);
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);
await page.screenshot({ path: join(out, 'website-hero.png') });
await page.locator('#pricing').screenshot({ path: join(out, 'website-pricing.png') });
await page.locator('#judge').screenshot({ path: join(out, 'website-judge.png') });

try {
  await page.locator('#showcaseVideo').screenshot({ path: join(out, 'desktop-poster.png'), timeout: 5000 });
} catch (err) {
  console.log('desktop poster skipped:', err.message);
}

// Browser scene = second entry in the reel.
await page.locator('#cycleSceneBtn').click();
await page.waitForTimeout(1600);
try {
  await page.locator('#showcaseVideo').screenshot({ path: join(out, 'browser-poster.png'), timeout: 5000 });
} catch (err) {
  console.log('browser poster skipped:', err.message);
}

// Exercise the real portal flow: issue a judge pass and open admin analytics.
await page.locator('#btnJudgePassInline').click();
await page.waitForTimeout(1400);
const sessionVisible = await page.locator('#sessionCard').isVisible();
const sessionText = (await page.locator('#sessionInfo').innerText()).replace(/\s+/g, ' ').slice(0, 220);
await page.locator('#portal').screenshot({ path: join(out, 'website-portal.png') });

await page.locator('.tab[data-ptab="admin"]').click();
await page.waitForTimeout(1200);
await page.locator('#portal').screenshot({ path: join(out, 'website-admin.png') });

await page.screenshot({ path: join(out, 'website-full.png'), fullPage: true });

// Short scroll-through demo clip for the website hero gallery.
await page.setViewportSize({ width: 1280, height: 720 });
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
await page.waitForTimeout(800);
for (const sel of ['#features', '#pricing', '#judge', '#portal']) {
  await page.locator(sel).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1000);
}
await page.waitForTimeout(600);

const video = page.video();
await context.close();
await browser.close();

if (video) {
  const saved = await video.path();
  if (existsSync(saved)) {
    renameSync(saved, join('website/assets/videos', 'website-tour.webm'));
    console.log('website tour video:', join('website/assets/videos', 'website-tour.webm'));
  }
}

console.log(JSON.stringify({
  ok: errors.length === 0,
  errors: [...new Set(errors)],
  sessionVisible,
  sessionText,
  shots: readdirSync(out),
}, null, 2));
