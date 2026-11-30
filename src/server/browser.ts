import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';

export interface BrowserDomRef {
  ref: string;
  tag: string;
  text: string;
  role: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BrowserStepLog {
  ts: string;
  action: string;
  detail: string;
}

export interface BrowserStateSnapshot {
  running: boolean;
  url: string;
  title: string;
  cursor: { x: number; y: number; label: string };
  viewport: { width: number; height: number };
  takeControl: boolean;
  steps: BrowserStepLog[];
  refs: BrowserDomRef[];
  screenshotDataUrl?: string;
  challengeDetected?: boolean;
}

const CURSOR_SCRIPT = `
(() => {
  if (window.__agesCursorInstalled) return;
  window.__agesCursorInstalled = true;
  const wrap = document.createElement('div');
  wrap.id = '__ages-cursor';
  wrap.style.cssText = 'position:fixed;left:0;top:0;transform:translate(36px,36px);z-index:2147483647;pointer-events:none;display:flex;align-items:center;gap:6px;';
  wrap.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M4 3L20 11L12.5 13.5L9.5 21L4 3Z" fill="#d96b52" stroke="#090b10" stroke-width="1.8"/></svg><span style="background:#0e0e11;color:#f6f3ef;border:1px solid rgba(217,107,82,0.75);border-radius:999px;padding:2px 8px;font:600 11px/1.2 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.55)">Aegis Pilot</span>';
  document.documentElement.appendChild(wrap);
  let curX = 36, curY = 36, rafId = null;
  window.__agesMoveCursor = (tx, ty, click = false) => {
    if (rafId) cancelAnimationFrame(rafId);
    const sx = curX, sy = curY, dx = tx - sx, dy = ty - sy;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 1;
    const side = Math.random() > 0.5 ? 1 : -1;
    const arc = Math.min(130, Math.max(18, dist * (0.18 + Math.random() * 0.18))) * side;
    const cx = sx + dx * 0.5 + nx * arc;
    const cy = sy + dy * 0.5 + ny * arc;
    const dur = Math.max(220, Math.min(480, 190 + dist * 0.28));
    const t0 = performance.now();
    const tick = (now) => {
      const raw = Math.min(1, (now - t0) / dur);
      const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      const u = 1 - t;
      curX = u * u * sx + 2 * u * t * cx + t * t * tx;
      curY = u * u * sy + 2 * u * t * cy + t * t * ty;
      wrap.style.transform = 'translate(' + curX.toFixed(1) + 'px,' + curY.toFixed(1) + 'px)';
      if (raw < 1) {
        rafId = requestAnimationFrame(tick);
      } else if (click) {
        const ring = document.createElement('div');
        ring.style.cssText = 'position:fixed;left:' + (tx - 16) + 'px;top:' + (ty - 16) + 'px;width:32px;height:32px;border-radius:999px;border:2px solid #d96b52;pointer-events:none;z-index:2147483646;opacity:1;transition:all 380ms ease-out;';
        document.documentElement.appendChild(ring);
        requestAnimationFrame(() => { ring.style.transform = 'scale(2.1)'; ring.style.opacity = '0'; });
        setTimeout(() => ring.remove(), 420);
      }
    };
    rafId = requestAnimationFrame(tick);
  };
})();
`;

const STEALTH_INIT_SCRIPT = `
Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
window.chrome = window.chrome || { runtime: {} };
Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en', 'hi-IN'] });
`;

export class AgesCustomBrowser {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cursor = { x: 40, y: 40, label: 'Aegis Pilot' };
  private viewport = { width: 1280, height: 800 };
  private takeControl = false;
  private steps: BrowserStepLog[] = [];
  private lastRefs: BrowserDomRef[] = [];

  private recordStep(action: string, detail: string) {
    this.steps = [
      { ts: new Date().toLocaleTimeString(), action, detail: detail.slice(0, 120) },
      ...this.steps.slice(0, 14),
    ];
  }

  async ensureOpen(headed = false): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    const { chromium } = await import('playwright');
    const profileDir = join(process.cwd(), 'data', 'browser-profile');
    mkdirSync(profileDir, { recursive: true });

    try {
      this.context = await chromium.launchPersistentContext(profileDir, {
        headless: !headed,
        viewport: this.viewport,
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
      });
      await this.context.addInitScript(STEALTH_INIT_SCRIPT);
      this.page = this.context.pages()[0] || (await this.context.newPage());
      this.browser = null;
    } catch {
      this.browser = await chromium.launch({
        headless: !headed,
        args: ['--disable-blink-features=AutomationControlled', '--no-first-run'],
      });
      this.context = await this.browser.newContext({
        viewport: this.viewport,
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      });
      await this.context.addInitScript(STEALTH_INIT_SCRIPT);
      this.page = await this.context.newPage();
    }
    return this.page;
  }

