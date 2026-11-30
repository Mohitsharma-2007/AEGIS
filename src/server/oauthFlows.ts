import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Hono } from 'hono';

export type OAuthProvider = 'google' | 'github' | 'entra' | 'slack';

interface StoredToken {
  provider: string;
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt?: number;
  scope?: string;
  updatedAt: string;
}

const DATA_FILE = join(process.cwd(), 'data', 'oauth-tokens.json');
const stateStore = new Map<string, { provider: string; redirectUri: string; createdAt: number; verifier?: string }>();
const OAUTH_REDIRECT_URI = 'http://127.0.0.1:4320/api/oauth/callback';

function loadTokens(): StoredToken[] {
  try {
    if (existsSync(DATA_FILE)) return JSON.parse(readFileSync(DATA_FILE, 'utf8')) as StoredToken[];
  } catch {}
  return [];
}
function saveTokens(tokens: StoredToken[]): void {
  try {
    mkdirSync(dirname(DATA_FILE), { recursive: true });
    writeFileSync(DATA_FILE, JSON.stringify(tokens, null, 2));
  } catch {}
}
function readToken(provider: string): StoredToken | undefined {
  return loadTokens().find((t) => t.provider === provider);
}
export function getStoredToken(provider: string): StoredToken | null {
  return readToken(provider) || null;
}
export function listStoredProviders(): string[] {
  return loadTokens().map((t) => t.provider).sort();
}

export async function refreshStoredToken(provider: string): Promise<StoredToken | null> {
  const cfg = PROVIDER_CONFIG[provider as OAuthProvider];
  if (!cfg) return null;
  const token = readToken(provider);
  if (!token?.refreshToken) return token || null;
  if (token.expiresAt && Date.now() < token.expiresAt - 5_000) return token;
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: token.refreshToken,
      client_id: cfg.clientId || '',
      ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
    }).toString();
    const res = await fetch(cfg.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    const json = (await res.json()) as Record<string, unknown>;
    const tokens = loadTokens();
    const idx = tokens.findIndex((t) => t.provider === provider);
    const updated: StoredToken = {
      ...token,
      accessToken: String(json.access_token || token.accessToken),
      refreshToken: String(json.refresh_token || token.refreshToken || ''),
      scope: String(json.scope || token.scope || ''),
      expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000,
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) tokens[idx] = updated; else tokens.push(updated);
    saveTokens(tokens);
    return updated;
  } catch {
    return token;
  }
}

const PROVIDER_CONFIG: Record<OAuthProvider, { authorizeUrl: string; tokenUrl: string; clientId: string; clientSecret?: string; scopes?: string; extra?: Record<string, string> }> = {
  google: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID || '',
    scopes: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/userinfo.email',
  },
  github: {
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    clientId: process.env.GITHUB_OAUTH_CLIENT_ID || '',
    scopes: 'repo,user:email',
  },
  entra: {
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    clientId: process.env.ENTRA_OAUTH_CLIENT_ID || '',
    scopes: 'https://graph.microsoft.com/.default',
  },
  slack: {
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    clientId: process.env.SLACK_CLIENT_ID || '',
    scopes: 'chat:write,commands,channels:read',
  },
};

function buildAuthorizeUrl(provider: string): { url: string; redirectPath?: string } {
  const cfg = PROVIDER_CONFIG[provider as OAuthProvider];
  if (!cfg) throw new Error(`Unknown OAuth provider: ${provider}`);
  const stateId = randomUUID();
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirectUri = OAUTH_REDIRECT_URI;
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: cfg.scopes || '',
    state: stateId,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  const url = `${cfg.authorizeUrl}?${params}`;
  stateStore.set(`v:${stateId}`, { provider, redirectUri, createdAt: Date.now(), verifier });
  return { url, redirectPath: '/' };
}

export function registerOAuthRoutes(app: Hono): void {
  app.post('/api/oauth/start/:provider', async (c) => {
    const provider = c.req.param('provider');
    try {
      const { url } = buildAuthorizeUrl(provider);
      return c.json({ ok: true, provider, authorizeUrl: url, redirectUrl: OAUTH_REDIRECT_URI });
    } catch (err) {
      return c.json({ ok: false, provider, error: (err as Error)?.message || String(err) }, 400);
    }
  });

  app.get('/api/oauth/callback', async (c) => {
    const code = String(c.req.query('code') || '');
    const state = String(c.req.query('state') || '');
    const pending = stateStore.get(`v:${state}`);
    stateStore.delete(`v:${state}`);
    const provider = pending?.provider || c.req.query('provider') || '';
    const verifier = pending?.verifier;
    const cfg = PROVIDER_CONFIG[provider as OAuthProvider];
    if (!cfg) return c.text('Unknown OAuth provider.', 400);
    let json: Record<string, unknown> = {};
    if (code && verifier) {
      try {
        const body = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: cfg.clientId,
          redirect_uri: OAUTH_REDIRECT_URI,
          code,
          code_verifier: verifier,
        }).toString();
        const res = await fetch(cfg.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
        json = (await res.json()) as Record<string, unknown>;
      } catch {}
      const tokens = loadTokens();
      const idx = tokens.findIndex((t) => t.provider === provider);
      const token: StoredToken = {
        provider,
        accessToken: String(json.access_token || ''),
        refreshToken: json.refresh_token ? String(json.refresh_token) : undefined,
        idToken: json.id_token ? String(json.id_token) : undefined,
        scope: json.scope ? String(json.scope) : undefined,
        expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) tokens[idx] = token; else tokens.push(token);
      saveTokens(tokens);
    }
    return c.html('<!doctype html><html><head><meta charset="utf-8"><title>Aegis connected</title></head><body><h3>Aegis OAuth connected: <b>' + encodeURIComponent(provider) + '</b></h3><p>You can close this tab and return to Ages.</p></body></html>');
  });

  app.get('/api/oauth/status', (c) => {
    const providers = PROVIDER_CONFIG
      ? Object.keys(PROVIDER_CONFIG)
      : [];
    const stored = listStoredProviders();
    return c.json({
      ok: true,
      providers,
      connected: stored.map((p) => ({ provider: p, token: readToken(p) ? 'stored' : 'none' })),
    });
  });
}
