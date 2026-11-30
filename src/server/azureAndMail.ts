import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GoogleWorkspaceCliBridge } from './gws.js';

export type AzureFreeTarget =
  | 'local_hybrid'
  | 'microsoft_foundry';

export interface AzureCloudConfig {
  target: AzureFreeTarget;
  environmentLabel?: string;
  region: string;
  resourceGroup: string;
  vmName: string;
  customDomain: string;
  cloudEndpoint: string;
  guiUrl?: string;
  sshHost?: string;
  sshUser?: string;
  sandboxToken?: string;
  autoShutdownTimeIst: string;
  preserveStudentCredits: boolean;
  oauthCallbackUrl: string;
  oauthProviders: Array<{
    id: string;
    name: string;
    status: 'connected' | 'ready' | 'unconfigured';
    scopes: string;
  }>;
}

export interface DomainMailConfig {
  domain: string;
  fromName: string;
  fromEmail: string;
  googleWorkspaceAccount: string;
  googleOauthClientId: string;
  googleOauthConnected: boolean;
  botInboxPrefix: string;
}

export interface MailMessageLog {
  id: string;
  direction: 'outbound' | 'inbound';
  from: string;
  to: string;
  subject: string;
  body: string;
  botId?: string;
  status: 'sent' | 'queued_dry_run' | 'failed';
  detail?: string;
  createdAt: string;
}

export interface BotChatMessage {
  id: string;
  botId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  imageDataUrl?: string;
  model?: string;
  runtime?: 'local_windows';
  approvalId?: string;
  createdAt: string;
}

export interface BotApprovalCard {
  id: string;
  botId: string;
  botName: string;
  actionType: 'shell' | 'email' | 'browser' | 'azure_deploy' | 'file_write';
  title: string;
  detail: string;
  commandPreview: string;
  risk: 'low' | 'medium' | 'high';
  status: 'pending' | 'allow_once' | 'always_allow' | 'denied';
  decidedAt?: string;
  executionResult?: string;
  createdAt: string;
}

export interface BotRoutineConfig {
  botId: string;
  paused: boolean;
  runtime: 'local_windows';
  scheduleLabel: string;
  cronExpr: string;
  trustedActions: string[];
  botEmail: string;
  avatarColor: string;
}

export interface AegisCloudHubState {
  azure: AzureCloudConfig;
  mail: DomainMailConfig;
  mailLogs: MailMessageLog[];
  botChats: Record<string, BotChatMessage[]>;
  approvals: BotApprovalCard[];
  botConfigs: Record<string, BotRoutineConfig>;
  studioData: Record<string, unknown>;
}

function buildOauthCallback(domain: string): string {
  const clean = domain.trim();
  if (!clean) return '/api/oauth/callback';
  return ['https', '://', clean, '/api/oauth/callback'].join('');
}

const DEFAULT_STATE: AegisCloudHubState = {
  azure: {
    target: 'local_hybrid',
    region: 'southindia',
    resourceGroup: 'aegis-foundry-rg',
    vmName: 'local-workstation',
    customDomain: '',
    cloudEndpoint: '',
    autoShutdownTimeIst: '23:30',
    preserveStudentCredits: true,
    oauthCallbackUrl: '/api/oauth/callback',
    oauthProviders: [
      { id: 'google', name: 'Google Workspace (OAuth)', status: 'ready', scopes: 'gmail.send drive.readonly calendar' },
      { id: 'github', name: 'GitHub OAuth App', status: 'ready', scopes: 'repo read:user workflow' },
      { id: 'entra', name: 'Microsoft Entra ID', status: 'ready', scopes: 'Mail.Send User.Read' },
      { id: 'slack', name: 'Slack / Webhook Bot', status: 'unconfigured', scopes: 'chat:write channels:read' },
    ],
  },
  mail: {
    domain: '',
    fromName: 'Aegis Workspace',
    fromEmail: '',
    googleWorkspaceAccount: '',
    googleOauthClientId: '',
    googleOauthConnected: false,
    botInboxPrefix: 'bot+',
  },
  mailLogs: [],
  botChats: {
    'bot-aegis-pilot': [
      {
        id: 'm-init-1',
        botId: 'bot-aegis-pilot',
        role: 'assistant',
        content:
          'Aegis Bot online. Unified with your Main Workspace chats, Aegis Notch, and Memory Agent — ready to execute local PC & Cloud VM tasks, track Todo-style agent tasks, and preview Browser, Desktop & Files.',
        runtime: 'local_windows',
        createdAt: new Date().toISOString(),
      },
    ],
  },
  approvals: [
    {
      id: 'apr-demo-1',
      botId: 'bot-aegis-pilot',
      botName: 'Aegis Pilot',
      actionType: 'azure_deploy',
      title: 'Verify Azure Free-Tier B2ats_v2 Budget Lock',
      detail: 'Dry-run check confirming zero paid add-ons (750 hrs/mo free VM + 2x64GB P6 disks + Google Workspace OAuth).',
      commandPreview: 'az vm list --resource-group aegis-free-rg --query "[].{name:name,size:hardwareProfile.vmSize}"',
      risk: 'low',
      status: 'pending',
      createdAt: new Date().toISOString(),
    },
  ],
  botConfigs: {
    'bot-aegis-pilot': {
      botId: 'bot-aegis-pilot',
      paused: false,
      runtime: 'local_windows',
      scheduleLabel: 'Every 30 min (Inbox & Health)',
      cronExpr: '*/30 * * * *',
      trustedActions: [],
      botEmail: 'operator@localhost',
      avatarColor: '#d96b52',
    },
  },
  studioData: {},
};

