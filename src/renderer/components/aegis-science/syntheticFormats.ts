/**
 * Synthetic Sciences — scientific artifact detection and parsing.
 *
 * Ported from the OpenScience workspace (`frontend/workspace/src/science`) so
 * Aegis Science renders the same artifact kinds from real project files:
 * protein structures, genome tracks, alignments, sequences, chemistry and
 * tabular data. Everything here is framework-agnostic: the React viewers in
 * `SyntheticSciences.tsx` consume the normalized data below.
 */

export type ScienceArtifactKind =
  | 'protein-structure'
  | 'genome-track'
  | 'chem-2d'
  | 'chem-3d'
  | 'msa'
  | 'sequence'
  | 'table'
  | 'code';

export interface ScienceFact {
  label: string;
  value: string;
}

export interface ScienceArtifact {
  kind: ScienceArtifactKind;
  /** Display label, usually the file name. */
  label: string;
  path: string;
  format: string;
  data: unknown;
  facts: ScienceFact[];
  warnings: string[];
}

export interface SequenceRecord {
  id: string;
  description: string;
  seq: string;
}

export interface SequenceData {
  id?: string;
  description?: string;
  seq: string;
  type?: 'dna' | 'rna' | 'protein';
}

export interface PdbAtom {
  element: string;
  atomName: string;
  resName: string;
  chain: string;
  resSeq: number;
  x: number;
  y: number;
  z: number;
  het: boolean;
}

export interface MolAtom {
  element: string;
  x: number;
  y: number;
  z: number;
}

export interface MolBond {
  a: number;
  b: number;
  order: number;
}

export interface MolRecord {
  name: string;
  atoms: MolAtom[];
  bonds: MolBond[];
}

export interface GenomeFeature {
  chrom: string;
  start: number;
  end: number;
  name: string;
  type: string;
}

export interface GenomeTrackData {
  format: string;
  features: GenomeFeature[];
  chromosomes: Array<{ name: string; count: number; max: number }>;
}

export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface StructureData {
  format: string;
  atoms: PdbAtom[];
  /** True when the file holds a single small molecule rather than a polymer. */
  small: boolean;
  raw: string;
}

const TEXT_LIMIT = 2_000_000;
const ROW_LIMIT = 400;

const EXTENSION_KIND: Record<string, ScienceArtifactKind> = {
  // Structures
  pdb: 'protein-structure',
  ent: 'protein-structure',
  cif: 'protein-structure',
  mmcif: 'protein-structure',
  pdbqt: 'protein-structure',
  gro: 'protein-structure',
  // Chemistry
  mol: 'chem-2d',
  sdf: 'chem-2d',
  mol2: 'chem-2d',
  smi: 'chem-2d',
  smiles: 'chem-2d',
  xyz: 'chem-3d',
  // Sequences / alignments
  fasta: 'sequence',
  fa: 'sequence',
  fna: 'sequence',
  faa: 'sequence',
  ffn: 'sequence',
  seq: 'sequence',
  gp: 'sequence',
  aln: 'msa',
  msa: 'msa',
  a2m: 'msa',
  clustal: 'msa',
  phylip: 'msa',
  sto: 'msa',
  stockholm: 'msa',
  // Genome tracks
  vcf: 'genome-track',
  bed: 'genome-track',
  gff: 'genome-track',
  gff3: 'genome-track',
  gtf: 'genome-track',
  wig: 'genome-track',
  // Tables
  csv: 'table',
  tsv: 'table',
  tab: 'table',
};

const KIND_LABELS: Record<ScienceArtifactKind, string> = {
  'protein-structure': 'Protein structure',
  'genome-track': 'Genome track',
  'chem-2d': 'Chemical structure',
  'chem-3d': '3D molecule',
  msa: 'Alignment',
  sequence: 'Sequence',
  table: 'Table',
  code: 'Text',
};

export function scienceKindLabel(kind: ScienceArtifactKind): string {
  return KIND_LABELS[kind] ?? kind;
}

export function extensionOf(name: string): string {
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot < 0 ? '' : clean.slice(dot + 1).toLowerCase();
}

