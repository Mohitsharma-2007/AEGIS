import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ProceduralTexturePreset, ThreeDPartSpec } from '../shared/types.js';
import { buildDomainPartObject, isDomainShape } from './threeDomainParts.js';

export interface BuiltPartRuntime {
  part: ThreeDPartSpec;
  root: THREE.Object3D;
  hitMeshes: THREE.Object3D[];
  basePos: THREE.Vector3;
  flowUpdate?: (elapsed: number) => void;
}

const textureCache = new Map<string, { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture }>();

export function getProceduralTexturePair(preset: ProceduralTexturePreset | undefined): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} | null {
  if (!preset || preset === 'none') return null;
  const cached = textureCache.get(preset);
  if (cached) return cached;

  const size = 256;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bctx = bump.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  if (preset === 'brushed_metal') {
    for (let y = 0; y < size; y++) {
      const shade = 212 + Math.floor(Math.sin(y * 1.7) * 16 + ((y * 37) % 19) - 9);
      ctx.fillStyle = `rgb(${shade},${shade},${shade + 4})`;
      ctx.fillRect(0, y, size, 1);
      const b = 116 + ((y * 53) % 28);
      bctx.fillStyle = `rgb(${b},${b},${b})`;
      bctx.fillRect(0, y, size, 1);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i < 64; i++) {
      const y = (i * 19) % size;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  } else if (preset === 'carbon_fiber') {
    ctx.fillStyle = '#20242c';
    ctx.fillRect(0, 0, size, size);
    const cell = 16;
    for (let y = 0; y < size; y += cell) {
      for (let x = 0; x < size; x += cell) {
        const diag = ((x + y) / cell) % 2 === 0;
        ctx.fillStyle = diag ? '#2d333f' : '#181b22';
        ctx.fillRect(x, y, cell - 1, cell - 1);
        bctx.fillStyle = diag ? '#b0b0b0' : '#585858';
        bctx.fillRect(x, y, cell - 1, cell - 1);
      }
    }
  } else if (preset === 'cortical_gyri') {
    ctx.fillStyle = '#eed5cf';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#b4b4b4';
    bctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 32; i++) {
      const x0 = (i * 43) % size;
      const y0 = (i * 71) % size;
      ctx.strokeStyle = 'rgba(130, 56, 52, 0.36)';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 + 34, y0 - 26, x0 + 62, y0 + 38, x0 + 96, y0 + 12);
      ctx.stroke();

      bctx.strokeStyle = '#363636';
      bctx.lineWidth = 8;
      bctx.lineCap = 'round';
      bctx.beginPath();
      bctx.moveTo(x0, y0);
      bctx.bezierCurveTo(x0 + 34, y0 - 26, x0 + 62, y0 + 38, x0 + 96, y0 + 12);
      bctx.stroke();
    }
  } else if (preset === 'cerebellum_folia') {
    for (let y = 0; y < size; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? '#e5c0ba' : '#a96c66';
      ctx.fillRect(0, y, size, 4);
      bctx.fillStyle = y % 12 === 0 ? '#d8d8d8' : '#3a3a3a';
      bctx.fillRect(0, y, size, 4);
    }
  } else if (preset === 'silicon_die') {
    ctx.fillStyle = '#1d2636';
    ctx.fillRect(0, 0, size, size);
    for (let y = 8; y < size; y += 32) {
      for (let x = 8; x < size; x += 32) {
        ctx.fillStyle = (x + y) % 64 === 0 ? '#32425c' : '#253247';
        ctx.fillRect(x, y, 26, 26);
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 2, y + 2, 22, 22);
        bctx.fillStyle = '#b8b8b8';
        bctx.fillRect(x + 2, y + 2, 22, 22);
      }
    }
  } else if (preset === 'pcb_traces') {
    ctx.fillStyle = '#154734';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(214, 178, 94, 0.42)';
    ctx.lineWidth = 2;
    bctx.strokeStyle = '#c8c8c8';
    bctx.lineWidth = 2;
    for (let i = 12; i < size; i += 18) {
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size * 0.4, i);
      ctx.lineTo(size * 0.52, (i + 24) % size);
      ctx.lineTo(size, (i + 24) % size);
      ctx.stroke();

      bctx.beginPath();
      bctx.moveTo(0, i);
      bctx.lineTo(size * 0.4, i);
      bctx.lineTo(size * 0.52, (i + 24) % size);
      bctx.lineTo(size, (i + 24) % size);
      bctx.stroke();
    }
  } else if (preset === 'myelin_organic') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#fff4e6');
    grad.addColorStop(0.5, '#e8d7c5');
    grad.addColorStop(1, '#fff8f0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (preset === 'thermal_glow') {
    const grad = ctx.createLinearGradient(0, 0, size, 0);
    grad.addColorStop(0, '#fbbf24');
    grad.addColorStop(0.45, '#ea580c');
    grad.addColorStop(1, '#991b1b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const map = new THREE.CanvasTexture(albedo);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  const pair = { map, bumpMap };
  textureCache.set(preset, pair);
  return pair;
}

function mergeBufferGeometriesSimple(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const arrays: Float32Array[] = [];
  let total = 0;
  for (const raw of geoms) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    const pos = g.getAttribute('position');
    if (pos) {
      const arr = new Float32Array(pos.array as ArrayLike<number>);
      arrays.push(arr);
      total += arr.length;
    }
    if (g !== raw) g.dispose();
    raw.dispose();
  }
  const merged = new Float32Array(total);
  let offset = 0;
  for (const arr of arrays) {
    merged.set(arr, offset);
    offset += arr.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(merged, 3));
  out.computeVertexNormals();
  return out;
}

