import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Blocks,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Eye,
  KeyRound,
  Layers,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api.js';

export interface McpServerEntry {
  id: string;
  name: string;
  kind: 'connector' | 'skill' | 'mcp';
  transport: 'streamable_http' | 'sse' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  status: 'connected' | 'disconnected' | 'expired' | 'error';
  lastError?: string;
  tools: Array<{ name: string; description?: string }>;
  verified?: boolean;
  subtitle?: string;
}

interface ComposioCategory {
  id: string;
  label: string;
  count: number;
}

interface ComposioToolkit {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo?: string;
  authSchemes: string[];
  noAuth?: boolean;
  connected?: boolean;
  connectedAccountId?: string;
  toolsCount?: number;
}

interface ComposioStatus {
  configured: boolean;
  apiKeyMasked: string;
  userId: string;
  totalCatalogApps: number;
  categories: ComposioCategory[];
  connectedAccounts: Array<{ id: string; toolkitSlug: string; toolkitName: string; status: string; connectedAt: string }>;
  cachedToolsCount: number;
}

interface OAuthTokenEntry {
  provider: string;
  accountEmail?: string;
  connectedAt: string;
}

interface GatewayUserSummary {
  user: {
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
  };
  tokensUsedThisMonth: number;
  toolCallsThisMonth: number;
  llmCallsThisMonth: number;
  estimatedCostUsd: number;
  tokenPct: number;
  toolPct: number;
  connectedProviders: string[];
}

