import gsap from 'gsap';
import type {
  AutomationBreakpoint,
  ColorGradingConfig,
  CompositionDocument,
  CompositionVariable,
  EasePresetSpec,
  GsapAnimation,
  GsapKeyframe,
  LayerStyleSpec,
  LayerTransformSpec,
  TimelineElement,
  VisualEffectItem,
} from './motionTypes.js';

export const EASE_PRESETS: EasePresetSpec[] = [
  { id: 'linear', label: 'Linear', mode: 'curve', gsapEase: 'none', bezier: [0, 0, 1, 1] },
  { id: 'power2.out', label: 'Power2 Out (AE Ease)', mode: 'curve', gsapEase: 'power2.out', bezier: [0.22, 1, 0.36, 1] },
  { id: 'power2.inOut', label: 'Power2 InOut', mode: 'curve', gsapEase: 'power2.inOut', bezier: [0.45, 0.05, 0.55, 0.95] },
  { id: 'power3.out', label: 'Power3 Out (Swift)', mode: 'curve', gsapEase: 'power3.out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'power4.out', label: 'Power4 Out (Snap)', mode: 'curve', gsapEase: 'power4.out', bezier: [0.1, 1, 0.22, 1] },
  { id: 'sine.inOut', label: 'Sine InOut', mode: 'curve', gsapEase: 'sine.inOut', bezier: [0.37, 0, 0.63, 1] },
  { id: 'quad.in', label: 'Quad In', mode: 'curve', gsapEase: 'power1.in', bezier: [0.11, 0, 0.5, 0] },
  { id: 'cubic.inOut', label: 'Cubic InOut', mode: 'curve', gsapEase: 'power2.inOut', bezier: [0.65, 0, 0.35, 1] },
  { id: 'quart.out', label: 'Quart Out', mode: 'curve', gsapEase: 'power3.out', bezier: [0.25, 1, 0.5, 1] },
  { id: 'quint.out', label: 'Quint Out', mode: 'curve', gsapEase: 'power4.out', bezier: [0.22, 1, 0.36, 1] },
  { id: 'expo.out', label: 'Expo Out', mode: 'curve', gsapEase: 'expo.out', bezier: [0.16, 1, 0.3, 1] },
  { id: 'expo.inOut', label: 'Expo InOut', mode: 'curve', gsapEase: 'expo.inOut', bezier: [0.87, 0, 0.13, 1] },
  { id: 'circ.out', label: 'Circ Out', mode: 'curve', gsapEase: 'circ.out', bezier: [0, 0.55, 0.45, 1] },
  { id: 'back.out', label: 'Back Out (Overshoot)', mode: 'curve', gsapEase: 'back.out(1.7)', bezier: [0.34, 1.56, 0.64, 1] },
  { id: 'back.inOut', label: 'Back InOut', mode: 'curve', gsapEase: 'back.inOut(1.5)', bezier: [0.68, -0.55, 0.265, 1.55] },
  { id: 'swift.out', label: 'Swift Out', mode: 'curve', gsapEase: 'custom(M0,0 C0.19,1 0.22,1 1,1)', bezier: [0.19, 1, 0.22, 1] },
  { id: 'ae.ease', label: 'Motion Standard', mode: 'curve', gsapEase: 'custom(M0,0 C0.33,0 0.2,1 1,1)', bezier: [0.33, 0, 0.2, 1] },
  { id: 'hold', label: 'Hold (Stepped)', mode: 'curve', gsapEase: 'hold', hold: true },
  { id: 'spring.crisp', label: 'Spring Crisp', mode: 'spring', gsapEase: 'spring(0.15)', bounce: 0.15 },
  { id: 'spring.snappy', label: 'Spring Snappy', mode: 'spring', gsapEase: 'spring(0.32)', bounce: 0.32 },
  { id: 'spring.bouncy', label: 'Spring Bouncy', mode: 'spring', gsapEase: 'spring(0.55)', bounce: 0.55 },
  { id: 'spring.soft', label: 'Spring Soft', mode: 'spring', gsapEase: 'spring(0.24)', bounce: 0.24 },
  { id: 'wiggle.flow3', label: 'Wiggle Flow (3)', mode: 'wiggle', gsapEase: 'wiggle(3, easeOut)', wiggles: 3, wiggleType: 'easeOut' },
  { id: 'wiggle.flow6', label: 'Wiggle Flow (6)', mode: 'wiggle', gsapEase: 'wiggle(6, uniform)', wiggles: 6, wiggleType: 'uniform' },
  { id: 'wiggle.bounce4', label: 'Wiggle Bounce (4)', mode: 'wiggle', gsapEase: 'wiggle(4, anticipate)', wiggles: 4, wiggleType: 'anticipate' },
];

export function parseCustomBezier(easeStr: string): [number, number, number, number] | null {
  const m = easeStr.match(/C\s*(-?\d*\.?\d+)[,\s]+(-?\d*\.?\d+)[,\s]+(-?\d*\.?\d+)[,\s]+(-?\d*\.?\d+)/i);
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  }
  const found = EASE_PRESETS.find((e) => e.gsapEase === easeStr || e.id === easeStr);
  return found?.bezier ?? null;
}

