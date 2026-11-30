import type { PrimitiveShape, Sketch2DSpec, Sketch2DStep, ThreeDPartSpec, ThreeDSceneSpec } from './types.js';

export type PlanKind = 'process' | 'anatomy' | 'assembly' | 'comparison' | 'cycle' | 'forces' | 'hierarchy';
export type PlanForm = 'block' | 'chip' | 'board' | 'ring' | 'tube' | 'sphere' | 'panel' | 'flow' | 'pin' | 'screen';

export interface SemanticPlanPart {
  name: string;
  note: string;
  form: PlanForm;
}

export interface SemanticVisualPlan {
  kind: PlanKind;
  title: string;
  summary: string;
  parts: SemanticPlanPart[];
}

export const SIGHTLINE_PLAN_SYSTEM_PROMPT = `You are Ages' Visual Scene Planner (inspired by Sightline).
Analyze the user's request, the attached screen capture/crop, and any OCR text.
Describe MEANING ONLY — never invent pixel coordinates, 3D coordinates, colors, or HTML.
Return ONLY one valid JSON object with this exact schema:
{
  "kind": "process" | "anatomy" | "assembly" | "comparison" | "cycle" | "forces" | "hierarchy",
  "title": "Concise specific title of what is actually shown (max 60 chars)",
  "summary": "Clear 2-3 sentence explanation of the exact code, architecture, UI, or concept visible.",
  "parts": [
    {
      "name": "Specific component or step name (max 28 chars)",
      "note": "Concrete 1-sentence explanation grounded in the visible code/image (max 95 chars)",
      "form": "block" | "chip" | "board" | "ring" | "tube" | "sphere" | "panel" | "flow" | "pin" | "screen"
    }
  ]
}
Rules:
- Provide 3 to 6 parts in logical explanatory order.
- Ground every part in the ACTUAL image/code (e.g. for PyTorch CausalSelfAttention: "Input Tensor (B,T,C)", "QKV Linear Projection", "Multi-Head Split", "Causal Tril Mask", "Softmax Attention", "Output Projection").
- NEVER output generic placeholders like "Input Stage", "Core Process", or "Output / Action".`;

const VALID_KINDS = new Set<PlanKind>(['process', 'anatomy', 'assembly', 'comparison', 'cycle', 'forces', 'hierarchy']);
const VALID_FORMS = new Set<PlanForm>(['block', 'chip', 'board', 'ring', 'tube', 'sphere', 'panel', 'flow', 'pin', 'screen']);

const KIND_ALIAS: Record<string, PlanKind> = {
  flowchart: 'process',
  workflow: 'process',
  flow: 'process',
  pipeline: 'process',
  diagram: 'process',
  steps: 'process',
  sequence: 'process',
  tree: 'hierarchy',
  network: 'hierarchy',
  system: 'anatomy',
  structure: 'anatomy',
  parts: 'anatomy',
  compare: 'comparison',
  force: 'forces',
  circular: 'cycle',
  loop: 'cycle',
  build: 'assembly',
  physical: 'assembly',
};

const FORM_ALIAS: Record<string, PlanForm> = {
  box: 'block',
  cube: 'block',
  rectangle: 'panel',
  rect: 'panel',
  cylinder: 'tube',
  cone: 'pin',
  torus: 'ring',
  disk: 'ring',
  line: 'flow',
  arrow: 'flow',
  circle: 'sphere',
  module: 'chip',
  plate: 'board',
  matrix: 'panel',
  tensor: 'block',
};

const PALETTE = [
  { hex: '#38bdf8', fill: 'rgba(56, 189, 248, 0.22)', ink: '#0c4a6e' },
  { hex: '#d96b52', fill: 'rgba(217, 107, 82, 0.22)', ink: '#7c2d12' },
  { hex: '#4ade80', fill: 'rgba(74, 222, 128, 0.22)', ink: '#14532d' },
  { hex: '#a78bfa', fill: 'rgba(167, 139, 250, 0.22)', ink: '#3b0764' },
  { hex: '#f5b544', fill: 'rgba(245, 181, 68, 0.24)', ink: '#78350f' },
  { hex: '#2dd4bf', fill: 'rgba(45, 212, 191, 0.22)', ink: '#134e4a' },
];

