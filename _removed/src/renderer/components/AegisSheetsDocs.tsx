import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IDocumentData, IWorkbookData } from '@univerjs/core';
import {
  BarChart3,
  Box,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Presentation,
  Printer,
  Sigma,
  Command,
  Upload,
} from 'lucide-react';
import { RichMarkdownMessage } from './RareUiKit.js';
import { ThreeDStudio } from '../../overlay/ThreeDStudio.js';
import { BUILTIN_3D_SCENES } from '../../shared/threeBrain.js';
const UniverDoc = React.lazy(() => import('./UniverDoc.js').then((m) => ({ default: m.UniverDoc })));
const UniverSheet = React.lazy(() => import('./UniverSheet.js').then((m) => ({ default: m.UniverSheet })));
import {
  colIndexToLetters,
  documentDataToMarkdown,
  extractWorkbookChartSeries,
  legacySheetsToWorkbookData,
  markdownToDocumentData,
  parseCsvRfc4180,
  serializeCsvRfc4180,
  workbookDataToLegacySheets,
  type LegacySheetTab,
  type SheetsDocsPayload,
} from './univer/univerHelpers.js';
import {
  StudioProjectBar,
  createProjectId,
  loadStudioProjectCatalog,
  removeStudioProjectRemote,
  saveStudioProjectCatalog,
  type StudioLinkMode,
  type StudioProjectItem,
} from './StudioProjectBar.js';

const DEFAULT_SHEETS: LegacySheetTab[] = [
  {
    id: 'sheet-1',
    name: 'Project Budget',
    cells: {
      A1: 'Workstream',
      B1: 'Owner',
      C1: 'Hours',
      D1: 'Rate',
      E1: 'Subtotal',
      A2: 'Aegis Core & Agents',
      B2: 'Aegis Bot',
      C2: '14',
      D2: '45',
      E2: '=C2*D2',
      A3: 'Cloud Sandbox VM',
      B3: 'Azure Free Tier',
      C3: '10',
      D3: '0',
      E3: '=C3*D3',
      A4: 'Aegis Motion & Stage',
      B4: 'Studio Suite',
      C4: '12',
      D4: '40',
      E4: '=C4*D4',
      A5: 'Aegis Sheets & Docs',
      B5: 'Workspace',
      C5: '8',
      D5: '35',
      E5: '=C5*D5',
      A6: 'TOTAL',
      B6: '',
      C6: '=SUM(C2:C5)',
      D6: '=AVERAGE(D2:D5)',
      E6: '=SUM(E2:E5)',
    },
  },
];

const DEFAULT_DOC = `# Aegis Workspace Specification

Write PRDs, architecture notes, financial models, or meeting deliverables using Aegis Sheets & Docs.

## Core Capabilities
- **Aegis Formula Engine:** Supports Excel formulas (\`=SUM\`, \`=AVERAGE\`, \`=XLOOKUP\`, \`=FILTER\`), multi-sheet tabs, filters, sorting, data validation, and conditional formatting.
- **Aegis Rich Documents:** Full paginated typography, outline headings, lists, links, and clean Markdown/HTML export.
- **Project-Wise Storage:** Linked cleanly to your Aegis threads & autonomous bots.
`;

function makeDefaultProject(name = 'Aegis Workspace Plan'): StudioProjectItem<SheetsDocsPayload> {
  const now = new Date().toISOString();
  return {
    id: createProjectId('sheets_docs'),
    studio: 'sheets_docs',
    name,
    linkMode: 'standalone',
    payload: {
      sheets: DEFAULT_SHEETS,
      doc: DEFAULT_DOC,
      workbookData: legacySheetsToWorkbookData(DEFAULT_SHEETS, name),
      documentData: markdownToDocumentData(DEFAULT_DOC, name),
    },
    createdAt: now,
    updatedAt: now,
  };
}

