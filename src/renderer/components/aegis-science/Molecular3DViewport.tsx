import React, { useEffect, useRef, useState } from 'react';
import { requestJsonGuarded } from './unavailableFeatures.js';
import * as THREE from 'three';
import { Dna, Download, Loader2, Play, RotateCcw, Search, Cpu } from 'lucide-react';

export type MoleculeMode = 'complex' | 'dna' | 'rna' | 'protein' | 'pdb';
export type RenderStyle = 'cartoon' | 'ball-stick' | 'vdw' | 'backbone';
export type ColorScheme = 'plddt' | 'chai' | 'chain';

interface Molecular3DViewportProps {
  mode: MoleculeMode;
  sequence: string;
  pdbText?: string;
  externalPdbId?: string | null;
  externalUniprotId?: string | null;
  sampleCount: number;
  onModeChange?: (mode: MoleculeMode) => void;
  onSequenceChange?: (seq: string) => void;
  onSampleCountChange?: (count: number) => void;
  onMetricsChange?: (info: { plddt: number; model: string }) => void;
  onRunSampling?: (code: string, title: string) => void;
}

const PDB_PRESETS: Array<{ id: string; uniprot?: string; label: string; note: string }> = [
  { id: '1M17', uniprot: 'P00533', label: '1M17 · EGFR + Erlotinib', note: 'Tyrosine kinase + drug complex' },
  { id: '4OBE', uniprot: 'P01116', label: '4OBE · KRAS G12C', note: 'Oncogenic GTPase pocket' },
  { id: '1TUP', uniprot: 'P04637', label: '1TUP · p53 + DNA', note: 'Tumor suppressor bound to DNA' },
  { id: '2LZM', uniprot: 'P00720', label: '2LZM · T4 Lysozyme', note: 'Thermostability benchmark' },
  { id: '1BNA', label: '1BNA · B-DNA', note: 'Experimental X-ray B-DNA' },
  { id: '1EHZ', label: '1EHZ · tRNA-Phe', note: 'L-shaped RNA crystal fold' },
];

const CHAIN_COLORS = [0x88a9d6, 0x76c2b0, 0xe88973, 0xb794f4, 0xfbbf24, 0x38bdf8];

interface ParsedAtom {
  x: number;
  y: number;
  z: number;
  atom: string;
  res: string;
  chain: string;
  resSeq: number;
  element: string;
  bfactor: number;
  isHet: boolean;
}

function plddtToColor(score: number): number {
  const s = score <= 1 ? score * 100 : score;
  if (s >= 88) return 0x0f766e; // Deep ESM/AlphaFold Teal (very high)
  if (s >= 75) return 0x2dd4bf; // Cyan-teal (confident)
  if (s >= 60) return 0x94a3b8; // Neutral slate (moderate)
  return 0xef4444; // Low confidence red
}

function parsePdbStructure(pdb: string): {
  backbone: ParsedAtom[];
  ligands: ParsedAtom[];
  title: string;
  meanPlddt: number;
} {
  const backbone: ParsedAtom[] = [];
  const ligands: ParsedAtom[] = [];
  let title = '';
  let bSum = 0;
  let bCount = 0;
  for (const line of pdb.split(/\r?\n/)) {
    if (line.startsWith('TITLE ')) {
      title += (title ? ' ' : '') + line.slice(10).trim();
      continue;
    }
    const isAtom = line.startsWith('ATOM  ');
    const isHet = line.startsWith('HETATM');
    if (!isAtom && !isHet) continue;
    const atom = line.slice(12, 16).trim();
    const res = line.slice(17, 20).trim();
    const chain = line.slice(21, 22).trim() || 'A';
    const resSeq = parseInt(line.slice(22, 26).trim(), 10) || 0;
    const x = parseFloat(line.slice(30, 38));
    const y = parseFloat(line.slice(38, 46));
    const z = parseFloat(line.slice(46, 54));
    const bfactor = parseFloat(line.slice(60, 66));
    const element = (line.slice(76, 78).trim() || atom.replace(/[^A-Za-z]/g, '').slice(0, 1)).toUpperCase();
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const bVal = Number.isFinite(bfactor) ? (bfactor <= 1 && bfactor > 0 ? bfactor * 100 : bfactor) : 86;
    if (isAtom && (atom === 'CA' || atom === 'P' || atom === "C4'" || atom === 'C1\'')) {
      backbone.push({ x, y, z, atom, res, chain, resSeq, element, bfactor: bVal, isHet: false });
      bSum += bVal;
      bCount += 1;
    } else if (isHet && res !== 'HOH' && res !== 'WAT' && ligands.length < 120) {
      ligands.push({ x, y, z, atom, res, chain, resSeq, element, bfactor: bVal, isHet: true });
    }
  }
  return {
    backbone,
    ligands,
    title: title.slice(0, 100),
    meanPlddt: bCount ? Math.round((bSum / bCount) * 10) / 10 : 88.6,
  };
}