export function parseSemanticPlan(rawText: string): SemanticVisualPlan | null {
  try {
    const cleaned = rawText
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first < 0 || last <= first) return null;
    const obj = JSON.parse(cleaned.slice(first, last + 1)) as Record<string, unknown>;

    const rawKind = String(obj.kind || obj.type || 'process').toLowerCase().trim();
    const kind: PlanKind = VALID_KINDS.has(rawKind as PlanKind)
      ? (rawKind as PlanKind)
      : KIND_ALIAS[rawKind] || 'process';

    const title = String(obj.title || obj.name || obj.subject || '').trim().slice(0, 72);
    const summary = String(obj.summary || obj.description || obj.explanation || '').trim().slice(0, 320);

    const rawEntries = (obj.parts ?? obj.steps ?? obj.nodes ?? obj.components ?? obj.items) as unknown[];
    if (!Array.isArray(rawEntries) || rawEntries.length < 2) return null;

    const seen = new Set<string>();
    const parts: SemanticPlanPart[] = [];
    for (let i = 0; i < rawEntries.length && parts.length < 6; i++) {
      const entry = rawEntries[i];
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const name = String(e.name || e.label || e.title || '').trim().slice(0, 32);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const note = String(e.note || e.description || e.detail || '').trim().slice(0, 110);
      const rawForm = String(e.form || e.shape || e.kind || 'block').toLowerCase().trim();
      const form: PlanForm = VALID_FORMS.has(rawForm as PlanForm)
        ? (rawForm as PlanForm)
        : FORM_ALIAS[rawForm] || (['block', 'chip', 'panel', 'ring', 'tube', 'sphere'][i % 6] as PlanForm);
      parts.push({ name, note, form });
    }

    if (!title || parts.length < 2) return null;
    return { kind, title, summary: summary || `Structured visual breakdown of ${title}.`, parts };
  } catch {
    return null;
  }
}

/** Deterministically compiles a SemanticVisualPlan into a clean, zero-overlap 2D Schematic (800x500 canvas). */
export function compilePlanTo2D(plan: SemanticVisualPlan): Sketch2DSpec {
  const steps: Sketch2DStep[] = [];
  const n = plan.parts.length;

  if (plan.kind === 'cycle' && n >= 3) {
    const cx = 400;
    const cy = 248;
    const rx = 250;
    const ry = 138;
    const coords = plan.parts.map((_, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      return { x: Math.round(cx + Math.cos(a) * rx - 82), y: Math.round(cy + Math.sin(a) * ry - 38) };
    });
    plan.parts.forEach((p, i) => {
      const pos = coords[i];
      const next = coords[(i + 1) % n];
      const pal = PALETTE[i % PALETTE.length];
      steps.push({
        id: `s${i + 1}`,
        kind: p.form === 'ring' || p.form === 'sphere' ? 'ellipse' : 'rect',
        x: pos.x,
        y: pos.y,
        w: 164,
        h: 76,
        label: p.name,
        color: pal.hex,
        fill: pal.fill,
        note: p.note,
      });
      steps.push({
        id: `a${i + 1}`,
        kind: 'arrow',
        x: pos.x + 82,
        y: pos.y + 38,
        x2: next.x + 82,
        y2: next.y + 38,
        color: '#141418',
      });
    });
  } else {
    const cols = n <= 3 ? n : Math.ceil(n / 2);
    const boxW = cols <= 2 ? 240 : 196;
    const boxH = 92;
    const gapX = cols <= 2 ? 90 : 48;
    const totalW = cols * boxW + (cols - 1) * gapX;
    const startX = Math.round((800 - totalW) / 2);
    const rowY = n <= 3 ? [196] : [112, 294];

    const centers: Array<{ x: number; y: number; w: number; h: number }> = [];
    plan.parts.forEach((p, i) => {
      const row = i < cols ? 0 : 1;
      const colInRow = row === 0 ? i : i - cols;
      const x = startX + colInRow * (boxW + gapX);
      const y = rowY[row];
      const pal = PALETTE[i % PALETTE.length];
      centers.push({ x, y, w: boxW, h: boxH });
      steps.push({
        id: `s${i + 1}`,
        kind: p.form === 'sphere' || p.form === 'ring' ? 'ellipse' : 'rect',
        x,
        y,
        w: boxW,
        h: boxH,
        label: `${i + 1}. ${p.name}`,
        color: pal.hex,
        fill: pal.fill,
        note: p.note,
      });
    });

    for (let i = 0; i < centers.length - 1; i++) {
      const a = centers[i];
      const b = centers[i + 1];
      if (a.y === b.y) {
        steps.push({
          id: `arr-${i + 1}`,
          kind: 'arrow',
          x: a.x + a.w + 4,
          y: a.y + a.h / 2,
          x2: b.x - 6,
          y2: b.y + b.h / 2,
          color: '#141418',
        });
      } else {
        steps.push({
          id: `arr-${i + 1}`,
          kind: 'arrow',
          x: a.x + a.w / 2,
          y: a.y + a.h + 6,
          x2: b.x + b.w / 2,
          y2: b.y - 8,
          color: '#d96b52',
        });
      }
    }
  }

  return {
    id: `vis2d-${Date.now()}`,
    title: plan.title,
    summary: plan.summary,
    steps,
    followUps: [
      `Break down ${plan.parts[0]?.name || 'the first stage'} in more detail`,
      `Show ${plan.title} as an interactive 3D assembly`,
    ],
  };
}

