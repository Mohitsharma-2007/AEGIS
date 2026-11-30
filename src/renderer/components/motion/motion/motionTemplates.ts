import {
  createDefaultAudioFx,
  createDefaultColorGrading,
  type CaptionPresetId,
  type CompositionDocument,
  type OpenMotionProjectPayload,
  type TimelineElement,
  type VisualEffectItem,
} from './motionTypes.js';

export function makeVisualEffects(enabledId?: VisualEffectItem['effectId']): VisualEffectItem[] {
  const specs: Array<{ effectId: VisualEffectItem['effectId']; label: string; category: VisualEffectItem['category']; intensity: number; radius: number }> = [
    { effectId: 'blur', label: 'Gaussian Blur', category: 'essentials', intensity: 40, radius: 12 },
    { effectId: 'pixelate', label: 'Pixelate Mosaic', category: 'essentials', intensity: 45, radius: 8 },
    { effectId: 'bloom', label: 'Soft Bloom', category: 'essentials', intensity: 65, radius: 18 },
    { effectId: 'chroma-bleed', label: 'Chroma Bleed', category: 'retro', intensity: 55, radius: 6 },
    { effectId: 'tape-damage', label: 'VHS Tape Damage', category: 'retro', intensity: 50, radius: 5 },
    { effectId: 'scanlines', label: 'CRT Scanlines', category: 'retro', intensity: 60, radius: 4 },
    { effectId: 'crt', label: 'CRT Curvature', category: 'retro', intensity: 50, radius: 6 },
    { effectId: 'digital-glitch', label: 'Digital Glitch', category: 'retro', intensity: 65, radius: 10 },
    { effectId: 'halftone', label: 'Halftone Dots', category: 'print', intensity: 70, radius: 8 },
    { effectId: 'dither', label: 'Ordered Dither', category: 'print', intensity: 65, radius: 6 },
    { effectId: 'ascii', label: 'ASCII Matrix', category: 'art', intensity: 75, radius: 10 },
    { effectId: 'engraving', label: 'Line Engraving', category: 'art', intensity: 65, radius: 6 },
  ];
  return specs.map((s) => ({
    id: `fx-${s.effectId}`,
    ...s,
    enabled: s.effectId === enabledId,
  }));
}

export function createBaseElement(partial: Partial<TimelineElement> & Pick<TimelineElement, 'id' | 'role' | 'label'>): TimelineElement {
  return {
    hfId: partial.hfId || `hf_${partial.id}`,
    tag: partial.tag || (partial.role === 'text' ? 'h1' : partial.role === 'audio' ? 'audio' : partial.role === 'image' ? 'img' : 'div'),
    start: partial.start ?? 0,
    duration: partial.duration ?? 5,
    track: partial.track ?? 0,
    authoredTrack: partial.authoredTrack ?? partial.track ?? 0,
    zIndex: partial.zIndex ?? 10,
    locked: false,
    hidden: false,
    muted: false,
    hasAudio: partial.role === 'audio' || partial.role === 'video',
    volume: 1,
    fadeIn: partial.fadeIn ?? 0.25,
    fadeOut: partial.fadeOut ?? 0.25,
    playbackRate: 1,
    playbackStart: 0,
    automation: partial.automation || [
      { id: 'pt-0', time: 0, value: 0.9, tension: 0 },
      { id: 'pt-1', time: partial.duration ?? 5, value: 0.9, tension: 0 },
    ],
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    colorGrading: partial.colorGrading || createDefaultColorGrading(),
    visualEffects: partial.visualEffects || makeVisualEffects(),
    audioFx: createDefaultAudioFx(),
    transform: {
      x: 160,
      y: 160,
      z: 0,
      width: 680,
      height: 180,
      scale: 1,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      perspective: 1100,
      opacity: 1,
      anchorX: 0.5,
      anchorY: 0.5,
      ...(partial.transform || {}),
    },
    style: {
      background: 'transparent',
      color: '#f7f8f5',
      borderColor: 'rgba(255,255,255,0.14)',
      borderWidth: 0,
      borderRadius: 16,
      boxShadow: 'none',
      mixBlendMode: 'normal',
      fontFamily: 'Albert Sans',
      fontSize: 56,
      fontWeight: 700,
      letterSpacing: -0.02,
      lineHeight: 1.12,
      textAlign: 'left',
      textTransform: 'none',
      italic: false,
      displayMode: 'block',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'flex-start',
      gap: 12,
      ...(partial.style || {}),
    },
    ...partial,
  };
}

export interface OpenMotionBlockSpec {
  id: TimelineElement['blockType'];
  title: string;
  category: 'data' | 'scenes' | 'vfx' | 'text-effects' | 'code-animation';
  description: string;
  duration: number;
  width: number;
  height: number;
  defaultParams: Record<string, string | number | boolean>;
}

export const OPENMOTION_BLOCKS: OpenMotionBlockSpec[] = [
  {
    id: 'data-chart',
    title: 'Data Bar Race / Metric Chart',
    category: 'data',
    description: 'Animated multi-bar growth chart with dynamic leader accent & tabular readout.',
    duration: 6,
    width: 820,
    height: 440,
    defaultParams: {
      title: 'Quarterly Revenue ($M)',
      bars: 'Q1:42, Q2:68, Q3:94, Q4:138',
      accent: '#d96b52',
    },
  },
  {
    id: 'logo-outro',
    title: 'Logo Outro / Brand Lockup',
    category: 'scenes',
    description: 'Signature sweep + glowing wordmark lockup and CTA pill.',
    duration: 4.5,
    width: 900,
    height: 360,
    defaultParams: {
      brand: 'Aegis Motion',
      tagline: 'Write HTML. Ship pixel-perfect motion.',
      cta: 'Try Studio Now',
      accent: '#d96b52',
    },
  },
  {
    id: 'liquid-bg',
    title: 'Liquid Aurora Background',
    category: 'vfx',
    description: 'Flowing chromatic mesh backdrop with organic harmonic drift.',
    duration: 10,
    width: 1920,
    height: 1080,
    defaultParams: {
      primary: '#d96b52',
      secondary: '#38bdf8',
      surface: '#0d0e12',
    },
  },
  {
    id: 'liquid-glass',
    title: 'Liquid Glass HUD Card',
    category: 'vfx',
    description: 'Refractive frosted glass container with specular border sweep.',
    duration: 5,
    width: 620,
    height: 300,
    defaultParams: {
      heading: 'Live Engine 60fps',
      metric: '99.4%',
      caption: 'Deterministic GSAP Seek Runtime',
      accent: '#38bdf8',
    },
  },
  {
    id: 'magnetic-card',
    title: 'Magnetic 3D Tilt Card',
    category: 'scenes',
    description: 'Perspective-tilting product showcase panel with elevation glow.',
    duration: 5,
    width: 540,
    height: 340,
    defaultParams: {
      title: 'Interactive Viewport',
      subtitle: 'Path splines, 3D gizmo & shader FX',
      accent: '#b79ae8',
    },
  },
  {
    id: 'portal',
    title: 'Concentric Portal Iris',
    category: 'vfx',
    description: 'Hypnotic layered portal rings zooming across scene transitions.',
    duration: 4,
    width: 600,
    height: 600,
    defaultParams: {
      ringColor: '#d96b52',
      rings: 6,
    },
  },
  {
    id: 'code-typing',
    title: 'Code Animation Window',
    category: 'code-animation',
    description: 'Syntax-styled macOS code frame typing GSAP timelines live.',
    duration: 6,
    width: 760,
    height: 400,
    defaultParams: {
      fileName: 'composition.ts',
      code: 'gsap.timeline().fromTo("#hero", { y: 40, opacity: 0 }, { y: 0, opacity: 1, ease: "power3.out" });',
      accent: '#38bdf8',
    },
  },
  {
    id: 'kpi-counter',
    title: 'Kinetic Money / KPI Counter',
    category: 'text-effects',
    description: 'High-impact tabular numeric counter zooming from 0 to target value.',
    duration: 4,
    width: 660,
    height: 220,
    defaultParams: {
      prefix: '$',
      target: 10000,
      suffix: '+',
      label: 'ARR Velocity',
      accent: '#d96b52',
    },
  },
];

