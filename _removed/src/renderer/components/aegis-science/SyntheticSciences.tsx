import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Atom, Dna, FileText, FolderSearch, Loader2, RefreshCw, ScrollText } from 'lucide-react';
import {
  buildScienceArtifact,
  isScienceCandidate,
  sampleScienceArtifacts,
  scienceKindLabel,
  type GenomeTrackData,
  type MolRecord,
  type ScienceArtifact,
  type ScienceArtifactKind,
  type SequenceData,
  type StructureData,
  type TableData,
} from './syntheticFormats.js';
import { SyntheticStructure3D } from './SyntheticStructure3D.js';
import { openScienceClient, type OsFileNode, type OsProject } from './openScienceClient.js';

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

// ── Shared palette (scientific conventions, independent of app theme) ───────

const NUCLEOTIDE_COLORS: Record<string, string> = {
  A: '#4caf50',
  C: '#2196f3',
  G: '#f5a623',
  T: '#e53935',
  U: '#e53935',
  N: '#9e9e9e',
};

const AMINO_COLORS: Record<string, string> = {
  A: '#2f6fd0', I: '#2f6fd0', L: '#2f6fd0', M: '#2f6fd0', F: '#2f6fd0', W: '#2f6fd0', V: '#2f6fd0', C: '#2f6fd0',
  K: '#d64545', R: '#d64545',
  E: '#b455c9', D: '#b455c9',
  N: '#3aa66f', Q: '#3aa66f', S: '#3aa66f', T: '#3aa66f',
  G: '#e08a2e', P: '#c9b021', H: '#22a6b3', Y: '#22a6b3',
};

const ELEMENT_COLORS: Record<string, string> = {
  H: '#c9ccd2', C: '#9aa0aa', N: '#3b6cff', O: '#ff3b30', S: '#e0c000', P: '#ff9500',
  F: '#6ee06e', Cl: '#3bd23b', Br: '#a62929', I: '#9b30c9', Fe: '#e06633', Zn: '#7d80b0',
  Mg: '#8aff00', Ca: '#3dff00', Na: '#ab5cf2', K: '#8f40d4', Se: '#ffa100',
};

function residueColor(ch: string, nucleotide: boolean): string | undefined {
  if (ch === '-' || ch === '.' || ch === ' ' || ch === '*') return undefined;
  return nucleotide ? NUCLEOTIDE_COLORS[ch] : AMINO_COLORS[ch];
}

const SURFACE: React.CSSProperties = { background: 'var(--ages-surface)', border: '1px solid var(--ages-hairline)' };
const HAIRLINE: React.CSSProperties = { borderColor: 'var(--ages-hairline)' };

// ── Sequence viewer (DOM cells, selectable text) ───────────────────────────

const SEQ_CELL_W = 13;
const SEQ_CELL_H = 18;
const SEQ_RULER_H = 14;
const SEQ_GUTTER_W = 64;
const SEQ_MAX = 20000;

const SEQUENCE_SAMPLE: SequenceData = {
  id: 'sp|P69905|HBA_HUMAN',
  seq: 'MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHFDLSHGSAQVKGHGKKVADALTNAVAHVDDMPNALSALSDLHAHKLRVDPVNFKLLSHCLLVTLAAHLPAEFTPAVHASLDKFLASVSTVLTSKYR',
};

