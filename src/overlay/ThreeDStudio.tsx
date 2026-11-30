import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import gsap from 'gsap';
import {
  ArrowLeft,
  ChevronRight,
  Crosshair,
  Download,
  Eye,
  Layers,
  ListTree,
  Microscope,
  Pause,
  Play,
  RotateCcw,
  Box,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ThreeDPartSpec, ThreeDSceneSpec } from '../shared/types.js';
import { apiPost } from '../renderer/lib/api.js';
import { playPreparedSpeech, prepareSpeechAudio, speakNeuralExclusive, stopAllSpeech } from '../renderer/lib/speechPlayer.js';
import { buildPartRuntime, type BuiltPartRuntime } from './threeEngine.js';

interface ThreeDStudioProps {
  scene: ThreeDSceneSpec;
  /** Live Three.js snippet returned by Gemini Web (`buildScene(THREE, scene, camera, renderer)`). Rendered in place of the structured parts when present. */
  codeSnippet?: string;
  styleMode?: 'pbr' | 'cad' | 'sketchy';
  compact?: boolean;
  minimalOverlay?: boolean;
  onSceneChange?: (nextScene: ThreeDSceneSpec) => void;
  onSaveToMemory?: (title: string, content: string) => void;
  onSwitchTo2D?: (topic: string) => void;
}

interface RenderMetrics {
  fps: number;
  drawCalls: number;
  triangles: number;
  buildMs: number;
  geometries: number;
}

/**
 * Gemini's `buildScene` returns a structured `parts` manifest that describes how the object
 * assembles. Normalize the loose runtime shape into `ThreeDPartSpec[]` so the studio can do a
 * part-by-part reveal with projected "this area is this" callouts and per-part narration.
 */
function normalizeSnippetParts(raw: unknown, scope: THREE.Object3D): ThreeDPartSpec[] {
  if (!Array.isArray(raw)) return [];
  try {
    scope.updateMatrixWorld(true);
  } catch {}
  const parts: ThreeDPartSpec[] = [];
  raw.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const o = item as Record<string, unknown>;
    const id = String(o.id || o.name || `part-${i + 1}`).trim() || `part-${i + 1}`;
    const name = String(o.name || o.label || id).trim() || id;
    let position: [number, number, number] | null = null;
    if (Array.isArray(o.position) && o.position.length >= 3) {
      const nums = o.position.slice(0, 3).map((n) => Number(n));
      if (nums.every((n) => Number.isFinite(n))) position = [nums[0], nums[1], nums[2]];
    }
    if (!position) {
      const obj = scope.getObjectByName(id);
      if (obj) {
        const v = new THREE.Vector3();
        obj.getWorldPosition(v);
        position = [v.x, v.y, v.z];
      } else {
        position = [0, 0, 0];
      }
    }
    parts.push({
      id,
      name,
      shape: 'box',
      position,
      scale: [1, 1, 1],
      color: typeof o.color === 'string' && o.color.trim() ? o.color.trim() : '#d96b52',
      description: String(o.description || o.note || name),
      cameraOffset: [2.4, 1.5, 3.2],
      followUps: Array.isArray(o.followUps) ? (o.followUps as unknown[]).map(String).slice(0, 4) : undefined,
    });
  });
  return parts;
}

/**
 * Rebuild a Gemini/Three.js snippet as a hand-drawn technical sketch: matte toon surfaces tinted
 * from the original palette, graphite edge lines, no environment reflections, no shadows.
 */
function sketchifySnippet(scope: THREE.Object3D, scene: THREE.Scene) {
  try {
    scene.background = null;
    scene.environment = null;
  } catch {}
  // Snippets often add their own key/fill lights directly to the scene, not the model root.
  // Collect first so removing children never skips siblings during traversal.
  const strayLights: THREE.Object3D[] = [];
  scene.traverse((obj) => {
    if ((obj as THREE.Light).isLight) strayLights.push(obj);
  });
  for (const light of strayLights) {
    try {
      light.parent?.remove(light);
    } catch {}
  }
  const ink = 0x262b33;
  scope.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const source = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
      | (THREE.Material & { color?: THREE.Color; opacity?: number; transparent?: boolean; side?: THREE.Side })
      | undefined;
    const tint = source?.color ? source.color.clone() : new THREE.Color(0xbfa58a);
    const hsl = { h: 0, s: 0, l: 0 };
    tint.getHSL(hsl);
    if (hsl.l > 0.86) tint.setHSL(hsl.h, Math.min(0.34, hsl.s), 0.72);
    if (hsl.l < 0.07) tint.setHSL(hsl.h, Math.min(0.34, Math.max(0.08, hsl.s)), 0.22);
    const mat = new THREE.MeshToonMaterial({
      color: tint,
      transparent: Boolean(source?.transparent),
      opacity: typeof source?.opacity === 'number' ? source.opacity : 1,
      side: source?.side ?? THREE.FrontSide,
      vertexColors: Boolean(mesh.geometry.getAttribute('color')),
    });
    (mat as THREE.Material & { flatShading?: boolean }).flatShading = true;
    mesh.material = mat;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    try {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry, 26),
        new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.42, depthWrite: false }),
      );
      edges.name = `${mesh.name || 'mesh'}-ink`;
      edges.userData.aegisInk = true;
      edges.raycast = () => {};
      mesh.add(edges);
    } catch {}
  });
  scene.add(new THREE.HemisphereLight(0xfff8ea, 0x8a8172, 1.5));
  const key = new THREE.DirectionalLight(0xfff0d8, 2.0);
  key.position.set(4, 7, 5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xcfd8e3, 0.6);
  fill.position.set(-5, 2, -4);
  scene.add(fill);
}

