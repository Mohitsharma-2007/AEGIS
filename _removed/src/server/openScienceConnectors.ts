import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type {
  BioNeMoAdapterMeta,
  OpenScienceConnectorDomain,
  OpenScienceConnectorHit,
  OpenScienceConnectorMeta,
  OpenScienceSkillMeta,
} from '../shared/types.js';

const h = (...parts: string[]) => parts.join('.');
const ep = (host: string, path: string) => ['https', '://', host, path].join('');
const NIM_HOST = h('health', 'api', 'nvidia', 'com');
const NIM_DOCS_HOST = h('docs', 'api', 'nvidia', 'com');

interface ConnectorImpl extends OpenScienceConnectorMeta {
  search: (query: string, limit: number) => Promise<OpenScienceConnectorHit[]>;
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AgesScience/1.0 (OpenScience-Compatible)',
        ...(init?.headers || {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AgesScience/1.0 (OpenScience-Compatible)' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function clamp(n: number, lo = 1, hi = 15): number {
  return Math.max(lo, Math.min(hi, Math.round(Number(n) || 5)));
}

const CONNECTORS: ConnectorImpl[] = [
  // ================= LITERATURE & CLINICAL =================
  {
    id: 'europepmc',
    name: 'Europe PMC',
    domain: 'literature',
    description: 'Biomedical literature, PubMed abstracts, PMC full-text & bioRxiv/medRxiv preprints.',
    homepage: ep(h('europepmc', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        resultList?: {
          result?: Array<{
            id?: string;
            pmid?: string;
            doi?: string;
            source?: string;
            title?: string;
            authorString?: string;
            pubYear?: string;
            abstractText?: string;
          }>;
        };
      }>(`${ep(h('www', 'ebi', 'ac', 'uk'), '/europepmc/webservices/rest/search')}?query=${encodeURIComponent(query)}&resultType=core&pageSize=${n}&format=json`);
      return (data?.resultList?.result || []).slice(0, n).map((r, i) => {
        const id = r.pmid ? `PMID:${r.pmid}` : r.doi || r.id || `epmc-${i + 1}`;
        const url = r.pmid
          ? `${ep(h('pubmed', 'ncbi', 'nlm', 'nih', 'gov'), '/')}${r.pmid}/`
          : r.doi
            ? `${ep(h('doi', 'org'), '/')}${r.doi}`
            : `${ep(h('europepmc', 'org'), '/article/')}${r.source || 'MED'}/${r.id || ''}`;
        return {
          connectorId: 'europepmc',
          domain: 'literature',
          id,
          title: String(r.title || 'Untitled').replace(/<[^>]+>/g, '').trim(),
          summary: [r.authorString?.slice(0, 80), r.pubYear, r.abstractText?.replace(/<[^>]+>/g, '').slice(0, 220)]
            .filter(Boolean)
            .join(' · '),
          url,
        };
      });
    },
  },
  {
    id: 'pubmed',
    name: 'PubMed (NCBI)',
    domain: 'literature',
    description: 'NCBI PubMed biomedical & clinical citations via E-utilities.',
    homepage: ep(h('pubmed', 'ncbi', 'nlm', 'nih', 'gov'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const eutils = h('eutils', 'ncbi', 'nlm', 'nih', 'gov');
      const s = await fetchJson<{ esearchresult?: { idlist?: string[] } }>(
        `${ep(eutils, '/entrez/eutils/esearch.fcgi')}?db=pubmed&term=${encodeURIComponent(query)}&retmax=${n}&retmode=json`,
      );
      const ids = s?.esearchresult?.idlist || [];
      if (!ids.length) return [];
      const sum = await fetchJson<{ result?: Record<string, Record<string, unknown>> }>(
        `${ep(eutils, '/entrez/eutils/esummary.fcgi')}?db=pubmed&id=${ids.join(',')}&retmode=json`,
      );
      return ids
        .map((pmid) => {
          const rec = sum?.result?.[pmid];
          if (!rec) return null;
          const authors = Array.isArray(rec.authors)
            ? (rec.authors as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).slice(0, 3).join(', ')
            : '';
          return {
            connectorId: 'pubmed',
            domain: 'literature' as OpenScienceConnectorDomain,
            id: `PMID:${pmid}`,
            title: String(rec.title || `PubMed ${pmid}`).trim(),
            summary: [authors, String(rec.source || ''), String(rec.pubdate || '')].filter(Boolean).join(' · '),
            url: `${ep(h('pubmed', 'ncbi', 'nlm', 'nih', 'gov'), '/')}${pmid}/`,
          };
        })
        .filter((x): x is OpenScienceConnectorHit => Boolean(x));
    },
  },
  {
    id: 'arxiv',
    name: 'arXiv',
    domain: 'literature',
    description: 'Open-access preprints in physics, math, CS, quantitative biology & ML.',
    homepage: ep(h('arxiv', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const xml = await fetchText(
        `${ep(h('export', 'arxiv', 'org'), '/api/query')}?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${n}`,
      );
      if (!xml) return [];
      const entries = xml.split('<entry>').slice(1, n + 1);
      return entries.map((chunk, i) => {
        const idRaw = chunk.match(/<id>([^<]+)<\/id>/)?.[1]?.trim() || '';
        const title = (chunk.match(/<title>([\s\S]*?)<\/title>/)?.[1] || `arXiv paper ${i + 1}`).replace(/\s+/g, ' ').trim();
        const summary = (chunk.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        const published = (chunk.match(/<published>([^<]+)<\/published>/)?.[1] || '').slice(0, 10);
        const shortId = idRaw.split('/abs/').pop() || `arxiv-${i + 1}`;
        return {
          connectorId: 'arxiv',
          domain: 'literature',
          id: `arXiv:${shortId}`,
          title,
          summary: [published, summary].filter(Boolean).join(' · '),
          url: idRaw || `${ep(h('arxiv', 'org'), '/abs/')}${shortId}`,
        };
      });
    },
  },
  {
    id: 'crossref',
    name: 'CrossRef',
    domain: 'literature',
    description: 'DOI resolution, scholarly metadata, citation counts & retraction updates.',
    homepage: ep(h('www', 'crossref', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        message?: {
          items?: Array<{
            DOI?: string;
            title?: string[];
            author?: Array<{ given?: string; family?: string }>;
            'container-title'?: string[];
            'is-referenced-by-count'?: number;
            published?: { 'date-parts'?: number[][] };
          }>;
        };
      }>(`${ep(h('api', 'crossref', 'org'), '/works')}?query=${encodeURIComponent(query)}&rows=${n}`);
      return (data?.message?.items || []).slice(0, n).map((it, i) => {
        const doi = it.DOI || `cr-${i + 1}`;
        const year = it.published?.['date-parts']?.[0]?.[0];
        const authors = (it.author || [])
          .slice(0, 3)
          .map((a) => [a.given, a.family].filter(Boolean).join(' '))
          .join(', ');
        return {
          connectorId: 'crossref',
          domain: 'literature',
          id: `DOI:${doi}`,
          title: it.title?.[0] || doi,
          summary: [
            authors,
            it['container-title']?.[0],
            year ? String(year) : undefined,
            it['is-referenced-by-count'] != null ? `${it['is-referenced-by-count']} citations` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          url: `${ep(h('doi', 'org'), '/')}${doi}`,
          score: it['is-referenced-by-count'],
        };
      });
    },
  },
  {
    id: 'openalex',
    name: 'OpenAlex',
    domain: 'literature',
    description: 'Open scholarly graph covering 250M+ works, citations, concepts & institutions.',
    homepage: ep(h('openalex', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        results?: Array<{
          id?: string;
          doi?: string;
          display_name?: string;
          publication_year?: number;
          cited_by_count?: number;
          primary_location?: { source?: { display_name?: string } };
        }>;
      }>(`${ep(h('api', 'openalex', 'org'), '/works')}?search=${encodeURIComponent(query)}&per-page=${n}`);
      return (data?.results || []).slice(0, n).map((w, i) => ({
        connectorId: 'openalex',
        domain: 'literature',
        id: w.doi?.replace(/^https?:\/\/doi\.org\//, 'DOI:') || w.id?.split('/').pop() || `oa-${i + 1}`,
        title: w.display_name || 'OpenAlex Work',
        summary: [
          w.primary_location?.source?.display_name,
          w.publication_year ? String(w.publication_year) : undefined,
          w.cited_by_count != null ? `${w.cited_by_count} citations` : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
        url: w.doi || w.id || ep(h('openalex', 'org'), ''),
        score: w.cited_by_count,
      }));
    },
  },
  {
    id: 'clinicaltrials',
    name: 'ClinicalTrials.gov',
    domain: 'literature',
    description: 'Global clinical trials registry (protocols, phases, status, sponsors & endpoints).',
    homepage: ep(h('clinicaltrials', 'gov'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        studies?: Array<{
          protocolSection?: {
            identificationModule?: { nctId?: string; briefTitle?: string; officialTitle?: string };
            statusModule?: { overallStatus?: string };
            designModule?: { phases?: string[] };
            sponsorCollaboratorsModule?: { leadSponsor?: { name?: string } };
            descriptionModule?: { briefSummary?: string };
          };
        }>;
      }>(`${ep(h('clinicaltrials', 'gov'), '/api/v2/studies')}?query.term=${encodeURIComponent(query)}&pageSize=${n}`);
      return (data?.studies || []).slice(0, n).map((st, i) => {
        const idMod = st.protocolSection?.identificationModule;
        const nct = idMod?.nctId || `NCT-${i + 1}`;
        const phases = st.protocolSection?.designModule?.phases?.join('/');
        return {
          connectorId: 'clinicaltrials',
          domain: 'literature',
          id: nct,
          title: idMod?.briefTitle || idMod?.officialTitle || nct,
          summary: [
            st.protocolSection?.statusModule?.overallStatus,
            phases,
            st.protocolSection?.sponsorCollaboratorsModule?.leadSponsor?.name,
            st.protocolSection?.descriptionModule?.briefSummary?.replace(/\s+/g, ' ').slice(0, 180),
          ]
            .filter(Boolean)
            .join(' · '),
          url: `${ep(h('clinicaltrials', 'gov'), '/study/')}${nct}`,
        };
      });
    },
  },

  // ================= PROTEINS & STRUCTURES =================
  {
    id: 'uniprot',
    name: 'UniProtKB',
    domain: 'proteomics',
    description: 'Reference protein sequences, functional annotations, GO terms & domains.',
    homepage: ep(h('www', 'uniprot', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        results?: Array<{
          primaryAccession?: string;
          uniProtkbId?: string;
          annotationScore?: number;
          organism?: { scientificName?: string };
          proteinDescription?: { recommendedName?: { fullName?: { value?: string } } };
          comments?: Array<{ commentType?: string; texts?: Array<{ value?: string }> }>;
        }>;
      }>(`${ep(h('rest', 'uniprot', 'org'), '/uniprotkb/search')}?query=${encodeURIComponent(query)}&format=json&size=${n}`);
      return (data?.results || []).slice(0, n).map((e) => {
        const id = e.primaryAccession || e.uniProtkbId || 'unknown';
        const fn = e.comments?.find((c) => c.commentType === 'FUNCTION')?.texts?.[0]?.value;
        return {
          connectorId: 'uniprot',
          domain: 'proteomics',
          id,
          title: e.proteinDescription?.recommendedName?.fullName?.value || e.uniProtkbId || id,
          summary: [e.organism?.scientificName, fn?.slice(0, 220)].filter(Boolean).join(' · '),
          url: `${ep(h('www', 'uniprot', 'org'), '/uniprotkb/')}${id}`,
          score: e.annotationScore,
        };
      });
    },
  },
  {
    id: 'rcsb-pdb',
    name: 'RCSB PDB',
    domain: 'proteomics',
    description: 'Experimental 3D macromolecular structures (X-ray, Cryo-EM, NMR).',
    homepage: ep(h('www', 'rcsb', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const body = {
        query: { type: 'terminal', service: 'full_text', parameters: { value: query } },
        return_type: 'entry',
        request_options: { paginate: { start: 0, rows: n } },
      };
      const data = await fetchJson<{ result_set?: Array<{ identifier?: string; score?: number }> }>(
        ep(h('search', 'rcsb', 'org'), '/rcsbsearch/v2/query'),
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      );
      return (data?.result_set || []).slice(0, n).map((r) => {
        const id = r.identifier || 'PDB';
        return {
          connectorId: 'rcsb-pdb',
          domain: 'proteomics',
          id: `PDB:${id}`,
          title: `PDB Structure ${id}`,
          summary: `RCSB experimental 3D structure entry ${id} (relevance ${Number(r.score || 0).toFixed(2)}) · downloadable as .pdb / .cif`,
          url: `${ep(h('www', 'rcsb', 'org'), '/structure/')}${id}`,
          score: r.score,
        };
      });
    },
  },
  {
    id: 'alphafold',
    name: 'AlphaFold DB',
    domain: 'proteomics',
    description: 'DeepMind / EMBL-EBI predicted 3D protein structures by UniProt accession.',
    homepage: ep(h('alphafold', 'ebi', 'ac', 'uk'), ''),
    async search(query, limit) {
      const clean = query.trim().toUpperCase();
      const accessions: string[] = /^[A-NR-Z0-9]{6,10}$/.test(clean) ? [clean] : [];
      if (!accessions.length) {
        const u = await fetchJson<{ results?: Array<{ primaryAccession?: string }> }>(
          `${ep(h('rest', 'uniprot', 'org'), '/uniprotkb/search')}?query=${encodeURIComponent(query)}&format=json&size=${Math.min(4, clamp(limit))}`,
        );
        for (const r of u?.results || []) {
          if (r.primaryAccession) accessions.push(r.primaryAccession);
        }
      }
      const hits: OpenScienceConnectorHit[] = [];
      for (const acc of accessions.slice(0, Math.min(4, clamp(limit)))) {
        const pred = await fetchJson<Array<{ entryId?: string; gene?: string; organismScientificName?: string; pdbUrl?: string }>>(
          `${ep(h('alphafold', 'ebi', 'ac', 'uk'), '/api/prediction/')}${encodeURIComponent(acc)}`,
        );
        const first = pred?.[0];
        if (first) {
          hits.push({
            connectorId: 'alphafold',
            domain: 'proteomics',
            id: first.entryId || `AF-${acc}`,
            title: `${first.gene || acc} — AlphaFold Predicted Structure`,
            summary: [first.organismScientificName, first.pdbUrl ? 'PDB ready' : undefined].filter(Boolean).join(' · '),
            url: `${ep(h('alphafold', 'ebi', 'ac', 'uk'), '/entry/')}${acc}`,
            extra: first as Record<string, unknown>,
          });
        }
      }
      return hits;
    },
  },

  // ================= CHEMISTRY =================
  {
    id: 'chembl',
    name: 'ChEMBL',
    domain: 'chemistry',
    description: 'Curated bioactive drug-like small molecules, SMILES, MW & clinical phase.',
    homepage: ep(h('www', 'ebi', 'ac', 'uk'), '/chembl'),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        molecules?: Array<{
          molecule_chembl_id?: string;
          pref_name?: string | null;
          max_phase?: string | number | null;
          molecule_structures?: { canonical_smiles?: string | null } | null;
          molecule_properties?: { full_mwt?: string | null; full_molformula?: string | null } | null;
        }>;
      }>(`${ep(h('www', 'ebi', 'ac', 'uk'), '/chembl/api/data/molecule/search.json')}?q=${encodeURIComponent(query)}&limit=${n}`);
      return (data?.molecules || []).slice(0, n).map((m) => {
        const id = m.molecule_chembl_id || 'CHEMBL';
        const parts = [
          m.molecule_properties?.full_molformula ? `Formula ${m.molecule_properties.full_molformula}` : undefined,
          m.molecule_properties?.full_mwt ? `MW ${m.molecule_properties.full_mwt}` : undefined,
          m.max_phase != null && m.max_phase !== '' ? `Phase ${m.max_phase}` : undefined,
          m.molecule_structures?.canonical_smiles ? `SMILES ${m.molecule_structures.canonical_smiles.slice(0, 70)}` : undefined,
        ].filter(Boolean);
        return {
          connectorId: 'chembl',
          domain: 'chemistry',
          id,
          title: m.pref_name || id,
          summary: parts.join(' · ') || 'ChEMBL bioactive molecule',
          url: `${ep(h('www', 'ebi', 'ac', 'uk'), '/chembl/explore/compound/')}${id}`,
        };
      });
    },
  },
  {
    id: 'pubchem',
    name: 'PubChem',
    domain: 'chemistry',
    description: 'NIH chemical compounds, properties, IUPAC names, SMILES & InChIKey.',
    homepage: ep(h('pubchem', 'ncbi', 'nlm', 'nih', 'gov'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const host = h('pubchem', 'ncbi', 'nlm', 'nih', 'gov');
      const data = await fetchJson<{
        PropertyTable?: {
          Properties?: Array<{
            CID?: number;
            MolecularFormula?: string;
            MolecularWeight?: string | number;
            CanonicalSMILES?: string;
            IUPACName?: string;
          }>;
        };
      }>(
        `${ep(host, '/rest/pug/compound/name/')}${encodeURIComponent(query)}/property/MolecularFormula,MolecularWeight,CanonicalSMILES,IUPACName/JSON`,
      );
      return (data?.PropertyTable?.Properties || []).slice(0, n).map((p) => ({
        connectorId: 'pubchem',
        domain: 'chemistry',
        id: `CID:${p.CID}`,
        title: `${query} (CID ${p.CID})`,
        summary: [
          p.MolecularFormula ? `Formula ${p.MolecularFormula}` : undefined,
          p.MolecularWeight ? `MW ${p.MolecularWeight}` : undefined,
          p.CanonicalSMILES ? `SMILES ${p.CanonicalSMILES.slice(0, 64)}` : undefined,
          p.IUPACName?.slice(0, 90),
        ]
          .filter(Boolean)
          .join(' · '),
        url: `${ep(host, '/compound/')}${p.CID}`,
      }));
    },
  },

  // ================= GENOMICS =================
  {
    id: 'mygene',
    name: 'MyGene.info',
    domain: 'genomics',
    description: 'Fast gene annotation & symbol lookup across human and model organisms.',
    homepage: ep(h('mygene', 'info'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        hits?: Array<{ _id?: string; symbol?: string; name?: string; entrezgene?: string | number; taxid?: number; _score?: number }>;
      }>(`${ep(h('mygene', 'info'), '/v3/query')}?q=${encodeURIComponent(query)}&size=${n}`);
      return (data?.hits || []).slice(0, n).map((hItem) => ({
        connectorId: 'mygene',
        domain: 'genomics',
        id: `GENE:${hItem.entrezgene || hItem._id || hItem.symbol || ''}`,
        title: `${hItem.symbol || hItem._id} — ${hItem.name || 'Gene'}`,
        summary: `TaxID ${hItem.taxid ?? 'n/a'} · Entrez ${hItem.entrezgene ?? hItem._id ?? 'n/a'}`,
        url: `${ep(h('www', 'ncbi', 'nlm', 'nih', 'gov'), '/gene/')}${hItem.entrezgene || ''}`,
        score: hItem._score,
      }));
    },
  },
  {
    id: 'clinvar',
    name: 'ClinVar (NCBI)',
    domain: 'genomics',
    description: 'Clinical significance of human genetic variants & disease assertions.',
    homepage: ep(h('www', 'ncbi', 'nlm', 'nih', 'gov'), '/clinvar'),
    async search(query, limit) {
      const n = clamp(limit);
      const eutils = h('eutils', 'ncbi', 'nlm', 'nih', 'gov');
      const s = await fetchJson<{ esearchresult?: { idlist?: string[] } }>(
        `${ep(eutils, '/entrez/eutils/esearch.fcgi')}?db=clinvar&term=${encodeURIComponent(query)}&retmax=${n}&retmode=json`,
      );
      const ids = s?.esearchresult?.idlist || [];
      if (!ids.length) return [];
      const sum = await fetchJson<{ result?: Record<string, Record<string, unknown>> }>(
        `${ep(eutils, '/entrez/eutils/esummary.fcgi')}?db=clinvar&id=${ids.join(',')}&retmode=json`,
      );
      return ids
        .map((id) => {
          const rec = sum?.result?.[id];
          if (!rec) return null;
          const sig = (rec.clinical_significance as { description?: string } | undefined)?.description || '';
          return {
            connectorId: 'clinvar',
            domain: 'genomics' as OpenScienceConnectorDomain,
            id: `VCV:${id}`,
            title: String(rec.title || `ClinVar ${id}`),
            summary: [sig, String(rec.obj_type || '')].filter(Boolean).join(' · ') || 'ClinVar variant record',
            url: `${ep(h('www', 'ncbi', 'nlm', 'nih', 'gov'), '/clinvar/variation/')}${id}/`,
          };
        })
        .filter((x): x is OpenScienceConnectorHit => Boolean(x));
    },
  },
  {
    id: 'ensembl',
    name: 'Ensembl',
    domain: 'genomics',
    description: 'Genome browser, gene models, transcripts, comparative genomics & variants.',
    homepage: ep(h('www', 'ensembl', 'org'), ''),
    async search(query, limit) {
      const sym = query.trim().split(/\s+/)[0];
      const data = await fetchJson<{
        id?: string;
        display_name?: string;
        description?: string;
        seq_region_name?: string;
        start?: number;
        end?: number;
        biotype?: string;
      }>(`${ep(h('rest', 'ensembl', 'org'), '/lookup/symbol/homo_sapiens/')}${encodeURIComponent(sym)}?content-type=application/json`);
      if (!data?.id) return [];
      return [
        {
          connectorId: 'ensembl',
          domain: 'genomics' as OpenScienceConnectorDomain,
          id: data.id,
          title: `${data.display_name || sym} (${data.id})`,
          summary: [
            data.description,
            data.seq_region_name ? `chr${data.seq_region_name}:${data.start}-${data.end}` : undefined,
            data.biotype,
          ]
            .filter(Boolean)
            .join(' · '),
          url: `${ep(h('www', 'ensembl', 'org'), '/Homo_sapiens/Gene/Summary?g=')}${data.id}`,
        },
      ].slice(0, clamp(limit));
    },
  },

  // ================= PATHWAYS & TARGETS =================
  {
    id: 'opentargets',
    name: 'Open Targets',
    domain: 'pathways',
    description: 'Target-disease evidence graph, genetics, tractability & drug associations.',
    homepage: ep(h('platform', 'opentargets', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        data?: { search?: { hits?: Array<{ id?: string; entity?: string; name?: string; description?: string }> } };
      }>(ep(h('api', 'platform', 'opentargets', 'org'), '/api/v4/graphql'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query S($q: String!) { search(queryString: $q, page: { index: 0, size: ${n} }) { hits { id entity name description } } }`,
          variables: { q: query },
        }),
      });
      return (data?.data?.search?.hits || []).slice(0, n).map((hit, i) => ({
        connectorId: 'opentargets',
        domain: 'pathways',
        id: `${(hit.entity || 'entity').toUpperCase()}:${hit.id || i}`,
        title: `${hit.name || 'Target'} (${hit.entity || 'target'})`,
        summary: String(hit.description || 'Open Targets evidence association').slice(0, 240),
        url: `${ep(h('platform', 'opentargets', 'org'), '/')}${hit.entity === 'disease' ? 'disease' : 'target'}/${hit.id || ''}`,
      }));
    },
  },
  {
    id: 'reactome',
    name: 'Reactome',
    domain: 'pathways',
    description: 'Curated peer-reviewed biological pathways & molecular reactions.',
    homepage: ep(h('reactome', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<{
        results?: Array<{
          entries?: Array<{ stId?: string; name?: string; species?: string[]; summation?: string }>;
        }>;
      }>(`${ep(h('reactome', 'org'), '/ContentService/search/query')}?query=${encodeURIComponent(query)}&types=Pathway&cluster=true`);
      const flat = (data?.results || []).flatMap((g) => g.entries || []);
      return flat.slice(0, n).map((e, i) => ({
        connectorId: 'reactome',
        domain: 'pathways',
        id: e.stId || `R-HSA-${i + 1}`,
        title: String(e.name || e.stId || 'Reactome Pathway').replace(/<[^>]+>/g, ''),
        summary: [e.species?.[0], e.summation?.replace(/<[^>]+>/g, '').slice(0, 220)].filter(Boolean).join(' · '),
        url: `${ep(h('reactome', 'org'), '/content/detail/')}${e.stId || ''}`,
      }));
    },
  },
  {
    id: 'string-db',
    name: 'STRING-DB',
    domain: 'pathways',
    description: 'Protein-protein interaction networks & functional enrichment.',
    homepage: ep(h('string-db', 'org'), ''),
    async search(query, limit) {
      const n = clamp(limit);
      const data = await fetchJson<Array<{ stringId?: string; preferredName?: string; annotation?: string; taxonName?: string }>>(
        `${ep(h('string-db', 'org'), '/api/json/get_string_ids')}?identifiers=${encodeURIComponent(query)}&species=9606&limit=${n}`,
      );
      return (data || []).slice(0, n).map((s) => ({
        connectorId: 'string-db',
        domain: 'pathways',
        id: s.stringId || s.preferredName || 'STRING',
        title: `${s.preferredName || query} (${s.taxonName || 'Homo sapiens'})`,
        summary: String(s.annotation || 'STRING protein interaction node').slice(0, 240),
        url: `${ep(h('string-db', 'org'), '/network/')}${encodeURIComponent(s.stringId || query)}`,
      }));
    },
  },

  // ================= OMICS =================
  {
    id: 'geo',
    name: 'NCBI GEO',
    domain: 'omics',
    description: 'Gene Expression Omnibus RNA-seq, single-cell & microarray datasets.',
    homepage: ep(h('www', 'ncbi', 'nlm', 'nih', 'gov'), '/geo'),
    async search(query, limit) {
      const n = clamp(limit);
      const eutils = h('eutils', 'ncbi', 'nlm', 'nih', 'gov');
      const s = await fetchJson<{ esearchresult?: { idlist?: string[] } }>(
        `${ep(eutils, '/entrez/eutils/esearch.fcgi')}?db=gds&term=${encodeURIComponent(query)}&retmax=${n}&retmode=json`,
      );
      const ids = s?.esearchresult?.idlist || [];
      if (!ids.length) return [];
      const sum = await fetchJson<{ result?: Record<string, Record<string, unknown>> }>(
        `${ep(eutils, '/entrez/eutils/esummary.fcgi')}?db=gds&id=${ids.join(',')}&retmode=json`,
      );
      return ids
        .map((id) => {
          const rec = sum?.result?.[id];
          if (!rec) return null;
          const acc = String(rec.accession || `GDS${id}`);
          return {
            connectorId: 'geo',
            domain: 'omics' as OpenScienceConnectorDomain,
            id: acc,
            title: String(rec.title || acc),
            summary: [String(rec.taxon || ''), String(rec.gdstype || ''), String(rec.summary || '').slice(0, 200)]
              .filter(Boolean)
              .join(' · '),
            url: `${ep(h('www', 'ncbi', 'nlm', 'nih', 'gov'), '/geo/query/acc.cgi?acc=')}${acc}`,
          };
        })
        .filter((x): x is OpenScienceConnectorHit => Boolean(x));
    },
  },
];

export function listOpenScienceConnectors(): OpenScienceConnectorMeta[] {
  return CONNECTORS.map(({ id, name, domain, description, homepage }) => ({
    id,
    name,
    domain,
    description,
    homepage,
  }));
}

export async function queryOpenScienceConnectors(params: {
  query: string;
  connectorIds?: string[];
  domain?: OpenScienceConnectorDomain;
  limitPerConnector?: number;
}): Promise<{ hits: OpenScienceConnectorHit[]; queried: string[] }> {
  const q = params.query.trim();
  if (!q) return { hits: [], queried: [] };
  const limit = clamp(params.limitPerConnector ?? 4, 1, 10);

  let selected: ConnectorImpl[];
  if (params.connectorIds && params.connectorIds.length > 0) {
    const wanted = new Set(params.connectorIds.map((s) => s.toLowerCase()));
    selected = CONNECTORS.filter((c) => wanted.has(c.id));
  } else if (params.domain) {
    selected = CONNECTORS.filter((c) => c.domain === params.domain).slice(0, 4);
  } else {
    const lower = q.toLowerCase();
    const picks = new Set<string>(['europepmc']);
    if (/trial|phase|clinical|patient|nct|therapy|fda/i.test(lower)) picks.add('clinicaltrials');
    if (/drug|compound|inhibitor|smiles|ic50|molecule|chem|egfr|kinase|aspirin|ligand/i.test(lower)) {
      picks.add('chembl');
      picks.add('pubchem');
    }
    if (/protein|fold|pdb|structure|uniprot|receptor|enzyme|antibody|binder/i.test(lower)) {
      picks.add('uniprot');
      picks.add('rcsb-pdb');
    }
    if (/gene|variant|mutation|crispr|snp|clinvar|brca|tp53|genome|dna|rna/i.test(lower)) {
      picks.add('mygene');
      picks.add('clinvar');
    }
    if (/pathway|target|interaction|signaling|reactome|string/i.test(lower)) {
      picks.add('opentargets');
      picks.add('reactome');
    }
    if (/scrna|rnaseq|expression|geo|single.?cell|transcriptom/i.test(lower)) {
      picks.add('geo');
    }
    if (/arxiv|transformer|llm|physics|quantum|math|algorithm|benchmark/i.test(lower)) {
      picks.add('arxiv');
      picks.add('openalex');
    }
    if (picks.size === 1) {
      picks.add('openalex');
      picks.add('opentargets');
    }
    selected = CONNECTORS.filter((c) => picks.has(c.id));
  }

  const results = await Promise.all(
    selected.map(async (c) => {
      try {
        return await c.search(q, limit);
      } catch {
        return [] as OpenScienceConnectorHit[];
      }
    }),
  );

  return {
    hits: results.flat(),
    queried: selected.map((c) => c.id),
  };
}

// ================= OPENSCIENCE BUNDLED SKILLS LIBRARY =================
const SKILL_ROOTS = [
  'D:\\Ages\\reference-repos\\OpenScience\\backend\\cli\\skills',
  'D:\\Ages\\Aegis Science Source\\skills',
];

let cachedSkills: Array<OpenScienceSkillMeta & { fullPath: string }> | null = null;

function parseSkillFrontmatter(raw: string, fallbackName: string): { name: string; description: string } {
  const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) {
    const firstHeading = raw.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackName;
    const firstPara = raw.replace(/^#.*$/gm, '').trim().split(/\r?\n\r?\n/)[0]?.slice(0, 180) || '';
    return { name: firstHeading, description: firstPara };
  }
  const block = fm[1];
  const name = block.match(/^name:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim() || fallbackName;
  let description = '';
  const descSingle = block.match(/^description:\s*["']?([^>|"'\r\n].+?)["']?\s*$/m)?.[1];
  if (descSingle) {
    description = descSingle.trim();
  } else {
    const descMulti = block.match(/^description:\s*[>|]-?\r?\n((?:[ \t]+.+\r?\n?)+)/m)?.[1];
    if (descMulti) description = descMulti.replace(/\s+/g, ' ').trim();
  }
  return { name, description: description.slice(0, 260) };
}

export function listOpenScienceSkills(forceRefresh = false): OpenScienceSkillMeta[] {
  if (cachedSkills && !forceRefresh) {
    return cachedSkills.map(({ fullPath: _fp, ...meta }) => meta);
  }
  const out: Array<OpenScienceSkillMeta & { fullPath: string }> = [];
  const seen = new Set<string>();

  const walk = (rootDir: string, dir: string, depth: number) => {
    if (depth > 3 || !existsSync(dir)) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        const skillMd = join(full, 'SKILL.md');
        if (existsSync(skillMd)) {
          const rel = relative(rootDir, full).replace(/\\/g, '/');
          const parts = rel.split('/');
          const category = parts.length > 1 ? parts[0] : 'scientific';
          const id = rel.toLowerCase();
          if (!seen.has(id)) {
            seen.add(id);
            try {
              const raw = readFileSync(skillMd, 'utf8').slice(0, 2500);
              const { name, description } = parseSkillFrontmatter(raw, parts[parts.length - 1]);
              out.push({
                id,
                name,
                category,
                description: description || `${category} scientific skill protocol`,
                relPath: rel,
                fullPath: skillMd,
              });
            } catch {}
          }
        } else {
          walk(rootDir, full, depth + 1);
        }
      }
    }
  };

  for (const root of SKILL_ROOTS) {
    walk(root, root, 0);
  }

  out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  cachedSkills = out;
  return out.map(({ fullPath: _fp, ...meta }) => meta);
}

export function readOpenScienceSkillContent(skillId: string): { meta: OpenScienceSkillMeta; content: string } | null {
  if (!cachedSkills) listOpenScienceSkills();
  const target = cachedSkills?.find(
    (s) => s.id === skillId.toLowerCase() || s.name.toLowerCase() === skillId.toLowerCase(),
  );
  if (!target || !existsSync(target.fullPath)) return null;
  try {
    const content = readFileSync(target.fullPath, 'utf8');
    const { fullPath: _fp, ...meta } = target;
    return { meta, content: content.slice(0, 14000) };
  } catch {
    return null;
  }
}

// ================= NVIDIA BIONEMO 10-ADAPTER REGISTRY =================
export const BIONEMO_ADAPTERS: BioNeMoAdapterMeta[] = [
  {
    id: 'boltz2',
    name: 'Boltz-2',
    category: 'Structure Prediction',
    endpoint: ep(NIM_HOST, '/v1/biology/mit/boltz2/predict'),
    apiSchemaVersion: 'api-schema-1.5.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/mit-boltz2-infer'),
    description: 'Biomolecular complex structure & binding affinity prediction (proteins, ligands, nucleic acids).',
    samplePayload: {
      polymers: [{ id: 'A', molecule_type: 'protein', sequence: 'MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHFDLSH' }],
      recycling_steps: 3,
      sampling_steps: 50,
    },
  },
  {
    id: 'openfold3',
    name: 'OpenFold3',
    category: 'Structure Prediction',
    endpoint: ep(NIM_HOST, '/v1/biology/openfold/openfold3/predict'),
    apiSchemaVersion: 'api-schema-1.0.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/openfold-openfold3-infer'),
    description: 'Open-weights AF3-class biomolecular complex structure prediction.',
    samplePayload: {
      inputs: [{ input_id: 'complex_1', molecules: [{ type: 'protein', id: 'A', sequence: 'MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG' }] }],
    },
  },
  {
    id: 'openfold2',
    name: 'OpenFold2',
    category: 'Structure Prediction',
    endpoint: ep(NIM_HOST, '/v1/biology/openfold/openfold2/predict-structure-from-msa-and-template'),
    apiSchemaVersion: 'api-schema-2.1.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/openfold-openfold2-infer'),
    description: 'Protein 3D structure prediction from MSA & structural templates.',
    samplePayload: { sequence: 'MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHFDLSH' },
  },
  {
    id: 'diffdock',
    name: 'DiffDock',
    category: 'Molecular Docking',
    endpoint: ep(NIM_HOST, '/v1/biology/mit/diffdock'),
    apiSchemaVersion: 'api-schema-2.3.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/mit-diffdock-infer'),
    description: 'Diffusion-based blind protein-ligand molecular docking.',
    samplePayload: { ligand: 'CC(=O)Oc1ccccc1C(=O)O', ligand_file_type: 'smiles', num_poses: 5 },
  },
  {
    id: 'evo2',
    name: 'Evo 2 (40B)',
    category: 'Genomic Foundation',
    endpoint: ep(NIM_HOST, '/v1/biology/arc/evo2-40b/generate'),
    apiSchemaVersion: 'api-schema-1.0.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/arc-evo2-40b-infer'),
    description: 'DNA foundation model for genomic sequence generation & zero-shot variant effect scoring.',
    samplePayload: { sequence: 'ATGCGATCGTTAGCTAGCTAGCGAATTCCG', num_tokens: 64, temperature: 0.7 },
  },
  {
    id: 'genmol',
    name: 'GenMol',
    category: 'De Novo Chemistry',
    endpoint: ep(NIM_HOST, '/v1/biology/nvidia/genmol/generate'),
    apiSchemaVersion: 'api-schema-1.0.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/nvidia-genmol-infer'),
    description: 'Fragment-based masked diffusion small-molecule generator.',
    samplePayload: { smiles: 'c1ccccc1[*{1-3}]', num_molecules: 10, temperature: 1.0 },
  },
  {
    id: 'molmim',
    name: 'MolMIM',
    category: 'De Novo Chemistry',
    endpoint: ep(NIM_HOST, '/v1/biology/nvidia/molmim/generate'),
    apiSchemaVersion: 'api-schema-0.0.1',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/nvidia-molmim-infer'),
    description: 'Controlled molecular optimization in latent space (QED, LogP, Tanimoto).',
    samplePayload: { smi: 'CC(=O)Oc1ccccc1C(=O)O', num_molecules: 8, property_name: 'QED' },
  },
  {
    id: 'msa-search',
    name: 'ColabFold MSA Search',
    category: 'Sequence Alignment',
    endpoint: ep(NIM_HOST, '/v1/biology/colabfold/msa-search/predict'),
    apiSchemaVersion: 'api-schema-1.2.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/colabfold-msa-search-infer'),
    description: 'GPU-accelerated MMseqs2 multiple sequence alignment search for folding.',
    samplePayload: { sequence: 'MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHFDLSH' },
  },
  {
    id: 'proteinmpnn',
    name: 'ProteinMPNN',
    category: 'Protein Design',
    endpoint: ep(NIM_HOST, '/v1/biology/ipd/proteinmpnn/predict'),
    apiSchemaVersion: 'api-schema-1.1.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/ipd-proteinmpnn-infer'),
    description: 'Inverse folding sequence design for target protein 3D backbones.',
    samplePayload: { num_seq_per_target: 4, sampling_temp: [0.1] },
  },
  {
    id: 'rfdiffusion',
    name: 'RFdiffusion',
    category: 'Protein Design',
    endpoint: ep(NIM_HOST, '/v1/biology/ipd/rfdiffusion/generate'),
    apiSchemaVersion: 'api-schema-2.3.0',
    docs: ep(NIM_DOCS_HOST, '/nim/reference/ipd-rfdiffusion-infer'),
    description: 'De novo protein binder & scaffold backbone generation via diffusion.',
    samplePayload: { contigs: 'A1-80/0 60-80', diffusion_steps: 15 },
  },
];
