import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Download, Eye, FileSpreadsheet, FileText, Plus, Trash2, Upload, ArrowUpWideNarrow } from 'lucide-react';
import {
  StudioProjectBar,
  createProjectId,
  loadStudioProjectCatalog,
  removeStudioProjectRemote,
  saveStudioProjectCatalog,
  type StudioLinkMode,
  type StudioProjectItem,
  type StudioProjectMetaPatch,
} from './StudioProjectBar.js';

interface SheetTab {
  id: string;
  name: string;
  cells: Record<string, string>;
}

interface SheetsDocsPayload {
  sheets: SheetTab[];
  doc: string;
}

const DEFAULT_SHEETS: SheetTab[] = [
  {
    id: 'sheet-1',
    name: 'Project Budget',
    cells: {
      A1: 'Workstream', B1: 'Owner', C1: 'Hours', D1: 'Rate', E1: 'Subtotal',
      A2: 'Aegis Core & Agents', B2: 'Aegis Bot', C2: '14', D2: '45', E2: '=C2*D2',
      A3: 'Cloud Sandbox VM', B3: 'Azure Free Tier', C3: '10', D3: '0', E3: '=C3*D3',
      A4: 'Whiteboard & Motion', B4: 'Studio Suite', C4: '12', D4: '40', E4: '=C4*D4',
      A5: 'Google OAuth Connectors', B5: 'Workspace', C5: '6', D5: '35', E5: '=C5*D5',
      A6: 'TOTAL', B6: '', C6: '=SUM(C2:C5)', D6: '=AVG(D2:D5)', E6: '=SUM(E2:E5)',
    },
  },
];

const DEFAULT_DOC = `# Project Specification\n\nWrite PRDs, architecture notes, or meeting deliverables here.\n\n## Highlights\n- **Project-Wise Storage:** Every workbook & document gets its own Project ID and can link to a Main Chat Thread or Bot Chat.\n- **Live Formulas:** Supports \`=SUM\`, \`=AVG\`, \`=MIN\`, \`=MAX\`, \`=COUNT\`, and cell arithmetic (\`=C2*D2\`).\n- **Zero Legacy Mail Rows:** Cleaned for Google Workspace OAuth workflows.\n`;

function makeDefaultProject(name = 'Aegis Workspace Plan'): StudioProjectItem<SheetsDocsPayload> {
  const now = new Date().toISOString();
  return {
    id: createProjectId('legal'),
    studio: 'legal',
    name,
    linkMode: 'standalone',
    payload: { sheets: DEFAULT_SHEETS, doc: DEFAULT_DOC },
    createdAt: now,
    updatedAt: now,
  };
}

function colIdx(col: string) {
  return col.toUpperCase().charCodeAt(0) - 65;
}

function evalFormula(key: string, cells: Record<string, string>, depth = 0): string {
  const raw = (cells[key] ?? '').trim();
  if (!raw.startsWith('=') || depth > 8) return raw;
  const expr = raw.slice(1).trim().toUpperCase();
  const fnMatch = expr.match(/^(SUM|AVG|MIN|MAX|COUNT)\(([A-L])(\d+):([A-L])(\d+)\)$/);
  if (fnMatch) {
    const [, fn, c1, r1, c2, r2] = fnMatch;
    const nums: number[] = [];
    for (let c = colIdx(c1); c <= colIdx(c2); c++) {
      for (let r = Number(r1); r <= Number(r2); r++) {
        const v = Number(evalFormula(`${String.fromCharCode(65 + c)}${r}`, cells, depth + 1));
        if (Number.isFinite(v)) nums.push(v);
      }
    }
    if (fn === 'COUNT') return String(nums.length);
    if (!nums.length) return '0';
    if (fn === 'SUM') return String(Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100);
    if (fn === 'AVG') return String(Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100);
    if (fn === 'MIN') return String(Math.min(...nums));
    if (fn === 'MAX') return String(Math.max(...nums));
  }
  const opMatch = expr.match(/^([A-L]\d+)\s*([+\-*/])\s*([A-L]\d+|\d+(?:\.\d+)?)$/);
  if (opMatch) {
    const a = Number(evalFormula(opMatch[1], cells, depth + 1));
    const b = /^[A-L]\d+$/.test(opMatch[3]) ? Number(evalFormula(opMatch[3], cells, depth + 1)) : Number(opMatch[3]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (opMatch[2] === '+') return String(Math.round((a + b) * 100) / 100);
      if (opMatch[2] === '-') return String(Math.round((a - b) * 100) / 100);
      if (opMatch[2] === '*') return String(Math.round(a * b * 100) / 100);
      if (opMatch[2] === '/' && b !== 0) return String(Math.round((a / b) * 100) / 100);
    }
  }
  return '#ERR';
}

