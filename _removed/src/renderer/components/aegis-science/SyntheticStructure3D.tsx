import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { PdbAtom, StructureData } from './syntheticFormats.js';

/**
 * File-backed 3D structure viewport. Unlike the interactive 3D Lab (which
 * synthesizes shapes from a typed sequence), this renders the *actual* atoms
 * parsed out of a project file:
 *   - polymers (PDB/mmCIF) → a per-chain backbone tube over Cα carbons
 *   - small molecules (XYZ / ligand-only PDB) → ball-and-stick with inferred bonds
 */

const CHAIN_COLORS = [0xd96b52, 0x38bdf8, 0x34d399, 0xa78bfa, 0xf59e0b, 0xf472b6, 0x22d3ee, 0xfacc15];

const ELEMENT_COLOR: Record<string, number> = {
  H: 0xe6e6e6,
  C: 0x9aa0aa,
  N: 0x3b6cff,
  O: 0xff3b30,
  S: 0xffd60a,
  P: 0xff9500,
  F: 0x6ee06e,
  Cl: 0x3bd23b,
  Br: 0xa62929,
  I: 0x9b30c9,
  Fe: 0xe06633,
  Zn: 0x7d80b0,
  Mg: 0x8aff00,
  Ca: 0x3dff00,
  Na: 0xab5cf2,
  K: 0x8f40d4,
  Se: 0xffa100,
};

const ELEMENT_RADIUS: Record<string, number> = {
  H: 0.18,
  C: 0.28,
  N: 0.26,
  O: 0.25,
  S: 0.34,
  P: 0.34,
  Cl: 0.34,
  Br: 0.38,
  I: 0.4,
  Fe: 0.36,
  Zn: 0.36,
  Mg: 0.34,
  Ca: 0.4,
};

interface Props {
  data: StructureData;
  height?: number;
}

interface Prepared {
  root: THREE.Group;
  count: number;
  chains: number;
}

function buildScene(data: StructureData, width: number, height: number): Prepared {
  const root = new THREE.Group();
  const atoms = data.atoms;
  if (!atoms.length) return { root, count: 0, chains: 0 };

  const cx = atoms.reduce((sum, a) => sum + a.x, 0) / atoms.length;
  const cy = atoms.reduce((sum, a) => sum + a.y, 0) / atoms.length;
  const cz = atoms.reduce((sum, a) => sum + a.z, 0) / atoms.length;
  const maxR = Math.max(1, ...atoms.map((a) => Math.hypot(a.x - cx, a.y - cy, a.z - cz)));
  const scale = 7 / maxR;
  const point = (a: PdbAtom) => new THREE.Vector3((a.x - cx) * scale, (a.y - cy) * scale, (a.z - cz) * scale);

  const addCylinder = (a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const length = dir.length();
    if (length < 0.001) return;
    const geometry = new THREE.CylinderGeometry(radius, radius, length, 8);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    root.add(mesh);
  };

  const chainIds = [...new Set(atoms.map((a) => a.chain))];
  const hasCa = atoms.some((a) => a.atomName === 'CA');

  if (data.small) {
    const atomsByElement = new Map<string, THREE.Material>();
    atoms.forEach((atom) => {
      let material = atomsByElement.get(atom.element);
      if (!material) {
        material = new THREE.MeshStandardMaterial({
          color: ELEMENT_COLOR[atom.element] ?? 0xc0c4cc,
          roughness: 0.35,
          metalness: 0.22,
        });
        atomsByElement.set(atom.element, material);
      }
      const radius = ELEMENT_RADIUS[atom.element] ?? 0.3;
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 18, 18), material);
      mesh.position.copy(point(atom));
      root.add(mesh);
    });

    const bondMaterial = new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.5, metalness: 0.2 });
    const bondPairs: Array<[number, number]> = [];
    const limit = Math.min(atoms.length, 200);
    for (let i = 0; i < limit; i += 1) {
      for (let j = i + 1; j < limit; j += 1) {
        const dx = atoms[i].x - atoms[j].x;
        const dy = atoms[i].y - atoms[j].y;
        const dz = atoms[i].z - atoms[j].z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist > 0.2 && dist < 1.95) bondPairs.push([i, j]);
      }
    }
    for (const [i, j] of bondPairs.slice(0, 900)) {
      addCylinder(point(atoms[i]), point(atoms[j]), 0.08, bondMaterial);
    }
    return { root, count: atoms.length, chains: chainIds.length };
  }

  const tubeMaterial = (index: number) =>
    new THREE.MeshStandardMaterial({ color: CHAIN_COLORS[index % CHAIN_COLORS.length], roughness: 0.3, metalness: 0.25 });

  chainIds.slice(0, 12).forEach((chain, chainIndex) => {
    const chainCa = atoms
      .filter((a) => a.chain === chain && (a.atomName === 'CA' || (!hasCa && a.atomName === 'P')))
      .sort((a, b) => a.resSeq - b.resSeq);
    const trace = chainCa.length >= 2 ? chainCa : atoms.filter((a) => a.chain === chain).sort((a, b) => a.resSeq - b.resSeq);
    if (trace.length < 2) return;
    const pts = trace.map(point);
    const curve = new THREE.CatmullRomCurve3(pts);
    const segments = Math.min(600, Math.max(12, pts.length * 4));
    const geometry = new THREE.TubeGeometry(curve, segments, 0.34, 8, false);
    root.add(new THREE.Mesh(geometry, tubeMaterial(chainIndex)));
  });

  // A light residue trace so the fold reads even when tubes overlap.
  const atomMaterial = new THREE.MeshStandardMaterial({ color: 0xc7ccd6, roughness: 0.4, metalness: 0.15 });
  if (atoms.length <= 900) {
    atoms.forEach((atom) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), atomMaterial);
      mesh.position.copy(point(atom));
      root.add(mesh);
    });
  }

  void width;
  void height;
  return { root, count: atoms.length, chains: chainIds.length };
}