export const CAPTION_PRESETS: Array<{ id: CaptionPresetId; label: string; bg: string; color: string; stroke?: string }> = [
  { id: 'subtitle-bar', label: 'Subtitle Bar', bg: 'rgba(13,14,18,0.85)', color: '#f5f6f8' },
  { id: 'clean-white', label: 'Clean White', bg: 'transparent', color: '#ffffff', stroke: '0 2px 10px rgba(0,0,0,0.85)' },
  { id: 'bold-outline', label: 'Bold Outline', bg: 'transparent', color: '#d96b52', stroke: '0 2px 0 #0d0e12, 2px 0 0 #0d0e12' },
  { id: 'warm-yellow', label: 'Warm Yellow', bg: 'transparent', color: '#ffc740', stroke: '0 2px 12px rgba(0,0,0,0.9)' },
  { id: 'paper-card', label: 'Paper Card', bg: '#f7f8f5', color: '#121212' },
  { id: 'cinema', label: 'Cinema Tracked', bg: 'rgba(0,0,0,0.55)', color: '#e4e6eb' },
];

export const COLOR_LOOK_PRESETS: Array<{ id: string; label: string; patch: Partial<Record<'exposure' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'vignette', number>> }> = [
  { id: 'none', label: 'Neutral Rec709', patch: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, vignette: 0 } },
  { id: 'teal-orange', label: 'Teal & Orange', patch: { exposure: 0.1, contrast: 24, saturation: 18, temperature: 22, tint: -16, vignette: 28 } },
  { id: 'warm-film', label: 'Kodak Warm', patch: { exposure: 0.08, contrast: 16, saturation: 10, temperature: 32, tint: 8, vignette: 35 } },
  { id: 'cyber-neon', label: 'Aegis Motion Neon', patch: { exposure: 0.12, contrast: 34, saturation: 38, temperature: -18, tint: 24, vignette: 20 } },
  { id: 'mono-noir', label: 'Monochrome Noir', patch: { exposure: -0.05, contrast: 45, saturation: -100, temperature: 0, tint: 0, vignette: 48 } },
];

export type MotionUseCase = 'Product Launch' | 'Feature Reveal' | 'SaaS Promo' | 'UI Walkthrough';
export type MotionVideoType = '3D Animation' | 'Text Animation' | 'UI Animation' | 'Graphic Animation';
export type MotionIndustry = 'AI & DevTools' | 'Fintech' | 'Hardware' | 'SaaS';
export type MotionPreviewStyle =
  | 'bezier-curve'
  | 'agent-pulse'
  | 'blue-beam'
  | 'kinetic-type'
  | 'card-orbit'
  | 'data-flow';

export interface OpenMotionTemplateEntry {
  id: string;
  title: string;
  category: 'Featured' | 'Data & UI' | 'Ads & Product' | 'Motion Design' | 'Short-Form 9:16';
  dimensions: string;
  description: string;
  palette: [string, string, string];
  /** Reference poster (local template-library asset). */
  poster?: string;
  /** Human duration of the source template. */
  duration?: string;
  /** Poster aspect for the shelf. Defaults to 16:9. */
  aspect?: '16:9' | '9:16';
  /** Provenance shown on the card. */
  source: 'Aegis Motion' | 'Ages';
  tags: string[];
  useCase: MotionUseCase;
  videoType: MotionVideoType;
  industry: MotionIndustry;
  brandStyle: string;
  creationModels: string[];
  remixPrompt: string;
  previewStyle: MotionPreviewStyle;
  designMd: string;
  build: () => CompositionDocument[];
}

