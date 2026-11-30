import React, { useState } from 'react';
import {
  BookOpen,
  Check,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  Play,
  Plus,
  Search,
  Compass,
  X,
} from 'lucide-react';
import type { ScienceExperiment, ScienceTrack } from '../../shared/types.js';
import type { PaperReproductionPlan } from '../../server/science.js';
import { RareCodeBlock, RareStepPlayer } from './RareUiKit.js';

interface PaperDatasetHit {
  id: string;
  source: 'OpenAlex' | 'arXiv' | 'Europe PMC' | 'PubMed';
  title: string;
  authors: string[];
  year: number | null;
  venue: string;
  citations: number;
  abstract: string;
  url: string;
  doi?: string;
  pdfUrl?: string;
}

interface AegisResearchStudioProps {
  experiments: ScienceExperiment[];
  track: ScienceTrack;
  onReproducePaper: (input: {
    paperTitle: string;
    sourceRef: string;
    track: ScienceTrack;
    experimentId?: string;
  }) => Promise<PaperReproductionPlan | null>;
  onRunCompute: (input: {
    code: string;
    experimentId?: string;
    title?: string;
  }) => Promise<{ stdout: string; stderr: string; engine: string }>;
}

export const AegisResearchStudio: React.FC<AegisResearchStudioProps> = ({
  experiments,
  track,
  onReproducePaper,
  onRunCompute,
}) => {
  const [paperTitle, setPaperTitle] = useState('');
  const [paperSource, setPaperSource] = useState('arXiv / OpenAlex / PubMed');
  const [selectedExpId, setSelectedExpId] = useState('');
  const [reproPlan, setReproPlan] = useState<PaperReproductionPlan | null>(null);
  const [reproStepIdx, setReproStepIdx] = useState(0);
  const [runLog, setRunLog] = useState('');
  const [synthesizing, setSynthesizing] = useState(false);
  const [runningCompute, setRunningCompute] = useState(false);

  // Live research dataset discovery (OpenAlex + arXiv + PubMed/Europe PMC)
  const [dsQuery, setDsQuery] = useState('');
  const [dsSources, setDsSources] = useState<Record<'openalex' | 'arxiv' | 'pubmed', boolean>>({
    openalex: true,
    arxiv: true,
    pubmed: true,
  });
  const [dsLoading, setDsLoading] = useState(false);
  const [dsPapers, setDsPapers] = useState<PaperDatasetHit[]>([]);
  const [dsError, setDsError] = useState('');
  const [previewPaperKey, setPreviewPaperKey] = useState<string | null>(null);
  const [queuedPapers, setQueuedPapers] = useState<PaperDatasetHit[]>([]);
  const [synthesisMode, setSynthesisMode] = useState<'cross-paper' | 'comparative' | 'unified'>('cross-paper');

  const paperKey = (p: PaperDatasetHit) => `${p.source}-${p.id}`;
  const previewPaper = dsPapers.find((p) => paperKey(p) === previewPaperKey) ?? dsPapers[0] ?? null;

  const toggleQueuePaper = (paper: PaperDatasetHit) => {
    const key = paperKey(paper);
    setQueuedPapers((prev) =>
      prev.some((item) => paperKey(item) === key) ? prev.filter((item) => paperKey(item) !== key) : [...prev, paper],
    );
  };

  const runSynthesis = async (titleInput: string, sourceInput: string) => {
    if (!titleInput.trim() || synthesizing) return;
    setSynthesizing(true);
    try {
      const plan = await onReproducePaper({
        paperTitle: titleInput.trim(),
        sourceRef: sourceInput.trim() || 'arXiv / OpenAlex / PubMed',
        track,
        experimentId: selectedExpId || undefined,
      });
      if (plan) {
        setReproPlan(plan);
        setReproStepIdx(0);
        setRunLog('');
      }
    } finally {
      setSynthesizing(false);
    }
  };

  const searchDatasets = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? dsQuery).trim();
    if (!q) return;
    if (overrideQuery) setDsQuery(overrideQuery);
    const activeSources = (Object.keys(dsSources) as Array<'openalex' | 'arxiv' | 'pubmed'>).filter((k) => dsSources[k]);
    if (activeSources.length === 0) return;
    setDsLoading(true);
    setDsError('');
    try {
      const res = await fetch('/api/science/datasets/papers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, sources: activeSources, limit: 6 }),
      }).then((r) => r.json() as Promise<{ ok?: boolean; papers?: PaperDatasetHit[]; error?: string }>);
      if (res.ok && Array.isArray(res.papers)) {
        setDsPapers(res.papers);
        setPreviewPaperKey(res.papers[0] ? paperKey(res.papers[0]) : null);
      } else {
        setDsError(res.error || 'No papers returned.');
      }
    } catch (err) {
      setDsError(err instanceof Error ? err.message : 'Dataset search failed.');
    } finally {
      setDsLoading(false);
    }
  };

  return (
    <div className="aegis-science space-y-6">
      {/* Research Paper Datasets (OpenAlex + arXiv + PubMed) */}
      <div className="rounded-xl bg-[var(--ages-surface)] border border-[var(--ages-hairline)] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="w-3.5 h-3.5 text-[var(--ages-accent)]" />
            <span className="text-xs font-medium text-[var(--ages-secondary)] uppercase tracking-wider">
              Live Research Paper Datasets
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px] font-mono">
            {(['openalex', 'arxiv', 'pubmed'] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setDsSources((prev) => ({ ...prev, [src]: !prev[src] }))}
                className={`px-2 py-0.5 rounded border transition ${
                  dsSources[src]
                    ? 'bg-[var(--ages-accent-tint)] border-[var(--ages-accent)] text-[var(--ages-ink)]'
                    : 'bg-[var(--ages-rail)] border-[var(--ages-hairline)] text-[var(--ages-muted)]'
                }`}
              >
                {src === 'openalex' ? 'OpenAlex' : src === 'arxiv' ? 'arXiv' : 'PubMed'}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={(e) => void searchDatasets(e)} className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-[var(--ages-muted)] absolute left-3 top-2.5" />
            <input
              value={dsQuery}
              onChange={(e) => setDsQuery(e.target.value)}
              placeholder="Find research topics, papers & datasets (e.g. AlphaFold3 protein docking, EGFR resistance, CRISPR prime editing)..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-ink)] focus:outline-none focus:border-[var(--ages-accent)]"
            />
          </div>
          <button
            type="submit"
            disabled={dsLoading || !dsQuery.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] disabled:opacity-40 text-white text-xs font-medium transition"
          >
            {dsLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>Fetch Papers</span>
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5 text-[10.5px]">
          {['AlphaFold2 protein folding', 'EGFR L858R T790M osimertinib', 'CRISPR base editing', 'diffusion protein design'].map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() => void searchDatasets(undefined, topic)}
              className="px-2 py-0.5 rounded-md bg-[var(--ages-rail)] hover:bg-[var(--ages-raised)] border border-[var(--ages-hairline)] text-[var(--ages-secondary)] hover:text-[var(--ages-ink)] transition"
            >
              {topic}
            </button>
          ))}
        </div>

        {dsError && <div className="text-xs text-rose-300">{dsError}</div>}

        {dsPapers.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1">
            <div className="lg:col-span-7 space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {dsPapers.map((p) => {
                const key = paperKey(p);
                const isSelected = previewPaper ? paperKey(previewPaper) === key : false;
                const isQueued = queuedPapers.some((q) => paperKey(q) === key);
                return (
                  <div
                    key={key}
                    onClick={() => setPreviewPaperKey(key)}
                    className={`cursor-pointer rounded-lg border p-3 flex flex-col justify-between gap-2 transition ${
                      isSelected
                        ? 'bg-[var(--ages-raised)] border-[var(--ages-accent)]'
                        : 'bg-[var(--ages-rail)] border-[var(--ages-hairline)] hover:border-[var(--ages-hairline-strong)]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 font-mono text-[9.5px]">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--ages-accent-tint)] text-[var(--ages-accent)]">
                          {p.source}
                        </span>
                        <span className="text-[var(--ages-muted)]">
                          {p.year || '—'}
                          {p.citations > 0 ? ` · ${p.citations.toLocaleString()} cites` : ''}
                        </span>
                      </div>
                      <div className="text-xs font-medium text-[var(--ages-ink)] leading-snug line-clamp-2">{p.title}</div>
                      {p.authors.length > 0 && (
                        <div className="text-[10.5px] text-[var(--ages-muted)] truncate">{p.authors.join(', ')}</div>
                      )}
                      <p className="text-[11px] text-[var(--ages-secondary)] line-clamp-2 leading-relaxed">{p.abstract}</p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--ages-hairline)]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleQueuePaper(p);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium border transition ${
                          isQueued
                            ? 'bg-[var(--ages-accent-tint)] border-[var(--ages-accent)] text-[var(--ages-accent)]'
                            : 'bg-[var(--ages-surface)] border-[var(--ages-hairline)] text-[var(--ages-secondary)] hover:text-[var(--ages-ink)]'
                        }`}
                      >
                        {isQueued ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        <span>{isQueued ? 'Queued' : 'Queue'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPaperTitle(p.title);
                          setPaperSource(`${p.source}${p.doi ? ` · DOI:${p.doi}` : p.id ? ` · ${p.id}` : ''}`);
                        }}
                        className="px-2 py-0.5 rounded bg-[var(--ages-accent-tint)] hover:bg-[var(--ages-accent)] hover:text-white text-[var(--ages-accent)] text-[10.5px] font-medium transition"
                      >
                        Reproduce →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {previewPaper && (
              <div className="lg:col-span-5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] p-3.5 flex flex-col justify-between gap-3 max-h-[380px]">
                <div className="space-y-2.5 overflow-y-auto pr-1">
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="inline-flex items-center gap-1 text-[var(--ages-accent)]">
                      <FileText className="w-3 h-3" />
                      <span>Paper Preview · {previewPaper.source}</span>
                    </span>
                    <span className="text-[var(--ages-muted)]">
                      {previewPaper.year || '—'}
                      {previewPaper.citations > 0 ? ` · ${previewPaper.citations.toLocaleString()} cites` : ''}
                    </span>
                  </div>
                  <h4 className="text-[13px] font-medium text-[var(--ages-ink)] leading-snug">{previewPaper.title}</h4>
                  {previewPaper.venue && (
                    <div className="text-[10.5px] font-mono text-[var(--ages-muted)]">{previewPaper.venue}</div>
                  )}
                  {previewPaper.authors.length > 0 && (
                    <div className="text-[11px] text-[var(--ages-secondary)] leading-relaxed">
                      {previewPaper.authors.join(', ')}
                    </div>
                  )}
                  <div className="text-[11.5px] text-[var(--ages-secondary)] leading-relaxed whitespace-pre-wrap pt-1 border-t border-[var(--ages-hairline)]">
                    {previewPaper.abstract || 'No abstract available for this paper.'}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--ages-hairline)] shrink-0">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex items-center gap-2.5">
                      {previewPaper.url && (
                        <a
                          href={previewPaper.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--ages-secondary)] hover:text-[var(--ages-ink)]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Source</span>
                        </a>
                      )}
                      {previewPaper.pdfUrl && (
                        <a
                          href={previewPaper.pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--ages-accent)] hover:underline"
                        >
                          Open PDF
                        </a>
                      )}
                    </div>
                    {previewPaper.doi && (
                      <span className="font-mono text-[9.5px] text-[var(--ages-muted)] truncate max-w-[140px]">
                        {previewPaper.doi}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleQueuePaper(previewPaper)}
                      className="flex-1 px-2.5 py-1.5 rounded-md bg-[var(--ages-surface)] hover:bg-[var(--ages-raised)] border border-[var(--ages-hairline)] text-[11px] text-[var(--ages-ink)] font-medium transition"
                    >
                      {queuedPapers.some((q) => paperKey(q) === paperKey(previewPaper))
                        ? 'Remove from Queue'
                        : '+ Add to Synthesis'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaperTitle(previewPaper.title);
                        setPaperSource(
                          `${previewPaper.source}${previewPaper.doi ? ` · DOI:${previewPaper.doi}` : previewPaper.id ? ` · ${previewPaper.id}` : ''}`,
                        );
                      }}
                      className="flex-1 px-2.5 py-1.5 rounded-md bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] text-white text-[11px] font-medium transition"
                    >
                      Load Reproducer
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Paper Reproduction Orchestrator */}
      <div className="rounded-xl bg-[var(--ages-surface)] border border-[var(--ages-hairline)] p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-[var(--ages-accent)]" />
            <span className="text-xs font-medium text-[var(--ages-secondary)] uppercase tracking-wider">
              Paper Reproduction Orchestrator
            </span>
          </div>
          <span className="font-mono text-[10.5px] text-[var(--ages-muted)]">
            Spec → Hypothesis → Seed → Code → Run → Audit · {track.toUpperCase()}
          </span>
        </div>

        {/* Multi-Paper Synthesis Queue */}
        {queuedPapers.length > 0 && (
          <div className="rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-[var(--ages-ink)]">
                  Multi-Paper Synthesis Queue ({queuedPapers.length})
                </span>
                <button
                  type="button"
                  onClick={() => setQueuedPapers([])}
                  className="text-[10.5px] text-[var(--ages-muted)] hover:text-[var(--ages-ink)]"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={synthesisMode}
                  onChange={(e) => setSynthesisMode(e.target.value as 'cross-paper' | 'comparative' | 'unified')}
                  className="px-2 py-1 rounded bg-[var(--ages-surface)] border border-[var(--ages-hairline)] text-[11px] text-[var(--ages-secondary)]"
                >
                  <option value="cross-paper">Cross-Paper Synthesis</option>
                  <option value="comparative">Comparative Benchmark</option>
                  <option value="unified">Unified Reproduction</option>
                </select>
                <button
                  type="button"
                  disabled={synthesizing}
                  onClick={() => {
                    const combinedTitle = `[${synthesisMode.toUpperCase()}] ${queuedPapers
                      .map((p, idx) => `(${idx + 1}) ${p.title}`)
                      .join(' + ')}`;
                    const combinedSource = queuedPapers
                      .map((p) => `${p.source}${p.doi ? `:${p.doi}` : p.id ? `:${p.id}` : ''}`)
                      .join(' | ');
                    setPaperTitle(combinedTitle);
                    setPaperSource(combinedSource);
                    void runSynthesis(combinedTitle, combinedSource);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] disabled:opacity-50 text-white text-[11px] font-medium transition"
                >
                  {synthesizing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Compass className="w-3 h-3" />}
                  <span>Synthesize Selected ({queuedPapers.length})</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {queuedPapers.map((qp) => {
                const key = paperKey(qp);
                return (
                  <span
                    key={key}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--ages-surface)] border border-[var(--ages-hairline)] text-[10.5px] text-[var(--ages-secondary)] max-w-[260px]"
                  >
                    <span className="font-mono text-[9.5px] text-[var(--ages-accent)]">{qp.source}</span>
                    <span className="truncate">{qp.title}</span>
                    <button
                      type="button"
                      onClick={() => toggleQueuePaper(qp)}
                      className="text-[var(--ages-muted)] hover:text-[var(--ages-ink)]"
                      aria-label="Remove paper from synthesis queue"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSynthesis(paperTitle, paperSource);
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-2"
        >
          <input
            value={paperTitle}
            onChange={(e) => setPaperTitle(e.target.value)}
            placeholder="Research paper title, arXiv ID, or DOI..."
            className="md:col-span-5 px-3 py-1.5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-ink)]"
          />
          <input
            value={paperSource}
            onChange={(e) => setPaperSource(e.target.value)}
            placeholder="Source / venue"
            className="md:col-span-3 px-3 py-1.5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-secondary)]"
          />
          <select
            value={selectedExpId}
            onChange={(e) => setSelectedExpId(e.target.value)}
            className="md:col-span-2 px-2.5 py-1.5 rounded-lg bg-[var(--ages-rail)] border border-[var(--ages-hairline)] text-xs text-[var(--ages-secondary)]"
          >
            <option value="">Standalone Run</option>
            {experiments.map((exp) => (
              <option key={exp.id} value={exp.id}>
                {exp.title}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={synthesizing || !paperTitle.trim()}
            className="md:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] disabled:opacity-50 text-white font-medium text-xs transition"
          >
            {synthesizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpen className="w-3.5 h-3.5" />}
            <span>{synthesizing ? 'Synthesizing...' : 'Synthesize'}</span>
          </button>
        </form>

        {reproPlan && (
          <div className="space-y-3 pt-2 border-t border-[var(--ages-hairline)]">
            <RareStepPlayer
              steps={reproPlan.stages.map((s) => ({
                title: `${s.title} · ${s.agentRole}`,
                detail: s.detail,
              }))}
              activeIndex={reproStepIdx}
              onChange={setReproStepIdx}
            />
            <RareCodeBlock language="python" code={reproPlan.reproductionScript} />
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] text-[var(--ages-muted)]">
                Run reproduction script in :4325 / local Python
              </span>
              <button
                type="button"
                disabled={runningCompute}
                onClick={async () => {
                  setRunningCompute(true);
                  try {
                    const res = await onRunCompute({
                      code: reproPlan.reproductionScript,
                      experimentId: selectedExpId || undefined,
                      title: `Repro Run · ${reproPlan.paperTitle.slice(0, 40)}`,
                    });
                    setRunLog(`[${res.engine}]\n${res.stdout || res.stderr || 'Completed'}`);
                  } finally {
                    setRunningCompute(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ages-raised)] hover:bg-[var(--ages-accent-tint)] disabled:opacity-50 border border-[var(--ages-hairline-strong)] text-xs text-[var(--ages-ink)]"
              >
                {runningCompute ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[var(--ages-accent)]" />
                ) : (
                  <Play className="w-3 h-3 text-[var(--ages-accent)]" />
                )}
                <span>{runningCompute ? 'Running...' : 'Execute Reproduction'}</span>
              </button>
            </div>
            {runLog && (
              <pre className="rounded-lg bg-[var(--ages-chrome)] border border-[var(--ages-hairline)] p-3 font-mono text-xs text-[var(--ages-ink)] whitespace-pre-wrap">
                {runLog}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