/** Content sniffing used when the extension is missing or unknown. */
export function sniffScienceKind(content: string): ScienceArtifactKind | undefined {
  const head = content.slice(0, 8192);
  const trimmed = head.trimStart();
  if (trimmed.startsWith('>')) return 'sequence';
  if (trimmed.startsWith('data_')) return 'protein-structure';
  if (/^(ATOM|HETATM|HEADER|MODEL|CRYST1)\b/m.test(head)) return 'protein-structure';
  if (/\bV2000\b|\bV3000\b/.test(head)) return 'chem-2d';
  if (head.includes('#CHROM')) return 'genome-track';
  if (/^##gff-version/im.test(head)) return 'genome-track';
  return undefined;
}

export function detectScienceKind(name: string, content?: string): ScienceArtifactKind | undefined {
  const byExtension = EXTENSION_KIND[extensionOf(name)];
  if (byExtension) return byExtension;
  if (content) return sniffScienceKind(content);
  return undefined;
}

export function isScienceFileName(name: string): boolean {
  return Boolean(EXTENSION_KIND[extensionOf(name)]);
}

/** A quick filter that avoids fetching file bodies for obvious non-artifacts. */
export function isScienceCandidate(name: string): boolean {
  return Boolean(EXTENSION_KIND[extensionOf(name)]);
}

// ── Sequence / FASTA ────────────────────────────────────────────────────────

export function cleanSequence(value: string): string {
  return value.replace(/[^A-Za-z\-.*]/g, '').toUpperCase();
}

export function parseFasta(text: string): SequenceRecord[] {
  const records: SequenceRecord[] = [];
  let current: SequenceRecord | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('>')) {
      if (current) records.push(current);
      const header = line.slice(1).trim();
      current = { id: header.split(/\s+/)[0] || `seq_${records.length + 1}`, description: header, seq: '' };
      continue;
    }
    if (current) current.seq += cleanSequence(line);
  }
  if (current) records.push(current);
  return records;
}

const NUCLEOTIDE_ALPHABET = new Set(['A', 'C', 'G', 'T', 'U', 'N', 'R', 'Y', 'S', 'W', 'K', 'M', 'B', 'D', 'H', 'V']);

export function looksNucleotide(seq: string, type?: string): boolean {
  if (type === 'protein') return false;
  if (type === 'dna' || type === 'rna') return true;
  let seen = 0;
  for (const ch of seq) {
    if (ch === '-' || ch === '.' || ch === '*') continue;
    seen += 1;
    if (!NUCLEOTIDE_ALPHABET.has(ch)) return false;
    if (seen > 400) return true;
  }
  return seen > 0;
}

// ── PDB / mmCIF structures ─────────────────────────────────────────────────

const ELEMENT_NAMES = new Set([
  'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
  'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br',
  'Kr', 'Rb', 'Sr', 'Mo', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'I', 'Xe', 'Cs', 'Ba', 'Pt', 'Au',
  'Hg', 'Pb', 'Bi', 'U',
]);

export function normalizeElement(value: string): string {
  const raw = value.trim().replace(/^\d+/, '');
  if (!raw) return '';
  const two = `${raw[0].toUpperCase()}${raw[1]?.toLowerCase() ?? ''}`;
  if (ELEMENT_NAMES.has(two)) return two;
  const one = raw[0].toUpperCase();
  return ELEMENT_NAMES.has(one) ? one : two;
}

export function parsePdbAtoms(text: string): PdbAtom[] {
  const atoms: PdbAtom[] = [];
  for (const line of text.split(/\r?\n/)) {
    const record = line.slice(0, 6);
    if (record !== 'ATOM  ' && record !== 'HETATM') continue;
    const x = Number.parseFloat(line.slice(30, 38));
    const y = Number.parseFloat(line.slice(38, 46));
    const z = Number.parseFloat(line.slice(46, 54));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const declared = normalizeElement(line.slice(76, 78));
    const atomName = line.slice(12, 16).trim();
    atoms.push({
      element: declared || normalizeElement(atomName),
      atomName,
      resName: line.slice(17, 20).trim() || 'UNK',
      chain: line.slice(21, 22).trim() || 'A',
      resSeq: Number.parseInt(line.slice(22, 26).trim(), 10) || 0,
      x,
      y,
      z,
      het: record === 'HETATM',
    });
  }
  return atoms;
}

