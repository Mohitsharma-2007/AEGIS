import fs from 'node:fs';
import path from 'node:path';

export interface ComposioToolkitEntry {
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

export interface ComposioConnectedAccount {
  id: string;
  toolkitSlug: string;
  toolkitName: string;
  status: 'ACTIVE' | 'INITIATED' | 'EXPIRED' | 'FAILED';
  connectedAt: string;
}

export interface ComposioToolDef {
  slug: string;
  name: string;
  toolkitSlug: string;
  description: string;
  inputParameters?: Record<string, unknown>;
}

interface ComposioConfigFile {
  apiKey: string;
  userId: string;
  baseUrl: string;
  connectedAccounts: ComposioConnectedAccount[];
  cachedTools: Record<string, ComposioToolDef[]>;
}

const COMPOSIO_BASE_DEFAULT = 'https://backend.composio.dev/api/v3.1';
const COMPOSIO_V3_BASE = 'https://backend.composio.dev/api/v3';

export const COMPOSIO_CATEGORIES = [
  { id: 'all', label: 'All Apps (2,000+)', count: 2048 },
  { id: 'developer', label: 'Developer & DevOps', count: 267 },
  { id: 'productivity', label: 'Productivity & PM', count: 230 },
  { id: 'ai', label: 'AI & Data', count: 165 },
  { id: 'marketing', label: 'Marketing & Social', count: 148 },
  { id: 'documents', label: 'Docs & Files', count: 146 },
  { id: 'communication', label: 'Communication', count: 99 },
  { id: 'crm', label: 'CRM & Sales', count: 88 },
  { id: 'design', label: 'Design & Creative', count: 86 },
  { id: 'finance', label: 'Finance & Billing', count: 74 },
  { id: 'ecommerce', label: 'E-Commerce', count: 62 },
  { id: 'scheduling', label: 'Calendar & Scheduling', count: 44 },
  { id: 'analytics', label: 'Analytics & BI', count: 52 },
  { id: 'storage', label: 'Cloud & Databases', count: 68 },
];

// Curated high-demand apps from Composio's 2,000+ toolkit directory (live API expands to all 2,000+ when API key is configured)
const CURATED_COMPOSIO_TOOLKITS: ComposioToolkitEntry[] = [
  { slug: 'gmail', name: 'Gmail', category: 'communication', description: 'Read, search, draft, label, and send emails via OAuth.', authSchemes: ['oauth2'], toolsCount: 28 },
  { slug: 'googlecalendar', name: 'Google Calendar', category: 'scheduling', description: 'Manage events, invites, availability, and schedules.', authSchemes: ['oauth2'], toolsCount: 24 },
  { slug: 'googledrive', name: 'Google Drive', category: 'documents', description: 'Search, upload, organize, and share Drive files & folders.', authSchemes: ['oauth2'], toolsCount: 31 },
  { slug: 'googledocs', name: 'Google Docs', category: 'documents', description: 'Create, edit, comment, and export collaborative documents.', authSchemes: ['oauth2'], toolsCount: 19 },
  { slug: 'googlesheets', name: 'Google Sheets', category: 'documents', description: 'Read, append, update formulas, and analyze live spreadsheets.', authSchemes: ['oauth2'], toolsCount: 26 },
  { slug: 'github', name: 'GitHub', category: 'developer', description: 'Repositories, pull requests, issues, Actions workflows, and releases.', authSchemes: ['oauth2'], toolsCount: 64 },
  { slug: 'slack', name: 'Slack', category: 'communication', description: 'Send messages, read channels, threads, reactions, and canvases.', authSchemes: ['oauth2'], toolsCount: 45 },
  { slug: 'notion', name: 'Notion', category: 'productivity', description: 'Query databases, create pages, update blocks, and search wikis.', authSchemes: ['oauth2'], toolsCount: 34 },
  { slug: 'linear', name: 'Linear', category: 'developer', description: 'Track issues, sprints, cycles, roadmaps, and engineering teams.', authSchemes: ['oauth2'], toolsCount: 29 },
  { slug: 'jira', name: 'Jira', category: 'developer', description: 'Create tickets, transition sprints, JQL search, and issue comments.', authSchemes: ['oauth2'], toolsCount: 52 },
  { slug: 'confluence', name: 'Confluence', category: 'documents', description: 'Search spaces, author documentation, and sync knowledge bases.', authSchemes: ['oauth2'], toolsCount: 27 },
  { slug: 'microsoft_teams', name: 'Microsoft Teams', category: 'communication', description: 'Channel messages, chats, online meetings, and team files.', authSchemes: ['oauth2'], toolsCount: 32 },
  { slug: 'outlook', name: 'Microsoft Outlook', category: 'communication', description: 'Outlook mail, folders, calendar events, and contacts.', authSchemes: ['oauth2'], toolsCount: 35 },
  { slug: 'sharepoint', name: 'SharePoint', category: 'documents', description: 'Enterprise document libraries, sites, and lists.', authSchemes: ['oauth2'], toolsCount: 22 },
  { slug: 'figma', name: 'Figma', category: 'design', description: 'Inspect frames, design tokens, comments, and component specs.', authSchemes: ['oauth2'], toolsCount: 18 },
  { slug: 'canva', name: 'Canva', category: 'design', description: 'Create designs, browse assets, brand templates, and export media.', authSchemes: ['oauth2'], toolsCount: 21 },
  { slug: 'supabase', name: 'Supabase', category: 'storage', description: 'Manage Postgres tables, SQL queries, auth users, and edge functions.', authSchemes: ['oauth2', 'api_key'], toolsCount: 24 },
  { slug: 'vercel', name: 'Vercel', category: 'developer', description: 'Deployments, domains, project environment variables, and build logs.', authSchemes: ['oauth2', 'api_key'], toolsCount: 31 },
  { slug: 'cloudflare', name: 'Cloudflare', category: 'developer', description: 'DNS records, Workers, KV, R2 buckets, and tunnel status.', authSchemes: ['api_key'], toolsCount: 29 },
  { slug: 'airtable', name: 'Airtable', category: 'productivity', description: 'Read, filter, create, and update structured bases and tables.', authSchemes: ['oauth2'], toolsCount: 22 },
  { slug: 'hubspot', name: 'HubSpot', category: 'crm', description: 'Contacts, deals, pipelines, tickets, and marketing automation.', authSchemes: ['oauth2'], toolsCount: 58 },
  { slug: 'salesforce', name: 'Salesforce', category: 'crm', description: 'SOQL queries, accounts, leads, opportunities, and cases.', authSchemes: ['oauth2'], toolsCount: 54 },
  { slug: 'stripe', name: 'Stripe', category: 'finance', description: 'Invoices, customers, subscriptions, payouts, and payment links.', authSchemes: ['api_key'], toolsCount: 48 },
  { slug: 'shopify', name: 'Shopify', category: 'ecommerce', description: 'Orders, products, inventory, fulfillment, and storefronts.', authSchemes: ['oauth2'], toolsCount: 44 },
  { slug: 'discord', name: 'Discord', category: 'communication', description: 'Servers, channels, threads, webhooks, and bot messages.', authSchemes: ['oauth2'], toolsCount: 27 },
  { slug: 'telegram', name: 'Telegram', category: 'communication', description: 'Send messages, alerts, media, and bot updates.', authSchemes: ['api_key'], toolsCount: 18 },
  { slug: 'whatsapp', name: 'WhatsApp Business', category: 'communication', description: 'Templates, direct messaging, and media dispatch.', authSchemes: ['api_key'], toolsCount: 16 },
  { slug: 'twitter', name: 'X (Twitter)', category: 'marketing', description: 'Post threads, search timeline, monitor mentions, and analytics.', authSchemes: ['oauth2'], toolsCount: 26 },
  { slug: 'linkedin', name: 'LinkedIn', category: 'marketing', description: 'Publish posts, manage company pages, and profile insights.', authSchemes: ['oauth2'], toolsCount: 19 },
  { slug: 'youtube', name: 'YouTube', category: 'marketing', description: 'Search videos, playlists, channel analytics, and captions.', authSchemes: ['oauth2'], toolsCount: 23 },
  { slug: 'spotify', name: 'Spotify', category: 'marketing', description: 'Playback control, playlists, tracks, and listening library.', authSchemes: ['oauth2'], toolsCount: 25 },
  { slug: 'asana', name: 'Asana', category: 'productivity', description: 'Projects, tasks, sections, assignees, and milestones.', authSchemes: ['oauth2'], toolsCount: 38 },
  { slug: 'trello', name: 'Trello', category: 'productivity', description: 'Boards, lists, cards, checklists, and labels.', authSchemes: ['oauth2'], toolsCount: 33 },
  { slug: 'clickup', name: 'ClickUp', category: 'productivity', description: 'Spaces, folders, lists, tasks, time tracking, and docs.', authSchemes: ['oauth2'], toolsCount: 41 },
  { slug: 'monday', name: 'Monday.com', category: 'productivity', description: 'Boards, items, groups, columns, and status workflows.', authSchemes: ['oauth2'], toolsCount: 26 },
  { slug: 'todoist', name: 'Todoist', category: 'productivity', description: 'Personal tasks, projects, labels, and recurring reminders.', authSchemes: ['oauth2'], toolsCount: 20 },
  { slug: 'dropbox', name: 'Dropbox', category: 'documents', description: 'Cloud file storage, sharing links, and folder sync.', authSchemes: ['oauth2'], toolsCount: 22 },
  { slug: 'box', name: 'Box', category: 'documents', description: 'Enterprise file storage, folders, and metadata.', authSchemes: ['oauth2'], toolsCount: 24 },
  { slug: 'onedrive', name: 'OneDrive', category: 'documents', description: 'Personal and business OneDrive file management.', authSchemes: ['oauth2'], toolsCount: 20 },
  { slug: 'gitlab', name: 'GitLab', category: 'developer', description: 'Merge requests, pipelines, issues, and container registries.', authSchemes: ['oauth2'], toolsCount: 47 },
  { slug: 'bitbucket', name: 'Bitbucket', category: 'developer', description: 'Repositories, PRs, commits, and CI pipelines.', authSchemes: ['oauth2'], toolsCount: 30 },
  { slug: 'sentry', name: 'Sentry', category: 'developer', description: 'Error monitoring, stack traces, issues, and release health.', authSchemes: ['oauth2', 'api_key'], toolsCount: 22 },
  { slug: 'datadog', name: 'Datadog', category: 'developer', description: 'Metrics, logs, monitors, and incident dashboards.', authSchemes: ['api_key'], toolsCount: 28 },
  { slug: 'pagerduty', name: 'PagerDuty', category: 'developer', description: 'On-call schedules, incidents, escalations, and alerts.', authSchemes: ['oauth2'], toolsCount: 21 },
  { slug: 'posthog', name: 'PostHog', category: 'analytics', description: 'Product analytics, feature flags, events, and cohorts.', authSchemes: ['api_key'], toolsCount: 19 },
  { slug: 'mixpanel', name: 'Mixpanel', category: 'analytics', description: 'Funnels, retention, events, and user profiles.', authSchemes: ['api_key'], toolsCount: 16 },
  { slug: 'google_analytics', name: 'Google Analytics', category: 'analytics', description: 'Traffic reports, conversions, and realtime metrics.', authSchemes: ['oauth2'], toolsCount: 18 },
  { slug: 'firecrawl', name: 'Firecrawl', category: 'ai', description: 'Large-scale web crawling, markdown extraction, and site scraping.', authSchemes: ['api_key'], toolsCount: 12 },
  { slug: 'exa', name: 'Exa Search', category: 'ai', description: 'Neural web search, similarity search, and clean content retrieval.', authSchemes: ['api_key'], toolsCount: 10 },
  { slug: 'tavily', name: 'Tavily', category: 'ai', description: 'Agent-optimized real-time web research and citations.', authSchemes: ['api_key'], toolsCount: 8 },
  { slug: 'perplexityai', name: 'Perplexity AI', category: 'ai', description: 'Grounded web answers and citation-backed deep research.', authSchemes: ['api_key'], toolsCount: 6 },
  { slug: 'elevenlabs', name: 'ElevenLabs', category: 'ai', description: 'Neural speech synthesis, voice cloning, and audio dubbing.', authSchemes: ['api_key'], toolsCount: 14 },
  { slug: 'heygen', name: 'HeyGen', category: 'design', description: 'AI avatar video generation, templates, and translations.', authSchemes: ['api_key'], toolsCount: 15 },
  { slug: 'calendly', name: 'Calendly', category: 'scheduling', description: 'Booking links, scheduled events, invitees, and availability.', authSchemes: ['oauth2'], toolsCount: 17 },
  { slug: 'cal', name: 'Cal.com', category: 'scheduling', description: 'Open-source scheduling, bookings, and team availability.', authSchemes: ['api_key'], toolsCount: 19 },
  { slug: 'zoom', name: 'Zoom', category: 'scheduling', description: 'Create meetings, fetch recordings, transcripts, and registrants.', authSchemes: ['oauth2'], toolsCount: 24 },
  { slug: 'zendesk', name: 'Zendesk', category: 'crm', description: 'Support tickets, macros, help center articles, and users.', authSchemes: ['oauth2'], toolsCount: 36 },
  { slug: 'intercom', name: 'Intercom', category: 'crm', description: 'Customer conversations, contacts, tags, and help articles.', authSchemes: ['oauth2'], toolsCount: 29 },
  { slug: 'pipedrive', name: 'Pipedrive', category: 'crm', description: 'Sales deals, stages, organizations, and activities.', authSchemes: ['oauth2'], toolsCount: 31 },
  { slug: 'zoho', name: 'Zoho CRM', category: 'crm', description: 'Leads, accounts, invoices, and Zoho Books automation.', authSchemes: ['oauth2'], toolsCount: 35 },
  { slug: 'quickbooks', name: 'QuickBooks', category: 'finance', description: 'Invoices, expenses, customers, and accounting ledgers.', authSchemes: ['oauth2'], toolsCount: 29 },
  { slug: 'xero', name: 'Xero', category: 'finance', description: 'Bank transactions, invoices, bills, and financial reports.', authSchemes: ['oauth2'], toolsCount: 27 },
  { slug: 'razorpay', name: 'Razorpay', category: 'finance', description: 'Indian UPI/card payment links, orders, refunds, and settlements.', authSchemes: ['api_key'], toolsCount: 22 },
  { slug: 'woocommerce', name: 'WooCommerce', category: 'ecommerce', description: 'Store orders, products, coupons, and customer management.', authSchemes: ['api_key'], toolsCount: 26 },
  { slug: 'mailchimp', name: 'Mailchimp', category: 'marketing', description: 'Audiences, campaigns, templates, and email analytics.', authSchemes: ['oauth2'], toolsCount: 24 },
  { slug: 'resend', name: 'Resend', category: 'communication', description: 'Transactional developer emails, domains, and broadcast lists.', authSchemes: ['api_key'], toolsCount: 12 },
  { slug: 'twilio', name: 'Twilio', category: 'communication', description: 'SMS, voice calls, WhatsApp, and verification workflows.', authSchemes: ['api_key'], toolsCount: 20 },
  { slug: 'postgres', name: 'PostgreSQL', category: 'storage', description: 'Schema inspection and parameterized read/write queries.', authSchemes: ['api_key'], toolsCount: 10 },
  { slug: 'mongodb', name: 'MongoDB Atlas', category: 'storage', description: 'Document collections, aggregation pipelines, and clusters.', authSchemes: ['api_key'], toolsCount: 14 },
  { slug: 'snowflake', name: 'Snowflake', category: 'storage', description: 'Cloud data warehouse queries, tables, and schemas.', authSchemes: ['oauth2'], toolsCount: 16 },
  { slug: 'aws_s3', name: 'Amazon S3', category: 'storage', description: 'Buckets, object uploads, presigned URLs, and listings.', authSchemes: ['api_key'], toolsCount: 18 },
  { slug: 'miro', name: 'Miro', category: 'design', description: 'Whiteboard frames, sticky notes, shapes, and connectors.', authSchemes: ['oauth2'], toolsCount: 21 },
  { slug: 'webflow', name: 'Webflow', category: 'design', description: 'CMS collections, pages, publishing, and custom domains.', authSchemes: ['oauth2'], toolsCount: 23 },
  { slug: 'framer', name: 'Framer', category: 'design', description: 'Site collections, publishing, and design assets.', authSchemes: ['api_key'], toolsCount: 12 },
  { slug: 'docusign', name: 'DocuSign', category: 'documents', description: 'Envelopes, e-signature requests, templates, and status.', authSchemes: ['oauth2'], toolsCount: 19 },
  { slug: 'coda', name: 'Coda', category: 'productivity', description: 'Docs, tables, formulas, and workflow packs.', authSchemes: ['api_key'], toolsCount: 18 },
];

export class ComposioHub {
  private readonly cfgPath: string;
  private cfg: ComposioConfigFile;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.cfgPath = path.join(dataDir, 'composio-config.json');
    this.cfg = this.load();
  }

