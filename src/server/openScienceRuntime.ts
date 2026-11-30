import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import type { AgesMemoryDB } from './memory.js';

export interface OpenScienceRuntimeStatus {
  ok: boolean;
  status: 'running' | 'starting' | 'stopped' | 'error';
  port: number;
  url: string;
  pid: number | null;
  managed: boolean;
  repoDir: string;
  bunPath: string | null;
  version: string | null;
  syncedProviders: string[];
  lastError: string | null;
  logsTail: string[];
}

const PROVIDER_ID_MAP: Record<string, string> = {
  google: 'google',
  gemini: 'google',
  openrouter: 'openrouter',
  openai: 'openai',
  anthropic: 'anthropic',
  groq: 'groq',
  deepseek: 'deepseek',
  mistral: 'mistral',
  xai: 'xai',
  nvidia: 'nvidia',
  cerebras: 'cerebras',
  together: 'togetherai',
  fireworks: 'fireworks-ai',
  perplexity: 'perplexity',
  cohere: 'cohere',
  moonshot: 'moonshotai',
  qwen: 'alibaba',
};

export class OpenScienceRuntimeManager {
  readonly port: number;
  readonly repoDir: string;
  private child: ChildProcess | null = null;
  private startingPromise: Promise<void> | null = null;
  private logs: string[] = [];
  private lastError: string | null = null;
  private syncedProviders: string[] = [];
  private lastVersion: string | null = null;

  constructor(private readonly db: AgesMemoryDB, opts?: { port?: number; repoDir?: string }) {
    this.port = Number(opts?.port || process.env.AGES_OPENSCIENCE_PORT || 4328);
    const candidates = [
      opts?.repoDir,
      resolve(process.cwd(), 'reference-repos', 'OpenScience'),
      'D:\\Ages\\reference-repos\\OpenScience',
    ].filter((x): x is string => Boolean(x));
    // An explicit override wins even when the directory does not exist, so the
    // missing-backend guard is reachable instead of silently falling back to a
    // real checkout. Tests use this to prove `start` refuses rather than spawns.
    const envRepo = process.env.AGES_OPENSCIENCE_REPO?.trim();
    this.repoDir =
      envRepo || candidates.find((p) => existsSync(p)) || 'D:\\Ages\\reference-repos\\OpenScience';
  }

  get baseUrl(): string {
    return ['http', '://127.0.0.1:', String(this.port)].join('');
  }

  private pushLog(line: string) {
    const clean = line.trim();
    if (!clean) return;
    this.logs.push(clean.slice(0, 400));
    if (this.logs.length > 50) this.logs.splice(0, this.logs.length - 50);
  }

