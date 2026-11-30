import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export interface SourceMcpServerItem {
  id: string;
  name: string;
  category: string;
  packageName: string;
  runnable: boolean;
  command: string;
  args: string[];
  description: string;
}

export interface SourceArtifactItem {
  id: string;
  folder: string;
  filename: string;
  label: string;
  sizeBytes: number;
  url: string;
  domain: string;
  experimentId?: string;
  experimentName?: string;
  description?: string;
  requestSummary?: string;
}

export interface SourceSeedExperiment {
  id: string;
  filename: string;
  name: string;
  domain: string;
  summary: string;
  request: string;
  response: string;
  artifacts: Array<{
    artifactId: string;
    filename: string;
    versionId: string;
    contentType: string;
    matchedUrl: string | null;
  }>;
}

export interface SourceAgentItem {
  id: string;
  name: string;
  path: string;
  summary: string;
}

export interface SourceCatalogSummary {
  ok: boolean;
  rootDir: string;
  releaseDir: string;
  available: boolean;
  pythonPath: string | null;
  micromambaPath: string | null;
  kernelWorkerPath: string | null;
  ketcherWidgetAvailable: boolean;
  mcpServers: SourceMcpServerItem[];
  artifacts: SourceArtifactItem[];
  seeds: Array<Omit<SourceSeedExperiment, 'response' | 'request'> & { requestPreview: string }>;
  agents: SourceAgentItem[];
  bundledSkillsCount: number;
}

const MCP_DESCRIPTIONS: Record<string, { category: string; desc: string }> = {
  mcp_bio: { category: 'Core Bio', desc: 'Unified biological entity lookup, ID conversion & cross-database resolver.' },
  mcp_biomart: { category: 'Genomics', desc: 'Ensembl BioMart gene, transcript, orthology & coordinate queries.' },
  mcp_biorxiv: { category: 'Literature', desc: 'bioRxiv & medRxiv preprint search, metadata & full-text retrieval.' },
  mcp_cancer_models: { category: 'Oncology', desc: 'DepMap & cBioPortal cancer cell lines, dependencies & somatic cohorts.' },
  mcp_cellguide: { category: 'Single-Cell', desc: 'CellGuide & PanglaoDB cell-type markers and tissue ontologies.' },
  mcp_chembl: { category: 'Chemistry', desc: 'ChEMBL drug bioactivity (IC50/Ki/EC50), targets, assays & molecules.' },
  mcp_chemistry: { category: 'Chemistry', desc: 'PubChem, ChEBI & Rhea chemical structures, ontology & reactions.' },
  mcp_clinical_genomics: { category: 'Clinical', desc: 'ClinVar, ClinGen & CIViC clinical variant pathogenicity curations.' },
  mcp_clinical_trials: { category: 'Clinical', desc: 'ClinicalTrials.gov study search, eligibility, endpoints & status.' },
  mcp_drug_regulatory: { category: 'Regulatory', desc: 'OpenFDA Drugs@FDA approvals, labels, warnings & indications.' },
  mcp_expression: { category: 'Transcriptomics', desc: 'GTEx, Human Protein Atlas & eQTL Catalogue tissue expression.' },
  mcp_genes_ontologies: { category: 'Ontologies', desc: 'MyGene.info, QuickGO & OLS ontology terms and annotations.' },
  mcp_genomes: { category: 'Genomics', desc: 'Ensembl REST, UCSC Genome Browser tracks & genomic intervals.' },
  mcp_human_genetics: { category: 'Genetics', desc: 'GWAS Catalog, gnomAD, PheWeb & CADD deleteriousness scores.' },
  mcp_literature: { category: 'Literature', desc: 'Europe PMC, OpenAlex & arXiv full-text scientific literature search.' },
  mcp_omics_archives: { category: 'Omics', desc: 'NCBI GEO, ArrayExpress, PRIDE, MetaboLights & MGnify datasets.' },
  mcp_protein_annotation: { category: 'Proteomics', desc: 'UniProtKB, InterPro domains & Antibody Registry annotations.' },
  mcp_pubmed: { category: 'Literature', desc: 'NCBI PubMed & ELink citation search and abstract retrieval.' },
  mcp_regulation: { category: 'Regulation', desc: 'ENCODE, JASPAR TF motifs & UniBind transcription factor binding.' },
  mcp_research_resources: { category: 'Funding', desc: 'Grants.gov & research infrastructure metadata queries.' },
  mcp_rna: { category: 'RNA', desc: 'Rfam RNA families, motifs & non-coding RNA annotations.' },
  mcp_structures_interactions: { category: 'Structural', desc: 'RCSB PDB, AlphaFold DB, EMDB, STRING, IntAct, ComplexPortal & Reactome.' },
  mcp_variants: { category: 'Variants', desc: 'dbSNP, gnomAD & CADD variant lookups and allele frequencies.' },
  mcp_zinc: { category: 'Chemistry', desc: 'ZINC & BindingDB purchasable ligands and binding affinities.' },
};

