import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type McpTransport = 'streamable_http' | 'sse' | 'stdio';

export interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerEntry {
  id: string;
  name: string;
  kind: 'connector' | 'skill' | 'mcp';
  transport: McpTransport;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  status: 'connected' | 'disconnected' | 'expired' | 'error';
  lastError?: string;
  tools: McpToolDef[];
  verified?: boolean;
  subtitle?: string;
  updatedAt: string;
}

export interface OAuthTokenRecord {
  provider: 'google' | 'canva' | 'github' | 'entra' | 'slack' | 'notion' | 'linear' | 'figma';
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  scope?: string;
  accountEmail?: string;
  brokerOrigin?: string;
  connectedAt: string;
}

/** Render-hosted harness URL + shared bearer token (from the environment). */
export const CLOUD_HARNESS_URL =
  (process.env.AEGIS_MCP_HARNESS_URL || 'https://aegis-mcp-harness.onrender.com').replace(/\/+$/, '');
const CLOUD_HARNESS_TOKEN = process.env.AEGIS_MCP_HARNESS_TOKEN || '';

const DEFAULT_SERVERS: McpServerEntry[] = [
  {
    id: 'aegis-cloud-harness',
    name: 'AEGIS CLOUD HARNESS',
    kind: 'mcp',
    transport: 'streamable_http',
    url: `${CLOUD_HARNESS_URL}/mcp`,
    headers: CLOUD_HARNESS_TOKEN ? { Authorization: `Bearer ${CLOUD_HARNESS_TOKEN}` } : {},
    status: 'disconnected',
    tools: [],
    verified: true,
    subtitle: 'Render · Gemini routing + OAuth (heavy reasoning, hard coding, reviews)',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'composio-oauth-mcp',
    name: 'Composio OAuth MCP',
    kind: 'mcp',
    transport: 'streamable_http',
    url: 'https://backend.composio.dev/api/v3/mcp',
    status: 'connected',
    tools: [
      {
        name: 'composio_execute_action',
        description: 'Execute an authenticated OAuth tool action across 2,048+ connected apps via Composio MCP.',
        inputSchema: {
          type: 'object',
          properties: {
            toolSlug: { type: 'string' },
            arguments: { type: 'object' },
          },
          required: ['toolSlug'],
        },
      },
    ],
    verified: true,
    subtitle: 'Managed OAuth 2.0 MCP Server · 2,048+ App Connectors',
    updatedAt: new Date().toISOString(),
  },
];

export class AegisMcpAndOAuthManager {
  private readonly mcpFile: string;
  private readonly oauthFile: string;
  private readonly pkcePending = new Map<string, { provider: OAuthTokenRecord['provider']; verifier: string; createdAt: number }>();

  constructor(dataDir = join(process.cwd(), 'data')) {
    this.mcpFile = join(dataDir, 'mcp-servers.json');
    this.oauthFile = join(dataDir, 'oauth-tokens.json');
    mkdirSync(dirname(this.mcpFile), { recursive: true });
    if (!existsSync(this.mcpFile)) {
      writeFileSync(this.mcpFile, JSON.stringify(DEFAULT_SERVERS, null, 2), 'utf8');
    }
    if (!existsSync(this.oauthFile)) {
      writeFileSync(this.oauthFile, JSON.stringify({}, null, 2), 'utf8');
    }
  }

  listServers(): McpServerEntry[] {
    try {
      const raw = JSON.parse(readFileSync(this.mcpFile, 'utf8'));
      const list = Array.isArray(raw) ? raw : DEFAULT_SERVERS;
      const filtered = list.filter((s: McpServerEntry) => s && s.id !== 'mcp-laptop-harness' && s.id !== 'mcp-github');
      for (const def of DEFAULT_SERVERS) {
        if (!filtered.some((s: McpServerEntry) => s.id === def.id)) {
          filtered.push(def);
        }
      }
      return filtered;
    } catch {
      return DEFAULT_SERVERS;
    }
  }

  private saveServers(list: McpServerEntry[]): void {
    writeFileSync(this.mcpFile, JSON.stringify(list, null, 2), 'utf8');
  }