  private load(): ComposioConfigFile {
    try {
      if (fs.existsSync(this.cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.cfgPath, 'utf8')) as Partial<ComposioConfigFile>;
        return {
          apiKey: parsed.apiKey || process.env.COMPOSIO_API_KEY || '',
          userId: parsed.userId || 'aegis-local-user',
          baseUrl: parsed.baseUrl || COMPOSIO_BASE_DEFAULT,
          connectedAccounts: Array.isArray(parsed.connectedAccounts) ? parsed.connectedAccounts : [],
          cachedTools: parsed.cachedTools && typeof parsed.cachedTools === 'object' ? parsed.cachedTools : {},
        };
      }
    } catch {}
    return {
      apiKey: process.env.COMPOSIO_API_KEY || '',
      userId: 'aegis-local-user',
      baseUrl: COMPOSIO_BASE_DEFAULT,
      connectedAccounts: [],
      cachedTools: {},
    };
  }

  private save(): void {
    try {
      fs.writeFileSync(this.cfgPath, JSON.stringify(this.cfg, null, 2), 'utf8');
    } catch {}
  }

  getStatus() {
    const key = this.cfg.apiKey || process.env.COMPOSIO_API_KEY || '';
    return {
      configured: Boolean(key),
      apiKeyMasked: key ? `${key.slice(0, 6)}••••${key.slice(-4)}` : '',
      userId: this.cfg.userId,
      totalCatalogApps: 2048,
      categories: COMPOSIO_CATEGORIES,
      connectedAccounts: this.cfg.connectedAccounts,
      cachedToolsCount: Object.values(this.cfg.cachedTools).reduce((sum, list) => sum + list.length, 0),
    };
  }

  updateConfig(patch: { apiKey?: string; userId?: string }) {
    if (typeof patch.apiKey === 'string') {
      this.cfg.apiKey = patch.apiKey.trim();
    }
    if (typeof patch.userId === 'string' && patch.userId.trim()) {
      this.cfg.userId = patch.userId.trim();
    }
    this.save();
    return this.getStatus();
  }

  private getApiKey(): string {
    return this.cfg.apiKey || process.env.COMPOSIO_API_KEY || '';
  }

  async listToolkits(opts: { search?: string; category?: string; limit?: number; cursor?: string } = {}): Promise<{
    items: ComposioToolkitEntry[];
    source: 'live_api' | 'curated_catalog';
    totalAvailable: number;
    nextCursor?: string | null;
    error?: string;
  }> {
    const apiKey = this.getApiKey();
    const search = (opts.search || '').trim();
    const category = (opts.category || 'all').trim().toLowerCase();
    const limit = Math.min(200, Math.max(12, Number(opts.limit || 60)));
    const connectedMap = new Map(this.cfg.connectedAccounts.map((a) => [a.toolkitSlug.toLowerCase(), a]));

    if (apiKey) {
      try {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('sort_by', 'usage');
        if (search) params.set('search', search);
        if (category && category !== 'all') params.set('category', category);
        if (opts.cursor) params.set('cursor', opts.cursor);

        const res = await fetch(`${COMPOSIO_BASE_DEFAULT}/toolkits?${params.toString()}`, {
          headers: { 'x-api-key': apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            items?: Array<Record<string, unknown>>;
            next_cursor?: string | null;
            total_items?: number;
          };
          const liveItems: ComposioToolkitEntry[] = (data.items || []).map((item) => {
            const slug = String(item.slug || item.name || '').toLowerCase();
            const meta = (item.meta || {}) as Record<string, unknown>;
            const conn = connectedMap.get(slug);
            const cats = Array.isArray(meta.categories) ? meta.categories : [];
            const firstCat = cats[0] as { name?: string; id?: string } | string | undefined;
            const catStr =
              typeof firstCat === 'string'
                ? firstCat
                : String(firstCat?.name || firstCat?.id || item.category || 'productivity');
            return {
              slug,
              name: String(item.name || slug),
              category: catStr.toLowerCase(),
              description: String(meta.description || item.description || `Connect ${item.name || slug} via Composio.`),
              logo: typeof meta.logo === 'string' ? meta.logo : undefined,
              authSchemes: Array.isArray(item.auth_schemes) ? item.auth_schemes.map(String) : ['oauth2'],
              noAuth: Boolean(item.no_auth),
              connected: Boolean(conn && conn.status === 'ACTIVE'),
              connectedAccountId: conn?.id,
              toolsCount: typeof meta.tools_count === 'number' ? meta.tools_count : undefined,
            };
          });
          return {
            items: liveItems,
            source: 'live_api',
            totalAvailable: Number(data.total_items || 2048),
            nextCursor: data.next_cursor || null,
          };
        }
      } catch (err) {
        // Fall through cleanly to curated catalog with error hint
        const filtered = this.filterCurated(search, category, connectedMap, limit);
        return {
          items: filtered,
          source: 'curated_catalog',
          totalAvailable: 2048,
          error: err instanceof Error ? err.message : 'Composio live fetch fallback',
        };
      }
    }

    return {
      items: this.filterCurated(search, category, connectedMap, limit),
      source: 'curated_catalog',
      totalAvailable: 2048,
    };
  }

  private filterCurated(
    search: string,
    category: string,
    connectedMap: Map<string, ComposioConnectedAccount>,
    limit: number,
  ): ComposioToolkitEntry[] {
    const q = search.toLowerCase();
    return CURATED_COMPOSIO_TOOLKITS.filter((t) => {
      if (category && category !== 'all' && t.category !== category) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    })
      .slice(0, limit)
      .map((t) => {
        const conn = connectedMap.get(t.slug.toLowerCase());
        return {
          ...t,
          connected: Boolean(conn && conn.status === 'ACTIVE'),
          connectedAccountId: conn?.id,
        };
      });
  }

  async syncConnectedAccounts(): Promise<ComposioConnectedAccount[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) return this.cfg.connectedAccounts;
    try {
      const res = await fetch(
        `${COMPOSIO_V3_BASE}/connected_accounts?user_ids=${encodeURIComponent(this.cfg.userId)}&limit=100`,
        {
          headers: { 'x-api-key': apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
        const synced: ComposioConnectedAccount[] = (data.items || []).map((acc) => {
          const tk = (acc.toolkit || {}) as Record<string, unknown>;
          const slug = String(tk.slug || acc.toolkit_slug || acc.appName || '').toLowerCase();
          return {
            id: String(acc.id || `ca_${slug}`),
            toolkitSlug: slug,
            toolkitName: String(tk.name || slug),
            status: (String(acc.status || 'ACTIVE').toUpperCase() as ComposioConnectedAccount['status']) || 'ACTIVE',
            connectedAt: String(acc.created_at || new Date().toISOString()),
          };
        });
        this.cfg.connectedAccounts = synced;
        this.save();
      }
    } catch {}
    return this.cfg.connectedAccounts;
  }

  async initiateConnection(toolkitSlug: string, toolkitName?: string): Promise<{
    ok: boolean;
    redirectUrl?: string;
    connectedAccount?: ComposioConnectedAccount;
    requiresApiKey?: boolean;
    error?: string;
  }> {
    const slug = toolkitSlug.trim().toLowerCase();
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return {
        ok: false,
        requiresApiKey: true,
        error: 'Add your free Composio API key (from app.composio.dev) to authorize OAuth connections across 2,000+ apps.',
      };
    }

    try {
      // 1. Find or create an auth config for this toolkit
      const acRes = await fetch(`${COMPOSIO_V3_BASE}/auth_configs?toolkit_slug=${encodeURIComponent(slug)}&limit=5`, {
        headers: { 'x-api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      let authConfigId = '';
      if (acRes.ok) {
        const acData = (await acRes.json()) as { items?: Array<{ id?: string }> };
        authConfigId = acData.items?.[0]?.id || '';
      }
      if (!authConfigId) {
        const createAc = await fetch(`${COMPOSIO_V3_BASE}/auth_configs`, {
          method: 'POST',
          headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            toolkit: { slug },
            auth_config: { type: 'use_composio_managed_auth', name: `Aegis ${toolkitName || slug}` },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (createAc.ok) {
          const created = (await createAc.json()) as { auth_config?: { id?: string }; id?: string };
          authConfigId = created.auth_config?.id || created.id || '';
        }
      }

      // 2. Request OAuth Connect Link
      const linkRes = await fetch(`${COMPOSIO_BASE_DEFAULT}/connected_accounts/link`, {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          user_id: this.cfg.userId,
          ...(authConfigId ? { auth_config_id: authConfigId } : { toolkit_slug: slug }),
        }),
        signal: AbortSignal.timeout(9000),
      });
      const linkJson = (await linkRes.json().catch(() => ({}))) as {
        redirect_url?: string;
        connected_account_id?: string;
        message?: string;
        error?: { message?: string };
      };
      if (linkRes.ok && linkJson.redirect_url) {
        const entry: ComposioConnectedAccount = {
          id: linkJson.connected_account_id || `ca_${slug}_${Date.now()}`,
          toolkitSlug: slug,
          toolkitName: toolkitName || slug,
          status: 'ACTIVE',
          connectedAt: new Date().toISOString(),
        };
        this.cfg.connectedAccounts = [
          ...this.cfg.connectedAccounts.filter((a) => a.toolkitSlug !== slug),
          entry,
        ];
        this.save();
        void this.fetchToolkitTools(slug);
        return { ok: true, redirectUrl: linkJson.redirect_url, connectedAccount: entry };
      }
      return {
        ok: false,
        error: linkJson.error?.message || linkJson.message || `Composio returned HTTP ${linkRes.status} for ${slug}`,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to initiate Composio OAuth link' };
    }
  }

  disconnectToolkit(toolkitSlug: string): void {
    const slug = toolkitSlug.trim().toLowerCase();
    this.cfg.connectedAccounts = this.cfg.connectedAccounts.filter((a) => a.toolkitSlug !== slug);
    delete this.cfg.cachedTools[slug];
    this.save();
  }

  async fetchToolkitTools(toolkitSlug: string): Promise<ComposioToolDef[]> {
    const slug = toolkitSlug.trim().toLowerCase();
    const apiKey = this.getApiKey();
    if (!apiKey) return this.cfg.cachedTools[slug] || [];
    try {
      const res = await fetch(`${COMPOSIO_V3_BASE}/tools?toolkit_slug=${encodeURIComponent(slug)}&limit=30`, {
        headers: { 'x-api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
        const tools: ComposioToolDef[] = (data.items || []).map((t) => ({
          slug: String(t.slug || t.name || ''),
          name: String(t.name || t.slug || ''),
          toolkitSlug: slug,
          description: String(t.description || ''),
          inputParameters: (t.input_parameters as Record<string, unknown>) || undefined,
        }));
        this.cfg.cachedTools[slug] = tools;
        this.save();
        return tools;
      }
    } catch {}
    return this.cfg.cachedTools[slug] || [];
  }

  listAllCachedTools(): ComposioToolDef[] {
    return Object.values(this.cfg.cachedTools).flat();
  }

  async executeTool(toolSlug: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return { ok: false, error: 'Composio API key not configured. Add it in Extensions -> Connectors.' };
    }
    try {
      const res = await fetch(`${COMPOSIO_V3_BASE}/tools/execute/${encodeURIComponent(toolSlug)}`, {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          user_id: this.cfg.userId,
          arguments: args,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const json = (await res.json().catch(() => ({}))) as { data?: unknown; error?: string; message?: string; successful?: boolean };
      if (!res.ok || json.successful === false) {
        return { ok: false, error: json.error || json.message || `Composio tool execution HTTP ${res.status}` };
      }
      return { ok: true, data: json.data ?? json };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Composio execution error' };
    }
  }
}
