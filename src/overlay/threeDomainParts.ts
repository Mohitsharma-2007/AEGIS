import * as THREE from 'three';
import { NURBSCurve } from 'three/examples/jsm/curves/NURBSCurve.js';
import * as Curves from 'three/examples/jsm/curves/CurveExtras.js';
import type { ThreeDPartSpec } from '../shared/types.js';

function createNurbsCurve(controlVecs: THREE.Vector3[], degree = 3): NURBSCurve {
  const ctrlPts = controlVecs.map((v) => new THREE.Vector4(v.x, v.y, v.z, 1));
  const knots: number[] = [];
  const order = degree + 1;
  for (let i = 0; i < order; i++) knots.push(0);
  const interior = Math.max(0, ctrlPts.length - order);
  for (let i = 1; i <= interior; i++) knots.push(i / (interior + 1));
  for (let i = 0; i < order; i++) knots.push(1);
  return new NURBSCurve(degree, knots, ctrlPts);
}

function buildRibbonAlongCurve(
  curve: THREE.Curve<THREE.Vector3>,
  segments = 72,
  halfWidth = 0.16,
  thickness = 0.04,
  outwardRadial = true,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) pts.push(curve.getPointAt(i / segments));
  const frames = curve.computeFrenetFrames(segments, false);

  for (let i = 0; i <= segments; i++) {
    const p = pts[i];
    const t = frames.tangents[i];
    let n = frames.normals[i].clone();
    let b = frames.binormals[i].clone();
    if (outwardRadial) {
      const rad = new THREE.Vector3(p.x, 0, p.z);
      if (rad.lengthSq() > 1e-4) {
        rad.normalize();
        b = new THREE.Vector3().crossVectors(t, rad).normalize();
        n = new THREE.Vector3().crossVectors(b, t).normalize();
      }
    }
    const corners = [
      p.clone().addScaledVector(b, -halfWidth).addScaledVector(n, thickness),
      p.clone().addScaledVector(b, halfWidth).addScaledVector(n, thickness),
      p.clone().addScaledVector(b, halfWidth).addScaledVector(n, -thickness),
      p.clone().addScaledVector(b, -halfWidth).addScaledVector(n, -thickness),
    ];
    for (let k = 0; k < 4; k++) {
      positions.push(corners[k].x, corners[k].y, corners[k].z);
      normals.push(n.x, n.y, n.z);
    }
  }

  for (let i = 0; i < segments; i++) {
    const row = i * 4;
    const next = (i + 1) * 4;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      indices.push(row + k, next + k, next + k2, row + k, next + k2, row + k2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function isDomainShape(shape: string): boolean {
  return [
    'helix_ribbon',
    'base_pair_rungs',
    'coiled_coil',
    'beta_sheet_arrow',
    'nurbs_ribbon',
    'curve_extra',
    'fuselage_cone',
    'canopy_capsule',
    'wing_swept',
    'stabilizer_fin',
    'torus_nozzle',
  ].includes(shape);
}

/** Builds specialized macromolecular, NURBS, CurveExtras, and aerospace sketchy meshes cleanly inside ThreeDStudio. */
export function buildDomainPartObject(
  part: ThreeDPartSpec,
  makeMat: (hex?: string, extra?: Partial<THREE.MeshPhysicalMaterialParameters>) => THREE.Material,
  attachEdges: (mesh: THREE.Mesh, threshold?: number) => void,
  renderStyle: 'sketchy' | 'pbr' | 'cad',
): THREE.Object3D {
  const g = new THREE.Group();
  const gd = (part.geometryData || {}) as Record<string, unknown>;
  const radius = Number(gd.radius ?? 0.72);
  const height = Number(gd.height ?? 4.8);
  const turns = Number(gd.turns ?? 2.2);
  const phase = Number(gd.phase ?? 0);

  const addMesh = (geo: THREE.BufferGeometry, hex = part.color, extra?: Partial<THREE.MeshPhysicalMaterialParameters>) => {
    const mesh = new THREE.Mesh(geo, makeMat(hex, extra));
    if (renderStyle !== 'pbr') attachEdges(mesh, 22);
    mesh.castShadow = renderStyle === 'pbr';
    mesh.receiveShadow = renderStyle === 'pbr';
    mesh.userData.part = part;
    g.add(mesh);
    return mesh;
  };

  switch (part.shape) {
    case 'helix_ribbon': {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 56; i++) {
        const u = i / 56;
        const a = phase + u * turns * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * radius, (u - 0.5) * height, Math.sin(a) * radius));
      }
      addMesh(buildRibbonAlongCurve(new THREE.CatmullRomCurve3(pts), 72, 0.17, 0.04, true));
      return g;
    }

    case 'base_pair_rungs': {
      const count = Math.max(4, Math.min(24, Number(gd.count ?? gd.rungs ?? 14)));
      for (let i = 0; i < count; i++) {
        const u = (i + 0.5) / count;
        const a = phase + u * turns * Math.PI * 2;
        const y = (u - 0.5) * height;
        const p1 = new THREE.Vector3(Math.cos(a) * radius * 0.92, y, Math.sin(a) * radius * 0.92);
        const p2 = p1.clone().multiplyScalar(-1);
        p2.y = y;
        const mid = p1.clone().add(p2).multiplyScalar(0.5);
        const stick = addMesh(new THREE.CylinderGeometry(0.032, 0.032, p1.distanceTo(p2), 6), part.color || '#9ca3af');
        stick.position.copy(mid);
        stick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p2.clone().sub(p1).normalize());
        const ring = addMesh(new THREE.CylinderGeometry(0.14, 0.14, 0.035, 6), i % 2 === 0 ? '#64748b' : '#94a3b8');
        ring.position.lerpVectors(p1, mid, 0.45);
      }
      return g;
    }

    case 'coiled_coil': {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const theta = phase + u * Math.max(1.5, turns * 4.5) * Math.PI * 2;
        const env = 0.55 + 0.45 * Math.sin(u * Math.PI);
        pts.push(new THREE.Vector3((u - 0.5) * height, Math.cos(theta) * radius * 0.36 * env, Math.sin(theta) * radius * 0.36 * env));
      }
      addMesh(buildRibbonAlongCurve(new THREE.CatmullRomCurve3(pts), 80, 0.11, 0.03, false));
      return g;
    }

    case 'beta_sheet_arrow': {
      for (let l = 0; l < 4; l++) {
        const offsetY = (l - 1.5) * 0.38;
        const nurbs = createNurbsCurve([
          new THREE.Vector3(-0.35, offsetY - 0.28, Math.sin(l) * radius),
          new THREE.Vector3(0.55, offsetY, Math.cos(l) * radius * 1.2),
          new THREE.Vector3(0.85, offsetY + 0.25, -Math.sin(l) * radius),
          new THREE.Vector3(-0.2, offsetY + 0.42, -Math.cos(l) * radius * 0.8),
        ]);
        addMesh(buildRibbonAlongCurve(nurbs, 40, 0.14, 0.034, false));
      }
      return g;
    }

    case 'nurbs_ribbon': {
      const rawPts = Array.isArray(gd.curvePoints) && gd.curvePoints.length >= 4
        ? gd.curvePoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]))
        : [
            new THREE.Vector3(-1.3, -0.8, 0.2),
            new THREE.Vector3(-0.4, 0.9, 0.6),
            new THREE.Vector3(0.5, -0.7, -0.6),
            new THREE.Vector3(1.3, 0.8, 0.1),
          ];
      const nurbs = createNurbsCurve(rawPts, 3);
      addMesh(new THREE.TubeGeometry(nurbs, 56, Number(gd.tubeRadius ?? 0.11), 10, false));
      return g;
    }

    case 'curve_extra': {
      const cname = String((gd.curveName as string) || 'TrefoilKnot');
      const Ctor = (Curves as unknown as Record<string, new (s?: number) => THREE.Curve<THREE.Vector3>>)[cname] || Curves.TrefoilKnot;
      const geo = new THREE.TubeGeometry(new Ctor(1.2), 110, Number(gd.tubeRadius ?? 2.0), 10, true);
      geo.scale(0.045 * radius, 0.045 * radius, 0.045 * radius);
      addMesh(geo);
      return g;
    }

    case 'fuselage_cone': {
      const len = Number(gd.depth ?? height ?? 6.2);
      const profile = [
        new THREE.Vector2(0.01, len * 0.56),
        new THREE.Vector2(radius * 0.52, len * 0.36),
        new THREE.Vector2(radius * 0.98, len * 0.14),
        new THREE.Vector2(radius, -len * 0.36),
        new THREE.Vector2(radius * 0.74, -len * 0.5),
      ];
      const lathe = new THREE.LatheGeometry(profile, 14);
      lathe.rotateX(Math.PI / 2);
      lathe.scale(1.35, 0.78, 1);
      addMesh(lathe);
      return g;
    }

    case 'canopy_capsule': {
      const geo = new THREE.CapsuleGeometry(radius * 0.58, Math.max(0.4, height * 0.35), 8, 16);
      geo.rotateX(Math.PI / 2);
      geo.scale(0.88, 0.78, 1.15);
      addMesh(geo, part.color || '#38bdf8', { transparent: true, opacity: 0.85 });
      return g;
    }

    case 'wing_swept': {
      const halfSpan = Number(gd.radius ?? 2.6);
      const rootChord = Number(gd.depth ?? 2.2);
      const sweep = rootChord * 0.65;
      for (const side of [-1, 1]) {
        const s = new THREE.Shape();
        s.moveTo(0, rootChord * 0.55);
        s.lineTo(side * halfSpan, rootChord * 0.55 - sweep);
        s.lineTo(side * halfSpan, -rootChord * 0.45 - sweep * 0.4);
        s.lineTo(0, -rootChord * 0.48);
        s.closePath();
        const geo = new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: true, bevelSize: 0.014, bevelThickness: 0.014, bevelSegments: 1 });
        geo.rotateX(Math.PI / 2);
        addMesh(geo);
      }
      return g;
    }

    case 'stabilizer_fin': {
      for (const side of [-1, 1]) {
        const s = new THREE.Shape();
        s.moveTo(-0.55, 0);
        s.lineTo(0.65, 0);
        s.lineTo(0.32, Math.max(1.1, radius * 2.1));
        s.lineTo(-0.68, Math.max(1.1, radius * 2.1));
        s.closePath();
        const geo = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 1 });
        geo.rotateY(Math.PI / 2);
        const m = addMesh(geo);
        m.position.set(side * 0.48, 0, 0);
        m.rotation.z = -side * 0.34;
      }
      return g;
    }

    case 'torus_nozzle':
    default: {
      for (const side of [-1, 1]) {
        const cyl = new THREE.CylinderGeometry(radius * 0.52, radius * 0.38, 0.8, 12);
        cyl.rotateX(Math.PI / 2);
        const m = addMesh(cyl, '#1e293b');
        m.position.set(side * radius * 0.58, 0, 0);
        const cone = new THREE.ConeGeometry(radius * 0.36, 1.05, 12);
        cone.rotateX(-Math.PI / 2);
        const flame = addMesh(cone, part.color || '#f97316', { transparent: true, opacity: 0.85 });
        flame.position.set(side * radius * 0.58, 0, -0.78);
      }
      return g;
    }
  }
}
