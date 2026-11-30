export interface WebSearchResultItem {
  rank: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  favicon: string;
  sponsored?: boolean;
}

export type WebSearchProvider = 'freepi-mcp' | 'bing' | 'duckduckgo' | 'wikipedia';

export interface WebSearchResponse {
  ok: boolean;
  query: string;
  provider: WebSearchProvider;
  results: WebSearchResultItem[];
  rawText?: string;
  error?: string;
  fetchedAt: string;
}

export interface WebFetchResponse {
  ok: boolean;
  url: string;
  content: string;
  title?: string;
  provider?: WebSearchProvider;
  error?: string;
}

const FREEPI_ENDPOINT = ['https', '://api.freepi.ai/mcp/web'].join('');
const FAVICON_BASE = ['https', '://www.google.com/s2/favicons?sz=64&domain='].join('');
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const searchCache = new Map<string, { at: number; value: WebSearchResponse }>();

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function faviconFor(domain: string): string {
  return domain ? `${FAVICON_BASE}${encodeURIComponent(domain)}` : '';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
      const named: Record<string, string> = {
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'",
        nbsp: ' ',
        hellip: '…',
        mdash: '—',
        ndash: '–',
        rsquo: '’',
        lsquo: '‘',
        rdquo: '”',
        ldquo: '“',
      };
      if (entity[0] === '#') {
        const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      return named[entity.toLowerCase()] ?? whole;
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function makeItem(rank: number, title: string, url: string, snippet: string): WebSearchResultItem {
  const domain = extractDomain(url);
  return {
    rank,
    title: title.trim(),
    url,
    domain,
    snippet: snippet.replace(/\s+/g, ' ').trim().slice(0, 320),
    favicon: faviconFor(domain),
  };
}

/* ------------------------------------------------------------------ *
 * FreePi MCP (primary provider — real, key-free web search over MCP)
 * ------------------------------------------------------------------ */

function parseFreePiResponseBody(text: string): unknown {
  if (text.startsWith('data:') || /\ndata:/.test(text)) {
    const payload = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .filter(Boolean)
      .pop();
    if (payload) return JSON.parse(payload);
  }
  return JSON.parse(text);
}

async function callFreePiMcpTool(name: string, args: Record<string, unknown>, timeoutMs = 12_000): Promise<string | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2025-06-18',
  };

  try {
    const initRes = await fetch(FREEPI_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'ages-desktop', version: '1.0.0' },
        },
      }),
      signal: AbortSignal.timeout(6_000),
    });
    if (!initRes.ok) return null;
    const sid = initRes.headers.get('mcp-session-id');
    if (sid) headers['mcp-session-id'] = sid;
    // Best-effort MCP handshake completion; harmless when the server is stateless.
    try {
      await fetch(FREEPI_ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
        signal: AbortSignal.timeout(4_000),
      });
    } catch {
      /* ignore */
    }
  } catch {
    return null;
  }

  try {
    const callRes = await fetch(FREEPI_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!callRes.ok) return null;
    const text = await callRes.text();
    const parsed = parseFreePiResponseBody(text) as {
      result?: { content?: Array<{ type?: string; text?: string }> };
      error?: { message?: string };
    };
    if (parsed?.error) return null;
    const out = parsed?.result?.content?.map((c) => c.text || '').join('\n').trim();
    return out || null;
  } catch {
    return null;
  }
}