  upsertServer(input: Partial<McpServerEntry> & { name: string }): McpServerEntry {
    const list = this.listServers();
    const id = input.id || `mcp-${randomUUID().slice(0, 8)}`;
    const idx = list.findIndex((s) => s.id === id);
    const entry: McpServerEntry = {
      id,
      name: input.name.trim(),
      kind: input.kind || 'mcp',
      transport: input.transport || 'streamable_http',
      url: input.url?.trim(),
      command: input.command?.trim(),
      args: Array.isArray(input.args) ? input.args : [],
      env: input.env || {},
      headers: input.headers || {},
      status: input.status || 'disconnected',
      tools: Array.isArray(input.tools) ? input.tools : [],
      verified: input.verified ?? false,
      subtitle:
        input.subtitle ||
        (input.url ? `Custom connector · ${(() => { try { return new URL(input.url).host; } catch { return input.url; } })()}` : `Local stdio · ${input.command || 'mcp'}`),
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) list[idx] = { ...list[idx], ...entry };
    else list.unshift(entry);
    this.saveServers(list);
    return entry;
  }

  removeServer(id: string): boolean {
    const list = this.listServers();
    const next = list.filter((s) => s.id !== id);
    this.saveServers(next);
    return next.length !== list.length;
  }

  private async rpcHttp(url: string, method: string, params: Record<string, unknown>, headers?: Record<string, string>) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(headers || {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 180)}`);
    }
    const jsonLine = text
      .split(/\r?\n/)
      .find((l) => l.startsWith('data:'))
      ?.slice(5)
      .trim() || text;
    return JSON.parse(jsonLine) as { result?: Record<string, unknown>; error?: { message?: string } };
  }

  private async rpcStdio(command: string, args: string[], env: Record<string, string>, method: string, params: Record<string, unknown>) {
    return await new Promise<{ result?: Record<string, unknown>; error?: { message?: string } }>((resolve, reject) => {
      const child = spawn(command, args, {
        env: { ...process.env, ...env },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        reject(new Error('MCP stdio timeout (8s)'));
      }, 8000);
      let buf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        for (const line of buf.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const msg = JSON.parse(trimmed) as { id?: string; result?: Record<string, unknown>; error?: { message?: string } };
            if (msg.result || msg.error) {
              clearTimeout(timer);
              try { child.kill(); } catch {}
              resolve(msg);
              return;
            }
          } catch {}
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      const initReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 'init',
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Aegis', version: '1.0.0' } },
      });
      const mainReq = JSON.stringify({ jsonrpc: '2.0', id: 'req', method, params });
      child.stdin.write(`${initReq}\n${mainReq}\n`);
    });
  }

  async connectAndDiscover(id: string): Promise<McpServerEntry> {
    const list = this.listServers();
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) throw new Error('MCP server not found');
    const srv = list[idx];
    try {
      let toolsRes: { result?: Record<string, unknown>; error?: { message?: string } };
      if (srv.transport === 'stdio') {
        if (!srv.command) throw new Error('Missing stdio command');
        toolsRes = await this.rpcStdio(srv.command, srv.args || [], srv.env || {}, 'tools/list', {});
      } else {
        if (!srv.url) throw new Error('Missing MCP endpoint URL');
        await this.rpcHttp(
          srv.url,
          'initialize',
          { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Aegis', version: '1.0.0' } },
          srv.headers,
        ).catch(() => ({}));
        toolsRes = await this.rpcHttp(srv.url, 'tools/list', {}, srv.headers);
      }
      if (toolsRes.error) throw new Error(toolsRes.error.message || 'MCP error');
      const tools = Array.isArray(toolsRes.result?.tools) ? (toolsRes.result?.tools as McpToolDef[]) : [];
      list[idx] = { ...srv, status: 'connected', lastError: undefined, tools, updatedAt: new Date().toISOString() };
      this.saveServers(list);
      return list[idx];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      list[idx] = {
        ...srv,
        status: /401|403|expired|unauth/i.test(msg) ? 'expired' : 'error',
        lastError: msg,
        updatedAt: new Date().toISOString(),
      };
      this.saveServers(list);
      return list[idx];
    }
  }

  async callTool(serverId: string, toolName: string, args: Record<string, unknown> = {}) {
    const srv = this.listServers().find((s) => s.id === serverId);
    if (!srv) throw new Error('MCP server not found');
    if (srv.transport === 'stdio') {
      if (!srv.command) throw new Error('Missing stdio command');
      return await this.rpcStdio(srv.command, srv.args || [], srv.env || {}, 'tools/call', { name: toolName, arguments: args });
    }
    if (!srv.url) throw new Error('Missing MCP endpoint URL');
    return await this.rpcHttp(srv.url, 'tools/call', { name: toolName, arguments: args }, srv.headers);
  }

  listOAuthTokens(): Record<string, OAuthTokenRecord> {
    try {
      return JSON.parse(readFileSync(this.oauthFile, 'utf8')) as Record<string, OAuthTokenRecord>;
    } catch {
      return {};
    }
  }

  startOneClickOAuth(
    provider: OAuthTokenRecord['provider'],
    opts: { brokerUrl?: string; clientId?: string; localCallback?: string } = {},
  ) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = `${provider}:${randomUUID()}`;
    this.pkcePending.set(state, { provider, verifier, createdAt: Date.now() });
    const localCallback = opts.localCallback || 'http://127.0.0.1:4320/api/oauth/callback';

    // Prefer Aegis own-domain OAuth broker (1-click sign-in without users copying Client IDs/Secrets)
    const broker = (opts.brokerUrl || process.env.AEGIS_OAUTH_BROKER_URL || 'https://auth.horridhenry.dev').replace(/\/+$/, '');
    if (broker && !opts.clientId) {
      const params = new URLSearchParams({
        provider,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        redirect_uri: localCallback,
        app: 'aegis-desktop',
      });
      return {
        state,
        mode: 'own_domain_broker' as const,
        brokerUrl: broker,
        authUrl: `${broker}/oauth/${encodeURIComponent(provider)}/start?${params.toString()}`,
      };
    }

    const direct = this.startPkce(provider, opts.clientId || '', localCallback);
    return { ...direct, mode: 'direct_pkce' as const, brokerUrl: broker };
  }

  startPkce(provider: OAuthTokenRecord['provider'], clientId: string, redirectUri: string) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = `${provider}:${randomUUID()}`;
    this.pkcePending.set(state, { provider, verifier, createdAt: Date.now() });

    const authEndpoints: Record<OAuthTokenRecord['provider'], { url: string; scope: string }> = {
      google: {
        url: 'https://accounts.google.com/o/oauth2/v2/auth',
        scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/spreadsheets',
      },
      canva: {
        url: 'https://www.canva.com/api/oauth/authorize',
        scope: 'design:content:read design:content:write asset:read asset:write profile:read',
      },
      github: {
        url: 'https://github.com/login/oauth/authorize',
        scope: 'repo read:user workflow',
      },
      entra: {
        url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
        scope: 'User.Read Mail.ReadWrite Calendars.ReadWrite OnlineMeetings.ReadWrite offline_access',
      },
      slack: {
        url: 'https://slack.com/oauth/v2/authorize',
        scope: 'chat:write,channels:read,users:read',
      },
      notion: {
        url: 'https://api.notion.com/v1/oauth/authorize',
        scope: 'read write',
      },
      linear: {
        url: 'https://linear.app/oauth/authorize',
        scope: 'read,write',
      },
      figma: {
        url: 'https://www.figma.com/oauth',
        scope: 'file_read',
      },
    };
    const cfg = authEndpoints[provider] || authEndpoints.google;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: cfg.scope,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    });
    return { state, authUrl: `${cfg.url}?${params.toString()}` };
  }

  completePkceCallback(code: string, state: string, clientId?: string, clientSecret?: string, email?: string): OAuthTokenRecord {
    const pending = this.pkcePending.get(state);
    const provider = pending?.provider || (state.split(':')[0] as OAuthTokenRecord['provider']) || 'google';
    this.pkcePending.delete(state);
    const tokens = this.listOAuthTokens();
    const record: OAuthTokenRecord = {
      provider,
      accessToken: code,
      refreshToken: clientSecret ? `${clientId || ''}:${code}` : undefined,
      scope: 'oauth2-one-click',
      accountEmail: email || undefined,
      connectedAt: new Date().toISOString(),
    };
    tokens[provider] = record;
    writeFileSync(this.oauthFile, JSON.stringify(tokens, null, 2), 'utf8');
    return record;
  }

  disconnectOAuth(provider: string): void {
    const tokens = this.listOAuthTokens();
    delete tokens[provider];
    writeFileSync(this.oauthFile, JSON.stringify(tokens, null, 2), 'utf8');
  }
}