function solveCubicBezierY(xTarget: number, p1x: number, p1y: number, p2x: number, p2y: number): number {
  const sampleX = (t: number) => 3 * (1 - t) * (1 - t) * t * p1x + 3 * (1 - t) * t * t * p2x + t * t * t;
  const sampleY = (t: number) => 3 * (1 - t) * (1 - t) * t * p1y + 3 * (1 - t) * t * t * p2y + t * t * t;
  let lo = 0;
  let hi = 1;
  let t = xTarget;
  for (let i = 0; i < 14; i++) {
    t = 0.5 * (lo + hi);
    const x = sampleX(t);
    if (x < xTarget) lo = t;
    else hi = t;
  }
  return sampleY(t);
}

/** Deterministic easing evaluation in [0..1] (with overshoot allowed) matching OpenMotion curve/spring/wiggle modes */
export function evaluateEase(easeStr: string | undefined, uRaw: number): number {
  const u = Math.max(0, Math.min(1, uRaw));
  if (!easeStr || easeStr === 'none' || easeStr === 'linear') return u;
  if (easeStr === 'hold') return u >= 1 ? 1 : 0;

  const springMatch = easeStr.match(/^spring\(([^)]+)\)/i);
  if (springMatch) {
    const bounce = Math.max(0.05, Math.min(0.85, Number(springMatch[1]) || 0.32));
    const omega = 8 + bounce * 18;
    const zeta = Math.max(0.12, 0.85 - bounce * 0.72);
    const decay = Math.exp(-zeta * omega * u);
    return 1 - decay * (Math.cos(omega * u) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(omega * u));
  }

  const wiggleMatch = easeStr.match(/^wiggle\(\s*(\d+)\s*(?:,\s*([^)]+))?\)/i);
  if (wiggleMatch) {
    const count = Math.max(1, Number(wiggleMatch[1]) || 3);
    const kind = (wiggleMatch[2] || 'easeOut').trim().toLowerCase();
    const env = kind === 'uniform' ? Math.sin(u * Math.PI) : 1 - u * 0.72;
    return Math.sin(u * count * Math.PI * 2) * env;
  }

  const bez = parseCustomBezier(easeStr);
  if (bez) {
    return solveCubicBezierY(u, bez[0], bez[1], bez[2], bez[3]);
  }

  try {
    const gsapParsed = gsap.parseEase(easeStr);
    if (typeof gsapParsed === 'function') return gsapParsed(u);
  } catch {
    // fallback linear
  }
  return u;
}

export function resolveAutomationAt(breakpoints: AutomationBreakpoint[], relTime: number, fallback = 1): number {
  if (!breakpoints || breakpoints.length === 0) return fallback;
  const sorted = [...breakpoints].sort((a, b) => a.time - b.time);
  if (relTime <= sorted[0].time) return sorted[0].value;
  if (relTime >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (relTime >= a.time && relTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const t = (relTime - a.time) / span;
      const tens = a.tension ?? 0;
      const curvedT = tens === 0 ? t : Math.pow(t, tens > 0 ? 1 + tens * 1.5 : 1 / (1 - tens * 1.5));
      return a.value + (b.value - a.value) * curvedT;
    }
  }
  return fallback;
}

export function resolveVariablesInText(text: string, vars: CompositionVariable[]): string {
  if (!text) return '';
  return text.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (_m, key) => {
    const found = vars.find((v) => v.id === key);
    if (!found) return `{{${key}}}`;
    const val = found.overrideValue !== undefined ? found.overrideValue : found.defaultValue;
    return String(val);
  });
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface EvaluatedLayerFrame {
  visible: boolean;
  transform: LayerTransformSpec;
  style: LayerStyleSpec;
  text: string;
  filterCss: string;
  opacityWithFades: number;
  clipProgress: number;
  arcPosition?: { x: number; y: number; tangentDeg: number };
}