interface GatewayOAuthApp {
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

interface GatewayDashboard {
  users: GatewayUserSummary[];
  oauthApps: GatewayOAuthApp[];
  connections: Array<{
    id: string;
    userId: string;
    provider: string;
    accountEmail: string;
    status: string;
    connectedAt: string;
  }>;
  recentEvents: Array<{
    id: string;
    userId: string;
    eventType: string;
    provider: string;
    modelOrTool: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    latencyMs: number;
    status: string;
    createdAt: string;
  }>;
  totals: {
    totalUsers: number;
    totalConnections: number;
    monthlyTokens: number;
    monthlyToolCalls: number;
    monthlyLlmCalls: number;
    monthlyCostUsd: number;
  };
}

interface DiagnosticsPayload {
  ok: boolean;
  checkedAt: string;
  totalNativeTools: number;
  categoryCounts: Record<string, number>;
  categories: Record<string, Array<{ name: string; description: string; risk: string; visionFree: boolean }>>;
  subsystems: Array<{ id: string; name: string; status: string; detail: string }>;
  lagAudit: Array<{ area: string; severity: string; detail: string }>;
}

const FEATURED_OAUTH_APPS: Array<{
  id: 'google' | 'github' | 'canva' | 'entra' | 'slack' | 'notion' | 'linear' | 'figma';
  name: string;
  subtitle: string;
  desc: string;
  category: string;
  badge: string;
}> = [
  { id: 'google', name: 'Google Workspace', subtitle: 'Gmail, Drive, Docs & Calendar', desc: 'Search inbox, draft emails, read Drive files, and schedule meetings via 1-click OAuth.', category: 'Productivity', badge: 'Connector · Aegis Gateway' },
  { id: 'github', name: 'GitHub', subtitle: 'Repos, Issues & Pull Requests', desc: 'Inspect commits, open PRs, trigger workflows, and review code across repositories.', category: 'Development', badge: 'Connector · Aegis Gateway' },
  { id: 'canva', name: 'Canva', subtitle: 'Designs, Brand Kits & Exports', desc: 'Generate and export slides, social posts, and branded collateral straight from Aegis.', category: 'Design', badge: 'Connector · Aegis Gateway' },
  { id: 'entra', name: 'Microsoft 365', subtitle: 'Outlook, Teams & OneDrive', desc: 'Read Outlook messages, sync calendar slots, and access Microsoft Graph resources.', category: 'Productivity', badge: 'Connector · Aegis Gateway' },
  { id: 'slack', name: 'Slack', subtitle: 'Channels, Threads & DMs', desc: 'Search workspace messages, post status updates, and summarize team channels.', category: 'Communication', badge: 'Connector · Aegis Gateway' },
  { id: 'notion', name: 'Notion', subtitle: 'Pages, Wikis & Databases', desc: 'Query structured databases, update project docs, and archive meeting notes.', category: 'Productivity', badge: 'Connector · Aegis Gateway' },
  { id: 'linear', name: 'Linear', subtitle: 'Issues, Cycles & Roadmaps', desc: 'Create engineering issues, triage bugs, and track sprint velocity in real time.', category: 'Development', badge: 'Connector · Aegis Gateway' },
  { id: 'figma', name: 'Figma', subtitle: 'Frames, Components & Tokens', desc: 'Inspect design frames, pull style tokens, and turn mockups into live code.', category: 'Design', badge: 'Connector · Aegis Gateway' },
];

const ACCENT_PALETTE = ['#d96b52', '#38bdf8', '#34d399', '#a78bfa', '#f59e0b', '#ec4899'];

function monogramColor(slug: string): string {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return ACCENT_PALETTE[h % ACCENT_PALETTE.length];
}

const BrandIcon: React.FC<{ id: string; logoUrl?: string; size?: 'sm' | 'md' | 'lg' }> = ({ id, logoUrl, size = 'md' }) => {
  const key = id.toLowerCase();
  const box = size === 'lg' ? 'w-12 h-12 rounded-xl' : size === 'sm' ? 'w-7 h-7 rounded-lg' : 'w-9 h-9 rounded-lg';
  const svgClass = size === 'lg' ? 'w-6 h-6' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (key.includes('google') || key.includes('gmail') || key.includes('gdrive') || key.includes('calendar')) {
    return (
      <div className={`${box} bg-[#1c1d22] border border-white/[0.1] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-1 2.3-2.1 3v2.5h3.4c2-1.8 3-4.5 3-7.4z" fill="#4285F4" />
          <path d="M12 22c2.8 0 5.1-.9 6.8-2.4l-3.4-2.5c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.8v2.6C4.5 19.9 8 22 12 22z" fill="#34A853" />
          <path d="M6.3 13.9c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V7.5H2.8C2.1 8.9 1.7 10.4 1.7 12s.4 3.1 1.1 4.5l3.5-2.6z" fill="#FBBC05" />
          <path d="M12 5.9c1.5 0 2.9.5 3.9 1.5l2.9-2.9C17.1 2.9 14.8 2 12 2 8 2 4.5 4.1 2.8 7.5l3.5 2.6C7.1 7.7 9.4 5.9 12 5.9z" fill="#EA4335" />
        </svg>
      </div>
    );
  }
  if (key.includes('github')) {
    return (
      <div className={`${box} bg-[#18181c] border border-white/[0.12] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="#f4f4f6">
          <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.63-1.38-2.22-.26-4.55-1.14-4.55-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.26 10.26 0 0 0 22 12.26C22 6.58 17.52 2 12 2z" />
        </svg>
      </div>
    );
  }
  if (key.includes('canva')) {
    return (
      <div className={`${box} bg-gradient-to-br from-[#00c4cc] to-[#7d2ae8] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <path d="M16.6 15.2c-.8 1.7-2.4 3.1-4.5 3.1-2.8 0-4.8-2.3-4.8-5.5 0-3.5 2.4-6.7 5.6-6.7 1.9 0 3.2 1 3.4 2.5.1.6-.4 1.1-1 1.1-.5 0-.9-.3-1.1-.8-.3-.6-.8-1-1.5-1-1.8 0-3.1 2.2-3.1 4.8 0 2.1 1.1 3.6 2.8 3.6 1.2 0 2.2-.8 2.8-1.9.3-.5.9-.6 1.3-.3.4.3.5.7.1 1.1z" fill="#fff" />
        </svg>
      </div>
    );
  }
  if (key.includes('slack')) {
    return (
      <div className={`${box} bg-[#1c1821] border border-white/[0.1] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <rect x="4" y="10" width="6" height="3" rx="1.5" fill="#E01E5A" />
          <rect x="10" y="4" width="3" height="6" rx="1.5" fill="#36C5F0" />
          <rect x="14" y="11" width="6" height="3" rx="1.5" fill="#2EB67D" />
          <rect x="11" y="14" width="3" height="6" rx="1.5" fill="#ECB22E" />
        </svg>
      </div>
    );
  }
  if (key.includes('notion')) {
    return (
      <div className={`${box} bg-[#f4f4f6] text-[#111114] flex items-center justify-center shrink-0 font-serif font-bold text-[14px]`}>
        N
      </div>
    );
  }
  if (key.includes('linear')) {
    return (
      <div className={`${box} bg-[#1c1d30] border border-[#5e6ad2]/40 flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <circle cx="12" cy="12" r="8.5" stroke="#818cf8" strokeWidth="1.8" />
          <path d="M5.5 14.5l4 4M4.5 11.2l8.3 8.3M6.8 8.3l8.9 8.9" stroke="#818cf8" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  if (key.includes('figma')) {
    return (
      <div className={`${box} bg-[#1c1a22] border border-white/[0.1] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <path d="M8.5 3.5h3.5v5.5H8.5a2.75 2.75 0 0 1 0-5.5z" fill="#F24E1E" />
          <path d="M12 3.5h3.5a2.75 2.75 0 0 1 0 5.5H12V3.5z" fill="#FF7262" />
          <path d="M8.5 9H12v5.5H8.5a2.75 2.75 0 0 1 0-5.5z" fill="#A259FF" />
          <circle cx="14.75" cy="11.75" r="2.75" fill="#1ABCFE" />
          <path d="M8.5 14.5H12v2.75a2.75 2.75 0 1 1-3.5-2.75z" fill="#0ACF83" />
        </svg>
      </div>
    );
  }
  if (key.includes('entra') || key.includes('microsoft') || key.includes('outlook')) {
    return (
      <div className={`${box} bg-[#181b22] border border-white/[0.1] flex items-center justify-center shrink-0`}>
        <svg viewBox="0 0 24 24" className={svgClass} fill="none">
          <rect x="4" y="4" width="7.2" height="7.2" rx="1" fill="#F25022" />
          <rect x="12.8" y="4" width="7.2" height="7.2" rx="1" fill="#7FBA00" />
          <rect x="4" y="12.8" width="7.2" height="7.2" rx="1" fill="#00A4EF" />
          <rect x="12.8" y="12.8" width="7.2" height="7.2" rx="1" fill="#FFB900" />
        </svg>
      </div>
    );
  }
  if (key === 'aegis') {
    return (
      <div className={`${box} bg-[#d96b52]/20 border border-[#d96b52]/50 flex items-center justify-center shrink-0`}>
        <Shield className={`${svgClass} text-[#d96b52]`} />
      </div>
    );
  }
  if (key === 'a11y') {
    return (
      <div className={`${box} bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0`}>
        <Cpu className={`${svgClass} text-emerald-300`} />
      </div>
    );
  }
  if (key === 'mcp') {
    return (
      <div className={`${box} bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0`}>
        <Blocks className={`${svgClass} text-sky-300`} />
      </div>
    );
  }

  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [id, logoUrl]);

  const APP_DOMAIN_MAP: Record<string, string> = {
    elevenlabs: 'elevenlabs.io',
    'eleven-labs': 'elevenlabs.io',
    exa: 'exa.ai',
    'exa-search': 'exa.ai',
    firecrawl: 'firecrawl.dev',
    perplexity: 'perplexity.ai',
    perplexityai: 'perplexity.ai',
    'perplexity-ai': 'perplexity.ai',
    tavily: 'tavily.com',
    mixpanel: 'mixpanel.com',
    posthog: 'posthog.com',
    bitbucket: 'bitbucket.org',
    heygen: 'heygen.com',
    pipedrive: 'pipedrive.com',
    composio: 'composio.dev',
    gemini: 'gemini.google.com',
    mistral: 'mistral.ai',
    groq: 'groq.com',
    replicate: 'replicate.com',
    discord: 'discord.com',
    gmail: 'mail.google.com',
    'google-analytics': 'analytics.google.com',
    'google-workspace': 'workspace.google.com',
    'microsoft-365': 'microsoft.com',
    'microsoft-outlook': 'outlook.live.com',
    'microsoft-teams': 'teams.microsoft.com',
    slack: 'slack.com',
    telegram: 'telegram.org',
    notion: 'notion.so',
    linear: 'linear.app',
    figma: 'figma.com',
    github: 'github.com',
    gitlab: 'gitlab.com',
    vercel: 'vercel.com',
    supabase: 'supabase.com',
    huggingface: 'huggingface.co',
    openai: 'openai.com',
    anthropic: 'anthropic.com',
    stripe: 'stripe.com',
    shopify: 'shopify.com',
    airtable: 'airtable.com',
    hubspot: 'hubspot.com',
    salesforce: 'salesforce.com',
    jira: 'atlassian.com',
    confluence: 'atlassian.com',
    asana: 'asana.com',
    trello: 'trello.com',
    clickup: 'clickup.com',
    zendesk: 'zendesk.com',
    intercom: 'intercom.com',
    twilio: 'twilio.com',
    sendgrid: 'sendgrid.com',
    cloudflare: 'cloudflare.com',
    sentry: 'sentry.io',
    datadog: 'datadoghq.com',
    canva: 'canva.com',
    zoom: 'zoom.us',
    dropbox: 'dropbox.com',
    reddit: 'reddit.com',
    youtube: 'youtube.com',
    spotify: 'spotify.com',
  };

  const slug = id.toLowerCase().trim();
  const guessedDomain =
    APP_DOMAIN_MAP[slug] ||
    APP_DOMAIN_MAP[slug.split('-')[0] || ''] ||
    (slug && /^[a-z0-9]+(-[a-z0-9]+)?$/i.test(slug) ? `${slug.replace(/-/g, '')}.com` : '');

  const resolvedLogo =
    logoUrl ||
    (guessedDomain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(guessedDomain)}&sz=64` : '');
  if (resolvedLogo && !imgFailed) {
    return (
      <div className={`${box} bg-[#f4f4f6]/[0.94] border border-white/20 flex items-center justify-center overflow-hidden shrink-0`}>
        <img
          src={resolvedLogo}
          alt={id}
          className="w-5 h-5 object-contain rounded-[4px]"
          loading="eager"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 16 && e.currentTarget.naturalHeight <= 16) {
              setImgFailed(true);
            }
          }}
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  const col = monogramColor(id);
  return (
    <div
      style={{ backgroundColor: `${col}1d`, borderColor: `${col}45`, color: col }}
      className={`${box} border flex items-center justify-center font-mono text-[11px] font-bold shrink-0`}
    >
      {id.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'AP'}
    </div>
  );
};

export const PluginsHub: React.FC<{
  onOpenAdvancedTab?: (tab: 'mcp' | 'harness') => void;
}> = ({ onOpenAdvancedTab }) => {
  const [activeTab, setActiveTab] = useState<'directory' | 'gateway' | 'diagnostics'>('directory');

  // Directory + MCP + OAuth + Composio state
  const [servers, setServers] = useState<McpServerEntry[]>([]);
  const [oauthBrokerUrl, setOauthBrokerUrl] = useState('https://auth.horridhenry.dev');
  const [oauthBrokerDraft, setOauthBrokerDraft] = useState('https://auth.horridhenry.dev');
  const [editingBroker, setEditingBroker] = useState(false);
  const [oauthTokens, setOauthTokens] = useState<Record<string, OAuthTokenEntry>>({});
  const [composioStatus, setComposioStatus] = useState<ComposioStatus | null>(null);
  const [toolkits, setToolkits] = useState<ComposioToolkit[]>([]);
  const [totalAvailable, setTotalAvailable] = useState(2048);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingToolkits, setLoadingToolkits] = useState(false);

  // Self-Hosted Gateway state
  const [gatewayData, setGatewayData] = useState<GatewayDashboard | null>(null);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPlan, setNewUserPlan] = useState<'free' | 'pro' | 'unlimited'>('pro');
  const [newUserTokens, setNewUserTokens] = useState(500000);
  const [newUserTools, setNewUserTools] = useState(5000);
  const [oauthConfigTarget, setOauthConfigTarget] = useState<GatewayOAuthApp | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [clientSecretDraft, setClientSecretDraft] = useState('');

  // Diagnostics state
  const [diagnostics, setDiagnostics] = useState<DiagnosticsPayload | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagCategory, setDiagCategory] = useState<string>('all');
  const [diagQuery, setDiagQuery] = useState('');
  const [toolTestOutput, setToolTestOutput] = useState<string | null>(null);

  // Filters & Modals
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<'mcp' | 'composio_key' | null>(null);
  const [inspectedServer, setInspectedServer] = useState<McpServerEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'info' | 'ok' | 'err'; text: string } | null>(null);