  async setTakeControl(enabled: boolean): Promise<BrowserStateSnapshot> {
    this.takeControl = Boolean(enabled);
    this.cursor = { ...this.cursor, label: this.takeControl ? 'You (Take Control)' : 'Aegis Pilot' };
    this.recordStep(this.takeControl ? 'take_control' : 'release_control', this.takeControl ? 'Human took control of Aegis Browser' : 'Returned control to Aegis Pilot');
    return this.snapshot(true);
  }

  async open(urlOrQuery: string, headed = false): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen(headed);
    const trimmed = (urlOrQuery || '').trim();
    const isUrl = /^https?:\/\//i.test(trimmed) || (/^[a-z0-9-]+(\.[a-z]{2,})(\/|$)/i.test(trimmed) && !/\s/.test(trimmed));
    const normalized = isUrl
      ? /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
      : `https://duckduckgo.com/?q=${encodeURIComponent(trimmed || 'Aegis AI')}`;
    await page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.evaluate(CURSOR_SCRIPT).catch(() => {});
    this.recordStep('open', normalized);
    return this.snapshot(true);
  }

  async goBack(): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    await page.evaluate(CURSOR_SCRIPT).catch(() => {});
    this.recordStep('back', page.url());
    return this.snapshot(true);
  }

  async goForward(): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.goForward({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    await page.evaluate(CURSOR_SCRIPT).catch(() => {});
    this.recordStep('forward', page.url());
    return this.snapshot(true);
  }

  async reload(): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await page.evaluate(CURSOR_SCRIPT).catch(() => {});
    this.recordStep('reload', page.url());
    return this.snapshot(true);
  }

  async pressKey(key: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.keyboard.press(key || 'Enter');
    await page.waitForTimeout(260);
    this.recordStep('press', key || 'Enter');
    return this.snapshot(true);
  }

  async clickAt(x: number, y: number): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const cx = Math.max(1, Math.min(this.viewport.width - 1, Math.round(x)));
    const cy = Math.max(1, Math.min(this.viewport.height - 1, Math.round(y)));
    this.cursor = { ...this.cursor, x: cx, y: cy };
    await page
      .evaluate(([px, py]) => (window as unknown as { __agesMoveCursor?: (a: number, b: number, c: boolean) => void }).__agesMoveCursor?.(px, py, true), [cx, cy])
      .catch(() => {});
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(320);
    this.recordStep('click_at', `(${cx}, ${cy})`);
    return this.snapshot(true);
  }

  async typeText(text: string, submit = false): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    if (text) await page.keyboard.type(text, { delay: 18 });
    if (submit) await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    this.recordStep('type_text', text);
    return this.snapshot(true);
  }

  async snapshot(includeScreenshot = true): Promise<BrowserStateSnapshot> {
    if (!this.page || this.page.isClosed()) {
      return {
        running: false,
        url: '',
        title: 'Aegis Browser (Idle)',
        cursor: this.cursor,
        viewport: this.viewport,
        takeControl: this.takeControl,
        steps: this.steps,
        refs: [],
      };
    }
    await this.page.evaluate(CURSOR_SCRIPT).catch(() => {});
    const refs = await this.page
      .evaluate(() => {
        const nodes = Array.from(
          document.querySelectorAll(
            'a, button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], h1, h2, h3',
          ),
        );
        const result: BrowserDomRef[] = [];
        let idx = 1;
        for (const el of nodes) {
          if (idx > 90) break;
          const rect = el.getBoundingClientRect();
          if (rect.width < 6 || rect.height < 6 || rect.bottom < 0 || rect.top > window.innerHeight + 250) continue;
          const ref = `@b${idx++}`;
          (el as HTMLElement).dataset.agesRef = ref;
          const labelText = (
            el.getAttribute('aria-label') ||
            (el as HTMLInputElement).placeholder ||
            el.getAttribute('title') ||
            el.getAttribute('alt') ||
            el.getAttribute('name') ||
            el.textContent ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80);
          result.push({
            ref,
            tag: el.tagName.toLowerCase(),
            text: labelText,
            role: el.getAttribute('role') || el.tagName.toLowerCase(),
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          });
        }
        return result;
      })
      .catch(() => []);

    this.lastRefs = refs;
    const challengeDetected = await this.page
      .evaluate(() => {
        const bodyText = (document.body?.innerText || '').toLowerCase();
        const hasCaptchaFrame = Boolean(
          document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], #captcha-form'),
        );
        return (
          hasCaptchaFrame ||
          bodyText.includes('unusual traffic from your computer') ||
          bodyText.includes('verify you are human') ||
          bodyText.includes("i'm not a robot")
        );
      })
      .catch(() => false);

    let screenshotDataUrl: string | undefined;
    if (includeScreenshot) {
      const buf = await this.page.screenshot({ type: 'jpeg', quality: 72 }).catch(() => null);
      if (buf) screenshotDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
    }

    return {
      running: true,
      url: this.page.url(),
      title: await this.page.title().catch(() => 'Aegis Browser'),
      cursor: this.cursor,
      viewport: this.viewport,
      takeControl: this.takeControl,
      steps: this.steps,
      refs,
      screenshotDataUrl,
      challengeDetected,
    };
  }

  async click(refOrSelector: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const target = this.lastRefs.find((r) => r.ref === refOrSelector || r.ref === `@${refOrSelector}`);
    if (target) {
      this.cursor = { ...this.cursor, x: target.x, y: target.y };
      await page.evaluate(([x, y]) => (window as unknown as { __agesMoveCursor?: (a: number, b: number, c: boolean) => void }).__agesMoveCursor?.(x, y, true), [target.x, target.y]);
      await page.locator(`[data-ages-ref="${target.ref}"]`).first().click({ timeout: 8000 });
      this.recordStep('click', `${target.ref} (${target.text || target.tag})`);
    } else {
      await page.locator(refOrSelector).first().click({ timeout: 8000 });
      this.recordStep('click', refOrSelector);
    }
    await page.waitForTimeout(320);
    return this.snapshot(true);
  }

  async type(refOrSelector: string, text: string, submit = false): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const target = this.lastRefs.find((r) => r.ref === refOrSelector || r.ref === `@${refOrSelector}`);
    const locator = target ? page.locator(`[data-ages-ref="${target.ref}"]`).first() : page.locator(refOrSelector).first();
    if (target) {
      this.cursor = { ...this.cursor, x: target.x, y: target.y };
      await page.evaluate(([x, y]) => (window as unknown as { __agesMoveCursor?: (a: number, b: number, c: boolean) => void }).__agesMoveCursor?.(x, y, true), [target.x, target.y]);
    }
    await locator.fill(text);
    if (submit) await locator.press('Enter');
    await page.waitForTimeout(320);
    this.recordStep('type', `${refOrSelector}: ${text}`);
    return this.snapshot(true);
  }

  async hover(refOrSelector: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const target = this.lastRefs.find((r) => r.ref === refOrSelector || r.ref === `@${refOrSelector}`);
    if (target) {
      this.cursor = { ...this.cursor, x: target.x, y: target.y };
      await page.evaluate(([x, y]) => (window as unknown as { __agesMoveCursor?: (a: number, b: number, c: boolean) => void }).__agesMoveCursor?.(x, y, false), [target.x, target.y]);
      await page.locator(`[data-ages-ref="${target.ref}"]`).first().hover({ timeout: 8000 });
    } else {
      await page.locator(refOrSelector).first().hover({ timeout: 8000 });
    }
    await page.waitForTimeout(220);
    return this.snapshot(true);
  }

  async drag(fromRefOrSel: string, toRefOrSel: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const fromT = this.lastRefs.find((r) => r.ref === fromRefOrSel || r.ref === `@${fromRefOrSel}`);
    const toT = this.lastRefs.find((r) => r.ref === toRefOrSel || r.ref === `@${toRefOrSel}`);
    const fromLoc = fromT ? page.locator(`[data-ages-ref="${fromT.ref}"]`).first() : page.locator(fromRefOrSel).first();
    const toLoc = toT ? page.locator(`[data-ages-ref="${toT.ref}"]`).first() : page.locator(toRefOrSel).first();
    if (toT) this.cursor = { ...this.cursor, x: toT.x, y: toT.y };
    await fromLoc.dragTo(toLoc, { timeout: 10000 });
    await page.waitForTimeout(280);
    this.recordStep('drag', `${fromRefOrSel} -> ${toRefOrSel}`);
    return this.snapshot(true);
  }

  async selectOption(refOrSelector: string, value: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    const target = this.lastRefs.find((r) => r.ref === refOrSelector || r.ref === `@${refOrSelector}`);
    const locator = target ? page.locator(`[data-ages-ref="${target.ref}"]`).first() : page.locator(refOrSelector).first();
    await locator.selectOption(value, { timeout: 8000 });
    await page.waitForTimeout(240);
    this.recordStep('select', `${refOrSelector} = ${value}`);
    return this.snapshot(true);
  }

  async listTabs(): Promise<Array<{ index: number; url: string; title: string; active: boolean }>> {
    if (!this.context) return [];
    const pages = this.context.pages();
    const out: Array<{ index: number; url: string; title: string; active: boolean }> = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      out.push({ index: i, url: p.url(), title: await p.title().catch(() => ''), active: p === this.page });
    }
    return out;
  }

  async evaluate(script: string): Promise<unknown> {
    const page = await this.ensureOpen();
    return page.evaluate((code) => (0, eval)(code), script.slice(0, 6000));
  }

  async scroll(deltaY = 500): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(240);
    this.recordStep('scroll', `dy=${deltaY}`);
    return this.snapshot(true);
  }

  async extractDomText(): Promise<{ url: string; title: string; text: string }> {
    if (!this.page || this.page.isClosed()) return { url: '', title: '', text: '' };
    const text = await this.page.evaluate(() => document.body?.innerText?.slice(0, 8000) || '');
    return { url: this.page.url(), title: await this.page.title(), text };
  }

  async showSummaryCard(title: string, summary: string, sourceUrl?: string): Promise<BrowserStateSnapshot> {
    const page = await this.ensureOpen();
    await page.evaluate(CURSOR_SCRIPT).catch(() => {});
    await page
      .evaluate(() => {
        const mv = (window as unknown as { __agesMoveCursor?: (x: number, y: number, c: boolean) => void }).__agesMoveCursor;
        mv?.(420, 260, false);
        setTimeout(() => mv?.(640, 410, true), 420);
        setTimeout(() => mv?.(980, 140, false), 880);
      })
      .catch(() => {});
    await page.waitForTimeout(950);

    await page
      .evaluate(
        ({ cardTitle, cardSummary, cardUrl }) => {
          const prev = document.getElementById('__ages-summary-card');
          if (prev) prev.remove();
          const box = document.createElement('div');
          box.id = '__ages-summary-card';
          box.style.cssText = [
            'position:fixed',
            'top:18px',
            'right:18px',
            'width:min(410px, calc(100vw - 36px))',
            'z-index:2147483645',
            'background:rgba(14,14,17,0.95)',
            'backdrop-filter:blur(16px)',
            'border:1px solid rgba(217,107,82,0.5)',
            'border-radius:16px',
            'padding:14px 16px',
            'color:#f6f3ef',
            'font-family:"Segoe UI",system-ui,sans-serif',
            'box-shadow:0 20px 50px rgba(0,0,0,0.65)',
          ].join(';');

          const hdr = document.createElement('div');
          hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;';
          const badge = document.createElement('span');
          badge.textContent = 'AEGIS PILOT · LIVE SUMMARY';
          badge.style.cssText = 'font-size:10px;font-weight:700;letter-spacing:0.06em;color:#d96b52;';
          const closeBtn = document.createElement('button');
          closeBtn.textContent = '×';
          closeBtn.style.cssText =
            'background:rgba(255,255,255,0.08);border:none;color:#ededef;border-radius:999px;width:22px;height:22px;cursor:pointer;font-size:14px;line-height:1;';
          closeBtn.onclick = () => box.remove();
          hdr.appendChild(badge);
          hdr.appendChild(closeBtn);

          const h3 = document.createElement('div');
          h3.textContent = cardTitle;
          h3.style.cssText = 'font-size:13.5px;font-weight:700;color:#ffffff;margin-bottom:6px;line-height:1.3;';

          const body = document.createElement('div');
          body.textContent = cardSummary;
          body.style.cssText = 'font-size:12px;line-height:1.52;color:#d4d4dc;max-height:240px;overflow-y:auto;';

          box.appendChild(hdr);
          box.appendChild(h3);
          box.appendChild(body);

          if (cardUrl) {
            const foot = document.createElement('div');
            foot.textContent = cardUrl;
            foot.style.cssText =
              'margin-top:8px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.08);font-size:10px;color:#8c8c96;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            box.appendChild(foot);
          }
          document.documentElement.appendChild(box);
        },
        { cardTitle: title, cardSummary: summary, cardUrl: sourceUrl || '' },
      )
      .catch(() => {});

    this.cursor = { ...this.cursor, x: 980, y: 140 };
    return this.snapshot(true);
  }

  async close(): Promise<{ ok: boolean }> {
    if (this.context) {
      await this.context.close().catch(() => {});
    }
    if (this.browser) {
      await this.browser.close().catch(() => {});
    }
    this.browser = null;
    this.context = null;
    this.page = null;
    this.lastRefs = [];
    this.takeControl = false;
    this.recordStep('close', 'Browser session closed');
    return { ok: true };
  }
}