function inferDomainFromName(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('buri') || n.includes('bio') || n.includes('drift')) return 'Biology';
  if (n.includes('chem') || n.includes('titration')) return 'Chemistry';
  if (n.includes('clin') || n.includes('km_') || n.includes('6mp')) return 'Clinical';
  if (n.includes('phys') || n.includes('whichpath') || n.includes('buildup') || n.includes('fit')) return 'Physics';
  if (n.includes('math') || n.includes('ulam') || n.includes('euler') || n.includes('spiral') || n.includes('diagonal')) return 'Mathematics';
  if (n.includes('cs_') || n.includes('pagerank')) return 'Computer Science';
  if (n.includes('eng') || n.includes('beam') || n.includes('deflection') || n.includes('mode_shapes')) return 'Engineering';
  if (n.includes('mat') || n.includes('xrd') || n.includes('powder')) return 'Materials';
  if (n.includes('soc') || n.includes('schelling')) return 'Social Science';
  return 'General Science';
}

export class AegisScienceSourceRegistry {
  readonly rootDir: string;
  readonly releaseDir: string;

  constructor(rootOverride?: string) {
    const candidates = [
      rootOverride,
      resolve(process.cwd(), 'Aegis Science Source'),
      'D:\\Ages\\Aegis Science Source',
    ].filter((x): x is string => Boolean(x));
    this.rootDir = candidates.find((p) => existsSync(p)) || 'D:\\Ages\\Aegis Science Source';
    this.releaseDir = join(this.rootDir, '0.1.73-release');
  }

  getPythonExe(): string | null {
    const candidates = [
      join(this.rootDir, 'envs', 'python', 'python.exe'),
      join(this.releaseDir, 'python', 'python.exe'),
    ];
    return candidates.find((p) => existsSync(p)) || null;
  }