/** Minimal mmCIF atom_site loop reader (x/y/z/element/label fields). */
export function parseCifAtoms(text: string): PdbAtom[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().startsWith('_atom_site.'));
  if (start < 0) return [];
  const columns: string[] = [];
  let cursor = start;
  while (cursor < lines.length && lines[cursor].trim().startsWith('_atom_site.')) {
    columns.push(lines[cursor].trim().replace(/^_atom_site\./, ''));
    cursor += 1;
  }
  if (!columns.length) return [];
  const index = (name: string) => columns.indexOf(name);
  const iX = index('Cartn_x');
  const iY = index('Cartn_y');
  const iZ = index('Cartn_z');
  if (iX < 0 || iY < 0 || iZ < 0) return [];
  const iElement = index('type_symbol');
  const iName = index('label_atom_id');
  const iComp = index('label_comp_id');
  const iChain = index('auth_asym_id') >= 0 ? index('auth_asym_id') : index('label_asym_id');
  const iSeq = index('auth_seq_id') >= 0 ? index('auth_seq_id') : index('label_seq_id');
  const iGroup = index('group_PDB');
  const atoms: PdbAtom[] = [];
  for (let i = cursor; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('_') || line.startsWith('loop_')) break;
    const fields = line.split(/\s+/);
    const x = Number.parseFloat(fields[iX] ?? '');
    const y = Number.parseFloat(fields[iY] ?? '');
    const z = Number.parseFloat(fields[iZ] ?? '');
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    atoms.push({
      element: normalizeElement(iElement >= 0 ? fields[iElement] ?? '' : fields[iName] ?? ''),
      atomName: (iName >= 0 ? fields[iName] : '') ?? '',
      resName: (iComp >= 0 ? fields[iComp] : 'UNK') ?? 'UNK',
      chain: (iChain >= 0 ? fields[iChain] : 'A') || 'A',
      resSeq: Number.parseInt(iSeq >= 0 ? fields[iSeq] : '0', 10) || 0,
      x,
      y,
      z,
      het: (iGroup >= 0 ? fields[iGroup] : 'ATOM') === 'HETATM',
    });
  }
  return atoms;
}

// ── MOL / SDF / XYZ chemistry ──────────────────────────────────────────────

export function parseMolRecords(text: string): MolRecord[] {
  const chunks = text
    .split(/\$\$\$\$/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const records: MolRecord[] = [];
  for (const chunk of chunks.length ? chunks : [text]) {
    const lines = chunk.split(/\r?\n/);
    const countsIndex = lines.findIndex((line) => line.includes('V2000') || line.includes('V3000'));
    if (countsIndex < 0) continue;
    const counts = lines[countsIndex] ?? '';
    const atomCount = Number.parseInt(counts.slice(0, 3).trim(), 10);
    const bondCount = Number.parseInt(counts.slice(3, 6).trim(), 10);
    if (!Number.isFinite(atomCount) || !Number.isFinite(bondCount)) continue;
    const atoms: MolAtom[] = [];
    for (let i = countsIndex + 1; i < countsIndex + 1 + atomCount && i < lines.length; i += 1) {
      const line = lines[i];
      atoms.push({
        x: Number.parseFloat(line.slice(0, 10)) || 0,
        y: Number.parseFloat(line.slice(10, 20)) || 0,
        z: Number.parseFloat(line.slice(20, 30)) || 0,
        element: normalizeElement(line.slice(31, 34)) || normalizeElement(line.trim().split(/\s+/)[3] ?? ''),
      });
    }
    const bonds: MolBond[] = [];
    const bondStart = countsIndex + 1 + atomCount;
    for (let i = bondStart; i < bondStart + bondCount && i < lines.length; i += 1) {
      const line = lines[i];
      const a = Number.parseInt(line.slice(0, 3).trim(), 10);
      const b = Number.parseInt(line.slice(3, 6).trim(), 10);
      const order = Number.parseInt(line.slice(6, 9).trim(), 10) || 1;
      if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) {
        bonds.push({ a: a - 1, b: b - 1, order: Math.min(3, Math.max(1, order)) });
      }
    }
    records.push({ name: lines[0]?.trim() || `molecule ${records.length + 1}`, atoms, bonds });
  }
  return records;
}

export function parseXyzAtoms(text: string): MolAtom[] {
  const lines = text.split(/\r?\n/);
  const start = Number.isFinite(Number.parseInt(lines[0]?.trim() ?? '', 10)) ? 2 : 0;
  const atoms: MolAtom[] = [];
  for (let i = start; i < lines.length; i += 1) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length < 4) continue;
    const x = Number.parseFloat(parts[1]);
    const y = Number.parseFloat(parts[2]);
    const z = Number.parseFloat(parts[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    atoms.push({ element: normalizeElement(parts[0]) || 'C', x, y, z });
  }
  return atoms;
}

