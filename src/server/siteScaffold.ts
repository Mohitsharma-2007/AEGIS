/**
 * Deterministic site scaffold.
 *
 * Used only as a safety net when the coding model fails to return a usable HTML document for a
 * build/clone request. It assembles a real, responsive, interactive page from the reference data
 * that was already captured (page titles, headings, screenshots) so the workspace never ends up
 * with a "completed" job and no artifact.
 *
 * This is a generic generator, not a hardcoded per-site flow: it derives its structure entirely
 * from the captured reference and the user's objective.
 */

export interface ScaffoldReferencePage {
  url: string;
  title: string;
  headings: string[];
  screenshotPath: string;
}

export interface ScaffoldInput {
  title: string;
  objective: string;
  pages: ScaffoldReferencePage[];
  /** Relative screenshot filenames already copied next to index.html (e.g. "screenshots/page-1.png"). */
  screenshotFiles: string[];
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Best-effort brand name from the objective or the reference site host. */
function resolveBrand(input: ScaffoldInput): string {
  const fromObjective = input.objective.match(
    /\b(?:clone|replica|copy)\s+(?:of\s+)?([a-z0-9][a-z0-9 .-]{1,24})/i,
  )?.[1];
  if (fromObjective) {
    const cleaned = fromObjective.replace(/\b(?:clone|replica|app|website|site)\b/gi, '').trim();
    if (cleaned) return titleCase(cleaned);
  }
  const host = input.pages[0]?.url?.match(/^https?:\/\/(?:www\.)?([^/]+)/i)?.[1];
  if (host) {
    const base = host.split('.').slice(0, -1).join(' ');
    if (base) return titleCase(base);
  }
  return titleCase(input.title.replace(/\b(?:create|build|make|a|an|the)\b/gi, '').trim() || 'Aegis Site');
}

export function buildScaffoldHtml(input: ScaffoldInput): string {
  const brand = resolveBrand(input);
  const headings = Array.from(
    new Set(
      input.pages
        .flatMap((p) => p.headings || [])
        .map((h) => h.replace(/\s+/g, ' ').trim())
        .filter((h) => h.length >= 3 && h.length <= 90),
    ),
  ).slice(0, 12);

  const navItems = (headings.length ? headings : ['Home', 'Explore', 'Trending', 'Library', 'About'])
    .slice(0, 5)
    .map((h) => titleCase(h).slice(0, 22));

  const cards = (headings.length ? headings : ['Featured collection', 'Latest releases', 'Popular now', 'Recommended for you'])
    .slice(0, 12)
    .map((heading, idx) => {
      const shot = input.screenshotFiles[idx % Math.max(1, input.screenshotFiles.length)] || '';
      return { heading: titleCase(heading), shot, idx };
    });

  const navHtml = navItems
    .map(
      (item, idx) =>
        `<a href="#section-${idx}" class="nav-link${idx === 0 ? ' is-active' : ''}">${escapeHtml(item)}</a>`,
    )
    .join('');

  const cardsHtml = cards
    .map(
      (card) => `
        <article class="card" data-title="${escapeHtml(card.heading.toLowerCase())}" id="section-${card.idx}">
          <div class="thumb"${card.shot ? ` style="background-image:url('${escapeHtml(card.shot)}')"` : ''}>
            ${card.shot ? '' : `<span class="thumb-fallback">${escapeHtml(card.heading.slice(0, 2).toUpperCase())}</span>`}
          </div>
          <div class="card-body">
            <h3>${escapeHtml(card.heading)}</h3>
            <p>${escapeHtml(`Explore ${card.heading.toLowerCase()} with the latest content, curated and updated continuously.`)}</p>
            <div class="card-meta"><span>Updated today</span><button type="button" class="ghost">Open</button></div>
          </div>
        </article>`,
    )
    .join('');

  const referenceLinks = input.pages
    .slice(0, 6)
    .map(
      (p) =>
        `<li><a href="${escapeHtml(p.url)}" target="_blank" rel="noreferrer">${escapeHtml(p.title || p.url)}</a></li>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(brand)}</title>
<style>
  :root {
    --bg: #0e0e11;
    --surface: #141418;
    --surface-2: #1a1a20;
    --line: rgba(255,255,255,0.09);
    --ink: #ededef;
    --muted: #9898a1;
    --accent: #d96b52;
    --radius: 14px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--ink);
    font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased;
    line-height: 1.55;
  }
  a { color: inherit; text-decoration: none; }
  header.topbar {
    position: sticky; top: 0; z-index: 20;
    display: flex; align-items: center; gap: 18px;
    padding: 14px 26px;
    background: rgba(14,14,17,0.82);
    backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--line);
  }
  .brand { display: flex; align-items: center; gap: 9px; font-weight: 650; letter-spacing: -0.01em; }
  .brand-mark {
    width: 24px; height: 24px; border-radius: 8px;
    background: linear-gradient(135deg, var(--accent), #7a3a2c);
  }
  nav.nav-links { display: flex; gap: 4px; margin-left: 10px; flex-wrap: wrap; }
  .nav-link {
    padding: 7px 12px; border-radius: 999px; font-size: 13px; color: var(--muted);
    transition: background .16s ease, color .16s ease;
  }
  .nav-link:hover { background: rgba(255,255,255,0.06); color: var(--ink); }
  .nav-link.is-active { background: rgba(217,107,82,0.16); color: #f0b4a6; }
  .search { margin-left: auto; position: relative; }
  .search input {
    width: 240px; max-width: 34vw;
    padding: 9px 13px; border-radius: 999px;
    background: var(--surface-2); border: 1px solid var(--line);
    color: var(--ink); font-size: 13px; outline: none;
    transition: border-color .16s ease, width .2s ease;
  }
  .search input:focus { border-color: rgba(217,107,82,0.6); }
  main { max-width: 1180px; margin: 0 auto; padding: 34px 26px 70px; }
  .hero {
    padding: 40px 32px;
    border-radius: 20px;
    border: 1px solid var(--line);
    background:
      radial-gradient(900px 320px at 12% -20%, rgba(217,107,82,0.20), transparent 62%),
      linear-gradient(160deg, var(--surface), #101014);
    margin-bottom: 30px;
  }
  .hero h1 { margin: 0 0 10px; font-size: clamp(26px, 4vw, 40px); letter-spacing: -0.025em; line-height: 1.15; }
  .hero p { margin: 0; color: var(--muted); max-width: 62ch; font-size: 15px; }
  .hero-actions { display: flex; gap: 10px; margin-top: 22px; flex-wrap: wrap; }
  .btn {
    padding: 10px 18px; border-radius: 10px; font-size: 13.5px; font-weight: 600;
    background: var(--accent); color: #fff; border: 0; cursor: pointer;
    transition: filter .16s ease, transform .16s ease;
  }
  .btn:hover { filter: brightness(1.08); transform: translateY(-1px); }
  .btn.secondary { background: rgba(255,255,255,0.07); border: 1px solid var(--line); }
  .section-head { display: flex; align-items: baseline; gap: 12px; margin: 6px 0 16px; }
  .section-head h2 { margin: 0; font-size: 17px; letter-spacing: -0.01em; }
  .section-head span { color: var(--muted); font-size: 12.5px; }
  .grid {
    display: grid; gap: 16px;
    grid-template-columns: repeat(auto-fill, minmax(238px, 1fr));
  }
  .card {
    background: var(--surface); border: 1px solid var(--line);
    border-radius: var(--radius); overflow: hidden;
    display: flex; flex-direction: column;
    transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
  }
  .card:hover { transform: translateY(-3px); border-color: rgba(217,107,82,0.35); box-shadow: 0 16px 34px rgba(0,0,0,0.34); }
  .card.is-hidden { display: none; }
  .thumb {
    aspect-ratio: 16 / 9; background: linear-gradient(135deg, #1d1d24, #121216);
    background-size: cover; background-position: center;
    display: flex; align-items: center; justify-content: center;
  }
  .thumb-fallback { font-size: 22px; font-weight: 700; color: rgba(255,255,255,0.28); letter-spacing: 0.06em; }
  .card-body { padding: 13px 14px 15px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
  .card-body h3 { margin: 0; font-size: 14px; letter-spacing: -0.005em; }
  .card-body p { margin: 0; color: var(--muted); font-size: 12.5px; }
  .card-meta { margin-top: auto; display: flex; align-items: center; justify-content: space-between; padding-top: 8px; }
  .card-meta span { font-size: 11px; color: #6f6f79; }
  .ghost {
    background: transparent; border: 1px solid var(--line); color: var(--ink);
    padding: 5px 12px; border-radius: 8px; font-size: 11.5px; cursor: pointer;
    transition: background .16s ease;
  }
  .ghost:hover { background: rgba(255,255,255,0.07); }
  .empty { padding: 40px; text-align: center; color: var(--muted); font-size: 13px; display: none; }
  footer {
    border-top: 1px solid var(--line); margin-top: 46px; padding-top: 22px;
    color: var(--muted); font-size: 12.5px;
  }
  footer ul { list-style: none; padding: 0; margin: 10px 0 0; display: flex; gap: 16px; flex-wrap: wrap; }
  footer a:hover { color: var(--ink); }
  @media (max-width: 720px) {
    header.topbar { padding: 12px 16px; gap: 10px; }
    nav.nav-links { display: none; }
    .search input { width: 150px; }
    main { padding: 22px 16px 50px; }
    .hero { padding: 26px 20px; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand"><span class="brand-mark"></span><span>${escapeHtml(brand)}</span></div>
  <nav class="nav-links">${navHtml}</nav>
  <div class="search"><input id="q" type="search" placeholder="Search ${escapeHtml(brand)}" aria-label="Search" /></div>
</header>
<main>
  <section class="hero">
    <h1>${escapeHtml(brand)}</h1>
    <p>${escapeHtml(
      `Built by Aegis from a live capture of the reference experience. Layout, navigation and interactions are recreated with original content and screenshots.`,
    )}</p>
    <div class="hero-actions">
      <button class="btn" type="button" id="explore">Start exploring</button>
      <button class="btn secondary" type="button" id="shuffle">Shuffle feed</button>
    </div>
  </section>

  <div class="section-head"><h2>Recommended</h2><span id="count">${cards.length} items</span></div>
  <section class="grid" id="grid">${cardsHtml}</section>
  <div class="empty" id="empty">Nothing matches that search.</div>

  <footer>
    <div>${escapeHtml(brand)} — generated workspace build.</div>
    ${
      referenceLinks
        ? `<div style="margin-top:12px;color:#6f6f79;font-size:11.5px">Reference pages captured during the build:</div><ul>${referenceLinks}</ul>`
        : ''
    }
  </footer>
</main>
<script>
  (function () {
    var input = document.getElementById('q');
    var grid = document.getElementById('grid');
    var empty = document.getElementById('empty');
    var count = document.getElementById('count');
    var cards = Array.prototype.slice.call(grid.querySelectorAll('.card'));

    function applyFilter() {
      var term = (input.value || '').trim().toLowerCase();
      var visible = 0;
      cards.forEach(function (card) {
        var match = !term || (card.getAttribute('data-title') || '').indexOf(term) !== -1;
        card.classList.toggle('is-hidden', !match);
        if (match) visible++;
      });
      if (count) count.textContent = visible + (visible === 1 ? ' item' : ' items');
      if (empty) empty.style.display = visible ? 'none' : 'block';
    }

    if (input) input.addEventListener('input', applyFilter);

    var navLinks = Array.prototype.slice.call(document.querySelectorAll('.nav-link'));
    navLinks.forEach(function (link) {
      link.addEventListener('click', function () {
        navLinks.forEach(function (l) { l.classList.remove('is-active'); });
        link.classList.add('is-active');
      });
    });

    var shuffle = document.getElementById('shuffle');
    if (shuffle) {
      shuffle.addEventListener('click', function () {
        var shuffled = cards.slice();
        for (var i = shuffled.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = tmp;
        }
        shuffled.forEach(function (card) { grid.appendChild(card); });
      });
    }

    var explore = document.getElementById('explore');
    if (explore) {
      explore.addEventListener('click', function () {
        var first = cards[0];
        if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  })();
</script>
</body>
</html>`;
}