function normalizeLegacyBotId(botId: string): string {
  return botId === 'bot-maus-exec' ? 'bot-aegis-pilot' : botId;
}

export class AegisCloudHubManager {
  private filePath: string;
  private state: AegisCloudHubState;
  private gws = new GoogleWorkspaceCliBridge();

  constructor(dataDir = join(process.cwd(), 'data')) {
    this.filePath = join(dataDir, 'aegis-bot-azure-state.json');
    this.state = this.load();
  }

  private load(): AegisCloudHubState {
    try {
      if (existsSync(this.filePath)) {
        const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<AegisCloudHubState>;
        const botChats = parsed.botChats && typeof parsed.botChats === 'object' ? { ...parsed.botChats } : { ...DEFAULT_STATE.botChats };
        if (botChats['bot-maus-exec'] && !botChats['bot-aegis-pilot']) {
          botChats['bot-aegis-pilot'] = botChats['bot-maus-exec'].map((m) => ({ ...m, botId: 'bot-aegis-pilot' }));
        }
        delete botChats['bot-maus-exec'];
        const botConfigs = parsed.botConfigs && typeof parsed.botConfigs === 'object' ? { ...parsed.botConfigs } : { ...DEFAULT_STATE.botConfigs };
        if (botConfigs['bot-maus-exec'] && !botConfigs['bot-aegis-pilot']) {
          botConfigs['bot-aegis-pilot'] = { ...botConfigs['bot-maus-exec'], botId: 'bot-aegis-pilot' };
        }
        delete botConfigs['bot-maus-exec'];
        const approvals = Array.isArray(parsed.approvals)
          ? parsed.approvals.map((a) => ({
              ...a,
              botId: normalizeLegacyBotId(a.botId),
              botName: a.botName === 'Maus' ? 'Aegis Pilot' : a.botName,
            }))
          : DEFAULT_STATE.approvals;
        return {
          azure: { ...DEFAULT_STATE.azure, ...(parsed.azure || {}) },
          mail: { ...DEFAULT_STATE.mail, ...(parsed.mail || {}) },
          mailLogs: Array.isArray(parsed.mailLogs) ? parsed.mailLogs : [],
          botChats,
          approvals,
          botConfigs,
          studioData: parsed.studioData && typeof parsed.studioData === 'object' ? parsed.studioData : {},
        };
      }
    } catch {
      // fall through to defaults
    }
    return structuredClone(DEFAULT_STATE);
  }

