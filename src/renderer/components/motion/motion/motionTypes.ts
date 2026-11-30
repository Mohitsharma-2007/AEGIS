export type MotionDockTheme = 'dark' | 'paper';

export type LeftDockTabId = 'compositions' | 'assets' | 'captions' | 'catalog' | 'code';
export type RightDockTabId = 'design' | 'layers' | 'variables' | 'motionBlur' | 'slideshow' | 'renders';
export type NleToolId = 'select' | 'blade' | 'select_left' | 'select_right';

export type TimelineRole = 'video' | 'image' | 'text' | 'shape' | 'caption' | 'audio' | 'composition' | 'block';

export interface EasePresetSpec {
  id: string;
  label: string;
  mode: 'curve' | 'spring' | 'wiggle';
  gsapEase: string;
  bezier?: [number, number, number, number];
  hold?: boolean;
  bounce?: number;
  wiggles?: number;
  wiggleType?: 'easeOut' | 'uniform' | 'anticipate';
}

export interface GsapKeyframe {
  id: string;
  percentage: number; // 0..100 across parent clip duration or animation window
  properties: Record<string, number | string>;
  ease?: string;
}

export interface ArcPathPoint {
  x: number;
  y: number;
  curve?: number;
}

export interface GsapAnimation {
  id: string;
  elementId: string;
  label?: string;
  method: 'set' | 'to' | 'from' | 'fromTo';
  position: number; // offset inside clip or comp (seconds)
  duration: number;
  ease: string;
  stagger?: number;
  properties: Record<string, number | string>;
  fromProperties?: Record<string, number | string>;
  keyframes: GsapKeyframe[];
  arcPath?: {
    enabled: boolean;
    curviness: number;
    autoRotate: boolean;
    points: ArcPathPoint[];
  };
}

export interface AutomationBreakpoint {
  id: string;
  time: number; // seconds relative to clip start
  value: number; // 0..1 normalized (e.g., volume/effect mix)
  tension?: number; // -1..1
}

export interface AudioFxConfig {
  autoDuck: boolean;
  eqLow: number; // -12..+12 dB
  eqMid: number;
  eqHigh: number;
  compressorThreshold: number; // -40..0 dB
  reverbMix: number; // 0..100
  noiseGate: number; // 0..100
}

export interface ColorWheelPoint {
  hue: number; // degrees 0..360
  amount: number; // 0..1
  luma: number; // -1..1
}

export interface ColorGradingConfig {
  presetId: string;
  intensity: number; // 0..100
  exposure: number; // -2..+2 stops
  contrast: number; // -100..100
  saturation: number; // -100..100
  temperature: number; // -100..100
  tint: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  whites: number; // -100..100
  blacks: number; // -100..100
  vibrance: number; // -100..100
  vignette: number; // 0..100
  grain: number; // 0..100
  lutName?: string;
  wheels: {
    shadows: ColorWheelPoint;
    midtones: ColorWheelPoint;
    highlights: ColorWheelPoint;
  };
  curves: {
    master: Array<[number, number]>;
    r: Array<[number, number]>;
    g: Array<[number, number]>;
    b: Array<[number, number]>;
  };
}

export type VisualEffectCategory = 'essentials' | 'retro' | 'print' | 'art';

export interface VisualEffectItem {
  id: string;
  effectId:
    | 'blur'
    | 'pixelate'
    | 'bloom'
    | 'chroma-bleed'
    | 'tape-damage'
    | 'scanlines'
    | 'crt'
    | 'digital-glitch'
    | 'halftone'
    | 'dither'
    | 'ascii'
    | 'engraving';
  label: string;
  category: VisualEffectCategory;
  enabled: boolean;
  intensity: number; // 0..100
  radius: number; // 0..40
}

export interface LayerCropRect {
  top: number; // 0..45 %
  right: number;
  bottom: number;
  left: number;
}

export interface LayerStyleSpec {
  background: string;
  color: string;
  borderColor: string;
  borderWidth: number;
  borderRadius: number;
  boxShadow: string;
  mixBlendMode: 'normal' | 'screen' | 'multiply' | 'overlay' | 'difference' | 'plus-lighter';
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  letterSpacing: number;
  lineHeight: number;
  textAlign: 'left' | 'center' | 'right' | 'justify';
  textTransform: 'none' | 'uppercase' | 'lowercase';
  italic: boolean;
  displayMode: 'block' | 'flex';
  flexDirection: 'row' | 'column';
  justifyContent: 'flex-start' | 'center' | 'flex-end' | 'space-between';
  alignItems: 'flex-start' | 'center' | 'flex-end';
  gap: number;
}

export interface LayerTransformSpec {
  x: number; // composition canvas px
  y: number;
  z: number;
  width: number;
  height: number;
  scale: number;
  rotation: number; // rotZ
  rotationX: number;
  rotationY: number;
  perspective: number;
  opacity: number; // 0..1
  anchorX: number; // 0..1
  anchorY: number;
}