function SequenceViewer({ data, height = 360 }: { data: SequenceData; height?: number }) {
  const isSample = !data.seq;
  const model = isSample ? SEQUENCE_SAMPLE : data;
  const nucleotide = useMemo(() => looksNucleotideSafe(model.seq, model.type), [model]);
  const truncated = model.seq.length > SEQ_MAX;
  const seq = truncated ? model.seq.slice(0, SEQ_MAX) : model.seq;
  const perRow = 60;
  const rows = useMemo(() => {
    const out: Array<{ start: number; chars: string }> = [];
    for (let i = 0; i < seq.length; i += perRow) out.push({ start: i + 1, chars: seq.slice(i, i + perRow) });
    return out;
  }, [seq]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', borderRadius: 6, overflow: 'hidden', border: '1px solid var(--ages-hairline)', fontFamily: MONO }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '5px 10px', fontSize: 11, color: 'var(--ages-secondary)', background: 'var(--ages-raised)', borderBottom: '1px solid var(--ages-hairline)' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {model.id ?? 'sequence'} · {model.seq.length} {nucleotide ? 'nt' : 'aa'} · {nucleotide ? 'nucleotide' : 'protein'}
        </span>
        {isSample && <span style={{ color: 'var(--ages-accent)' }}>sample</span>}
      </div>
      <div style={{ maxHeight: height, overflow: 'auto', padding: '8px 10px' }}>
        {rows.map((row) => (
          <div key={row.start} style={{ display: 'flex', alignItems: 'flex-end', marginBottom: 6 }}>
            <div style={{ flex: `0 0 ${SEQ_GUTTER_W}px`, width: SEQ_GUTTER_W, height: SEQ_RULER_H + SEQ_CELL_H, display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', paddingRight: 8, fontSize: 11, color: 'var(--ages-muted)', userSelect: 'none' }}>
              {row.start}
            </div>
            <div style={{ position: 'relative', width: row.chars.length * SEQ_CELL_W }}>
              <div style={{ position: 'relative', height: SEQ_RULER_H }}>
                {[...row.chars].map((_, col) => {
                  const pos = row.start + col;
                  if (pos % 10 !== 0) return null;
                  return (
                    <span key={col} style={{ position: 'absolute', left: col * SEQ_CELL_W, width: SEQ_CELL_W, textAlign: 'right', fontSize: 9, lineHeight: `${SEQ_RULER_H}px`, color: 'var(--ages-muted)', userSelect: 'none' }}>
                      {pos}
                    </span>
                  );
                })}
              </div>
              <div style={{ display: 'flex', height: SEQ_CELL_H }}>
                {[...row.chars].map((ch, col) => {
                  const bg = residueColor(ch, nucleotide);
                  return (
                    <span key={col} style={{ flex: `0 0 ${SEQ_CELL_W}px`, width: SEQ_CELL_W, height: SEQ_CELL_H, lineHeight: `${SEQ_CELL_H}px`, textAlign: 'center', fontSize: 12, fontWeight: 700, background: bg ?? 'transparent', color: bg ? '#ffffff' : ch === '-' || ch === '.' ? 'var(--ages-secondary)' : 'var(--ages-muted)' }}>
                      {ch}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
        {truncated && (
          <div style={{ fontSize: 11, color: 'var(--ages-muted)', paddingTop: 2 }}>
            showing first {SEQ_MAX.toLocaleString()} of {model.seq.length.toLocaleString()} residues
          </div>
        )}
      </div>
    </div>
  );
}

function looksNucleotideSafe(seq: string, type?: string): boolean {
  if (type === 'protein') return false;
  if (type === 'dna' || type === 'rna') return true;
  const alphabet = new Set(['A', 'C', 'G', 'T', 'U', 'N', 'R', 'Y', 'S', 'W', 'K', 'M', 'B', 'D', 'H', 'V']);
  let seen = 0;
  for (const ch of seq) {
    if (ch === '-' || ch === '.' || ch === '*') continue;
    seen += 1;
    if (!alphabet.has(ch)) return false;
    if (seen > 400) return true;
  }
  return seen > 0;
}

// ── Multiple sequence alignment (canvas grid + sticky gutter) ───────────────

interface MsaRow {
  id: string;
  seq: string;
}

const MSA_SAMPLE: MsaRow[] = [
  { id: 'human', seq: 'MKTAYIAKQR-QISFVKSHFSRQLEERLGLIEVQ' },
  { id: 'mouse', seq: 'MKTAYIAKQR-QISFVKSHFSRQLEDRLGLIEVQ' },
  { id: 'chick', seq: 'MKTAYIAKER-QISFVKSHFSKQLEERLGLIEVQ' },
  { id: 'zfish', seq: 'MKTAYIAKQK-QVSFVKSHFSRQLEERLGLIEVK' },
];

const MSA_CELL_W = 15;
const MSA_CELL_H = 18;
const MSA_RULER_H = 16;
const MSA_GUTTER_W = 128;

function MsaViewer({ rows, height = 320 }: { rows: MsaRow[]; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const model = rows.length ? rows : MSA_SAMPLE;
  const isSample = rows.length === 0;
  const cols = useMemo(() => model.reduce((max, row) => Math.max(max, row.seq.length), 0), [model]);
  const nucleotide = useMemo(() => isNucleotideRows(model), [model]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cols * MSA_CELL_W;
    const h = model.length * MSA_CELL_H + MSA_RULER_H;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.font = '10px ' + MONO;
    ctx.fillStyle = '#8a8a8a';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (let c = 9; c < cols; c += 10) ctx.fillText(String(c + 1), c * MSA_CELL_W + MSA_CELL_W / 2, MSA_RULER_H / 2);

    ctx.font = 'bold 12px ' + MONO;
    model.forEach((row, r) => {
      const y = MSA_RULER_H + r * MSA_CELL_H;
      for (let c = 0; c < row.seq.length; c += 1) {
        const ch = row.seq[c];
        const bg = residueColor(ch, nucleotide);
        const x = c * MSA_CELL_W;
        if (bg) {
          ctx.fillStyle = bg;
          ctx.fillRect(x + 0.5, y + 0.5, MSA_CELL_W - 1, MSA_CELL_H - 1);
          ctx.fillStyle = '#ffffff';
        } else {
          ctx.fillStyle = ch === '-' || ch === '.' ? '#c7c7c7' : '#667';
        }
        ctx.fillText(ch, x + MSA_CELL_W / 2, y + MSA_CELL_H / 2 + 1);
      }
    });
  }, [model, cols, nucleotide]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--ages-hairline)', borderRadius: 6, overflow: 'hidden', fontFamily: MONO }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 10px', fontSize: 11, color: 'var(--ages-secondary)', background: 'var(--ages-raised)', borderBottom: '1px solid var(--ages-hairline)' }}>
        <span>MSA · {model.length} seqs × {cols} cols · {nucleotide ? 'nucleotide' : 'protein'}</span>
        {isSample && <span style={{ color: 'var(--ages-accent)' }}>sample</span>}
      </div>
      <div style={{ display: 'flex', maxHeight: height, overflow: 'auto' }}>
        <div style={{ position: 'sticky', left: 0, zIndex: 1, flex: '0 0 auto', width: MSA_GUTTER_W, background: 'var(--ages-surface)', borderRight: '1px solid var(--ages-hairline)' }}>
          <div style={{ height: MSA_RULER_H }} />
          {model.map((row, i) => (
            <div key={`${row.id}-${i}`} title={row.id} style={{ height: MSA_CELL_H, lineHeight: `${MSA_CELL_H}px`, padding: '0 8px', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--ages-secondary)' }}>
              {row.id}
            </div>
          ))}
        </div>
        <div style={{ flex: '1 1 auto' }}>
          <canvas ref={canvasRef} style={{ display: 'block' }} />
        </div>
      </div>
    </div>
  );
}

function isNucleotideRows(rows: MsaRow[]): boolean {
  const alphabet = new Set(['A', 'C', 'G', 'T', 'U', 'N', '-', '.', ' ', 'R', 'Y', 'S', 'W', 'K', 'M', 'B', 'D', 'H', 'V']);
  let seen = 0;
  for (const row of rows) {
    for (const ch of row.seq) {
      if (ch === '-' || ch === '.' || ch === ' ') continue;
      seen += 1;
      if (!alphabet.has(ch)) return false;
      if (seen > 400) return true;
    }
  }
  return seen > 0;
}

// ── Genome track (SVG ideogram rows) ───────────────────────────────────────

const TRACK_COLORS: Record<string, string> = {
  PASS: '#34d399',
  variant: '#d96b52',
  region: '#38bdf8',
  feature: '#a78bfa',
};

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}Mb`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}kb`;
  return `${value}bp`;
}

function GenomeTrackView({ data, height = 320 }: { data: GenomeTrackData; height?: number }) {
  const chromosomes = data.chromosomes.slice(0, 14);
  const rowHeight = 34;
  const width = 640;
  const labelWidth = 84;

  if (!chromosomes.length) {
    return <EmptyNote>No interval records found in this track.</EmptyNote>;
  }

  return (
    <div style={{ border: '1px solid var(--ages-hairline)', borderRadius: 6, overflow: 'hidden', background: 'var(--ages-chrome)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 10px', fontSize: 11, color: 'var(--ages-secondary)', background: 'var(--ages-raised)', borderBottom: '1px solid var(--ages-hairline)', fontFamily: MONO }}>
        <span>{data.format.toUpperCase()} · {data.features.length} features · {data.chromosomes.length} chromosomes</span>
        <span style={{ color: 'var(--ages-muted)' }}>{chromosomes.length < data.chromosomes.length ? `top ${chromosomes.length}` : 'all'}</span>
      </div>
      <div style={{ maxHeight: height, overflow: 'auto', padding: '8px 10px' }}>
        <svg viewBox={`0 0 ${width} ${chromosomes.length * rowHeight + 18}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Genome tracks">
          {chromosomes.map((chrom, index) => {
            const y = index * rowHeight + 10;
            const span = Math.max(1, chrom.max);
            const trackW = width - labelWidth - 12;
            const features = data.features.filter((f) => f.chrom === chrom.name).slice(0, 120);
            return (
              <g key={chrom.name}>
                <text x={0} y={y + 12} fill="var(--ages-secondary)" fontSize={11} fontFamily={MONO}>
                  {chrom.name.length > 12 ? `${chrom.name.slice(0, 11)}…` : chrom.name}
                </text>
                <line x1={labelWidth} y1={y + 8} x2={width - 12} y2={y + 8} stroke="var(--ages-hairline-strong)" strokeWidth={1} />
                {features.map((feature, i) => {
                  const x = labelWidth + (feature.start / span) * trackW;
                  const w = Math.max(1.5, ((feature.end - feature.start) / span) * trackW);
                  const color = TRACK_COLORS[feature.type] ?? TRACK_COLORS[feature.type.toUpperCase()] ?? 'var(--ages-accent)';
                  return <rect key={i} x={x} y={y} width={w} height={14} rx={2} fill={color} opacity={0.9} />;
                })}
                <text x={width - 12} y={y + 30} fill="var(--ages-muted)" fontSize={9} fontFamily={MONO} textAnchor="end">
                  {compactNumber(span)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

// ── 2D chemistry (SVG from MOL/SDF coordinates) ────────────────────────────

function Chem2DView({ records }: { records: MolRecord[] }) {
  const record = records.find((r) => r.atoms.some((a) => a.x || a.y || a.z)) ?? records[0];
  const width = 520;
  const height = 320;
  const points = useMemo(() => {
    if (!record || !record.atoms.length) return [];
    return record.atoms.map((a) => ({ ...a, x: a.x, y: a.y }));
  }, [record]);

  if (!record || !points.length) {
    return <EmptyNote>No 2D coordinates to depict. {records.length ? 'Showing raw SMILES below.' : 'Provide a MOL/SDF block.'}</EmptyNote>;
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const pad = 28;
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const project = (x: number, y: number) => ({ x: (x - minX) * scale + pad, y: (maxY - y) * scale + pad });

  return (
    <div style={{ border: '1px solid var(--ages-hairline)', borderRadius: 6, overflow: 'hidden', background: 'var(--ages-chrome)' }}>
      <div style={{ padding: '5px 10px', fontSize: 11, color: 'var(--ages-secondary)', background: 'var(--ages-raised)', borderBottom: '1px solid var(--ages-hairline)', fontFamily: MONO }}>
        {record.name || 'molecule'} · {record.atoms.length} atoms · {record.bonds.length} bonds
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: 'block' }} role="img" aria-label="Chemical structure">
        {record.bonds.map((bond, i) => {
          const a = points[bond.a];
          const b = points[bond.b];
          if (!a || !b) return null;
          const p1 = project(a.x, a.y);
          const p2 = project(b.x, b.y);
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * 2.4;
          const ny = (dx / len) * 2.4;
          if (bond.order >= 2) {
            return (
              <g key={i}>
                <line x1={p1.x + nx} y1={p1.y + ny} x2={p2.x + nx} y2={p2.y + ny} stroke="var(--ages-secondary)" strokeWidth={1.4} />
                <line x1={p1.x - nx} y1={p1.y - ny} x2={p2.x - nx} y2={p2.y - ny} stroke="var(--ages-secondary)" strokeWidth={1.4} />
              </g>
            );
          }
          return <line key={i} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--ages-secondary)" strokeWidth={1.4} />;
        })}
        {points.map((atom, i) => {
          const p = project(atom.x, atom.y);
          const color = ELEMENT_COLORS[atom.element] ?? 'var(--ages-secondary)';
          const showLabel = atom.element !== 'C';
          return (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r={showLabel ? 10 : 4} fill={showLabel ? 'var(--ages-chrome)' : color} stroke={color} strokeWidth={1.4} />
              {showLabel && (
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={11} fontFamily={MONO} fill={color}>
                  {atom.element}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ── Table (CSV / TSV) ──────────────────────────────────────────────────────

function TableView({ data, height = 360 }: { data: TableData; height?: number }) {
  if (!data.headers.length) return <EmptyNote>No rows found.</EmptyNote>;
  return (
    <div style={{ border: '1px solid var(--ages-hairline)', borderRadius: 6, overflow: 'hidden', background: 'var(--ages-chrome)' }}>
      <div style={{ maxHeight: height, overflow: 'auto', fontFamily: MONO, fontSize: 11 }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr>
              {data.headers.map((header, i) => (
                <th key={i} style={{ position: 'sticky', top: 0, background: 'var(--ages-raised)', color: 'var(--ages-ink)', textAlign: 'left', padding: '5px 9px', borderBottom: '1px solid var(--ages-hairline)', whiteSpace: 'nowrap' }}>
                  {header || '—'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, r) => (
              <tr key={r}>
                {data.headers.map((_, c) => (
                  <td key={c} style={{ padding: '4px 9px', color: 'var(--ages-secondary)', borderBottom: '1px solid var(--ages-hairline)', whiteSpace: 'nowrap' }}>
                    {row[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: '14px 16px', fontSize: 12, color: 'var(--ages-muted)', fontFamily: MONO, border: '1px solid var(--ages-hairline)', borderRadius: 6, background: 'var(--ages-chrome)' }}>
      {children}
    </div>
  );
}

// ── Dispatcher ─────────────────────────────────────────────────────────────

export function ScienceArtifactView({ artifact }: { artifact: ScienceArtifact }) {
  switch (artifact.kind) {
    case 'sequence':
      return <SequenceViewer data={artifact.data as SequenceData} />;
    case 'msa':
      return <MsaViewer rows={(artifact.data as { sequences: MsaRow[] }).sequences} />;
    case 'genome-track':
      return <GenomeTrackView data={artifact.data as GenomeTrackData} />;
    case 'chem-2d':
      return <Chem2DView records={(artifact.data as { records: MolRecord[] }).records} />;
    case 'table':
      return <TableView data={artifact.data as TableData} />;
    case 'protein-structure':
    case 'chem-3d':
      return <SyntheticStructure3D data={artifact.data as StructureData} />;
    default:
      return <EmptyNote>No viewer for this format yet.</EmptyNote>;
  }
}

export function ScienceArtifactCard({ artifact, compact }: { artifact: ScienceArtifact; compact?: boolean }) {
  return (
    <div className="rounded-xl overflow-hidden" style={SURFACE}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--ages-hairline)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Atom style={{ width: 14, height: 14, color: 'var(--ages-accent)' }} />
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ages-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{artifact.label}</span>
          <span style={{ fontFamily: MONO, fontSize: 9.5, color: 'var(--ages-accent)', border: '1px solid var(--ages-hairline-strong)', borderRadius: 4, padding: '1px 5px' }}>{scienceKindLabel(artifact.kind)}</span>
        </div>
        {!compact && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {artifact.facts.slice(0, 4).map((fact) => (
              <span key={fact.label} style={{ fontFamily: MONO, fontSize: 9.5, color: 'var(--ages-secondary)', background: 'var(--ages-raised)', borderRadius: 4, padding: '1px 6px' }}>
                {fact.label} {fact.value}
              </span>
            ))}
          </div>
        )}
      </div>
      <div style={{ padding: 10 }}>
        <ScienceArtifactView artifact={artifact} />
        {artifact.warnings.length > 0 && (
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <AlertTriangle style={{ width: 12, height: 12, color: 'var(--ages-accent)', flexShrink: 0, marginTop: 1 }} />
            <div style={{ display: 'grid', gap: 2 }}>
              {artifact.warnings.map((warning) => (
                <span key={warning} style={{ fontSize: 11, color: 'var(--ages-muted)' }}>{warning}</span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Right-pane panel: project artifact browser ─────────────────────────────

interface ScienceFileEntry {
  node: OsFileNode;
  kind: ScienceArtifactKind;
}

interface SyntheticSciencesPanelProps {
  project: OsProject;
  /** A file path the studio asked us to reveal (from the Files tab "View" action). */
  focusPath?: string | null;
  onFocusHandled?: () => void;
  /** Optional secondary surface (e.g. the interactive 3D Lab). */
  lab?: React.ReactNode;
}

type PanelMode = 'artifacts' | 'lab';

async function scanProject(project: OsProject): Promise<OsFileNode[]> {
  const out: OsFileNode[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: '', depth: 0 }];
  const seen = new Set<string>();
  while (queue.length && out.length < 600) {
    const { dir, depth } = queue.shift() as { dir: string; depth: number };
    if (seen.has(dir)) continue;
    seen.add(dir);
    const nodes = await openScienceClient.listFiles(project, dir).catch(() => []);
    for (const node of nodes) {
      if (node.ignored) continue;
      out.push(node);
      if (node.type === 'directory' && depth < 3 && !node.name.startsWith('.')) {
        queue.push({ dir: node.path, depth: depth + 1 });
      }
    }
  }
  return out;
}

export const SyntheticSciencesPanel: React.FC<SyntheticSciencesPanelProps> = ({ project, focusPath, onFocusHandled, lab }) => {
  const [mode, setMode] = useState<PanelMode>('lab');
  const [entries, setEntries] = useState<ScienceFileEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [loadedAny, setLoadedAny] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<ScienceArtifact | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const samples = useMemo(() => sampleScienceArtifacts(), []);

  const refresh = useCallback(async () => {
    setScanning(true);
    try {
      const nodes = await scanProject(project);
      const found: ScienceFileEntry[] = [];
      for (const node of nodes) {
        if (node.type !== 'file') continue;
        if (!isScienceCandidate(node.name)) continue;
        const kind = buildScienceArtifactKindForName(node.name);
        if (kind) found.push({ node, kind });
      }
      found.sort((a, b) => a.node.path.localeCompare(b.node.path));
      setEntries(found);
    } finally {
      setScanning(false);
      setLoadedAny(true);
    }
  }, [project]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (selectedPath || artifact || !samples.length) return;
    setSelectedPath(`sample:${samples[0].label}`);
    setArtifact(samples[0]);
  }, [samples, selectedPath, artifact]);

  const open = useCallback(
    async (path: string) => {
      setSelectedPath(path);
      setLoadingArtifact(true);
      try {
        const res = await openScienceClient.readFileContent(project, path);
        const result = buildScienceArtifact(path.split(/[\\/]/).pop() ?? path, path, res.content);
        setArtifact(result);
      } finally {
        setLoadingArtifact(false);
      }
    },
    [project],
  );

  useEffect(() => {
    if (!focusPath) return;
    setMode('artifacts');
    void open(focusPath);
    onFocusHandled?.();
  }, [focusPath, open, onFocusHandled]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-2.5 py-2 border-b flex items-center justify-between gap-2" style={HAIRLINE}>
        <div className="inline-flex rounded-lg p-0.5 text-[11px]" style={{ background: 'var(--ages-chrome)', border: '1px solid var(--ages-hairline)' }}>
          <button type="button" onClick={() => setMode('lab')} className="px-2.5 py-1 rounded-md transition" style={mode === 'lab' ? { background: 'var(--ages-raised)', color: 'var(--ages-ink)' } : { color: 'var(--ages-muted)' }}>
            3D &amp; Cell Studio
          </button>
          <button type="button" onClick={() => setMode('artifacts')} className="px-2.5 py-1 rounded-md transition" style={mode === 'artifacts' ? { background: 'var(--ages-raised)', color: 'var(--ages-ink)' } : { color: 'var(--ages-muted)' }}>
            Project Files
          </button>
        </div>
        <button type="button" onClick={() => void refresh()} className="p-1 rounded" style={{ color: 'var(--ages-secondary)' }} title="Rescan project">
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {mode === 'lab' && <div className="flex-1 overflow-y-auto p-3 space-y-3">{lab}</div>}

      {mode === 'artifacts' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="max-h-[46%] overflow-y-auto border-b p-2 space-y-0.5" style={HAIRLINE}>
            <div className="px-2 pt-0.5 pb-1 text-[9.5px] uppercase tracking-wider" style={{ color: 'var(--ages-muted)' }}>Samples</div>
            {samples.map((sample) => {
              const active = selectedPath === `sample:${sample.label}`;
              return (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => { setSelectedPath(`sample:${sample.label}`); setArtifact(sample); }}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition"
                  style={active ? { background: 'var(--ages-raised)', color: 'var(--ages-ink)' } : { color: 'var(--ages-secondary)' }}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <ArtifactGlyph kind={sample.kind} />
                    <span className="font-mono text-[11px] truncate">{sample.label}</span>
                  </span>
                  <span className="font-mono text-[9px] shrink-0" style={{ color: 'var(--ages-accent)' }}>{scienceKindLabel(sample.kind)}</span>
                </button>
              );
            })}

            <div className="px-2 pt-1.5 pb-1 text-[9.5px] uppercase tracking-wider" style={{ color: 'var(--ages-muted)' }}>Project</div>
            {scanning && entries.length === 0 && (
              <div className="flex items-center gap-2 px-2 py-3 text-[11px]" style={{ color: 'var(--ages-muted)' }}>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning project for scientific artifacts…
              </div>
            )}
            {!scanning && loadedAny && entries.length === 0 && (
              <div className="flex items-center gap-2 px-2 py-3 text-[11px]" style={{ color: 'var(--ages-muted)' }}>
                <FolderSearch className="w-3.5 h-3.5" /> No scientific files in this project yet. Generate a PDB, FASTA, VCF, BED, SDF, or CSV in a session.
              </div>
            )}
            {entries.map(({ node, kind }) => {
              const active = selectedPath === node.path;
              return (
                <button
                  key={node.path}
                  type="button"
                  onClick={() => void open(node.path)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition"
                  style={active ? { background: 'var(--ages-raised)', color: 'var(--ages-ink)' } : { color: 'var(--ages-secondary)' }}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <ArtifactGlyph kind={kind} />
                    <span className="font-mono text-[11px] truncate">{node.path}</span>
                  </span>
                  <span className="font-mono text-[9px] shrink-0" style={{ color: 'var(--ages-accent)' }}>{scienceKindLabel(kind)}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {loadingArtifact && (
              <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--ages-muted)' }}>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Rendering artifact…
              </div>
            )}
            {!loadingArtifact && artifact && <ScienceArtifactCard artifact={artifact} />}
            {!loadingArtifact && !artifact && (
              <div className="rounded-xl p-4 text-center text-[11px]" style={{ ...SURFACE, color: 'var(--ages-muted)' }}>
                Select an artifact above to render it here — structures, tracks, alignments, sequences, chemistry and tables, all rendered from the actual project files.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

function ArtifactGlyph({ kind }: { kind: ScienceArtifactKind }) {
  const style = { width: 13, height: 13, flexShrink: 0, color: 'var(--ages-accent)' } as React.CSSProperties;
  if (kind === 'sequence' || kind === 'msa') return <Dna style={style} />;
  if (kind === 'table') return <ScrollText style={style} />;
  if (kind === 'protein-structure' || kind === 'chem-2d' || kind === 'chem-3d') return <Atom style={style} />;
  return <FileText style={style} />;
}

/** Lightweight kind preview for the scan list (no file body needed). */
function buildScienceArtifactKindForName(name: string): ScienceArtifactKind | null {
  const artifact = buildScienceArtifact(name, name, '');
  if (artifact) return artifact.kind;
  return null;
}
