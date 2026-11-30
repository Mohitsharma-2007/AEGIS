import React, { useEffect, useMemo, useRef, useState } from 'react';
import { requestJsonGuarded } from './unavailableFeatures.js';
import { Activity, Download, FlaskConical, Loader2, Pause, Play, RotateCcw, Cpu } from 'lucide-react';

export interface DiseaseProfile {
  disease: string;
  gene: string;
  uniprotId: string;
  pdbId: string;
  mutation: string;
  mechanism: string;
  models: string[];
  compounds: Array<{ name: string; ic50Nm: number; mechanism: string }>;
  cellLab: {
    tissue: string;
    tumorGrowthRate: number;
    immuneKillRate: number;
    drugEfficacy: number;
    hypoxiaSensitivity: number;
    recommendedDrug: string;
  };
}

interface Props {
  activeSequence?: string;
  activePlddt?: number;
  activeModelName?: string;
  onLoadPdb?: (pdbId: string, uniprotId?: string) => void;
  onSendToChat?: (prompt: string) => void;
}

/** Deterministic PRNG for reproducible Protein Universe Atlas scatter clusters */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATLAS_CLUSTERS = [
  { id: 'A', label: 'Kinase Catalytic Fold', family: 'EGFR / Src', plddt: 0.91, known: 0.94, x: 46, y: 38, pdb: '1M17', uniprot: 'P00533' },
  { id: 'B', label: 'GTPase Switch-II', family: 'KRAS G12C', plddt: 0.89, known: 0.88, x: 38, y: 44, pdb: '4OBE', uniprot: 'P01116' },
  { id: 'C', label: 'Globular Hydrolase', family: 'T4 Lysozyme', plddt: 0.93, known: 0.96, x: 52, y: 50, pdb: '2LZM', uniprot: 'P00720' },
  { id: 'D', label: 'Beta-Propeller Complex', family: 'WD40 / p53', plddt: 0.86, known: 0.72, x: 55, y: 63, pdb: '1TUP', uniprot: 'P04637' },
  { id: 'E', label: 'Transmembrane Barrel', family: 'Porin / Channel', plddt: 0.84, known: 0.65, x: 51, y: 45, pdb: '1BNA', uniprot: 'P68871' },
  { id: 'F', label: 'Dark-Matter Metagenomic', family: 'ESMAtlas Novel', plddt: 0.78, known: 0.34, x: 74, y: 20, pdb: '1EHZ', uniprot: 'P56817' },
];

interface CellAgent {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  kind: 'tumor' | 'immune' | 'healthy' | 'apoptotic';
  energy: number;
}