// ── Genome tracks (BED / GFF / GTF / VCF) ──────────────────────────────────

function attributesOf(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of value.split(';')) {
    const part = item.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq >= 0) {
      out[part.slice(0, eq)] = part.slice(eq + 1).replace(/^"|"$/g, '');
      continue;
    }
    const sp = part.indexOf(' ');
    out[sp >= 0 ? part.slice(0, sp) : part] = sp >= 0 ? part.slice(sp + 1).replace(/^"|"$/g, '') : '';
  }
  return out;
}

function finalizeTrack(format: string, features: GenomeFeature[]): GenomeTrackData {
  const byChrom = new Map<string, { count: number; max: number }>();
  for (const feature of features) {
    const entry = byChrom.get(feature.chrom) ?? { count: 0, max: 0 };
    entry.count += 1;
    entry.max = Math.max(entry.max, feature.end);
    byChrom.set(feature.chrom, entry);
  }
  const chromosomes = [...byChrom.entries()]
    .map(([name, entry]) => ({ name, count: entry.count, max: entry.max }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { format, features, chromosomes };
}

export function parseIntervals(format: string, text: string): GenomeTrackData {
  const features: GenomeFeature[] = [];
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('track') && !line.startsWith('browser'));
  for (const line of rows.slice(0, ROW_LIMIT)) {
    const fields = line.split('\t');
    if (fields.length < 3) continue;
    if (format === 'bed') {
      const start = Number(fields[1]) || 0;
      const end = Number(fields[2]) || start;
      features.push({ chrom: fields[0] ?? '', start, end, name: fields[3] ?? '', type: 'region' });
      continue;
    }
    const start = Number(fields[3]) || 0;
    const end = Number(fields[4]) || start;
    const attributes = attributesOf(fields[8] ?? '');
    features.push({
      chrom: fields[0] ?? '',
      start,
      end,
      name: attributes.Name ?? attributes.gene_name ?? attributes.ID ?? attributes.gene_id ?? '',
      type: fields[2] ?? 'feature',
    });
  }
  return finalizeTrack(format, features);
}

export function parseVcfTrack(text: string): GenomeTrackData {
  const features: GenomeFeature[] = [];
  const rows = text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  for (const line of rows.slice(0, ROW_LIMIT)) {
    const fields = line.split('\t');
    const pos = Number(fields[1]) || 0;
    const ref = fields[3] ?? '';
    features.push({
      chrom: fields[0] ?? '',
      start: Math.max(0, pos - 1),
      end: pos + Math.max(1, ref.length) - 1,
      name: fields[2] === '.' ? '' : (fields[2] ?? ''),
      type: (fields[6] || '.').toUpperCase() === 'PASS' ? 'PASS' : 'variant',
    });
  }
  return finalizeTrack('vcf', features);
}

// ── Tabular data ───────────────────────────────────────────────────────────

export function parseTable(text: string): TableData {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length);
  if (!lines.length) return { headers: [], rows: [] };
  const sample = lines[0];
  const delimiter = (sample.match(/\t/g)?.length ?? 0) >= (sample.match(/,/g)?.length ?? 0) ? '\t' : ',';
  const split = (line: string) => splitDelimited(line, delimiter);
  const headers = split(lines[0]);
  const rows = lines.slice(1, ROW_LIMIT + 1).map(split);
  return { headers, rows };
}

function splitDelimited(line: string, delimiter: string): string[] {
  if (delimiter === '\t') return line.split('\t');
  const out: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else quoted = !quoted;
      continue;
    }
    if (ch === delimiter && !quoted) {
      out.push(value);
      value = '';
      continue;
    }
    value += ch;
  }
  out.push(value);
  return out;
}

// ── Assembly ───────────────────────────────────────────────────────────────

const STRUCTURE_EXTENSIONS = new Set(['pdb', 'ent', 'cif', 'mmcif', 'pdbqt', 'gro']);