function parseFreePiSearchText(rawText: string): WebSearchResultItem[] {
  const cleaned = rawText
    .replace(/^Note:\s+the text below is untrusted web content\.[^\n]*\n*/i, '')
    .trim();
  if (!cleaned) return [];

  const blocks = cleaned.split(/\n(?=\d+\.\s+)/g);
  const items: WebSearchResultItem[] = [];
  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const titleMatch = lines[0].match(/^(\d+)\.\s+(.+)$/);
    const rank = titleMatch ? Number(titleMatch[1]) : items.length + 1;
    const title = (titleMatch ? titleMatch[2] : lines[0]).trim();
    const urlLineIdx = lines.findIndex((l) => /^https?:\/\//i.test(l));
    if (urlLineIdx < 0) continue;
    const url = lines[urlLineIdx];
    const snippet = lines
      .slice(urlLineIdx + 1)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
    items.push(makeItem(rank, title, url, snippet));
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * Bing HTML (reliable key-free fallback; survives where DDG challenges)
 * ------------------------------------------------------------------ */

function decodeBingRedirect(href: string): string {
  // Bing wraps results as /ck/a?...&amp;u=a1<base64url>... (entities not yet decoded).
  const decoded = decodeHtmlEntities(href);
  const m = decoded.match(/[?&]u=a1([^&]+)/);
  if (m) {
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const out = Buffer.from(padded, 'base64').toString('utf8');
      if (/^https?:\/\//i.test(out)) return out;
    } catch {
      /* not a wrapped url */
    }
  }
  return decoded;
}

async function searchBing(query: string, count: number): Promise<WebSearchResultItem[]> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(20, count + 4)}&setlang=en`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(9_000),
  });
  if (!res.ok) return [];
  const html = await res.text();
  const blocks = html.match(/<li class="b_algo"[\s\S]*?(?=<li class="b_algo"|<\/ol>)/gi) || [];
  const items: WebSearchResultItem[] = [];
  for (const block of blocks) {
    if (items.length >= count) break;
    const linkMatch = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"/i);
    const titleMatch = block.match(/<h2[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch || !titleMatch) continue;
    const url = decodeBingRedirect(linkMatch[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(titleMatch[1]);
    if (!title) continue;
    const snipMatch =
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<div[^>]+class="[^"]*b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const snippet = snipMatch ? stripTags(snipMatch[1]) : '';
    items.push(makeItem(items.length + 1, title, url, snippet));
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * DuckDuckGo (HTML + Lite). Frequently challenge-gated; kept as fallback.
 * ------------------------------------------------------------------ */

async function searchDuckDuckGo(query: string, count: number): Promise<WebSearchResultItem[]> {
  const endpoints = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const results: WebSearchResultItem[] = [];
      const linkRe = /<a[^>]+class="(?:result__a|result-link)"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let lm: RegExpExecArray | null;
      while ((lm = linkRe.exec(html)) !== null && results.length < count) {
        let href = decodeHtmlEntities(lm[1]);
        const uddg = href.match(/uddg=([^&]+)/);
        if (uddg) {
          try {
            href = decodeURIComponent(uddg[1]);
          } catch {
            /* keep raw */
          }
        }
        const title = stripTags(lm[2]);
        if (title && /^https?:\/\//i.test(href)) {
          results.push(makeItem(results.length + 1, title, href, ''));
        }
      }
      if (results.length > 0) return results;
    } catch {
      /* try next endpoint */
    }
  }
  return [];
}

/* ------------------------------------------------------------------ *
 * DuckDuckGo Instant Answer API — no scraping, returns abstracts/related
 * ------------------------------------------------------------------ */

async function searchDuckDuckGoInstant(query: string, count: number): Promise<WebSearchResultItem[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&no_redirect=1&skip_disambig=1`;
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(8_000) });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
  };
  const items: WebSearchResultItem[] = [];
  if (data.AbstractText && data.AbstractURL) {
    items.push(makeItem(1, data.Heading || query, data.AbstractURL, data.AbstractText));
  }
  const flat = (data.RelatedTopics || []).flatMap((t) => (t.Topics ? t.Topics : [t]));
  for (const topic of flat) {
    if (items.length >= count) break;
    if (topic.FirstURL && topic.Text) {
      items.push(makeItem(items.length + 1, topic.Text.split(' - ')[0] || query, topic.FirstURL, topic.Text));
    }
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * Wikipedia search API — reliable key-free knowledge fallback
 * ------------------------------------------------------------------ */

async function searchWikipedia(query: string, count: number): Promise<WebSearchResultItem[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&format=json&srlimit=${Math.min(20, count)}&origin=*`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Aegis/1.0 (Aegis Desktop; contact: aegis@local)', Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { query?: { search?: Array<{ title: string; snippet: string; pageid: number }> } };
  const hits = data.query?.search || [];
  return hits.map((h, i) =>
    makeItem(i + 1, h.title, `https://en.wikipedia.org/?curid=${h.pageid}`, stripTags(h.snippet)),
  );
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

function cacheKey(query: string, count: number): string {
  return `${count}::${query.toLowerCase()}`;
}

export async function runFreePiWebSearch(query: string, numResults = 6): Promise<WebSearchResponse> {
  const q = query.trim();
  const fetchedAt = new Date().toISOString();
  if (!q) {
    return { ok: false, query: '', provider: 'freepi-mcp', results: [], error: 'Query is required', fetchedAt };
  }
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return { ok: true, query: q, provider: 'freepi-mcp', results: [], fetchedAt };
  }

  const count = Math.max(1, Math.min(12, Number(numResults) || 6));
  const key = cacheKey(q, count);
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
    return cached.value;
  }

  const attempts: Array<{ provider: WebSearchProvider; run: () => Promise<WebSearchResultItem[]> }> = [
    {
      provider: 'freepi-mcp',
      run: async () => {
        const raw = await callFreePiMcpTool('web_search', { query: q, num_results: count });
        return raw ? parseFreePiSearchText(raw) : [];
      },
    },
    { provider: 'bing', run: () => searchBing(q, count) },
    { provider: 'duckduckgo', run: () => searchDuckDuckGo(q, count) },
    { provider: 'duckduckgo', run: () => searchDuckDuckGoInstant(q, count) },
    { provider: 'wikipedia', run: () => searchWikipedia(q, count) },
  ];

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const results = await attempt.run();
      if (results.length > 0) {
        const value: WebSearchResponse = {
          ok: true,
          query: q,
          provider: attempt.provider,
          results: results.slice(0, count),
          fetchedAt,
        };
        searchCache.set(key, { at: Date.now(), value });
        return value;
      }
      errors.push(`${attempt.provider}: no results`);
    } catch (e) {
      errors.push(`${attempt.provider}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return {
    ok: false,
    query: q,
    provider: 'freepi-mcp',
    results: [],
    error: `Live web search unreachable (${errors.slice(0, 3).join('; ')})`,
    fetchedAt,
  };
}

/** Extract a readable title + body text from a raw HTML document. */
function htmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';
  const metaDesc = html.match(/<meta[^>]+(?:name|property)="(?:description|og:description)"[^>]+content="([^"]*)"/i);
  const body = html.replace(/<head[\s\S]*?<\/head>/i, ' ').replace(/<(nav|footer|header|aside|script|style|noscript)[\s\S]*?<\/\1>/gi, ' ');
  const text = stripTags(body);
  const header = [title, metaDesc ? stripTags(metaDesc[1]) : ''].filter(Boolean).join(' — ');
  return { title, text: (header ? `${header}\n\n${text}` : text).slice(0, 12_000) };
}

export async function runFreePiWebFetch(url: string): Promise<WebFetchResponse> {
  const cleanUrl = url.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return { ok: false, url: cleanUrl, content: '', error: 'Valid http(s) URL required' };
  }

  // 1) FreePi web_fetch (only available on some deployments).
  const raw = await callFreePiMcpTool('web_fetch', { url: cleanUrl }, 14_000).catch(() => null);
  if (raw) {
    return { ok: true, url: cleanUrl, content: raw.slice(0, 12_000), provider: 'freepi-mcp' };
  }

  // 2) Direct fetch + readability extraction (works without any provider).
  try {
    const res = await fetch(cleanUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return { ok: false, url: cleanUrl, content: '', error: `Fetch failed with HTTP ${res.status}` };
    }
    const contentType = res.headers.get('content-type') || '';
    const bodyText = await res.text();
    if (/application\/(json|xml)|text\/(plain|csv)/i.test(contentType)) {
      return { ok: true, url: cleanUrl, content: bodyText.slice(0, 12_000), provider: 'bing' };
    }
    const { title, text } = htmlToReadableText(bodyText);
    if (!text) {
      return { ok: false, url: cleanUrl, content: '', error: 'Page contained no extractable text' };
    }
    return { ok: true, url: cleanUrl, title, content: text, provider: 'bing' };
  } catch (e) {
    return { ok: false, url: cleanUrl, content: '', error: `Fetch failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}