export const AegisSheetsDocs: React.FC = () => {
  const [projects, setProjects] = useState<StudioProjectItem<SheetsDocsPayload>[]>(() => [makeDefaultProject()]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [mode, setMode] = useState<'sheets' | 'docs' | 'slides' | 'markdown' | 'latex' | '3d'>('sheets');
  const [mountNonce, setMountNonce] = useState(0);
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme !== 'light');
  const [showChartDrawer, setShowChartDrawer] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const exportDocHtmlGetterRef = useRef<(() => string) | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId],
  );

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2800);
  }, []);

  // Watch Ages root data-theme attribute so Univer follows dark/light theme seamlessly
  useEffect(() => {
    const obs = new MutationObserver(() => {
      setDarkMode(document.documentElement.dataset.theme !== 'light');
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    void (async () => {
      const loaded = await loadStudioProjectCatalog<SheetsDocsPayload>('sheets_docs');
      if (loaded.length > 0) {
        const hydrated = loaded.map((p) => {
          const sheets = p.payload?.sheets?.length ? p.payload.sheets : DEFAULT_SHEETS;
          const doc = typeof p.payload?.doc === 'string' ? p.payload.doc : DEFAULT_DOC;
          return {
            ...p,
            payload: {
              sheets,
              doc,
              workbookData: p.payload?.workbookData || legacySheetsToWorkbookData(sheets, p.name),
              documentData: p.payload?.documentData || markdownToDocumentData(doc, p.name),
            },
          };
        });
        setProjects(hydrated);
        setActiveProjectId(hydrated[0].id);
        return;
      }
      const def = makeDefaultProject();
      setProjects([def]);
      setActiveProjectId(def.id);
      void saveStudioProjectCatalog('sheets_docs', [def], def);
    })();
  }, []);

  const persistPayload = useCallback(
    (patch: Partial<SheetsDocsPayload>) => {
      const now = new Date().toISOString();
      setProjects((prev) => {
        const updated = prev.map((p) =>
          p.id === activeProject.id ? { ...p, payload: { ...p.payload, ...patch }, updatedAt: now } : p,
        );
        const changed = updated.find((p) => p.id === activeProject.id);
        void saveStudioProjectCatalog('sheets_docs', updated, changed);
        return updated;
      });
    },
    [activeProject.id],
  );

  const handleWorkbookChange = useCallback(
    (wb: Partial<IWorkbookData>) => {
      persistPayload({
        workbookData: wb,
        sheets: workbookDataToLegacySheets(wb),
      });
    },
    [persistPayload],
  );

  const handleDocumentChange = useCallback(
    (docSnap: Partial<IDocumentData>) => {
      const md = documentDataToMarkdown(docSnap);
      persistPayload({
        documentData: docSnap,
        ...(md ? { doc: md } : {}),
      });
    },
    [persistPayload],
  );

  const currentWorkbook = useMemo(
    () =>
      activeProject.payload.workbookData ||
      legacySheetsToWorkbookData(activeProject.payload.sheets || DEFAULT_SHEETS, activeProject.name),
    [activeProject],
  );

  const currentDocument = useMemo(
    () =>
      activeProject.payload.documentData ||
      markdownToDocumentData(activeProject.payload.doc || DEFAULT_DOC, activeProject.name),
    [activeProject],
  );

  const chartBars = useMemo(
    () => extractWorkbookChartSeries(currentWorkbook, activeProject.payload.sheets || DEFAULT_SHEETS),
    [currentWorkbook, activeProject.payload.sheets],
  );

  const importCsvIntoWorkbook = async (file: File) => {
    const parsedRows = parseCsvRfc4180(await file.text());
    if (parsedRows.length === 0) return;
    const cells: Record<string, string> = {};
    parsedRows.forEach((r, rIdx) => {
      r.forEach((val, cIdx) => {
        cells[`${colIndexToLetters(cIdx)}${rIdx + 1}`] = val;
      });
    });
    const newTab: LegacySheetTab = {
      id: `sheet-${Date.now()}`,
      name: file.name.replace(/\.csv$/i, '').slice(0, 22) || 'Imported',
      cells,
    };
    const nextTabs = [...(activeProject.payload.sheets || []), newTab];
    const nextWb = legacySheetsToWorkbookData(nextTabs, activeProject.name);
    persistPayload({ sheets: nextTabs, workbookData: nextWb });
    setMountNonce((n) => n + 1);
    flash(`Imported ${file.name} (${parsedRows.length} rows)`);
  };

  const downloadBlob = (content: string, mime: string, ext: string) => {
    const slug = activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'aegis-workspace';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const getSheetMatrix = (): string[][] => {
    const tabs = workbookDataToLegacySheets(currentWorkbook);
    const first = tabs[0] || DEFAULT_SHEETS[0];
    const matrix: string[][] = [];
    for (let r = 1; r <= 30; r++) {
      const rowArr: string[] = [];
      for (let c = 0; c < 12; c++) {
        rowArr.push(first.cells[`${colIndexToLetters(c)}${r}`] || '');
      }
      if (rowArr.some(Boolean)) matrix.push(rowArr);
    }
    const maxCols = Math.max(1, ...matrix.map((row) => {
      let last = row.length - 1;
      while (last >= 0 && !row[last]) last--;
      return last + 1;
    }));
    return matrix.map((row) => row.slice(0, maxCols));
  };

  const sheetMatrixToMarkdown = (matrix: string[][]): string => {
    if (!matrix.length) return '';
    const header = matrix[0].map((c) => c || ' ');
    const sep = header.map(() => '---');
    const body = matrix.slice(1).map((r) => `| ${r.map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`);
    return [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...body].join('\n');
  };

  const exportCsvFromWorkbook = () => {
    downloadBlob(serializeCsvRfc4180(getSheetMatrix()), 'text/csv;charset=utf-8;', 'csv');
    flash('Exported Aegis Sheet (.csv)');
  };

  const exportMarkdownOrHtml = (kind: 'md' | 'html') => {
    if (kind === 'html') {
      const htmlBody = exportDocHtmlGetterRef.current?.() || `<pre>${activeProject.payload.doc}</pre>`;
      downloadBlob(htmlBody, 'text/html;charset=utf-8;', 'html');
      flash('Exported Aegis Doc (.html)');
      return;
    }
    const md =
      mode === 'sheets'
        ? `# ${activeProject.name}\n\n${sheetMatrixToMarkdown(getSheetMatrix())}\n`
        : documentDataToMarkdown(currentDocument) || activeProject.payload.doc;
    downloadBlob(md, 'text/markdown;charset=utf-8;', 'md');
    flash('Exported Markdown (.md)');
  };

  const exportSlidesHtml = () => {
    const md = documentDataToMarkdown(currentDocument) || activeProject.payload.doc;
    const sections = md
      .split(/\n(?=##\s+)/)
      .map((s) => s.trim())
      .filter(Boolean);
    const slides =
      mode === 'sheets'
        ? [
            { title: activeProject.name, body: sheetMatrixToMarkdown(getSheetMatrix()) },
            ...sections.slice(0, 8).map((sec) => {
              const [head, ...rest] = sec.split('\n');
              return { title: head.replace(/^#+\s*/, ''), body: rest.join('\n') };
            }),
          ]
        : (sections.length ? sections : [md]).map((sec) => {
            const [head, ...rest] = sec.split('\n');
            return { title: head.replace(/^#+\s*/, '') || activeProject.name, body: rest.join('\n') };
          });

    const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const slideMarkup = slides
      .map(
        (sl, idx) =>
          `<section class="slide"><h1>${escapeHtml(sl.title)}</h1><pre>${escapeHtml(sl.body)}</pre><footer>${idx + 1} / ${slides.length} · Aegis Slides</footer></section>`,
      )
      .join('\n');

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(activeProject.name)} — Slides</title><style>
      body{margin:0;background:#0c0c0f;color:#ededef;font-family:system-ui,-apple-system,sans-serif;scroll-snap-type:y mandatory;overflow-y:scroll}
      .slide{height:100vh;padding:64px 80px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;scroll-snap-align:start;border-bottom:1px solid rgba(255,255,255,.08);position:relative}
      h1{font-size:2.4rem;margin:0 0 24px;color:#f09b87}
      pre{white-space:pre-wrap;font-family:ui-monospace,monospace;font-size:1.05rem;line-height:1.6;color:#d4d4d8}
      footer{position:absolute;bottom:28px;right:40px;font-size:.8rem;color:#71717a}
    </style></head><body>${slideMarkup}</body></html>`;
    downloadBlob(html, 'text/html;charset=utf-8;', 'slides.html');
    flash(`Exported ${slides.length} Slides (.slides.html)`);
  };

  const exportLatex = () => {
    const escTex = (s: string) => s.replace(/([#$%&_{}])/g, '\\$1').replace(/~/g, '\\textasciitilde{}');
    let texBody = '';
    if (mode === 'sheets') {
      const matrix = getSheetMatrix();
      const cols = Math.max(1, matrix[0]?.length || 1);
      const rowsTex = matrix
        .map((r, i) => `${r.map((c) => escTex(c)).join(' & ')} \\\\${i === 0 ? ' \\hline' : ''}`)
        .join('\n');
      texBody = `\\begin{tabular}{|${'l|'.repeat(cols)}}\n\\hline\n${rowsTex}\n\\hline\n\\end{tabular}`;
    } else {
      const md = documentDataToMarkdown(currentDocument) || activeProject.payload.doc;
      texBody = md
        .split('\n')
        .map((line) => {
          if (line.startsWith('# ')) return `\\section*{${escTex(line.slice(2))}}`;
          if (line.startsWith('## ')) return `\\subsection*{${escTex(line.slice(3))}}`;
          if (line.startsWith('### ')) return `\\subsubsection*{${escTex(line.slice(4))}}`;
          if (/^[-*]\s+/.test(line)) return `\\item ${escTex(line.replace(/^[-*]\s+/, ''))}`;
          return escTex(line);
        })
        .join('\n');
    }
    const tex = `\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n\\title{${escTex(activeProject.name)}}\n\\begin{document}\n\\maketitle\n${texBody}\n\\end{document}\n`;
    downloadBlob(tex, 'application/x-tex;charset=utf-8;', 'tex');
    flash('Exported LaTeX (.tex)');
  };

  const printOrSavePdf = () => {
    const win = window.open('', '_blank', 'width=900,height=720');
    if (!win) {
      window.print();
      return;
    }
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let bodyHtml = '';
    if (mode === 'sheets') {
      const matrix = getSheetMatrix();
      const rowsHtml = matrix
        .map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`)
        .join('');
      bodyHtml = `<table>${rowsHtml}</table>`;
    } else {
      bodyHtml = exportDocHtmlGetterRef.current?.() || `<pre>${esc(activeProject.payload.doc)}</pre>`;
    }
    win.document.write(`<!doctype html><html><head><title>${esc(activeProject.name)}</title><style>
      body{font-family:system-ui,-apple-system,sans-serif;padding:36px;color:#111827;line-height:1.5}
      h1,h2,h3{margin-top:1.2em}
      table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}
      th,td{border:1px solid #d1d5db;padding:8px 10px;text-align:left}
      th{background:#f3f4f6;font-weight:600}
      pre{white-space:pre-wrap;font-family:inherit}
    </style></head><body><h1>${esc(activeProject.name)}</h1>${bodyHtml}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
    flash('Opened PDF / Print dialog');
  };

  const applyDocTemplate = (title: string, md: string) => {
    const snap = markdownToDocumentData(md, title);
    persistPayload({ doc: md, documentData: snap });
    setMountNonce((n) => n + 1);
    flash(`Loaded ${title} template into Aegis Docs`);
  };

  const runAiAssist = async () => {
    const q = aiPrompt.trim();
    if (!q || aiBusy) return;
    setAiBusy(true);
    try {
      const res = await fetch('/api/aegis-suite/studio/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'sheets',
          prompt: q,
          context: mode === 'sheets' ? JSON.stringify(activeProject.payload.sheets.slice(0, 1)) : activeProject.payload.doc,
        }),
      })
        .then((r) => r.json())
        .catch(() => ({}));
      const reply = String(res?.reply || '').trim();
      if (!reply) return;

      if (mode === 'docs') {
        const nextMd = `${activeProject.payload.doc.trim()}\n\n## AI Draft: ${q}\n${reply}\n`;
        persistPayload({ doc: nextMd, documentData: markdownToDocumentData(nextMd, activeProject.name) });
        setMountNonce((n) => n + 1);
        flash('Inserted AI section into Aegis Docs');
      } else {
        const lines = reply.split('\n').map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean).slice(0, 6);
        const existingTabs = [...(activeProject.payload.sheets || DEFAULT_SHEETS)];
        const cells = { ...(existingTabs[0]?.cells || {}) };
        let nextRow = 1;
        while (cells[`A${nextRow}`]) nextRow += 1;
        lines.forEach((line, idx) => {
          cells[`A${nextRow + idx}`] = line.slice(0, 64);
          cells[`B${nextRow + idx}`] = 'AI Generated';
        });
        existingTabs[0] = { ...existingTabs[0], cells };
        persistPayload({ sheets: existingTabs, workbookData: legacySheetsToWorkbookData(existingTabs, activeProject.name) });
        setMountNonce((n) => n + 1);
        flash(`Appended ${lines.length} AI rows into Aegis Sheets`);
      }
      setAiPrompt('');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#0c0c0f] text-[#ededef]" data-aegis-app="sheets-docs">
      <StudioProjectBar
        studio="sheets_docs"
        projects={projects}
        activeProject={activeProject}
        onSelectProject={(id) => {
          setActiveProjectId(id);
          setMountNonce((n) => n + 1);
        }}
        onCreateProject={(opts: {
          name: string;
          linkMode: StudioLinkMode;
          linkedThreadId?: string;
          linkedThreadLabel?: string;
          linkedBotId?: string;
          linkedBotName?: string;
        }) => {
          const fresh = makeDefaultProject(opts.name);
          fresh.linkMode = opts.linkMode;
          fresh.linkedThreadId = opts.linkedThreadId;
          fresh.linkedThreadLabel = opts.linkedThreadLabel;
          fresh.linkedBotId = opts.linkedBotId;
          fresh.linkedBotName = opts.linkedBotName;
          const next = [fresh, ...projects];
          setProjects(next);
          setActiveProjectId(fresh.id);
          setMountNonce((n) => n + 1);
          void saveStudioProjectCatalog('sheets_docs', next, fresh);
          flash(`Created ${fresh.name}`);
        }}
        onUpdateProjectMeta={(patch) => {
          const next = projects.map((p) => (p.id === activeProject.id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p));
          setProjects(next);
          const changed = next.find((p) => p.id === activeProject.id);
          void saveStudioProjectCatalog('sheets_docs', next, changed);
        }}
        onDeleteProject={(id) => {
          const next = projects.filter((p) => p.id !== id);
          if (!next.length) return;
          setProjects(next);
          setActiveProjectId(next[0].id);
          setMountNonce((n) => n + 1);
          void removeStudioProjectRemote('sheets_docs', id);
        }}
        dark={true}
      />

      {/* Aegis Studio Header & Copilot Bar */}
      <header className="min-h-11 py-1.5 px-3.5 border-b border-white/[0.07] bg-[#101014] flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0">
        <div className="inline-flex flex-wrap rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-0.5 shadow-inner gap-0.5">
          {(
            [
              ['sheets', 'Aegis Sheet', <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" key="sh" />],
              ['docs', 'Aegis Doc', <FileText className="w-3.5 h-3.5 text-sky-400" key="dc" />],
              ['slides', 'Aegis Slides', <Presentation className="w-3.5 h-3.5 text-amber-400" key="sl" />],
              ['markdown', 'Markdown', <FileCode2 className="w-3.5 h-3.5 text-violet-400" key="md" />],
              ['latex', 'LaTeX', <Sigma className="w-3.5 h-3.5 text-rose-400" key="lx" />],
              ['3d', '3D Viewer', <Box className="w-3.5 h-3.5 text-[#d96b52]" key="3d" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors ${
                mode === id ? 'bg-white/[0.11] text-white font-medium shadow-sm' : 'text-[#8c8c96] hover:text-[#d4d4d8]'
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>

        {/* Inline AI Sheet/Doc Copilot */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runAiAssist();
          }}
          className="flex-1 min-w-[210px] max-w-md flex items-center gap-1.5"
        >
          <input
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder={mode === 'sheets' ? 'Ask AI to add rows, metrics or formulas…' : 'Ask AI to draft a section into this doc…'}
            className="flex-1 px-2.5 py-1 rounded-lg bg-[#0b0b0e] border border-white/[0.08] text-xs text-[#ededef] placeholder:text-[#6f6f79] focus:outline-none focus:border-[#d96b52]/70 transition-colors"
          />
          <button
            type="submit"
            disabled={aiBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e27962] disabled:opacity-60 text-white font-medium transition-colors"
          >
            {aiBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Command className="w-3 h-3" />}
            <span>Fill</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {notice && <span className="font-mono text-[10.5px] text-[#f09b87] px-2 py-0.5 rounded bg-[#d96b52]/10 border border-[#d96b52]/25">{notice}</span>}

          {mode === 'sheets' ? (
            <>
              <button
                type="button"
                onClick={() => setShowChartDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors ${
                  showChartDrawer
                    ? 'bg-[#d96b52] border-[#e27962] text-white'
                    : 'bg-white/[0.05] border-white/[0.07] hover:bg-white/[0.11] text-[#d4d4d8]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" /> Chart
              </button>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07] hover:bg-white/[0.11] text-[#d4d4d8] transition-colors"
              >
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importCsvIntoWorkbook(f);
                  e.target.value = '';
                }}
              />
            </>
          ) : (
            <>
              {[
                ['PRD', '# Product Requirements Document\n\n## Goals\n- Define user value cleanly\n\n## Milestones\n1. Architecture\n2. Release\n'],
                ['Spec', '# Architecture Spec\n\n## Components\n- **Backend:** Hono + SQLite\n- **Frontend:** Aegis Docs\n'],
              ].map(([lbl, tpl]) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => applyDocTemplate(lbl, tpl)}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.07] hover:bg-white/[0.11] text-[#d4d4d8] transition-colors"
                >
                  {lbl}
                </button>
              ))}
            </>
          )}

          <span className="h-4 w-px bg-white/[0.08] mx-0.5 hidden sm:inline-block" aria-hidden="true" />

          {/* Quick Format & Export Pills */}
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-0.5" role="group" aria-label="Quick export formats">
            <button
              type="button"
              onClick={exportCsvFromWorkbook}
              title="Export Sheet (.csv)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <FileSpreadsheet className="w-3 h-3 text-emerald-400" />
              <span>Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => exportMarkdownOrHtml('html')}
              title="Export Doc (.html)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <FileText className="w-3 h-3 text-sky-400" />
              <span>Doc</span>
            </button>
            <button
              type="button"
              onClick={exportSlidesHtml}
              title="Export Slides (.slides.html)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <Presentation className="w-3 h-3 text-amber-400" />
              <span>Slides</span>
            </button>
            <button
              type="button"
              onClick={() => exportMarkdownOrHtml('md')}
              title="Export Markdown (.md)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <FileCode2 className="w-3 h-3 text-violet-400" />
              <span>Markdown</span>
            </button>
            <button
              type="button"
              onClick={exportLatex}
              title="Export LaTeX (.tex)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <Sigma className="w-3 h-3 text-rose-400" />
              <span>LaTeX</span>
            </button>
            <button
              type="button"
              onClick={printOrSavePdf}
              title="Print or Save as PDF"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[#b8b8c2] hover:text-white hover:bg-white/[0.09] transition-colors"
            >
              <Printer className="w-3 h-3 text-[#f09b87]" />
              <span>PDF/Print</span>
            </button>
          </div>
        </div>
      </header>

      {/* Live Summary Chart Drawer reading from Aegis Workbook */}
      {mode === 'sheets' && showChartDrawer && chartBars.length > 0 && (
        <div className="px-4 py-3 border-b border-white/[0.06] bg-[#101015] flex items-end gap-3 h-32 shrink-0">
          {chartBars.map((b, i) => {
            const max = Math.max(1, ...chartBars.map((x) => x.value));
            return (
              <div key={b.label + i} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                <span className="font-mono text-[10px] text-[#f09b87]">{b.value}</span>
                <div
                  style={{ height: `${Math.max(8, Math.round((b.value / max) * 72))}px` }}
                  className="w-full max-w-[64px] rounded-t-md bg-gradient-to-t from-[#d96b52] to-[#f09b87]"
                />
                <span className="text-[10px] text-[#9898a1] truncate max-w-full">{b.label}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Exclusive Aegis Multi-Format Suite (Sheet, Doc, Slides, Markdown, LaTeX, 3D Viewer) */}
      <div className="flex-1 min-h-0 w-full flex overflow-hidden">
        {mode === 'slides' ? (
          <div className="flex-1 overflow-y-auto p-6 bg-[#101015] space-y-4">
            <div className="text-xs font-mono uppercase tracking-wider text-[#9898a1]">Aegis Slides · Live Presentation Deck</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeProject.payload.doc
                .split(/^##\s+/m)
                .filter(Boolean)
                .map((sec, idx) => {
                  const lines = sec.trim().split('\n');
                  const heading = lines[0].replace(/^#\s*/, '');
                  const body = lines.slice(1).join('\n');
                  return (
                    <div key={idx} className="rounded-xl border border-white/[0.1] bg-[#16161d] p-5 aspect-[16/9] flex flex-col justify-between shadow-lg">
                      <div>
                        <span className="text-[10px] font-mono text-[#d96b52]">SLIDE {idx + 1}</span>
                        <h3 className="text-base font-semibold text-[#ededef] mt-1">{heading}</h3>
                        <div className="mt-2 text-xs text-[#b4b4be] line-clamp-5 whitespace-pre-wrap">{body}</div>
                      </div>
                      <div className="text-[10px] text-[#64646d] flex justify-between border-t border-white/[0.06] pt-2">
                        <span>{activeProject.name}</span>
                        <span>Aegis Slides</span>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        ) : mode === 'markdown' ? (
          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 min-h-0 divide-x divide-white/[0.07]">
            <textarea
              value={activeProject.payload.doc}
              onChange={(e) => {
                const md = e.target.value;
                persistPayload({ doc: md, documentData: markdownToDocumentData(md, activeProject.name) });
              }}
              className="w-full h-full p-4 bg-[#0d0d11] text-xs font-mono text-[#d4d4dc] focus:outline-none resize-none"
            />
            <div className="h-full overflow-y-auto p-5 bg-[#121216] text-sm text-[#ededef]">
              <RichMarkdownMessage content={activeProject.payload.doc} />
            </div>
          </div>
        ) : mode === 'latex' ? (
          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 min-h-0 divide-x divide-white/[0.07]">
            <textarea
              value={activeProject.payload.doc}
              onChange={(e) => {
                const md = e.target.value;
                persistPayload({ doc: md, documentData: markdownToDocumentData(md, activeProject.name) });
              }}
              className="w-full h-full p-4 bg-[#0d0d11] text-xs font-mono text-[#d4d4dc] focus:outline-none resize-none"
            />
            <div className="h-full overflow-y-auto p-6 bg-[#f6f3ec] text-[#1e2430] font-serif space-y-3">
              <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-[#5b6472]">LaTeX Document Preview</div>
              <h1 className="text-xl font-bold border-b border-[#1e2430]/20 pb-2">{activeProject.name}</h1>
              <div className="text-sm leading-relaxed whitespace-pre-wrap">{activeProject.payload.doc}</div>
            </div>
          </div>
        ) : mode === '3d' ? (
          <div className="flex-1 min-h-0">
            <ThreeDStudio scene={Object.values(BUILTIN_3D_SCENES)[0]} styleMode="sketchy" />
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-xs text-[#8c8c96] bg-[#121216]">
                Loading Aegis Engine…
              </div>
            }
          >
            {mode === 'sheets' ? (
              <UniverSheet
                key={`sheet-${activeProject.id}-${mountNonce}`}
                projectKey={`${activeProject.id}-${mountNonce}`}
                initialWorkbook={currentWorkbook}
                darkMode={darkMode}
                onWorkbookChange={handleWorkbookChange}
              />
            ) : (
              <UniverDoc
                key={`doc-${activeProject.id}-${mountNonce}`}
                projectKey={`${activeProject.id}-${mountNonce}`}
                initialDocument={currentDocument}
                darkMode={darkMode}
                onDocumentChange={handleDocumentChange}
                onExportHtmlReady={(getter) => {
                  exportDocHtmlGetterRef.current = getter;
                }}
              />
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
};
