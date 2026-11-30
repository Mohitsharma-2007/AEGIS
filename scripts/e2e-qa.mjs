import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = ['http', '://', '127.0.0.1', ':', '4320'].join('');
const OUT_DIR = join(process.cwd(), 'qa-screenshots');
mkdirSync(OUT_DIR, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(err.message));
page.on('requestfailed', (req) => failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`));
page.on('response', (res) => {
  if (res.status() >= 400) failedRequests.push(`HTTP ${res.status()} ${res.url()}`);
});

const report = { checks: [], models3D: [], views: [], notch: {}, overlay: {}, errors: { consoleErrors, pageErrors, failedRequests } };

// 1. Main Workspace — start a fresh thread so Welcome screen is cleanly captured
await page.goto(BASE, { waitUntil: 'networkidle', timeout: 20000 });
await page.waitForTimeout(500);
await page.getByTitle('New thread').click();
await page.waitForTimeout(450);
const mainSnap = await page.evaluate(() => ({
  title: document.title,
  brokenImgs: Array.from(document.querySelectorAll('img')).filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src),
  overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
  fontLoaded: document.fonts ? Array.from(document.fonts).map((f) => `${f.family}:${f.status}`).slice(0, 6) : [],
}));
report.checks.push({ name: 'Workspace Home', ...mainSnap });
await page.screenshot({ path: join(OUT_DIR, 'v2-01-workspace.png') });

// 2. Click "Human Brain -> Expand Cortical Neurons" from Workspace -> opens Workbench 3D Drawer
await page.getByRole('button', { name: /Human Brain/i }).click();
await page.waitForTimeout(1000);
await page.screenshot({ path: join(OUT_DIR, 'v2-02-chat-drawer-brain.png') });
report.checks.push({ name: 'Chat + 3D Workbench Drawer', canvasCount: await page.locator('canvas').count() });

// 3. Switch to full 3D Studio and capture Turbofan, Brain, Brain->Neurons Expand, DNA, CPU, SLAM Bot
await page.getByRole('button', { name: '3D Studio', exact: true }).click();
await page.waitForTimeout(700);

const modelsToCapture = [
  ['turbofan', /High-Bypass Turbofan/i],
  ['brain', /Human Brain/i],
  ['neurons', /Cortical Pyramidal Neurons/i],
  ['dna', /DNA Double Helix/i],
  ['cpu', /Modern Multi-Core CPU/i],
  ['slam-bot', /RPLIDAR A1M8 SLAM/i],
];

for (const [slug, regex] of modelsToCapture) {
  const btn = page.locator('button', { hasText: regex }).first();
  if (await btn.isVisible()) {
    await btn.click();
    await page.waitForTimeout(850);
    const canvasCount = await page.locator('canvas').count();
    await page.screenshot({ path: join(OUT_DIR, `v2-3d-${slug}.png`) });
    report.models3D.push({ slug, canvasCount });
  }
}

// 4. Test real-time "Expand into Cortical Neurons" button from Brain
await page.locator('button', { hasText: /Human Brain/i }).first().click();
await page.waitForTimeout(600);
const expandBtn = page.getByRole('button', { name: /Expand into Cortical Neurons/i });
const hasExpandBtn = await expandBtn.isVisible();
if (hasExpandBtn) {
  await expandBtn.click();
  await page.waitForTimeout(900);
}
const expandedTitle = await page.getByText(/Cortical Pyramidal Neurons/i).first().isVisible();
report.checks.push({ name: 'Brain -> Neurons Real-Time Deep Dive', hasExpandBtn, expandedTitle });

// 5. Visit Memory, Agents, Settings views
for (const navLabel of ['Memory', 'Agents', 'Settings']) {
  await page.getByRole('button', { name: navLabel, exact: true }).click();
  await page.waitForTimeout(450);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  report.views.push({ name: navLabel, overflowX });
  await page.screenshot({ path: join(OUT_DIR, `v2-view-${navLabel.toLowerCase()}.png`) });
}

// 6. Test Notch surface (/notch.html)
const notchPage = await browser.newPage({ viewport: { width: 600, height: 220 } });
await notchPage.goto(`${BASE}/notch.html`, { waitUntil: 'networkidle', timeout: 15000 });
await notchPage.waitForTimeout(400);
await notchPage.screenshot({ path: join(OUT_DIR, 'v2-notch-collapsed.png') });
await notchPage.hover('text=Ages');
await notchPage.waitForTimeout(450);
await notchPage.screenshot({ path: join(OUT_DIR, 'v2-notch-expanded.png') });
report.notch = { expandedVisible: await notchPage.getByText('Ages Command Notch').isVisible() };
await notchPage.close();

// 7. Test Full-Screen Overlay (/overlay.html)
await page.goto(`${BASE}/overlay.html`, { waitUntil: 'networkidle', timeout: 20000 });
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Explain a Jet Engine' }).click();
await page.waitForTimeout(950);
report.overlay = {
  canvases: await page.locator('canvas').count(),
  turbofanVisible: await page.getByText(/Turbofan/i).first().isVisible(),
};
await page.screenshot({ path: join(OUT_DIR, 'v2-overlay-3d.png') });

await browser.close();
console.log(JSON.stringify(report, null, 2));
if (consoleErrors.length || pageErrors.length || failedRequests.length || mainSnap.brokenImgs.length) {
  process.exitCode = 1;
}