function buildWelcomeComposition(): CompositionDocument {
  return {
    id: 'comp-main',
    name: 'Main Composition',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 10,
    background: '#0d0e12',
    inPoint: 0,
    outPoint: 10,
    variables: [
      { id: 'headline', type: 'string', label: 'Hero Headline', defaultValue: 'Aegis Motion Studio Engine' },
      { id: 'subtitle', type: 'string', label: 'Tagline', defaultValue: 'HTML5 + GSAP 3.13 + Multi-Track NLE + WebCodecs Export' },
      { id: 'accentColor', type: 'color', label: 'Brand Accent', defaultValue: '#d96b52' },
    ],
    captions: {
      enabled: true,
      preset: 'subtitle-bar',
      position: 'bottom',
      scale: 1,
      pacing: 'word',
      cues: [
        { id: 'cue-1', start: 0.4, end: 3.8, speaker: 'Narrator', text: 'Design motion directly with HTML, CSS & GSAP timelines.' },
        { id: 'cue-2', start: 4.1, end: 7.5, speaker: 'Narrator', text: 'Edit keyframe curves, 3D transforms & live data charts.' },
        { id: 'cue-3', start: 7.6, end: 9.8, speaker: 'Narrator', text: 'Export video, animated SVG, or standalone HTML5 bundles.' },
      ],
    },
    motionBlur: { enabled: true, shutterAngle: 180, samples: 8 },
    slideshow: {
      enabled: false,
      pauseMarkers: [3.5, 7.0],
      speakerNotes: 'Introduces Aegis Motion dock workspace inside Aegis.',
      hotspots: [],
    },
    beats: [
      { id: 'b-1', time: 0, strength: 1 },
      { id: 'b-2', time: 1.5, strength: 0.7 },
      { id: 'b-3', time: 3.0, strength: 0.9 },
      { id: 'b-4', time: 4.5, strength: 0.65 },
      { id: 'b-5', time: 6.0, strength: 0.95 },
      { id: 'b-6', time: 7.5, strength: 0.7 },
      { id: 'b-7', time: 9.0, strength: 0.85 },
    ],
    elements: [
      createBaseElement({
        id: 'el-bg-liquid',
        role: 'block',
        tag: 'block',
        label: 'V1 · Liquid Aurora Backdrop',
        blockType: 'liquid-bg',
        blockParams: { primary: '#d96b52', secondary: '#38bdf8', surface: '#0d0e12' },
        start: 0,
        duration: 10,
        track: 0,
        authoredTrack: 0,
        zIndex: 1,
        transform: { x: 0, y: 0, z: 0, width: 1920, height: 1080, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 0.9, anchorX: 0.5, anchorY: 0.5 },
      }),
      createBaseElement({
        id: 'el-hero-title',
        role: 'text',
        tag: 'h1',
        label: 'T1 · Hero Headline',
        text: '{{headline}}',
        variableBindings: { text: 'headline' },
        start: 0.2,
        duration: 5.5,
        track: 1,
        authoredTrack: 1,
        zIndex: 20,
        transitionIn: { type: 'blur-dissolve', duration: 0.5 },
        transform: { x: 140, y: 180, z: 0, width: 1120, height: 180, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        style: {
          background: 'transparent',
          color: '#f7f8f5',
          borderColor: 'transparent',
          borderWidth: 0,
          borderRadius: 0,
          boxShadow: 'none',
          mixBlendMode: 'normal',
          fontFamily: 'Albert Sans',
          fontSize: 84,
          fontWeight: 800,
          letterSpacing: -0.03,
          lineHeight: 1.05,
          textAlign: 'left',
          textTransform: 'none',
          italic: false,
          displayMode: 'block',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'flex-start',
          gap: 8,
        },
      }),
      createBaseElement({
        id: 'el-sub-glass',
        role: 'block',
        tag: 'block',
        label: 'V2 · Liquid Glass HUD',
        blockType: 'liquid-glass',
        blockParams: { heading: 'Render Fidelity', metric: '60 FPS', caption: '{{subtitle}}', accent: '#38bdf8' },
        start: 0.8,
        duration: 5.0,
        track: 2,
        authoredTrack: 2,
        zIndex: 18,
        transform: { x: 140, y: 400, z: 40, width: 620, height: 280, scale: 1, rotation: -1, rotationX: 4, rotationY: -6, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
      }),
      createBaseElement({
        id: 'el-chart',
        role: 'block',
        tag: 'block',
        label: 'V2 · Revenue Race Chart',
        blockType: 'data-chart',
        blockParams: { title: 'Render Throughput Index', bars: 'GSAP:64, WebGL:88, Canvas:112, WebCodecs:148', accent: '#d96b52' },
        start: 3.4,
        duration: 6.2,
        track: 2,
        authoredTrack: 2,
        zIndex: 25,
        transform: { x: 880, y: 260, z: 0, width: 880, height: 480, scale: 1, rotation: 0, rotationX: 0, rotationY: 4, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
      }),
      createBaseElement({
        id: 'el-orb-path',
        role: 'shape',
        tag: 'div',
        label: 'V3 · Arc Motion Marker',
        start: 0.5,
        duration: 6.5,
        track: 3,
        authoredTrack: 3,
        zIndex: 28,
        transform: { x: 1460, y: 180, z: 0, width: 96, height: 96, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        style: {
          background: 'radial-gradient(circle at 30% 30%, #38bdf8, #d96b52)',
          color: '#121212',
          borderColor: '#ffffff',
          borderWidth: 2,
          borderRadius: 999,
          boxShadow: '0 0 36px rgba(217,107,82,0.55)',
          mixBlendMode: 'normal',
          fontFamily: 'IBM Plex Mono',
          fontSize: 16,
          fontWeight: 700,
          letterSpacing: 0,
          lineHeight: 1,
          textAlign: 'center',
          textTransform: 'none',
          italic: false,
          displayMode: 'flex',
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 0,
        },
        text: '●',
      }),
      createBaseElement({
        id: 'el-outro',
        role: 'block',
        tag: 'block',
        label: 'V1 · Brand Outro Lockup',
        blockType: 'logo-outro',
        blockParams: { brand: 'Aegis Motion', tagline: 'Write HTML & GSAP. Export MP4 / SVG / JSON.', cta: 'Render Project', accent: '#d96b52' },
        start: 6.5,
        duration: 3.5,
        track: 1,
        authoredTrack: 1,
        zIndex: 30,
        transform: { x: 420, y: 310, z: 0, width: 1080, height: 420, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
      }),
      createBaseElement({
        id: 'el-audio-bed',
        role: 'audio',
        tag: 'audio',
        label: 'A1 · Synth Pulse Bed (120 BPM)',
        start: 0,
        duration: 10,
        track: 4,
        authoredTrack: 4,
        zIndex: 0,
        hasAudio: true,
        volume: 0.85,
        fadeIn: 0.5,
        fadeOut: 0.8,
        audioGroup: 'master-music',
      }),
    ],
    animations: [
      {
        id: 'anim-hero-1',
        elementId: 'el-hero-title',
        label: 'Entrance Slide + Scale',
        method: 'fromTo',
        position: 0,
        duration: 2.2,
        ease: 'power3.out',
        fromProperties: { y: 260, opacity: 0, scale: 0.94 },
        properties: { y: 180, opacity: 1, scale: 1 },
        keyframes: [
          { id: 'kf-h1', percentage: 0, properties: { y: 260, opacity: 0, scale: 0.94 }, ease: 'power3.out' },
          { id: 'kf-h2', percentage: 45, properties: { y: 180, opacity: 1, scale: 1 }, ease: 'sine.inOut' },
          { id: 'kf-h3', percentage: 100, properties: { y: 168, opacity: 1, scale: 1.02 }, ease: 'power2.out' },
        ],
      },
      {
        id: 'anim-orb-arc',
        elementId: 'el-orb-path',
        label: 'Curved Arc Trajectory',
        method: 'to',
        position: 0,
        duration: 6.0,
        ease: 'sine.inOut',
        properties: { scale: 1.15 },
        keyframes: [
          { id: 'kf-o1', percentage: 0, properties: { scale: 0.7, opacity: 0.5 }, ease: 'power2.out' },
          { id: 'kf-o2', percentage: 50, properties: { scale: 1.25, opacity: 1 }, ease: 'sine.inOut' },
          { id: 'kf-o3', percentage: 100, properties: { scale: 0.85, opacity: 0.7 }, ease: 'power2.inOut' },
        ],
        arcPath: {
          enabled: true,
          curviness: 1.2,
          autoRotate: false,
          points: [
            { x: 1420, y: 140 },
            { x: 1680, y: 240 },
            { x: 1260, y: 460 },
            { x: 1620, y: 740 },
          ],
        },
      },
      {
        id: 'anim-glass-tilt',
        elementId: 'el-sub-glass',
        label: '3D Magnetic Float',
        method: 'to',
        position: 0,
        duration: 4.5,
        ease: 'spring(0.32)',
        properties: { rotationY: 6, y: 380 },
        keyframes: [
          { id: 'kf-g1', percentage: 0, properties: { y: 470, opacity: 0, rotationX: 14, rotationY: -12 }, ease: 'spring(0.32)' },
          { id: 'kf-g2', percentage: 40, properties: { y: 400, opacity: 1, rotationX: 4, rotationY: -4 }, ease: 'sine.inOut' },
          { id: 'kf-g3', percentage: 100, properties: { y: 390, opacity: 1, rotationX: -2, rotationY: 6 }, ease: 'power2.out' },
        ],
      },
    ],
  };
}

export const OPENMOTION_TEMPLATES: OpenMotionTemplateEntry[] = [
  {
    id: 'openmotion-welcome',
    title: 'Aegis Motion Welcome & Engine Demo',
    category: 'Featured',
    dimensions: '1920 × 1080 · 30fps',
    description: 'Signature Aegis Motion multi-track showcase with Aurora backdrop, HUD glass, race chart, arc spline & synchronized captions.',
    palette: ['#d96b52', '#38bdf8', '#7652b5'],
    poster: '/motion-templates/openmotion-welcome/poster.jpg',
    duration: '10s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['hero', '3d', 'captions', 'brand'],
    useCase: 'Feature Reveal',
    videoType: 'Graphic Animation',
    industry: 'AI & DevTools',
    brandStyle: 'Aegis Dark Kinetic',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet', 'GPT-4o'],
    remixPrompt: 'Create a 10s Aegis Motion welcome reel with kinetic headline, HUD glass KPIs, and synchronized captions for an AI developer studio.',
    previewStyle: 'agent-pulse',
    designMd: `# Design.md — Aegis Motion Welcome
- **Typography**: Albert Sans Bold (64px, -0.03em) + IBM Plex Mono KPIs
- **Palette**: Obsidian #0d0e12, Coral #d96b52, Sky #38bdf8
- **Easing**: cubic-bezier(0.22, 1, 0.36, 1) · 600ms stagger
- **Beats**: 0–2s Aurora intro · 2–6s HUD glass + chart · 6–10s Caption lockup`,
    build: () => [
      buildWelcomeComposition(),
      {
        ...buildWelcomeComposition(),
        id: 'comp-sub-badge',
        name: 'Sub-Comp · Lower Third Badge',
        duration: 4,
        outPoint: 4,
        elements: [
          createBaseElement({
            id: 'sub-card',
            role: 'text',
            tag: 'div',
            label: 'T1 · Speaker Lower Third',
            text: 'Mohit Sharma · Lead AI Engineer',
            start: 0.2,
            duration: 3.6,
            track: 0,
            transform: { x: 120, y: 780, z: 0, width: 740, height: 110, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
            style: {
              background: '#14161c',
              color: '#f5f6f8',
              borderColor: '#d96b52',
              borderWidth: 2,
              borderRadius: 14,
              boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
              mixBlendMode: 'normal',
              fontFamily: 'Albert Sans',
              fontSize: 32,
              fontWeight: 700,
              letterSpacing: -0.01,
              lineHeight: 1.2,
              textAlign: 'left',
              textTransform: 'none',
              italic: false,
              displayMode: 'flex',
              flexDirection: 'row',
              justifyContent: 'center',
              alignItems: 'center',
              gap: 12,
            },
          }),
        ],
        animations: [],
      },
    ],
  },
  {
    id: 'nyt-data-story',
    title: 'Editorial Data Graph Story',
    category: 'Data & UI',
    dimensions: '1920 × 1080 · 30fps',
    description: 'Warm paper-editorial motion infographic with animated chart bars, counter & kinetic callouts.',
    palette: ['#121212', '#d96b52', '#fafafa'],
    poster: '/motion-templates/nyt-graph/poster.jpg',
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['editorial', 'chart', 'print', 'data'],
    useCase: 'Feature Reveal',
    videoType: 'Graphic Animation',
    industry: 'Fintech',
    brandStyle: 'Editorial Paper Print',
    creationModels: ['DeepSeek V4.1 Flash', 'Gemini 2.5 Pro'],
    remixPrompt: 'Animate a clean editorial fintech growth story with rising bar charts, bold serif callouts, and a crisp KPI counter.',
    previewStyle: 'data-flow',
    designMd: `# Design.md — Editorial Data Graph Story
- **Typography**: Newsreader / Georgia Serif (52px) + Tabular Mono
- **Palette**: Paper #fafafa, Ink #121212, Coral #d96b52
- **Easing**: power3.out (0.45s) with 90ms bar cascade
- **Beats**: 0–1.5s Headline rule · 1.5–5.5s Bar race · 5.5–8s KPI callout`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-nyt';
      comp.name = 'Editorial Data Story';
      comp.background = '#fafafa';
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'nyt-title',
          role: 'text',
          tag: 'h1',
          label: 'T1 · Editorial Masthead',
          text: 'Global Clean Tech Growth',
          start: 0.1,
          duration: 7.8,
          track: 0,
          transform: { x: 140, y: 120, z: 0, width: 1200, height: 120, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
          style: {
            background: 'transparent',
            color: '#121212',
            borderColor: '#dbdbdb',
            borderWidth: 0,
            borderRadius: 0,
            boxShadow: 'none',
            mixBlendMode: 'normal',
            fontFamily: 'Times New Roman',
            fontSize: 76,
            fontWeight: 700,
            letterSpacing: -0.02,
            lineHeight: 1.1,
            textAlign: 'left',
            textTransform: 'none',
            italic: false,
            displayMode: 'block',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'flex-start',
            gap: 8,
          },
        }),
        createBaseElement({
          id: 'nyt-bars',
          role: 'block',
          tag: 'block',
          label: 'V1 · Time Series Bars',
          blockType: 'data-chart',
          blockParams: { title: 'Capacity Added (GW)', bars: '2021:290, 2022:360, 2023:510, 2024:685, 2025:890', accent: '#c8452d' },
          start: 0.6,
          duration: 7.2,
          track: 1,
          transform: { x: 140, y: 290, z: 0, width: 1120, height: 560, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'nyt-kpi',
          role: 'block',
          tag: 'block',
          label: 'V2 · Counter KPI',
          blockType: 'kpi-counter',
          blockParams: { prefix: '+', target: 890, suffix: ' GW', label: '2025 Peak Run Rate', accent: '#c8452d' },
          start: 1.2,
          duration: 6.4,
          track: 2,
          transform: { x: 1320, y: 310, z: 0, width: 460, height: 220, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'product-promo',
    title: 'Product Launch Promo & Code Reel',
    category: 'Ads & Product',
    dimensions: '1920 × 1080 · 60fps',
    description: 'High-contrast code animation + 3D tilting hardware showcase + Coral & Sky Outro.',
    palette: ['#d96b52', '#38bdf8', '#14161c'],
    poster: '/motion-templates/product-promo/poster.jpg',
    duration: '9s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['product', 'launch', 'code', '3d'],
    useCase: 'Product Launch',
    videoType: '3D Animation',
    industry: 'Hardware',
    brandStyle: 'Cyber Hardware 3D',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Launch a flagship AI workstation with 3D tilting hardware cards, live code typing, and a bold 4K outro lockup.',
    previewStyle: 'card-orbit',
    designMd: `# Design.md — Product Launch Promo & Code Reel
- **Typography**: Space Grotesk Bold + JetBrains Mono
- **Palette**: Charcoal #14161c, Coral #d96b52, Cyan #38bdf8
- **Easing**: spring(0.32, 0.85) for 3D perspective tilt
- **Beats**: 0–2.5s Portal iris · 2.5–6s Code & 3D card · 6–9s Brand outro`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-promo';
      comp.name = 'Launch Promo 60fps';
      comp.fps = 60;
      comp.duration = 9;
      comp.outPoint = 9;
      comp.elements = [
        createBaseElement({
          id: 'promo-portal',
          role: 'block',
          tag: 'block',
          label: 'V1 · Portal Backdrop',
          blockType: 'portal',
          blockParams: { ringColor: '#d96b52', rings: 6 },
          start: 0,
          duration: 4.5,
          track: 0,
          transform: { x: 660, y: 240, z: 0, width: 600, height: 600, scale: 1.4, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 0.65, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'promo-code',
          role: 'block',
          tag: 'block',
          label: 'V2 · Live Code Typing',
          blockType: 'code-typing',
          blockParams: { fileName: 'launch.motion.tsx', code: 'export const hero = gsap.to("#card", { rotationY: 12, scale: 1.05, ease: "spring(0.32)" });', accent: '#38bdf8' },
          start: 0.5,
          duration: 5.5,
          track: 1,
          transform: { x: 180, y: 280, z: 30, width: 820, height: 420, scale: 1, rotation: 0, rotationX: 2, rotationY: -6, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'promo-mag',
          role: 'block',
          tag: 'block',
          label: 'V3 · 3D Magnetic Card',
          blockType: 'magnetic-card',
          blockParams: { title: 'Interactive 3D Stage', subtitle: 'Drag, keyframe & grade at 60fps', accent: '#38bdf8' },
          start: 1.5,
          duration: 5.0,
          track: 2,
          transform: { x: 1120, y: 310, z: 60, width: 580, height: 360, scale: 1, rotation: 2, rotationX: 6, rotationY: 8, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'promo-end',
          role: 'block',
          tag: 'block',
          label: 'V2 · Outro Lockup',
          blockType: 'logo-outro',
          blockParams: { brand: 'Aegis Motion', tagline: 'Ship studio-grade motion locally.', cta: 'Export 4K', accent: '#d96b52' },
          start: 5.8,
          duration: 3.2,
          track: 1,
          transform: { x: 420, y: 320, z: 0, width: 1080, height: 420, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'shorts-vertical',
    title: 'Short-Form 9:16 Karaoke Captions',
    category: 'Short-Form 9:16',
    dimensions: '1080 × 1920 · 30fps',
    description: 'Vertical Reels/Shorts composition with bold karaoke captions & animated metric burst.',
    palette: ['#d96b52', '#38bdf8', '#0d0e12'],
    duration: '7s',
    aspect: '9:16',
    source: 'Ages',
    tags: ['vertical', 'captions', 'reels', 'social'],
    useCase: 'SaaS Promo',
    videoType: 'Text Animation',
    industry: 'SaaS',
    brandStyle: 'Vertical Bold Karaoke',
    creationModels: ['DeepSeek V4.1 Flash', 'GPT-4o'],
    remixPrompt: 'Generate a 9:16 vertical SaaS promo with bold karaoke captions, metric burst, and high-contrast kinetic typography.',
    previewStyle: 'kinetic-type',
    designMd: `# Design.md — Short-Form 9:16 Karaoke
- **Typography**: Albert Sans ExtraBold (72px, tight tracking -0.04em)
- **Palette**: Pitch #0d0e12, Coral #d96b52, Sky #38bdf8
- **Easing**: back.out(1.6) word-by-word pop (180ms)
- **Beats**: 0–2s Hook text · 2–5s Metric burst + karaoke · 5–7s CTA pill`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-shorts';
      comp.name = 'Vertical 9:16 Reel';
      comp.width = 1080;
      comp.height = 1920;
      comp.duration = 7;
      comp.outPoint = 7;
      comp.captions.preset = 'bold-outline';
      comp.captions.position = 'center';
      comp.captions.scale = 1.35;
      comp.elements = [
        createBaseElement({
          id: 'sh-bg',
          role: 'block',
          tag: 'block',
          label: 'V1 · Vertical Aurora',
          blockType: 'liquid-bg',
          blockParams: { primary: '#d96b52', secondary: '#38bdf8', surface: '#0d0e12' },
          start: 0,
          duration: 7,
          track: 0,
          transform: { x: 0, y: 0, z: 0, width: 1080, height: 1920, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'sh-title',
          role: 'text',
          tag: 'h1',
          label: 'T1 · Hook Headline',
          text: 'THIS REPLACED OUR ENTIRE RENDER PIPELINE',
          start: 0.1,
          duration: 6.5,
          track: 1,
          transform: { x: 90, y: 240, z: 0, width: 900, height: 280, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
          style: {
            background: 'transparent',
            color: '#f7f8f5',
            borderColor: 'transparent',
            borderWidth: 0,
            borderRadius: 0,
            boxShadow: 'none',
            mixBlendMode: 'normal',
            fontFamily: 'Albert Sans',
            fontSize: 64,
            fontWeight: 800,
            letterSpacing: -0.02,
            lineHeight: 1.08,
            textAlign: 'center',
            textTransform: 'uppercase',
            italic: false,
            displayMode: 'block',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 8,
          },
        }),
        createBaseElement({
          id: 'sh-kpi',
          role: 'block',
          tag: 'block',
          label: 'V2 · KPI Counter',
          blockType: 'kpi-counter',
          blockParams: { prefix: '', target: 4, suffix: 'K 60fps', label: 'WebCodecs Native', accent: '#d96b52' },
          start: 0.8,
          duration: 6.0,
          track: 2,
          transform: { x: 160, y: 1260, z: 0, width: 760, height: 260, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'ai-devtools-ui-walkthrough',
    title: 'AI Agent IDE Walkthrough',
    category: 'Data & UI',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Glassmorphic UI walkthrough with live terminal typing, 3D inspector card, and latency HUD.',
    palette: ['#38bdf8', '#d96b52', '#0d0e12'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['ui', 'devtools', 'ide', 'walkthrough'],
    useCase: 'UI Walkthrough',
    videoType: 'UI Animation',
    industry: 'AI & DevTools',
    brandStyle: 'Aegis Glass HUD',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Walk through an AI coding assistant workflow with animated terminal typing, 3D floating inspector card, and latency metrics.',
    previewStyle: 'data-flow',
    designMd: `# Design.md — AI Agent IDE Walkthrough
- **Typography**: Inter UI + IBM Plex Mono (14px terminal stream)
- **Palette**: Deep Slate #0d0e12, Sky #38bdf8, Coral #d96b52
- **Easing**: expo.out (0.5s) for glassmorphic panel dock
- **Beats**: 0–2s Terminal boot · 2–6s 3D inspector callout · 6–8s Latency badge`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-ide-walkthrough';
      comp.name = 'AI IDE Walkthrough';
      comp.fps = 60;
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'ide-bg',
          role: 'block',
          tag: 'block',
          label: 'V1 · Studio Aurora',
          blockType: 'liquid-bg',
          blockParams: { primary: '#38bdf8', secondary: '#d96b52', surface: '#0d0e12' },
          start: 0,
          duration: 8,
          track: 0,
          transform: { x: 0, y: 0, z: 0, width: 1920, height: 1080, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 0.75, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'ide-code',
          role: 'block',
          tag: 'block',
          label: 'V2 · Agent Code Stream',
          blockType: 'code-typing',
          blockParams: { fileName: 'agent.workflow.ts', code: 'await aegis.agent.run({ model: "deepseek-v4.1-flash", mode: "codeless-remix" });', accent: '#38bdf8' },
          start: 0.2,
          duration: 6.5,
          track: 1,
          transform: { x: 140, y: 240, z: 20, width: 920, height: 480, scale: 1, rotation: 0, rotationX: 2, rotationY: -4, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'ide-hud',
          role: 'block',
          tag: 'block',
          label: 'V3 · Latency HUD',
          blockType: 'liquid-glass',
          blockParams: { heading: 'Token Latency', metric: '18 ms', caption: 'DeepSeek V4.1 Flash Streaming', accent: '#d96b52' },
          start: 1.0,
          duration: 6.5,
          track: 2,
          transform: { x: 1140, y: 310, z: 50, width: 620, height: 320, scale: 1, rotation: 0, rotationX: 4, rotationY: 6, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'fintech-card-reveal',
    title: 'Fintech Treasury 3D Reveal',
    category: 'Ads & Product',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Obsidian 3D card tilt reveal with real-time APY counter and sleek sky-blue highlights.',
    palette: ['#38bdf8', '#14161c', '#d96b52'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['fintech', '3d', 'card', 'treasury'],
    useCase: 'Product Launch',
    videoType: '3D Animation',
    industry: 'Fintech',
    brandStyle: 'Obsidian Metal & Sky',
    creationModels: ['DeepSeek V4.1 Flash', 'Gemini 2.5 Pro'],
    remixPrompt: 'Reveal a modern fintech corporate treasury card in 3D perspective with live yield counters and sleek cyan highlights.',
    previewStyle: 'card-orbit',
    designMd: `# Design.md — Fintech Treasury 3D Reveal
- **Typography**: Plus Jakarta Sans + Tabular Figures
- **Palette**: Obsidian #14161c, Cyan #38bdf8, Coral #d96b52
- **Easing**: cubic-bezier(0.16, 1, 0.3, 1) 3D card orbit
- **Beats**: 0–2s Card edge sweep · 2–5.5s APY counter roll · 5.5–8s Lockup`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-fintech-3d';
      comp.name = 'Fintech 3D Reveal';
      comp.fps = 60;
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'fin-card',
          role: 'block',
          tag: 'block',
          label: 'V1 · 3D Treasury Card',
          blockType: 'magnetic-card',
          blockParams: { title: 'Aegis Treasury Black', subtitle: 'Instant Global Settlement · 5.15% APY', accent: '#38bdf8' },
          start: 0.2,
          duration: 7.2,
          track: 0,
          transform: { x: 220, y: 260, z: 60, width: 720, height: 440, scale: 1, rotation: -2, rotationX: 8, rotationY: -10, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'fin-kpi',
          role: 'block',
          tag: 'block',
          label: 'V2 · Volume Counter',
          blockType: 'kpi-counter',
          blockParams: { prefix: '$', target: 420, suffix: 'M', label: 'Daily Treasury Volume', accent: '#d96b52' },
          start: 1.2,
          duration: 6.2,
          track: 1,
          transform: { x: 1060, y: 360, z: 0, width: 680, height: 240, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1000, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'saas-kinetic-type',
    title: 'SaaS Kinetic Typography Hero',
    category: 'Motion Design',
    dimensions: '1920 × 1080 · 30fps',
    description: 'High-impact kinetic headline sequence paired with a coral-accented brand outro.',
    palette: ['#d96b52', '#f5f6f8', '#14161c'],
    duration: '6s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['typography', 'saas', 'kinetic', 'promo'],
    useCase: 'SaaS Promo',
    videoType: 'Text Animation',
    industry: 'SaaS',
    brandStyle: 'High-Contrast Kinetic',
    creationModels: ['DeepSeek V4.1 Flash', 'GPT-4o'],
    remixPrompt: 'Build a punchy 6-second SaaS launch teaser using spring-animated kinetic headlines and a coral-accented CTA lockup.',
    previewStyle: 'kinetic-type',
    designMd: `# Design.md — SaaS Kinetic Typography Hero
- **Typography**: Albert Sans Black (84px, line-height 1.02)
- **Palette**: Charcoal #14161c, Snow #f5f6f8, Coral #d96b52
- **Easing**: spring(1, 0.65) kinetic word slam
- **Beats**: 0–1.8s Word cascade · 1.8–4.2s Value prop · 4.2–6s Coral outro`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-saas-type';
      comp.name = 'SaaS Kinetic Type';
      comp.duration = 6;
      comp.outPoint = 6;
      comp.elements = [
        createBaseElement({
          id: 'saas-head',
          role: 'text',
          tag: 'h1',
          label: 'T1 · Kinetic Statement',
          text: 'SHIP WORKFLOWS 10× FASTER.',
          start: 0.1,
          duration: 3.4,
          track: 0,
          transform: { x: 160, y: 340, z: 0, width: 1600, height: 260, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
          style: {
            background: 'transparent',
            color: '#f5f6f8',
            borderColor: 'transparent',
            borderWidth: 0,
            borderRadius: 0,
            boxShadow: 'none',
            mixBlendMode: 'normal',
            fontFamily: 'Albert Sans',
            fontSize: 96,
            fontWeight: 800,
            letterSpacing: -0.03,
            lineHeight: 1.04,
            textAlign: 'center',
            textTransform: 'uppercase',
            italic: false,
            displayMode: 'block',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 8,
          },
        }),
        createBaseElement({
          id: 'saas-outro',
          role: 'block',
          tag: 'block',
          label: 'V2 · SaaS CTA Lockup',
          blockType: 'logo-outro',
          blockParams: { brand: 'Aegis Cloud', tagline: 'Zero-config automation for modern teams.', cta: 'Start Free Trial', accent: '#d96b52' },
          start: 3.0,
          duration: 3.0,
          track: 1,
          transform: { x: 420, y: 320, z: 0, width: 1080, height: 420, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'hardware-feature-orbit',
    title: 'Neural Core Hardware Feature',
    category: 'Featured',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Precision hardware spec reveal with orbital portal iris and throughput benchmark bars.',
    palette: ['#d96b52', '#38bdf8', '#0d0e12'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['hardware', 'silicon', '3d', 'benchmarks'],
    useCase: 'Feature Reveal',
    videoType: '3D Animation',
    industry: 'Hardware',
    brandStyle: 'Precision Studio Dark',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Showcase next-gen neural silicon specs with orbital portal rings, 60fps throughput bars, and architectural HUD callouts.',
    previewStyle: 'blue-beam',
    designMd: `# Design.md — Neural Core Hardware Feature
- **Typography**: Eurostile / Space Grotesk + Mono Telemetry
- **Palette**: Void #0d0e12, Sky #38bdf8, Coral #d96b52
- **Easing**: power4.out (0.7s) for orbital iris expansion
- **Beats**: 0–2.5s Silicon ring iris · 2.5–6s TOPS bar race · 6–8s Spec lockup`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-hw-orbit';
      comp.name = 'Neural Core Feature';
      comp.fps = 60;
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'hw-portal',
          role: 'block',
          tag: 'block',
          label: 'V1 · Orbital Silicon Ring',
          blockType: 'portal',
          blockParams: { ringColor: '#38bdf8', rings: 7 },
          start: 0,
          duration: 7.5,
          track: 0,
          transform: { x: 180, y: 220, z: 0, width: 620, height: 620, scale: 1.15, rotation: 0, rotationX: 12, rotationY: -8, perspective: 1200, opacity: 0.85, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'hw-chart',
          role: 'block',
          tag: 'block',
          label: 'V2 · TOPS Benchmark Chart',
          blockType: 'data-chart',
          blockParams: { title: 'NPU Inference (TOPS)', bars: 'Gen1:45, Gen2:92, Gen3:168, N1 Pro:320', accent: '#d96b52' },
          start: 0.8,
          duration: 6.8,
          track: 1,
          transform: { x: 880, y: 280, z: 20, width: 880, height: 480, scale: 1, rotation: 0, rotationX: 0, rotationY: 4, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-figma-motion',
    title: 'Figma — Figma Motion',
    category: 'Motion Design',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Precision vector-curve choreography with multi-cursor bezier handles, smart-animate springs, and vibrant Figma palette.',
    palette: ['#a259ff', '#0acf83', '#1e1e1e'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'figma', 'bezier', 'vector'],
    useCase: 'Feature Reveal',
    videoType: 'UI Animation',
    industry: 'SaaS',
    brandStyle: 'OpenDesign · Vector Spring',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Create a Figma Motion reel featuring animated cubic-bezier handles, multiplayer cursor trails, and snappy spring component transitions.',
    previewStyle: 'bezier-curve',
    designMd: `# Design.md — Figma Motion (OpenDesign)
- **Typography**: Inter SemiBold (68px, -0.03em) + JetBrains Mono coordinates
- **Palette**: Canvas #1e1e1e, Figma Purple #a259ff, Emerald #0acf83
- **Easing**: cubic-bezier(0.34, 1.56, 0.64, 1) spring overshoot
- **Beats**: 0–2s Bezier curve draw · 2–5.5s Multiplayer cursor morph · 5.5–8s Component lockup`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-figma-motion';
      comp.name = 'Figma Motion';
      comp.fps = 60;
      comp.background = '#1e1e1e';
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'figma-glass',
          role: 'block',
          tag: 'block',
          label: 'V1 · Smart Animate Canvas',
          blockType: 'liquid-glass',
          blockParams: { title: 'Smart Animate · Spring(1, 80, 10)', accent: '#a259ff' },
          start: 0,
          duration: 7.5,
          track: 0,
          transform: { x: 160, y: 180, z: 0, width: 880, height: 520, scale: 1, rotation: 0, rotationX: 4, rotationY: -6, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'figma-outro',
          role: 'block',
          tag: 'block',
          label: 'V2 · Figma Motion Lockup',
          blockType: 'logo-outro',
          blockParams: { brand: 'Figma Motion', tagline: 'Design systems in motion.', cta: 'Open Canvas', accent: '#0acf83' },
          start: 4.5,
          duration: 3.5,
          track: 1,
          transform: { x: 510, y: 360, z: 0, width: 900, height: 360, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-notion-agents',
    title: 'Notion — Custom Agents',
    category: 'Data & UI',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Calm monochrome workspace aesthetic with pulsing AI agent nodes, structured doc blocks, and instant workflow triggers.',
    palette: ['#ffffff', '#2f2f2f', '#eb5757'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'notion', 'agents', 'workspace'],
    useCase: 'UI Walkthrough',
    videoType: 'UI Animation',
    industry: 'AI & DevTools',
    brandStyle: 'OpenDesign · Editorial Workspace',
    creationModels: ['DeepSeek V4.1 Flash', 'GPT-4o'],
    remixPrompt: 'Animate a Notion Custom Agents showcase with clean monochrome doc blocks, pulsing agent nodes, and automated task routing.',
    previewStyle: 'agent-pulse',
    designMd: `# Design.md — Notion Custom Agents (OpenDesign)
- **Typography**: Lyon-Text / Inter Medium (54px, -0.02em)
- **Palette**: Warm Charcoal #191919, Paper #ffffff, Notion Coral #eb5757
- **Easing**: cubic-bezier(0.22, 1, 0.36, 1) calm settle
- **Beats**: 0–2s Agent node pulse · 2–5.5s Doc block cascade · 5.5–8s Workflow summary`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-notion-agents';
      comp.name = 'Notion Custom Agents';
      comp.fps = 60;
      comp.background = '#191919';
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'notion-code',
          role: 'block',
          tag: 'block',
          label: 'V1 · Agent Rule Stream',
          blockType: 'code-typing',
          blockParams: { fileName: 'agent.workflow.ts', code: 'onPageUpdate("Roadmap", () => agent.triageAndAssign());', accent: '#eb5757' },
          start: 0.2,
          duration: 5.5,
          track: 0,
          transform: { x: 180, y: 200, z: 0, width: 920, height: 420, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'notion-kpi',
          role: 'block',
          tag: 'block',
          label: 'V2 · Tasks Automated KPI',
          blockType: 'kpi-counter',
          blockParams: { label: 'Tasks Automated / Week', value: '14,820', delta: '+42%', accent: '#ffffff' },
          start: 2.0,
          duration: 5.8,
          track: 1,
          transform: { x: 1180, y: 280, z: 0, width: 560, height: 300, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-haus-blue-light',
    title: 'HAUS — Blue Light Product Launch',
    category: 'Ads & Product',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Architectural industrial reveal lit by sweeping cobalt light beams, anodized surfaces, and razor-sharp spec telemetry.',
    palette: ['#3b82f6', '#93c5fd', '#090b10'],
    duration: '9s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'haus', 'lighting', 'hardware'],
    useCase: 'Product Launch',
    videoType: '3D Animation',
    industry: 'Hardware',
    brandStyle: 'OpenDesign · Volumetric Blue',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Direct a HAUS Blue Light product launch with sweeping cobalt light beams, 3D anodized chassis tilt, and minimalist spec callouts.',
    previewStyle: 'blue-beam',
    designMd: `# Design.md — HAUS Blue Light Launch (OpenDesign)
- **Typography**: Neue Haas Grotesk / Albert Sans Light (60px, +0.04em tracking)
- **Palette**: Abyss #090b10, Cobalt Beam #3b82f6, Ice #93c5fd
- **Easing**: power4.inOut (0.9s) volumetric light sweep
- **Beats**: 0–3s Blue beam scan · 3–6.5s 3D chassis tilt · 6.5–9s Spec lockup`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-haus-blue-light';
      comp.name = 'HAUS Blue Light Launch';
      comp.fps = 60;
      comp.background = '#090b10';
      comp.duration = 9;
      comp.outPoint = 9;
      comp.elements = [
        createBaseElement({
          id: 'haus-portal',
          role: 'block',
          tag: 'block',
          label: 'V1 · Cobalt Light Iris',
          blockType: 'portal',
          blockParams: { ringColor: '#3b82f6', rings: 6 },
          start: 0,
          duration: 8.5,
          track: 0,
          transform: { x: 240, y: 180, z: 0, width: 680, height: 680, scale: 1.1, rotation: 0, rotationX: 10, rotationY: -12, perspective: 1200, opacity: 0.9, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'haus-card',
          role: 'block',
          tag: 'block',
          label: 'V2 · Anodized Product Spec',
          blockType: 'magnetic-card',
          blockParams: { title: 'HAUS · Series 01', subtitle: 'Precision Optical Blue Light Engine', accent: '#93c5fd' },
          start: 1.2,
          duration: 7.4,
          track: 1,
          transform: { x: 960, y: 280, z: 30, width: 760, height: 460, scale: 1, rotation: 0, rotationX: 4, rotationY: -8, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-framer-reel',
    title: 'Framer — Interactive Motion Reel',
    category: 'Motion Design',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Ultra-snappy kinetic typography and interactive layout morphs built for modern web design showcases.',
    palette: ['#0099ff', '#ffffff', '#0a0a0c'],
    duration: '7s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'framer', 'kinetic', 'interactive'],
    useCase: 'SaaS Promo',
    videoType: 'Text Animation',
    industry: 'SaaS',
    brandStyle: 'OpenDesign · Framer Kinetic',
    creationModels: ['DeepSeek V4.1 Flash', 'GPT-4o'],
    remixPrompt: 'Build a Framer Interactive Motion Reel with ultra-snappy kinetic type, electric blue accents, and rapid layout grid morphs.',
    previewStyle: 'kinetic-type',
    designMd: `# Design.md — Framer Interactive Reel (OpenDesign)
- **Typography**: Inter Tight Black (88px, -0.045em)
- **Palette**: Jet #0a0a0c, Framer Blue #0099ff, Crisp White #ffffff
- **Easing**: spring(1, 140, 14) rapid snap
- **Beats**: 0–1.5s Type slam · 1.5–4.5s Grid morph · 4.5–7s Publish CTA`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-framer-reel';
      comp.name = 'Framer Interactive Reel';
      comp.fps = 60;
      comp.background = '#0a0a0c';
      comp.duration = 7;
      comp.outPoint = 7;
      comp.elements = [
        createBaseElement({
          id: 'framer-head',
          role: 'text',
          tag: 'h1',
          label: 'T1 · Kinetic Headline',
          text: 'Ship sites at the speed of thought.',
          start: 0.1,
          duration: 3.8,
          track: 0,
          transform: { x: 180, y: 320, z: 0, width: 1560, height: 240, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
          style: {
            background: 'transparent',
            color: '#ffffff',
            borderColor: 'transparent',
            borderWidth: 0,
            borderRadius: 0,
            boxShadow: 'none',
            mixBlendMode: 'normal',
            fontFamily: 'Albert Sans',
            fontSize: 82,
            fontWeight: 800,
            letterSpacing: -0.04,
            lineHeight: 1.04,
            textAlign: 'center',
            textTransform: 'none',
            italic: false,
            displayMode: 'block',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 8,
          },
        }),
        createBaseElement({
          id: 'framer-outro',
          role: 'block',
          tag: 'block',
          label: 'V2 · Framer Outro',
          blockType: 'logo-outro',
          blockParams: { brand: 'Framer Motion', tagline: 'Interactive web. Zero friction.', cta: 'Publish Live', accent: '#0099ff' },
          start: 3.8,
          duration: 3.2,
          track: 1,
          transform: { x: 510, y: 360, z: 0, width: 900, height: 360, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-lovable-launch',
    title: 'Lovable — AI App Launch',
    category: 'Ads & Product',
    dimensions: '1920 × 1080 · 60fps',
    description: 'Warm gradient-lit 3D app cards orbiting a prompt-to-product core with live deployment counters.',
    palette: ['#ff5e7e', '#8b5cf6', '#111018'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'lovable', 'ai-app', 'orbit'],
    useCase: 'Product Launch',
    videoType: '3D Animation',
    industry: 'AI & DevTools',
    brandStyle: 'OpenDesign · Warm Gradient 3D',
    creationModels: ['DeepSeek V4.1 Flash', 'Claude 3.7 Sonnet'],
    remixPrompt: 'Create a Lovable AI App Launch video with orbiting 3D UI cards, warm rose-violet glow, and prompt-to-production reveal.',
    previewStyle: 'card-orbit',
    designMd: `# Design.md — Lovable AI App Launch (OpenDesign)
- **Typography**: Plus Jakarta Sans ExtraBold (64px, -0.03em)
- **Palette**: Night #111018, Rose #ff5e7e, Violet #8b5cf6
- **Easing**: cubic-bezier(0.16, 1, 0.3, 1) orbital float
- **Beats**: 0–2s Prompt spark · 2–5.5s 3D card orbit · 5.5–8s Live deploy lockup`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-lovable-launch';
      comp.name = 'Lovable AI App Launch';
      comp.fps = 60;
      comp.background = '#111018';
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'lovable-bg',
          role: 'block',
          tag: 'block',
          label: 'V1 · Aurora Mesh',
          blockType: 'liquid-bg',
          blockParams: { colorA: '#ff5e7e', colorB: '#8b5cf6' },
          start: 0,
          duration: 8,
          track: 0,
          transform: { x: 0, y: 0, z: 0, width: 1920, height: 1080, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 0.7, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'lovable-card',
          role: 'block',
          tag: 'block',
          label: 'V2 · Orbiting App Card',
          blockType: 'magnetic-card',
          blockParams: { title: 'Prompt → Full-Stack App', subtitle: 'React + Auth + Postgres in 30s', accent: '#ff5e7e' },
          start: 0.8,
          duration: 6.8,
          track: 1,
          transform: { x: 560, y: 290, z: 25, width: 800, height: 460, scale: 1, rotation: 0, rotationX: 6, rotationY: -6, perspective: 1200, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
  {
    id: 'opendesign-glean-search',
    title: 'Glean — Enterprise Search Reveal',
    category: 'Data & UI',
    dimensions: '1920 × 1080 · 60fps',
    description: 'High-trust enterprise knowledge graph reveal with streaming data connectors, instant search bars, and precision metrics.',
    palette: ['#4f46e5', '#22d3ee', '#0c101b'],
    duration: '8s',
    aspect: '16:9',
    source: 'Aegis Motion',
    tags: ['opendesign', 'glean', 'enterprise', 'search'],
    useCase: 'Feature Reveal',
    videoType: 'Graphic Animation',
    industry: 'SaaS',
    brandStyle: 'OpenDesign · Enterprise Graph',
    creationModels: ['DeepSeek V4.1 Flash', 'Gemini 2.5 Pro'],
    remixPrompt: 'Reveal an enterprise AI search engine with flowing connector nodes, instant query resolution, and verified citation metrics.',
    previewStyle: 'data-flow',
    designMd: `# Design.md — Glean Enterprise Search (OpenDesign)
- **Typography**: Inter Bold (58px) + IBM Plex Mono connectors
- **Palette**: Navy #0c101b, Indigo #4f46e5, Cyan #22d3ee
- **Easing**: expo.out (0.55s) for data stream & bar reveal
- **Beats**: 0–2s Connector stream · 2–5.5s Query & bar chart · 5.5–8s Trust KPI`,
    build: () => {
      const comp = buildWelcomeComposition();
      comp.id = 'comp-glean-search';
      comp.name = 'Glean Enterprise Search';
      comp.fps = 60;
      comp.background = '#0c101b';
      comp.duration = 8;
      comp.outPoint = 8;
      comp.elements = [
        createBaseElement({
          id: 'glean-chart',
          role: 'block',
          tag: 'block',
          label: 'V1 · Knowledge Graph Throughput',
          blockType: 'data-chart',
          blockParams: { title: 'Indexed Docs (Millions)', bars: 'Slack:42, Drive:88, Jira:64, GitHub:115', accent: '#22d3ee' },
          start: 0.4,
          duration: 7.0,
          track: 0,
          transform: { x: 180, y: 260, z: 0, width: 880, height: 480, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
        createBaseElement({
          id: 'glean-kpi',
          role: 'block',
          tag: 'block',
          label: 'V2 · Query Latency KPI',
          blockType: 'kpi-counter',
          blockParams: { label: 'Median Answer Time', value: '140ms', delta: '100+ Connectors', accent: '#4f46e5' },
          start: 1.8,
          duration: 5.8,
          track: 1,
          transform: { x: 1140, y: 340, z: 0, width: 580, height: 320, scale: 1, rotation: 0, rotationX: 0, rotationY: 0, perspective: 1100, opacity: 1, anchorX: 0.5, anchorY: 0.5 },
        }),
      ];
      comp.animations = [];
      return [comp];
    },
  },
];

export function createInitialOpenMotionPayload(): OpenMotionProjectPayload {
  const comps = OPENMOTION_TEMPLATES[0].build();
  return {
    spec: 'openmotion/motion-package@0.2',
    theme: 'dark',
    activeCompositionId: comps[0].id,
    compositions: comps,
    assets: [
      { id: 'ast-figma', kind: 'image', name: 'figma-logo.png', url: '/assets/mascot/aegi/color/idle.svg', width: 512, height: 512 },
      { id: 'ast-pulse', kind: 'audio', name: 'synth-pulse-120bpm.wav', url: 'synth://120bpm', duration: 10 },
    ],
    renders: [],
    lastPrompt: '',
  };
}