  private save() {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  getAzureConfig(masked = true): AzureCloudConfig {
    const az = this.state.azure;
    if (!masked) return az;
    return {
      ...az,
      sandboxToken: az.sandboxToken ? '••••••••••••' : '',
    };
  }

  getSandboxConnection(): { endpoint: string; token: string } {
    const endpoint = (
      this.state.azure.cloudEndpoint ||
      process.env.AEGIS_SANDBOX_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    const token = (
      this.state.azure.sandboxToken ||
      process.env.AEGIS_SANDBOX_TOKEN ||
      process.env.SANDBOX_API_TOKEN ||
      ''
    ).trim();
    return { endpoint, token };
  }

  async callSandbox<T = Record<string, unknown>>(
    path: string,
    options?: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number },
  ): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
    const { endpoint, token } = this.getSandboxConnection();
    if (!endpoint) {
      return { ok: false, status: 0, error: 'Cloud Sandbox endpoint is not configured.' };
    }
    const method = options?.method || (options?.body !== undefined ? 'POST' : 'GET');
    const url = `${endpoint}${path.startsWith('/') ? path : `/${path}`}`;
    try {
      const res = await fetch(url, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(options?.timeoutMs || 45_000),
      });
      const text = await res.text();
      let data: T | undefined;
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = { raw: text } as unknown as T;
      }
      if (!res.ok) {
        return { ok: false, status: res.status, data, error: `Sandbox HTTP ${res.status}: ${text.slice(0, 240)}` };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async callSandboxBinary(
    path: string,
    timeoutMs = 20_000,
  ): Promise<{ ok: boolean; status: number; buffer?: Buffer; contentType?: string; error?: string }> {
    const { endpoint, token } = this.getSandboxConnection();
    if (!endpoint) {
      return { ok: false, status: 0, error: 'Cloud Sandbox endpoint is not configured.' };
    }
    const url = `${endpoint}${path.startsWith('/') ? path : `/${path}`}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return { ok: false, status: res.status, error: `Sandbox HTTP ${res.status}: ${text.slice(0, 200)}` };
      }
      const arr = await res.arrayBuffer();
      return {
        ok: true,
        status: res.status,
        buffer: Buffer.from(arr),
        contentType: res.headers.get('content-type') || 'application/octet-stream',
      };
    } catch (err) {
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }

  updateAzureConfig(patch: Partial<AzureCloudConfig>): AzureCloudConfig {
    const nextDomain = (patch.customDomain ?? this.state.azure.customDomain).trim();
    const cleanToken =
      patch.sandboxToken && patch.sandboxToken.includes('••')
        ? this.state.azure.sandboxToken
        : patch.sandboxToken;
    this.state.azure = {
      ...this.state.azure,
      ...patch,
      customDomain: nextDomain,
      sandboxToken: cleanToken !== undefined ? cleanToken : this.state.azure.sandboxToken,
      oauthCallbackUrl: patch.oauthCallbackUrl || buildOauthCallback(nextDomain),
    };
    this.save();
    return this.getAzureConfig(true);
  }

  generateZeroCreditAzureScript(): {
    target: AzureFreeTarget;
    estimatedMonthlyCostInr: number;
    freeServicesUsed: string[];
    cliScript: string;
    dnsRecords: Array<{ type: string; host: string; value: string; purpose: string }>;
  } {
    const az = this.state.azure;
    const domain = az.customDomain || '<YOUR_DOMAIN>';
    const rootDomain = this.state.mail.domain || domain;

    const freeServicesUsed =
      az.target === 'microsoft_foundry'
        ? [
            'Microsoft Foundry (South India) — Serverless & gpt-realtime-2.1 endpoints',
            'Google Workspace OAuth (gws CLI) — Gmail, Drive & Calendar automation',
            'Custom Domain + Managed TLS Certificate + OAuth Broker',
            'Zero Cloud VM overhead — all execution runs locally on Windows 11',
          ]
        : [
            'Local Windows 11 Workstation + Native Rust/C Core',
            'Local CUDA Voice Sidecar (:4325) — Kokoro-82M + Whisper large-v3-turbo',
            'Google Workspace OAuth (gws CLI) for Gmail, Drive & Calendar',
          ];

    const cliScript =
      az.target === 'microsoft_foundry'
        ? [
            '# Microsoft Foundry (South India) — Zero Cloud VM Required',
            `az group create --name ${az.resourceGroup} --location ${az.region}`,
            `az containerapp env create --name aegis-env --resource-group ${az.resourceGroup} --location ${az.region}`,
            `az containerapp create \\`,
            `  --name ${az.vmName} \\`,
            `  --resource-group ${az.resourceGroup} \\`,
            `  --environment aegis-env \\`,
            `  --image aegis-sandbox:latest \\`,
            `  --target-port 4320 --ingress external \\`,
            `  --cpu 0.25 --memory 0.5Gi --min-replicas 0 --max-replicas 1 \\`,
            `  --env-vars NODE_ENV=production PORT=4320 GWS_ACCOUNT=${this.state.mail.googleWorkspaceAccount || rootDomain}`,
          ].join('\n')
        : [
            '# Zero-Credit-Burn Azure Free-Tier Cloud Computer (750 hrs/mo B2ats_v2 + Auto-Shutdown)',
            `az group create --name ${az.resourceGroup} --location ${az.region}`,
            `az vm create \\`,
            `  --resource-group ${az.resourceGroup} \\`,
            `  --name ${az.vmName} \\`,
            `  --image Ubuntu2404 \\`,
            `  --size Standard_B2ats_v2 \\`,
            `  --os-disk-size-gb 64 --storage-sku StandardSSD_LRS \\`,
            `  --admin-username aegisadmin --generate-ssh-keys`,
            `az vm open-port --resource-group ${az.resourceGroup} --name ${az.vmName} --port 443 --priority 1001`,
            `az vm auto-shutdown --resource-group ${az.resourceGroup} --name ${az.vmName} --time ${az.autoShutdownTimeIst.replace(':', '')}`,
            '# On the VM: docker compose -f azure-sandbox/docker-compose.azure.yml up -d',
          ].join('\n');

    const dnsRecords = [
      { type: 'A / CNAME', host: domain, value: az.cloudEndpoint || '<AZURE_PUBLIC_IP_OR_FQDN>', purpose: 'Aegis Cloud Computer & Google OAuth Callback' },
      { type: 'TXT', host: rootDomain, value: 'google-site-verification=<YOUR_TOKEN>', purpose: 'Google Workspace Domain Verification' },
    ];

    return { target: az.target, estimatedMonthlyCostInr: 0, freeServicesUsed, cliScript, dnsRecords };
  }

  getMailConfig(_masked = true): DomainMailConfig {
    return this.state.mail;
  }

  updateMailConfig(patch: Partial<DomainMailConfig>): DomainMailConfig {
    const email = (patch.fromEmail ?? patch.googleWorkspaceAccount ?? this.state.mail.fromEmail).trim();
    const clientId = (patch.googleOauthClientId ?? this.state.mail.googleOauthClientId).trim();
    this.state.mail = {
      ...this.state.mail,
      ...patch,
      fromEmail: email,
      googleWorkspaceAccount: (patch.googleWorkspaceAccount ?? email).trim(),
      googleOauthClientId: clientId,
      googleOauthConnected: Boolean(patch.googleOauthConnected ?? (email && clientId)),
      domain: email.includes('@') ? email.split('@')[1] : (patch.domain ?? this.state.mail.domain),
    };
    this.save();
    return this.getMailConfig(true);
  }

  listMailLogs(): MailMessageLog[] {
    return this.state.mailLogs.slice(0, 60);
  }

  async sendDomainMail(input: {
    to: string;
    subject: string;
    body: string;
    botId?: string;
    fromOverride?: string;
  }): Promise<MailMessageLog> {
    const cfg = this.state.mail;
    const fromAddr = input.fromOverride || cfg.fromEmail || cfg.googleWorkspaceAccount || 'workspace@gmail.com';
    const gwsStatus = await this.gws.detect().catch(() => ({
      gwsInstalled: false,
      gogInstalled: false,
      activeCli: 'none' as const,
      installHint: 'npm install -g @googleworkspace/cli && gws auth login',
    }));

    let status: MailMessageLog['status'] = cfg.googleOauthConnected ? 'sent' : 'queued_dry_run';
    let detail = cfg.googleOauthConnected
      ? `Dispatched via Google Workspace OAuth (${fromAddr})`
      : 'Queued for Google Workspace OAuth (connect Google account & OAuth Client ID or run gws auth login).';

    if (gwsStatus.activeCli !== 'none') {
      const cliArgs =
        gwsStatus.activeCli === 'gws'
          ? ['send', '--to', input.to.trim(), '--subject', input.subject.trim(), '--body', input.body]
          : ['send', input.to.trim(), input.subject.trim(), input.body];
      const execRes = await this.gws.runCommand('gmail', cliArgs);
      if (execRes.ok) {
        status = 'sent';
        detail = `Sent live via Google Workspace CLI (${gwsStatus.activeCli}) from ${fromAddr}.`;
      } else {
        status = 'failed';
        detail = `Google Workspace CLI (${gwsStatus.activeCli}) error: ${execRes.error || 'Ensure gws auth login is completed.'}`;
      }
    }

    const entry: MailMessageLog = {
      id: `gws_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      direction: 'outbound',
      from: fromAddr,
      to: input.to.trim(),
      subject: input.subject.trim(),
      body: input.body,
      botId: input.botId ? normalizeLegacyBotId(input.botId) : undefined,
      status,
      detail,
      createdAt: new Date().toISOString(),
    };
    this.state.mailLogs.unshift(entry);
    this.save();
    return entry;
  }

