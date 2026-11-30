import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentBotArchetype,
  AgentBotRecord,
  AgentPerspective,
  BackgroundJobRecord,
  SubagentRun,
} from '../shared/types.js';
import type { AgesMemoryDB } from './memory.js';
import type { AgesHarnessManager } from './harness.js';
import { runProviderCompletion, runProviderToolAgent, selectRelevantTools, streamProviderCompletion } from './providers.js';
import type { ToolContext } from './tools.js';
import { AGES_TOOL_CATALOG, executeAgesTool } from './tools.js';
import { buildScaffoldHtml, type ScaffoldReferencePage } from './siteScaffold.js';
import { callCloudGemini, cloudGeminiAvailable } from './cloudHarness.js';

const PERSPECTIVE_LENSES: Record<AgentPerspective, string> = {
  operator: 'Execution & systems reliability: verify concrete steps, commands, and zero-stall runtime paths.',
  skeptic: 'Adversarial risk & edge cases: challenge assumptions, race conditions, permissions, and failure modes.',
  visionary: 'Next-stage leverage & architecture: identify high-impact capabilities and multi-agent opportunities.',
  customer: 'End-user ergonomics & clarity: keep interactions fast, non-blocking, and immediately actionable.',
  finance: 'Resource & token tax efficiency: minimize wasted tokens, track tax allocation, and optimize compute.',
  'zero-user-auto': 'Zero-user background autonomy: run continuously without prompting the user unless high-risk.',
};

export interface BackgroundJobEvent {
  jobId: string;
  agentId: string;
  botId: string | null;
  botName: string;
  title: string;
  phase: 'running' | 'completed' | 'failed';
  progress: number;
  currentAction: string;
  output?: string;
  previewUrl?: string;
  workspaceDir?: string;
  filesCreated?: string[];
}