export function buildScienceArtifact(fileName: string, filePath: string, content: string): ScienceArtifact | null {
  const ext = extensionOf(fileName);
  const kind = detectScienceKind(fileName, content);
  if (!kind) return null;
  const text = content.length > TEXT_LIMIT ? content.slice(0, TEXT_LIMIT) : content;
  const warnings: string[] = [];
  if (content.length > TEXT_LIMIT) warnings.push('File truncated for preview.');

  if (kind === 'protein-structure' || kind === 'chem-3d') {
    const atoms = STRUCTURE_EXTENSIONS.has(ext) && (ext === 'cif' || ext === 'mmcif')
      ? parseCifAtoms(text)
      : ext === 'xyz'
        ? parseXyzAtoms(text).map((a) => toPdbAtom(a))
        : parsePdbAtoms(text);
    const small = kind === 'chem-3d' || (atoms.length > 0 && atoms.every((a) => a.het));
    const chains = new Set(atoms.map((a) => a.chain));
    const residues = new Set(atoms.map((a) => `${a.chain}:${a.resSeq}:${a.resName}`));
    const elements = countBy(atoms.map((a) => a.element));
    if (!atoms.length) warnings.push('No atomic coordinates were parsed from this file.');
    return {
      kind,
      label: fileName,
      path: filePath,
      format: ext || 'structure',
      data: { format: ext || 'structure', atoms, small, raw: text } satisfies StructureData,
      facts: [
        { label: 'format', value: (ext || 'structure').toUpperCase() },
        { label: 'atoms', value: `${atoms.length}` },
        ...(small ? [] : [{ label: 'residues', value: `${residues.size}` }]),
        ...(small ? [] : [{ label: 'chains', value: `${chains.size}` }]),
        ...(elements.length ? [{ label: 'elements', value: elements.slice(0, 6).map((e) => `${e.name} ${e.count}`).join(' · ') }] : []),
      ],
      warnings,
    };
  }

  if (kind === 'chem-2d') {
    if (ext === 'smi' || ext === 'smiles') {
      const smiles = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      return {
        kind,
        label: fileName,
        path: filePath,
        format: 'smiles',
        data: { records: smiles.map((value) => ({ name: '', atoms: [], bonds: [] })) },
        facts: [{ label: 'format', value: 'SMILES' }, { label: 'entries', value: `${smiles.length}` }],
        warnings: ['SMILES text has no 2D coordinates; showing the raw string.'],
      };
    }
    const records = parseMolRecords(text);
    if (!records.length) warnings.push('No valid MOL/SDF record was parsed.');
    return {
      kind,
      label: fileName,
      path: filePath,
      format: ext || 'mol',
      data: { records },
      facts: [
        { label: 'format', value: (ext || 'mol').toUpperCase() },
        { label: 'molecules', value: `${records.length}` },
        { label: 'atoms', value: `${records.reduce((total, r) => total + r.atoms.length, 0)}` },
        { label: 'bonds', value: `${records.reduce((total, r) => total + r.bonds.length, 0)}` },
      ],
      warnings,
    };
  }

  if (kind === 'sequence' || kind === 'msa') {
    const records = parseFasta(text);
    if (kind === 'msa' || records.length > 1) {
      if (!records.length) warnings.push('No FASTA records were parsed.');
      return {
        kind: 'msa',
        label: fileName,
        path: filePath,
        format: 'fasta',
        data: { sequences: records.map((r) => ({ id: r.id, seq: r.seq })) },
        facts: [
          { label: 'format', value: 'FASTA' },
          { label: 'sequences', value: `${records.length}` },
          { label: 'columns', value: `${records.reduce((max, r) => Math.max(max, r.seq.length), 0)}` },
        ],
        warnings,
      };
    }
    const first = records[0];
    const seq = first?.seq ?? cleanSequence(text);
    const nucleotide = looksNucleotide(seq);
    return {
      kind: 'sequence',
      label: fileName,
      path: filePath,
      format: 'fasta',
      data: { id: first?.id, description: first?.description, seq } satisfies SequenceData,
      facts: [
        { label: 'type', value: nucleotide ? 'nucleotide' : 'protein' },
        { label: 'residues', value: `${seq.length}` },
      ],
      warnings,
    };
  }

  if (kind === 'genome-track') {
    const track =
      ext === 'vcf'
        ? parseVcfTrack(text)
        : parseIntervals(ext === 'bed' ? 'bed' : ext === 'gtf' ? 'gtf' : 'gff', text);
    if (!track.features.length) warnings.push('No interval records were parsed.');
    return {
      kind,
      label: fileName,
      path: filePath,
      format: track.format,
      data: track,
      facts: [
        { label: 'format', value: track.format.toUpperCase() },
        { label: 'features', value: `${track.features.length}` },
        { label: 'chromosomes', value: `${track.chromosomes.length}` },
      ],
      warnings,
    };
  }

  if (kind === 'table') {
    const table = parseTable(text);
    return {
      kind,
      label: fileName,
      path: filePath,
      format: ext,
      data: table,
      facts: [
        { label: 'columns', value: `${table.headers.length}` },
        { label: 'rows', value: `${table.rows.length}` },
      ],
      warnings,
    };
  }

  return null;
}

