import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const DEFAULT_LOCAL_CALLBACK =
  process.env.AEGIS_OAUTH_CALLBACK || `${'http'}://${'localhost'}:4320/api/gateway/oauth/callback`;

export interface GatewayUser {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'member';
  plan: 'free' | 'pro' | 'unlimited';
  apiKey: string;
  monthlyTokenLimit: number;
  monthlyToolLimit: number;
  enabled: boolean;
  createdAt: string;
}

export interface GatewayOAuthApp {
  provider: string;
  displayName: string;
  authUrl: string;
  tokenUrl: string;
  scopes: string[];
  clientId: string;
  hasClientSecret: boolean;
  configured: boolean;
  updatedAt: string;
}

export interface GatewayOAuthConnection {
  id: string;
  userId: string;
  provider: string;
  accountEmail: string;
  scopes: string[];
  connectedAt: string;
  expiresAt: string | null;
  status: 'connected' | 'expired';
}

export interface GatewayUsageEvent {
  id: string;
  userId: string;
  eventType: 'llm' | 'tool' | 'oauth' | 'stt' | 'tts';
  provider: string;
  modelOrTool: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  status: 'ok' | 'error' | 'rate_limited';
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface GatewayUserUsageSummary {
  user: GatewayUser;
  tokensUsedThisMonth: number;
  toolCallsThisMonth: number;
  llmCallsThisMonth: number;
  estimatedCostUsd: number;
  tokenPct: number;
  toolPct: number;
  connectedProviders: string[];
}

interface ProviderTemplate {
  provider: string;
  displayName: string;
  authUrl: string;
  tokenUrl: string;
  scopes: string[];
}

export const BUILTIN_OAUTH_PROVIDERS: ProviderTemplate[] = [
  {
    provider: 'google',
    displayName: 'Google Workspace',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'openid',
      'email',
      'profile',
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/drive.file',
    ],
  },
  {
    provider: 'github',
    displayName: 'GitHub',
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:user', 'user:email', 'workflow'],
  },
  {
    provider: 'canva',
    displayName: 'Canva',
    authUrl: 'https://www.canva.com/api/oauth/authorize',
    tokenUrl: 'https://api.canva.com/rest/v1/oauth/token',
    scopes: ['design:content:read', 'design:content:write', 'asset:read', 'asset:write'],
  },
  {
    provider: 'slack',
    displayName: 'Slack',
    authUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scopes: ['channels:read', 'chat:write', 'users:read'],
  },
  {
    provider: 'notion',
    displayName: 'Notion',
    authUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scopes: ['read_content', 'update_content', 'insert_content'],
  },
  {
    provider: 'linear',
    displayName: 'Linear',
    authUrl: 'https://linear.app/oauth/authorize',
    tokenUrl: 'https://api.linear.app/oauth/token',
    scopes: ['read', 'write', 'issues:create'],
  },
  {
    provider: 'figma',
    displayName: 'Figma',
    authUrl: 'https://www.figma.com/oauth',
    tokenUrl: 'https://api.figma.com/v1/oauth/token',
    scopes: ['files:read'],
  },
  {
    provider: 'microsoft',
    displayName: 'Microsoft 365',
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['openid', 'profile', 'email', 'Mail.ReadWrite', 'Calendars.ReadWrite', 'Files.ReadWrite'],
  },
];

const MODEL_COST_PER_1M: Record<string, { in: number; out: number }> = {
  'openrouter/free': { in: 0, out: 0 },
  'nvidia/nemotron': { in: 0, out: 0 },
  'groq-whisper': { in: 0.04, out: 0 },
  'gpt-4o': { in: 2.5, out: 10 },
  'claude-sonnet': { in: 3.0, out: 15 },
  'gemini-2.5-pro': { in: 1.25, out: 5 },
};

function estimateUsd(model: string, inputTokens: number, outputTokens: number): number {
  const lower = (model || '').toLowerCase();
  for (const [prefix, rate] of Object.entries(MODEL_COST_PER_1M)) {
    if (lower.includes(prefix)) {
      return Number((((inputTokens * rate.in) + (outputTokens * rate.out)) / 1_000_000).toFixed(6));
    }
  }
  return Number((((inputTokens * 0.25) + (outputTokens * 0.75)) / 1_000_000).toFixed(6));
}

