export type ProviderProtocol = 'openai' | 'anthropic' | 'gemini' | 'ollama';

export interface ProviderDefinition {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  modelsPath: string;
  requiresKey: boolean;
  isLocal?: boolean;
  isStealth?: boolean;
  pinned?: boolean;
  description: string;
  tags: string[];
  defaultModels: ModelDescriptor[];
  fallbackNote?: string;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  vision?: boolean;
  tools?: boolean;
  free?: boolean;
  contextLength?: number;
}

export interface ProviderConfig {
  providerId: string;
  apiKey: string;
  baseUrl?: string;
  selectedModel: string;
  visionModel?: string;
  threeDModel?: string;
  keylessMode?: boolean;
}

export interface MemoryItem {
  id: string;
  tier: 'short' | 'long';
  category: 'fact' | 'preference' | 'project' | 'episodic' | 'asset' | 'lesson';
  title: string;
  content: string;
  source: string;
  pinned: boolean;
  tags: string[];
  score?: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeEdge {
  id: string;
  sourceEntity: string;
  relation: string;
  targetEntity: string;
  context: string;
  confidence: number;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  title: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  modality: 'text' | 'voice' | 'overlay';
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface VoiceTranscript {
  id: string;
  threadId: string | null;
  speaker: 'user' | 'ages';
  language: string;
  text: string;
  engine: string;
  durationMs: number;
  createdAt: string;
}

export type PrimitiveShape =
  | 'box'
  | 'rounded_box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'capsule'
  | 'ring'
  | 'tube'
  | 'ellipsoid'
  | 'lathe_cutaway'
  | 'tube_curve'
  | 'sculpted_organic'
  | 'beveled_extrude'
  | 'radial_array'
  | 'linear_array'
  | 'flow_stream'
  | 'helix_ribbon'
  | 'base_pair_rungs'
  | 'coiled_coil'
  | 'beta_sheet_arrow'
  | 'nurbs_ribbon'
  | 'curve_extra'
  | 'fuselage_cone'
  | 'wing_swept'
  | 'stabilizer_fin'
  | 'canopy_capsule'
  | 'torus_nozzle';

export type ProceduralTexturePreset =
  | 'none'
  | 'brushed_metal'
  | 'carbon_fiber'
  | 'cortical_gyri'
  | 'cerebellum_folia'
  | 'silicon_die'
  | 'pcb_traces'
  | 'myelin_organic'
  | 'thermal_glow'
  | 'glass_housing';

export interface ThreeDPartSpec {
  id: string;
  name: string;
  shape: PrimitiveShape;
  position: [number, number, number];
  rotation?: [number, number, number];
  scale: [number, number, number];
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
  metalness?: number;
  roughness?: number;
  opacity?: number;
  transmission?: number;
  texture?: ProceduralTexturePreset;
  cutawayGroup?: 'outer' | 'core' | 'flow';
  /** Parametric shape payload for high-detail engineering & organic geometry */
  geometryData?: {
    /** [radius, y] pairs for lathe_cutaway revolutions */
    profile?: Array<[number, number]>;
    /** Sweep angles in radians [start, length] for sealed cutaway shells */
    arc?: [number, number];
    /** Axis of revolution ('x' | 'y' | 'z') */
    axis?: 'x' | 'y' | 'z';
    /** 3D control points for tube_curve or flow_stream */
    curvePoints?: Array<[number, number, number]>;
    /** Tube or particle radius */
    tubeRadius?: number;
    /** 2D polygon points for beveled_extrude */
    polygon?: Array<[number, number]>;
    depth?: number;
    bevel?: number;
    /** Instanced radial_array / linear_array configuration */
    count?: number;
    radius?: number;
    twist?: number;
    pitch?: number;
    itemScale?: [number, number, number];
    itemShape?: 'blade' | 'box' | 'cylinder' | 'sphere' | 'capsule';
    grid?: [number, number, number];
    spacing?: [number, number, number];
    /** Organic displacement parameters for sculpted_organic (gyri/sulci/cells) */
    displacement?: {
      kind: 'gyri' | 'folia' | 'soma' | 'dendrite' | 'ridge';
      frequency: number;
      amplitude: number;
      seed?: number;
      fissure?: boolean;
      hemisphere?: 'left' | 'right' | 'both';
    };
    /** Flow stream particles */
    particleCount?: number;
    flowColorEnd?: string;
  };
  animation?: {
    type: 'spin_x' | 'spin_y' | 'spin_z' | 'pulse' | 'float' | 'orbit' | 'flow_x' | 'flow_curve';
    speed: number;
    amplitude?: number;
  };
  description: string;
  cameraOffset?: [number, number, number];
  followUps?: string[];
  /** Real-time hierarchical drill-down into microscopic/internal sub-scene */
  deepDive?: {
    prompt: string;
    label: string;
    scaleLabel: string;
  };
}

export interface ThreeDSceneSpec {
  id: string;
  slug: string;
  title: string;
  summary: string;
  template: 'turbofan' | 'brain' | 'neurons' | 'heart' | 'gearbox' | 'cpu' | 'cpu_core' | 'dna' | 'slam_bot' | 'custom';
  styleDefault: 'sketchy' | 'pbr';
  scaleLabel?: string;
  parentSceneSlug?: string;
  glbUrl?: string;
  tags: string[];
  parts: ThreeDPartSpec[];
  walkthrough: Array<{
    step: number;
    partId: string;
    title: string;
    narration: string;
    followUpQuestion: string;
  }>;
  cached?: boolean;
  source?: 'cache' | 'builtin' | 'llm' | 'glb';
  createdAt?: string;
}

export interface Sketch2DStep {
  id: string;
  kind: 'rect' | 'ellipse' | 'circle' | 'line' | 'arrow' | 'text' | 'highlight' | 'curve';
  x: number;
  y: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  label?: string;
  color: string;
  fill?: string;
  note?: string;
}

export interface Sketch2DNote {
  label: string;
  detail: string;
  color: string;
  /** Anchor in the diagram's viewBox coordinates. */
  anchor?: [number, number];
}

export interface Sketch2DSpec {
  id: string;
  title: string;
  summary: string;
  steps: Sketch2DStep[];
  followUps: string[];
  /** Optional colour-notations returned alongside a Gemini drawing. */
  diagramNotes?: Sketch2DNote[];
  /** Optional SVG viewBox for Gemini drawings (e.g. `0 0 1000 640`). */
  diagramViewBox?: string;
}

export interface AgesToolDefinition {
  name: string;
  category:
    | 'desktop_uia'
    | 'ages_browser'
    | 'overlay_3d'
    | 'memory'
    | 'filesystem_shell'
    | 'subagents_harness'
    | 'mcp_gws_plugins';
  description: string;
  risk: 'read' | 'write' | 'destructive';
  requiresApproval: boolean;
  visionFree?: boolean;
  parameters: Record<string, string>;
}

export interface SubagentCharter {
  id: string;
  name: string;
  role: string;
  description: string;
  tools: string[];
  filePath: string;
  content: string;
}

export interface SubagentRun {
  id: string;
  agentId: string;
  parentRunId: string | null;
  objective: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  result: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMailMessage {
  id: string;
  fromAgent: string;
  toAgent: string;
  cc?: string[];
  bcc?: string[];
  replyToId?: string | null;
  markdownPath?: string;
  subject: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export type AgentPerspective =
  | 'operator'
  | 'skeptic'
  | 'visionary'
  | 'customer'
  | 'finance'
  | 'zero-user-auto';

export type AgentBotArchetype = 'scout' | 'coder' | 'sentinel' | 'librarian' | 'custom';

export interface AgentBotRecord {
  id: string;
  name: string;
  parentAgentId: string;
  archetype: AgentBotArchetype;
  perspective: AgentPerspective;
  description: string;
  taxRatePct: number;
  tokensUsed: number;
  taxAccruedTokens: number;
  status: 'active' | 'idle' | 'paused';
  intervalSec: number;
  lastAction: string;
  lastRunAt: string | null;
  createdAt: string;
}

export interface BackgroundJobRecord {
  id: string;
  agentId: string;
  botId: string | null;
  title: string;
  objective: string;
  perspective: AgentPerspective;
  progress: number;
  currentAction: string;
  status: 'queued' | 'running' | 'completed' | 'paused' | 'failed';
  estimatedTokens: number;
  taxTokens: number;
  output: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTaxSummary {
  totalTokensUsed: number;
  totalTaxTokens: number;
  effectiveTaxRatePct: number;
  activeBotsCount: number;
  runningJobsCount: number;
  byAgent: Array<{
    agentId: string;
    tokensUsed: number;
    taxTokens: number;
    jobsCount: number;
    botsCount: number;
  }>;
}

export type ScienceTrack = 'alpha' | 'gemini' | 'beta';

export type ScienceDomain =
  | 'biomedical'
  | 'clinical'
  | 'genomics'
  | 'chemistry'
  | 'structural-biology'
  | 'general-science';

export interface ScienceCitation {
  id: string;
  source: 'pubmed' | 'europepmc' | 'clinicaltrials' | 'opentargets' | 'chembl' | 'freepi-web';
  externalId: string;
  title: string;
  authorsOrSponsor: string;
  yearOrStatus: string;
  url: string;
  abstractOrSummary: string;
  verified: boolean;
}

export interface ScienceArtifact {
  id: string;
  experimentId: string;
  kind: 'protocol' | 'code' | 'table' | 'verification' | 'report';
  title: string;
  language: string;
  content: string;
  provenanceNote: string;
  createdAt: string;
}

export interface ScienceExperiment {
  id: string;
  title: string;
  track: ScienceTrack;
  domain: ScienceDomain;
  hypothesis: string;
  protocolSummary: string;
  status: 'active' | 'verifying' | 'completed';
  verificationScore: number;
  citations: ScienceCitation[];
  artifacts: ScienceArtifact[];
  createdAt: string;
  updatedAt: string;
}

export interface ScienceVerificationReport {
  ok: boolean;
  experimentId: string;
  track: ScienceTrack;
  groundedClaims: number;
  ungroundedFlags: string[];
  citationsCount: number;
  verificationScore: number;
  reviewerPerspective: AgentPerspective;
  summary: string;
  checkedAt: string;
}

export interface ScienceJournalRecord {
  id: string;
  title: string;
  journalName: string;
  publicationDate: string;
  pmidOrDoi: string;
  studyType: 'rct' | 'cohort' | 'meta-analysis' | 'preprint' | 'case-series';
  sampleSize?: number;
  effectSummary: string;
  limitations: string;
  url: string;
  experimentId?: string | null;
  createdAt: string;
}

export interface PaperReproductionRun {
  id: string;
  paperTitle: string;
  sourceRef: string;
  track: ScienceTrack;
  stages: Array<{
    stage: 'ingest_spec' | 'hypothesis_map' | 'env_plan' | 'code_synthesis' | 'sandbox_run' | 'claim_audit';
    title: string;
    agentRole: string;
    status: 'completed' | 'active' | 'verified';
    detail: string;
  }>;
  reproductionScript: string;
  executionOutput?: string | null;
  verifiedScore: number;
  experimentId?: string | null;
  projectId?: string | null;
  createdAt: string;
}

export interface ScienceVersionRecord {
  id: string;
  projectId: string;
  versionTag: string;
  label: string;
  track: ScienceTrack;
  domain: ScienceDomain;
  summary: string;
  snapshotJson: string;
  createdAt: string;
}

export interface ScienceProject {
  id: string;
  name: string;
  code: string;
  track: ScienceTrack;
  domain: ScienceDomain;
  description: string;
  workspacePath: string;
  status: 'active' | 'archived';
  latestVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScientificSoftwareItem {
  id: string;
  name: string;
  category: 'compute' | 'biomodels' | 'chemistry' | 'literature_clinical' | 'numerical_suite';
  available: boolean;
  pathOrEndpoint: string;
  notes: string;
}

export interface ScienceArtifactAnnotation {
  id: string;
  projectId: string;
  experimentId?: string | null;
  artifactTitle: string;
  versionTag: string;
  note: string;
  createdAt: string;
}

export interface ScienceComputeJob {
  id: string;
  projectId: string;
  experimentId?: string | null;
  targetBackend: 'local-4325' | 'micromamba-env' | 'r-env' | 'modal-gpu' | 'ssh-cluster';
  commandOrScript: string;
  status: 'running' | 'completed' | 'failed';
  stdout: string;
  stderr: string;
  durationMs: number;
  createdAt: string;
}

export interface ScienceLiteratureEntry {
  id: string;
  projectId: string;
  experimentId?: string | null;
  source: 'pubmed' | 'europepmc' | 'clinicaltrials' | 'opentargets' | 'chembl' | 'freepi-web' | 'crossref' | 'openalex';
  externalId: string;
  title: string;
  authorsOrSponsor: string;
  yearOrStatus: string;
  url: string;
  abstractOrSummary: string;
  evidenceTier: 'landmark-rct' | 'clinical-trial' | 'peer-reviewed' | 'preprint' | 'target-graph' | 'web-source';
  verified: boolean;
  createdAt: string;
}

export interface ScienceAuditLogEntry {
  id: string;
  projectId: string;
  experimentId?: string | null;
  action: 'project_created' | 'version_snapshotted' | 'literature_query' | 'reproduction_run' | 'compute_exec' | 'provenance_audit' | 'journal_logged';
  perspective: AgentPerspective;
  scoreImpact: number;
  summary: string;
  createdAt: string;
}

export interface ScienceTraceStep {
  kind: 'plan' | 'connector' | 'skill' | 'file_read' | 'file_write' | 'kernel' | 'bionemo' | 'audit';
  label: string;
  detail: string;
  status: 'ok' | 'running' | 'error';
  meta?: Record<string, unknown>;
}

export interface ScienceProjectChat {
  id: string;
  projectId: string;
  title: string;
  mode: 'research' | 'plan';
  perspective: AgentPerspective;
  activeSkills: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ScienceChatMessage {
  id: string;
  chatId: string;
  projectId: string;
  role: 'user' | 'assistant';
  content: string;
  trace: ScienceTraceStep[];
  citations: ScienceCitation[];
  filesTouched: string[];
  model?: string;
  createdAt: string;
}

export interface ScienceFileEntry {
  name: string;
  relPath: string;
  kind: 'file' | 'dir';
  size: number;
  ext: string;
  updatedAt: string;
}

export type OpenScienceConnectorDomain =
  | 'literature'
  | 'proteomics'
  | 'chemistry'
  | 'genomics'
  | 'pathways'
  | 'omics';

export interface OpenScienceConnectorMeta {
  id: string;
  name: string;
  domain: OpenScienceConnectorDomain;
  description: string;
  homepage: string;
}

export interface OpenScienceConnectorHit {
  connectorId: string;
  domain: OpenScienceConnectorDomain;
  id: string;
  title: string;
  summary: string;
  url: string;
  score?: number;
  extra?: Record<string, unknown>;
}

export interface OpenScienceSkillMeta {
  id: string;
  name: string;
  category: string;
  description: string;
  relPath: string;
}

export interface BioNeMoAdapterMeta {
  id: string;
  name: string;
  category: string;
  endpoint: string;
  apiSchemaVersion: string;
  docs: string;
  description: string;
  samplePayload: Record<string, unknown>;
}

export interface DroppedFileRecord {
  id: string;
  name: string;
  originalPath: string;
  storedPath: string;
  size: number;
  mime: string;
  sha256: string;
  isDuplicate: boolean;
  source: 'notch' | 'workspace' | 'agent';
  ragIndexed: boolean;
  textPreview: string;
  createdAt: string;
}

export interface VaultSecretRecord {
  id: string;
  label: string;
  service: string;
  username: string;
  secretMasked: string;
  notes?: string;
  updatedAt: string;
}

export interface SessionBridgeRecord {
  id: string;
  provider: 'gemini-web' | 'chatgpt-web' | 'cloudflare-mcp' | 'custom';
  label: string;
  sessionIdMasked: string;
  endpointUrl?: string;
  connected: boolean;
  updatedAt: string;
}

export interface MediaPlaybackState {
  playing: boolean;
  sourceApp: string;
  title: string;
  artist: string;
  album: string;
  thumbnailUrl?: string;
  relatedArt?: Array<{ title: string; artist: string; thumbnailUrl: string }>;
  positionSec: number;
  durationSec: number;
  syncedLyrics?: Array<{ timeSec: number; text: string }>;
  plainLyrics?: string;
  updatedAt: string;
}

export interface WebSearchResultItem {
  rank: number;
  title: string;
  url: string;
  domain: string;
  favicon: string;
  snippet: string;
  sponsored?: boolean;
}

export interface WebSearchResponse {
  ok: boolean;
  query: string;
  provider: string;
  elapsedMs: number;
  results: WebSearchResultItem[];
  error?: string;
}

export interface NotchSettingsConfig {
  style: 'attached' | 'floating';
  glassOpacity: number;
  enableMediaWidget: boolean;
  enableLyrics: boolean;
  enableCalendarWidget: boolean;
  enableTelemetryWidget: boolean;
  enableTasksWidget: boolean;
  enableFileTray: boolean;
  spotifyClientId?: string;
}

export type EdgeLightingPreset = 'phase_adaptive' | 'rainbow_flow' | 'aurora' | 'pulse' | 'custom_solid';

export interface EdgeLightingSettings {
  enabled: boolean;
  preset: EdgeLightingPreset;
  customColor: string;
  phaseColors: {
    listening: string;
    thinking: string;
    working: string;
    speaking: string;
  };
  intensity: number;
  thickness: number;
  animationSpeed: number;
  fullscreenAmbilight: boolean;
  videoEnhancerEnabled: boolean;
  videoEnhancerMode: 'svg' | 'webgl2';
  videoEnhancerStrength: number;
}

export interface ScheduleItem {
  id: string;
  dateKey: string;
  timeLabel: string;
  title: string;
  kind: 'reminder' | 'event' | 'task';
  completed: boolean;
  createdAt: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
  description: string;
  status?: string;
}

export interface PluginConfig {
  id: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  version: string;
}

export interface ModelRoleAssignment {
  providerId: string;
  model: string;
}

export interface ModelRoutingRoles {
  daily: ModelRoleAssignment;
  vision: ModelRoleAssignment;
  visual3d: ModelRoleAssignment & {
    useGeminiWebBridge?: boolean;
    /** Gemini Web model label shown in gemini.google.com's model menu (Neon, Hydrogen, Argon, Carbon, Pro...). */
    geminiWebModel?: string;
    /** Gemini Web thinking level: Low | Medium | High | xHigh. */
    geminiWebThinking?: string;
  };
  coding: ModelRoleAssignment;
}

export interface AppSettings {
  activeProviderId: string;
  providers: Record<string, ProviderConfig>;
  modelRoles?: ModelRoutingRoles;
  oauthBrokerUrl?: string;
  hotkey: string;
  fallbackHotkey: string;
  renderStyleDefault: 'sketchy' | 'pbr';
  shareScreenEnabled: boolean;
  wakeWord: {
    phrase: string;
    enabled: boolean;
    threshold: number;
    enrolledSamples: number;
    onnxModelReady: boolean;
  };
  voice: {
    sttEngine: 'faster-whisper-turbo' | 'indic-conformer' | 'groq-whisper' | 'web-speech';
    ttsEngine: 'edge-tts-in' | 'qwen3-tts' | 'kokoro-82m' | 'chatterbox-multilingual' | 'web-speech';
    language: 'auto-in' | 'en-IN' | 'hi-IN' | 'hinglish';
    voiceName: string;
    gpuDevice: string;
    bargeInEnabled: boolean;
  };
  browserMode: 'embedded' | 'window';
  computerUseMode: 'uia-first' | 'vision-only';
  permissions: {
    desktopControl: boolean;
    browserControl: boolean;
    shellExecution: boolean;
    fileWrites: boolean;
    googleWorkspace: boolean;
    confirmDestructive: boolean;
    /**
     * When true, the user has explicitly allowed every action (the "Allow all" choice).
     * Aegis then stops raising confirmation popups and executes straight away.
     */
    autoApproveAll: boolean;
  };
  notch?: NotchSettingsConfig;
  edgeLighting?: EdgeLightingSettings;
  rssFeeds?: string[];
  ragEnabled?: boolean;
  userProfile?: {
    name?: string;
    email?: string;
    role?: 'judge' | 'user' | 'admin';
    // 'local' means "no account" — the desktop app is not gated behind a login.
    authMethod?: 'google' | 'password' | 'hackathon-judge' | 'local';
    cursorColor?: string;
    theme?: 'obsidian-coral' | 'midnight-blue' | 'emerald-dark' | 'clean-light';
    launchAtLogin?: boolean;
    introVideoSeen?: boolean;
  };
  onboardingCompleted: boolean;
}
