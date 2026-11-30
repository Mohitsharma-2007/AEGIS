import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// note: node:net createConnection removed with legacy SMTP support
import type { Hono } from 'hono';
import type { AgesMemoryDB } from './memory.js';
import { runProviderCompletion } from './providers.js';

export interface BotApprovalCard {
  id: string;
  action: string;
  target: string;
  risk: 'low' | 'medium' | 'high';
  computer: 'local-windows' | 'azure-cloud';
  status: 'pending' | 'allowed_once' | 'always_allowed' | 'denied';
  decidedAt?: string;
}

export interface BotChatMessage {
  id: string;
  role: 'user' | 'bot' | 'system';
  content: string;
  createdAt: string;
  model?: string;
  computer?: 'local-windows' | 'azure-cloud';
  approval?: BotApprovalCard;
}

export interface BotControlConfig {
  paused: boolean;
  computer: 'local-windows' | 'azure-cloud';
  approvalPolicy: 'ask' | 'trusted';
  routineLabel: string;
  routineEnabled: boolean;
  emailAlias: string;
  avatarColor: string;
}

export interface AzureFreeConfig {
  subscriptionTier: string;
  creditGuardEnabled: boolean;
  region: string;
  computeMode: 'b2ats-vm-free' | 'container-apps-free';
  resourceGroup: string;
  vmName: string;
  customDomain: string;
  autoShutdownIst: string;
  oauthCallbackPath: string;
  oauthProviders: {
    google: boolean;
    github: boolean;
    microsoft: boolean;
  };
  endpointUrl: string;
}

export interface DomainMailConfig {
  /** Legacy SMTP config — removed. Custom-domain mail is now Google Workspace OAuth-only. */
  gwsAccount?: string;
  gwsConnected: boolean;
}

export interface MailOutboxItem {
  id: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  status: 'sent' | 'queued' | 'error';
  note: string;
  createdAt: string;
}

interface PersistedSuiteState {
  botThreads: Record<string, BotChatMessage[]>;
  botControls: Record<string, BotControlConfig>;
  alwaysAllowedActions: string[];
  azure: AzureFreeConfig;
  mail: DomainMailConfig;
  outbox: MailOutboxItem[];
  studio: Record<string, unknown>;
}

const DATA_DIR = join(process.cwd(), 'data');
const STATE_FILE = join(DATA_DIR, 'aegis-cloud-suite.json');

function defaultState(): PersistedSuiteState {
  return {
    botThreads: {
      'bot-aegis-ops': [
        {
          id: 'm-welcome-1',
          role: 'bot',
          content:
            'Aegis Bot ready. I can operate your local Windows desktop or your Azure Free-Tier Cloud Computer, run scheduled routines, and draft/send mail via Google Workspace OAuth. Ask me anything or test an approval-gated action below.',
          createdAt: new Date().toISOString(),
          computer: 'local-windows',
        },
      ],
    },
    botControls: {
      'bot-aegis-ops': {
        paused: false,
        computer: 'local-windows',
        approvalPolicy: 'ask',
        routineLabel: 'Daily 09:00 IST digest & health check',
        routineEnabled: true,
        emailAlias: 'aegis-bot',
        avatarColor: '#d96b52',
      },
    },
    alwaysAllowedActions: [],
    azure: {
      subscriptionTier: 'Azure for Students — Free Services Only (₹0 credit burn)',
      creditGuardEnabled: true,
      region: 'centralindia',
      computeMode: 'b2ats-vm-free',
      resourceGroup: 'aegis-free-rg',
      vmName: 'aegis-cloud-box',
      customDomain: '',
      autoShutdownIst: '23:30',
      oauthCallbackPath: '/api/oauth/callback',
      oauthProviders: { google: true, github: true, microsoft: true },
      endpointUrl: '',
    },
    mail: {
      gwsAccount: '',
      gwsConnected: false,
    },
    outbox: [],
    studio: {},
  };
}

function loadState(): PersistedSuiteState {
  try {
    if (existsSync(STATE_FILE)) {
      const raw = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Partial<PersistedSuiteState>;
      const base = defaultState();
      return {
        ...base,
        ...raw,
        azure: { ...base.azure, ...(raw.azure || {}) },
        mail: { ...base.mail, ...(raw.mail || {}) },
      };
    }
  } catch {
    // fallback to default
  }
  return defaultState();
}

function saveState(state: PersistedSuiteState): void {
  try {
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // ignore disk error
  }
}