export const ScienceAtlasReportAndCellLab: React.FC<Props> = ({
  activeSequence = 'GSGMDKKSIGLAAKVGQRLVDQIEKLG',
  activePlddt = 89.4,
  activeModelName = 'Chai-1 + Meta ESM-2 + AlphaFold 2',
  onLoadPdb,
  onSendToChat,
}) => {
  const [subMode, setSubMode] = useState<'report' | 'celllab'>('report');
  const [selectedCluster, setSelectedCluster] = useState(ATLAS_CLUSTERS[0]);

  // Disease -> Protein -> Cell Lab state
  const [diseaseInput, setDiseaseInput] = useState('Non-Small Cell Lung Cancer EGFR');
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState('');
  const [profile, setProfile] = useState<DiseaseProfile | null>(null);
  const [drugDose, setDrugDose] = useState(65);
  const [immuneBoost, setImmuneBoost] = useState(55);
  const [cellRunning, setCellRunning] = useState(true);
  const [cellStats, setCellStats] = useState({ tick: 0, tumor: 42, immune: 18, healthy: 36, apoptotic: 4 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cellsRef = useRef<CellAgent[]>([]);
  const tickRef = useRef(0);

  // Atlas background points
  const atlasPoints = useMemo(() => {
    const rand = mulberry32(20261124);
    const pts: Array<{ x: number; y: number; color: string; r: number }> = [];
    for (let i = 0; i < 420; i++) {
      const angle = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.7) * 44;
      const x = 50 + Math.cos(angle) * dist * 1.05;
      const y = 50 + Math.sin(angle) * dist * 0.92;
      const known = Math.max(0.15, Math.min(1, 1 - dist / 46 + (rand() - 0.5) * 0.25));
      const color =
        known > 0.75 ? '#84cc16' : known > 0.55 ? '#22c55e' : known > 0.38 ? '#0ea5e9' : '#6366f1';
      pts.push({ x, y, color, r: 0.7 + rand() * 1.1 });
    }
    return pts;
  }, []);

  const runDiseaseSimulation = async (queryOverride?: string) => {
    const q = (queryOverride ?? diseaseInput).trim();
    if (!q) return;
    if (queryOverride) setDiseaseInput(queryOverride);
    setSimLoading(true);
    setSimError('');
    try {
      const out = await requestJsonGuarded('/api/science/disease/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disease: q }),
      });
      if (!out.ok) {
        setSimError(out.reason);
        return;
      }
      const data = out.data as { ok?: boolean; profile?: DiseaseProfile };
      if (data.ok && data.profile) {
        setProfile(data.profile);
        setDrugDose(Math.round(data.profile.cellLab.drugEfficacy * 100));
        setImmuneBoost(Math.round(data.profile.cellLab.immuneKillRate * 100));
        resetCellSimulation();
      }
    } finally {
      setSimLoading(false);
    }
  };

  useEffect(() => {
    void runDiseaseSimulation('Non-Small Cell Lung Cancer EGFR');
  }, []);

  const resetCellSimulation = () => {
    tickRef.current = 0;
    const rand = mulberry32(Date.now() & 0xffff);
    const list: CellAgent[] = [];
    for (let i = 0; i < 42; i++) {
      const a = rand() * Math.PI * 2;
      const d = rand() * 48;
      list.push({ x: 185 + Math.cos(a) * d, y: 112 + Math.sin(a) * d, vx: (rand() - 0.5) * 0.6, vy: (rand() - 0.5) * 0.6, r: 5.5, kind: 'tumor', energy: 100 });
    }
    for (let i = 0; i < 20; i++) {
      const a = rand() * Math.PI * 2;
      const d = 68 + rand() * 40;
      list.push({ x: 185 + Math.cos(a) * d, y: 112 + Math.sin(a) * d, vx: (rand() - 0.5) * 1.1, vy: (rand() - 0.5) * 1.1, r: 4.2, kind: 'immune', energy: 100 });
    }
    for (let i = 0; i < 34; i++) {
      list.push({ x: 18 + rand() * 334, y: 18 + rand() * 190, vx: (rand() - 0.5) * 0.25, vy: (rand() - 0.5) * 0.25, r: 4.8, kind: 'healthy', energy: 100 });
    }
    cellsRef.current = list;
  };

  // PhysiCell-inspired 2D multicellular physics & drug diffusion loop
  useEffect(() => {
    if (subMode !== 'celllab') return;
    if (cellsRef.current.length === 0) resetCellSimulation();
    let raf = 0;
    const step = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const W = canvas.width;
        const H = canvas.height;
        const cells = cellsRef.current;

        if (cellRunning) {
          tickRef.current += 1;
          const drugRate = (drugDose / 100) * 0.35;
          const killRate = (immuneBoost / 100) * 0.65;
          const growthRate = (profile?.cellLab.tumorGrowthRate ?? 0.6) * 0.008;

          for (let i = 0; i < cells.length; i++) {
            const c = cells[i];
            if (c.kind === 'immune') {
              // Chemotaxis toward nearest tumor cell
              let nearest: CellAgent | null = null;
              let bestD = 1e9;
              for (const t of cells) {
                if (t.kind !== 'tumor') continue;
                const d = Math.hypot(t.x - c.x, t.y - c.y);
                if (d < bestD) {
                  bestD = d;
                  nearest = t;
                }
              }
              if (nearest && bestD > 1) {
                c.vx += ((nearest.x - c.x) / bestD) * 0.09;
                c.vy += ((nearest.y - c.y) / bestD) * 0.09;
                if (bestD < c.r + nearest.r + 3) {
                  nearest.energy -= 1.8 * killRate;
                }
              }
            }
            if (c.kind === 'tumor') {
              c.energy -= drugRate * 0.48;
              if (c.energy <= 0) {
                c.kind = 'apoptotic';
                c.r = 3.2;
              } else if (cells.length < 155 && Math.random() < growthRate * (1 - drugDose / 125)) {
                cells.push({
                  x: c.x + (Math.random() - 0.5) * 9,
                  y: c.y + (Math.random() - 0.5) * 9,
                  vx: (Math.random() - 0.5) * 0.5,
                  vy: (Math.random() - 0.5) * 0.5,
                  r: 5.2,
                  kind: 'tumor',
                  energy: 95,
                });
              }
            }
            c.vx *= 0.94;
            c.vy *= 0.94;
            c.x = Math.max(8, Math.min(W - 8, c.x + c.vx));
            c.y = Math.max(8, Math.min(H - 8, c.y + c.vy));
          }

          if (tickRef.current % 12 === 0) {
            setCellStats({
              tick: tickRef.current,
              tumor: cells.filter((x) => x.kind === 'tumor').length,
              immune: cells.filter((x) => x.kind === 'immune').length,
              healthy: cells.filter((x) => x.kind === 'healthy').length,
              apoptotic: cells.filter((x) => x.kind === 'apoptotic').length,
            });
          }
        }

        // Render microenvironment diffusion field + cells
        ctx.fillStyle = '#090d11';
        ctx.fillRect(0, 0, W, H);

        // Oxygen & drug diffusion radial aura
        const grad = ctx.createRadialGradient(W / 2, H / 2, 18, W / 2, H / 2, 165);
        grad.addColorStop(0, `rgba(217, 107, 82, ${0.14 * (1 - drugDose / 140)})`);
        grad.addColorStop(0.55, `rgba(20, 184, 166, ${0.06 + (drugDose / 100) * 0.14})`);
        grad.addColorStop(1, 'rgba(9, 13, 17, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        for (const c of cells) {
          ctx.beginPath();
          ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
          ctx.fillStyle =
            c.kind === 'tumor'
              ? '#e86850'
              : c.kind === 'immune'
                ? '#38bdf8'
                : c.kind === 'healthy'
                  ? '#2dd4bf'
                  : '#52525b';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.22)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [subMode, cellRunning, drugDose, immuneBoost, profile]);

  const exportReportHtml = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Aegis Science Report — ${profile?.disease || 'Protein Structure'}</title><style>body{font-family:system-ui,sans-serif;max-width:960px;margin:32px auto;color:#18181b;line-height:1.55}h1{font-size:24px;margin-bottom:4px}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border-bottom:1px solid #e4e4e7;padding:8px;text-align:left;font-size:13px}.bar{height:10px;border-radius:6px;background:linear-gradient(90deg,#ef4444,#9ca3af,#14b8a6)}</style></head><body><h1>Aegis Science — Structural &amp; Cellular Report</h1><p><strong>Models:</strong> ${activeModelName} · <strong>Mean pLDDT:</strong> ${activePlddt}</p><div class="bar"></div><h2>Disease &amp; Target Mechanism</h2><p><strong>${profile?.disease || selectedCluster.label}</strong> (${profile?.gene || selectedCluster.family}, UniProt ${profile?.uniprotId || selectedCluster.uniprot}, PDB ${profile?.pdbId || selectedCluster.pdb})</p><p>${profile?.mechanism || ''}</p><h2>Candidate Compounds</h2><table><thead><tr><th>Compound</th><th>IC50 (nM)</th><th>Mechanism</th></tr></thead><tbody>${(profile?.compounds || []).map((c) => `<tr><td>${c.name}</td><td>${c.ic50Nm}</td><td>${c.mechanism}</td></tr>`).join('')}</tbody></table></body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `aegis-science-report-${(profile?.gene || 'protein').toLowerCase()}.html`;
    a.click();
  };

  return (
    <div className="space-y-3">
      {/* Mode switcher: Publication Report & ESM Atlas vs PhysiCell Disease->Cell Lab */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-[#0d0d10] border border-white/[0.08] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubMode('report')}
            className={`px-2.5 py-1 rounded-md transition ${subMode === 'report' ? 'bg-white/[0.1] text-[#ededef] font-medium' : 'text-[#8c8c96] hover:text-[#ededef]'}`}
          >
            ESM Atlas &amp; Report
          </button>
          <button
            type="button"
            onClick={() => setSubMode('celllab')}
            className={`px-2.5 py-1 rounded-md transition ${subMode === 'celllab' ? 'bg-[#d96b52]/20 text-[#f09b87] font-medium' : 'text-[#8c8c96] hover:text-[#ededef]'}`}
          >
            Disease → Cell Lab (PhysiCell)
          </button>
        </div>
        <button
          type="button"
          onClick={exportReportHtml}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] text-[#d4d4dc]"
          title="Export publication HTML report"
        >
          <Download className="w-3 h-3" />
          <span>Report</span>
        </button>
      </div>

      {subMode === 'report' && (
        <div className="space-y-3">
          {/* Native Aegis-Themed ESM Atlas & Structural Confidence Report Card */}
          <div className="rounded-xl bg-[var(--ages-surface)] text-[var(--ages-ink)] border border-[var(--ages-hairline)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ages-hairline)] pb-2">
              <div>
                <div className="text-[13px] font-semibold tracking-tight text-[var(--ages-ink)]">
                  Protein Language Modeling &amp; Structural Universe
                </div>
                <div className="text-[10.5px] text-[var(--ages-secondary)]">
                  Click any dot (A–F) to project its 3D protein structure above — green/teal means high AI confidence.
                </div>
              </div>
              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30 shrink-0">
                pLDDT {activePlddt}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Left: Protein Universe Atlas Scatter Map */}
              <div className="space-y-1.5">
                <div className="rounded-lg border border-[var(--ages-hairline)] bg-[var(--ages-chrome)] p-1.5">
                  <svg viewBox="0 0 100 92" className="w-full h-[150px]">
                    {atlasPoints.map((pt, i) => (
                      <circle key={i} cx={pt.x} cy={pt.y} r={pt.r} fill={pt.color} opacity={0.78} />
                    ))}
                    {ATLAS_CLUSTERS.map((cl) => (
                      <g
                        key={cl.id}
                        className="cursor-pointer"
                        onClick={() => {
                          setSelectedCluster(cl);
                          onLoadPdb?.(cl.pdb, cl.uniprot);
                        }}
                      >
                        <circle
                          cx={cl.x}
                          cy={cl.y}
                          r={selectedCluster.id === cl.id ? 4.6 : 3.5}
                          fill={selectedCluster.id === cl.id ? '#d96b52' : '#ea580c'}
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                        <text x={cl.x} y={cl.y + 1.3} textAnchor="middle" fill="#ffffff" fontSize="3.8" fontWeight="700">
                          {cl.id}
                        </text>
                      </g>
                    ))}
                  </svg>
                </div>
                <div className="space-y-0.5">
                  <div className="flex justify-between font-mono text-[8.5px] text-[var(--ages-muted)] uppercase">
                    <span>Known (1.0)</span>
                    <span>Unknown (&lt;0.5)</span>
                  </div>
                  <div className="h-1.5 rounded-full" style={{ background: 'linear-gradient(90deg, #bef264, #22c55e, #0284c7, #6366f1)' }} />
                </div>
              </div>

              {/* Right: 6-Panel A–F Structural Confidence Gallery */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {ATLAS_CLUSTERS.map((cl) => (
                    <button
                      key={cl.id}
                      type="button"
                      onClick={() => {
                        setSelectedCluster(cl);
                        onLoadPdb?.(cl.pdb, cl.uniprot);
                      }}
                      className={`rounded-lg border p-1.5 text-left transition ${
                        selectedCluster.id === cl.id
                          ? 'border-[var(--ages-accent)] bg-[var(--ages-accent-tint)] shadow-sm'
                          : 'border-[var(--ages-hairline)] bg-[var(--ages-rail)] hover:bg-[var(--ages-raised)]'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono text-[9px] text-[var(--ages-muted)]">
                        <span className="font-bold text-[var(--ages-ink)]">{cl.id}</span>
                        <span className="text-teal-400">{cl.pdb}</span>
                      </div>
                      <svg viewBox="0 0 48 34" className="w-full h-9 my-0.5">
                        <path
                          d={
                            cl.id === 'E'
                              ? 'M24,5 A12,12 0 1,1 23.9,5 M14,17 L34,17 M24,7 L24,27'
                              : cl.id === 'B'
                                ? 'M6,24 C14,8 22,28 30,10 C35,18 40,24 44,14'
                                : 'M8,26 C12,6 22,6 24,18 C26,28 36,28 40,10'
                          }
                          fill="none"
                          stroke="#2dd4bf"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />
                        <path d="M12,12 Q24,24 36,12" fill="none" stroke="#99f6e4" strokeWidth="1.2" opacity="0.65" />
                      </svg>
                      <div className="text-[9px] font-medium text-[var(--ages-secondary)] truncate">{cl.family}</div>
                    </button>
                  ))}
                </div>
                <div className="space-y-0.5">
                  <div className="flex justify-between font-mono text-[8.5px] text-[var(--ages-muted)] uppercase">
                    <span>Confidence 0.5</span>
                    <span>0.9</span>
                  </div>
                  <div className="h-1.5 rounded-full" style={{ background: 'linear-gradient(90deg, #ef4444, #9ca3af, #14b8a6)' }} />
                </div>
              </div>
            </div>

            {/* Sequence -> Transformer Representation -> Structure Projection Pipeline Strip */}
            <div className="rounded-lg border border-[var(--ages-hairline)] bg-[var(--ages-rail)] p-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-[var(--ages-secondary)] border border-[var(--ages-hairline)]">INPUT</span>
                <span className="font-mono text-[var(--ages-ink)] truncate max-w-[140px]">{activeSequence.slice(0, 20)}…</span>
                <span className="text-[var(--ages-muted)]">→</span>
                <span className="font-mono text-teal-400 font-medium">ESM-2 SSL</span>
                <span className="text-[var(--ages-muted)]">→</span>
                <span className="font-semibold text-[var(--ages-ink)] truncate">{selectedCluster.label}</span>
              </div>
              <button
                type="button"
                onClick={() => onLoadPdb?.(selectedCluster.pdb, selectedCluster.uniprot)}
                className="px-2.5 py-1 rounded-md bg-[var(--ages-accent)] hover:bg-[var(--ages-accent-hover)] text-white font-mono text-[10px] shrink-0"
              >
                Project 3D →
              </button>
            </div>
          </div>
        </div>
      )}

      {subMode === 'celllab' && (
        <div className="space-y-3">
          {/* Disease -> Protein -> Cell Lab Input */}
          <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#ededef]">
                <FlaskConical className="w-3.5 h-3.5 text-[#d96b52]" />
                <span>Disease → Protein Reaction → Cell Lab (PhysiCell)</span>
              </div>
              <span className="font-mono text-[9.5px] text-teal-400">Multicellular Physics</span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runDiseaseSimulation();
              }}
              className="flex gap-1.5"
            >
              <input
                value={diseaseInput}
                onChange={(e) => setDiseaseInput(e.target.value)}
                placeholder="Enter disease (e.g. Lung Cancer EGFR, KRAS G12C, Sickle Cell, Alzheimer's, TP53)..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] text-xs text-[#ededef] focus:outline-none focus:border-[#d96b52]/50"
              />
              <button
                type="submit"
                disabled={simLoading}
                className="px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
              >
                {simLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Cpu className="w-3 h-3" />}
                <span>Simulate</span>
              </button>
            </form>

            {simError && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 text-[10.5px] text-amber-200 leading-snug">
                {simError}
              </div>
            )}

            <div className="flex flex-wrap gap-1">
              {['Lung Cancer EGFR', 'KRAS G12C', 'Sickle Cell', "Alzheimer's", 'TP53 Breast'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => void runDiseaseSimulation(d)}
                  className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[10px] text-[#c4c4ce]"
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          {profile && (
            <>
              {/* Protein Structural Reaction Card */}
              <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#ededef]">{profile.disease}</div>
                    <div className="font-mono text-[10px] text-[#d96b52] mt-0.5">
                      {profile.gene} · UniProt {profile.uniprotId} · PDB {profile.pdbId} · {profile.mutation}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onLoadPdb?.(profile.pdbId, profile.uniprotId)}
                    className="px-2 py-1 rounded-lg bg-[#d96b52]/15 hover:bg-[#d96b52]/25 border border-[#d96b52]/35 text-[#f09b87] font-mono text-[10px] shrink-0"
                  >
                    Load 3D {profile.pdbId}
                  </button>
                </div>
                <p className="text-[11px] text-[#9898a1] leading-relaxed">{profile.mechanism}</p>
                <div className="rounded-lg bg-[#0d0d10] border border-white/[0.06] overflow-hidden">
                  <table className="w-full text-[10.5px]">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[#64646d] font-mono">
                        <th className="px-2 py-1 text-left">Compound</th>
                        <th className="px-2 py-1 text-right">IC50 (nM)</th>
                        <th className="px-2 py-1 text-left">Mechanism</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04] text-[#d4d4dc]">
                      {profile.compounds.map((c) => (
                        <tr key={c.name}>
                          <td className="px-2 py-1 font-medium text-[#ededef]">{c.name}</td>
                          <td className="px-2 py-1 text-right font-mono text-teal-400">{c.ic50Nm}</td>
                          <td className="px-2 py-1 text-[#8c8c96]">{c.mechanism}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Interactive PhysiCell Multicellular Canvas */}
              <div className="rounded-xl bg-[#141418] border border-white/[0.08] p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#ededef] inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-teal-400" />
                      <span>Cell Lab: {profile.cellLab.tissue}</span>
                    </div>
                    <div className="font-mono text-[9.5px] text-[#64646d]">
                      Active therapy: {profile.cellLab.recommendedDrug}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setCellRunning((v) => !v)}
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
                      title={cellRunning ? 'Pause simulation' : 'Play simulation'}
                    >
                      {cellRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={resetCellSimulation}
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
                      title="Reset cells"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <canvas
                  ref={canvasRef}
                  width={370}
                  height={224}
                  className="w-full h-[210px] rounded-lg border border-white/[0.08] bg-[#090d11]"
                />

                <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px]">
                  <div className="rounded bg-[#0d0d10] px-2 py-1 text-center"><span className="text-[#e86850] block font-bold">{cellStats.tumor}</span><span className="text-[#64646d]">Diseased</span></div>
                  <div className="rounded bg-[#0d0d10] px-2 py-1 text-center"><span className="text-sky-400 block font-bold">{cellStats.immune}</span><span className="text-[#64646d]">Immune</span></div>
                  <div className="rounded bg-[#0d0d10] px-2 py-1 text-center"><span className="text-teal-400 block font-bold">{cellStats.healthy}</span><span className="text-[#64646d]">Healthy</span></div>
                  <div className="rounded bg-[#0d0d10] px-2 py-1 text-center"><span className="text-zinc-400 block font-bold">{cellStats.apoptotic}</span><span className="text-[#64646d]">Cleared</span></div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[10.5px]">
                  <label className="space-y-1">
                    <div className="flex justify-between text-[#8c8c96]"><span>Drug Dosage</span><span className="font-mono text-[#ededef]">{drugDose}%</span></div>
                    <input type="range" min={0} max={100} value={drugDose} onChange={(e) => setDrugDose(Number(e.target.value))} className="w-full accent-[#d96b52]" />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[#8c8c96]"><span>Immune Response</span><span className="font-mono text-[#ededef]">{immuneBoost}%</span></div>
                    <input type="range" min={0} max={100} value={immuneBoost} onChange={(e) => setImmuneBoost(Number(e.target.value))} className="w-full accent-sky-400" />
                  </label>
                </div>

                {onSendToChat && (
                  <button
                    type="button"
                    onClick={() =>
                      onSendToChat(
                        `Run a comprehensive structural and cellular report for ${profile.disease} targeting ${profile.gene} (${profile.uniprotId} / PDB ${profile.pdbId}, mutation: ${profile.mutation}). Compare ${profile.compounds.map((c) => `${c.name} (IC50 ${c.ic50Nm} nM)`).join(', ')} and design a PhysiCell microenvironment protocol.`,
                      )
                    }
                    className="w-full py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-[#ededef] text-[11px] font-medium transition"
                  >
                    Generate Full AI Report in Session →
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