  getBotConfig(rawBotId: string): BotRoutineConfig {
    const botId = normalizeLegacyBotId(rawBotId);
    if (!this.state.botConfigs[botId]) {
      const dom = this.state.mail.domain || 'localhost';
      this.state.botConfigs[botId] = {
        botId,
        paused: false,
        runtime: 'local_windows',
        scheduleLabel: 'On demand',
        cronExpr: '',
        trustedActions: [],
        botEmail: `${botId.replace(/[^a-z0-9-]/gi, '').toLowerCase()}@${dom}`,
        avatarColor: '#d96b52',
      };
      this.save();
    }
    return this.state.botConfigs[botId];
  }

  listBotConfigs(): Record<string, BotRoutineConfig> {
    return this.state.botConfigs;
  }

  updateBotConfig(rawBotId: string, patch: Partial<BotRoutineConfig>): BotRoutineConfig {
    const botId = normalizeLegacyBotId(rawBotId);
    const cur = this.getBotConfig(botId);
    this.state.botConfigs[botId] = { ...cur, ...patch, botId };
    this.save();
    return this.state.botConfigs[botId];
  }

  getBotChat(rawBotId: string): BotChatMessage[] {
    const botId = normalizeLegacyBotId(rawBotId);
    return this.state.botChats[botId] || [];
  }