export class AegisGatewayManager {
  private readonly db: DatabaseSync;
  private readonly encKey: Buffer;
  private readonly pendingStates = new Map<
    string,
    { userId: string; provider: string; codeVerifier: string; redirectUri: string; createdAt: number }
  >();

  constructor(db: DatabaseSync, secretSeed = process.env.AEGIS_GATEWAY_SECRET || 'aegis-local-vault-key-v1') {
    this.db = db;
    this.encKey = createHash('sha256').update(secretSeed).digest();
    this.migrate();
    this.seedDefaults();
  }

  private encrypt(plain: string): string {
    if (!plain) return '';
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
  }

  private decrypt(payload: string): string {
    if (!payload || !payload.includes('.')) return payload || '';
    try {
      const [ivHex, tagHex, dataHex] = payload.split('.');
      const decipher = createDecipheriv('aes-256-gcm', this.encKey, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        plan TEXT NOT NULL DEFAULT 'pro',
        api_key TEXT NOT NULL UNIQUE,
        monthly_token_limit INTEGER NOT NULL DEFAULT 5000000,
        monthly_tool_limit INTEGER NOT NULL DEFAULT 10000,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gateway_oauth_apps (
        provider TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        auth_url TEXT NOT NULL,
        token_url TEXT NOT NULL,
        scopes_json TEXT NOT NULL DEFAULT '[]',
        client_id TEXT NOT NULL DEFAULT '',
        client_secret_enc TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gateway_oauth_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        account_email TEXT NOT NULL DEFAULT '',
        access_token_enc TEXT NOT NULL,
        refresh_token_enc TEXT NOT NULL DEFAULT '',
        scopes_json TEXT NOT NULL DEFAULT '[]',
        expires_at TEXT,
        connected_at TEXT NOT NULL,
        UNIQUE(user_id, provider)
      );

      CREATE TABLE IF NOT EXISTS gateway_usage_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_or_tool TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gw_usage_user_date ON gateway_usage_events(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_gw_tokens_user ON gateway_oauth_tokens(user_id, provider);
    `);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const userCount = (this.db.prepare('SELECT COUNT(*) as c FROM gateway_users').get() as { c: number }).c;
    if (userCount === 0) {
      this.db
        .prepare(
          `INSERT INTO gateway_users (id, email, display_name, role, plan, api_key, monthly_token_limit, monthly_tool_limit, enabled, created_at)
           VALUES (?, ?, ?, 'owner', 'unlimited', ?, 50000000, 100000, 1, ?)`,
        )
        .run('user-owner', 'owner@horridhenry.dev', 'Mohit Sharma (Owner)', `agw_${randomBytes(18).toString('hex')}`, now);
    }
    const upsertApp = this.db.prepare(
      `INSERT OR IGNORE INTO gateway_oauth_apps (provider, display_name, auth_url, token_url, scopes_json, client_id, client_secret_enc, updated_at)
       VALUES (?, ?, ?, ?, ?, '', '', ?)`,
    );
    for (const p of BUILTIN_OAUTH_PROVIDERS) {
      upsertApp.run(p.provider, p.displayName, p.authUrl, p.tokenUrl, JSON.stringify(p.scopes), now);
    }
  }

  listUsers(): GatewayUser[] {
    const rows = this.db.prepare('SELECT * FROM gateway_users ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      displayName: String(r.display_name),
      role: (String(r.role) as 'owner' | 'member') || 'member',
      plan: (String(r.plan) as 'free' | 'pro' | 'unlimited') || 'pro',
      apiKey: String(r.api_key),
      monthlyTokenLimit: Number(r.monthly_token_limit || 0),
      monthlyToolLimit: Number(r.monthly_tool_limit || 0),
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
    }));
  }

  createUser(input: {
    email: string;
    displayName: string;
    plan?: 'free' | 'pro' | 'unlimited';
    monthlyTokenLimit?: number;
    monthlyToolLimit?: number;
  }): GatewayUser {
    const id = `user-${randomUUID().slice(0, 8)}`;
    const plan = input.plan || 'pro';
    const tokenLimit = input.monthlyTokenLimit ?? (plan === 'unlimited' ? 50_000_000 : plan === 'pro' ? 5_000_000 : 500_000);
    const toolLimit = input.monthlyToolLimit ?? (plan === 'unlimited' ? 100_000 : plan === 'pro' ? 10_000 : 1_000);
    const apiKey = `agw_${randomBytes(18).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO gateway_users (id, email, display_name, role, plan, api_key, monthly_token_limit, monthly_tool_limit, enabled, created_at)
         VALUES (?, ?, ?, 'member', ?, ?, ?, ?, 1, ?)`,
      )
      .run(id, input.email.trim().toLowerCase(), input.displayName.trim(), plan, apiKey, tokenLimit, toolLimit, now);
    return this.listUsers().find((u) => u.id === id)!;
  }

  updateUser(id: string, patch: Partial<Pick<GatewayUser, 'plan' | 'monthlyTokenLimit' | 'monthlyToolLimit' | 'enabled' | 'displayName'>>): GatewayUser | null {
    const existing = this.listUsers().find((u) => u.id === id);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE gateway_users SET display_name = ?, plan = ?, monthly_token_limit = ?, monthly_tool_limit = ?, enabled = ? WHERE id = ?`,
      )
      .run(
        patch.displayName ?? existing.displayName,
        patch.plan ?? existing.plan,
        patch.monthlyTokenLimit ?? existing.monthlyTokenLimit,
        patch.monthlyToolLimit ?? existing.monthlyToolLimit,
        (patch.enabled ?? existing.enabled) ? 1 : 0,
        id,
      );
    return this.listUsers().find((u) => u.id === id) || null;
  }

  deleteUser(id: string): boolean {
    if (id === 'user-owner') return false;
    const res = this.db.prepare('DELETE FROM gateway_users WHERE id = ?').run(id);
    return Number(res.changes || 0) > 0;
  }

  listOAuthApps(): GatewayOAuthApp[] {
    const rows = this.db.prepare('SELECT * FROM gateway_oauth_apps ORDER BY provider ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      provider: String(r.provider),
      displayName: String(r.display_name),
      authUrl: String(r.auth_url),
      tokenUrl: String(r.token_url),
      scopes: JSON.parse(String(r.scopes_json || '[]')),
      clientId: String(r.client_id || ''),
      hasClientSecret: Boolean(String(r.client_secret_enc || '').length),
      configured: Boolean(String(r.client_id || '').trim()),
      updatedAt: String(r.updated_at),
    }));
  }

  configureOAuthApp(input: {
    provider: string;
    clientId: string;
    clientSecret?: string;
    scopes?: string[];
  }): GatewayOAuthApp | null {
    const existing = this.db.prepare('SELECT * FROM gateway_oauth_apps WHERE provider = ?').get(input.provider) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const now = new Date().toISOString();
    const secretEnc = input.clientSecret !== undefined ? this.encrypt(input.clientSecret.trim()) : String(existing.client_secret_enc || '');
    const scopesJson = input.scopes ? JSON.stringify(input.scopes) : String(existing.scopes_json || '[]');
    this.db
      .prepare('UPDATE gateway_oauth_apps SET client_id = ?, client_secret_enc = ?, scopes_json = ?, updated_at = ? WHERE provider = ?')
      .run(input.clientId.trim(), secretEnc, scopesJson, now, input.provider);
    return this.listOAuthApps().find((a) => a.provider === input.provider) || null;
  }

  startOAuthFlow(input: {
    userId?: string;
    provider: string;
    brokerUrl?: string;
    callbackUrl?: string;
  }): { authUrl: string; state: string; mode: 'direct_pkce' | 'hosted_broker' } {
    const userId = input.userId || 'user-owner';
    const app = this.listOAuthApps().find((a) => a.provider === input.provider);
    const state = randomBytes(16).toString('hex');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const redirectUri = input.callbackUrl || DEFAULT_LOCAL_CALLBACK;

    this.pendingStates.set(state, { userId, provider: input.provider, codeVerifier, redirectUri, createdAt: Date.now() });

    if (app?.configured && app.clientId) {
      const u = new URL(app.authUrl);
      u.searchParams.set('client_id', app.clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', app.scopes.join(' '));
      u.searchParams.set('state', state);
      u.searchParams.set('code_challenge', codeChallenge);
      u.searchParams.set('code_challenge_method', 'S256');
      if (input.provider === 'google') {
        u.searchParams.set('access_type', 'offline');
        u.searchParams.set('prompt', 'consent');
      }
      return { authUrl: u.toString(), state, mode: 'direct_pkce' };
    }

    const base = (input.brokerUrl || 'https://auth.horridhenry.dev').replace(/\/+$/, '');
    const u = new URL(`${base}/oauth/start/${encodeURIComponent(input.provider)}`);
    u.searchParams.set('state', state);
    u.searchParams.set('code_challenge', codeChallenge);
    u.searchParams.set('code_challenge_method', 'S256');
    u.searchParams.set('callback', redirectUri);
    u.searchParams.set('user_id', userId);
    return { authUrl: u.toString(), state, mode: 'hosted_broker' };
  }

  async completeOAuthCallback(input: {
    code: string;
    state: string;
    accessToken?: string;
    refreshToken?: string;
    accountEmail?: string;
  }): Promise<GatewayOAuthConnection> {
    const pending = this.pendingStates.get(input.state);
    this.pendingStates.delete(input.state);
    const userId = pending?.userId || 'user-owner';
    const provider = pending?.provider || 'google';
    let accessToken = input.accessToken || input.code;
    let refreshToken = input.refreshToken || '';
    let expiresAt: string | null = null;
    let scopes: string[] = [];

    const appRow = this.db.prepare('SELECT * FROM gateway_oauth_apps WHERE provider = ?').get(provider) as Record<string, unknown> | undefined;
    if (appRow) {
      scopes = JSON.parse(String(appRow.scopes_json || '[]'));
      const clientId = String(appRow.client_id || '');
      const clientSecret = this.decrypt(String(appRow.client_secret_enc || ''));
      if (!input.accessToken && clientId && pending) {
        try {
          const form = new URLSearchParams({
            grant_type: 'authorization_code',
            code: input.code,
            redirect_uri: pending.redirectUri,
            client_id: clientId,
            code_verifier: pending.codeVerifier,
          });
          if (clientSecret) form.set('client_secret', clientSecret);
          const tokenRes = await fetch(String(appRow.token_url), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: form.toString(),
          });
          if (tokenRes.ok) {
            const payload = (await tokenRes.json()) as Record<string, unknown>;
            if (payload.access_token) accessToken = String(payload.access_token);
            if (payload.refresh_token) refreshToken = String(payload.refresh_token);
            if (payload.expires_in) {
              expiresAt = new Date(Date.now() + Number(payload.expires_in) * 1000).toISOString();
            }
          }
        } catch {}
      }
    }

    const now = new Date().toISOString();
    const id = `conn-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO gateway_oauth_tokens (id, user_id, provider, account_email, access_token_enc, refresh_token_enc, scopes_json, expires_at, connected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider) DO UPDATE SET
           account_email=excluded.account_email,
           access_token_enc=excluded.access_token_enc,
           refresh_token_enc=excluded.refresh_token_enc,
           scopes_json=excluded.scopes_json,
           expires_at=excluded.expires_at,
           connected_at=excluded.connected_at`,
      )
      .run(id, userId, provider, input.accountEmail || '', this.encrypt(accessToken), this.encrypt(refreshToken), JSON.stringify(scopes), expiresAt, now);

    this.recordUsage({
      userId,
      eventType: 'oauth',
      provider,
      modelOrTool: `${provider}.connect`,
      status: 'ok',
    });

    return this.listConnections(userId).find((c) => c.provider === provider)!;
  }

