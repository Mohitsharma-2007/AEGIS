#!/usr/bin/env node
/**
 * Aegis Science Built-in Stdio MCP Server (Zero external dependencies)
 * Exposes all Aegis Science tools directly to the AI research engine:
 *   - fold_protein_esmfold      (Meta ESM-2 / ESMFold live 3D structure prediction)
 *   - fetch_alphafold_structure (AlphaFold 2 / EBI AlphaFold DB structure + pLDDT)
 *   - fetch_rcsb_pdb            (RCSB PDB experimental X-ray/Cryo-EM coordinates)
 *   - search_research_papers    (Live OpenAlex + arXiv + Europe PMC/PubMed search)
 *   - search_biotools           (Live bio.tools + Chai-1/ESM/PhysiCell registry)
 *   - simulate_disease_cell_lab (Disease -> Protein Mutation -> PhysiCell Cell Lab)
 */
import readline from 'node:readline';

const BASE = process.env.AGES_SERVER_URL || ['http', '://127.0.0.1:4320'].join('');

const TOOLS = [
  {
    name: 'fold_protein_esmfold',
    description:
      'Predict atomic 3D protein structure (PDB coordinates + mean pLDDT confidence) directly from an amino acid sequence (12-400 residues) using Meta ESMFold (ESM-2).',
    inputSchema: {
      type: 'object',
      properties: {
        sequence: { type: 'string', description: 'Amino acid sequence (single-letter codes, 12-400 residues).' },
      },
      required: ['sequence'],
    },
  },
  {
    name: 'fetch_alphafold_structure',
    description:
      'Fetch an AlphaFold 2 predicted 3D protein structure, gene metadata, and pLDDT confidence score by UniProt accession (e.g. P00533 for EGFR, P01116 for KRAS, P04637 for TP53, P68871 for HBB).',
    inputSchema: {
      type: 'object',
      properties: {
        uniprotId: { type: 'string', description: 'UniProt accession ID (e.g. P00533, P01116, P04637).' },
      },
      required: ['uniprotId'],
    },
  },
  {
    name: 'fetch_rcsb_pdb',
    description:
      'Fetch experimental 3D structure coordinates (DNA, RNA, protein, or protein-ligand complex) from RCSB PDB by 4-character PDB ID (e.g. 1M17, 4OBE, 1TUP, 2LZM, 1BNA, 1EHZ).',
    inputSchema: {
      type: 'object',
      properties: {
        pdbId: { type: 'string', description: '4-character RCSB PDB ID (e.g. 1M17, 1BNA, 2LZM).' },
      },
      required: ['pdbId'],
    },
  },
  {
    name: 'search_research_papers',
    description:
      'Search live scientific literature datasets across OpenAlex, arXiv, and PubMed/Europe PMC simultaneously with citation counts, abstracts, DOIs, and PDF links.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Research topic, gene, disease, drug, or paper title.' },
        sources: {
          type: 'array',
          items: { type: 'string', enum: ['openalex', 'arxiv', 'pubmed'] },
          description: 'Optional subset of sources (defaults to all three).',
        },
        limit: { type: 'number', description: 'Results per source (2-10, default 5).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_biotools',
    description:
      'Search 30,000+ bioinformatics and computational biology tools on bio.tools plus curated foundation models (Chai-1, Meta ESM-2, AlphaFold 2, PhysiCell).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Tool name, task, or domain (e.g. docking, RNA-seq, folding).' },
        limit: { type: 'number', description: 'Max remote tools to return (default 8).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'simulate_disease_cell_lab',
    description:
      'Resolve any disease to its causal protein target, mutation mechanism, UniProt/PDB IDs, candidate inhibitor IC50 table, and PhysiCell multicellular microenvironment simulation parameters.',
    inputSchema: {
      type: 'object',
      properties: {
        disease: { type: 'string', description: 'Disease or pathway (e.g. Lung Cancer EGFR, KRAS G12C, Sickle Cell, Alzheimer).' },
      },
      required: ['disease'],
    },
  },
];

async function runTool(name, args = {}) {
  if (name === 'fold_protein_esmfold') {
    const res = await fetch(`${BASE}/api/science/fold/esmfold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sequence: String(args.sequence || '') }),
    });
    const data = await res.json();
    if (!data.ok) return { error: data.error || 'ESMFold failed' };
    return {
      model: data.model,
      length: data.length,
      meanPlddt: data.meanPlddt,
      pdbLines: String(data.pdb || '').split(/\r?\n/).length,
      pdbPreview: String(data.pdb || '').slice(0, 1800),
    };
  }
  if (name === 'fetch_alphafold_structure') {
    const uid = encodeURIComponent(String(args.uniprotId || ''));
    const res = await fetch(`${BASE}/api/science/alphafold/${uid}`);
    const data = await res.json();
    if (!data.ok) return { error: data.error || 'AlphaFold lookup failed' };
    return {
      model: data.model,
      uniprotId: data.uniprotId,
      entryId: data.entryId,
      gene: data.gene,
      description: data.description,
      organism: data.organism,
      meanPlddt: data.meanPlddt,
      pdbChars: String(data.pdb || '').length,
      pdbPreview: String(data.pdb || '').slice(0, 1600),
    };
  }
  if (name === 'fetch_rcsb_pdb') {
    const id = encodeURIComponent(String(args.pdbId || ''));
    const res = await fetch(`${BASE}/api/science/pdb/${id}`);
    const data = await res.json();
    if (!data.ok) return { error: data.error || 'PDB fetch failed' };
    return {
      pdbId: data.pdbId,
      cached: data.cached,
      pdbChars: String(data.pdb || '').length,
      pdbPreview: String(data.pdb || '').slice(0, 1800),
    };
  }
  if (name === 'search_research_papers') {
    const res = await fetch(`${BASE}/api/science/datasets/papers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: String(args.query || ''),
        sources: Array.isArray(args.sources) ? args.sources : ['openalex', 'arxiv', 'pubmed'],
        limit: Number(args.limit || 5),
      }),
    });
    return await res.json();
  }
  if (name === 'search_biotools') {
    const res = await fetch(`${BASE}/api/science/biotools/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: String(args.query || ''), limit: Number(args.limit || 8) }),
    });
    return await res.json();
  }
  if (name === 'simulate_disease_cell_lab') {
    const res = await fetch(`${BASE}/api/science/disease/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disease: String(args.disease || '') }),
    });
    return await res.json();
  }
  return { error: `Unknown tool: ${name}` };
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'aegis-science-tools', version: '1.0.0' },
      },
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    try {
      const out = await runTool(params?.name, params?.arguments || {});
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError: Boolean(out?.error),
        },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Tool error: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true,
        },
      });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