function formToThreeShape(form: PlanForm): { shape: PrimitiveShape; scale: [number, number, number] } {
  switch (form) {
    case 'chip':
      return { shape: 'rounded_box', scale: [1.35, 0.35, 1.35] };
    case 'board':
      return { shape: 'rounded_box', scale: [1.7, 0.22, 1.3] };
    case 'ring':
      return { shape: 'torus', scale: [0.85, 0.85, 0.85] };
    case 'tube':
      return { shape: 'cylinder', scale: [0.65, 1.35, 0.65] };
    case 'sphere':
      return { shape: 'sphere', scale: [0.85, 0.85, 0.85] };
    case 'panel':
    case 'screen':
      return { shape: 'box', scale: [1.45, 1.05, 0.24] };
    case 'pin':
      return { shape: 'cone', scale: [0.65, 1.25, 0.65] };
    case 'flow':
      return { shape: 'capsule', scale: [0.45, 1.25, 0.45] };
    default:
      return { shape: 'rounded_box', scale: [1.25, 0.9, 1.05] };
  }
}

/** Deterministically compiles a SemanticVisualPlan into a clean, interactive 3D ThreeDSceneSpec. */
export function compilePlanTo3D(plan: SemanticVisualPlan, styleDefault: 'sketchy' | 'pbr' = 'pbr'): ThreeDSceneSpec {
  const n = plan.parts.length;
  const parts: ThreeDPartSpec[] = [
    {
      id: 'stage-base',
      name: `${plan.title} Base Platform`,
      shape: 'rounded_box',
      position: [0, -1.15, 0],
      scale: [Math.max(5.5, n * 1.9), 0.18, 3.8],
      color: '#1e2430',
      metalness: 0.35,
      roughness: 0.6,
      description: `Architectural base stage supporting the ${n}-part ${plan.kind} visualization.`,
    },
  ];

  plan.parts.forEach((p, i) => {
    const pal = PALETTE[i % PALETTE.length];
    const { shape, scale } = formToThreeShape(p.form);
    let position: [number, number, number];
    if (plan.kind === 'cycle' && n >= 3) {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      position = [Number((Math.cos(a) * 2.6).toFixed(2)), 0.1, Number((Math.sin(a) * 1.9).toFixed(2))];
    } else if (plan.kind === 'anatomy' || plan.kind === 'hierarchy') {
      if (i === 0) {
        position = [0, 0.25, 0];
      } else {
        const a = ((i - 1) / Math.max(1, n - 1)) * Math.PI * 2;
        position = [Number((Math.cos(a) * 2.5).toFixed(2)), 0.05, Number((Math.sin(a) * 1.8).toFixed(2))];
      }
    } else {
      const spacing = 1.95;
      const x = Number(((i - (n - 1) / 2) * spacing).toFixed(2));
      position = [x, 0.05 + (i % 2) * 0.18, (i % 2 === 0 ? 0.15 : -0.15)];
    }

    parts.push({
      id: `part-${i + 1}`,
      name: p.name,
      shape,
      position,
      scale,
      color: pal.hex,
      metalness: 0.25,
      roughness: 0.38,
      animation: p.form === 'ring' ? { type: 'spin_y', speed: 0.6 } : { type: 'float', speed: 0.8, amplitude: 0.08 },
      description: p.note || `${p.name} inside ${plan.title}.`,
    });
  });

  return {
    id: `plan3d-${Date.now()}`,
    slug: plan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48),
    title: plan.title,
    summary: plan.summary,
    template: 'custom',
    styleDefault,
    scaleLabel: `${plan.kind.toUpperCase()} · ${n} PARTS`,
    tags: [plan.kind, plan.title.toLowerCase()],
    parts,
    walkthrough: plan.parts.map((p, i) => ({
      step: i + 1,
      partId: `part-${i + 1}`,
      title: p.name,
      narration: p.note || `${p.name} in ${plan.title}.`,
      followUpQuestion: `How does ${p.name} interact with the next stage?`,
    })),
    source: 'llm',
  };
}