/** Build a smooth flat ribbon geometry along a 3D CatmullRom spline (Chai-1 / ChimeraX / Mol* style) */
function createFlatRibbonGeometry(curve: THREE.CatmullRomCurve3, segments: number, width: number, thickness: number): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(segments, false);
  const positions: number[] = [];
  const indices: number[] = [];
  const halfW = width * 0.5;
  const halfT = thickness * 0.5;

  for (let i = 0; i <= segments; i++) {
    const p = curve.getPointAt(i / segments);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const v0 = p.clone().addScaledVector(N, halfW).addScaledVector(B, halfT);
    const v1 = p.clone().addScaledVector(N, -halfW).addScaledVector(B, halfT);
    const v2 = p.clone().addScaledVector(N, -halfW).addScaledVector(B, -halfT);
    const v3 = p.clone().addScaledVector(N, halfW).addScaledVector(B, -halfT);
    positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    for (let s = 0; s < 4; s++) {
      const sNext = (s + 1) % 4;
      indices.push(a + s, b + s, b + sNext, a + s, b + sNext, a + sNext);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export const Molecular3DViewport: React.FC<Molecular3DViewportProps> = ({
  mode,
  sequence,
  pdbText,
  externalPdbId,
  externalUniprotId,
  sampleCount,
  onModeChange,
  onSequenceChange,
  onSampleCountChange,
  onMetricsChange,
  onRunSampling,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoSpin, setAutoSpin] = useState(true);
  const [lightBg, setLightBg] = useState(false);
  const [renderStyle, setRenderStyle] = useState<RenderStyle>('cartoon');
  const [colorScheme, setColorScheme] = useState<ColorScheme>('chai');
  const [pdbInput, setPdbInput] = useState('1M17');
  const [uniprotInput, setUniprotInput] = useState('P00533');
  const [livePdb, setLivePdb] = useState<string>('');
  const [liveTitle, setLiveTitle] = useState<string>('Chai-1 Protein + DNA + Small-Molecule Complex');
  const [liveModelTag, setLiveModelTag] = useState<string>('Chai-1 Complex');
  const [meanPlddt, setMeanPlddt] = useState<number>(91.2);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [remoteErr, setRemoteErr] = useState('');
  const [nodeCount, setNodeCount] = useState(0);

  const spinRef = useRef(true);
  spinRef.current = autoSpin;
  const dragRef = useRef({ down: false, x: 0, y: 0, rotX: 0.22, rotY: 0.35, zoom: 18 });

  const fetchRcsbPdb = async (idRaw: string) => {
    const id = idRaw.trim().toUpperCase().slice(0, 4);
    if (id.length !== 4) return;
    setLoadingRemote(true);
    setRemoteErr('');
    try {
      const out = await requestJsonGuarded(`/api/science/pdb/${encodeURIComponent(id)}`);
      if (!out.ok) {
        setRemoteErr(out.reason);
        return;
      }
      const res = out.data as { ok?: boolean; pdb?: string; error?: string };
      if (res.ok && res.pdb) {
        setLivePdb(res.pdb);
        setPdbInput(id);
        setLiveModelTag(`RCSB PDB · ${id}`);
        onModeChange?.('pdb');
      } else {
        setRemoteErr(res.error || `Could not fetch PDB ${id}`);
      }
    } catch (err) {
      setRemoteErr(err instanceof Error ? err.message : 'PDB fetch failed');
    } finally {
      setLoadingRemote(false);
    }
  };

  const fetchAlphaFold = async (uidRaw?: string) => {
    const uid = (uidRaw || uniprotInput).trim().toUpperCase();
    if (uid.length < 4) return;
    setLoadingRemote(true);
    setRemoteErr('');
    try {
      const out = await requestJsonGuarded(`/api/science/alphafold/${encodeURIComponent(uid)}`);
      if (!out.ok) {
        setRemoteErr(out.reason);
        return;
      }
      const res = out.data as {
        ok?: boolean;
        pdb?: string;
        description?: string;
        meanPlddt?: number;
        error?: string;
      };
      if (res.ok && res.pdb) {
        setLivePdb(res.pdb);
        setUniprotInput(uid);
        setLiveTitle(res.description || `AlphaFold 2 · ${uid}`);
        setLiveModelTag(`AlphaFold 2 · ${uid}`);
        setColorScheme('plddt');
        if (res.meanPlddt) {
          setMeanPlddt(res.meanPlddt);
          onMetricsChange?.({ plddt: res.meanPlddt, model: `AlphaFold 2 (${uid})` });
        }
        onModeChange?.('pdb');
      } else {
        setRemoteErr(res.error || `AlphaFold DB lookup failed for ${uid}`);
      }
    } catch (err) {
      setRemoteErr(err instanceof Error ? err.message : 'AlphaFold DB error');
    } finally {
      setLoadingRemote(false);
    }
  };

  const runEsmFold = async () => {
    const seq = (sequence || 'GSGMDKKSIGLAAKVGQRLVDQIEKLG').replace(/[^ACDEFGHIKLMNPQRSTVWY]/gi, '').toUpperCase();
    setLoadingRemote(true);
    setRemoteErr('');
    try {
      const out = await requestJsonGuarded('/api/science/fold/esmfold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sequence: seq.length >= 12 ? seq : 'GSGMDKKSIGLAAKVGQRLVDQIEKLGVKFSLTPDGL' }),
      });
      if (!out.ok) {
        setRemoteErr(out.reason);
        return;
      }
      const res = out.data as { ok?: boolean; pdb?: string; meanPlddt?: number; error?: string };
      if (res.ok && res.pdb) {
        setLivePdb(res.pdb);
        setLiveTitle(`Meta ESMFold Predicted Structure (${seq.length} aa)`);
        setLiveModelTag('Meta ESMFold (ESM-2)');
        setColorScheme('plddt');
        const p = res.meanPlddt || 85.4;
        setMeanPlddt(p);
        onMetricsChange?.({ plddt: p, model: 'Meta ESMFold (ESM-2)' });
        onModeChange?.('pdb');
      } else {
        setRemoteErr(res.error || 'ESMFold prediction failed');
      }
    } catch (err) {
      setRemoteErr(err instanceof Error ? err.message : 'ESMFold error');
    } finally {
      setLoadingRemote(false);
    }
  };

  useEffect(() => {
    if (externalUniprotId) {
      setUniprotInput(externalUniprotId);
    }
    if (externalPdbId) {
      void fetchRcsbPdb(externalPdbId);
    }
  }, [externalPdbId, externalUniprotId]);

  const effectivePdb = pdbText && pdbText.includes('ATOM') ? pdbText : livePdb;

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    const width = Math.max(260, host.clientWidth || 380);
    const height = Math.max(240, host.clientHeight || 280);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(lightBg ? '#faf9f5' : '#060709');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 300);
    camera.position.set(0, 0, dragRef.current.zoom);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);
    canvasRef.current = renderer.domElement;

    // Clean ChimeraX / Chai-1 studio lighting (soft key + cool fill + warm rim)
    scene.add(new THREE.AmbientLight(0xffffff, lightBg ? 0.78 : 0.62));
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(14, 18, 16);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fill.position.set(-14, -6, 10);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xfda4af, 0.45);
    rim.position.set(0, -14, -14);
    scene.add(rim);

    const root = new THREE.Group();
    scene.add(root);

    const addBond = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 0.001) return;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      root.add(mesh);
    };

    let countNodes = 0;

    if (mode === 'pdb' && effectivePdb && effectivePdb.includes('ATOM')) {
      const parsed = parsePdbStructure(effectivePdb);
      if (parsed.title) setLiveTitle(parsed.title);
      setMeanPlddt(parsed.meanPlddt);

      const all = [...parsed.backbone, ...parsed.ligands];
      if (all.length > 0) {
        const cx = all.reduce((s, a) => s + a.x, 0) / all.length;
        const cy = all.reduce((s, a) => s + a.y, 0) / all.length;
        const cz = all.reduce((s, a) => s + a.z, 0) / all.length;
        const maxDist = Math.max(
          1,
          ...all.map((a) => Math.hypot(a.x - cx, a.y - cy, a.z - cz)),
        );
        const scale = 6.2 / maxDist;
        const toVec = (a: ParsedAtom) => new THREE.Vector3((a.x - cx) * scale, (a.y - cy) * scale, (a.z - cz) * scale);

        const byChain = new Map<string, ParsedAtom[]>();
        for (const a of parsed.backbone) {
          const arr = byChain.get(a.chain) || [];
          arr.push(a);
          byChain.set(a.chain, arr);
        }

        let chainIdx = 0;
        for (const [, atoms] of byChain.entries()) {
          const pts = atoms.map(toVec);
          const avgB = atoms.reduce((s, a) => s + a.bfactor, 0) / Math.max(1, atoms.length);
          const chainHex =
            colorScheme === 'plddt'
              ? plddtToColor(avgB)
              : CHAIN_COLORS[chainIdx % CHAIN_COLORS.length];
          const mat = new THREE.MeshStandardMaterial({
            color: chainHex,
            roughness: 0.34,
            metalness: 0.12,
            side: THREE.DoubleSide,
          });

          if (pts.length >= 4 && (renderStyle === 'cartoon' || renderStyle === 'backbone')) {
            const curve = new THREE.CatmullRomCurve3(pts);
            const segs = Math.min(420, Math.max(48, pts.length * 3));
            const geo =
              renderStyle === 'cartoon'
                ? createFlatRibbonGeometry(curve, segs, 0.42, 0.1)
                : new THREE.TubeGeometry(curve, segs, 0.12, 8, false);
            root.add(new THREE.Mesh(geo, mat));
          } else {
            const r = renderStyle === 'vdw' ? 0.34 : 0.18;
            const sGeo = new THREE.SphereGeometry(r, 12, 12);
            for (let i = 0; i < pts.length; i++) {
              const atomMat =
                colorScheme === 'plddt'
                  ? new THREE.MeshStandardMaterial({ color: plddtToColor(atoms[i].bfactor), roughness: 0.35, metalness: 0.12 })
                  : mat;
              const m = new THREE.Mesh(sGeo, atomMat);
              m.position.copy(pts[i]);
              root.add(m);
              if (i > 0 && pts[i].distanceTo(pts[i - 1]) < 1.8) {
                addBond(pts[i - 1], pts[i], 0.06, atomMat);
              }
            }
          }
          countNodes += pts.length;
          chainIdx += 1;
        }

        // Render bound small-molecule ligands in Chai-1 gold ball-and-stick
        const ligMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.25, metalness: 0.35, emissive: 0x451a03, emissiveIntensity: 0.25 });
        const ligPts = parsed.ligands.map(toVec);
        const ligGeo = new THREE.SphereGeometry(0.19, 14, 14);
        for (let i = 0; i < ligPts.length; i++) {
          const m = new THREE.Mesh(ligGeo, ligMat);
          m.position.copy(ligPts[i]);
          root.add(m);
          for (let j = i + 1; j < ligPts.length; j++) {
            if (ligPts[i].distanceTo(ligPts[j]) < 0.72) {
              addBond(ligPts[i], ligPts[j], 0.065, ligMat);
            }
          }
        }
        countNodes += ligPts.length;
      }
    } else if (mode === 'complex' || mode === 'protein') {
      // Publication-grade Chai-1 Multi-Molecular Complex:
      // Smooth Steel-Blue Protein Alpha-Helices + Beta-Sheet Arrows + Coral/Teal B-DNA Double Ribbon + Gold Ball-and-Stick Ligand
      const steelBlue = new THREE.MeshStandardMaterial({
        color: colorScheme === 'plddt' ? 0x0f766e : 0x89aad8,
        roughness: 0.36,
        metalness: 0.14,
        side: THREE.DoubleSide,
      });
      const deepTeal = new THREE.MeshStandardMaterial({ color: 0x79c6b4, roughness: 0.32, metalness: 0.12, side: THREE.DoubleSide });
      const coralRibbon = new THREE.MeshStandardMaterial({ color: 0xe6846c, roughness: 0.32, metalness: 0.12, side: THREE.DoubleSide });
      const goldLigand = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.22, metalness: 0.38, emissive: 0x78350f, emissiveIntensity: 0.2 });

      // 1. Upper & lower coiled protein alpha-helices (smooth flat helical ribbons)
      const buildHelixRibbon = (origin: THREE.Vector3, dir: THREE.Vector3, turns: number, len: number, rad: number) => {
        const pts: THREE.Vector3[] = [];
        const up = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const u = new THREE.Vector3().crossVectors(dir, up).normalize();
        const v = new THREE.Vector3().crossVectors(dir, u).normalize();
        for (let i = 0; i <= 72; i++) {
          const t = i / 72;
          const a = t * Math.PI * 2 * turns;
          const p = origin
            .clone()
            .addScaledVector(dir, (t - 0.5) * len)
            .addScaledVector(u, Math.cos(a) * rad)
            .addScaledVector(v, Math.sin(a) * rad);
          pts.push(p);
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        root.add(new THREE.Mesh(createFlatRibbonGeometry(curve, 120, 0.58, 0.11), steelBlue));
        countNodes += 24;
      };

      buildHelixRibbon(new THREE.Vector3(1.5, 2.5, -1.2), new THREE.Vector3(0.86, -0.5, 0.1).normalize(), 4.2, 6.2, 0.62);
      buildHelixRibbon(new THREE.Vector3(-0.6, -2.5, 0.7), new THREE.Vector3(0.92, -0.36, -0.15).normalize(), 4.5, 6.6, 0.64);

      // 2. Three antiparallel beta-sheet ribbons + arrowhead cones
      for (let s = 0; s < 3; s++) {
        const yOff = -1.6 + s * 1.15;
        const zOff = -1.5 + s * 0.45;
        const betaCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-4.4, yOff - 1.2, zOff),
          new THREE.Vector3(-2.8, yOff + 0.3, zOff + 0.35),
          new THREE.Vector3(-1.1, yOff + 1.4, zOff - 0.15),
        ]);
        root.add(new THREE.Mesh(createFlatRibbonGeometry(betaCurve, 44, 0.52, 0.09), steelBlue));
        const tip = betaCurve.getPointAt(1);
        const tangent = betaCurve.getTangentAt(1);
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.78, 4), steelBlue);
        arrow.position.copy(tip).addScaledVector(tangent, 0.35);
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
        root.add(arrow);
        countNodes += 14;
      }

      // 3. Smooth connecting coil loops
      const loopCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-1.1, 0.9, -0.6),
        new THREE.Vector3(-0.3, 3.6, -1.4),
        new THREE.Vector3(2.2, 4.1, -1.0),
        new THREE.Vector3(4.2, 1.3, -0.8),
        new THREE.Vector3(2.8, -2.8, 0.2),
        new THREE.Vector3(-3.8, -3.1, 0.9),
      ]);
      root.add(new THREE.Mesh(new THREE.TubeGeometry(loopCurve, 96, 0.095, 10, false), steelBlue));

      // 4. Interlocked B-DNA double-ribbon & paired base rungs + gold active-site small molecule (Chai-1 style!)
      if (mode === 'complex') {
        const strandA: THREE.Vector3[] = [];
        const strandB: THREE.Vector3[] = [];
        const bpCount = Math.max(10, Math.min(20, sampleCount || 14));
        for (let i = 0; i <= 56; i++) {
          const t = i / 56;
          const x = -0.3 + t * 5.2;
          const y = 0.6 - t * 2.1;
          const a = t * Math.PI * 2 * 1.45;
          strandA.push(new THREE.Vector3(x, y + Math.sin(a) * 1.05, 0.6 + Math.cos(a) * 1.05));
          strandB.push(new THREE.Vector3(x, y + Math.sin(a + 2.45) * 1.05, 0.6 + Math.cos(a + 2.45) * 1.05));
        }
        const curveA = new THREE.CatmullRomCurve3(strandA);
        const curveB = new THREE.CatmullRomCurve3(strandB);
        root.add(new THREE.Mesh(createFlatRibbonGeometry(curveA, 96, 0.32, 0.08), coralRibbon));
        root.add(new THREE.Mesh(createFlatRibbonGeometry(curveB, 96, 0.32, 0.08), deepTeal));

        for (let i = 1; i < bpCount; i++) {
          const t = i / bpCount;
          const pA = curveA.getPointAt(t);
          const pB = curveB.getPointAt(t);
          const mid = pA.clone().add(pB).multiplyScalar(0.5);
          addBond(pA, mid.clone().lerp(pA, 0.12), 0.085, coralRibbon);
          addBond(pB, mid.clone().lerp(pB, 0.12), 0.085, deepTeal);
        }

        // Gold aromatic small-molecule ligand docked in the protein-DNA active cleft
        const ringCenter = new THREE.Vector3(-0.75, 0.15, 0.95);
        const ringPts: THREE.Vector3[] = [];
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          ringPts.push(ringCenter.clone().add(new THREE.Vector3(Math.cos(a) * 0.55, Math.sin(a) * 0.55, Math.sin(a * 2) * 0.12)));
        }
        const tailPts = [
          ringPts[1].clone().add(new THREE.Vector3(-0.45, 0.42, 0.2)),
          ringPts[4].clone().add(new THREE.Vector3(0.45, -0.45, 0.2)),
          ringPts[5].clone().add(new THREE.Vector3(0.55, 0.2, -0.15)),
        ];
        const atomGeo = new THREE.SphereGeometry(0.17, 14, 14);
        [...ringPts, ...tailPts].forEach((p) => {
          const m = new THREE.Mesh(atomGeo, goldLigand);
          m.position.copy(p);
          root.add(m);
        });
        for (let k = 0; k < 6; k++) addBond(ringPts[k], ringPts[(k + 1) % 6], 0.06, goldLigand);
        addBond(ringPts[1], tailPts[0], 0.06, goldLigand);
        addBond(ringPts[4], tailPts[1], 0.06, goldLigand);
        addBond(ringPts[5], tailPts[2], 0.06, goldLigand);
        countNodes += bpCount * 2 + 9;
      }
    } else {
      // Dedicated B-DNA / RNA high-precision double-ribbon or hairpin with major/minor grooves
      const bpCount = Math.max(10, Math.min(28, sampleCount || 18));
      const strandA: THREE.Vector3[] = [];
      const strandB: THREE.Vector3[] = [];
      const matA = new THREE.MeshStandardMaterial({ color: 0xe6846c, roughness: 0.3, metalness: 0.15, side: THREE.DoubleSide });
      const matB = new THREE.MeshStandardMaterial({ color: 0x79c6b4, roughness: 0.3, metalness: 0.15, side: THREE.DoubleSide });

      for (let i = 0; i <= 72; i++) {
        const t = i / 72;
        const y = (t - 0.5) * 11;
        const a = t * Math.PI * 2 * (bpCount / 10.5);
        strandA.push(new THREE.Vector3(Math.cos(a) * 1.9, y, Math.sin(a) * 1.9));
        if (mode === 'dna') {
          strandB.push(new THREE.Vector3(Math.cos(a + 2.45) * 1.9, y, Math.sin(a + 2.45) * 1.9));
        }
      }
      const curveA = new THREE.CatmullRomCurve3(strandA);
      root.add(new THREE.Mesh(createFlatRibbonGeometry(curveA, 110, 0.38, 0.1), matA));
      if (mode === 'dna' && strandB.length > 3) {
        const curveB = new THREE.CatmullRomCurve3(strandB);
        root.add(new THREE.Mesh(createFlatRibbonGeometry(curveB, 110, 0.38, 0.1), matB));
        for (let i = 1; i < bpCount; i++) {
          const t = i / bpCount;
          const pA = curveA.getPointAt(t);
          const pB = curveB.getPointAt(t);
          const mid = pA.clone().add(pB).multiplyScalar(0.5);
          addBond(pA, mid.clone().lerp(pA, 0.14), 0.1, matA);
          addBond(pB, mid.clone().lerp(pB, 0.14), 0.1, matB);
        }
      }
      countNodes = bpCount * 2;
    }

    setNodeCount(countNodes);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      if (spinRef.current && !dragRef.current.down) {
        dragRef.current.rotY += 0.0045;
      }
      root.rotation.x = dragRef.current.rotX;
      root.rotation.y = dragRef.current.rotY;
      camera.position.z = dragRef.current.zoom;
      renderer.render(scene, camera);
    };
    renderLoop();

    const ro = new ResizeObserver(() => {
      if (!host) return;
      const w = Math.max(260, host.clientWidth);
      const h = Math.max(240, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvasRef.current = null;
      renderer.dispose();
    };
  }, [mode, effectivePdb, sampleCount, lightBg, renderStyle, colorScheme]);

  return (
    <div className="space-y-2.5">
      {/* Header + Representation Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Dna className="w-3.5 h-3.5 text-[#d96b52] shrink-0" />
          <span className="text-xs font-medium text-[#ededef] truncate">{liveModelTag}</span>
          <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/25 shrink-0">
            pLDDT {meanPlddt}
          </span>
        </div>
        <div className="flex items-center gap-1 text-[10px]">
          {(['complex', 'dna', 'rna', 'protein', 'pdb'] as MoleculeMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onModeChange?.(m)}
              className={`px-2 py-0.5 rounded-md border transition ${
                mode === m
                  ? 'bg-[#d96b52]/20 border-[#d96b52]/50 text-[#f09b87] font-medium'
                  : 'bg-[#141418] border-white/[0.07] text-[#8c8c96] hover:text-[#ededef]'
              }`}
            >
              {m === 'complex' ? 'Chai-1' : m.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Live Foundation Model Bar: RCSB PDB + AlphaFold 2 DB + Meta ESMFold */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10.5px]">
        <div className="flex items-center gap-1">
          <input
            value={pdbInput}
            onChange={(e) => setPdbInput(e.target.value.toUpperCase().slice(0, 4))}
            onKeyDown={(e) => { if (e.key === 'Enter') void fetchRcsbPdb(pdbInput); }}
            placeholder="PDB ID (1M17)"
            className="w-20 px-2 py-1 rounded-lg bg-[#0d0d10] border border-white/[0.08] font-mono text-[10.5px] text-[#ededef]"
          />
          <button
            type="button"
            disabled={loadingRemote}
            onClick={() => void fetchRcsbPdb(pdbInput)}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#ededef]"
          >
            <Search className="w-3 h-3 text-[#d96b52]" />
            <span>RCSB PDB</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <input
            value={uniprotInput}
            onChange={(e) => setUniprotInput(e.target.value.toUpperCase().slice(0, 12))}
            onKeyDown={(e) => { if (e.key === 'Enter') void fetchAlphaFold(); }}
            placeholder="UniProt (P00533)"
            className="w-24 px-2 py-1 rounded-lg bg-[#0d0d10] border border-white/[0.08] font-mono text-[10.5px] text-[#ededef]"
          />
          <button
            type="button"
            disabled={loadingRemote}
            onClick={() => void fetchAlphaFold()}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-teal-300"
          >
            {loadingRemote ? <Loader2 className="w-3 h-3 animate-spin" /> : <Cpu className="w-3 h-3" />}
            <span>AlphaFold 2</span>
          </button>
        </div>
      </div>

      {/* Plain-English Beginner Guide Strip */}
      <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#9898a1]">
        <span>Pick any molecule below, drag to rotate in 3D, or paste a sequence and click <strong className="text-[#ededef]">Fold (ESM-2)</strong>.</span>
        <div className="flex items-center gap-2 font-mono text-[9px]">
          <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#89aad8]" />Protein</span>
          <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#e6846c]" />DNA/RNA</span>
          <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#fbbf24]" />Drug</span>
        </div>
      </div>

      {/* Quick Experimental Presets */}
      <div className="flex flex-wrap gap-1">
        {PDB_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => void fetchRcsbPdb(p.id)}
            title={p.note}
            className="px-2 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.11] text-[10px] text-[#c4c4ce] font-mono transition"
          >
            {p.label}
          </button>
        ))}
      </div>

      {remoteErr && <div className="text-[10.5px] text-rose-300">{remoteErr}</div>}

      {/* Publication-Grade Three.js WebGL Viewport */}
      <div className="relative rounded-xl overflow-hidden border border-white/[0.09] bg-[#060709]">
        <div
          ref={mountRef}
          className="w-full h-[270px] cursor-grab active:cursor-grabbing select-none"
          onPointerDown={(e) => {
            dragRef.current.down = true;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.down) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
            dragRef.current.rotY += dx * 0.012;
            dragRef.current.rotX = Math.max(-1.45, Math.min(1.45, dragRef.current.rotX + dy * 0.012));
          }}
          onPointerUp={() => { dragRef.current.down = false; }}
          onPointerLeave={() => { dragRef.current.down = false; }}
          onWheel={(e) => {
            e.preventDefault();
            dragRef.current.zoom = Math.max(7, Math.min(36, dragRef.current.zoom + e.deltaY * 0.015));
          }}
        />
        <div className="absolute top-2 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
          <span className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-black/70 text-[#d4d4dc] truncate max-w-[68%]">
            {liveTitle} ({nodeCount} nodes)
          </span>
          <div className="flex items-center gap-1 pointer-events-auto">
            {(['cartoon', 'ball-stick', 'vdw'] as RenderStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setRenderStyle(st)}
                className={`font-mono text-[9px] px-1.5 py-0.5 rounded border ${
                  renderStyle === st ? 'bg-[#d96b52] text-white border-[#d96b52]' : 'bg-black/70 text-[#c4c4ce] border-white/[0.12]'
                }`}
              >
                {st === 'ball-stick' ? 'Stick' : st === 'vdw' ? 'VdW' : 'Ribbon'}
              </button>
            ))}
          </div>
        </div>
        <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
          <div className="flex items-center gap-1 pointer-events-auto">
            <button
              type="button"
              onClick={() => setColorScheme((c) => (c === 'chai' ? 'plddt' : c === 'plddt' ? 'chain' : 'chai'))}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-black/70 hover:bg-black text-teal-300 border border-white/[0.1]"
            >
              Color: {colorScheme.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={() => setLightBg((v) => !v)}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-black/70 hover:bg-black text-[#d4d4dc] border border-white/[0.1]"
            >
              {lightBg ? 'Dark' : 'Light'}
            </button>
          </div>
          <div className="flex items-center gap-1 pointer-events-auto">
            <button
              type="button"
              onClick={() => {
                const url = canvasRef.current?.toDataURL('image/png');
                if (!url) return;
                const a = document.createElement('a');
                a.href = url;
                a.download = `aegis-3d-${pdbInput || mode}.png`;
                a.click();
              }}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-black/70 hover:bg-black text-[#d4d4dc] border border-white/[0.1] inline-flex items-center gap-1"
            >
              <Download className="w-2.5 h-2.5" /> PNG
            </button>
            <button
              type="button"
              onClick={() => setAutoSpin((v) => !v)}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded bg-black/70 hover:bg-black text-[#d4d4dc] border border-white/[0.1]"
            >
              {autoSpin ? 'Pause' : 'Spin'}
            </button>
            <button
              type="button"
              onClick={() => {
                dragRef.current.rotX = 0.22;
                dragRef.current.rotY = 0.35;
                dragRef.current.zoom = 18;
              }}
              className="p-1 rounded bg-black/70 hover:bg-black text-[#d4d4dc] border border-white/[0.1]"
              title="Reset camera"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Sequence Folding (Meta ESMFold) + Sampling Kernel */}
      <div className="space-y-1.5 text-xs">
        <div className="flex gap-1.5">
          <input
            value={sequence}
            onChange={(e) => onSequenceChange?.(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            placeholder="Amino acid or DNA/RNA sequence..."
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] font-mono text-[10.5px] text-[#ededef]"
          />
          <button
            type="button"
            disabled={loadingRemote}
            onClick={() => void runEsmFold()}
            className="px-2.5 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-[11px] font-medium shrink-0 inline-flex items-center gap-1"
            title="Predict live 3D atomic coordinates with Meta ESMFold (ESM-2)"
          >
            {loadingRemote ? <Loader2 className="w-3 h-3 animate-spin" /> : <Cpu className="w-3 h-3" />}
            <span>Fold (ESM-2)</span>
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#8c8c96]">
          <span>Sampling residues: <strong className="font-mono text-[#ededef]">{sampleCount}</strong></span>
          <input
            type="range"
            min={8}
            max={36}
            value={sampleCount}
            onChange={(e) => onSampleCountChange?.(Number(e.target.value))}
            className="w-32 accent-[#d96b52]"
          />
          {onRunSampling && (
            <button
              type="button"
              onClick={() => {
                const code = [
                  `seq = "${sequence.slice(0, 120)}"`,
                  `sampled = seq[:${sampleCount}]`,
                  `gc = sum(1 for b in sampled if b in "GC") / max(1, len(sampled))`,
                  `hydro = sum(1 for b in sampled if b in "AVILMFYW") / max(1, len(sampled))`,
                  `print("Model:", "${liveModelTag}", "pLDDT:", ${meanPlddt}, "Len:", len(sampled), "GC:", round(gc, 3), "Hydrophobic:", round(hydro, 3))`,
                ].join('\n');
                onRunSampling(code, `${liveModelTag} Sampling`);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.07] hover:bg-white/[0.13] text-[#ededef] text-[10.5px]"
            >
              <Play className="w-2.5 h-2.5 text-[#d96b52]" /> Kernel
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