  listConnections(userId?: string): GatewayOAuthConnection[] {
    const rows = (
      userId
        ? this.db.prepare('SELECT * FROM gateway_oauth_tokens WHERE user_id = ? ORDER BY connected_at DESC').all(userId)
        : this.db.prepare('SELECT * FROM gateway_oauth_tokens ORDER BY connected_at DESC').all()
    ) as Array<Record<string, unknown>>;
    const now = Date.now();
    return rows.map((r) => {
      const exp = r.expires_at ? String(r.expires_at) : null;
      const expired = exp ? Date.parse(exp) < now : false;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        provider: String(r.provider),
        accountEmail: String(r.account_email || ''),
        scopes: JSON.parse(String(r.scopes_json || '[]')),
        connectedAt: String(r.connected_at),
        expiresAt: exp,
        status: expired ? 'expired' : 'connected',
      };
    });
  }

  disconnectOAuth(userId: string, provider: string): boolean {
    const res = this.db.prepare('DELETE FROM gateway_oauth_tokens WHERE user_id = ? AND provider = ?').run(userId, provider);
    return Number(res.changes || 0) > 0;
  }

  getDecryptedAccessToken(userId: string, provider: string): string | null {
    const row = this.db
      .prepare('SELECT access_token_enc FROM gateway_oauth_tokens WHERE user_id = ? AND provider = ?')
      .get(userId, provider) as { access_token_enc?: string } | undefined;
    if (!row?.access_token_enc) return null;
    return this.decrypt(row.access_token_enc);
  }

  recordUsage(input: {
    userId?: string;
    eventType: 'llm' | 'tool' | 'oauth' | 'stt' | 'tts';
    provider: string;
    modelOrTool: string;
    inputTokens?: number;
    outputTokens?: number;
    latencyMs?: number;
    status?: 'ok' | 'error' | 'rate_limited';
    meta?: Record<string, unknown>;
  }): GatewayUsageEvent {
    const id = `usg-${randomUUID().slice(0, 10)}`;
    const userId = input.userId || 'user-owner';
    const inTok = Math.max(0, Math.round(input.inputTokens || 0));
    const outTok = Math.max(0, Math.round(input.outputTokens || 0));
    const cost = input.eventType === 'llm' || input.eventType === 'stt' ? estimateUsd(input.modelOrTool, inTok, outTok) : 0;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO gateway_usage_events (id, user_id, event_type, provider, model_or_tool, input_tokens, output_tokens, estimated_cost_usd, latency_ms, status, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input.eventType,
        input.provider,
        input.modelOrTool,
        inTok,
        outTok,
        cost,
        Math.max(0, Math.round(input.latencyMs || 0)),
        input.status || 'ok',
        JSON.stringify(input.meta || {}),
        now,
      );
    return {
      id,
      userId,
      eventType: input.eventType,
      provider: input.provider,
      modelOrTool: input.modelOrTool,
      inputTokens: inTok,
      outputTokens: outTok,
      estimatedCostUsd: cost,
      latencyMs: Math.max(0, Math.round(input.latencyMs || 0)),
      status: input.status || 'ok',
      meta: input.meta,
      createdAt: now,
    };
  }

  checkQuota(userId = 'user-owner'): { allowed: boolean; reason?: string; tokensUsed: number; toolCallsUsed: number } {
    const user = this.listUsers().find((u) => u.id === userId);
    if (!user) return { allowed: true, tokensUsed: 0, toolCallsUsed: 0 };
    if (!user.enabled) return { allowed: false, reason: 'User account is disabled.', tokensUsed: 0, toolCallsUsed: 0 };
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const agg = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,
           COALESCE(SUM(CASE WHEN event_type = 'tool' THEN 1 ELSE 0 END), 0) AS tools
         FROM gateway_usage_events
         WHERE user_id = ? AND created_at >= ?`,
      )
      .get(userId, monthStart.toISOString()) as { tokens: number; tools: number };
    const tokensUsed = Number(agg?.tokens || 0);
    const toolCallsUsed = Number(agg?.tools || 0);
    if (user.plan !== 'unlimited') {
      if (tokensUsed >= user.monthlyTokenLimit) {
        return { allowed: false, reason: 'Monthly token limit reached.', tokensUsed, toolCallsUsed };
      }
      if (toolCallsUsed >= user.monthlyToolLimit) {
        return { allowed: false, reason: 'Monthly tool call limit reached.', tokensUsed, toolCallsUsed };
      }
    }
    return { allowed: true, tokensUsed, toolCallsUsed };
  }

  getDashboardSummary(): {
    users: GatewayUserUsageSummary[];
    oauthApps: GatewayOAuthApp[];
    connections: GatewayOAuthConnection[];
    recentEvents: GatewayUsageEvent[];
    totals: {
      totalUsers: number;
      totalConnections: number;
      monthlyTokens: number;
      monthlyToolCalls: number;
      monthlyLlmCalls: number;
      monthlyCostUsd: number;
    };
  } {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const since = monthStart.toISOString();

    const users = this.listUsers();
    const connections = this.listConnections();
    const oauthApps = this.listOAuthApps();

    const summaries: GatewayUserUsageSummary[] = users.map((u) => {
      const agg = this.db
        .prepare(
          `SELECT
             COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,
             COALESCE(SUM(CASE WHEN event_type = 'tool' THEN 1 ELSE 0 END), 0) AS tools,
             COALESCE(SUM(CASE WHEN event_type = 'llm' THEN 1 ELSE 0 END), 0) AS llms,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost
           FROM gateway_usage_events
           WHERE user_id = ? AND created_at >= ?`,
        )
        .get(u.id, since) as { tokens: number; tools: number; llms: number; cost: number };
      const tokensUsed = Number(agg?.tokens || 0);
      const toolCalls = Number(agg?.tools || 0);
      const llmCalls = Number(agg?.llms || 0);
      const cost = Number(Number(agg?.cost || 0).toFixed(4));
      return {
        user: u,
        tokensUsedThisMonth: tokensUsed,
        toolCallsThisMonth: toolCalls,
        llmCallsThisMonth: llmCalls,
        estimatedCostUsd: cost,
        tokenPct: u.monthlyTokenLimit > 0 ? Math.min(100, Math.round((tokensUsed / u.monthlyTokenLimit) * 100)) : 0,
        toolPct: u.monthlyToolLimit > 0 ? Math.min(100, Math.round((toolCalls / u.monthlyToolLimit) * 100)) : 0,
        connectedProviders: connections.filter((c) => c.userId === u.id && c.status === 'connected').map((c) => c.provider),
      };
    });

    const recentRows = this.db
      .prepare('SELECT * FROM gateway_usage_events ORDER BY created_at DESC LIMIT 30')
      .all() as Array<Record<string, unknown>>;
    const recentEvents: GatewayUsageEvent[] = recentRows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      eventType: String(r.event_type) as GatewayUsageEvent['eventType'],
      provider: String(r.provider),
      modelOrTool: String(r.model_or_tool),
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      estimatedCostUsd: Number(r.estimated_cost_usd || 0),
      latencyMs: Number(r.latency_ms || 0),
      status: String(r.status) as GatewayUsageEvent['status'],
      meta: JSON.parse(String(r.meta_json || '{}')),
      createdAt: String(r.created_at),
    }));

    return {
      users: summaries,
      oauthApps,
      connections,
      recentEvents,
      totals: {
        totalUsers: users.length,
        totalConnections: connections.filter((c) => c.status === 'connected').length,
        monthlyTokens: summaries.reduce((a, b) => a + b.tokensUsedThisMonth, 0),
        monthlyToolCalls: summaries.reduce((a, b) => a + b.toolCallsThisMonth, 0),
        monthlyLlmCalls: summaries.reduce((a, b) => a + b.llmCallsThisMonth, 0),
        monthlyCostUsd: Number(summaries.reduce((a, b) => a + b.estimatedCostUsd, 0).toFixed(4)),
      },
    };
  }
}