export const ThreeDStudio: React.FC<ThreeDStudioProps> = ({
  scene: initialScene,
  codeSnippet,
  styleMode: initialStyle,
  compact = false,
  minimalOverlay = false,
  onSceneChange,
  onSaveToMemory,
  onSwitchTo2D,
}) => {
  const [scene, setScene] = useState<ThreeDSceneSpec>(initialScene);
  const [sceneStack, setSceneStack] = useState<ThreeDSceneSpec[]>([]);
  const [renderStyle, setRenderStyle] = useState<'pbr' | 'cad' | 'sketchy'>(
    initialStyle || initialScene.styleDefault || 'sketchy',
  );
  const [cutaway, setCutaway] = useState(true);
  const [explode, setExplode] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [selectedPart, setSelectedPart] = useState<ThreeDPartSpec | null>(initialScene.parts[0] ?? null);
  const [qaInput, setQaInput] = useState('');
  const [qaAnswer, setQaAnswer] = useState<string>(initialScene.summary);
  const [followUps, setFollowUps] = useState<string[]>(
    initialScene.parts[0]?.followUps ?? ['Toggle cutaway shell', 'Play step-by-step walkthrough'],
  );
  const [walkthroughIdx, setWalkthroughIdx] = useState(0);
  const [revealedCount, setRevealedCount] = useState(1);
  const [autoNarrate, setAutoNarrate] = useState(true);
  const [muted, setMuted] = useState(false);
  const [projectedLabels, setProjectedLabels] = useState<Array<{ id: string; name: string; x: number; y: number; color: string; active: boolean }>>([]);
  const [expanding, setExpanding] = useState(false);
  const [exportingGlb, setExportingGlb] = useState(false);
  const [showPartsPanel, setShowPartsPanel] = useState(!compact);
  const [metrics, setMetrics] = useState<RenderMetrics>({
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    buildMs: 0,
    geometries: 0,
  });
  const [localGlbUrl, setLocalGlbUrl] = useState<string | null>(initialScene.glbUrl ?? null);
  // Structured parts that a Gemini Web `buildScene` returned at runtime (drives part-by-part reveal).
  const [snippetParts, setSnippetParts] = useState<ThreeDPartSpec[]>([]);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const runtimesRef = useRef<BuiltPartRuntime[]>([]);
  const targetRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));
  const sphericalRef = useRef({ radius: 6.4, theta: 0.68, phi: 1.15 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const snippetPartsRef = useRef<ThreeDPartSpec[]>([]);
  const snippetObjectsRef = useRef<Array<{ id: string; obj: THREE.Object3D | null }>>([]);

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const cutawayRef = useRef(cutaway);
  cutawayRef.current = cutaway;
  const explodeRef = useRef(explode);
  explodeRef.current = explode;
  const revealedCountRef = useRef(revealedCount);
  revealedCountRef.current = revealedCount;
  const selectedPartIdRef = useRef<string | null>(selectedPart?.id ?? null);
  selectedPartIdRef.current = selectedPart?.id ?? null;

  useEffect(() => {
    setScene(initialScene);
    setSceneStack([]);
    setSelectedPart(initialScene.parts[0] ?? null);
    setQaAnswer(initialScene.parts[0]?.description || initialScene.summary);
    setFollowUps(initialScene.parts[0]?.followUps ?? ['Toggle cutaway shell', 'Compare key parts', 'Quiz me on this']);
    setWalkthroughIdx(0);
    setRevealedCount(1);
    setAutoNarrate(true);
    setLocalGlbUrl(initialScene.glbUrl ?? null);
    setSnippetParts([]);
    snippetPartsRef.current = [];
    snippetObjectsRef.current = [];
  }, [initialScene]);

  // Live Part-by-Part Assembly + Synchronized Voice Narration (builds 1 part at a time while speaking!)
  useEffect(() => {
    const parts = snippetParts.length ? snippetParts : scene.parts;
    const total = parts.length;
    if (!total) return;
    const idx = Math.min(revealedCount - 1, total - 1);
    const currentPart = parts[idx];
    if (!currentPart) return;

    setSelectedPart(currentPart);
    setQaAnswer(currentPart.description || scene.summary);

    // Reveal the newly added part with spring animation
    const rt = runtimesRef.current[idx];
    if (rt && !rt.root.visible) {
      rt.root.visible = true;
      const targetScale = (rt.root.userData.targetScale as THREE.Vector3 | undefined) || new THREE.Vector3(1, 1, 1);
      rt.root.scale.set(0.01, 0.01, 0.01);
      gsap.to(rt.root.scale, {
        x: targetScale.x,
        y: targetScale.y,
        z: targetScale.z,
        duration: 0.55,
        ease: 'back.out(1.4)',
      });
    }

    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const advanceNext = () => {
      if (cancelled || !autoNarrate) return;
      if (revealedCount < total) {
        setRevealedCount((c) => Math.min(total, c + 1));
      }
    };

    const spokenText =
      idx === 0
        ? `${scene.title}. First, ${currentPart.name}: ${currentPart.description}`
        : `${currentPart.name}: ${currentPart.description}`;

    if (!muted && autoNarrate) {
      const nextPart = idx + 1 < total ? parts[idx + 1] : null;
      const nextText = nextPart ? `${nextPart.name}: ${nextPart.description}` : '';
      const nextPrefetch = nextText ? prepareSpeechAudio({ text: nextText, language: 'auto-in' }) : null;
      void speakNeuralExclusive({
        text: spokenText,
        language: 'auto-in',
        onEnd: () => {
          if (cancelled) {
            void nextPrefetch?.then((p) => p.revoke());
            return;
          }
          if (nextPrefetch && idx + 1 < total) {
            fallbackTimer = setTimeout(advanceNext, 180);
          } else {
            fallbackTimer = setTimeout(advanceNext, 350);
          }
        },
      });
      // Safety ceiling if TTS takes too long so assembly never stalls
      fallbackTimer = setTimeout(advanceNext, 9500);
    } else if (autoNarrate && revealedCount < total) {
      fallbackTimer = setTimeout(advanceNext, 1000);
    }

    return () => {
      cancelled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [scene, snippetParts, revealedCount, autoNarrate, muted]);

  useEffect(() => {
    return () => {
      stopAllSpeech();
    };
  }, []);

  const resetCamera = () => {
    gsap.to(targetRef.current, { x: 0, y: 0, z: 0, duration: 0.7, ease: 'power3.out' });
    gsap.to(sphericalRef.current, { radius: 6.4, theta: 0.68, phi: 1.15, duration: 0.75, ease: 'power3.out' });
  };

  const flyToPart = (part: ThreeDPartSpec, closer = false) => {
    setSelectedPart(part);
    const target = new THREE.Vector3(...part.position);
    const offset = part.cameraOffset ?? [2.4, 1.5, 3.2];
    const zoomFactor = closer ? 0.56 : 0.88;
    const destPos = new THREE.Vector3(
      target.x + offset[0] * zoomFactor,
      target.y + offset[1] * zoomFactor,
      target.z + offset[2] * zoomFactor,
    );
    const rel = destPos.clone().sub(target);
    const nextSpherical = new THREE.Spherical().setFromVector3(rel);

    gsap.to(targetRef.current, {
      x: target.x,
      y: target.y,
      z: target.z,
      duration: 0.78,
      ease: 'power3.out',
    });
    gsap.to(sphericalRef.current, {
      radius: Math.max(1.8, Math.min(12, nextSpherical.radius)),
      theta: nextSpherical.theta,
      phi: Math.max(0.24, Math.min(Math.PI - 0.24, nextSpherical.phi)),
      duration: 0.85,
      ease: 'power3.out',
    });
  };

  const triggerDeepDive = async (prompt: string, focusPart?: ThreeDPartSpec | null) => {
    if (expanding) return;
    setExpanding(true);
    if (focusPart) flyToPart(focusPart, true);
    try {
      const res = await apiPost<{ mode: '3d' | '2d'; scene?: ThreeDSceneSpec }>('/api/visual/generate', {
        prompt,
        mode: '3d',
        style: renderStyle === 'sketchy' ? 'sketchy' : 'pbr',
      });
      if (res.scene) {
        setSceneStack((prev) => [...prev, scene]);
        setScene(res.scene);
        setSelectedPart(res.scene.parts[0] ?? null);
        setQaAnswer(res.scene.summary);
        setFollowUps(res.scene.parts[0]?.followUps ?? ['Return to parent scale']);
        setWalkthroughIdx(0);
        setExplode(0);
        onSceneChange?.(res.scene);
        resetCamera();
      }
    } finally {
      setExpanding(false);
    }
  };

  const popSceneStack = () => {
    if (!sceneStack.length) return;
    const prev = sceneStack[sceneStack.length - 1];
    setSceneStack((s) => s.slice(0, -1));
    setScene(prev);
    setSelectedPart(prev.parts[0] ?? null);
    setQaAnswer(prev.summary);
    setFollowUps(prev.parts[0]?.followUps ?? []);
    onSceneChange?.(prev);
    resetCamera();
  };

  const askRegionQuestion = async (part: ThreeDPartSpec, customQ?: string) => {
    const q = (customQ || '').trim();
    // Real-time deep-dive trigger directly from natural language ("expand the human brain and show me the neurons")
    if (q && /(expand|zoom inside|show.*neuron|microscopic|inside.*brain|dive into|sub-?scene|break down.*cell)/i.test(q)) {
      await triggerDeepDive(q, part);
      return;
    }

    setSelectedPart(part);
    try {
      const res = await apiPost<{ answer: string; followUps: string[] }>('/api/visual/region-qa', {
        sceneTitle: scene.title,
        partName: part.name,
        partDescription: part.description,
        question: q || `Explain ${part.name}`,
        followUps: part.followUps,
      });
      setQaAnswer(res.answer);
      setFollowUps(res.followUps);
    } catch {
      setQaAnswer(`${part.name}: ${part.description}`);
      setFollowUps(part.followUps ?? []);
    }
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const buildStart = performance.now();
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 400;

    const threeScene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.08, 120);
    cameraRef.current = camera;

    // Gemini Web snippets normally ship PBR materials + their own lighting. In sketchy mode we
    // strip that look (no PMREM, no shadows, no glossy response) and rebuild every mesh as matte
    // toon ink with graphite edge outlines on paper.
    const usesSnippet = Boolean(codeSnippet && codeSnippet.trim());
    const sketchySnippet = usesSnippet && renderStyle === 'sketchy';
    const isLightweight = renderStyle === 'sketchy' || renderStyle === 'cad';
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: isLightweight ? 'default' : 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isLightweight ? 1.5 : 2));
    renderer.toneMapping = isLightweight ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isLightweight ? 1 : 1.1;
    renderer.shadowMap.enabled = !isLightweight;
    if (!isLightweight) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Lightweight fast Hemisphere+Directional lighting for sketchy/CAD (skip heavy PMREM bake on low-end GPUs!)
    let pmrem: THREE.PMREMGenerator | null = null;
    let envTex: THREE.Texture | null = null;
    if (!isLightweight) {
      pmrem = new THREE.PMREMGenerator(renderer);
      envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      threeScene.environment = envTex;
    }

    if (!usesSnippet) {
      threeScene.add(new THREE.HemisphereLight(0xf5f5ff, 0x55505a, isLightweight ? 1.4 : 0.65));
      threeScene.add(new THREE.AmbientLight(0xdbeafe, renderStyle === 'pbr' ? 0.35 : 0.65));

      const keyLight = new THREE.DirectionalLight(0xfff2db, renderStyle === 'pbr' ? 2.1 : 1.7);
      keyLight.position.set(5, 8, 6);
      if (!isLightweight) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.bias = -0.0004;
      }
      threeScene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
      fillLight.position.set(-7, 4, -5);
      threeScene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xd96b52, 0.55);
      rimLight.position.set(0, -4, -6);
      threeScene.add(rimLight);

      // Subtle precision CAD floor grid
      const grid = new THREE.GridHelper(12, 24, 0x33333d, 0x1d1d24);
      grid.position.y = -2.2;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.35;
      threeScene.add(grid);
    }

    const rootGroup = new THREE.Group();
    rootGroup.name = scene.slug || 'ages-3d-scene';
    rootGroupRef.current = rootGroup;
    threeScene.add(rootGroup);

    const runtimes: BuiltPartRuntime[] = [];
    runtimesRef.current = runtimes;
    const rayTargets: THREE.Object3D[] = [];

    let codeUpdate: ((dt: number) => void) | null = null;
    let codeRendered = false;

    if (localGlbUrl) {
      const loader = new GLTFLoader();
      loader.load(
        localGlbUrl,
        (gltf) => {
          const model = gltf.scene;
          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          model.scale.setScalar(3.6 / maxDim);
          model.position.sub(center.multiplyScalar(3.6 / maxDim));
          rootGroup.add(model);
        },
        undefined,
        () => {},
      );
    } else if (codeSnippet && codeSnippet.trim()) {
      // Render Gemini Web's returned Three.js snippet live. The snippet defines
      // `buildScene(THREE, scene, camera, renderer)` and may expose `update(dt)`.
      try {
        const factory = new Function(
          'THREE',
          `"use strict";\n${codeSnippet}\n;return { buildScene: typeof buildScene === 'function' ? buildScene : null, update: typeof update === 'function' ? update : null };`,
        ) as (t: typeof THREE) => {
          buildScene:
            | ((t: typeof THREE, s: THREE.Scene, c: THREE.PerspectiveCamera, r: THREE.WebGLRenderer) => unknown)
            | null;
          update: ((dt: number) => void) | null;
        };
        const mod = factory(THREE);
        if (typeof mod.buildScene === 'function') {
          const built = mod.buildScene(THREE, threeScene, camera, renderer) as
            | { update?: unknown; parts?: unknown }
            | void;
          // Sketchy mode owns the look: rebuild the snippet's materials and lighting before the
          // part manifest is projected, so callouts attach to the final paper-style geometry.
          if (sketchySnippet) {
            const builtRoot = (built as { root?: unknown } | undefined)?.root as THREE.Object3D | undefined;
            sketchifySnippet(builtRoot || threeScene, threeScene);
          }
          // Gemini's `buildScene` frequently returns `{ root, update }`; use that inner update,
          // otherwise fall back to a top-level `update` export.
          const innerUpdate =
            built && typeof (built as { update?: unknown }).update === 'function'
              ? (built as { update: (dt: number) => void }).update
              : null;
          codeUpdate = innerUpdate || (typeof mod.update === 'function' ? mod.update : null);
          codeRendered = true;
          const bounds = new THREE.Box3();
          threeScene.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh) bounds.expandByObject(mesh);
          });
          if (!bounds.isEmpty()) {
            const size = bounds.getSize(new THREE.Vector3());
            const center = bounds.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 1);
            targetRef.current.copy(center);
            sphericalRef.current.radius = Math.max(4.4, Math.min(14, maxDim * 2.1));
          }

          // Extract Gemini's structured part manifest so the scene assembles part by part with
          // projected "this area is this" callouts and synchronized voice narration.
          const manifest = normalizeSnippetParts((built as { parts?: unknown } | undefined)?.parts, threeScene);
          snippetPartsRef.current = manifest;
          setSnippetParts(manifest);
          const builtRoot = (built as { root?: unknown } | undefined)?.root as THREE.Object3D | undefined;
          const childPool = builtRoot && Array.isArray(builtRoot.children) ? [...builtRoot.children] : [];
          // Align one entry per manifest part: prefer the object named `id`, else fall back to the
          // N-th direct child of the returned root so the reveal order still tracks the manifest.
          snippetObjectsRef.current = manifest.map((p, i) => ({
            id: p.id,
            obj: threeScene.getObjectByName(p.id) || childPool[i] || null,
          }));
          if (manifest.length) {
            setQaAnswer(manifest[0].description || scene.summary);
            setFollowUps(manifest[0].followUps ?? ['Explain the whole object', 'Toggle floating model']);
            const rev = Math.max(1, Math.min(revealedCountRef.current, manifest.length));
            snippetObjectsRef.current.forEach((entry, idx) => {
              if (entry.obj) entry.obj.visible = idx < rev;
            });
          }
        }
      } catch (err) {
        setQaAnswer(`Gemini Web scene could not run: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!localGlbUrl && !codeRendered) {
      scene.parts.forEach((part, idx) => {
        const built = buildPartRuntime(part, renderStyle);
        built.root.userData.targetScale = built.root.scale.clone();
        rootGroup.add(built.root);
        runtimes.push(built);
        rayTargets.push(...built.hitMeshes);
      });

      // Auto-center & auto-frame BEFORE hiding unrevealed parts so the final bounds are always perfectly framed
      const bounds = new THREE.Box3().setFromObject(rootGroup);
      if (!bounds.isEmpty()) {
        const size = bounds.getSize(new THREE.Vector3());
        const center = bounds.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 1);
        if (maxDim > 5.5 || maxDim < 1.2) {
          const normScale = 3.8 / maxDim;
          rootGroup.scale.setScalar(normScale);
          rootGroup.position.set(-center.x * normScale, -center.y * normScale, -center.z * normScale);
        } else {
          rootGroup.position.set(-center.x, -center.y, -center.z);
        }
        sphericalRef.current.radius = Math.max(4.4, Math.min(8.2, Math.max(3.6, maxDim * 1.45)));
      }

      // Hide parts beyond revealedCount so they assemble LIVE part-by-part!
      runtimes.forEach((rt, idx) => {
        if (idx >= revealedCountRef.current) {
          rt.root.visible = false;
        } else {
          const targetScale = (rt.root.userData.targetScale as THREE.Vector3) || new THREE.Vector3(1, 1, 1);
          rt.root.scale.set(0.01, 0.01, 0.01);
          gsap.to(rt.root.scale, {
            x: targetScale.x,
            y: targetScale.y,
            z: targetScale.z,
            duration: 0.5,
            ease: 'back.out(1.4)',
          });
        }
      });
    }

    const buildMs = Math.max(1, Math.round(performance.now() - buildStart));

    // Smooth Orbit, Pan, Zoom + Raycaster click-to-inspect
    let dragging = false;
    let panMode = false;
    let moved = 0;
    let prevX = 0;
    let prevY = 0;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      panMode = e.button === 2 || e.shiftKey;
      moved = 0;
      prevX = e.clientX;
      prevY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      moved += Math.abs(dx) + Math.abs(dy);
      prevX = e.clientX;
      prevY = e.clientY;

      if (panMode) {
        const panScale = sphericalRef.current.radius * 0.0017;
        targetRef.current.x -= dx * panScale;
        targetRef.current.y += dy * panScale;
      } else {
        sphericalRef.current.theta -= dx * 0.0075;
        sphericalRef.current.phi = Math.max(0.18, Math.min(Math.PI - 0.18, sphericalRef.current.phi - dy * 0.0075));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasClick = dragging && moved < 6;
      dragging = false;
      if (!wasClick || rayTargets.length === 0) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(rayTargets, false);
      if (hits.length > 0) {
        const hitPart = hits[0].object.userData.part as ThreeDPartSpec | undefined;
        if (hitPart) {
          flyToPart(hitPart, false);
          void askRegionQuestion(hitPart);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      sphericalRef.current.radius = Math.max(1.8, Math.min(14, sphericalRef.current.radius + e.deltaY * 0.0045));
    };

    const onContext = (e: MouseEvent) => e.preventDefault();

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('contextmenu', onContext);

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 400;
      const h = container.clientHeight || 300;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    let raf = 0;
    let frameCount = 0;
    let lastFpsSample = performance.now();
    let lastLabelSync = 0;
    const clock = new THREE.Clock();
    const tmpWorld = new THREE.Vector3();

    const animate = () => {
      raf = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;

      if (codeUpdate) {
        try {
          codeUpdate(dt);
        } catch {}
      }

      // Progressive reveal for Gemini Web scenes: show only the named part Objects up to the current
      // reveal count so the model assembles part by part, exactly like the structured engine.
      const snippetObjects = snippetObjectsRef.current;
      if (snippetObjects.length) {
        const rev = revealedCountRef.current;
        for (let i = 0; i < snippetObjects.length; i++) {
          const obj = snippetObjects[i].obj;
          if (obj) obj.visible = i < rev;
        }
      }

      const s = sphericalRef.current;
      const offset = new THREE.Vector3().setFromSphericalCoords(s.radius, s.phi, s.theta);
      camera.position.copy(targetRef.current).add(offset);
      camera.lookAt(targetRef.current);

      for (let i = 0; i < runtimes.length; i++) {
        const { root, part, basePos, flowUpdate } = runtimes[i];
        const revealed = i < revealedCountRef.current;
        if (!revealed) {
          root.visible = false;
          continue;
        }
        if (part.cutawayGroup === 'outer') {
          root.visible = cutawayRef.current || (part.opacity ?? 1) >= 0.9;
        } else {
          root.visible = true;
        }

        const explodeScale = 1 + explodeRef.current * 0.65;
        root.position.set(basePos.x * explodeScale, basePos.y * explodeScale, basePos.z * explodeScale);

        if (playingRef.current) {
          if (flowUpdate) flowUpdate(t);
          if (part.animation) {
            const { type, speed, amplitude = 0.06 } = part.animation;
            if (type === 'spin_x') root.rotation.x += dt * speed;
            if (type === 'spin_y') root.rotation.y += dt * speed;
            if (type === 'spin_z') root.rotation.z += dt * speed;
            if (type === 'pulse') {
              const p = 1 + Math.sin(t * speed) * amplitude;
              const base = (root.userData.targetScale as THREE.Vector3 | undefined) || new THREE.Vector3(1, 1, 1);
              root.scale.set(base.x * p, base.y * p, base.z * p);
            }
            if (type === 'float') {
              root.position.y += Math.sin(t * speed) * amplitude;
            }
          }
        }
      }

      renderer.render(threeScene, camera);

      const now = performance.now();
      // Project revealed 3D part positions to live floating screen callout pills (~15 Hz) with NDC + collision avoidance
      if (now - lastLabelSync > 66 && container) {
        lastLabelSync = now;
        const w = container.clientWidth || 1;
        const h = container.clientHeight || 1;
        const nextLabels: Array<{ id: string; name: string; x: number; y: number; color: string; active: boolean }> = [];
        const snippetPartsNow = snippetPartsRef.current;
        if (snippetPartsNow.length) {
          const rev = Math.min(snippetPartsNow.length, revealedCountRef.current);
          for (let i = 0; i < rev; i++) {
            const p = snippetPartsNow[i];
            const entry = snippetObjects[i];
            if (entry?.obj?.visible) entry.obj.getWorldPosition(tmpWorld);
            else tmpWorld.set(p.position[0], p.position[1], p.position[2]);
            tmpWorld.project(camera);
            if (Math.abs(tmpWorld.x) > 1 || Math.abs(tmpWorld.y) > 1 || Math.abs(tmpWorld.z) > 1) continue;
            const sx = Math.round(((tmpWorld.x + 1) / 2) * w);
            let sy = Math.round(((-tmpWorld.y + 1) / 2) * h);
            if (sx >= 32 && sx <= w - 32 && sy >= 24 && sy <= h - 24) {
              for (let iter = 0; iter < 6; iter++) {
                const hit = nextLabels.find((placed) => Math.abs(placed.x - sx) < 156 && Math.abs(placed.y - sy) < 32);
                if (!hit) break;
                sy = hit.y + (sy >= hit.y ? 34 : -34);
              }
              sy = Math.max(28, Math.min(h - 28, sy));
              nextLabels.push({
                id: p.id,
                name: p.name,
                x: sx,
                y: sy,
                color: p.color || '#d96b52',
                active: selectedPartIdRef.current === p.id,
              });
            }
          }
        } else {
          for (let i = 0; i < Math.min(runtimes.length, revealedCountRef.current); i++) {
            const rt = runtimes[i];
            if (!rt.root.visible) continue;
            rt.root.getWorldPosition(tmpWorld);
            tmpWorld.project(camera);
            if (Math.abs(tmpWorld.x) > 1 || Math.abs(tmpWorld.y) > 1 || Math.abs(tmpWorld.z) > 1) continue;
            const sx = Math.round(((tmpWorld.x + 1) / 2) * w);
            let sy = Math.round(((-tmpWorld.y + 1) / 2) * h);
            if (sx >= 32 && sx <= w - 32 && sy >= 24 && sy <= h - 24) {
              // 2D bounding-box collision repulsion so projected labels never overlap each other
              for (let iter = 0; iter < 6; iter++) {
                const hit = nextLabels.find((placed) => Math.abs(placed.x - sx) < 156 && Math.abs(placed.y - sy) < 32);
                if (!hit) break;
                sy = hit.y + (sy >= hit.y ? 34 : -34);
              }
              sy = Math.max(28, Math.min(h - 28, sy));
              nextLabels.push({
                id: rt.part.id,
                name: rt.part.name,
                x: sx,
                y: sy,
                color: rt.part.color || '#d96b52',
                active: selectedPartIdRef.current === rt.part.id,
              });
            }
          }
        }
        setProjectedLabels(nextLabels.slice(0, 6));
      }

      frameCount++;
      if (now - lastFpsSample >= 650) {
        const fps = Math.min(120, Math.round((frameCount * 1000) / (now - lastFpsSample)));
        setMetrics({
          fps,
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          geometries: renderer.info.memory.geometries,
          buildMs,
        });
        frameCount = 0;
        lastFpsSample = now;
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContext);
      threeScene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) m?.dispose?.();
      });
      pmrem?.dispose();
      envTex?.dispose();
      renderer.dispose();
    };
  }, [scene, renderStyle, localGlbUrl, codeSnippet]);

  const exportToGlb = () => {
    const group = rootGroupRef.current;
    if (!group || exportingGlb) return;
    setExportingGlb(true);
    const exporter = new GLTFExporter();
    exporter.parse(
      group,
      (result) => {
        if (result instanceof ArrayBuffer) {
          const blob = new Blob([result], { type: 'model/gltf-binary' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${scene.slug || 'ages-model'}.glb`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          setQaAnswer(`Exported binary 3D mesh: ${scene.slug || 'ages-model'}.glb`);
        }
        setExportingGlb(false);
      },
      (err) => {
        setQaAnswer(`GLB export error: ${err instanceof Error ? err.message : String(err)}`);
        setExportingGlb(false);
      },
      { binary: true },
    );
  };

  const handleWalkthroughNext = () => {
    if (!scene.walkthrough.length) return;
    const next = (walkthroughIdx + 1) % scene.walkthrough.length;
    setWalkthroughIdx(next);
    const step = scene.walkthrough[next];
    const part = scene.parts.find((p) => p.id === step.partId);
    if (part) flyToPart(part, false);
    setQaAnswer(`${step.title} — ${step.narration}`);
    setFollowUps([step.followUpQuestion, 'Toggle cutaway shell']);
  };

  const activeDeepDive = selectedPart?.deepDive ?? scene.parts.find((p) => p.deepDive)?.deepDive ?? null;
  // Gemini Web scenes carry their parts from the runtime manifest; the structured engine uses scene.parts.
  const displayParts = snippetParts.length ? snippetParts : scene.parts;

  return (
    <div
      className={`flex flex-col h-full w-full overflow-hidden ${
        minimalOverlay ? 'bg-transparent border-0' : 'rounded-xl bg-[#f6f3ec] border border-[#1e2430]/20 text-[#1e2430]'
      }`}
    >
      {/* Minimal Precision Toolbar (hidden in clean HeyClicky minimalOverlay mode) */}
      {!minimalOverlay && (
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[#1e2430]/15 bg-[#fcf9f2]/95 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {sceneStack.length > 0 && (
            <button
              onClick={popSceneStack}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1e2430]/8 hover:bg-[#1e2430]/15 text-[#1e2430] transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{sceneStack[sceneStack.length - 1].title.split('—')[0].trim()}</span>
            </button>
          )}
          <span className="px-2 py-0.5 rounded-full bg-[#1e2430] text-[#fcf9f2] text-[10px] font-bold tracking-wide shrink-0">
            3D Tutor
          </span>
          <span
            className="font-bold text-[#1e2430] truncate"
            style={{ fontFamily: "'Architects Daughter', 'Patrick Hand', sans-serif" }}
          >
            {scene.title}
          </span>
          {scene.scaleLabel && (
            <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-white border border-[#1e2430]/15 text-[10px] font-mono text-[#5b6472]">
              {scene.scaleLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex rounded-md bg-[#0e0e11] p-0.5 border border-white/[0.07] text-[11px]">
            {(['pbr', 'cad', 'sketchy'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setRenderStyle(m)}
                className={`px-2 py-0.5 rounded uppercase font-mono tracking-wide transition ${
                  renderStyle === m ? 'bg-[#d96b52] text-white' : 'text-[#8e8e98] hover:text-[#f4f4f6]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            onClick={() => setCutaway((c) => !c)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition ${
              cutaway
                ? 'bg-[#d96b52]/15 border-[#d96b52]/40 text-[#f4f4f6]'
                : 'bg-transparent border-white/[0.08] text-[#8e8e98] hover:text-white'
            }`}
          >
            <Eye className="w-3 h-3" /> Cutaway
          </button>

          <button
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] text-[11px] text-[#d4d4dc] hover:bg-white/[0.06]"
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {playing ? 'Pause' : 'Play'}
          </button>

          <button
            onClick={resetCamera}
            title="Reset Camera"
            className="p-1.5 rounded-md border border-white/[0.08] text-[#8e8e98] hover:text-white hover:bg-white/[0.06]"
          >
            <RotateCcw className="w-3 h-3" />
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".glb,.gltf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const url = URL.createObjectURL(file);
              setLocalGlbUrl(url);
              setQaAnswer(`Loaded local GLB mesh: ${file.name}`);
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            title="Import local .glb / .gltf mesh"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] text-[11px] text-[#8e8e98] hover:text-white hover:bg-white/[0.06]"
          >
            <Upload className="w-3 h-3" /> Import
          </button>

          <button
            onClick={exportToGlb}
            disabled={exportingGlb}
            title="Export this 3D scene as a binary .glb file"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/[0.08] text-[11px] text-[#ededef] bg-white/[0.05] hover:bg-white/[0.11] transition disabled:opacity-50"
          >
            <Download className="w-3 h-3 text-[#d96b52]" /> {exportingGlb ? 'Exporting...' : 'Export GLB'}
          </button>

          <button
            onClick={() => setShowPartsPanel((v) => !v)}
            title="Toggle Anatomy & Subsystems Inspector"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition ${
              showPartsPanel
                ? 'bg-white/[0.1] border-white/[0.16] text-[#ededef]'
                : 'border-white/[0.08] text-[#8e8e98] hover:text-white'
            }`}
          >
            <ListTree className="w-3 h-3" /> Parts ({displayParts.length})
          </button>

          {scene.walkthrough.length > 0 && (
            <button
              onClick={handleWalkthroughNext}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#f4f4f6]"
            >
              <span>Step {walkthroughIdx + 1}/{scene.walkthrough.length}</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
      )}

      {/* Main 3D Viewport Canvas */}
      <div
        className={`relative flex-1 ${compact ? 'min-h-[260px]' : 'min-h-[360px]'} w-full ${
          minimalOverlay
            ? renderStyle === 'sketchy'
              ? 'bg-[radial-gradient(circle_at_24%_12%,rgba(255,255,255,0.85),transparent_58%),#f6f3ec]'
              : 'bg-transparent'
            : renderStyle === 'pbr'
              ? 'bg-[radial-gradient(circle_at_50%_38%,#1b1b22_0%,#0e0e11_80%)]'
              : 'bg-[radial-gradient(circle_at_18%_15%,rgba(255,255,255,0.75),transparent_55%),#f6f3ec]'
        }`}
      >
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

        {/* Live Projected 3D Callout Labels (Hey Clicky floating callouts tracking 3D parts) */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden z-20">
          {projectedLabels.map((lbl) => (
            <button
              key={lbl.id}
              type="button"
              onClick={() => {
                const pt = displayParts.find((p) => p.id === lbl.id);
                if (pt) {
                  setAutoNarrate(false);
                  flyToPart(pt, false);
                  setQaAnswer(pt.description);
                  if (!muted) void speakNeuralExclusive({ text: `${pt.name}: ${pt.description}` });
                }
              }}
              style={{
                left: lbl.x,
                top: lbl.y,
                fontFamily: "'Architects Daughter', 'Patrick Hand', sans-serif",
              }}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold backdrop-blur-md shadow-md border transition ${
                lbl.active
                  ? 'bg-[#1e2430] border-[#1e2430] text-[#fcf9f2] scale-105'
                  : 'bg-[#fcf9f2]/95 border-[#1e2430]/35 text-[#1e2430] hover:bg-[#eef2ff]'
              }`}
            >
              <span className="w-2 h-2 rounded-full shrink-0 border border-[#1e2430]/50" style={{ backgroundColor: lbl.color }} />
              <span className="whitespace-nowrap">{lbl.name}</span>
            </button>
          ))}
        </div>

        {/* Left Top: Explode + Real-time Deep-Dive Expand CTA (hidden in clean minimalOverlay mode) */}
        {!minimalOverlay && (
        <div className="absolute top-3 left-3 flex flex-col gap-2 max-w-[260px] pointer-events-auto">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0e0e11]/85 backdrop-blur border border-white/[0.08] text-[11px] text-[#9a9aa6]">
            <Layers className="w-3 h-3 text-[#d96b52]" />
            <span>Explode</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={explode}
              onChange={(e) => setExplode(Number(e.target.value))}
              className="w-20 accent-[#d96b52]"
            />
          </div>

          {activeDeepDive && (
            <button
              disabled={expanding}
              onClick={() => void triggerDeepDive(activeDeepDive.prompt, selectedPart)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white text-[11px] font-medium shadow-lg transition disabled:opacity-60"
            >
              <Microscope className="w-3.5 h-3.5" />
              <span>{expanding ? 'Generating sub-scale...' : activeDeepDive.label}</span>
            </button>
          )}

          {scene.parentSceneSlug && sceneStack.length === 0 && (
            <button
              disabled={expanding}
              onClick={() => void triggerDeepDive('human brain 3d')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#16161b]/90 hover:bg-[#222229] border border-white/[0.1] text-[#d4d4dc] text-[11px]"
            >
              <ArrowLeft className="w-3 h-3" /> Return to Macro Brain
            </button>
          )}
        </div>
        )}

        {/* Right Top: Structured Anatomy & Subsystems Inspector (hidden in clean minimalOverlay mode) */}
        {!minimalOverlay && showPartsPanel && (
          <div className="absolute top-3 right-3 bottom-11 hidden sm:flex flex-col w-60 rounded-xl bg-[#0e0e12]/90 backdrop-blur-xl border border-white/[0.09] shadow-2xl overflow-hidden">
            <div className="px-3 py-2 border-b border-white/[0.07] flex items-center justify-between text-[10.5px]">
              <span className="font-medium text-[#ededef]">Subsystems & Anatomy</span>
              <span className="font-mono text-[#64646d]">{displayParts.length} parts</span>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
              {displayParts.map((p) => {
                const active = selectedPart?.id === p.id;
                const badgeColor =
                  p.cutawayGroup === 'flow'
                    ? '#38bdf8'
                    : p.cutawayGroup === 'outer'
                      ? '#a1a1aa'
                      : p.color || '#d96b52';
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      flyToPart(p, false);
                      void askRegionQuestion(p);
                    }}
                    className={`w-full px-3 py-2 text-left transition ${
                      active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: badgeColor }} />
                      <span className={`text-[11.5px] truncate ${active ? 'text-[#ededef] font-medium' : 'text-[#c4c4cc]'}`}>
                        {p.name}
                      </span>
                    </div>
                    <p className="pl-4 text-[10px] text-[#7c7c85] line-clamp-2 mt-0.5 leading-snug">
                      {p.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom Left: Real-Time Performance Readout (studio mode only) */}
        {!minimalOverlay && (
          <div className="absolute bottom-2.5 left-3 px-2.5 py-1 rounded-md bg-[#0e0e11]/85 border border-white/[0.07] font-mono text-[10px] text-[#8e8e98] flex items-center gap-2.5 pointer-events-none">
            <span className="text-emerald-400">{metrics.fps} FPS</span>
            <span>{metrics.drawCalls} draws</span>
            <span>{(metrics.triangles / 1000).toFixed(1)}k tris</span>
            <span>{metrics.buildMs}ms build</span>
          </div>
        )}

        {!minimalOverlay && (
          <div className="absolute bottom-2.5 right-3 px-2 py-1 rounded-md bg-[#0e0e11]/75 text-[10px] text-[#71717a] pointer-events-none">
            Drag Orbit · Shift+Drag Pan · Scroll Zoom · Click Part
          </div>
        )}
      </div>

      {/* Clean Floating Narration Bar in minimalOverlay mode (zero overlap / never cut off!) */}
      {minimalOverlay ? (
        <div className="px-3 py-2 mx-3 mb-2 rounded-2xl bg-[#0e0e12]/90 backdrop-blur-xl border border-white/[0.12] shadow-2xl flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="px-1.5 py-0.5 rounded bg-[#d96b52]/25 text-[#f3a693] font-mono text-[10px] shrink-0">
                {Math.min(revealedCount, displayParts.length)}/{displayParts.length}
              </span>
              <span className="font-semibold text-[#ededef] truncate">{selectedPart?.name || scene.title}</span>
            </div>
            <p className="text-[11px] text-[#b4b4be] truncate mt-0.5">{qaAnswer}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAutoNarrate(false);
                setRevealedCount(displayParts.length);
              }}
              className="px-2 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[10.5px] text-[#ededef]"
              title="Reveal all parts"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setCutaway((c) => !c)}
              className={`px-2 py-1 rounded-lg text-[10.5px] ${cutaway ? 'bg-[#d96b52] text-white' : 'bg-white/[0.07] text-[#d4d4dc]'}`}
              title="Toggle cutaway shell"
            >
              Cutaway
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                if (next) stopAllSpeech();
              }}
              className="p-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[#ededef]"
              title={muted ? 'Unmute voice' : 'Mute voice'}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
          </div>
        </div>
      ) : (
      /* Bottom Inspector & Deep-Dive Prompt Bar (Studio Mode) */
      <div className="p-3 border-t border-white/[0.07] bg-[#141419] space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="text-xs text-[#d4d4dc] leading-relaxed">
            {selectedPart && (
              <span className="inline-block mr-2 font-mono text-[11px] text-[#d96b52] font-medium">
                {selectedPart.name}
              </span>
            )}
            <span>{qaAnswer}</span>
          </div>
          {selectedPart && (
            <button
              onClick={() => flyToPart(selectedPart, true)}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#f4f4f6]"
            >
              <Crosshair className="w-3 h-3" /> Focus
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {followUps.map((chip, i) => (
            <button
              key={i}
              onClick={() => {
                const lower = chip.toLowerCase();
                if (lower.includes('expand') || lower.includes('neuron') || lower.includes('return to macro')) {
                  void triggerDeepDive(chip, selectedPart);
                } else if (lower.includes('cutaway')) {
                  setCutaway((v) => !v);
                } else if (lower.includes('2d') && onSwitchTo2D) {
                  onSwitchTo2D(selectedPart ? `${scene.title} — ${selectedPart.name}` : scene.title);
                } else if (lower.includes('save') && onSaveToMemory) {
                  onSaveToMemory(`3D Study: ${selectedPart?.name || scene.title}`, qaAnswer);
                  setQaAnswer(`Saved to Ages Memory: ${selectedPart?.name || scene.title}`);
                } else if (selectedPart) {
                  void askRegionQuestion(selectedPart, chip);
                }
              }}
              className="px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-[#a1a1aa] hover:text-white transition"
            >
              {chip}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!qaInput.trim()) return;
            const target = selectedPart ?? scene.parts[0];
            if (target) void askRegionQuestion(target, qaInput.trim());
            setQaInput('');
          }}
          className="flex gap-2"
        >
          <input
            value={qaInput}
            onChange={(e) => setQaInput(e.target.value)}
            placeholder='Ask about a part or command "Expand the human brain and show me the neurons"...'
            className="flex-1 px-3 py-1.5 rounded-lg bg-[#0e0e11] border border-white/[0.08] text-xs text-[#f4f4f6] placeholder:text-[#62626e] focus:outline-none focus:border-[#d96b52]/60"
          />
          <button
            type="submit"
            disabled={expanding}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e07a63] text-white font-medium text-xs transition"
          >
            <Box className="w-3.5 h-3.5" />
            <span>{expanding ? 'Expanding...' : 'Inspect'}</span>
          </button>
        </form>
      </div>
      )}
    </div>
  );
};