function renderMarkdownPreview(md: string): React.ReactNode {
  return md.split('\n').map((line, i) => {
    const t = line.trim();
    if (!t) return <div key={i} className="h-2.5" />;
    if (t.startsWith('# ')) return <h1 key={i} className="text-lg font-bold text-white border-b border-white/10 pb-1.5 mb-2">{t.slice(2)}</h1>;
    if (t.startsWith('## ')) return <h2 key={i} className="text-sm font-semibold text-[#f09b87] mt-3 mb-1">{t.slice(3)}</h2>;
    if (t.startsWith('### ')) return <h3 key={i} className="text-xs font-semibold text-white mt-2">{t.slice(4)}</h3>;
    if (t.startsWith('- ') || t.startsWith('• ')) {
      return <div key={i} className="pl-3 text-xs text-[#d4d4dc] leading-relaxed">• {t.slice(2)}</div>;
    }
    return <p key={i} className="text-xs text-[#d4d4dc] leading-relaxed">{line}</p>;
  });
}

export const AegisLegal: React.FC = () => {
  const [projects, setProjects] = useState<StudioProjectItem<SheetsDocsPayload>[]>(() => [makeDefaultProject()]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId],
  );

  const [mode, setMode] = useState<'sheets' | 'docs'>('sheets');
  const [sheets, setSheets] = useState<SheetTab[]>(DEFAULT_SHEETS);
  const [activeSheetId, setActiveSheetId] = useState(DEFAULT_SHEETS[0].id);
  const [selectedCell, setSelectedCell] = useState('E6');
  const [docText, setDocText] = useState(DEFAULT_DOC);
  const [showSheetChart, setShowSheetChart] = useState(false);
  const [showDocPreview, setShowDocPreview] = useState(true);
  const [notice, setNotice] = useState('');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const activeSheet = sheets.find((s) => s.id === activeSheetId) || sheets[0];
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  const rows = Array.from({ length: 20 }, (_, i) => i + 1);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2500);
  };

  useEffect(() => {
    void (async () => {
      const loaded = await loadStudioProjectCatalog<SheetsDocsPayload>('legal');
      if (loaded.length > 0) {
        setProjects(loaded);
        setActiveProjectId(loaded[0].id);
        const s = loaded[0].payload?.sheets?.length ? loaded[0].payload.sheets : DEFAULT_SHEETS;
        setSheets(s);
        setActiveSheetId(s[0].id);
        setDocText(typeof loaded[0].payload?.doc === 'string' ? loaded[0].payload.doc : DEFAULT_DOC);
        return;
      }
      const def = makeDefaultProject();
      setProjects([def]);
      setActiveProjectId(def.id);
      void saveStudioProjectCatalog('legal', [def], def);
    })();
  }, []);

  const persist = (nextSheets: SheetTab[], nextDoc: string) => {
    const now = new Date().toISOString();
    setProjects((prev) => {
      const updated = prev.map((p) =>
        p.id === activeProject.id ? { ...p, payload: { sheets: nextSheets, doc: nextDoc }, updatedAt: now } : p,
      );
      const changed = updated.find((p) => p.id === activeProject.id);
      void saveStudioProjectCatalog('legal', updated, changed);
      return updated;
    });
  };

  const switchProject = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    const s = target.payload?.sheets?.length ? target.payload.sheets : DEFAULT_SHEETS;
    setSheets(s);
    setActiveSheetId(s[0].id);
    setDocText(typeof target.payload?.doc === 'string' ? target.payload.doc : DEFAULT_DOC);
  };

  const createProject = (opts: {
    name: string;
    linkMode: StudioLinkMode;
    linkedThreadId?: string;
    linkedThreadLabel?: string;
    linkedBotId?: string;
    linkedBotName?: string;
  }) => {
    const now = new Date().toISOString();
    const fresh: StudioProjectItem<SheetsDocsPayload> = {
      id: createProjectId('legal'),
      studio: 'legal',
      name: opts.name,
      linkMode: opts.linkMode,
      linkedThreadId: opts.linkedThreadId,
      linkedThreadLabel: opts.linkedThreadLabel,
      linkedBotId: opts.linkedBotId,
      linkedBotName: opts.linkedBotName,
      payload: {
        sheets: [{ id: `sheet-${Date.now()}`, name: 'Sheet 1', cells: { A1: 'Item', B1: 'Value', A2: opts.name, B2: '100' } }],
        doc: `# ${opts.name}\n\nCreated under Project ID.\n`,
      },
      createdAt: now,
      updatedAt: now,
    };
    const next = [fresh, ...projects];
    setProjects(next);
    setActiveProjectId(fresh.id);
    setSheets(fresh.payload.sheets);
    setActiveSheetId(fresh.payload.sheets[0].id);
    setDocText(fresh.payload.doc);
    void saveStudioProjectCatalog('legal', next, fresh);
    flash(`Created workbook ${fresh.id}`);
  };

  const updateProjectMeta = (patch: StudioProjectMetaPatch<SheetsDocsPayload>) => {
    const now = new Date().toISOString();
    const next = projects.map((p) => (p.id === activeProject.id ? { ...p, ...patch, updatedAt: now } : p));
    setProjects(next);
    const changed = next.find((p) => p.id === activeProject.id);
    void saveStudioProjectCatalog('legal', next, changed);
    flash('Updated project link.');
  };

  const deleteProject = (projectId: string) => {
    const next = projects.filter((p) => p.id !== projectId);
    if (!next.length) return;
    setProjects(next);
    void removeStudioProjectRemote('legal', projectId);
    void saveStudioProjectCatalog('legal', next);
    switchProject(next[0].id);
  };

  const setCellValue = (cell: string, val: string) => {
    const next = sheets.map((s) => (s.id === activeSheet.id ? { ...s, cells: { ...s.cells, [cell]: val } } : s));
    setSheets(next);
    persist(next, docText);
  };

  const [sortCol, setSortCol] = useState('A');

  const addRow = () => {
    const next = sheets.map((s) =>
      s.id === activeSheet.id ? { ...s, cells: { ...s.cells } } : s,
    );
    const target = next.find((s) => s.id === activeSheet.id);
    if (target) {
      let r = 21;
      while (target.cells[`A${r}`]) r += 1;
      target.cells[`A${r}`] = `Row ${r - 1}`;
    }
    setSheets(next);
    persist(next, docText);
    flash('Row appended.');
  };

  const sortBy = (col: string) => {
    const sorted = [...sheets].sort((a, b) => {
      const ta = a.cells[col];
      const tb = b.cells[col];
      if (!ta && !tb) return 0;
      if (!ta) return -1;
      if (!tb) return 1;
      const va = ta.trim().replace(/^["']|["']$/g, '');
      const vb = tb.trim().replace(/^["']|["']$/g, '');
      return va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
    });
    setSheets(sorted);
    persist(sorted, docText);
    flash(`Sorted by ${col}`);
  };

  const importCsv = async (file: File) => {
    const lines = (await file.text()).split(/\r?\n/).filter(Boolean).slice(0, rows.length);
    const parsed: Record<string, string> = {};
    lines.forEach((line, rIdx) => {
      line.split(',').slice(0, cols.length).forEach((val, cIdx) => {
        parsed[`${cols[cIdx]}${rIdx + 1}`] = val.replace(/^"|"$/g, '').trim();
      });
    });
    const newSheet: SheetTab = { id: `sheet-${Date.now()}`, name: file.name.replace(/\.csv$/i, '').slice(0, 18), cells: parsed };
    const next = [...sheets, newSheet];
    setSheets(next);
    setActiveSheetId(newSheet.id);
    persist(next, docText);
    flash(`Imported ${file.name}`);
  };

  const exportCsv = () => {
    const csv = rows
      .map((r) => cols.map((c) => `"${evalFormula(`${c}${r}`, activeSheet.cells).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeSheet.name.toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const exportMarkdownDoc = () => {
    const url = URL.createObjectURL(new Blob([docText], { type: 'text/markdown;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.name.toLowerCase().replace(/\s+/g, '-')}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  // Derive inline chart data from Column A labels & rightmost numeric column
  const chartBars = useMemo(() => {
    const list: Array<{ label: string; value: number }> = [];
    for (let r = 2; r <= 15; r++) {
      const lbl = evalFormula(`A${r}`, activeSheet.cells);
      if (!lbl || lbl.toUpperCase() === 'TOTAL') continue;
      let val = NaN;
      for (const c of ['E', 'D', 'C', 'B']) {
        const n = Number(evalFormula(`${c}${r}`, activeSheet.cells));
        if (Number.isFinite(n)) {
          val = n;
          break;
        }
      }
      if (Number.isFinite(val)) list.push({ label: lbl.slice(0, 18), value: val });
    }
    return list;
  }, [activeSheet]);

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#0c0c0f] text-[#ededef]" data-aegis-app="sheets-docs">
      {/* Unified Project Bar */}
      <StudioProjectBar
        studio="legal"
        projects={projects}
        activeProject={activeProject}
        onSelectProject={switchProject}
        onCreateProject={createProject}
        onUpdateProjectMeta={updateProjectMeta}
        onDeleteProject={deleteProject}
        dark={true}
      />

      <header className="h-11 px-4 border-b border-white/[0.06] bg-[#101014] flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="inline-flex rounded-lg bg-[#0b0b0e] border border-white/[0.08] p-0.5">
          <button type="button" onClick={() => setMode('sheets')} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md ${mode === 'sheets' ? 'bg-white/[0.1] text-white font-medium' : 'text-[#8c8c96]'}`}>
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" /> Sheets
          </button>
          <button type="button" onClick={() => setMode('docs')} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md ${mode === 'docs' ? 'bg-white/[0.1] text-white font-medium' : 'text-[#8c8c96]'}`}>
            <FileText className="w-3.5 h-3.5 text-sky-400" /> Docs
          </button>
        </div>

        <div className="flex items-center gap-2">
          {notice && <span className="font-mono text-[10.5px] text-[#f09b87]">{notice}</span>}
          {mode === 'sheets' ? (
            <>
              <button
                type="button"
                onClick={() => setShowSheetChart((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg ${showSheetChart ? 'bg-[#d96b52] text-white' : 'bg-white/[0.06] hover:bg-white/[0.12]'}`}
              >
                <BarChart3 className="w-3.5 h-3.5" /> Chart
              </button>
              <button type="button" onClick={() => csvInputRef.current?.click()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12]">
                <Upload className="w-3.5 h-3.5" /> Import CSV
              </button>
              <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ''; }} />
              <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12]">
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
              <button type="button" onClick={addRow} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12]" title="Add a new row">
                <Plus className="w-3.5 h-3.5" /> Add Row
              </button>
              <button type="button" onClick={() => sortBy(sortCol)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12]" title="Sort sheet by column">
                <ArrowUpWideNarrow className="w-3.5 h-3.5" /> Sort by {sortCol}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowDocPreview((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg ${showDocPreview ? 'bg-white/[0.12] text-white' : 'bg-white/[0.05] text-[#8c8c96]'}`}
              >
                <Eye className="w-3.5 h-3.5" /> Split Preview
              </button>
              <button type="button" onClick={exportMarkdownDoc} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12]">
                <Download className="w-3.5 h-3.5" /> Export .md
              </button>
            </>
          )}
        </div>
      </header>

      {mode === 'sheets' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 border-b border-white/[0.06] bg-[#121216] flex items-center gap-2 text-xs">
            <span className="font-mono px-2.5 py-1 rounded bg-[#0b0b0e] border border-white/[0.08] text-[#f09b87] w-12 text-center">{selectedCell}</span>
            <span className="font-mono text-[#7c7c85]">fx</span>
            <input
              value={activeSheet.cells[selectedCell] ?? ''}
              onChange={(e) => setCellValue(selectedCell, e.target.value)}
              placeholder="Enter value or formula (=SUM(E2:E5), =C2*D2, =AVG(D2:D5))…"
              className="flex-1 px-2.5 py-1 rounded bg-[#0b0b0e] border border-white/[0.08] font-mono text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]/50"
            />
          </div>

          {showSheetChart && chartBars.length > 0 && (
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

          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-xs font-mono">
              <thead className="sticky top-0 z-10 bg-[#141418]">
                <tr>
                  <th className="w-10 border border-white/[0.07] py-1.5 text-[#7c7c85]">#</th>
                  {cols.map((c) => (
                    <th key={c} className="min-w-[120px] border border-white/[0.07] py-1.5 text-left px-2 text-[#9898a1] font-medium">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r}>
                    <td className="border border-white/[0.07] bg-[#121216] text-center text-[#7c7c85] py-1">{r}</td>
                    {cols.map((c) => {
                      const key = `${c}${r}`;
                      const isSel = selectedCell === key;
                      const display = evalFormula(key, activeSheet.cells);
                      return (
                        <td
                          key={key}
                          onClick={() => setSelectedCell(key)}
                          className={`border border-white/[0.07] px-2 py-1 cursor-cell ${
                            isSel ? 'bg-[#d96b52]/18 ring-1 ring-inset ring-[#d96b52]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          {isSel ? (
                            <input
                              autoFocus
                              value={activeSheet.cells[key] ?? ''}
                              onChange={(e) => setCellValue(key, e.target.value)}
                              className="w-full bg-transparent text-white focus:outline-none"
                            />
                          ) : (
                            <span className={r === 1 ? 'font-semibold text-white' : 'text-[#d4d4dc]'}>{display}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <footer className="h-9 px-3 border-t border-white/[0.06] bg-[#101014] flex items-center gap-1.5 text-xs shrink-0 overflow-x-auto">
            {sheets.map((s) => (
              <div
                key={s.id}
                onClick={() => setActiveSheetId(s.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md cursor-pointer ${
                  s.id === activeSheet.id ? 'bg-white/[0.11] text-white font-medium' : 'text-[#8c8c96] hover:bg-white/[0.05]'
                }`}
              >
                <span>{s.name}</span>
                {sheets.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = sheets.filter((x) => x.id !== s.id);
                      setSheets(next);
                      setActiveSheetId(next[0].id);
                      persist(next, docText);
                    }}
                    className="opacity-60 hover:text-rose-400"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                const ns: SheetTab = { id: `sheet-${Date.now()}`, name: `Sheet ${sheets.length + 1}`, cells: {} };
                const next = [...sheets, ns];
                setSheets(next);
                setActiveSheetId(ns.id);
                persist(next, docText);
              }}
              className="p-1 rounded hover:bg-white/[0.08] text-[#8c8c96] hover:text-white"
              title="Add sheet tab"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </footer>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className={`flex-1 flex flex-col min-w-0 ${showDocPreview ? 'border-r border-white/[0.07]' : ''}`}>
            <div className="px-4 py-1.5 border-b border-white/[0.06] bg-[#121216] flex items-center justify-between text-[11px] text-[#8c8c96]">
              <span>Markdown Editor · {docText.trim().split(/\s+/).filter(Boolean).length} words</span>
              <div className="flex items-center gap-1.5">
                {[
                  ['PRD', '# Product Requirements\n\n## Objective\n-\n\n## Milestones\n-\n'],
                  ['Spec', '# Technical Architecture\n\n## Components\n-\n\n## APIs\n-\n'],
                ].map(([lbl, tpl]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => {
                      setDocText(tpl);
                      persist(sheets, tpl);
                    }}
                    className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
                  >
                    {lbl} Template
                  </button>
                ))}
              </div>
            </div>
            <textarea
              value={docText}
              onChange={(e) => {
                setDocText(e.target.value);
                persist(sheets, e.target.value);
              }}
              className="flex-1 w-full bg-[#0e0e12] p-5 text-xs leading-relaxed text-[#ededef] font-mono focus:outline-none resize-none"
            />
          </div>
          {showDocPreview && (
            <div className="flex-1 overflow-y-auto p-6 bg-[#111116]">
              <div className="max-w-2xl mx-auto space-y-1">{renderMarkdownPreview(docText)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