export const SyntheticStructure3D: React.FC<Props> = ({ data, height = 340 }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef({ down: false, x: 0, y: 0, rotY: 0.5, rotX: 0.25, zoom: 18 });
  const spinRef = useRef(true);
  const [autoSpin, setAutoSpin] = useState(true);
  spinRef.current = autoSpin;
  const stats = useMemo(() => ({ atoms: data.atoms.length, small: data.small }), [data]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const width = Math.max(260, host.clientWidth || 420);
    const canvasHeight = Math.max(200, host.clientHeight || height);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / canvasHeight, 0.1, 400);
    camera.position.set(0, 0, dragRef.current.zoom);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, canvasHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.66));
    const key = new THREE.DirectionalLight(0xffd7cc, 1.1);
    key.position.set(12, 16, 14);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x38bdf8, 0.7);
    rim.position.set(-14, -10, -12);
    scene.add(rim);

    const { root } = buildScene(data, width, canvasHeight);
    scene.add(root);

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      if (spinRef.current && !dragRef.current.down) dragRef.current.rotY += 0.006;
      root.rotation.y = dragRef.current.rotY;
      root.rotation.x = dragRef.current.rotX;
      camera.position.z = dragRef.current.zoom;
      renderer.render(scene, camera);
    };
    animate();

    const observer = new ResizeObserver(() => {
      const w = Math.max(260, host.clientWidth || 420);
      const h = Math.max(200, host.clientHeight || height);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    observer.observe(host);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.dispose();
    };
  }, [data, height]);

  return (
    <div className="space-y-2">
      <div
        className="relative rounded-lg overflow-hidden border"
        style={{ borderColor: 'var(--ages-hairline)', background: 'var(--ages-chrome)' }}
      >
        <div
          ref={hostRef}
          className="w-full cursor-grab active:cursor-grabbing select-none"
          style={{ height }}
          onPointerDown={(e) => {
            dragRef.current.down = true;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.down) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            dragRef.current.x = e.clientX;
            dragRef.current.y = e.clientY;
            dragRef.current.rotY += dx * 0.011;
            dragRef.current.rotX = Math.max(-1.5, Math.min(1.5, dragRef.current.rotX + dy * 0.011));
          }}
          onPointerUp={() => {
            dragRef.current.down = false;
          }}
          onPointerLeave={() => {
            dragRef.current.down = false;
          }}
          onWheel={(e) => {
            e.preventDefault();
            dragRef.current.zoom = Math.max(6, Math.min(46, dragRef.current.zoom + e.deltaY * 0.02));
          }}
        />
        <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
          <span
            className="font-mono text-[9.5px] px-2 py-0.5 rounded"
            style={{ background: 'color-mix(in srgb, var(--ages-chrome) 70%, transparent)', color: 'var(--ages-secondary)' }}
          >
            {stats.small ? 'Ball & stick' : 'Backbone trace'} · drag to orbit · scroll to zoom
          </span>
          <div className="flex items-center gap-1 pointer-events-auto">
            <button
              type="button"
              onClick={() => setAutoSpin((v) => !v)}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded border"
              style={{ background: 'var(--ages-raised)', color: 'var(--ages-ink)', borderColor: 'var(--ages-hairline-strong)' }}
            >
              {autoSpin ? 'Pause spin' : 'Auto spin'}
            </button>
            <button
              type="button"
              onClick={() => {
                dragRef.current.rotX = 0.25;
                dragRef.current.rotY = 0.5;
                dragRef.current.zoom = 18;
              }}
              className="font-mono text-[9.5px] px-2 py-0.5 rounded border"
              style={{ background: 'var(--ages-raised)', color: 'var(--ages-ink)', borderColor: 'var(--ages-hairline-strong)' }}
            >
              Reset
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