function evalArcPath(anim: GsapAnimation, u: number): { x: number; y: number; tangentDeg: number } | undefined {
  const pts = anim.arcPath?.points;
  if (!anim.arcPath?.enabled || !pts || pts.length < 2) return undefined;
  const totalSegs = pts.length - 1;
  const scaled = Math.max(0, Math.min(totalSegs, u * totalSegs));
  const idx = Math.min(totalSegs - 1, Math.floor(scaled));
  const t = scaled - idx;
  const p0 = pts[Math.max(0, idx - 1)];
  const p1 = pts[idx];
  const p2 = pts[idx + 1];
  const p3 = pts[Math.min(pts.length - 1, idx + 2)];
  const curv = anim.arcPath.curviness ?? 1;
  const t2 = t * t;
  const t3 = t2 * t;
  // Catmull-Rom spline with curviness weight
  const m1x = 0.5 * curv * (p2.x - p0.x);
  const m1y = 0.5 * curv * (p2.y - p0.y);
  const m2x = 0.5 * curv * (p3.x - p1.x);
  const m2y = 0.5 * curv * (p3.y - p1.y);
  const x = (2 * t3 - 3 * t2 + 1) * p1.x + (t3 - 2 * t2 + t) * m1x + (-2 * t3 + 3 * t2) * p2.x + (t3 - t2) * m2x;
  const y = (2 * t3 - 3 * t2 + 1) * p1.y + (t3 - 2 * t2 + t) * m1y + (-2 * t3 + 3 * t2) * p2.y + (t3 - t2) * m2y;
  const dx = (6 * t2 - 6 * t) * p1.x + (3 * t2 - 4 * t + 1) * m1x + (-6 * t2 + 6 * t) * p2.x + (3 * t2 - 2 * t) * m2x;
  const dy = (6 * t2 - 6 * t) * p1.y + (3 * t2 - 4 * t + 1) * m1y + (-6 * t2 + 6 * t) * p2.y + (3 * t2 - 2 * t) * m2y;
  return { x, y, tangentDeg: (Math.atan2(dy, dx) * 180) / Math.PI };
}

function interpolateKeyframes(keyframes: GsapKeyframe[], defaultEase: string, pct: number, baseProps: Record<string, number>) {
  const sorted = [...keyframes].sort((a, b) => a.percentage - b.percentage);
  if (sorted.length === 0) return {};
  const out: Record<string, number> = {};
  const propKeys = new Set<string>();
  for (const kf of sorted) {
    Object.keys(kf.properties).forEach((k) => propKeys.add(k));
  }

  for (const prop of propKeys) {
    const stops = sorted.filter((k) => typeof k.properties[prop] === 'number');
    if (stops.length === 0) continue;
    if (pct <= stops[0].percentage) {
      out[prop] = Number(stops[0].properties[prop]);
      continue;
    }
    if (pct >= stops[stops.length - 1].percentage) {
      out[prop] = Number(stops[stops.length - 1].properties[prop]);
      continue;
    }
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (pct >= a.percentage && pct <= b.percentage) {
        const span = Math.max(0.0001, b.percentage - a.percentage);
        const u = (pct - a.percentage) / span;
        const eased = evaluateEase(a.ease || defaultEase, u);
        const av = Number(a.properties[prop] ?? baseProps[prop] ?? 0);
        const bv = Number(b.properties[prop] ?? baseProps[prop] ?? 0);
        out[prop] = lerpNum(av, bv, eased);
        break;
      }
    }
  }
  return out;
}