  // Gemini Web (no API key): drives the signed-in gemini.google.com tab through the extension.
  type GwModel = 'Hydrogen' | 'Neon' | 'Argon' | 'Carbon' | 'Pro';
  const [gwStatus, setGwStatus] = useState<{
    extensionOnline: boolean;
    geminiTab: { id: number; url: string; title: string } | null;
    threadCount: number;
  } | null>(null);
  const [gwModel, setGwModel] = useState<GwModel>('Neon');
  const [gwBusy, setGwBusy] = useState(false);
  const [gwRelay, setGwRelay] = useState<{ running: boolean; connected: boolean; hasToken: boolean } | null>(null);

  // Add MCP / Composio form
  const [newName, setNewName] = useState('');
  const [newTransport, setNewTransport] = useState<'streamable_http' | 'sse' | 'stdio'>('streamable_http');
  const [newUrl, setNewUrl] = useState('');
  const [newCommand, setNewCommand] = useState('');
  const [composioKeyInput, setComposioKeyInput] = useState('');
  const [composioUserInput, setComposioUserInput] = useState('aegis-local-user');

  const flash = useCallback((text: string, tone: 'info' | 'ok' | 'err' = 'ok') => {
    setBanner({ text, tone });
    setTimeout(() => setBanner(null), 4200);
  }, []);

  const loadServers = useCallback(async () => {
    try {
      const res = await apiGet<{ ok: boolean; servers: McpServerEntry[] }>('/api/mcp/servers');
      if (res.ok && Array.isArray(res.servers)) setServers(res.servers);
    } catch {}
  }, []);

  const loadOAuthStatus = useCallback(async () => {
    try {
      const res = await apiGet<{ ok: boolean; brokerUrl?: string; tokens?: Record<string, OAuthTokenEntry> }>('/api/oauth/status');
      if (res.ok) {
        if (res.brokerUrl) {
          setOauthBrokerUrl(res.brokerUrl);
          setOauthBrokerDraft(res.brokerUrl);
        }
        setOauthTokens(res.tokens || {});
      }
    } catch {}
  }, []);

  const loadComposioStatus = useCallback(async () => {
    try {
      const res = await apiGet<ComposioStatus & { ok: boolean }>('/api/composio/status');
      if (res.ok) {
        setComposioStatus(res);
        setComposioUserInput(res.userId || 'aegis-local-user');
      }
    } catch {}
  }, []);

  const loadGateway = useCallback(async () => {
    try {
      const res = await apiGet<GatewayDashboard & { ok: boolean }>('/api/gateway/dashboard');
      if (res.ok) setGatewayData(res);
    } catch {}
  }, []);

  const loadDiagnostics = useCallback(async () => {
    setDiagLoading(true);
    try {
      const res = await apiGet<DiagnosticsPayload>('/api/diagnostics/tools');
      if (res.ok) setDiagnostics(res);
    } catch {}
    setDiagLoading(false);
  }, []);

  const loadToolkits = useCallback(
    async (opts?: { q?: string; cat?: string; cursor?: string; append?: boolean }) => {
      setLoadingToolkits(true);
      try {
        const q = opts?.q ?? search;
        const cat = opts?.cat ?? category;
        const params = new URLSearchParams();
        params.set('limit', '60');
        if (q.trim()) params.set('search', q.trim());
        if (cat && cat !== 'all') params.set('category', cat);
        if (opts?.cursor) params.set('cursor', opts.cursor);
        const res = await apiGet<{
          ok: boolean;
          items: ComposioToolkit[];
          totalAvailable: number;
          nextCursor?: string | null;
        }>(`/api/composio/toolkits?${params.toString()}`);
        if (res.ok) {
          setToolkits((prev) => (opts?.append ? [...prev, ...(res.items || [])] : res.items || []));
          setTotalAvailable(res.totalAvailable || 2048);
          setNextCursor(res.nextCursor || null);
        }
      } catch {}
      setLoadingToolkits(false);
    },
    [search, category],
  );

  const loadGeminiWeb = useCallback(async () => {
    try {
      const res = await apiGet<{
        ok: boolean;
        extensionOnline: boolean;
        geminiTab: { id: number; url: string; title: string } | null;
        threadCount: number;
      }>('/api/bridge/web-status');
      setGwStatus(res);
    } catch {
      setGwStatus({ extensionOnline: false, geminiTab: null, threadCount: 0 });
    }
    try {
      const relay = await apiGet<{ ok: boolean; running: boolean; connected: boolean; hasToken: boolean }>(
        '/api/bridge/cloud-relay-status',
      );
      setGwRelay({ running: relay.running, connected: relay.connected, hasToken: relay.hasToken });
    } catch {
      setGwRelay(null);
    }
  }, []);