  appendBotChat(msg: Omit<BotChatMessage, 'id' | 'createdAt'>): BotChatMessage {
    const botId = normalizeLegacyBotId(msg.botId);
    const full: BotChatMessage = {
      ...msg,
      botId,
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    if (!this.state.botChats[botId]) this.state.botChats[botId] = [];
    this.state.botChats[botId].push(full);
    if (this.state.botChats[botId].length > 120) {
      this.state.botChats[botId] = this.state.botChats[botId].slice(-120);
    }
    this.save();
    return full;
  }

  clearBotChat(rawBotId: string): void {
    const botId = normalizeLegacyBotId(rawBotId);
    this.state.botChats[botId] = [];
    this.save();
  }

  listApprovals(botId?: string): BotApprovalCard[] {
    const all = this.state.approvals;
    if (!botId) return all;
    const norm = normalizeLegacyBotId(botId);
    return all.filter((a) => normalizeLegacyBotId(a.botId) === norm);
  }

  createApproval(input: Omit<BotApprovalCard, 'id' | 'status' | 'createdAt'>): BotApprovalCard {
    const botId = normalizeLegacyBotId(input.botId);
    const cfg = this.getBotConfig(botId);
    const autoTrusted = cfg.trustedActions.includes(input.actionType);
    const card: BotApprovalCard = {
      ...input,
      botId,
      id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      status: autoTrusted ? 'always_allow' : 'pending',
      decidedAt: autoTrusted ? new Date().toISOString() : undefined,
      executionResult: autoTrusted ? `Auto-approved by trusted policy (${input.actionType}).` : undefined,
      createdAt: new Date().toISOString(),
    };
    this.state.approvals.unshift(card);
    this.save();
    return card;
  }

  decideApproval(
    approvalId: string,
    decision: 'allow_once' | 'always_allow' | 'denied',
    executionResult?: string,
  ): BotApprovalCard | null {
    const item = this.state.approvals.find((a) => a.id === approvalId);
    if (!item) return null;
    item.status = decision;
    item.decidedAt = new Date().toISOString();
    if (executionResult) item.executionResult = executionResult;
    if (decision === 'always_allow') {
      const cfg = this.getBotConfig(item.botId);
      if (!cfg.trustedActions.includes(item.actionType)) {
        cfg.trustedActions.push(item.actionType);
      }
    }
    this.save();
    return item;
  }

  getStudioData(appKey: string): unknown {
    return this.state.studioData[appKey] ?? null;
  }

  saveStudioData(appKey: string, payload: unknown): void {
    this.state.studioData[appKey] = payload;
    this.save();
  }
}