/** Revolved profile with sealed cross-section end-caps (ported from Sightline's revolve engine) */
function buildLatheCutaway(
  profilePairs: Array<[number, number]>,
  arc: [number, number] = [0, Math.PI * 2],
  axis: 'x' | 'y' | 'z' = 'y',
  segments = 48,
): THREE.BufferGeometry {
  const pts = profilePairs.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  const [start, sweep] = arc;
  const lathe = new THREE.LatheGeometry(pts, segments, start, sweep);

  let geom: THREE.BufferGeometry = lathe;
  if (sweep < Math.PI * 2 - 0.01 && pts.length >= 3) {
    const poly = pts.slice();
    if (poly[0].equals(poly[poly.length - 1])) poly.pop();
    if (poly.length >= 3) {
      const faces = THREE.ShapeUtils.triangulateShape(poly, []);
      const capVerts: number[] = [];
      for (const [angle, flip] of [
        [start, false] as const,
        [start + sweep, true] as const,
      ]) {
        for (const tri of faces) {
          const ids = flip ? [tri[2], tri[1], tri[0]] : tri;
          for (const idx of ids) {
            const p = poly[idx];
            capVerts.push(Math.sin(angle) * p.x, p.y, Math.cos(angle) * p.x);
          }
        }
      }
      if (capVerts.length > 0) {
        const caps = new THREE.BufferGeometry();
        caps.setAttribute('position', new THREE.Float32BufferAttribute(capVerts, 3));
        geom = mergeBufferGeometriesSimple([lathe, caps]);
      }
    }
  }

  if (axis === 'x') geom.rotateZ(-Math.PI / 2);
  if (axis === 'z') geom.rotateX(Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/** Sculpted organic biological geometry (gyri/sulci cortical folds, cerebellum folia, neuron soma) */
function buildSculptedOrganic(part: ThreeDPartSpec): THREE.BufferGeometry {
  const disp = part.geometryData?.displacement ?? { kind: 'gyri', frequency: 5, amplitude: 0.07, seed: 1 };
  const geo = new THREE.SphereGeometry(0.5, 56, 42);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  const seed = disp.seed ?? 1.0;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x * 2;
    const ny = v.y * 2;
    const nz = v.z * 2;

    let d = 0;
    if (disp.kind === 'gyri') {
      const f = disp.frequency;
      const w1 = Math.sin(nx * f + Math.cos(nz * f * 0.8 + seed) * 1.4);
      const w2 = Math.cos(ny * f * 1.15 + Math.sin(nx * f * 0.9 - seed) * 1.3);
      const w3 = Math.sin((nz + ny) * f * 0.85 + seed);
      // Sharp sulci valleys + rounded gyri crowns
      const ridge = 1.0 - Math.abs(w1 * 0.48 + w2 * 0.34 + w3 * 0.18);
      d = (ridge * ridge - 0.45) * disp.amplitude;

      // Flatten medial face cleanly so left/right hemispheres form a real longitudinal fissure
      if (disp.hemisphere === 'left' && nx > 0.2) {
        v.x *= 0.62;
      } else if (disp.hemisphere === 'right' && nx < -0.2) {
        v.x *= 0.62;
      }
      // Taper slightly toward frontal/temporal silhouette
      if (ny < -0.15) v.y *= 0.84;
    } else if (disp.kind === 'folia') {
      d = Math.sin(ny * disp.frequency + Math.sin(nx * 3.0) * 0.5) * disp.amplitude;
      // Subtle cerebellar twin-hemisphere notch
      v.z -= Math.exp(-nx * nx * 8) * 0.06;
    } else if (disp.kind === 'soma') {
      const f = disp.frequency;
      d =
        (Math.sin(nx * f + seed) * Math.cos(ny * f) + Math.sin(nz * f * 1.3 - seed) * 0.5) *
        disp.amplitude;
      // Pyramidal slight top taper
      if (ny > 0) {
        const taper = 1 - ny * 0.28;
        v.x *= taper;
        v.z *= taper;
      }
    } else {
      d = Math.sin(nx * disp.frequency + seed) * Math.cos(ny * disp.frequency) * disp.amplitude;
    }

    const dir = v.clone().normalize();
    v.addScaledVector(dir, d);
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

function buildBladeGeometry(): THREE.BufferGeometry {
  // Curved swept airfoil blade shape
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.quadraticCurveTo(-0.1, 0.24, 0.5, 0.04);
  shape.quadraticCurveTo(0.05, -0.16, -0.5, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    steps: 6,
    bevelEnabled: true,
    bevelSize: 0.02,
    bevelThickness: 0.02,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  // Subtle spanwise aerodynamic twist
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const twistAngle = y * 0.42;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setX(i, x * Math.cos(twistAngle) - z * Math.sin(twistAngle));
    pos.setZ(i, x * Math.sin(twistAngle) + z * Math.cos(twistAngle));
  }
  geo.computeVertexNormals();
  return geo;
}

let toonRampTex: THREE.DataTexture | null = null;
function getSketchyToonGradient(): THREE.DataTexture {
  if (toonRampTex) return toonRampTex;
  // Crisp 4-band HeyClicky ink/cel shading ramp (bright highlight, warm mid, soft shade, crisp rim)
  const data = new Uint8Array([
    115, 115, 115, 255,
    172, 172, 172, 255,
    224, 224, 224, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  toonRampTex = tex;
  return tex;
}

function createMaterial(part: ThreeDPartSpec, renderStyle: 'pbr' | 'cad' | 'sketchy'): THREE.Material {
  const opacity = part.opacity ?? 1;
  const transparent = opacity < 0.99 || (part.transmission ?? 0) > 0;
  const texPair = renderStyle === 'pbr' ? getProceduralTexturePair(part.texture) : null;

  if (renderStyle === 'cad') {
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(part.color).lerp(new THREE.Color('#cbd5e1'), 0.35),
      metalness: 0.15,
      roughness: 0.72,
      transparent,
      opacity: Math.min(opacity, 0.85),
      side: THREE.DoubleSide,
    });
  }

  if (renderStyle === 'sketchy') {
    return new THREE.MeshToonMaterial({
      color: new THREE.Color(part.color),
      gradientMap: getSketchyToonGradient(),
      emissive: part.emissive ? new THREE.Color(part.emissive) : new THREE.Color(0x000000),
      emissiveIntensity: (part.emissiveIntensity ?? 0) * 0.4,
      transparent,
      opacity,
      side: THREE.DoubleSide,
    });
  }

  if ((part.transmission ?? 0) > 0) {
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(part.color),
      metalness: part.metalness ?? 0.05,
      roughness: part.roughness ?? 0.18,
      transmission: part.transmission,
      thickness: 0.5,
      transparent: true,
      opacity,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      map: texPair?.map ?? null,
      bumpMap: texPair?.bumpMap ?? null,
      bumpScale: texPair ? 0.015 : 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(part.color),
    emissive: part.emissive ? new THREE.Color(part.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: part.emissiveIntensity ?? 0,
    metalness: part.metalness ?? 0.25,
    roughness: part.roughness ?? 0.42,
    transparent,
    opacity,
    map: texPair?.map ?? null,
    bumpMap: texPair?.bumpMap ?? null,
    bumpScale: texPair ? 0.025 : 0,
    side: part.cutawayGroup === 'outer' || part.shape === 'lathe_cutaway' ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function addCadEdgeOverlay(mesh: THREE.Mesh, geo: THREE.BufferGeometry, renderStyle: 'pbr' | 'cad' | 'sketchy', opacity: number) {
  if (renderStyle === 'pbr') return;
  const edges = new THREE.EdgesGeometry(geo, renderStyle === 'cad' ? 20 : 18);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({
      color: renderStyle === 'cad' ? 0xd96b52 : 0x1e2430,
      transparent: true,
      opacity: opacity < 1 ? 0.45 : renderStyle === 'sketchy' ? 0.88 : 0.78,
    }),
  );
  mesh.add(line);
}

export function buildBevelLatheGeometry(
  profile: Array<[number, number]>,
  roundedIndices: number[] = [],
  bevelRadius = 0.04,
  segments = 48,
  arcDeg = 360,
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < profile.length; i++) {
    if (roundedIndices.includes(i) && i > 0 && i < profile.length - 1) {
      const prev = profile[i - 1];
      const cur = profile[i];
      const next = profile[i + 1];
      const ax = prev[0] - cur[0];
      const ay = prev[1] - cur[1];
      const bx = next[0] - cur[0];
      const by = next[1] - cur[1];
      const la = Math.hypot(ax, ay) || 1;
      const lb = Math.hypot(bx, by) || 1;
      const s = [cur[0] + (ax / la) * bevelRadius, cur[1] + (ay / la) * bevelRadius];
      const e = [cur[0] + (bx / lb) * bevelRadius, cur[1] + (by / lb) * bevelRadius];
      const steps = 4;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const u = 1 - t;
        pts.push(
          new THREE.Vector2(
            Math.max(0, u * u * s[0] + 2 * u * t * cur[0] + t * t * e[0]),
            u * u * s[1] + 2 * u * t * cur[1] + t * t * e[1],
          ),
        );
      }
    } else {
      pts.push(new THREE.Vector2(Math.max(0, profile[i][0]), profile[i][1]));
    }
  }
  const safePts = pts.length >= 2 ? pts : [new THREE.Vector2(0.4, -0.5), new THREE.Vector2(0.4, 0.5)];
  const phiLength = (Math.max(10, Math.min(360, arcDeg)) * Math.PI) / 180;
  const geo = new THREE.LatheGeometry(safePts, Math.max(8, Math.min(96, segments)), 0, phiLength);
  geo.computeVertexNormals();
  return geo;
}

export function applyPartAxisAlignment(
  obj: THREE.Object3D,
  axis: unknown,
  naturalAxis: 'x' | 'y' | 'z' = 'y',
): void {
  if (!axis) return;
  const axesMap: Record<'x' | 'y' | 'z', THREE.Vector3> = {
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 1, 0),
    z: new THREE.Vector3(0, 0, 1),
  };
  let targetVec: THREE.Vector3 | null = null;
  if (typeof axis === 'string') {
    const m = /^\s*([+-]?)\s*([xyz])\s*$/i.exec(axis);
    if (m) {
      targetVec = axesMap[m[2].toLowerCase() as 'x' | 'y' | 'z'].clone().multiplyScalar(m[1] === '-' ? -1 : 1);
    }
  } else if (Array.isArray(axis) && axis.length >= 3 && axis.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const v = new THREE.Vector3(axis[0], axis[1], axis[2]);
    if (v.lengthSq() > 1e-12) targetVec = v.normalize();
  }
  if (!targetVec) return;
  const fromVec = axesMap[naturalAxis];
  if (fromVec.distanceToSquared(targetVec) < 1e-12) return;
  obj.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(fromVec, targetVec));
}

export function buildPartRuntime(
  part: ThreeDPartSpec,
  renderStyle: 'pbr' | 'cad' | 'sketchy',
): BuiltPartRuntime {
  const group = new THREE.Group();
  group.position.set(...part.position);
  if (part.rotation) group.rotation.set(...part.rotation);
  group.userData = { partId: part.id, part };

  const hitMeshes: THREE.Object3D[] = [];
  const mat = createMaterial(part, renderStyle);
  const opacity = part.opacity ?? 1;

  // 1. Flow stream (glowing curve + GPU instanced animated particles)
  if (part.shape === 'flow_stream' && part.geometryData?.curvePoints && part.geometryData.curvePoints.length >= 2) {
    const vectors = part.geometryData.curvePoints.map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(vectors, false, 'centripetal');
    const ribbonGeo = new THREE.TubeGeometry(curve, 64, (part.geometryData.tubeRadius ?? 0.028) * 0.45, 8, false);
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(part.color),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    const ribbon = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbon.userData = { partId: part.id, part };
    group.add(ribbon);
    hitMeshes.push(ribbon);

    const pCount = part.geometryData.particleCount ?? 24;
    const pRadius = (part.geometryData.tubeRadius ?? 0.03) * 1.45;
    const pGeo = new THREE.SphereGeometry(pRadius, 10, 10);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
    });
    const inst = new THREE.InstancedMesh(pGeo, pMat, pCount);
    inst.userData = { partId: part.id, part };

    const startCol = new THREE.Color(part.color);
    const endCol = new THREE.Color(part.geometryData.flowColorEnd || part.color);
    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();
    const pt = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const speed = part.animation?.speed ?? 0.6;

    const flowUpdate = (elapsed: number) => {
      for (let i = 0; i < pCount; i++) {
        const u = (i / pCount + elapsed * speed * 0.35) % 1;
        curve.getPointAt(u, pt);
        curve.getTangentAt(u, tangent);
        dummy.position.copy(pt);
        const s = 0.72 + Math.sin(u * Math.PI) * 0.55;
        dummy.scale.set(s * 1.6, s * 0.85, s * 0.85);
        dummy.lookAt(pt.clone().add(tangent));
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        tmpCol.copy(startCol).lerp(endCol, u);
        inst.setColorAt(i, tmpCol);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    };
    flowUpdate(0);
    group.add(inst);
    hitMeshes.push(inst);

    return { part, root: group, hitMeshes, basePos: new THREE.Vector3(...part.position), flowUpdate };
  }

  // 2. GPU-Instanced Radial Array (Fan blades, compressor stages, turbine rotors, LiDAR rays)
  if (part.shape === 'radial_array' && part.geometryData) {
    const count = Math.max(3, part.geometryData.count ?? 18);
    const radius = part.geometryData.radius ?? 0.8;
    const axis = part.geometryData.axis ?? 'x';
    const twist = part.geometryData.twist ?? 0.4;
    const itemScale = part.geometryData.itemScale ?? [0.25, 0.7, 0.04];

    let baseGeo: THREE.BufferGeometry;
    if (part.geometryData.itemShape === 'blade') {
      baseGeo = buildBladeGeometry();
    } else if (part.geometryData.itemShape === 'cylinder') {
      baseGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    } else if (part.geometryData.itemShape === 'sphere') {
      baseGeo = new THREE.SphereGeometry(0.5, 12, 10);
    } else {
      baseGeo = new THREE.BoxGeometry(1, 1, 1);
    }

    const inst = new THREE.InstancedMesh(baseGeo, mat, count);
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.userData = { partId: part.id, part };

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(...itemScale);

      if (axis === 'x') {
        dummy.position.set(0, Math.cos(angle) * radius, Math.sin(angle) * radius);
        dummy.rotation.set(angle, twist, 0);
      } else if (axis === 'y') {
        dummy.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
        dummy.rotation.set(0, -angle, twist);
      } else {
        dummy.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
        dummy.rotation.set(twist, 0, angle);
      }
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    hitMeshes.push(inst);
    return { part, root: group, hitMeshes, basePos: new THREE.Vector3(...part.position) };
  }

  // 3. GPU-Instanced Linear Array (CPU cores, LGA contact pads, capacitors, myelin segments, heatsink fins)
  if (part.shape === 'linear_array' && part.geometryData) {
    const [nx, ny, nz] = part.geometryData.grid ?? [4, 1, 4];
    const [sx, sy, sz] = part.geometryData.spacing ?? [0.4, 0.4, 0.4];
    const itemScale = part.geometryData.itemScale ?? [0.25, 0.25, 0.25];
    const total = Math.max(1, nx * ny * nz);

    let baseGeo: THREE.BufferGeometry;
    if (part.geometryData.itemShape === 'capsule') {
      baseGeo = new THREE.CapsuleGeometry(0.42, 0.72, 8, 16);
    } else if (part.geometryData.itemShape === 'cylinder') {
      baseGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
    } else if (part.geometryData.itemShape === 'sphere') {
      baseGeo = new THREE.SphereGeometry(0.5, 14, 12);
    } else {
      baseGeo = new RoundedBoxGeometry(1, 1, 1, 2, 0.08);
    }

    const inst = new THREE.InstancedMesh(baseGeo, mat, total);
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.userData = { partId: part.id, part };

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let iz = 0; iz < nz; iz++) {
          dummy.position.set(
            (ix - (nx - 1) / 2) * sx,
            (iy - (ny - 1) / 2) * sy,
            (iz - (nz - 1) / 2) * sz,
          );
          dummy.scale.set(...itemScale);
          dummy.updateMatrix();
          inst.setMatrixAt(idx++, dummy.matrix);
        }
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
    hitMeshes.push(inst);
    return { part, root: group, hitMeshes, basePos: new THREE.Vector3(...part.position) };
  }

  // 4. Standard + Parametric Single-Mesh Geometries
  if (isDomainShape(part.shape)) {
    const domainObj = buildDomainPartObject(
      part,
      (hex, extra) =>
        createMaterial(
          {
            ...part,
            color: hex || part.color,
            opacity: extra?.opacity ?? part.opacity,
          },
          renderStyle,
        ),
      (mesh, threshold = 22) => {
        if (renderStyle !== 'pbr') addCadEdgeOverlay(mesh, mesh.geometry, renderStyle, opacity);
        else if (threshold < 0) addCadEdgeOverlay(mesh, mesh.geometry, renderStyle, opacity);
      },
      renderStyle,
    );
    domainObj.scale.set(...part.scale);
    domainObj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.userData = { partId: part.id, part };
        hitMeshes.push(child);
      }
    });
    group.add(domainObj);
    return { part, root: group, hitMeshes, basePos: new THREE.Vector3(...part.position) };
  }

  let geo: THREE.BufferGeometry;
  switch (part.shape) {
    case 'lathe_cutaway':
      geo = buildLatheCutaway(
        part.geometryData?.profile ?? [
          [0.5, -0.5],
          [0.5, 0.5],
        ],
        part.geometryData?.arc ?? [0, Math.PI * 2],
        part.geometryData?.axis ?? 'y',
      );
      break;
    case 'sculpted_organic':
      geo = buildSculptedOrganic(part);
      break;
    case 'tube_curve': {
      const pts = (part.geometryData?.curvePoints ?? [
        [0, -1, 0],
        [0, 1, 0],
      ]).map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      geo = new THREE.TubeGeometry(curve, Math.max(36, pts.length * 6), part.geometryData?.tubeRadius ?? 0.1, 16, false);
      break;
    }
    case 'beveled_extrude': {
      const poly = part.geometryData?.polygon ?? [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ];
      const s = new THREE.Shape();
      poly.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
      s.closePath();
      geo = new THREE.ExtrudeGeometry(s, {
        depth: part.geometryData?.depth ?? 0.25,
        bevelEnabled: true,
        bevelSize: part.geometryData?.bevel ?? 0.03,
        bevelThickness: part.geometryData?.bevel ?? 0.03,
        bevelSegments: 2,
      });
      break;
    }
    case 'rounded_box':
      geo = new RoundedBoxGeometry(1, 1, 1, 3, 0.06);
      break;
    case 'sphere':
    case 'ellipsoid':
      geo = new THREE.SphereGeometry(0.5, 36, 26);
      break;
    case 'cylinder':
      geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
      break;
    case 'cone':
      geo = new THREE.ConeGeometry(0.5, 1, 32);
      break;
    case 'torus':
      geo = new THREE.TorusGeometry(0.5, 0.18, 20, 48);
      break;
    case 'capsule':
      geo = new THREE.CapsuleGeometry(0.34, 0.65, 10, 20);
      break;
    case 'ring':
      geo = new THREE.TorusGeometry(0.55, 0.075, 14, 48);
      break;
    case 'tube':
      geo = new THREE.CylinderGeometry(0.38, 0.38, 1, 28, 1, true);
      break;
    case 'box':
    default:
      geo = new THREE.BoxGeometry(1, 1, 1);
      break;
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(...part.scale);
  applyPartAxisAlignment(mesh, (part as unknown as { axis?: unknown }).axis, 'y');
  mesh.castShadow = opacity >= 0.8;
  mesh.receiveShadow = true;
  mesh.userData = { partId: part.id, part };
  addCadEdgeOverlay(mesh, geo, renderStyle, opacity);
  group.add(mesh);
  hitMeshes.push(mesh);

  return { part, root: group, hitMeshes, basePos: new THREE.Vector3(...part.position) };
}