export interface TimelineElement {
  id: string;
  hfId: string;
  tag: 'div' | 'h1' | 'p' | 'img' | 'video' | 'audio' | 'svg' | 'block' | 'comp';
  role: TimelineRole;
  label: string;
  text?: string;
  subTexts?: Array<{ id: string; text: string }>;
  src?: string;
  blockType?:
    | 'data-chart'
    | 'logo-outro'
    | 'liquid-bg'
    | 'liquid-glass'
    | 'magnetic-card'
    | 'portal'
    | 'code-typing'
    | 'kpi-counter';
  blockParams?: Record<string, string | number | boolean>;
  compositionSrc?: string;
  groupId?: string;
  start: number; // seconds
  duration: number; // seconds
  track: number; // normalized track index
  authoredTrack: number;
  zIndex: number;
  locked: boolean;
  hidden: boolean;
  muted: boolean;
  hasAudio: boolean;
  volume: number; // 0..1.5
  fadeIn: number; // seconds
  fadeOut: number;
  playbackRate: number;
  playbackStart: number;
  linkGroup?: string;
  audioGroup?: string;
  transitionIn?: { type: 'none' | 'fade' | 'wipe' | 'zoom' | 'blur-dissolve'; duration: number };
  transform: LayerTransformSpec;
  style: LayerStyleSpec;
  crop: LayerCropRect;
  colorGrading?: ColorGradingConfig;
  visualEffects: VisualEffectItem[];
  audioFx: AudioFxConfig;
  automation: AutomationBreakpoint[];
  variableBindings?: Record<string, string>; // e.g., { text: "headline", "style.color": "accent" }
  svgPathData?: string;
}

export interface CompositionVariable {
  id: string;
  type: 'string' | 'number' | 'boolean' | 'color' | 'enum' | 'image';
  label: string;
  defaultValue: string | number | boolean;
  overrideValue?: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
}

export type CaptionPresetId = 'subtitle-bar' | 'clean-white' | 'bold-outline' | 'warm-yellow' | 'paper-card' | 'cinema';

export interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface CaptionsConfig {
  enabled: boolean;
  preset: CaptionPresetId;
  position: 'bottom' | 'center' | 'top';
  scale: number;
  pacing: 'sentence' | 'word';
  cues: CaptionCue[];
}

export interface MotionBlurConfig {
  enabled: boolean;
  shutterAngle: 0 | 90 | 180 | 360;
  samples: number;
}

export interface SlideshowHotspot {
  id: string;
  label: string;
  targetCompositionId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SlideshowConfig {
  enabled: boolean;
  pauseMarkers: number[]; // seconds where deck pauses
  speakerNotes: string;
  hotspots: SlideshowHotspot[];
}

export interface BeatMarker {
  id: string;
  time: number;
  strength: number; // 0..1
}

export interface CompositionDocument {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  inPoint: number;
  outPoint: number;
  elements: TimelineElement[];
  animations: GsapAnimation[];
  variables: CompositionVariable[];
  captions: CaptionsConfig;
  motionBlur: MotionBlurConfig;
  slideshow: SlideshowConfig;
  beats: BeatMarker[];
  customHtml?: string;
  customCss?: string;
}

export interface MediaAssetItem {
  id: string;
  kind: 'video' | 'image' | 'audio' | 'font';
  name: string;
  url: string;
  duration?: number;
  width?: number;
  height?: number;
}

export interface RenderJobItem {
  id: string;
  title: string;
  format: 'webm' | 'mp4' | 'gif' | 'svg' | 'html' | 'json' | 'motion-md' | 'srt' | 'vtt' | 'png';
  resolution: 'auto' | '1080p' | '4k';
  fps: 24 | 30 | 60;
  quality: 'draft' | 'standard' | 'high';
  status: 'queued' | 'rendering' | 'done' | 'error';
  progress: number;
  downloadUrl?: string;
  fileName?: string;
  detail?: string;
  createdAt: string;
}

export interface OpenMotionProjectPayload {
  spec: 'openmotion/motion-package@0.2';
  theme: MotionDockTheme;
  activeCompositionId: string;
  compositions: CompositionDocument[];
  assets: MediaAssetItem[];
  renders: RenderJobItem[];
  lastPrompt?: string;
}

export interface MotionPackageManifest {
  spec: 'openmotion/motion-package@0.2';
  id: string;
  title: string;
  entry: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  variables: CompositionVariable[];
  compositions: CompositionDocument[];
}

export function createDefaultColorGrading(): ColorGradingConfig {
  return {
    presetId: 'none',
    intensity: 100,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    vibrance: 0,
    vignette: 0,
    grain: 0,
    wheels: {
      shadows: { hue: 220, amount: 0, luma: 0 },
      midtones: { hue: 40, amount: 0, luma: 0 },
      highlights: { hue: 35, amount: 0, luma: 0 },
    },
    curves: {
      master: [
        [0, 0],
        [0.25, 0.25],
        [0.75, 0.75],
        [1, 1],
      ],
      r: [
        [0, 0],
        [1, 1],
      ],
      g: [
        [0, 0],
        [1, 1],
      ],
      b: [
        [0, 0],
        [1, 1],
      ],
    },
  };
}

export function createDefaultAudioFx(): AudioFxConfig {
  return {
    autoDuck: false,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    compressorThreshold: -18,
    reverbMix: 0,
    noiseGate: 0,
  };
}