export function buildElementFilterCss(grading?: ColorGradingConfig, effects: VisualEffectItem[] = [], extraBlurPx = 0): string {
  const parts: string[] = [];
  if (grading) {
    const k = grading.intensity / 100;
    const bright = 1 + grading.exposure * 0.35 * k;
    const cont = 1 + (grading.contrast / 100) * 0.65 * k;
    const sat = Math.max(0, 1 + (grading.saturation / 100) * 0.85 * k + (grading.vibrance / 100) * 0.35 * k);
    const sepia = grading.temperature > 0 ? (grading.temperature / 100) * 0.38 * k : 0;
    const hue = (grading.tint / 100) * 28 * k + (grading.temperature < 0 ? (grading.temperature / 100) * 18 * k : 0);
    if (Math.abs(bright - 1) > 0.01) parts.push(`brightness(${bright.toFixed(3)})`);
    if (Math.abs(cont - 1) > 0.01) parts.push(`contrast(${cont.toFixed(3)})`);
    if (Math.abs(sat - 1) > 0.01) parts.push(`saturate(${sat.toFixed(3)})`);
    if (sepia > 0.01) parts.push(`sepia(${sepia.toFixed(3)})`);
    if (Math.abs(hue) > 0.2) parts.push(`hue-rotate(${hue.toFixed(1)}deg)`);
  }

  let blurPx = extraBlurPx;
  for (const fx of effects) {
    if (!fx.enabled || fx.intensity <= 0) continue;
    const ratio = fx.intensity / 100;
    if (fx.effectId === 'blur') blurPx += Math.max(1, fx.radius * ratio);
    else if (fx.effectId === 'bloom') parts.push(`brightness(${(1 + 0.35 * ratio).toFixed(2)}) drop-shadow(0 0 ${Math.round(14 * ratio)}px rgba(255,255,255,0.55))`);
    else if (fx.effectId === 'chroma-bleed') parts.push(`drop-shadow(${Math.round(4 * ratio)}px 0 0 rgba(255,0,90,0.45)) drop-shadow(${Math.round(-4 * ratio)}px 0 0 rgba(0,220,255,0.45))`);
    else if (fx.effectId === 'digital-glitch') parts.push(`contrast(${(1 + 0.35 * ratio).toFixed(2)}) hue-rotate(${Math.round(ratio * 45)}deg)`);
    else if (fx.effectId === 'halftone' || fx.effectId === 'dither' || fx.effectId === 'engraving') parts.push(`grayscale(${ratio.toFixed(2)}) contrast(${(1 + 0.9 * ratio).toFixed(2)})`);
    else if (fx.effectId === 'tape-damage') parts.push(`sepia(${(0.4 * ratio).toFixed(2)}) contrast(${(1 + 0.2 * ratio).toFixed(2)})`);
  }
  if (blurPx > 0.2) parts.push(`blur(${blurPx.toFixed(1)}px)`);
  return parts.join(' ');
}