  listMcpServers(): SourceMcpServerItem[] {
    const items: SourceMcpServerItem[] = [];
    const py = this.getPythonExe() || 'python';
    const bioDir = join(this.releaseDir, 'mcp-servers', 'bio-tools');
    const runner = join(bioDir, 'run_server.py');
    const libDir = join(bioDir, 'lib');

    if (existsSync(libDir)) {
      for (const entry of readdirSync(libDir).sort()) {
        const full = join(libDir, entry);
        try {
          if (!statSync(full).isDirectory()) continue;
        } catch {
          continue;
        }
        if (entry.startsWith('mcp_') && existsSync(join(full, 'server.py'))) {
          const meta = MCP_DESCRIPTIONS[entry] || {
            category: 'Scientific MCP',
            desc: `Bundled Aegis Science stdio MCP server (${entry}).`,
          };
          items.push({
            id: entry,
            name: entry.replace(/^mcp_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            category: meta.category,
            packageName: entry,
            runnable: true,
            command: py,
            args: [runner, entry],
            description: meta.desc,
          });
        }
      }
    }

    const ketcherServer = join(this.releaseDir, 'mcp-servers', 'ketcher-chemistry', 'server.js');
    if (existsSync(ketcherServer)) {
      items.push({
        id: 'ketcher-chemistry',
        name: 'Ketcher 2D Chemistry Sketcher',
        category: 'Chemistry UI',
        packageName: 'ketcher-chemistry',
        runnable: true,
        command: 'node',
        args: [ketcherServer],
        description: 'Interactive 2D chemical structure & reaction sketcher MCP server (.ket/.mol/.rxn).',
      });
    }

    // Dedicated AlphaFold 2 / AlphaFold DB MCP connector (uses bundled bio-tools structures server)
    if (existsSync(join(libDir, 'mcp_structures_interactions', 'server.py'))) {
      items.unshift({
        id: 'alphafold2',
        name: 'AlphaFold 2 / AlphaFold DB',
        category: 'Structural Biology',
        packageName: 'mcp_structures_interactions',
        runnable: true,
        command: py,
        args: [runner, 'mcp_structures_interactions'],
        description:
          'Connect AlphaFold 2 / AlphaFold DB predicted 3D protein structures, pLDDT confidence scores, RCSB PDB coordinates, and macromolecular interactions.',
      });
    }

    return items;
  }

  listExampleArtifacts(): SourceArtifactItem[] {
    const base = join(this.rootDir, 'artifacts', 'proj_example');
    if (!existsSync(base)) return [];
    const out: SourceArtifactItem[] = [];
    for (const folder of readdirSync(base).sort()) {
      const dirPath = join(base, folder);
      try {
        if (!statSync(dirPath).isDirectory()) continue;
        for (const file of readdirSync(dirPath).sort()) {
          const full = join(dirPath, file);
          const st = statSync(full);
          if (!st.isFile()) continue;
          const cleanLabel = file.replace(/^v[0-9a-f]+_/i, '');
          out.push({
            id: `${folder}/${file}`,
            folder,
            filename: file,
            label: cleanLabel,
            sizeBytes: st.size,
            url: `/api/science/source/artifact/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`,
            domain: inferDomainFromName(cleanLabel),
          });
        }
      } catch {}
    }
    return out;
  }

  listEnrichedArtifacts(seeds: SourceSeedExperiment[]): SourceArtifactItem[] {
    const items = this.listExampleArtifacts();
    return items.map((art) => {
      const parent = seeds.find((s) =>
        s.artifacts.some((a) => a.filename.toLowerCase() === art.label.toLowerCase()),
      );
      if (!parent) {
        return {
          ...art,
          description: `${art.domain} figure (${art.label}) from Aegis Science Source example results.`,
        };
      }
      // Extract caption/context around the figure in parent.response
      const escaped = art.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const altMatch = parent.response.match(new RegExp(`!\\[([^\\]]+)\\]\\([^)]*${escaped}[^)]*\\)`, 'i'));
      const firstPara = parent.response
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/^#+\s*/gm, '')
        .split(/\n\n+/)
        .map((p) => p.trim())
        .find((p) => p.length > 40);
      return {
        ...art,
        experimentId: parent.id,
        experimentName: parent.name,
        description: altMatch?.[1]
          ? `${altMatch[1]} — ${firstPara?.slice(0, 280) || parent.summary}`
          : firstPara?.slice(0, 320) || parent.summary,
        requestSummary: parent.summary,
      };
    });
  }

  resolveArtifactFile(folder: string, filename: string): string | null {
    if (!folder || !filename || folder.includes('..') || filename.includes('..') || folder.includes('/') || filename.includes('/')) {
      return null;
    }
    const full = resolve(join(this.rootDir, 'artifacts', 'proj_example', folder, filename));
    const root = resolve(join(this.rootDir, 'artifacts', 'proj_example'));
    if (!full.startsWith(root) || !existsSync(full)) return null;
    return full;
  }

  resolveKetcherWidgetFile(): string | null {
    const full = join(this.releaseDir, 'mcp-servers', 'ketcher-chemistry', 'widget', 'index.html');
    return existsSync(full) ? full : null;
  }

  listAgents(): SourceAgentItem[] {
    const dir = join(this.releaseDir, 'agents');
    if (!existsSync(dir)) return [];
    const out: SourceAgentItem[] = [];
    for (const name of readdirSync(dir).sort()) {
      const metaFile = join(dir, name, 'metadata.yaml');
      if (!existsSync(metaFile)) continue;
      let summary = `Bundled scientific specialist agent (${name}).`;
      try {
        const raw = readFileSync(metaFile, 'utf8');
        const m = raw.match(/description:\s*["']?([^\r\n"']+)/i);
        if (m?.[1]) summary = m[1].trim().slice(0, 180);
      } catch {}
      out.push({
        id: name,
        name: name.charAt(0).toUpperCase() + name.slice(1),
        path: metaFile,
        summary,
      });
    }
    return out;
  }

  private parseSeedManifest(manifestPath: string, exampleArtifacts: SourceArtifactItem[]): SourceSeedExperiment | null {
    try {
      const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        root_frame?: {
          name?: string;
          task_summary?: string;
          input_data?: { request?: string };
          output_data?: { response?: string };
        };
        artifacts?: Array<{
          artifact_id?: string;
          filename?: string;
          version_id?: string;
          content_type?: string;
        }>;
      };
      const file = basename(manifestPath);
      const id = file.replace(/^manifest_/, '').replace(/\.json$/i, '');
      const rf = raw.root_frame || {};
      const request = String(rf.input_data?.request || rf.task_summary || '').trim();
      let response = String(rf.output_data?.response || '').trim();
      const mappedArtifacts = (raw.artifacts || []).map((a) => {
        const fname = String(a.filename || '');
        const match = exampleArtifacts.find((ex) => ex.label.toLowerCase() === fname.toLowerCase());
        const ver = String(a.version_id || '');
        if (match && ver) {
          response = response.replaceAll(`{{artifact:${ver}}}`, match.url);
        }
        return {
          artifactId: String(a.artifact_id || fname),
          filename: fname,
          versionId: ver,
          contentType: String(a.content_type || 'application/octet-stream'),
          matchedUrl: match?.url || null,
        };
      });

      return {
        id,
        filename: file,
        name: String(rf.name || id.replace(/_/g, ' ')),
        domain: inferDomainFromName(id),
        summary: String(rf.task_summary || request).slice(0, 180),
        request,
        response,
        artifacts: mappedArtifacts,
      };
    } catch {
      return null;
    }
  }

  listSeeds(): SourceSeedExperiment[] {
    const seedDir = join(this.releaseDir, 'seed');
    if (!existsSync(seedDir)) return [];
    const artifacts = this.listExampleArtifacts();
    const out: SourceSeedExperiment[] = [];
    for (const f of readdirSync(seedDir).sort()) {
      if (!f.startsWith('manifest_') || !f.endsWith('.json')) continue;
      const parsed = this.parseSeedManifest(join(seedDir, f), artifacts);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  getSeedById(id: string): SourceSeedExperiment | null {
    const clean = id.replace(/[^a-zA-Z0-9_-]/g, '');
    const manifestPath = join(this.releaseDir, 'seed', `manifest_${clean}.json`);
    if (!existsSync(manifestPath)) return null;
    return this.parseSeedManifest(manifestPath, this.listExampleArtifacts());
  }

  getCatalogSummary(): SourceCatalogSummary {
    const available = existsSync(this.releaseDir);
    const mcpServers = this.listMcpServers();
    const seeds = this.listSeeds();
    const artifacts = this.listEnrichedArtifacts(seeds);
    const agents = this.listAgents();
    const skillsDir = join(this.releaseDir, 'skills');
    let bundledSkillsCount = 0;
    if (existsSync(skillsDir)) {
      bundledSkillsCount = readdirSync(skillsDir).filter((d) => {
        try {
          return statSync(join(skillsDir, d)).isDirectory();
        } catch {
          return false;
        }
      }).length;
    }
    const mm = join(this.releaseDir, 'micromamba.exe');
    const kw = join(this.releaseDir, 'kernels', 'kernel_worker.py');
    return {
      ok: true,
      rootDir: this.rootDir,
      releaseDir: this.releaseDir,
      available,
      pythonPath: this.getPythonExe(),
      micromambaPath: existsSync(mm) ? mm : null,
      kernelWorkerPath: existsSync(kw) ? kw : null,
      ketcherWidgetAvailable: Boolean(this.resolveKetcherWidgetFile()),
      mcpServers,
      artifacts,
      seeds: seeds.map((s) => ({
        id: s.id,
        filename: s.filename,
        name: s.name,
        domain: s.domain,
        summary: s.summary,
        artifacts: s.artifacts,
        requestPreview: s.request.slice(0, 220),
      })),
      agents,
      bundledSkillsCount,
    };
  }
}