  resolveBunPath(): string | null {
    const userProfile = process.env.USERPROFILE || '';
    const candidates = [
      process.env.AGES_BUN_PATH || '',
      userProfile ? join(userProfile, '.bun', 'bin', 'bun.exe') : '',
      'C:\\Users\\MOHIT SHARMA\\.bun\\bin\\bun.exe',
    ].filter(Boolean);

    for (const c of candidates) {
      if (existsSync(c)) return c;
    }

    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const out = execFileSync(cmd, ['bun'], { encoding: 'utf8', timeout: 2500 }).trim();
      const first = out.split(/\r?\n/)[0]?.trim();
      if (first && existsSync(first)) return first;
    } catch {}
    return null;
  }

  async checkHealth(): Promise<{ healthy: boolean; version: string | null; runId?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/global/health`, {
        signal: AbortSignal.timeout(1800),
      });
      if (!res.ok) return { healthy: false, version: null };
      const data = (await res.json()) as { healthy?: boolean; version?: string; runId?: string };
      if (data.healthy) {
        this.lastVersion = data.version || 'local';
        return { healthy: true, version: this.lastVersion, runId: data.runId };
      }
      return { healthy: false, version: null };
    } catch {
      return { healthy: false, version: null };
    }
  }

  async getStatus(): Promise<OpenScienceRuntimeStatus> {
    const bunPath = this.resolveBunPath();
    const health = await this.checkHealth();
    const status: OpenScienceRuntimeStatus['status'] = health.healthy
      ? 'running'
      : this.startingPromise
        ? 'starting'
        : this.lastError
          ? 'error'
          : 'stopped';
    return {
      ok: health.healthy,
      status,
      port: this.port,
      url: this.baseUrl,
      pid: this.child?.pid ?? null,
      managed: Boolean(this.child && !this.child.killed),
      repoDir: this.repoDir,
      bunPath,
      version: health.version || this.lastVersion,
      syncedProviders: this.syncedProviders,
      lastError: health.healthy ? null : this.lastError,
      logsTail: this.logs.slice(-20),
    };
  }

  async syncProviderKeys(): Promise<{ ok: boolean; synced: string[]; skipped: string[] }> {
    const health = await this.checkHealth();
    if (!health.healthy) {
      return { ok: false, synced: [], skipped: ['server-offline'] };
    }
    const settings = this.db.getSettings();
    const providers = settings.providers || {};
    const synced: string[] = [];
    const skipped: string[] = [];

    for (const [agesId, cfg] of Object.entries(providers)) {
      const key = String(cfg?.apiKey || '').trim();
      if (!key) continue;
      const targetId = PROVIDER_ID_MAP[agesId.toLowerCase()] || agesId.toLowerCase();
      try {
        const res = await fetch(`${this.baseUrl}/auth/${encodeURIComponent(targetId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'api', key }),
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          synced.push(targetId);
        } else {
          skipped.push(`${targetId}:${res.status}`);
        }
      } catch {
        skipped.push(`${targetId}:err`);
      }
    }

    // Ensure onboarding wizard stays bypassed in OpenScience preferences
    try {
      await fetch(`${this.baseUrl}/settings/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desktop_onboarding_version: 2, desktop_onboarding_step: 'done' }),
        signal: AbortSignal.timeout(3000),
      });
    } catch {}

    // On Windows (win32), OpenScience has no native OS sandbox backend and defaults to refusing ALL local stdio MCP servers.
    // Set sandbox.onUnavailable='allow' automatically on win32 so aegis-science-tools, alphafold2, and bio-tools MCPs connect cleanly!
    if (process.platform === 'win32') {
      try {
        await fetch(`${this.baseUrl}/settings/sandbox`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ onUnavailable: 'allow' }),
          signal: AbortSignal.timeout(4000),
        }).catch(() => {});
      } catch {}
    }

    // Auto-register & connect the built-in Aegis Science MCP server so the AI natively sees
    // ESMFold, AlphaFold 2, RCSB PDB, OpenAlex/arXiv/PubMed papers, bio.tools & PhysiCell Disease Lab!
    try {
      const mcpCandidates = [
        join(process.cwd(), 'scripts', 'aegis-science-mcp.mjs'),
        'D:\\Ages\\scripts\\aegis-science-mcp.mjs',
      ];
      const mcpScript = mcpCandidates.find((p) => existsSync(p));
      if (mcpScript) {
        await fetch(`${this.baseUrl}/mcp/aegis-science-tools/config`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            config: { type: 'local', command: ['node', mcpScript], enabled: true },
            scope: 'global',
          }),
          signal: AbortSignal.timeout(6000),
        }).catch(() => {});
        await fetch(`${this.baseUrl}/mcp/aegis-science-tools/connect`, {
          method: 'POST',
          signal: AbortSignal.timeout(8000),
        }).catch(() => {});
      }
    } catch {}

    this.syncedProviders = [...new Set(synced)];
    return { ok: true, synced: this.syncedProviders, skipped };
  }

  async ensureStarted(): Promise<OpenScienceRuntimeStatus> {
    const existing = await this.checkHealth();
    if (existing.healthy) {
      if (this.syncedProviders.length === 0) {
        await this.syncProviderKeys().catch(() => undefined);
      }
      return this.getStatus();
    }

    if (this.startingPromise) {
      // Join the in-flight attempt, then report its settled state.
      await this.startingPromise;
      return this.getStatus();
    }

    // Run the attempt, then report its settled state. getStatus() awaits a
    // health probe, so calling it from inside the attempt would resume after
    // the marker is set and misreport a finished failure as 'starting'.
    const attempt = (async () => {
      this.lastError = null;
      const bunPath = this.resolveBunPath();
      if (!bunPath) {
        this.lastError = 'Bun runtime not found. Install Bun (~/.bun/bin/bun.exe) to run Ages Science.';
        return;
      }
      const cliDir = join(this.repoDir, 'backend', 'cli');
      if (!existsSync(join(cliDir, 'src', 'index.ts'))) {
        this.lastError = `OpenScience backend missing at ${cliDir}`;
        return;
      }

      const env = {
        ...process.env,
        PATH: `${join(bunPath, '..')};${process.env.PATH || ''}`,
      };
      this.pushLog(`Spawning Ages Science (OpenScience) on port ${this.port}...`);
      const child = spawn(
        bunPath,
        [
          '--no-env-file',
          'run',
          '--cwd',
          cliDir,
          '--conditions=browser',
          'src/index.ts',
          'serve',
          '--port',
          String(this.port),
        ],
        {
          cwd: this.repoDir,
          env,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      this.child = child;
      child.stdout?.on('data', (buf: Buffer) => {
        for (const line of buf.toString('utf8').split(/\r?\n/)) this.pushLog(line);
      });
      child.stderr?.on('data', (buf: Buffer) => {
        for (const line of buf.toString('utf8').split(/\r?\n/)) this.pushLog(`[err] ${line}`);
      });
      child.on('exit', (code) => {
        this.pushLog(`Ages Science runtime exited (code ${code ?? 'null'})`);
        if (this.child === child) this.child = null;
      });

      for (let i = 0; i < 40; i++) {
        if (child.exitCode !== null) {
          this.lastError = `Ages Science exited early (code ${child.exitCode})`;
          break;
        }
        const h = await this.checkHealth();
        if (h.healthy) {
          await this.syncProviderKeys().catch(() => undefined);
          return;
        }
        await new Promise((r) => setTimeout(r, 400));
      }

      if (!this.lastError) {
        this.lastError = `Timed out waiting for Ages Science on port ${this.port}`;
      }
      return;
    })();
    this.startingPromise = attempt;

    try {
      await attempt;
    } finally {
      if (this.startingPromise === attempt) this.startingPromise = null;
    }
    return this.getStatus();
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {}
    }
    if (process.platform === 'win32') {
      try {
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Get-NetTCPConnection -LocalPort ${this.port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }`,
          ],
          { windowsHide: true, stdio: 'ignore', timeout: 4000 },
        );
      } catch {}
    }
  }

  async getPreferences(): Promise<{ ok: boolean; preferences: Record<string, unknown> | null }> {
    const health = await this.checkHealth();
    if (!health.healthy) return { ok: false, preferences: null };
    try {
      const res = await fetch(`${this.baseUrl}/settings/preferences`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return { ok: false, preferences: null };
      const data = (await res.json()) as Record<string, unknown>;
      return { ok: true, preferences: data };
    } catch {
      return { ok: false, preferences: null };
    }
  }

  async updatePreferences(patch: Record<string, unknown>): Promise<{ ok: boolean; preferences: Record<string, unknown> | null }> {
    const health = await this.checkHealth();
    if (!health.healthy) return { ok: false, preferences: null };
    try {
      const res = await fetch(`${this.baseUrl}/settings/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return { ok: false, preferences: null };
      const data = (await res.json()) as Record<string, unknown>;
      return { ok: true, preferences: data };
    } catch {
      return { ok: false, preferences: null };
    }
  }

  async restart(): Promise<OpenScienceRuntimeStatus> {
    await this.stop();
    await new Promise((r) => setTimeout(r, 500));
    this.syncedProviders = [];
    return this.ensureStarted();
  }
}