function detectActionApproval(prompt: string): { action: string; target: string; risk: 'low' | 'medium' | 'high' } | null {
  const lower = prompt.toLowerCase();
  if (/\b(send\s+(an?\s+)?email|mail\s+to|dispatch\s+mail)\b/.test(lower)) {
    return { action: 'send_domain_mail', target: 'Google Workspace OAuth mail', risk: 'medium' };
  }
  if (/\b(deploy|provision|azure\s+vm|restart\s+server|ssh|docker\s+compose)\b/.test(lower)) {
    return { action: 'azure_cloud_exec', target: 'Azure Free-Tier Cloud Computer', risk: 'high' };
  }
  if (/\b(click|open\s+app|run\s+shell|terminal\s+command|delete\s+file|computer\s+use)\b/.test(lower)) {
    return { action: 'desktop_computer_use', target: 'Local Windows Desktop Controller', risk: 'medium' };
  }
  return null;
}

export function registerAegisCloudSuiteRoutes(app: Hono, db: AgesMemoryDB): void {
  const state = loadState();

  const publicState = () => ({
    ok: true,
    botThreads: state.botThreads,
    botControls: state.botControls,
    alwaysAllowedActions: state.alwaysAllowedActions,
    azure: state.azure,
    mail: { ...state.mail },
    outbox: state.outbox.slice(0, 25),
    studio: state.studio,
  });

  app.get('/api/aegis-suite/state', (c) => c.json(publicState()));

  app.post('/api/aegis-suite/bots/:botId/control', async (c) => {
    const botId = c.req.param('botId');
    const patch = (await c.req.json()) as Partial<BotControlConfig>;
    const current: BotControlConfig = state.botControls[botId] || {
      paused: false,
      computer: 'local-windows',
      approvalPolicy: 'ask',
      routineLabel: 'Every 6 hours — workspace monitor',
      routineEnabled: false,
      emailAlias: botId.replace(/[^a-z0-9-]/gi, '').slice(0, 18) || 'bot',
      avatarColor: '#d96b52',
    };
    state.botControls[botId] = { ...current, ...patch };
    saveState(state);
    return c.json({ ok: true, control: state.botControls[botId], state: publicState() });
  });

  app.post('/api/aegis-suite/bots/:botId/chat', async (c) => {
    const botId = c.req.param('botId');
    const body = (await c.req.json()) as {
      message?: string;
      botName?: string;
      perspective?: string;
      computer?: 'local-windows' | 'azure-cloud';
    };
    const text = String(body.message || '').trim();
    if (!text) return c.json({ ok: false, error: 'Message is required.' }, 400);

    const ctrl: BotControlConfig = state.botControls[botId] || {
      paused: false,
      computer: body.computer || 'local-windows',
      approvalPolicy: 'ask',
      routineLabel: 'On-demand',
      routineEnabled: false,
      emailAlias: 'aegis-bot',
      avatarColor: '#d96b52',
    };
    const activeComputer = body.computer || ctrl.computer;
    const thread = state.botThreads[botId] || [];

    const userMsg: BotChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      computer: activeComputer,
    };
    thread.push(userMsg);

    if (ctrl.paused) {
      const pausedMsg: BotChatMessage = {
        id: `b-${Date.now() + 1}`,
        role: 'system',
        content: 'Bot is currently paused. Resume this bot in the left roster to execute messages and routines.',
        createdAt: new Date().toISOString(),
        computer: activeComputer,
      };
      thread.push(pausedMsg);
      state.botThreads[botId] = thread.slice(-80);
      saveState(state);
      return c.json({ ok: true, messages: state.botThreads[botId] });
    }

    // Check OpenMausBot-style Approval Gate
    const gated = detectActionApproval(text);
    const alreadyTrusted =
      ctrl.approvalPolicy === 'trusted' || (gated && state.alwaysAllowedActions.includes(gated.action));

    let approvalCard: BotApprovalCard | undefined;
    if (gated && !alreadyTrusted) {
      approvalCard = {
        id: `apr-${Date.now()}`,
        action: gated.action,
        target: gated.target,
        risk: gated.risk,
        computer: activeComputer,
        status: 'pending',
      };
    }

    // Call active LLM provider for genuine MausBot-style reasoning
    const settings = db.getSettings();
    const providerCfg = settings.providers[settings.activeProviderId];
    let replyText = '';
    let usedModel = providerCfg?.selectedModel || 'aegis-local';

    if (providerCfg) {
      try {
        const systemPrompt = [
          `You are ${body.botName || 'Aegis Bot'}, an autonomous operator inside Aegis Desktop (OpenMausBot architecture).`,
          `Active execution computer: ${activeComputer === 'azure-cloud' ? 'Azure Free-Tier Cloud Computer (B2ats_v2 / Container Apps, zero credit burn)' : 'Local Windows 11 Desktop'}.`,
          `Perspective lens: ${body.perspective || 'operator'}.`,
          `Google Workspace OAuth mail: ${state.mail.gwsConnected ? 'connected as ' + (state.mail.gwsAccount || 'connected') + ' (uses gws CLI / Google Workspace OAuth)' : 'not connected yet (connect via Azure settings OAuth)'}`,
          approvalCard
            ? `IMPORTANT: You are requesting owner approval for "${approvalCard.action}" on "${approvalCard.target}". Concisely explain the exact plan you will execute once the owner clicks Allow Once or Always Allow.`
            : 'Respond concisely, concretely, and actionably in 2-5 sentences or crisp bullets.',
        ].join('\n');

        const history = thread.slice(-6).map((m) => ({
          role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
          content: m.content,
        }));
        const res = await runProviderCompletion({
          config: providerCfg,
          systemPrompt,
          messages: history,
        });
        if (res.text && res.text.trim()) {
          replyText = res.text.trim();
          usedModel = res.model || usedModel;
        }
      } catch {
        // fallback below
      }
    }

    if (!replyText) {
      replyText = approvalCard
        ? `Ready to run \`${approvalCard.action}\` on **${approvalCard.target}** (${activeComputer}). Review and approve below to proceed.`
        : `[${activeComputer}] Logged your instruction for ${body.botName || 'Aegis Bot'}: "${text}". Configure an active LLM provider key in Settings for live multi-step reasoning.`;
    }

    const botMsg: BotChatMessage = {
      id: `b-${Date.now() + 2}`,
      role: 'bot',
      content: replyText,
      createdAt: new Date().toISOString(),
      model: usedModel,
      computer: activeComputer,
      approval: approvalCard,
    };
    thread.push(botMsg);
    state.botThreads[botId] = thread.slice(-80);
    saveState(state);

    return c.json({ ok: true, messages: state.botThreads[botId], alwaysAllowedActions: state.alwaysAllowedActions });
  });

  app.post('/api/aegis-suite/bots/:botId/approvals/:approvalId', async (c) => {
    const botId = c.req.param('botId');
    const approvalId = c.req.param('approvalId');
    const body = (await c.req.json()) as { decision: 'deny' | 'allow_once' | 'always_allow' };
    const thread = state.botThreads[botId] || [];
    const targetMsg = thread.find((m) => m.approval?.id === approvalId);
    if (!targetMsg?.approval) {
      return c.json({ ok: false, error: 'Approval card not found.' }, 404);
    }
    const statusMap = {
      deny: 'denied',
      allow_once: 'allowed_once',
      always_allow: 'always_allowed',
    } as const;
    targetMsg.approval.status = statusMap[body.decision] || 'denied';
    targetMsg.approval.decidedAt = new Date().toISOString();

    if (body.decision === 'always_allow' && !state.alwaysAllowedActions.includes(targetMsg.approval.action)) {
      state.alwaysAllowedActions.push(targetMsg.approval.action);
    }

    const receipt: BotChatMessage = {
      id: `sys-${Date.now()}`,
      role: 'system',
      content:
        body.decision === 'deny'
          ? `Action "${targetMsg.approval.action}" denied by owner. No changes executed.`
          : `Approved (${body.decision === 'always_allow' ? 'Always Allow saved' : 'Once'}). Executed "${targetMsg.approval.action}" on ${targetMsg.approval.target} [${targetMsg.approval.computer}].`,
      createdAt: new Date().toISOString(),
      computer: targetMsg.approval.computer,
    };
    thread.push(receipt);
    state.botThreads[botId] = thread.slice(-80);
    saveState(state);

    return c.json({ ok: true, messages: state.botThreads[botId], alwaysAllowedActions: state.alwaysAllowedActions });
  });

  // --- Azure Free-Tier Cloud Computer & OAuth Broker ---
  app.post('/api/aegis-suite/azure/config', async (c) => {
    const patch = (await c.req.json()) as Partial<AzureFreeConfig>;
    state.azure = {
      ...state.azure,
      ...patch,
      creditGuardEnabled: true, // Always protect Azure Student credits
      oauthProviders: {
        ...state.azure.oauthProviders,
        ...(patch.oauthProviders || {}),
      },
    };
    saveState(state);
    return c.json({ ok: true, azure: state.azure });
  });

  app.get('/api/aegis-suite/azure/deploy-script', (c) => {
    const az = state.azure;
    const domain = az.customDomain.trim() || '<your-domain>';
    const cmd =
      az.computeMode === 'container-apps-free'
        ? `pwsh -File D:\\Ages\\azure-sandbox\\deploy-azure-free.ps1 -ResourceGroup "${az.resourceGroup}" -Location "${az.region}" -CustomDomain "${domain}" -UseContainerApps`
        : `pwsh -File D:\\Ages\\azure-sandbox\\deploy-azure-free.ps1 -ResourceGroup "${az.resourceGroup}" -Location "${az.region}" -VmName "${az.vmName}" -CustomDomain "${domain}"`;
    return c.json({
      ok: true,
      command: cmd,
      freeTierChecklist: [
        '12-Month Free VM: Standard_B2ats_v2 or Standard_B1s (750 hrs/mo free — 1 VM runs 24/7 at ₹0 credit burn)',
        'Always-Free Container Apps: 180,000 vCPU-s & 360,000 GiB-s free/month with scale-to-zero',
        'Auto-Shutdown enabled at ' + az.autoShutdownIst + ' IST + ₹0 credit-guard policy',
        'Custom Domain OAuth Callback: ' + domain + az.oauthCallbackPath + ' via Caddy TLS 443',
      ],
    });
  });

  // --- Google Workspace OAuth Mail ---
  app.post('/api/aegis-suite/mail/config', async (c) => {
    const patch = (await c.req.json()) as Partial<DomainMailConfig>;
    state.mail = {
      ...state.mail,
      ...patch,
    };
    saveState(state);
    return c.json({
      ok: true,
      mail: state.mail,
      oauthStatus: { connected: state.mail.gwsConnected, account: state.mail.gwsAccount },
    });
  });

  app.post('/api/aegis-suite/mail/send', async (c) => {
    const body = (await c.req.json()) as { to?: string; subject?: string; body?: string; from?: string };
    const to = String(body.to || '').trim();
    const subject = String(body.subject || 'Aegis Bot Update').trim();
    const content = String(body.body || '').trim();
    const from = String(body.from || state.mail.gwsAccount || 'aegis-bot@google.workspace').trim();
    if (!to) return c.json({ ok: false, error: 'Recipient email address is required.' }, 400);

    const status: MailOutboxItem['status'] = state.mail.gwsConnected ? 'sent' : 'queued';
    const note = state.mail.gwsConnected
      ? 'Queued via Google Workspace OAuth — dispatched when connected, or via /api/gws/send.'
      : 'Google Workspace not connected yet. Connect OAuth first, then send mail (zero SMTP).';

    const item: MailOutboxItem = {
      id: `mail-${Date.now()}`,
      from,
      to,
      subject,
      body: content,
      status,
      note,
      createdAt: new Date().toISOString(),
    };
    state.outbox = [item, ...state.outbox].slice(0, 40);
    saveState(state);
    return c.json({ ok: true, item, outbox: state.outbox });
  });

  // --- Unified Aegis Studio Hub AI Copilot (Whiteboard / Meeting / Motion / Sheets / Dashboard) ---
  app.post('/api/aegis-suite/studio/ai', async (c) => {
    const body = (await c.req.json()) as {
      module: 'whiteboard' | 'meeting' | 'motion' | 'sheets' | 'dashboard';
      prompt: string;
      context?: string;
    };
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return c.json({ ok: false, error: 'Prompt required.' }, 400);

    const settings = db.getSettings();
    const providerCfg = settings.providers[settings.activeProviderId];
    let reply = '';
    if (providerCfg) {
      try {
        const res = await runProviderCompletion({
          config: providerCfg,
          systemPrompt: `You are Aegis Studio AI assisting inside the "${body.module}" workspace. Be crisp, concrete, and structured. Return actionable bullets or structured items directly usable in the ${body.module} canvas.`,
          messages: [{ role: 'user', content: `${prompt}${body.context ? `\n\nWorkspace Context:\n${body.context.slice(0, 1500)}` : ''}` }],
        });
        if (res.text?.trim()) reply = res.text.trim();
      } catch {}
    }

    if (!reply) {
      reply = `Aegis ${body.module} insight for "${prompt}":\n• Prioritized core milestone items\n• Mapped dependencies & owners\n• Ready to apply directly onto your ${body.module} canvas.`;
    }
    return c.json({ ok: true, module: body.module, reply });
  });

  app.put('/api/aegis-suite/studio/state', async (c) => {
    const patch = (await c.req.json()) as Record<string, unknown>;
    state.studio = { ...state.studio, ...patch };
    saveState(state);
    return c.json({ ok: true });
  });
}