export function evaluateLayerAtTime(
  el: TimelineElement,
  comp: CompositionDocument,
  compTime: number,
  velocityBlur = 0,
): EvaluatedLayerFrame {
  const localTime = compTime - el.start;
  const visible = !el.hidden && localTime >= -0.001 && localTime <= el.duration + 0.001;
  const clipProgress = Math.max(0, Math.min(1, localTime / Math.max(0.05, el.duration)));

  // Apply Composition Variable overrides onto style/text
  const boundStyle: LayerStyleSpec = { ...el.style };
  let resolvedText = resolveVariablesInText(el.text || '', comp.variables);
  if (el.variableBindings) {
    for (const [targetKey, varId] of Object.entries(el.variableBindings)) {
      const v = comp.variables.find((item) => item.id === varId);
      if (!v) continue;
      const val = v.overrideValue !== undefined ? v.overrideValue : v.defaultValue;
      if (targetKey === 'text') resolvedText = String(val);
      else if (targetKey === 'style.color') boundStyle.color = String(val);
      else if (targetKey === 'style.background') boundStyle.background = String(val);
    }
  }

  const tf: LayerTransformSpec = { ...el.transform };
  const baseNums: Record<string, number> = {
    x: tf.x,
    y: tf.y,
    z: tf.z,
    width: tf.width,
    height: tf.height,
    scale: tf.scale,
    rotation: tf.rotation,
    rotationX: tf.rotationX,
    rotationY: tf.rotationY,
    opacity: tf.opacity,
  };

  let arcPosition: { x: number; y: number; tangentDeg: number } | undefined;
  let extraBlur = velocityBlur;

  const myAnims = comp.animations.filter((a) => a.elementId === el.id);
  for (const anim of myAnims) {
    const startT = anim.position;
    const dur = Math.max(0.05, anim.duration);
    const rawU = (localTime - startT) / dur;
    const clampedU = Math.max(0, Math.min(1, rawU));
    const easedU = evaluateEase(anim.ease, clampedU);

    if (anim.keyframes && anim.keyframes.length > 0) {
      const interpolated = interpolateKeyframes(anim.keyframes, anim.ease, clampedU * 100, baseNums);
      if (interpolated.x !== undefined) tf.x = interpolated.x;
      if (interpolated.y !== undefined) tf.y = interpolated.y;
      if (interpolated.z !== undefined) tf.z = interpolated.z;
      if (interpolated.scale !== undefined) tf.scale = interpolated.scale;
      if (interpolated.rotation !== undefined) tf.rotation = interpolated.rotation;
      if (interpolated.rotationX !== undefined) tf.rotationX = interpolated.rotationX;
      if (interpolated.rotationY !== undefined) tf.rotationY = interpolated.rotationY;
      if (interpolated.opacity !== undefined) tf.opacity = Math.max(0, Math.min(1, interpolated.opacity));
      if (interpolated.width !== undefined) tf.width = interpolated.width;
      if (interpolated.height !== undefined) tf.height = interpolated.height;
      if (interpolated.blur !== undefined) extraBlur += interpolated.blur;
    } else if (anim.method === 'fromTo' || anim.method === 'to' || anim.method === 'from') {
      const fromP = anim.fromProperties || {};
      const toP = anim.properties || {};
      const keys = new Set([...Object.keys(fromP), ...Object.keys(toP)]);
      for (const k of keys) {
        const av = typeof fromP[k] === 'number' ? Number(fromP[k]) : (baseNums[k] ?? 0);
        const bv = typeof toP[k] === 'number' ? Number(toP[k]) : (baseNums[k] ?? 0);
        const val = anim.method === 'from' ? lerpNum(av, baseNums[k] ?? bv, easedU) : lerpNum(av, bv, easedU);
        if (k === 'x') tf.x = val;
        else if (k === 'y') tf.y = val;
        else if (k === 'z') tf.z = val;
        else if (k === 'scale') tf.scale = val;
        else if (k === 'rotation') tf.rotation = val;
        else if (k === 'rotationX') tf.rotationX = val;
        else if (k === 'rotationY') tf.rotationY = val;
        else if (k === 'opacity') tf.opacity = Math.max(0, Math.min(1, val));
        else if (k === 'blur') extraBlur += val;
      }
    }

    if (anim.arcPath?.enabled && anim.arcPath.points.length >= 2) {
      const arcPt = evalArcPath(anim, easedU);
      if (arcPt) {
        arcPosition = arcPt;
        tf.x = arcPt.x;
        tf.y = arcPt.y;
        if (anim.arcPath.autoRotate) {
          tf.rotation = arcPt.tangentDeg;
        }
      }
    }
  }

  // Fades & transitionIn envelope
  let fadeMul = 1;
  if (el.fadeIn > 0 && localTime < el.fadeIn) {
    fadeMul *= Math.max(0, localTime / el.fadeIn);
  }
  if (el.fadeOut > 0 && localTime > el.duration - el.fadeOut) {
    fadeMul *= Math.max(0, (el.duration - localTime) / el.fadeOut);
  }
  if (el.transitionIn && el.transitionIn.type !== 'none' && localTime < el.transitionIn.duration) {
    const u = Math.max(0, Math.min(1, localTime / Math.max(0.05, el.transitionIn.duration)));
    if (el.transitionIn.type === 'fade') fadeMul *= u;
    else if (el.transitionIn.type === 'zoom') tf.scale *= 0.8 + 0.2 * evaluateEase('power3.out', u);
    else if (el.transitionIn.type === 'blur-dissolve') {
      fadeMul *= u;
      extraBlur += (1 - u) * 14;
    }
  }

  if (comp.motionBlur.enabled && comp.motionBlur.shutterAngle > 0) {
    extraBlur += (comp.motionBlur.shutterAngle / 360) * 1.4;
  }

  return {
    visible,
    transform: tf,
    style: boundStyle,
    text: resolvedText,
    filterCss: buildElementFilterCss(el.colorGrading, el.visualEffects, extraBlur),
    opacityWithFades: Math.max(0, Math.min(1, tf.opacity * fadeMul)),
    clipProgress,
    arcPosition,
  };
}

/** Builds a paused gsap.timeline mirroring CompositionDocument tweens for authentic GSAP seeking */
export function buildMasterGsapTimeline(comp: CompositionDocument, targets: Record<string, HTMLElement | null>): gsap.core.Timeline {
  const master = gsap.timeline({ paused: true });
  for (const el of comp.elements) {
    const node = targets[el.id];
    if (!node) continue;
    const anims = comp.animations.filter((a) => a.elementId === el.id);
    for (const anim of anims) {
      const startAt = el.start + anim.position;
      if (anim.method === 'fromTo' && anim.fromProperties) {
        master.fromTo(
          node,
          { ...anim.fromProperties },
          { ...anim.properties, duration: anim.duration, ease: anim.ease.startsWith('spring') ? 'elastic.out(1, 0.5)' : anim.ease },
          startAt,
        );
      } else if (anim.method === 'to') {
        master.to(node, { ...anim.properties, duration: anim.duration, ease: anim.ease }, startAt);
      }
    }
  }
  return master;
}
