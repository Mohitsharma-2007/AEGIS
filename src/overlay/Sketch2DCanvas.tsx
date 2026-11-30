import React, { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import type { Sketch2DSpec, ThreeDSceneSpec } from '../shared/types.js';

interface Props {
  sketch?: Sketch2DSpec | null;
  sceneFallback?: ThreeDSceneSpec | null;
}

interface CalloutItem {
  id: string;
  label: string;
  note: string;
  x: number;
  y: number;
  color: string;
}

function detectIllustrationKind(title: string): 'heart' | 'turbofan' | 'brain' | 'neurons' | 'dna' | 'cpu' | 'slam_bot' | 'generic' {
  const q = title.toLowerCase();
  if (/(heart|cardiac|aorta|ventricle)/i.test(q)) return 'heart';
  if (/(jet|turbofan|turbine|engine)/i.test(q)) return 'turbofan';
  if (/(neuron|synap|axon|dendrit)/i.test(q)) return 'neurons';
  if (/(brain|cortex|cerebellum|hippocampus)/i.test(q)) return 'brain';
  if (/(dna|helix|genome)/i.test(q)) return 'dna';
  if (/(cpu|processor|silicon|core)/i.test(q)) return 'cpu';
  if (/(slam|lidar|rplidar|robot)/i.test(q)) return 'slam_bot';
  return 'generic';
}

export const Sketch2DCanvas: React.FC<Props> = ({ sketch, sceneFallback }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const title = sketch?.title || sceneFallback?.title || '2D Technical Illustration';
  const summary = sketch?.summary || sceneFallback?.summary || 'Interactive 2D cutaway illustration.';
  const kind = detectIllustrationKind(`${title} ${sceneFallback?.template || ''}`);

  const [activeNote, setActiveNote] = useState<string>(summary);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setActiveNote(summary);
    setSelectedId(null);
  }, [sketch?.id, summary]);

  // Always prefer dynamic live data-driven diagrams when steps exist instead of forcing rigid hardcoded templates
  const isDynamicVisionDiagram = Boolean(sketch?.steps?.length);

  const exportSvgPng = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const data = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 1600;
      c.height = 1000;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#f6f3ee';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const a = document.createElement('a');
      a.download = `${kind}-2d-illustration.png`;
      a.href = c.toDataURL('image/png');
      a.click();
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data);
  };

  const calloutsByKind: Record<string, CalloutItem[]> = {
    heart: [
      { id: 'aorta', label: 'Aortic Arch', note: 'Main systemic artery carrying oxygenated blood out of the left ventricle.', x: 430, y: 112, color: '#d96b52' },
      { id: 'svc', label: 'Superior Vena Cava', note: 'Returns oxygen-depleted blood from the upper body into the right atrium.', x: 268, y: 145, color: '#3b7396' },
      { id: 'pulm', label: 'Pulmonary Artery', note: 'Pumps deoxygenated blood from the right ventricle to the lungs.', x: 525, y: 175, color: '#3b7396' },
      { id: 'rv', label: 'Right Ventricle', note: 'Low-pressure muscular chamber feeding the pulmonary trunk.', x: 342, y: 365, color: '#3b7396' },
      { id: 'lv', label: 'Left Ventricle & Myocardium', note: 'Thick-walled high-pressure chamber driving systemic circulation.', x: 522, y: 350, color: '#c85038' },
      { id: 'septum', label: 'Interventricular Septum', note: 'Muscular wall separating oxygenated left flow from deoxygenated right flow.', x: 446, y: 405, color: '#e99e82' },
    ],
    turbofan: [
      { id: 'fan', label: 'Wide-Chord Fan', note: '22 swept titanium blades producing ~80% of thrust via cold bypass air.', x: 185, y: 250, color: '#38bdf8' },
      { id: 'bypass', label: 'Cold Bypass Duct', note: 'Outer annular duct accelerating high-mass cold air around the core.', x: 400, y: 122, color: '#3b7396' },
      { id: 'comp', label: 'Axial Compressor', note: 'Multi-stage rotors & stators compressing core air to 40:1 pressure ratio.', x: 325, y: 250, color: '#64748b' },
      { id: 'comb', label: 'Annular Combustor', note: 'Continuous fuel-air burn at ~1,700°C energizing the core gas stream.', x: 465, y: 250, color: '#d96b52' },
      { id: 'turb', label: 'HP / LP Turbines', note: 'Extract thermal energy to spin both concentric shafts.', x: 585, y: 250, color: '#ea580c' },
      { id: 'nozzle', label: 'Exhaust Plug', note: 'Converging nozzle accelerating hot core exhaust.', x: 705, y: 250, color: '#c85038' },
    ],
    brain: [
      { id: 'frontal', label: 'Frontal Lobe', note: 'Executive reasoning, planning, speech production (Broca), and motor control.', x: 255, y: 195, color: '#d96b52' },
      { id: 'parietal', label: 'Parietal Cortex', note: 'Somatosensory processing, spatial orientation, and attention.', x: 455, y: 138, color: '#e28b75' },
      { id: 'occipital', label: 'Occipital Lobe', note: 'Primary visual cortex decoding form, motion, and color.', x: 615, y: 235, color: '#c85038' },
      { id: 'callosum', label: 'Corpus Callosum', note: '200M myelinated axon bridge linking left and right hemispheres.', x: 418, y: 248, color: '#f3d8be' },
      { id: 'hippo', label: 'Hippocampus', note: 'Converts short-term experience into long-term episodic memory.', x: 448, y: 312, color: '#3b7396' },
      { id: 'cerebellum', label: 'Cerebellum (Folia)', note: 'Striated posterior lobe coordinating fine motor timing and balance.', x: 565, y: 365, color: '#a8655e' },
      { id: 'stem', label: 'Brainstem', note: 'Midbrain, pons, and medulla regulating autonomic breathing and heart rate.', x: 432, y: 422, color: '#d8c4b0' },
    ],
    neurons: [
      { id: 'dend', label: 'Dendritic Arbor', note: 'Receives excitatory and inhibitory neurotransmitter inputs.', x: 148, y: 190, color: '#3b7396' },
      { id: 'soma', label: 'Pyramidal Soma & Nucleus', note: 'Integrates membrane potential; fires when threshold (-55mV) is crossed.', x: 255, y: 250, color: '#d96b52' },
      { id: 'myelin', label: 'Myelin Sheaths & Nodes', note: 'Insulated segments enabling 120 m/s saltatory action potentials.', x: 455, y: 250, color: '#e9b98a' },
      { id: 'synapse', label: 'Synaptic Cleft & Vesicles', note: '20nm gap where Ca²⁺ triggers neurotransmitter release to the next neuron.', x: 670, y: 250, color: '#10b981' },
    ],
    dna: [
      { id: 'b1', label: "5' → 3' Sugar-Phosphate", note: 'Covalent deoxyribose-phosphate strand running 5-prime to 3-prime.', x: 310, y: 155, color: '#d96b52' },
      { id: 'b2', label: "3' → 5' Antiparallel Strand", note: 'Complementary antiparallel backbone forming major & minor grooves.', x: 495, y: 225, color: '#3b7396' },
      { id: 'at', label: 'A–T Base Pair (2 H-Bonds)', note: 'Adenine pairs strictly with Thymine via 2 hydrogen bonds.', x: 400, y: 270, color: '#d96b52' },
      { id: 'gc', label: 'G–C Base Pair (3 H-Bonds)', note: 'Guanine pairs with Cytosine via 3 stronger hydrogen bonds.', x: 400, y: 350, color: '#10b981' },
    ],
    cpu: [
      { id: 'pcore', label: '8× Performance Cores', note: 'Wide out-of-order superscalar cores with AVX-512 & branch predictors.', x: 260, y: 210, color: '#d96b52' },
      { id: 'l3', label: 'Shared L3 Ring-Bus SRAM', note: '32–64 MB coherent last-level cache bridging cores and memory controller.', x: 412, y: 250, color: '#3b7396' },
      { id: 'ecore', label: '8× Efficiency Cores', note: 'Area-efficient cluster for parallel throughput and background tasks.', x: 540, y: 215, color: '#10b981' },
      { id: 'io', label: 'DDR5 / PCIe 5.0 I/O Ring', note: 'High-speed memory channels and peripheral bus lanes on substrate.', x: 412, y: 382, color: '#eab308' },
    ],
    slam_bot: [
      { id: 'lidar', label: 'RPLIDAR A1M8 Turret', note: '360° triangulation laser scanner sweeping 8,000 samples/sec.', x: 400, y: 245, color: '#d96b52' },
      { id: 'rays', label: '360° Laser Scan Field', note: 'Measures wall & obstacle distances to build a ROS2 occupancy grid.', x: 565, y: 155, color: '#3b7396' },
      { id: 'obs', label: 'Detected Room Obstacle', note: 'Static obstacle cluster marked occupied in the Nav2 costmap.', x: 632, y: 335, color: '#64748b' },
      { id: 'drive', label: 'Differential Encoder Drive', note: 'Dual quadrature encoder wheels fusing odometry with IMU yaw.', x: 280, y: 275, color: '#10b981' },
    ],
  };

  const callouts = calloutsByKind[kind] || [];

  return (
    <div className="h-full flex flex-col rounded-xl border border-white/[0.08] bg-[#121216] overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.07] bg-[#16161b] text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-[#ededef] truncate">{title}</span>
          <span className="px-2 py-0.5 rounded bg-white/[0.05] font-mono text-[10px] text-[#8c8c96]">
            2D Editorial Cutaway
          </span>
        </div>
        <button
          onClick={exportSvgPng}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#ededef]"
        >
          <Download className="w-3 h-3 text-[#d96b52]" /> Export PNG
        </button>
      </div>

      {/* Warm Editorial Canvas matching reference image_7f00a7.jpg */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 overflow-auto bg-[#0e0e12]">
        <style>{`
          @keyframes clickyPenReveal {
            from { stroke-dashoffset: 600; }
            to { stroke-dashoffset: 0; }
          }
          .clicky-ink-draw {
            stroke-dasharray: 600;
            stroke-dashoffset: 600;
            animation: clickyPenReveal 0.85s cubic-bezier(0.35, 0.2, 0.55, 0.95) forwards;
          }
        `}</style>
        <svg
          ref={svgRef}
          viewBox="0 0 800 500"
          className="w-full max-w-[820px] h-auto rounded-xl border border-white/[0.09] shadow-2xl"
          style={{ background: '#f6f3ee', fontFamily: "'ClickyDraw-PatrickHand', 'Patrick Hand', cursive" }}
        >
          {/* Subtle paper grain dot pattern */}
          <defs>
            <pattern id="paper-dots" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.8" fill="rgba(20,20,24,0.06)" />
            </pattern>
          </defs>
          <rect width="800" height="500" fill="url(#paper-dots)" />

          {/* HUMAN HEART — Bold-ink editorial anatomical cutaway matching image_7f00a7.jpg */}
          {kind === 'heart' && (
            <g stroke="#141418" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round">
              {/* Superior & Inferior Vena Cava */}
              <path d="M242 75 L292 75 L292 220 L242 220 Z" fill="#3b7396" />
              <ellipse cx="267" cy="75" rx="25" ry="7" fill="#2a5470" />
              <path d="M236 330 L276 330 L276 440 C276 452 236 452 236 440 Z" fill="#3b7396" />
              {/* Pulmonary Veins (left & right) */}
              <path d="M180 120 L242 135 L242 162 L180 152 Z" fill="#3b7396" />
              <path d="M182 178 L242 165 L242 192 L188 208 Z" fill="#3b7396" />
              <path d="M168 214 L232 222 L228 246 L166 238 Z" fill="#d96b52" />
              <path d="M168 258 L226 254 L224 278 L168 282 Z" fill="#d96b52" />
              <path d="M565 186 L628 164 L636 188 L572 212 Z" fill="#d96b52" />
              <path d="M578 228 L640 214 L644 238 L580 252 Z" fill="#d96b52" />
              {/* Aortic Arch + 3 Superior Branches */}
              <path d="M368 86 L342 42 L368 34 L394 78" fill="#d96b52" />
              <path d="M408 72 L404 28 L432 28 L434 72" fill="#d96b52" />
              <path d="M446 78 L468 38 L494 48 L472 90" fill="#d96b52" />
              <path d="M322 210 C312 105 385 60 448 68 C508 76 534 135 516 205 L446 218 C454 152 430 124 404 128 C378 132 374 166 378 210 Z" fill="#d96b52" />
              {/* Outer Myocardium Peach Wall */}
              <path d="M276 196 C210 206 196 290 226 356 C268 446 420 478 524 468 C610 458 632 346 606 252 C586 178 524 150 476 178 C430 206 332 186 276 196 Z" fill="#efb29a" />
              {/* Right Atrium & Right Ventricle (Steel Blue) */}
              <path d="M272 212 C226 226 218 302 252 356 C290 416 392 444 468 438 C430 378 398 320 388 260 C350 250 318 200 272 212 Z" fill="#3b7396" />
              {/* Tricuspid Valve Cusps */}
              <path d="M236 318 C270 306 302 318 324 342" fill="none" strokeWidth="5" />
              {/* Left Atrium & Left Ventricle (Deep Terracotta) */}
              <path d="M484 198 C540 184 584 236 588 306 C592 384 556 436 502 438 C464 416 422 352 414 282 C424 238 450 206 484 198 Z" fill="#c85038" />
              {/* Mitral Valve Cusps */}
              <path d="M440 264 C470 274 494 294 504 322 M558 266 C530 276 516 296 512 320" fill="none" strokeWidth="4.8" />
              {/* Pulmonary Trunk sweeping across anterior face */}
              <path d="M352 292 L390 175 C402 138 452 120 582 108 L588 142 C486 154 452 164 438 198 L412 296 Z" fill="#3b7396" />
              <ellipse cx="585" cy="125" rx="7" ry="17" fill="#234860" />
              {/* Semilunar Valve Notch */}
              <path d="M356 262 C372 252 388 266 404 256" fill="none" strokeWidth="4.5" />
            </g>
          )}

          {/* TURBOFAN JET ENGINE — Bold-ink Longitudinal Cutaway */}
          {kind === 'turbofan' && (
            <g stroke="#141418" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
              {/* Outer Nacelle Upper & Lower Profile */}
              <path d="M135 125 C220 96 470 96 625 148 L625 174 C470 130 225 128 148 152 Z" fill="#cbd5e1" />
              <path d="M135 375 C220 404 470 404 625 352 L625 326 C470 370 225 372 148 348 Z" fill="#cbd5e1" />
              {/* Cold Bypass Duct Fill */}
              <path d="M150 152 C270 132 470 132 620 174 L620 200 C470 176 310 176 235 198 L150 198 Z" fill="#cfe8f7" stroke="none" />
              <path d="M150 348 C270 368 470 368 620 326 L620 300 C470 324 310 324 235 302 L150 302 Z" fill="#cfe8f7" stroke="none" />
              {/* Core Splitter & Casing */}
              <path d="M232 196 L420 184 L620 202 L620 298 L420 316 L232 304 Z" fill="#94a3b8" />
              {/* Front Nose Spinner */}
              <path d="M98 250 C122 222 155 215 182 215 L182 285 C155 285 122 278 98 250 Z" fill="#2c313c" />
              {/* Wide-Chord Fan Blades */}
              <path d="M178 142 L212 142 L204 222 L174 222 Z" fill="#e2e8f0" />
              <path d="M178 358 L212 358 L204 278 L174 278 Z" fill="#e2e8f0" />
              {/* Multi-stage Axial Compressor Blades */}
              {[255, 290, 325, 360].map((x, i) => (
                <g key={x}>
                  <rect x={x} y={198 + i * 3} width="18" height={38 - i * 3} rx="3" fill="#64748b" />
                  <rect x={x} y={264} width="18" height={38 - i * 3} rx="3" fill="#64748b" />
                </g>
              ))}
              {/* Annular Combustor Chamber */}
              <path d="M405 202 C445 194 495 198 524 214 L524 236 L405 236 Z" fill="#d96b52" />
              <path d="M405 298 C445 306 495 302 524 286 L524 264 L405 264 Z" fill="#d96b52" />
              {/* HP & LP Turbines */}
              {[548, 586].map((x) => (
                <g key={x}>
                  <rect x={x} y={204} width="22" height="36" rx="3" fill="#ea580c" />
                  <rect x={x} y={260} width="22" height="36" rx="3" fill="#ea580c" />
                </g>
              ))}
              {/* Concentric Main Shaft */}
              <rect x="182" y="238" width="460" height="24" rx="6" fill="#e2e8f0" />
              {/* Exhaust Plug Cone */}
              <path d="M622 212 L738 250 L622 288 Z" fill="#475569" />
              {/* Airflow Arrows */}
              <path d="M64 172 L152 172 M360 154 L475 154 M640 182 L730 182" stroke="#2563eb" strokeWidth="4" />
              <path d="M64 328 L152 328 M360 346 L475 346 M640 318 L730 318" stroke="#2563eb" strokeWidth="4" />
            </g>
          )}

          {/* HUMAN BRAIN — Bold-ink Sagittal & Cortical Cutaway */}
          {kind === 'brain' && (
            <g stroke="#141418" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
              {/* Brainstem */}
              <path d="M404 328 C394 378 408 426 420 462 L468 462 C464 416 474 370 482 332 Z" fill="#e7d6c5" />
              {/* Striated Cerebellum */}
              <path d="M474 318 C545 304 624 332 612 384 C598 428 518 424 468 388 Z" fill="#b87770" />
              <path d="M495 344 C535 338 575 344 598 358 M488 368 C532 364 574 370 595 382 M496 392 C532 390 564 394 580 402" fill="none" strokeWidth="3.2" />
              {/* Main Cerebral Cortex Silhouette */}
              <path d="M188 264 C168 184 235 94 362 82 C486 70 620 124 648 214 C668 278 624 328 552 322 C504 318 474 300 444 308 C392 322 336 336 276 322 C222 310 198 292 188 264 Z" fill="#e6a69b" />
              {/* Gyri & Sulci Cortical Folds */}
              <path d="M238 190 C272 162 320 176 348 148 C382 114 446 118 486 144 C530 172 586 168 612 208" fill="none" strokeWidth="4.2" />
              <path d="M214 248 C258 232 292 256 328 242 M512 198 C552 206 588 238 614 270 M360 100 C376 132 356 162 386 178 M478 96 C468 128 492 152 478 176" fill="none" strokeWidth="3.8" />
              {/* Cutaway Limbic Window */}
              <path d="M312 256 C332 196 420 174 502 208 C524 218 526 254 498 274 C446 310 356 308 312 256 Z" fill="#f6e9dc" />
              {/* Corpus Callosum Arch */}
              <path d="M332 250 C354 202 444 194 494 232 C470 236 392 228 352 260 Z" fill="#d96b52" />
              {/* Hippocampus + Thalamus */}
              <ellipse cx="428" cy="272" rx="44" ry="24" fill="#3b7396" />
              <path d="M460 286 C484 306 472 336 436 332" fill="none" stroke="#3b7396" strokeWidth="8" />
            </g>
          )}

          {/* CORTICAL NEURON & SYNAPSE — Bold-ink Cellular Diagram */}
          {kind === 'neurons' && (
            <g stroke="#141418" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
              {/* Dendritic Arbor */}
              <path d="M230 236 L142 154 M176 186 L120 198 M224 256 L112 258 M234 272 L148 344 M186 312 L134 302 M254 214 L244 128" fill="none" stroke="#3b7396" strokeWidth="6" />
              {/* Pyramidal Soma */}
              <path d="M214 252 C214 202 274 188 308 228 C332 256 306 304 256 302 C226 300 214 278 214 252 Z" fill="#efb29a" />
              {/* Nucleus */}
              <circle cx="262" cy="252" r="24" fill="#d96b52" />
              {/* Axon Fiber */}
              <path d="M312 252 L636 252" stroke="#3b7396" strokeWidth="8" />
              {/* Myelin Sheath Segments */}
              {[342, 416, 490, 564].map((x) => (
                <rect key={x} x={x} y="230" width="58" height="44" rx="18" fill="#f3cfa8" />
              ))}
              {/* Presynaptic Bouton */}
              <path d="M624 252 C636 218 676 214 686 252 C676 290 636 286 624 252 Z" fill="#d96b52" />
              {/* Synaptic Vesicles & Postsynaptic Spine */}
              {[696, 706, 702].map((x, i) => (
                <circle key={i} cx={x} cy={236 + i * 16} r="5" fill="#10b981" strokeWidth="2.5" />
              ))}
              <path d="M726 204 C758 220 758 284 726 300 L768 300 L768 204 Z" fill="#3b7396" />
            </g>
          )}

          {/* DNA DOUBLE HELIX — Bold-ink Molecular Diagram */}
          {kind === 'dna' && (
            <g stroke="#141418" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
                const y = 96 + i * 44;
                const phase = Math.sin(i * 0.85) * 98;
                const c1 = i % 2 === 0 ? '#d96b52' : '#10b981';
                const c2 = i % 2 === 0 ? '#3b7396' : '#eab308';
                return (
                  <g key={i}>
                    <line x1={400 - phase} y1={y} x2={400} y2={y} stroke={c1} strokeWidth="11" />
                    <line x1={400} y1={y} x2={400 + phase} y2={y} stroke={c2} strokeWidth="11" />
                    <line x1={400 - phase} y1={y} x2={400 + phase} y2={y} stroke="#141418" strokeWidth="2" strokeDasharray="4 6" />
                  </g>
                );
              })}
              <path d="M312 76 C496 150 304 235 488 310 C320 375 468 424 340 448" fill="none" stroke="#d96b52" strokeWidth="16" />
              <path d="M488 76 C304 150 496 235 312 310 C480 375 332 424 460 448" fill="none" stroke="#3b7396" strokeWidth="16" />
            </g>
          )}

          {/* MULTI-CORE CPU FLOORPLAN — Bold-ink Die Architecture */}
          {kind === 'cpu' && (
            <g stroke="#141418" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              {/* Green Organic Substrate */}
              <rect x="130" y="64" width="540" height="372" rx="22" fill="#2d6a4f" />
              {/* Silicon Die */}
              <rect x="182" y="100" width="436" height="260" rx="12" fill="#1e293b" />
              {/* 8 P-Cores */}
              {[0, 1, 2, 3].map((r) => (
                <g key={r}>
                  <rect x="200" y={116 + r * 58} width="80" height="46" rx="6" fill="#d96b52" />
                  <rect x="288" y={116 + r * 58} width="80" height="46" rx="6" fill="#d96b52" />
                </g>
              ))}
              {/* Shared L3 SRAM Ring Bus */}
              <rect x="382" y="116" width="60" height="220" rx="8" fill="#3b7396" />
              {/* 8 E-Cores */}
              {[0, 1, 2, 3].map((r) => (
                <g key={r}>
                  <rect x="456" y={116 + r * 58} width="68" height="46" rx="6" fill="#40916c" />
                  <rect x="532" y={116 + r * 58} width="68" height="46" rx="6" fill="#40916c" />
                </g>
              ))}
              {/* DDR5 / PCIe I/O Controller Bar */}
              <rect x="182" y="372" width="436" height="42" rx="8" fill="#eab308" />
            </g>
          )}

          {/* RPLIDAR A1M8 SLAM ROBOT — Top-Down Occupancy Scan */}
          {kind === 'slam_bot' && (
            <g stroke="#141418" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              {/* Room Perimeter */}
              <rect x="96" y="54" width="608" height="392" rx="14" fill="#e5e0d8" strokeWidth="6" />
              {/* Obstacle Pillar */}
              <rect x="560" y="294" width="84" height="84" rx="8" fill="#64748b" />
              {/* 360° LiDAR Scan Rays */}
              {Array.from({ length: 24 }, (_, i) => {
                const a = (i / 24) * Math.PI * 2;
                const rx = 400 + Math.cos(a) * 265;
                const ry = 250 + Math.sin(a) * 175;
                return <line key={i} x1="400" y1="250" x2={rx} y2={ry} stroke="#3b7396" strokeWidth="1.8" strokeDasharray="6 5" />;
              })}
              {/* Differential Drive Chassis */}
              <rect x="328" y="182" width="144" height="136" rx="20" fill="#2c313c" />
              <rect x="304" y="216" width="24" height="68" rx="6" fill="#475569" />
              <rect x="472" y="216" width="24" height="68" rx="6" fill="#475569" />
              {/* RPLIDAR Turret */}
              <circle cx="400" cy="250" r="38" fill="#d96b52" />
              <circle cx="400" cy="250" r="14" fill="#141418" />
            </g>
          )}

          {/* DYNAMIC CLOUD VISION 2D DIAGRAM (renders actual LLM/Vision steps — never hardcoded Input/Process/Output!) */}
          {isDynamicVisionDiagram && sketch?.steps && (
            <g strokeLinecap="round" strokeLinejoin="round">
              <defs>
                <marker id="visArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#141418" />
                </marker>
              </defs>
              {sketch.steps.map((st, idx) => {
                if (st.kind === 'arrow' || st.kind === 'line') {
                  const x1 = Number(st.x || 120);
                  const y1 = Number(st.y || 180);
                  const x2 = Number(st.x2 ?? x1 + 90);
                  const y2 = Number(st.y2 ?? y1);
                  return (
                    <line
                      key={st.id || `arr-${idx}`}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={st.color || '#141418'}
                      strokeWidth="3.2"
                      strokeDasharray={st.kind === 'line' ? '7 5' : undefined}
                      className="clicky-ink-draw"
                      style={{ animationDelay: `${Math.min(0.6, idx * 0.08)}s` }}
                      markerEnd={st.kind === 'arrow' ? 'url(#visArrow)' : undefined}
                    />
                  );
                }
                if (st.kind === 'text') {
                  return (
                    <text
                      key={st.id || `txt-${idx}`}
                      x={Number(st.x || 400)}
                      y={Number(st.y || 60)}
                      textAnchor="middle"
                      fill="#141418"
                      fontSize="14"
                      fontWeight="600"
                    >
                      {st.label || st.note || ''}
                    </text>
                  );
                }
                const x = Math.max(20, Math.min(600, Number(st.x ?? 60 + (idx % 3) * 240)));
                const y = Math.max(30, Math.min(370, Number(st.y ?? 90 + Math.floor(idx / 3) * 150)));
                const w = Math.max(115, Math.min(240, Number(st.w || 168)));
                const h = Math.max(58, Math.min(120, Number(st.h || 78)));
                const isSelected = selectedId === (st.id || `n-${idx}`);
                const accent = st.color || '#3b7396';
                return (
                  <g
                    key={st.id || `node-${idx}`}
                    onClick={() => {
                      setSelectedId(st.id || `n-${idx}`);
                      setActiveNote(`${st.label || 'Component'}: ${st.note || summary}`);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      rx={st.kind === 'ellipse' || st.kind === 'circle' ? h / 2 : 14}
                      fill={st.fill || accent}
                      fillOpacity={st.fill ? 0.92 : 0.9}
                      stroke={isSelected ? '#d96b52' : '#141418'}
                      strokeWidth={isSelected ? 4 : 2.8}
                      className="clicky-ink-draw"
                      style={{ animationDelay: `${Math.min(0.6, idx * 0.08)}s` }}
                    />
                    <text
                      x={x + w / 2}
                      y={y + (st.note ? h / 2 - 6 : h / 2 + 4)}
                      textAnchor="middle"
                      fill="#141418"
                      fontSize="13"
                      fontWeight="700"
                    >
                      {(st.label || 'Stage').slice(0, 26)}
                    </text>
                    {st.note && (
                      <text
                        x={x + w / 2}
                        y={y + h / 2 + 14}
                        textAnchor="middle"
                        fill="#1f2937"
                        fontSize="10"
                        fontWeight="500"
                      >
                        {st.note.slice(0, 32)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* GENERIC FALLBACK DIAGRAM (only if no steps were returned at all) */}
          {kind === 'generic' && !isDynamicVisionDiagram && (
            <g stroke="#141418" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="74" y="185" width="176" height="110" rx="14" fill="#3b7396" />
              <path d="M258 240 L312 240" strokeWidth="4.5" />
              <ellipse cx="405" cy="240" rx="88" ry="62" fill="#d96b52" />
              <path d="M500 240 L554 240" strokeWidth="4.5" />
              <rect x="562" y="185" width="176" height="110" rx="14" fill="#40916c" />
              <text x="162" y="245" textAnchor="middle" fill="#fff" stroke="none" fontSize="15" fontWeight="600">Input</text>
              <text x="405" y="245" textAnchor="middle" fill="#fff" stroke="none" fontSize="15" fontWeight="600">Core Process</text>
              <text x="650" y="245" textAnchor="middle" fill="#fff" stroke="none" fontSize="15" fontWeight="600">Output</text>
            </g>
          )}

          {/* Interactive Numbered Callout Pins */}
          {callouts.map((c, idx) => {
            const active = selectedId === c.id;
            return (
              <g
                key={c.id}
                onClick={() => {
                  setSelectedId(c.id);
                  setActiveNote(`${c.label}: ${c.note}`);
                }}
                style={{ cursor: 'pointer' }}
              >
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={active ? 16 : 13}
                  fill={active ? '#141418' : c.color}
                  stroke="#f6f3ee"
                  strokeWidth="3"
                />
                <text
                  x={c.x}
                  y={c.y + 4.5}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="Geist Mono, monospace"
                >
                  {idx + 1}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive Legend & Description Strip */}
      <div className="p-3 border-t border-white/[0.07] bg-[#141419] space-y-2">
        {callouts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {callouts.map((c, i) => (
              <button
                key={c.id}
                onClick={() => {
                  setSelectedId(c.id);
                  setActiveNote(`${c.label}: ${c.note}`);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] transition ${
                  selectedId === c.id
                    ? 'bg-white/[0.1] border-[#d96b52] text-[#ededef] font-medium'
                    : 'bg-white/[0.03] border-white/[0.07] text-[#a1a1aa] hover:text-white'
                }`}
              >
                <span className="font-mono text-[10px] text-[#d96b52]">{i + 1}</span>
                <span>{c.label}</span>
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-[#d4d4dc] leading-relaxed">{activeNote}</p>
      </div>
    </div>
  );
};