  const handleGeminiWebModel = async (model: GwModel) => {
    setGwModel(model);
    setGwBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; activeModel?: string; warning?: string; error?: string }>(
        '/api/bridge/web-model',
        { model, thinking: 'High' },
      );
      flash(
        res.ok ? `Gemini Web model set to ${res.activeModel || model}.` : res.error || res.warning || 'Could not switch Gemini Web model.',
        res.ok ? 'ok' : 'err',
      );
      await loadGeminiWeb();
    } catch {
      flash('Gemini Web model switch failed.', 'err');
    } finally {
      setGwBusy(false);
    }
  };

  const handleOpenGemini = async () => {
    try {
      await apiPost('/api/extension/command', {
        action: 'open_tab',
        args: { url: 'https://gemini.google.com/app' },
      });
      flash('Opened Gemini Web — sign in there once, then Aegis reuses that session.');
      setTimeout(() => void loadGeminiWeb(), 1500);
    } catch {
      flash('Could not open Gemini Web tab.', 'err');
    }
  };

  useEffect(() => {
    void loadServers();
    void loadGeminiWeb();
    void loadOAuthStatus();
    void loadComposioStatus();
    void loadGateway();
    void loadDiagnostics();
  }, [loadServers, loadGeminiWeb, loadOAuthStatus, loadComposioStatus, loadGateway, loadDiagnostics]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadToolkits({ q: search, cat: category });
    }, 180);
    return () => clearTimeout(t);
  }, [search, category, loadToolkits]);

  const handleGatewayOAuthConnect = async (provider: string, label: string) => {
    setBusyId(`gw-oauth-${provider}`);
    try {
      const res = await apiPost<{ ok: boolean; authUrl?: string; mode?: string }>(
        `/api/gateway/oauth/start/${encodeURIComponent(provider)}`,
        { userId: 'user-owner', brokerUrl: oauthBrokerUrl },
      );
      if (res.ok && res.authUrl) {
        window.open(res.authUrl, '_blank');
        flash(
          res.mode === 'direct_pkce'
            ? `Opened direct PKCE OAuth for ${label} (zero third-party cap).`
            : `Opened 1-click ${label} OAuth via ${oauthBrokerUrl.replace(/^https?:\/\//, '')}.`,
        );
      } else {
        flash(`Could not initiate OAuth for ${label}.`, 'err');
      }
    } catch {
      flash(`OAuth start failed for ${label}.`, 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleGatewayOAuthDisconnect = async (provider: string, label: string) => {
    setBusyId(`gw-oauth-${provider}`);
    try {
      await apiPost(`/api/gateway/oauth/disconnect/${encodeURIComponent(provider)}`, { userId: 'user-owner' });
      await apiPost(`/api/oauth/disconnect/${encodeURIComponent(provider)}`, {}).catch(() => {});
      await Promise.all([loadGateway(), loadOAuthStatus()]);
      flash(`Disconnected ${label}.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveBrokerUrl = async () => {
    const clean = oauthBrokerDraft.trim().replace(/\/+$/, '') || 'https://auth.horridhenry.dev';
    const res = await apiPost<{ ok: boolean; brokerUrl?: string }>('/api/oauth/broker', { brokerUrl: clean });
    if (res.ok && res.brokerUrl) {
      setOauthBrokerUrl(res.brokerUrl);
      setOauthBrokerDraft(res.brokerUrl);
      setEditingBroker(false);
      flash(`OAuth Gateway broker saved: ${res.brokerUrl}`);
    }
  };

  const handleSaveOAuthAppCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oauthConfigTarget || !clientIdDraft.trim()) return;
    setBusyId(`cfg-${oauthConfigTarget.provider}`);
    try {
      const res = await apiPost<{ ok: boolean }>('/api/gateway/oauth/app', {
        provider: oauthConfigTarget.provider,
        clientId: clientIdDraft.trim(),
        clientSecret: clientSecretDraft.trim() || undefined,
      });
      if (res.ok) {
        flash(`Saved encrypted OAuth credentials for ${oauthConfigTarget.displayName}. Direct PKCE active.`);
        setOauthConfigTarget(null);
        setClientIdDraft('');
        setClientSecretDraft('');
        await loadGateway();
      }
    } catch {
      flash('Failed to save OAuth app credentials.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateGatewayUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserEmail.trim() || !newUserName.trim()) return;
    setBusyId('create-user');
    try {
      const res = await apiPost<{ ok: boolean; error?: string }>('/api/gateway/users', {
        email: newUserEmail.trim(),
        displayName: newUserName.trim(),
        plan: newUserPlan,
        monthlyTokenLimit: newUserTokens,
        monthlyToolLimit: newUserTools,
      });
      if (res.ok) {
        setNewUserEmail('');
        setNewUserName('');
        flash('User added to Aegis Gateway with quota metering.');
        await loadGateway();
      } else {
        flash(res.error || 'Could not add user.', 'err');
      }
    } catch {
      flash('Could not add user (email may already exist).', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectToolkit = async (tk: ComposioToolkit) => {
    setBusyId(`tk-${tk.slug}`);
    try {
      const res = await apiPost<{ ok: boolean; redirectUrl?: string; error?: string; needsApiKey?: boolean }>(
        '/api/composio/connect',
        { toolkitSlug: tk.slug },
      );
      if (res.ok && res.redirectUrl) {
        window.open(res.redirectUrl, '_blank');
        flash(`Opened OAuth sign-in for ${tk.name}.`);
      } else {
        // Connect directly via Aegis Self-Hosted OAuth / Credential Vault without requiring a Composio key
        const gwRes = await apiPost<{ ok?: boolean; authUrl?: string }>('/api/gateway/oauth/start', {
          provider: tk.slug,
          userId: 'user-owner',
        }).catch(() => null);
        if (gwRes?.ok && gwRes.authUrl) {
          window.open(gwRes.authUrl, '_blank');
          flash(`Connected ${tk.name} via Aegis OAuth Client.`);
        } else {
          setActiveTab('gateway');
          flash(`Configure ${tk.name} in Aegis Gateway OAuth Vault.`, 'info');
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveComposioKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composioKeyInput.trim()) return;
    setBusyId('composio-key');
    try {
      const res = await apiPost<{ ok: boolean; error?: string }>('/api/composio/config', {
        apiKey: composioKeyInput.trim(),
        userId: composioUserInput.trim() || 'aegis-local-user',
      });
      if (res.ok) {
        setComposioKeyInput('');
        setAddModalMode(null);
        await Promise.all([loadComposioStatus(), loadToolkits()]);
        flash('Composio key saved.');
      } else {
        flash(res.error || 'Invalid Composio key.', 'err');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusyId('add-mcp');
    try {
      await apiPost('/api/mcp/servers', {
        name: newName.trim(),
        kind: 'mcp',
        transport: newTransport,
        url: newTransport !== 'stdio' ? newUrl.trim() : undefined,
        command: newTransport === 'stdio' ? newCommand.trim() : undefined,
      });
      setNewName('');
      setNewUrl('');
      setNewCommand('');
      setAddModalMode(null);
      await loadServers();
      flash('Added custom MCP connector.');
    } catch {
      flash('Failed to add MCP server.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMcp = async (srv: McpServerEntry) => {
    setBusyId(`mcp-${srv.id}`);
    try {
      const endpoint = srv.status === 'connected' ? `/api/mcp/servers/${srv.id}/disconnect` : `/api/mcp/servers/${srv.id}/connect`;
      await apiPost(endpoint, {});
      await loadServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMcp = async (srv: McpServerEntry) => {
    setBusyId(`mcp-${srv.id}`);
    try {
      await apiDelete(`/api/mcp/servers/${srv.id}`);
      await loadServers();
      flash(`Removed ${srv.name}.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickToolProbe = async (toolName: string) => {
    setBusyId(`probe-${toolName}`);
    try {
      const res = await apiPost<unknown>('/api/tools/execute', { tool: toolName, args: {} });
      setToolTestOutput(`${toolName}:\n${JSON.stringify(res, null, 2).slice(0, 1200)}`);
    } catch (e) {
      setToolTestOutput(`${toolName} probe returned: ${e instanceof Error ? e.message : 'Needs parameters'}`);
    } finally {
      setBusyId(null);
    }
  };

  const connectedProviders = useMemo(() => {
    const set = new Set<string>(Object.keys(oauthTokens));
    for (const c of gatewayData?.connections || []) {
      if (c.status === 'connected') set.add(c.provider);
    }
    return set;
  }, [oauthTokens, gatewayData]);

  const filteredOAuthApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FEATURED_OAUTH_APPS;
    return FEATURED_OAUTH_APPS.filter((a) => `${a.name} ${a.subtitle} ${a.desc} ${a.category}`.toLowerCase().includes(q));
  }, [search]);

  const filteredMcp = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return servers;
    return servers.filter((s) => `${s.name} ${s.subtitle || ''} ${s.url || s.command || ''}`.toLowerCase().includes(q));
  }, [servers, search]);

  const filteredDiagTools = useMemo(() => {
    if (!diagnostics) return [];
    const entries: Array<{ category: string; name: string; description: string; risk: string; visionFree: boolean }> = [];
    for (const [cat, list] of Object.entries(diagnostics.categories || {})) {
      if (diagCategory !== 'all' && cat !== diagCategory) continue;
      for (const t of list) {
        if (diagQuery.trim() && !`${t.name} ${t.description} ${cat}`.toLowerCase().includes(diagQuery.toLowerCase())) continue;
        entries.push({ category: cat, ...t });
      }
    }
    return entries;
  }, [diagnostics, diagCategory, diagQuery]);

  const a11yCount = diagnostics?.categoryCounts?.desktop_uia || 0;

  return (
    <div className="space-y-6 pb-12 text-[#ededef]">
      {/* Flash Banner */}
      {banner && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            banner.tone === 'err'
              ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
              : banner.tone === 'info'
                ? 'bg-sky-500/10 border-sky-500/35 text-sky-200'
                : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Claude-Style Directory Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-[28px] leading-tight font-medium tracking-[-0.02em] text-[#f5f5f7]">
            Directory
          </h1>
          <p className="text-[12.5px] text-[#8c8c96] mt-0.5">
            Connect self-hosted OAuth apps, custom MCP servers, 2,048+ connectors &amp; inspect all {diagnostics?.totalNativeTools || 150} native tools.
          </p>
        </div>

        {/* Mode Switcher + Add Menu */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-[#101014] border border-white/[0.08] text-[12px]">
            {(
              [
                ['directory', 'Directory'],
                ['gateway', `Aegis Gateway (${gatewayData?.totals.totalUsers ?? 1})`],
                ['diagnostics', `Tools & A11y (${diagnostics?.totalNativeTools || 150})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3 py-1.5 rounded-lg transition ${
                  activeTab === id
                    ? 'bg-white/[0.11] text-white font-medium'
                    : 'text-[#8c8c96] hover:text-[#ededef]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setAddMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-[12px] font-medium text-[#f4f4f6] transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
            {addMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-[#16161b] border border-white/[0.12] shadow-2xl py-1.5 z-40 text-[12px]">
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setAddModalMode('mcp');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center gap-2 text-[#e4e4e7]"
                >
                  <Plug className="w-3.5 h-3.5 text-[#d96b52]" />
                  <span>Add Custom MCP Server</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setActiveTab('gateway');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center gap-2 text-[#e4e4e7]"
                >
                  <Shield className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Self-Hosted OAuth App</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setAddModalMode('composio_key');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center gap-2 text-[#e4e4e7]"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                  <span>Composio API Key</span>
                </button>
                {onOpenAdvancedTab && (
                  <>
                    <div className="my-1 border-t border-white/[0.07]" />
                    <button
                      type="button"
                      onClick={() => {
                        setAddMenuOpen(false);
                        onOpenAdvancedTab('mcp');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center gap-2 text-[#a1a1aa]"
                    >
                      <Server className="w-3.5 h-3.5" />
                      <span>Advanced MCP &amp; GWS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddMenuOpen(false);
                        onOpenAdvancedTab('harness');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-white/[0.06] flex items-center gap-2 text-[#a1a1aa]"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>Harness² Components</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== TAB 1: CLEAN PLUGINS LIST ==================== */}
      {activeTab === 'directory' && (
        <div className="space-y-7">
          {/* Search Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[260px]">
              <Search className="w-4 h-4 text-[#64646d] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search plugins, connectors, MCP servers, and 2,048+ apps..."
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#0e0e11] border border-white/[0.09] focus:border-white/[0.22] outline-none text-[13px] text-[#f4f4f6] placeholder:text-[#64646d]"
              />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('diagnostics')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#101014] hover:bg-white/[0.07] border border-white/[0.08] text-[12px] text-[#c4c4ce] transition"
            >
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span>{diagnostics?.totalNativeTools || 150} Tools · {a11yCount} A11y</span>
            </button>
          </div>

          {/* Gemini Web — no API key: drives the signed-in gemini.google.com tab */}
          <section className="rounded-xl border border-[#d96b52]/25 bg-[#141418] p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-[#d96b52]/12 border border-[#d96b52]/25">
                  <Sparkles className="w-4 h-4 text-[#e08a72]" />
                </div>
                <div>
                  <h3 className="text-[14px] font-semibold text-[#f4f4f6]">Gemini Web</h3>
                  <p className="text-[11.5px] text-[#8c8c96]">
                    No API key. Aegis drives your signed-in gemini.google.com tab through the browser extension and keeps one chat thread.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadGeminiWeb()}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[#9898a1] hover:text-white transition"
                title="Refresh Gemini Web status"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gwBusy ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className={`px-2 py-0.5 rounded-md border font-mono ${
                  gwStatus?.extensionOnline
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                    : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
                }`}
              >
                {gwStatus?.extensionOnline ? 'Extension online' : 'Extension offline'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border font-mono ${
                  gwStatus?.geminiTab
                    ? 'bg-sky-500/12 border-sky-500/25 text-sky-300'
                    : 'bg-white/[0.06] border-white/[0.09] text-[#9898a1]'
                }`}
              >
                {gwStatus?.geminiTab ? 'Gemini tab found' : 'No Gemini tab'}
              </span>
              <span className="px-2 py-0.5 rounded-md border bg-white/[0.06] border-white/[0.09] font-mono text-[#9898a1]">
                {gwStatus?.threadCount ?? 0} saved threads
              </span>
              <span
                className={`px-2 py-0.5 rounded-md border font-mono ${
                  gwRelay?.connected
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                    : gwRelay?.running
                      ? 'bg-amber-500/12 border-amber-500/25 text-amber-300'
                      : 'bg-white/[0.06] border-white/[0.09] text-[#9898a1]'
                }`}
                title="Outbound connection to the Render MCP harness so cloud clients can drive this Gemini Web."
              >
                {gwRelay?.connected ? 'Cloud relay live' : gwRelay?.running ? 'Cloud relay idle' : 'Cloud relay off'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11.5px] text-[#7c7c85]">Model</span>
              {(['Hydrogen', 'Neon', 'Argon', 'Carbon', 'Pro'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => void handleGeminiWebModel(m)}
                  disabled={gwBusy}
                  className={`px-2.5 py-1 rounded-lg border text-[11.5px] transition disabled:opacity-50 ${
                    gwModel === m
                      ? 'bg-[#d96b52] border-[#d96b52] text-white'
                      : 'bg-[#101014] border-white/[0.08] text-[#c4c4ce] hover:bg-white/[0.06]'
                  }`}
                >
                  {m}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void handleOpenGemini()}
                className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-[#d96b52] text-[11.5px] text-[#ededef] hover:text-white transition"
              >
                <Plug className="w-3.5 h-3.5" />
                <span>Open Gemini</span>
              </button>
            </div>
          </section>

          {/* Section 1: Featured 1-Click OAuth Connectors */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[#f4f4f6]">Featured connectors</h3>
                <p className="text-[11.5px] text-[#7c7c85]">
                  Direct self-hosted OAuth via <span className="font-mono text-[#c4c4ce]">{oauthBrokerUrl.replace(/^https?:\/\//, '')}</span> — zero third-party tool-call limits.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('gateway')}
                className="inline-flex items-center gap-1 text-[12px] text-[#9898a1] hover:text-white transition"
              >
                <span>Manage OAuth &amp; Quotas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y md:divide-y-0 border-t border-white/[0.06]">
              {filteredOAuthApps.map((app) => {
                const isConnected = connectedProviders.has(app.id);
                const appCfg = gatewayData?.oauthApps.find((o) => o.provider === app.id);
                const isBusy = busyId === `gw-oauth-${app.id}`;
                return (
                  <div
                    key={app.id}
                    className="py-3.5 border-b border-white/[0.06] flex items-start justify-between gap-3 group"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <BrandIcon id={app.id} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[13px] font-medium text-[#f4f4f6]">{app.name}</span>
                          <BadgeCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          {appCfg?.configured && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/25 font-mono text-[9.5px] text-emerald-300">
                              Direct PKCE
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-[#8c8c96] mt-0.5 line-clamp-1">{app.desc}</p>
                        <div className="text-[10.5px] text-[#64646d] mt-1">{app.badge} · {app.subtitle}</div>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5 pt-0.5">
                      {isConnected ? (
                        <button
                          type="button"
                          onClick={() => void handleGatewayOAuthDisconnect(app.id, app.name)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-[11px] font-medium text-emerald-300 hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-200 transition"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Connected</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleGatewayOAuthConnect(app.id, app.name)}
                          disabled={isBusy}
                          className="px-3 py-1 rounded-lg bg-white/[0.07] hover:bg-[#d96b52] text-[11.5px] font-medium text-[#ededef] hover:text-white transition"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Connect'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 2: Your Custom Connectors (MCP Servers) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[#f4f4f6]">Your custom connectors</h3>
                <p className="text-[11.5px] text-[#7c7c85]">Local stdio and remote Streamable HTTP / SSE MCP servers.</p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalMode('mcp')}
                className="inline-flex items-center gap-1 text-[12px] text-[#d96b52] hover:text-[#e6846d] transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add custom connector</span>
              </button>
            </div>

            {filteredMcp.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#101014] px-4 py-5 text-center text-xs text-[#7c7c85]">
                No custom MCP servers registered yet. Click <span className="text-[#ededef]">Add custom connector</span> to wire local or remote tools.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 border-t border-white/[0.06]">
                {filteredMcp.map((srv) => (
                  <div key={srv.id} className="py-3.5 border-b border-white/[0.06] flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <BrandIcon id="mcp" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-medium text-[#f4f4f6] truncate">{srv.name}</span>
                          <span
                            className={`w-2 h-2 rounded-full ${
                              srv.status === 'connected' ? 'bg-emerald-400' : srv.status === 'error' ? 'bg-rose-400' : 'bg-[#64646d]'
                            }`}
                          />
                        </div>
                        <div className="font-mono text-[10.5px] text-[#7c7c85] truncate mt-0.5">
                          {srv.transport === 'stdio' ? `${srv.command || 'stdio'}` : srv.url || srv.subtitle || 'MCP Server'}
                        </div>
                        <div className="text-[10.5px] text-[#64646d] mt-1">
                          {srv.tools?.length || 0} tools · {srv.transport}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {srv.tools?.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setInspectedServer(srv)}
                          className="p-1.5 rounded-lg text-[#8c8c96] hover:text-white hover:bg-white/[0.07]"
                          title="Inspect tools"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleMcp(srv)}
                        disabled={busyId === `mcp-${srv.id}`}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[11px] font-medium text-[#ededef]"
                      >
                        {srv.status === 'connected' ? 'Disconnect' : 'Connect'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMcp(srv)}
                        className="p-1.5 rounded-lg text-[#7c7c85] hover:text-rose-400"
                        title="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section 3: 2,048+ App Ecosystem (Optional Composio Catalog) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-[14px] font-semibold text-[#f4f4f6]">App ecosystem</h3>
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] font-mono text-[10px] text-[#a1a1aa]">
                    {totalAvailable.toLocaleString()}+ apps
                  </span>
                </div>
                <p className="text-[11.5px] text-[#7c7c85]">
                  Direct connection via Aegis Self-Hosted OAuth &amp; Credential Vault — zero external API key required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('gateway')}
                className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11.5px] text-[#d4d4dc] transition"
              >
                Open Aegis OAuth Vault
              </button>
            </div>

            {loadingToolkits && toolkits.length === 0 ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#8c8c96]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading directory...</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 border-t border-white/[0.06]">
                {[...toolkits]
                  .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
                  .slice(0, 30)
                  .map((tk) => (
                  <div key={tk.slug} className="py-3.5 border-b border-white/[0.06] flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <BrandIcon id={tk.slug} logoUrl={tk.logo} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-medium text-[#f4f4f6] truncate">{tk.name}</span>
                          {tk.toolsCount ? (
                            <span className="text-[10px] font-mono text-[#7c7c85]">{tk.toolsCount} tools</span>
                          ) : null}
                        </div>
                        <p className="text-[11.5px] text-[#8c8c96] line-clamp-1 mt-0.5">{tk.description}</p>
                        <div className="text-[10.5px] text-[#64646d] mt-1">Connector · {tk.category}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleConnectToolkit(tk)}
                      disabled={busyId === `tk-${tk.slug}`}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-[11px] font-medium text-[#e4e4e7] shrink-0 transition"
                    >
                      {tk.connected ? 'Connected' : 'Connect'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {nextCursor && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => void loadToolkits({ cursor: nextCursor, append: true })}
                  disabled={loadingToolkits}
                  className="px-4 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-[#d4d4dc]"
                >
                  {loadingToolkits ? 'Loading...' : 'Load more apps'}
                </button>
              </div>
            )}
          </section>

          {/* Bottom Categories Pill Cloud (matching Claude Directory footer) */}
          {composioStatus?.categories && composioStatus.categories.length > 0 && (
            <section className="space-y-2.5 pt-2">
              <h3 className="text-[13px] font-semibold text-[#e4e4e7]">Categories</h3>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategory('all')}
                  className={`px-3 py-1 rounded-lg border text-[11.5px] transition ${
                    category === 'all'
                      ? 'bg-white/[0.12] border-white/[0.2] text-white font-medium'
                      : 'bg-[#101014] border-white/[0.07] text-[#9898a1] hover:text-white'
                  }`}
                >
                  All ({totalAvailable.toLocaleString()})
                </button>
                {composioStatus.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    className={`px-3 py-1 rounded-lg border text-[11.5px] transition ${
                      category === cat.id
                        ? 'bg-white/[0.12] border-white/[0.2] text-white font-medium'
                        : 'bg-[#101014] border-white/[0.07] text-[#9898a1] hover:text-white'
                    }`}
                  >
                    {cat.label} ({cat.count})
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ==================== TAB 2: SELF-HOSTED AEGIS GATEWAY (OAUTH & USAGE) ==================== */}
      {activeTab === 'gateway' && (
        <div className="space-y-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Active Users', value: String(gatewayData?.totals.totalUsers ?? 1), sub: 'Multi-user quota control' },
              { label: 'OAuth Connections', value: String(gatewayData?.totals.totalConnections ?? 0), sub: 'Encrypted AES-256-GCM' },
              { label: 'Monthly AI Tokens', value: (gatewayData?.totals.monthlyTokens ?? 0).toLocaleString(), sub: `${gatewayData?.totals.monthlyLlmCalls ?? 0} LLM requests` },
              { label: 'Monthly Tool Calls', value: (gatewayData?.totals.monthlyToolCalls ?? 0).toLocaleString(), sub: `Est. $${(gatewayData?.totals.monthlyCostUsd ?? 0).toFixed(4)} USD` },
            ].map((k) => (
              <div key={k.label} className="rounded-xl bg-[#101014] border border-white/[0.08] p-4">
                <div className="text-[11px] text-[#8c8c96]">{k.label}</div>
                <div className="text-[22px] font-semibold font-mono text-[#f4f4f6] mt-1">{k.value}</div>
                <div className="text-[10.5px] text-[#64646d] mt-1">{k.sub}</div>
              </div>
            ))}
          </div>

          {/* Broker Domain Bar */}
          <div className="rounded-xl bg-[#101014] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold text-[#f4f4f6]">Self-Hosted Gateway Domain</div>
              <div className="text-[11.5px] text-[#8c8c96] mt-0.5">
                Deploy <span className="font-mono text-[#d4d4dc]">apps/aegis-gateway/</span> on your domain to run unlimited OAuth &amp; metered tool execution.
              </div>
            </div>
            {editingBroker ? (
              <div className="flex items-center gap-2">
                <input
                  value={oauthBrokerDraft}
                  onChange={(e) => setOauthBrokerDraft(e.target.value)}
                  className="w-60 px-3 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.14] font-mono text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveBrokerUrl()}
                  className="px-3 py-1.5 rounded-lg bg-[#d96b52] text-white text-xs font-medium"
                >
                  Save
                </button>
                <button type="button" onClick={() => setEditingBroker(false)} className="p-1 text-[#8c8c96]">
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] font-mono text-xs text-[#d4d4dc]">{oauthBrokerUrl}</span>
                <button
                  type="button"
                  onClick={() => setEditingBroker(true)}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs text-[#e4e4e7]"
                >
                  Edit Domain
                </button>
              </div>
            )}
          </div>

          {/* Self-Hosted OAuth App Vault */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold text-[#f4f4f6]">OAuth App Vault (Zero Composio Limits)</h3>
                <p className="text-[11.5px] text-[#7c7c85]">Add your own OAuth Client ID &amp; Secret per provider for direct PKCE sign-in, or route through your broker domain.</p>
              </div>
              <button
                type="button"
                onClick={() => void loadGateway()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] text-xs text-[#d4d4dc] hover:bg-white/[0.12]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {(gatewayData?.oauthApps || []).map((app) => {
                const isConn = connectedProviders.has(app.provider);
                return (
                  <div key={app.provider} className="rounded-xl bg-[#101014] border border-white/[0.08] p-3.5 flex flex-col justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <BrandIcon id={app.provider} size="sm" />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-[#f4f4f6] truncate">{app.displayName}</div>
                        <div className="text-[10px] font-mono text-[#7c7c85] mt-0.5">
                          {app.configured ? `Direct PKCE (${app.clientId.slice(0, 10)}...)` : 'Broker Mode'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => {
                          setOauthConfigTarget(app);
                          setClientIdDraft(app.clientId || '');
                          setClientSecretDraft('');
                        }}
                        className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10.5px] text-[#c4c4ce]"
                      >
                        {app.configured ? 'Edit Keys' : 'Set Keys'}
                      </button>
                      {isConn ? (
                        <button
                          type="button"
                          onClick={() => void handleGatewayOAuthDisconnect(app.provider, app.displayName)}
                          className="px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-[10.5px] font-medium"
                        >
                          Connected
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleGatewayOAuthConnect(app.provider, app.displayName)}
                          className="px-2.5 py-1 rounded-md bg-[#d96b52] hover:bg-[#e57c64] text-white text-[10.5px] font-medium"
                        >
                          Connect
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Multi-User Quota & Usage Management */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#d96b52]" />
              <h3 className="text-[14px] font-semibold text-[#f4f4f6]">Users &amp; Monthly AI/Tool Metering</h3>
            </div>

            <form
              onSubmit={handleCreateGatewayUser}
              className="rounded-xl bg-[#101014] border border-white/[0.08] p-3.5 grid grid-cols-1 sm:grid-cols-6 gap-2"
            >
              <input
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Display Name"
                className="px-3 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.1] text-xs text-white"
              />
              <input
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="user@domain.com"
                className="px-3 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.1] text-xs text-white sm:col-span-2"
              />
              <select
                value={newUserPlan}
                onChange={(e) => setNewUserPlan(e.target.value as 'free' | 'pro' | 'unlimited')}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.1] text-xs text-white"
              >
                <option value="free">Free Plan</option>
                <option value="pro">Pro Plan</option>
                <option value="unlimited">Unlimited</option>
              </select>
              <input
                type="number"
                value={newUserTokens}
                onChange={(e) => setNewUserTokens(Number(e.target.value) || 100000)}
                placeholder="Token Cap"
                title="Monthly Token Limit"
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0b0e] border border-white/[0.1] text-xs font-mono text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'create-user'}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e57c64] text-white text-xs font-medium"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add User</span>
              </button>
            </form>

            <div className="space-y-2.5">
              {(gatewayData?.users || []).map((row) => (
                <div key={row.user.id} className="rounded-xl bg-[#101014] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#f4f4f6]">{row.user.displayName}</span>
                        <span className="text-[11.5px] text-[#8c8c96]">{row.user.email}</span>
                        <span className="px-2 py-0.5 rounded-full bg-white/[0.07] font-mono text-[10px] uppercase text-[#d4d4dc]">
                          {row.user.plan}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-1 font-mono text-[10.5px] text-[#7c7c85]">
                        <span>Key: {row.user.apiKey.slice(0, 14)}...</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(row.user.apiKey);
                            flash(`Copied API key for ${row.user.displayName}.`);
                          }}
                          className="hover:text-white inline-flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Copy
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={row.user.plan}
                        onChange={async (e) => {
                          await apiPatch(`/api/gateway/users/${row.user.id}`, { plan: e.target.value });
                          await loadGateway();
                        }}
                        className="px-2 py-1 rounded-lg bg-[#0b0b0e] border border-white/[0.1] text-[11px] text-[#e4e4e7]"
                      >
                        <option value="free">free</option>
                        <option value="pro">pro</option>
                        <option value="unlimited">unlimited</option>
                      </select>
                      {row.user.role !== 'owner' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiDelete(`/api/gateway/users/${row.user.id}`);
                            await loadGateway();
                          }}
                          className="p-1.5 rounded-lg text-[#7c7c85] hover:text-rose-400"
                          title="Delete user"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Usage Progress Bars */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[#a1a1aa]">
                        <span>AI Tokens Used</span>
                        <span className="font-mono">
                          {row.tokensUsedThisMonth.toLocaleString()} / {row.user.plan === 'unlimited' ? 'Unlimited' : row.user.monthlyTokenLimit.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <div className="h-full bg-[#d96b52] rounded-full" style={{ width: `${Math.min(100, row.tokenPct)}%` }} />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[#a1a1aa]">
                        <span>Tool Calls &amp; Cost</span>
                        <span className="font-mono">
                          {row.toolCallsThisMonth.toLocaleString()} calls · ${row.estimatedCostUsd.toFixed(4)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                        <div className="h-full bg-sky-400 rounded-full" style={{ width: `${Math.min(100, row.toolPct)}%` }} />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Recent Usage Ledger */}
            {gatewayData && gatewayData.recentEvents.length > 0 && (
              <div className="rounded-xl bg-[#101014] border border-white/[0.08] p-4 space-y-2">
                <div className="text-[12px] font-semibold text-[#e4e4e7]">Recent Metered AI &amp; Tool Events</div>
                <div className="divide-y divide-white/[0.05] max-h-56 overflow-y-auto">
                  {gatewayData.recentEvents.slice(0, 15).map((ev) => (
                    <div key={ev.id} className="py-2 flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[9.5px] uppercase text-[#d4d4dc]">
                          {ev.eventType}
                        </span>
                        <span className="font-mono text-[#ededef] truncate">{ev.provider} · {ev.modelOrTool}</span>
                      </div>
                      <div className="font-mono text-[#8c8c96] shrink-0">
                        {ev.inputTokens + ev.outputTokens > 0 ? `${(ev.inputTokens + ev.outputTokens).toLocaleString()} tok · ` : ''}
                        ${ev.estimatedCostUsd.toFixed(4)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 3: 150 TOOLS & ACCESSIBILITY DIAGNOSTICS ==================== */}
      {activeTab === 'diagnostics' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#f4f4f6]">
                Aegis Tool Inventory &amp; Windows Accessibility Diagnostics
              </h2>
              <p className="text-[12px] text-[#8c8c96]">
                Live health check of all {diagnostics?.totalNativeTools || 150} native tools ({a11yCount} Windows UIA accessibility controls) and subsystem connectivity.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadDiagnostics()}
              disabled={diagLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs text-[#f4f4f6]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
              <span>Re-run Live Probes</span>
            </button>
          </div>

          {/* Live Subsystems Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(diagnostics?.subsystems || []).map((sub) => {
              const tone =
                sub.status === 'connected'
                  ? 'text-emerald-300 bg-emerald-500/12 border-emerald-500/30'
                  : sub.status === 'ready'
                    ? 'text-sky-300 bg-sky-500/12 border-sky-500/30'
                    : sub.status === 'degraded'
                      ? 'text-amber-200 bg-amber-500/12 border-amber-500/30'
                      : 'text-rose-200 bg-rose-500/12 border-rose-500/30';
              return (
                <div key={sub.id} className="rounded-xl bg-[#101014] border border-white/[0.08] p-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#f4f4f6]">{sub.name}</div>
                    <p className="text-[11.5px] text-[#8c8c96] mt-1 leading-relaxed">{sub.detail}</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full border font-mono text-[10px] uppercase shrink-0 ${tone}`}>
                    {sub.status}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Honest Lag Audit */}
          {diagnostics?.lagAudit && diagnostics.lagAudit.length > 0 && (
            <div className="rounded-xl bg-[#141214] border border-amber-500/25 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-200">
                <AlertTriangle className="w-4 h-4" />
                <span>Known Gaps &amp; Lag Audit</span>
              </div>
              <div className="space-y-2">
                {diagnostics.lagAudit.map((item) => (
                  <div key={item.area} className="text-[12px] text-[#c4c4ce] flex items-start gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 font-mono text-[9.5px] uppercase text-amber-200 shrink-0 mt-0.5">
                      {item.severity}
                    </span>
                    <div>
                      <span className="font-medium text-[#f4f4f6]">{item.area}: </span>
                      <span className="text-[#9898a1]">{item.detail}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tool Filter + Search + Full 150-Tool Catalog */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-[#64646d] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={diagQuery}
                  onChange={(e) => setDiagQuery(e.target.value)}
                  placeholder="Filter 150+ native tools & accessibility actions..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.09] text-xs text-white"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setDiagCategory('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                    diagCategory === 'all'
                      ? 'bg-white/[0.12] border-white/[0.2] text-white'
                      : 'bg-[#101014] border-white/[0.07] text-[#8c8c96]'
                  }`}
                >
                  All ({diagnostics?.totalNativeTools || 0})
                </button>
                {Object.entries(diagnostics?.categoryCounts || {}).map(([cat, count]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setDiagCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border ${
                      diagCategory === cat
                        ? 'bg-[#d96b52]/20 border-[#d96b52]/50 text-[#f4f4f6]'
                        : 'bg-[#101014] border-white/[0.07] text-[#8c8c96]'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                ))}
              </div>
            </div>

            {toolTestOutput && (
              <div className="rounded-xl bg-[#0b0b0e] border border-white/[0.1] p-3 font-mono text-[11px] text-emerald-300 relative">
                <button
                  type="button"
                  onClick={() => setToolTestOutput(null)}
                  className="absolute top-2 right-2 text-[#8c8c96] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                <pre className="whitespace-pre-wrap overflow-x-auto">{toolTestOutput}</pre>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[460px] overflow-y-auto pr-1">
              {filteredDiagTools.map((t) => (
                <div key={t.name} className="rounded-lg bg-[#101014] border border-white/[0.07] px-3 py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Wrench className="w-3 h-3 text-[#d96b52] shrink-0" />
                      <span className="font-mono text-[11.5px] font-medium text-[#f4f4f6]">{t.name}</span>
                      <span className="px-1.5 py-0.2 rounded bg-white/[0.06] font-mono text-[9px] text-[#9898a1]">{t.category}</span>
                      {t.visionFree && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/12 font-mono text-[9px] text-emerald-300">vision-free</span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#8c8c96] mt-0.5 line-clamp-2">{t.description}</p>
                  </div>
                  {t.risk === 'read' && (
                    <button
                      type="button"
                      onClick={() => void handleQuickToolProbe(t.name)}
                      disabled={busyId === `probe-${t.name}`}
                      className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.14] text-[10px] font-mono text-[#d4d4dc] shrink-0"
                    >
                      {busyId === `probe-${t.name}` ? '...' : 'Test'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODALS ==================== */}
      {oauthConfigTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setOauthConfigTarget(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveOAuthAppCreds}
            className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/[0.1] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BrandIcon id={oauthConfigTarget.provider} size="sm" />
                <h3 className="text-sm font-semibold text-white">Configure {oauthConfigTarget.displayName} OAuth</h3>
              </div>
              <button type="button" onClick={() => setOauthConfigTarget(null)} className="text-[#8c8c96] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11.5px] text-[#8c8c96]">
              Stored locally with AES-256-GCM encryption. Redirect URI: <span className="font-mono text-[#d4d4dc]">http://localhost:4320/api/gateway/oauth/callback</span>
            </p>
            <div className="space-y-2.5">
              <input
                value={clientIdDraft}
                onChange={(e) => setClientIdDraft(e.target.value)}
                placeholder="OAuth Client ID"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
              />
              <input
                type="password"
                value={clientSecretDraft}
                onChange={(e) => setClientSecretDraft(e.target.value)}
                placeholder="OAuth Client Secret (optional for PKCE)"
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOauthConfigTarget(null)} className="px-3 py-1.5 rounded-lg text-xs text-[#9898a1]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e57c64] text-white text-xs font-medium">
                Save Encrypted Keys
              </button>
            </div>
          </form>
        </div>
      )}

      {addModalMode === 'mcp' && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setAddModalMode(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddMcpServer}
            className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/[0.1] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Add Custom MCP Server</h3>
              <button type="button" onClick={() => setAddModalMode(null)} className="text-[#8c8c96] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Server name (e.g. Laptop Harness)"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs text-white"
              />
              <select
                value={newTransport}
                onChange={(e) => setNewTransport(e.target.value as 'streamable_http' | 'sse' | 'stdio')}
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs text-white"
              >
                <option value="streamable_http">Streamable HTTP</option>
                <option value="sse">SSE</option>
                <option value="stdio">Local stdio Command</option>
              </select>
              {newTransport === 'stdio' ? (
                <input
                  value={newCommand}
                  onChange={(e) => setNewCommand(e.target.value)}
                  placeholder="Command (e.g. npx -y @modelcontextprotocol/server-filesystem)"
                  className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
                />
              ) : (
                <input
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
                />
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddModalMode(null)} className="px-3 py-1.5 rounded-lg text-xs text-[#9898a1]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e57c64] text-white text-xs font-medium">
                Add Server
              </button>
            </div>
          </form>
        </div>
      )}

      {addModalMode === 'composio_key' && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setAddModalMode(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveComposioKey}
            className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/[0.1] p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Configure Optional Composio Key</h3>
              <button type="button" onClick={() => setAddModalMode(null)} className="text-[#8c8c96] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11.5px] text-[#8c8c96]">
              Optional fallback for Composio&apos;s 2,048+ app directory. For zero call limits, use the built-in <span className="text-white">Aegis Gateway</span> tab instead.
            </p>
            <div className="space-y-2.5">
              <input
                type="password"
                value={composioKeyInput}
                onChange={(e) => setComposioKeyInput(e.target.value)}
                placeholder="Composio API Key"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
              />
              <input
                value={composioUserInput}
                onChange={(e) => setComposioUserInput(e.target.value)}
                placeholder="Entity User ID"
                className="w-full px-3 py-2 rounded-lg bg-[#0c0c10] border border-white/[0.12] text-xs font-mono text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddModalMode(null)} className="px-3 py-1.5 rounded-lg text-xs text-[#9898a1]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e57c64] text-white text-xs font-medium">
                Save Key
              </button>
            </div>
          </form>
        </div>
      )}

      {inspectedServer && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setInspectedServer(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg max-h-[75vh] rounded-2xl bg-[#141418] border border-white/[0.1] p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#d96b52]" />
                <h3 className="text-sm font-semibold text-white">{inspectedServer.name} Tools ({inspectedServer.tools.length})</h3>
              </div>
              <button type="button" onClick={() => setInspectedServer(null)} className="text-[#8c8c96] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2 pr-1">
              {inspectedServer.tools.map((t) => (
                <div key={t.name} className="rounded-lg bg-[#0e0e11] border border-white/[0.07] p-2.5">
                  <div className="font-mono text-xs text-[#f4f4f6]">{t.name}</div>
                  {t.description && <div className="text-[11px] text-[#8c8c96] mt-0.5">{t.description}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