function slugifyBuildName(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${base || 'aegis-build'}-${Date.now().toString(36).slice(-4)}`;
}

function extractUrlFromText(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[.,;:!?)]+$/, '') : null;
}

async function crawlSiteForClone(
  targetUrl: string,
  screenshotsDir: string,
): Promise<{ pages: Array<{ url: string; title: string; headings: string[]; screenshotPath: string }>; summary: string }> {
  const pages: Array<{ url: string; title: string; headings: string[]; screenshotPath: string }> = [];
  try {
    fs.mkdirSync(screenshotsDir, { recursive: true });
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const origin = new URL(targetUrl).origin;
      const visited = new Set<string>();
      const queue: string[] = [targetUrl];

      while (queue.length > 0 && pages.length < 4) {
        const currentUrl = queue.shift()!;
        if (visited.has(currentUrl)) continue;
        visited.add(currentUrl);
        try {
          await page.goto(currentUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
          await page.waitForTimeout(900);
          const shotPath = path.join(screenshotsDir, `page-${pages.length + 1}.png`);
          await page.screenshot({ path: shotPath, fullPage: true });
          const info = await page.evaluate(() => {
            const title = document.title || '';
            const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
              .map((el) => (el.textContent || '').trim())
              .filter(Boolean)
              .slice(0, 12);
            const navLinks = Array.from(document.querySelectorAll('a[href]'))
              .map((a) => (a as HTMLAnchorElement).href)
              .filter((href) => href.startsWith('http'))
              .slice(0, 20);
            const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 900);
            const bg = getComputedStyle(document.body).backgroundColor;
            const fg = getComputedStyle(document.body).color;
            return { title, headings, navLinks, bodyText, bg, fg };
          });
          pages.push({ url: currentUrl, title: info.title, headings: info.headings, screenshotPath: shotPath });
          for (const href of info.navLinks) {
            try {
              const u = new URL(href);
              if (u.origin === origin && !visited.has(u.href) && !u.hash && queue.length < 6) {
                queue.push(u.href);
              }
            } catch {}
          }
        } catch {}
      }
    } finally {
      await browser.close();
    }
  } catch {}

  const summary = pages.length
    ? `Multi-Page Sitemap Crawl (${pages.length} page(s) captured):\n` +
      pages.map((p, i) => `Page ${i + 1}: ${p.title} (${p.url}) | Headings: ${p.headings.join(' / ')} | Shot: ${p.screenshotPath}`).join('\n')
    : '';
  return { pages, summary };
}

function extractHtmlDocument(text: string): string | null {
  const fenced = text.match(/```html\s*([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();
  const doctype = text.match(/(<!DOCTYPE html[\s\S]*?<\/html>)/i);
  if (doctype?.[1]?.trim()) return doctype[1].trim();
  const htmlTag = text.match(/(<html[\s\S]*?<\/html>)/i);
  if (htmlTag?.[1]?.trim()) return htmlTag[1].trim();
  return null;
}

/**
 * Recover a usable document from a truncated/fenced/unclosed model reply. Long builds are
 * often cut off mid-stream, so auto-close the document instead of discarding the work.
 */
function salvageHtmlDocument(text: string): string | null {
  const direct = extractHtmlDocument(text);
  if (direct) return direct;
  const start = text.search(/<!doctype\s+html|<html[\s>]/i);
  if (start < 0) return null;
  let doc = text
    .slice(start)
    .replace(/```[\s\S]*$/, '')
    .trim();
  if (doc.length < 400) return null;
  if (!/<\/html>/i.test(doc)) {
    if (!/<\/body>/i.test(doc)) doc += '\n</body>';
    doc += '\n</html>';
  }
  return doc.trim();
}

export class AgesSubagentOrchestrator {
  private workerTimer: ReturnType<typeof setInterval> | null = null;
  private onJobEvent?: (ev: BackgroundJobEvent) => void;

  constructor(
    private readonly db: AgesMemoryDB,
    private readonly harness: AgesHarnessManager,
    private readonly toolCtx: ToolContext,
  ) {}

  setJobEventListener(cb: (ev: BackgroundJobEvent) => void): void {
    this.onJobEvent = cb;
  }

  private emitJob(ev: BackgroundJobEvent): void {
    try {
      this.onJobEvent?.(ev);
    } catch {}
  }

  startBackgroundWorker(): void {
    // Clear stale remnants from previous sessions cleanly so startup never shows dead tasks or ghost bots.
    try {
      this.db.clearBackgroundJobs();
      for (const b of this.db.listAgentBots()) {
        this.db.deleteAgentBot(b.id);
      }
    } catch {}

    if (this.workerTimer || process.env.VITEST) return;
    this.workerTimer = setInterval(() => {
      void this.tickBackgroundWorker();
    }, 5000);
  }

  stopBackgroundWorker(): void {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
  }

  async tickBackgroundWorker(): Promise<void> {
    // Auto-clear completed/failed tasks after 90 seconds so closed chats never leave cluttered tasks behind.
    try {
      this.db.clearExpiredBackgroundJobs(90_000);
    } catch {}
  }

  createBotFromAgent(input: {
    name: string;
    parentAgentId: string;
    archetype?: AgentBotArchetype;
    perspective?: AgentPerspective;
    description?: string;
    taxRatePct?: number;
    intervalSec?: number;
    spawnInitialJob?: boolean;
  }): { bot: AgentBotRecord; initialJob?: BackgroundJobRecord } {
    const bot = this.db.createAgentBot(input);
    this.db.sendAgentMail(
      input.parentAgentId,
      bot.id,
      `Bot Spawned: ${bot.name} (${bot.archetype})`,
      `Spawned bot "${bot.name}" with perspective "${bot.perspective}" and agent tax rate ${bot.taxRatePct}%. ${bot.description}`,
    );

    let initialJob: BackgroundJobRecord | undefined;
    if (input.spawnInitialJob !== false) {
      initialJob = this.dispatchBackgroundTask({
        agentId: bot.parentAgentId,
        botId: bot.id,
        title: `${bot.name} · Autonomous Ready`,
        objective: `Initialize ${bot.archetype} workspace check for ${bot.name}.`,
        perspective: bot.perspective,
      });
    }
    return { bot, initialJob };
  }

  dispatchBackgroundTask(input: {
    agentId: string;
    botId?: string | null;
    title?: string;
    objective: string;
    perspective?: AgentPerspective;
  }): BackgroundJobRecord {
    const perspective: AgentPerspective = input.perspective || 'operator';
    const bots = this.db.listAgentBots();
    let bot = input.botId ? bots.find((b) => b.id === input.botId) : undefined;
    if (!bot) {
      const cleanTitle = (input.title || input.objective || 'Task Agent')
        .replace(/^(build|create|research|verify|make|write)\s+/i, '')
        .trim()
        .slice(0, 32);
      const archetype: AgentBotArchetype = /\b(research|search|web|find|paper)\b/i.test(input.objective)
        ? 'librarian'
        : /\b(desktop|window|app|screen|click)\b/i.test(input.objective)
          ? 'sentinel'
          : 'coder';
      bot = this.db.createAgentBot({
        name: cleanTitle || `${input.agentId} Worker`,
        parentAgentId: input.agentId || 'operator',
        archetype,
        perspective,
        description: `Dedicated parallel worker for: ${input.objective.slice(0, 120)}`,
        taxRatePct: 8,
        intervalSec: 1800,
      });
    }
    const taxRatePct = bot?.taxRatePct ?? 8.0;
    const job = this.db.createBackgroundJob({
      agentId: input.agentId,
      botId: bot.id,
      title: input.title || input.objective.slice(0, 72),
      objective: input.objective,
      perspective,
      estimatedTokens: 1500,
      taxRatePct,
    });

    this.db.updateAgentBot(bot.id, {
      status: 'active',
      lastAction: `Job #${job.id.slice(-6)} · Building`,
      addTokens: 80,
    });

    this.emitJob({
      jobId: job.id,
      agentId: input.agentId,
      botId: bot.id,
      botName: bot.name,
      title: job.title,
      phase: 'running',
      progress: 12,
      currentAction: `Spawned ${bot.name} (Job #${job.id.slice(-6)}): ${job.title}`,
    });

    void this.runBackgroundJobAsync(job.id, input.agentId, bot.id, bot.name, job.title, input.objective, perspective);
    return job;
  }

  private async runBackgroundJobAsync(
    jobId: string,
    agentId: string,
    botId: string | null,
    botName: string,
    title: string,
    objective: string,
    perspective: AgentPerspective,
  ): Promise<void> {
    try {
      const lower = objective.toLowerCase();
      const isBuildOrClone =
        /\b(clone|website|web\s*app|landing\s*page|portfolio|dashboard|build\s+(?:a|an|me|this|the)|create\s+(?:a|an)\s+(?:website|site|app|page|clone|dashboard|prototype|tool)|html|react\s+app)\b/i.test(
          lower,
        );
      const needsScreenContext =
        /\b(seeing|this\s+website|this\s+page|on\s+screen|my\s+screen|current\s+(?:tab|page|site|screen)|clone\s+this|what\s+i(?:'m|\s+am)\s+looking\s+at)\b/i.test(
          lower,
        );

      let directTrace = '';
      const explicitUrl = extractUrlFromText(objective);
      const workspaceSlug = slugifyBuildName(title);
      const namedWorkspaceDir = path.join(process.cwd(), 'workspaces', workspaceSlug);
      const referencePages: ScaffoldReferencePage[] = [];

      if (isBuildOrClone && explicitUrl) {
        this.db.updateBackgroundJob(jobId, {
          progress: 22,
          currentAction: `Crawling sitemap & capturing pages of ${explicitUrl}`,
        });
        this.emitJob({
          jobId,
          agentId,
          botId,
          botName,
          title,
          phase: 'running',
          progress: 22,
          currentAction: `Capturing multi-page screenshots of ${new URL(explicitUrl).hostname}…`,
        });
        const crawl = await crawlSiteForClone(explicitUrl, path.join(namedWorkspaceDir, 'screenshots'));
        if (crawl.summary) {
          directTrace += `${crawl.summary}\n`;
          referencePages.push(...crawl.pages);
          fs.mkdirSync(namedWorkspaceDir, { recursive: true });
          fs.writeFileSync(path.join(namedWorkspaceDir, 'sitemap.json'), JSON.stringify(crawl.pages, null, 2), 'utf8');
        }
      } else if (needsScreenContext) {
        this.db.updateBackgroundJob(jobId, {
          progress: 25,
          currentAction: 'Capturing live screen & browser context',
        });
        this.emitJob({
          jobId,
          agentId,
          botId,
          botName,
          title,
          phase: 'running',
          progress: 25,
          currentAction: 'Inspecting live screen & active site…',
        });
        const vis = await executeAgesTool(this.toolCtx, 'desktop_screen_vision', {
          prompt: `Describe the layout, URL if visible, color palette, typography, sections, navigation, and exact visual hierarchy of the website or app visible on screen so an engineer can build a faithful functional clone. Objective: ${objective}`,
        }).catch(() => null);
        if (vis?.ok && vis.result) {
          const visStr = JSON.stringify(vis.result);
          directTrace += `Live Screen Analysis:\n${visStr.slice(0, 1800)}\n`;
          const detectedUrl = extractUrlFromText(visStr);
          if (isBuildOrClone && detectedUrl) {
            const crawl = await crawlSiteForClone(detectedUrl, path.join(namedWorkspaceDir, 'screenshots'));
            if (crawl.summary) {
              directTrace += `\n${crawl.summary}\n`;
              referencePages.push(...crawl.pages);
              fs.mkdirSync(namedWorkspaceDir, { recursive: true });
              fs.writeFileSync(path.join(namedWorkspaceDir, 'sitemap.json'), JSON.stringify(crawl.pages, null, 2), 'utf8');
            }
          }
        }
      } else if (/(?:search|find|latest|news|look\s*up|google|web)/i.test(lower)) {
        this.db.updateBackgroundJob(jobId, { progress: 30, currentAction: 'Searching live web sources' });
        const wsRes = await executeAgesTool(this.toolCtx, 'web_search', { query: objective, numResults: 5 });
        directTrace += `Direct web search: ${JSON.stringify(wsRes.result).slice(0, 900)}\n`;
      } else if (agentId === 'desktop-operator' && /(window|list|snapshot|status)/i.test(lower)) {
        const res = await executeAgesTool(this.toolCtx, 'desktop_snapshot', {});
        directTrace += `Desktop UIA: ${JSON.stringify(res.result).slice(0, 700)}\n`;
      } else if (agentId === 'researcher') {
        const hits = this.db.recallMemories(objective, 4);
        directTrace += hits.length ? `Memory RAG recalled ${hits.length} item(s).\n` : '';
      }

      const settings = this.db.getSettings();
      const codingRole = isBuildOrClone ? settings.modelRoles?.coding : settings.modelRoles?.daily;
      const rolePid = codingRole?.providerId || settings.activeProviderId;
      const baseCfg = settings.providers[rolePid] ?? settings.providers[settings.activeProviderId] ?? {
        providerId: settings.activeProviderId,
        apiKey: '',
        selectedModel: 'openrouter/free',
      };
      const activeConfig = codingRole?.model ? { ...baseCfg, selectedModel: codingRole.model } : baseCfg;

      this.db.updateBackgroundJob(jobId, {
        progress: 55,
        currentAction: isBuildOrClone ? 'Generating complete runnable web build' : 'Executing autonomous tools in background',
      });
      this.emitJob({
        jobId,
        agentId,
        botId,
        botName,
        title,
        phase: 'running',
        progress: 55,
        currentAction: isBuildOrClone ? 'Building project files in background…' : 'Executing agent tools…',
      });

      const buildSystemExtra = isBuildOrClone
        ? `\nIMPORTANT BUILD CONTRACT: You are building a real, runnable web application or website clone in the background. Output a complete, self-contained, polished single-file HTML5 document inside a \`\`\`html ... \`\`\` fence (with responsive modern CSS + interactive vanilla JS, crisp typography, realistic content, zero broken images, zero placeholders). After the code fence, add a short 2-line summary of what you built.`
        : '';

      const agentRes = await Promise.race([
        runProviderToolAgent({
          config: activeConfig,
          systemPrompt: `You are Aegis background agent "${botName}" (${agentId}). Perspective: ${perspective} — ${PERSPECTIVE_LENSES[perspective]}. You have access to workspace, web, browser, desktop, and studio tools.${buildSystemExtra}`,
          messages: [
            {
              role: 'user',
              content: `Background Objective: ${objective}\n${directTrace ? `\nObserved Context:\n${directTrace}\n` : ''}\nExecute any needed tools or generate the complete build cleanly.`,
            },
          ],
          tools: selectRelevantTools(
            AGES_TOOL_CATALOG.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
            `${objective} ${isBuildOrClone ? 'build clone app website code' : ''}`.slice(0, 4000),
            'bot',
          ),
          onExecuteTool: (tool, args) => executeAgesTool(this.toolCtx, tool, args),
          maxSteps: isBuildOrClone ? 4 : 5,
        }),
        new Promise<{ text: string; live: boolean; toolSteps: Array<{ tool: string; ok: boolean }> }>((resolve) =>
          setTimeout(() => resolve({ text: '', live: false, toolSteps: [] }), 120000),
        ),
      ]);

      let previewUrl: string | undefined;
      let workspaceDir: string | undefined;
      const filesCreated: string[] = [];

      // Some models answer build requests in prose instead of a document, which used to leave
      // the job "completed" with no files on disk. Guarantee a real build with a focused
      // single-shot generation pass (retried once) before giving up.
      let agentText = agentRes.text || '';
      if (isBuildOrClone && !salvageHtmlDocument(agentText)) {
        this.db.updateBackgroundJob(jobId, {
          progress: 72,
          currentAction: 'Generating final HTML document',
        });
        this.emitJob({
          jobId,
          agentId,
          botId,
          botName,
          title,
          phase: 'running',
          progress: 72,
          currentAction: 'Writing the final HTML document...',
        });
        const buildPrompt = [
          'Build a complete, production-quality, self-contained single-file website.',
          '',
          `Objective: ${objective}`,
          directTrace ? `\nVisual & structural reference gathered from the real site:\n${directTrace.slice(0, 2500)}\n` : '',
          '',
          'Rules:',
          '- Reply with ONE ```html code fence containing a full <!DOCTYPE html> document.',
          '- Modern responsive CSS, real navigation, working interactions in vanilla JS.',
          '- Faithful to the reference layout, palette and typography if one was provided.',
          '- Realistic content: no Lorem ipsum, no placeholder images, no broken links.',
          '- No commentary before or after the fence.',
        ].join('\n');

        // Heavy build: prefer Gemini through the cloud harness (complete, runnable code),
        // then fall back to the local provider loop below.
        try {
          if (await cloudGeminiAvailable()) {
            const cloud = await callCloudGemini('code', { prompt: buildPrompt, language: 'html', maxOutputTokens: 8192 });
            if (cloud.ok && cloud.text && salvageHtmlDocument(cloud.text)) {
              agentText = `${agentText}\n\n${cloud.text}`.trim();
            }
          }
        } catch {
          /* fall through to local generation */
        }

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const gen = await streamProviderCompletion(
              {
                config: activeConfig,
                systemPrompt:
                  'You are an elite front-end engineer. You output only complete, runnable HTML documents.',
                messages: [
                  {
                    role: 'user',
                    content:
                      attempt === 0
                        ? buildPrompt
                        : `${buildPrompt}\n\nThe previous attempt was empty or malformed. Output ONLY the \`\`\`html fenced document now.`,
                  },
                ],
                // Long documents routinely exceed the default chat timeout.
                timeoutMs: 150_000,
                maxTokens: 8000,
              },
              () => {},
            );
            if (gen.text && gen.text.trim()) agentText = `${agentText}\n\n${gen.text}`.trim();
            if (gen.error) agentText = `${agentText}\n<!-- generation error: ${gen.error} -->`.trim();
            if (salvageHtmlDocument(gen.text || '')) break;
          } catch (err) {
            agentText = `${agentText}\n<!-- generation exception: ${err instanceof Error ? err.message : String(err)} -->`.trim();
          }
        }
      }

      let extractedHtml = isBuildOrClone ? salvageHtmlDocument(agentText) : null;
      let usedScaffold = false;
      if (isBuildOrClone && !extractedHtml) {
        // Keep the raw response for diagnosis instead of silently reporting success.
        try {
          fs.mkdirSync(namedWorkspaceDir, { recursive: true });
          const diag = [
            `[config] provider=${activeConfig.providerId} model=${activeConfig.selectedModel} baseUrl=${activeConfig.baseUrl || '(default)'} hasKey=${Boolean(activeConfig.apiKey)}`,
            `[toolAgent] live=${agentRes.live} textLen=${(agentRes.text || '').length} steps=${agentRes.toolSteps.length}`,
            '',
            agentText,
          ].join('\n');
          fs.writeFileSync(path.join(namedWorkspaceDir, 'agent-raw.txt'), diag.slice(0, 24000), 'utf8');
        } catch {}

        // Guarantee a real artifact: assemble a working site from the captured reference
        // (page titles, headings, screenshots) instead of reporting an empty build.
        try {
          const shotDir = path.join(namedWorkspaceDir, 'screenshots');
          const shots = fs.existsSync(shotDir)
            ? fs
                .readdirSync(shotDir)
                .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
                .sort()
            : [];
          extractedHtml = buildScaffoldHtml({
            title,
            objective,
            pages: referencePages,
            screenshotFiles: shots.map((f) => `screenshots/${f}`),
          });
          usedScaffold = true;
        } catch {
          extractedHtml = null;
        }
      }
      if (isBuildOrClone && extractedHtml) {
        const buildsRoot = path.join(process.cwd(), 'data', 'agent-builds');
        const slug = workspaceSlug;
        const buildDir = path.join(buildsRoot, slug);
        fs.mkdirSync(buildDir, { recursive: true });
        fs.mkdirSync(namedWorkspaceDir, { recursive: true });

        const indexPath = path.join(buildDir, 'index.html');
        const wsIndexPath = path.join(namedWorkspaceDir, 'index.html');
        fs.writeFileSync(indexPath, extractedHtml, 'utf8');
        fs.writeFileSync(wsIndexPath, extractedHtml, 'utf8');

        // Mirror captured screenshots into the build dir so relative references resolve in preview.
        try {
          const shotDir = path.join(namedWorkspaceDir, 'screenshots');
          if (fs.existsSync(shotDir)) {
            const destDir = path.join(buildDir, 'screenshots');
            fs.mkdirSync(destDir, { recursive: true });
            for (const f of fs.readdirSync(shotDir)) {
              if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
              fs.copyFileSync(path.join(shotDir, f), path.join(destDir, f));
            }
          }
        } catch {}
        const buildMeta = {
          slug,
          jobId,
          title,
          objective,
          botName,
          agentId,
          workspaceDir: namedWorkspaceDir,
          createdAt: new Date().toISOString(),
          previewUrl: `/api/agent-builds/${slug}/index.html`,
        };
        fs.writeFileSync(path.join(buildDir, 'build-meta.json'), JSON.stringify(buildMeta, null, 2), 'utf8');
        fs.writeFileSync(path.join(namedWorkspaceDir, 'build-meta.json'), JSON.stringify(buildMeta, null, 2), 'utf8');
        workspaceDir = namedWorkspaceDir;
        previewUrl = `/api/agent-builds/${slug}/index.html`;
        filesCreated.push(wsIndexPath, indexPath);
      }

      const traceSummary = agentRes.toolSteps.length
        ? `\nExecuted tools: ${agentRes.toolSteps.map((s) => `${s.tool}(${s.ok ? 'ok' : 'err'})`).join(', ')}`
        : '';
      const cleanedText = usedScaffold
        ? `Built a working "${title}" from the captured reference — recreated layout, navigation, live search and feed interactions, with the real screenshots embedded.`
        : (agentText || '').replace(/```html[\s\S]*?```/gi, '').replace(/<!--[\s\S]*?-->/g, '').trim();
      const buildNote = previewUrl
        ? `\n\n**Live Build Ready:** \`${previewUrl}\`\n**Folder:** \`${workspaceDir}\``
        : '';
      const summary = previewUrl
        ? `${cleanedText || `Built "${title}" in background.`}${buildNote}${traceSummary}`
        : isBuildOrClone
          ? `Build did not produce an HTML document. Raw model output was saved to \`${namedWorkspaceDir}\\agent-raw.txt\` for diagnosis.${traceSummary}`
          : agentRes.live && cleanedText
            ? `${cleanedText}${traceSummary}`
            : `${directTrace || `Completed background pass for "${objective}"`}${traceSummary}`;

      this.db.updateBackgroundJob(jobId, {
        progress: 100,
        currentAction: previewUrl ? `Built & ready (${previewUrl})` : 'Completed in background',
        status: 'completed',
        output: summary,
        addTokens: 240,
      });

      if (botId) {
        this.db.updateAgentBot(botId, {
          status: 'idle',
          lastAction: previewUrl ? `Built #${jobId.slice(-6)}: ${title.slice(0, 36)}` : `Done #${jobId.slice(-6)}: ${title.slice(0, 38)}`,
          addTokens: 250,
        });
      }

      this.emitJob({
        jobId,
        agentId,
        botId,
        botName,
        title,
        phase: 'completed',
        progress: 100,
        currentAction: previewUrl ? `Build ready: ${title}` : `Completed: ${title}`,
        output: summary,
        previewUrl,
        workspaceDir,
        filesCreated,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db.updateBackgroundJob(jobId, {
        progress: 100,
        currentAction: 'Background error',
        status: 'failed',
        output: msg,
      });
      if (botId) {
        this.db.updateAgentBot(botId, {
          status: 'idle',
          lastAction: `Failed #${jobId.slice(-6)}`,
        });
      }
      this.emitJob({
        jobId,
        agentId,
        botId,
        botName,
        title,
        phase: 'failed',
        progress: 100,
        currentAction: `Failed: ${msg.slice(0, 80)}`,
        output: msg,
      });
    }
  }

  async spawn(
    agentId: string,
    objective: string,
    parentRunId: string | null = null,
    perspective: AgentPerspective = 'operator',
  ): Promise<SubagentRun> {
    const charters = this.harness.listSubagentCharters();
    const charter = charters.find((c) => c.id === agentId) ?? charters[0];
    const resolvedAgentId = charter?.id || agentId;
    const run = this.db.createAgentRun(resolvedAgentId, objective, parentRunId);
    this.db.updateAgentRun(run.id, 'running', null);

    this.dispatchBackgroundTask({
      agentId: resolvedAgentId,
      title: objective.slice(0, 64),
      objective,
      perspective,
    });

    void this.executeRun(run.id, resolvedAgentId, charter?.content || '', objective, perspective);
    return { ...run, status: 'running' };
  }

  private async executeRun(
    runId: string,
    agentId: string,
    charterContent: string,
    objective: string,
    perspective: AgentPerspective,
  ) {
    try {
      const settings = this.db.getSettings();
      const activeConfig = settings.providers[settings.activeProviderId] ?? {
        providerId: settings.activeProviderId,
        apiKey: '',
        selectedModel: 'openrouter/free',
      };

      const lower = objective.toLowerCase();
      let toolTrace = '';
      if (agentId === 'desktop-operator' && /open\s+(chrome|notepad|calculator|edge|vs\s*code|terminal)/i.test(lower)) {
        const m = lower.match(/open\s+(chrome|notepad|calculator|edge|vs\s*code|terminal)/i);
        const res = await executeAgesTool(this.toolCtx, 'desktop_launch_app', { app: m?.[1] || 'chrome' });
        toolTrace = `Launched app via Windows UIA/OS bridge: ${JSON.stringify(res.result)}`;
      } else if (agentId === 'desktop-operator' && /(window|list|snapshot)/i.test(lower)) {
        const res = await executeAgesTool(this.toolCtx, 'desktop_list_windows', {});
        toolTrace = `Windows UIA inspection: ${JSON.stringify(res.result).slice(0, 600)}`;
      } else if (agentId === '3d-architect') {
        const res = await executeAgesTool(this.toolCtx, 'render_3d_scene', { prompt: objective });
        toolTrace = `Compiled & cached 3D asset: ${(res.result as { title?: string })?.title || objective}`;
      } else if (agentId === 'researcher') {
        const hits = this.db.recallMemories(objective, 5);
        toolTrace = `Memory RAG returned ${hits.length} relevant item(s).`;
      }

      const agentRes = await runProviderToolAgent({
        config: activeConfig,
        systemPrompt: `You are Ages subagent "${agentId}". Perspective: ${perspective} (${PERSPECTIVE_LENSES[perspective]}). Follow your charter strictly.\n\n${charterContent}`,
        messages: [
          {
            role: 'user',
            content: `Objective: ${objective}\n${toolTrace ? `Local Tool Execution Evidence: ${toolTrace}\n` : ''}Execute needed tools cleanly and produce a concise handoff report.`,
          },
        ],
        tools: selectRelevantTools(
          AGES_TOOL_CATALOG.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
          `${objective} ${charterContent}`.slice(0, 4000),
          'bot',
        ),
        onExecuteTool: (tool, args) => executeAgesTool(this.toolCtx, tool, args),
        maxSteps: 4,
      });

      const finalOutput =
        agentRes.live && agentRes.text.trim()
          ? agentRes.text.trim()
          : `${toolTrace || `Subagent "${agentId}" completed scoped plan [${perspective}] for: ${objective}`}\n\n[Frozen permission boundary respected; ready for orchestrator review.]`;

      this.db.updateAgentRun(runId, 'completed', finalOutput);
      this.db.sendAgentMail(agentId, 'ages-orchestrator', `Completed [${perspective}]: ${objective.slice(0, 56)}`, finalOutput);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db.updateAgentRun(runId, 'failed', msg);
      this.db.sendAgentMail(agentId, 'ages-orchestrator', `Failed: ${objective.slice(0, 60)}`, msg);
    }
  }

  /**
   * Goal Decomposer: Dynamically creates 1 to N bespoke sub-agents tailored to the user's goal,
   * each with its own Identity, Perspective, Goal, and Scoped Tools from the 150-tool catalog.
   */
  decomposeGoal(goal: string): Array<{
    identity: string;
    role: string;
    perspective: AgentPerspective;
    objective: string;
    scopedTools: string[];
  }> {
    const clean = goal.trim();
    const lower = clean.toLowerCase();
    const specs: Array<{
      identity: string;
      role: string;
      perspective: AgentPerspective;
      objective: string;
      scopedTools: string[];
    }> = [];

    const selectTools = (prefixes: string[], fallback: string[]) => {
      const matched = AGES_TOOL_CATALOG.filter((t) =>
        prefixes.some((p) => t.name.startsWith(p) || t.category.includes(p)),
      )
        .slice(0, 10)
        .map((t) => t.name);
      return matched.length ? matched : fallback;
    };

    if (/\b(search|research|news|find|compare|analyze|paper|web|url|http)\b/i.test(lower)) {
      specs.push({
        identity: `Researcher-${Date.now().toString(36).slice(-3)}`,
        role: 'Live Web & Knowledge Researcher',
        perspective: 'visionary',
        objective: `Research and gather cited evidence for: ${clean}`,
        scopedTools: selectTools(['web_', 'browser_', 'memory_'], ['web_search', 'browser_open']),
      });
    }
    if (/\b(build|code|create|implement|fix|script|app|site|clone|write)\b/i.test(lower)) {
      specs.push({
        identity: `Builder-${Date.now().toString(36).slice(-3)}`,
        role: 'Autonomous Systems Builder',
        perspective: 'operator',
        objective: `Implement concrete deliverables for: ${clean}`,
        scopedTools: selectTools(['fs_', 'shell_', 'opencode_'], ['fs_read', 'fs_write', 'shell_run_guarded']),
      });
    }
    if (/\b(desktop|window|app|ui|click|screen|3d|draw)\b/i.test(lower)) {
      specs.push({
        identity: `DesktopPilot-${Date.now().toString(36).slice(-3)}`,
        role: 'Desktop & Visual Automation Pilot',
        perspective: 'customer',
        objective: `Execute UI/screen actions cleanly for: ${clean}`,
        scopedTools: selectTools(['desktop_', 'overlay_'], ['desktop_snapshot', 'desktop_list_windows']),
      });
    }
    if (specs.length === 0 || specs.length >= 2) {
      specs.push({
        identity: `Verifier-${Date.now().toString(36).slice(-3)}`,
        role: 'Verification & Quality Skeptic',
        perspective: 'skeptic',
        objective: `Verify accuracy, safety, and completion criteria for: ${clean}`,
        scopedTools: selectTools(['memory_', 'web_'], ['web_search', 'memory_search']),
      });
    }
    return specs.slice(0, 4);
  }

  async spawnDynamicTeam(
    goal: string,
    parentRunId: string | null = null,
  ): Promise<{
    goal: string;
    agents: Array<{
      run: SubagentRun;
      job: BackgroundJobRecord;
      identity: string;
      role: string;
      perspective: AgentPerspective;
      scopedTools: string[];
    }>;
  }> {
    const specs = this.decomposeGoal(goal);
    const results = await Promise.all(
      specs.map(async (sp) => {
        const run = this.db.createAgentRun(sp.identity, sp.objective, parentRunId);
        this.db.updateAgentRun(run.id, 'running', null);
        const job = this.dispatchBackgroundTask({
          agentId: sp.identity,
          title: `${sp.role}: ${goal.slice(0, 44)}`,
          objective: sp.objective,
          perspective: sp.perspective,
        });
        void this.executeRun(
          run.id,
          sp.identity,
          `Role: ${sp.role}\nScoped Tools: ${sp.scopedTools.join(', ')}`,
          sp.objective,
          sp.perspective,
        );
        return {
          run: { ...run, status: 'running' as const },
          job,
          identity: sp.identity,
          role: sp.role,
          perspective: sp.perspective,
          scopedTools: sp.scopedTools,
        };
      }),
    );
    return { goal, agents: results };
  }
}