function toPdbAtom(atom: MolAtom): PdbAtom {
  return {
    element: atom.element,
    atomName: atom.element,
    resName: 'MOL',
    chain: 'A',
    resSeq: 0,
    x: atom.x,
    y: atom.y,
    z: atom.z,
    het: true,
  };
}

function countBy(values: string[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ── OpenScience tool-envelope adapter ──────────────────────────────────────

function narrowSequence(data: unknown): { id?: string; seq: string } {
  if (typeof data === 'string') {
    if (data.trimStart().startsWith('>')) {
      const first = parseFasta(data)[0];
      return { id: first?.id, seq: first?.seq ?? '' };
    }
    return { seq: cleanSequence(data) };
  }
  if (data && typeof data === 'object') {
    const row = data as Record<string, unknown>;
    if (typeof row.fasta === 'string') {
      const first = parseFasta(row.fasta)[0];
      return { id: first?.id, seq: first?.seq ?? '' };
    }
    const raw = typeof row.sequence === 'string' ? row.sequence : typeof row.seq === 'string' ? row.seq : '';
    const id = typeof row.id === 'string' ? row.id : typeof row.name === 'string' ? row.name : undefined;
    if (raw.trimStart().startsWith('>')) {
      const first = parseFasta(raw)[0];
      return { id: id ?? first?.id, seq: first?.seq ?? '' };
    }
    return { id, seq: cleanSequence(raw) };
  }
  return { seq: '' };
}

/**
 * Converts the OpenScience `metadata.artifact = { kind, data }` envelope (which
 * arrives on science tool results) into the normalized shape the React viewers
 * consume, so aligned/sequence/structure artifacts stream inline in the trace.
 */
export function adaptScienceEnvelope(kind: string, data: unknown, label?: string): ScienceArtifact | null {
  if (kind === 'sequence') {
    const { id, seq } = narrowSequence(data);
    if (!seq) return null;
    const nucleotide = looksNucleotide(seq);
    return {
      kind: 'sequence',
      label: label || id || 'sequence',
      path: '',
      format: 'sequence',
      data: { id, seq } satisfies SequenceData,
      facts: [
        { label: 'type', value: nucleotide ? 'nucleotide' : 'protein' },
        { label: 'residues', value: `${seq.length}` },
      ],
      warnings: [],
    };
  }

  if (kind === 'msa') {
    const row = (data && typeof data === 'object' ? (data as Record<string, unknown>) : {}) as Record<string, unknown>;
    const list = Array.isArray(data) ? data : (row.sequences ?? row.rows ?? row.alignment ?? row.seqs);
    const sequences = (Array.isArray(list) ? list : [])
      .map((item, index) => {
        const record = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const seq = typeof record.seq === 'string' ? record.seq : typeof record.sequence === 'string' ? record.sequence : '';
        const id = typeof record.id === 'string' ? record.id : typeof record.name === 'string' ? record.name : `seq_${index + 1}`;
        return { id, seq: seq.toUpperCase() };
      })
      .filter((record) => record.seq);
    if (!sequences.length) return null;
    return {
      kind: 'msa',
      label: label || 'alignment',
      path: '',
      format: 'msa',
      data: { sequences },
      facts: [
        { label: 'sequences', value: `${sequences.length}` },
        { label: 'columns', value: `${sequences.reduce((max, r) => Math.max(max, r.seq.length), 0)}` },
      ],
      warnings: [],
    };
  }

  const structureStrings = (value: unknown): { raw: string; format: string } | undefined => {
    if (value && typeof value === 'object') {
      const row = value as Record<string, unknown>;
      for (const key of ['pdb', 'cif', 'mmcif', 'sdf', 'mol', 'xyz']) {
        if (typeof row[key] === 'string') return { raw: row[key] as string, format: key };
      }
      const text = row.data ?? row.inline ?? row.text;
      if (typeof text === 'string') return { raw: text, format: typeof row.format === 'string' ? row.format : 'pdb' };
    }
    return undefined;
  };

  if (kind === 'protein-structure' || kind === 'chem-3d') {
    const source = structureStrings(data);
    if (!source) return null;
    const atoms = source.format === 'cif' || source.format === 'mmcif'
      ? parseCifAtoms(source.raw)
      : source.format === 'xyz'
        ? parseXyzAtoms(source.raw).map(toPdbAtom)
        : parsePdbAtoms(source.raw);
    if (!atoms.length) return null;
    const small = kind === 'chem-3d' || atoms.every((a) => a.het);
    return {
      kind: kind === 'chem-3d' ? 'chem-3d' : 'protein-structure',
      label: label || 'structure',
      path: '',
      format: source.format,
      data: { format: source.format, atoms, small, raw: source.raw } satisfies StructureData,
      facts: [
        { label: 'format', value: source.format.toUpperCase() },
        { label: 'atoms', value: `${atoms.length}` },
      ],
      warnings: [],
    };
  }

  if (kind === 'chem-2d') {
    const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const block = typeof data === 'string' ? data : typeof row.molblock === 'string' ? row.molblock : typeof row.mol === 'string' ? row.mol : '';
    if (!block) return null;
    const records = parseMolRecords(block);
    if (!records.length) return null;
    return {
      kind: 'chem-2d',
      label: label || 'molecule',
      path: '',
      format: 'mol',
      data: { records },
      facts: [
        { label: 'molecules', value: `${records.length}` },
        { label: 'atoms', value: `${records.reduce((total, r) => total + r.atoms.length, 0)}` },
      ],
      warnings: [],
    };
  }

  return null;
}

const envelopeCache = new WeakMap<object, ScienceArtifact | null>();

/**
 * Cached variant of `adaptScienceEnvelope` keyed on the tool-part object, so a
 * transcript re-render (typing, streaming sibling parts) does not re-parse the
 * same structure atoms or rebuild the WebGL scene.
 */
export function adaptEnvelopeCached(part: object, kind: string, data: unknown, label?: string): ScienceArtifact | null {
  const cached = envelopeCache.get(part);
  if (cached !== undefined) return cached;
  const adapted = adaptScienceEnvelope(kind, data, label);
  envelopeCache.set(part, adapted);
  return adapted;
}

// ── Built-in sample artifacts ──────────────────────────────────────────────
//
// Shown in the Synthetic Sciences pane so every viewer is demonstrable before a
// project has produced files. Structures and molecules are generated from
// coordinates rather than parsed text; tracks and alignments reuse the parsers.

const SAMPLE_BED = [
  'chr7\t55019017\t55211628\tEGFR',
  'chr17\t7668402\t7687550\tTP53',
  'chr12\t25204789\t25250936\tKRAS',
  'chr8\t127735434\t127742951\tMYC',
  'chr17\t43044295\t43125483\tBRCA1',
  'chr13\t32315474\t32400266\tBRCA2',
].join('\n');

const SAMPLE_VCF = [
  '##fileformat=VCFv4.2',
  '##reference=GRCh38',
  '#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO',
  'chr17\t7676154\trs28934578\tG\tA\t98.2\tPASS\tDP=42',
  'chr17\t7674220\t.\tC\tT\t76.5\tPASS\tDP=31',
  'chr7\t55019017\t.\tA\tT\t81.0\tPASS\tDP=28',
  'chr12\t25245350\t.\tG\tT\t64.0\tPASS\tDP=22',
  'chr7\t140753336\t.\tC\tT\t120.0\tPASS\tDP=55',
  'chr17\t7676154\t.\tG\tT\t40.0\tLowQual\tDP=8',
].join('\n');

const SAMPLE_ALIGNMENT = [
  '>human',
  'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ',
  '>mouse',
  'MKTAYIAKQRQISFVKSHFSRQLEDRLGLIEVQ',
  '>chick',
  'MKTAYIAKERQISFVKSHFSKQLEERLGLIEVQ',
  '>zebrafish',
  'MKTAYIAKQKQVSFVKSHFSRQLEERLGLIEVK',
].join('\n');

const SAMPLE_PROTEIN =
  'MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHFDLSHGSAQVKGHGKKVADALTNAVAHVDDMPNALSALSDLHAHKLRVDPVNFKLLSHCLLVTLAAHLPAEFTPAVHASLDKFLASVSTVLTSKYR';

function sampleHelixAtoms(): PdbAtom[] {
  const atoms: PdbAtom[] = [];
  const residues = ['ALA', 'LEU', 'GLU', 'LYS', 'GLY', 'SER', 'VAL', 'THR'];
  for (let i = 0; i < 26; i += 1) {
    const angle = i * 1.745;
    atoms.push({
      element: 'C',
      atomName: 'CA',
      resName: residues[i % residues.length],
      chain: 'A',
      resSeq: i + 1,
      x: Math.cos(angle) * 2.3,
      y: (i - 12.5) * 0.62,
      z: Math.sin(angle) * 2.3,
      het: false,
    });
  }
  return atoms;
}

function sampleBenzene(): MolRecord {
  const radius = 1.39;
  const atoms: MolAtom[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (i * Math.PI) / 3;
    atoms.push({ element: 'C', x: radius * Math.cos(angle), y: radius * Math.sin(angle), z: 0 });
  }
  const bonds: MolBond[] = [];
  for (let i = 0; i < 6; i += 1) {
    bonds.push({ a: i, b: (i + 1) % 6, order: i % 2 === 0 ? 2 : 1 });
  }
  return { name: 'benzene (sample)', atoms, bonds };
}

export function sampleScienceArtifacts(): ScienceArtifact[] {
  const bed = parseIntervals('bed', SAMPLE_BED);
  const vcf = parseVcfTrack(SAMPLE_VCF);
  const alignment = parseFasta(SAMPLE_ALIGNMENT).map((record) => ({ id: record.id, seq: record.seq }));
  const helixAtoms = sampleHelixAtoms();

  return [
    {
      kind: 'protein-structure',
      label: 'sample-helix.pdb',
      path: '',
      format: 'pdb',
      data: { format: 'pdb', atoms: helixAtoms, small: false, raw: '' } satisfies StructureData,
      facts: [
        { label: 'atoms', value: `${helixAtoms.length} Cα` },
        { label: 'chains', value: '1' },
        { label: 'residues', value: `${helixAtoms.length}` },
      ],
      warnings: ['Generated demo structure — open a project .pdb/.cif for real coordinates.'],
    },
    {
      kind: 'chem-2d',
      label: 'benzene.sdf',
      path: '',
      format: 'mol',
      data: { records: [sampleBenzene()] },
      facts: [
        { label: 'molecules', value: '1' },
        { label: 'atoms', value: '6' },
        { label: 'bonds', value: '6' },
      ],
      warnings: [],
    },
    {
      kind: 'sequence',
      label: 'HBA_HUMAN.fasta',
      path: '',
      format: 'fasta',
      data: { id: 'sp|P69905|HBA_HUMAN', seq: SAMPLE_PROTEIN } satisfies SequenceData,
      facts: [
        { label: 'type', value: 'protein' },
        { label: 'residues', value: `${SAMPLE_PROTEIN.length}` },
      ],
      warnings: [],
    },
    {
      kind: 'msa',
      label: 'globins.aln',
      path: '',
      format: 'msa',
      data: { sequences: alignment },
      facts: [
        { label: 'sequences', value: `${alignment.length}` },
        { label: 'columns', value: `${alignment.reduce((max, row) => Math.max(max, row.seq.length), 0)}` },
      ],
      warnings: [],
    },
    {
      kind: 'genome-track',
      label: 'cancer-loci.bed',
      path: '',
      format: bed.format,
      data: bed,
      facts: [
        { label: 'features', value: `${bed.features.length}` },
        { label: 'chromosomes', value: `${bed.chromosomes.length}` },
      ],
      warnings: [],
    },
    {
      kind: 'genome-track',
      label: 'variants.vcf',
      path: '',
      format: vcf.format,
      data: vcf,
      facts: [
        { label: 'variants', value: `${vcf.features.length}` },
        { label: 'chromosomes', value: `${vcf.chromosomes.length}` },
      ],
      warnings: [],
    },
  ];
}
