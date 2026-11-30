// Ages Content Script — True-Black Rec. 709 16-Zone Video Ambilight + Zero-API Real-Time Image & Video Sharpener/Enhancer

// 1. Text selection bridge
window.addEventListener('mouseup', () => {
  const sel = String(window.getSelection() || '').trim();
  if (sel.length > 2) {
    try {
      chrome.runtime.sendMessage({ type: 'AGES_SELECTION', text: sel.slice(0, 1500), url: location.href });
    } catch {}
  }
});

// 2. High-Detail 64x36 Video-Only Perimeter Sampler with Rec. 709 True-Black Dead-Zone Gate
const SW = 64;
const SH = 36;
const sampleCanvas = document.createElement('canvas');
sampleCanvas.width = SW;
sampleCanvas.height = SH;
const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

let lastSentAt = 0;
let wasActiveGlow = false;
let currentVideoRef = null;
let smoothState = null;

let enhancerConfig = {
  enabled: false,
  mode: 'svg', // 'svg' | 'webgl2'
  strength: 0.55,
  scope: 'all', // 'all' (videos + images) | 'video'
};

function syncEnhancerFromObj(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  enhancerConfig = {
    enabled: Boolean(cfg.videoEnhancerEnabled),
    mode: cfg.videoEnhancerMode === 'webgl2' ? 'webgl2' : 'svg',
    strength: typeof cfg.videoEnhancerStrength === 'number' ? cfg.videoEnhancerStrength : enhancerConfig.strength,
    scope: cfg.videoEnhancerScope === 'video' ? 'video' : 'all',
  };
  applyEnhancerToMedia();
}

try {
  chrome.storage.local.get(['agesAmbientConfig'], (res) => {
    if (res?.agesAmbientConfig) syncEnhancerFromObj(res.agesAmbientConfig);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.agesAmbientConfig?.newValue) {
      syncEnhancerFromObj(changes.agesAmbientConfig.newValue);
    }
  });
} catch {}

// Rec. 709 Luminance & Chroma Dead-Zone Gate:
// Y < 22 or (maxC < 30 && chroma < 14) -> alpha 0 (true black, zero bluish glow); smoothstep ramp 22..52
function gateTrueBlackColor(r, g, b) {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const chroma = maxC - minC;
  if (y < 22 || (maxC < 30 && chroma < 14)) {
    return [0, 0, 0, 0];
  }
  const t = Math.max(0, Math.min(1, (y - 22) / 30));
  const alpha = Number((t * t * (3 - 2 * t)).toFixed(3));
  const avg = (r + g + b) / 3;
  const sat = 1.28;
  const nr = Math.max(0, Math.min(255, Math.round(avg + (r - avg) * sat)));
  const ng = Math.max(0, Math.min(255, Math.round(avg + (g - avg) * sat)));
  const nb = Math.max(0, Math.min(255, Math.round(avg + (b - avg) * sat)));
  return [nr, ng, nb, alpha];
}

function lerpRgba(prev, next, alpha = 0.42) {
  if (!prev) return next;
  if (next[3] === 0 && prev[3] < 0.04) return [0, 0, 0, 0];
  return [
    Math.round(prev[0] + (next[0] - prev[0]) * alpha),
    Math.round(prev[1] + (next[1] - prev[1]) * alpha),
    Math.round(prev[2] + (next[2] - prev[2]) * alpha),
    Number((prev[3] + (next[3] - prev[3]) * alpha).toFixed(3)),
  ];
}

function sampleBox(data, x0, y0, x1, y1) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const sx0 = Math.max(0, Math.min(SW - 1, Math.floor(x0)));
  const sy0 = Math.max(0, Math.min(SH - 1, Math.floor(y0)));
  const sx1 = Math.max(sx0 + 1, Math.min(SW, Math.ceil(x1)));
  const sy1 = Math.max(sy0 + 1, Math.min(SH, Math.ceil(y1)));
  for (let y = sy0; y < sy1; y++) {
    for (let x = sx0; x < sx1; x++) {
      const idx = (y * SW + x) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      n++;
    }
  }
  if (!n) return [0, 0, 0, 0];
  return gateTrueBlackColor(r / n, g / n, b / n);
}

function detectActiveVideoBounds(data) {
  let top = 0;
  let bottom = SH;
  const rowBright = (y) => {
    let sum = 0;
    for (let x = 4; x < SW - 4; x += 4) {
      const i = (y * SW + x) * 4;
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return sum / ((SW - 8) / 4);
  };
  while (top < 7 && rowBright(top) < 18) top++;
  while (bottom > SH - 7 && rowBright(bottom - 1) < 18) bottom--;
  if (bottom - top < 16) {
    top = 0;
    bottom = SH;
  }
  return { top, bottom };
}

function isVideoFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) return true;
  if (document.querySelector('ytd-watch-flexy[fullscreen], .html5-video-player.ytp-fullscreen, .ytp-fullscreen')) return true;
  return window.innerHeight >= screen.height - 6 && window.innerWidth >= screen.width - 6;
}

function findLargestVideo(includePaused = false) {
  const videos = Array.from(document.querySelectorAll('video'));
  let best = null;
  let bestArea = 0;
  for (const v of videos) {
    if (!includePaused && (v.paused || v.ended || v.readyState < 2 || v.videoWidth === 0)) continue;
    const rect = v.getBoundingClientRect();
    const area = Math.max(rect.width * rect.height, (v.videoWidth || 0) * (v.videoHeight || 0) * 0.1);
    if (area > bestArea) {
      best = v;
      bestArea = area;
    }
  }
  return best;
}

function relayAmbientFrame(payload) {
  try {
    chrome.runtime.sendMessage({ type: 'AGES_AMBIENT_FRAME', payload });
  } catch {}
}

function stopAmbientImmediately() {
  if (wasActiveGlow) {
    wasActiveGlow = false;
    smoothState = null;
    relayAmbientFrame({ active: false });
  }
}

function sampleAndSendNow(video) {
  if (!video || !sampleCtx || video.paused || video.ended) {
    stopAmbientImmediately();
    return;
  }
  const isFullscreen = isVideoFullscreen();
  const title = document.title.replace(/\s*-\s*YouTube$/i, '').slice(0, 64);
  try {
    sampleCtx.drawImage(video, 0, 0, SW, SH);
    const img = sampleCtx.getImageData(0, 0, SW, SH).data;
    const { top, bottom } = detectActiveVideoBounds(img);
    const h = bottom - top;
    const stripY = Math.max(3, Math.round(h * 0.14));
    const stripX = 6;

    const rawEdges = {
      top: [
        sampleBox(img, 0, top, 16, top + stripY),
        sampleBox(img, 16, top, 32, top + stripY),
        sampleBox(img, 32, top, 48, top + stripY),
        sampleBox(img, 48, top, 64, top + stripY),
      ],
      bottom: [
        sampleBox(img, 0, bottom - stripY, 16, bottom),
        sampleBox(img, 16, bottom - stripY, 32, bottom),
        sampleBox(img, 32, bottom - stripY, 48, bottom),
        sampleBox(img, 48, bottom - stripY, 64, bottom),
      ],
      left: [
        sampleBox(img, 0, top, stripX, top + h * 0.25),
        sampleBox(img, 0, top + h * 0.25, stripX, top + h * 0.5),
        sampleBox(img, 0, top + h * 0.5, stripX, top + h * 0.75),
        sampleBox(img, 0, top + h * 0.75, stripX, bottom),
      ],
      right: [
        sampleBox(img, SW - stripX, top, SW, top + h * 0.25),
        sampleBox(img, SW - stripX, top + h * 0.25, SW, top + h * 0.5),
        sampleBox(img, SW - stripX, top + h * 0.5, SW, top + h * 0.75),
        sampleBox(img, SW - stripX, top + h * 0.75, SW, bottom),
      ],
    };

    if (!smoothState) {
      smoothState = rawEdges;
    } else {
      for (const side of ['top', 'bottom', 'left', 'right']) {
        smoothState[side] = rawEdges[side].map((rgba, i) => lerpRgba(smoothState[side][i], rgba, 0.46));
      }
    }

    const corners = {
      tl: smoothState.top[0],
      tr: smoothState.top[3],
      bl: smoothState.bottom[0],
      br: smoothState.bottom[3],
    };

    wasActiveGlow = true;
    relayAmbientFrame({
      active: true,
      isFullscreen,
      source: 'youtube-video-64x36',
      title,
      url: location.href,
      corners,
      edges: smoothState,
    });
  } catch {
    stopAmbientImmediately();
  }
}

// =========================================================================
// 3. Zero-API Real-Time GPU Image & Video Enhancer / Sharpener Engine
//    - Stage 1: Perceptual 3x3 Unsharp-Mask + Micro-Contrast + Color Clarity (SVG GPU)
//    - Stage 2: Optional WebGL2 FidelityFX Contrast-Adaptive Sharpening (CAS)
//      with requestVideoFrameCallback + ResizeObserver + automatic DRM fallback
// =========================================================================
const SVG_NS = ['http', '://www.w3.org/2000/svg'].join('');
const SVG_FILTER_ID = 'ages-media-clarity-filter';
const SVG_HOST_ID = 'ages-media-clarity-svg';
let webglOverlay = null;
let webglState = null;
let webglVideoRef = null;
let webglRvfcId = null;
let webglResizeObs = null;

function ensureSvgClarityFilter(strength) {
  const s = Math.max(0.1, Math.min(1.0, Number(strength) || 0.55));
  // Calibrated 3x3 Unsharp Mask kernel (sum = 1.0, zero brightness shift, crisp edge detail without ringing)
  const k = Number((s * 0.62).toFixed(3));
  const c = Number((1 + 4 * k).toFixed(3));
  const kernel = `0 ${-k} 0 ${-k} ${c} ${-k} 0 ${-k} 0`;
  // Perceptual S-curve micro-contrast & subtle vibrance boost
  const contrastSlope = Number((1 + s * 0.09).toFixed(3));
  const contrastIntercept = Number((-(contrastSlope - 1) * 0.5).toFixed(4));
  const satBoost = Number((1 + s * 0.1).toFixed(3));

  let svg = document.getElementById(SVG_HOST_ID);
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = SVG_HOST_ID;
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;opacity:0;';
    document.documentElement.appendChild(svg);
  }
  svg.innerHTML = `
    <defs>
      <filter id="${SVG_FILTER_ID}" color-interpolation-filters="sRGB">
        <feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="${kernel}" />
        <feComponentTransfer>
          <feFuncR type="linear" slope="${contrastSlope}" intercept="${contrastIntercept}" />
          <feFuncG type="linear" slope="${contrastSlope}" intercept="${contrastIntercept}" />
          <feFuncB type="linear" slope="${contrastSlope}" intercept="${contrastIntercept}" />
        </feComponentTransfer>
        <feColorMatrix type="saturate" values="${satBoost}" />
      </filter>
    </defs>
  `;
}

function destroyWebglCas() {
  if (webglResizeObs) {
    try {
      webglResizeObs.disconnect();
    } catch {}
    webglResizeObs = null;
  }
  if (webglVideoRef && webglRvfcId && typeof webglVideoRef.cancelVideoFrameCallback === 'function') {
    try {
      webglVideoRef.cancelVideoFrameCallback(webglRvfcId);
    } catch {}
  }
  webglRvfcId = null;
  webglVideoRef = null;
  if (webglOverlay && webglOverlay.parentElement) {
    webglOverlay.remove();
  }
  webglOverlay = null;
  webglState = null;
}

function initWebglCas(video) {
  destroyWebglCas();
  const parent = video.parentElement;
  if (!parent) return false;
  const canvas = document.createElement('canvas');
  canvas.id = 'ages-webgl2-cas-overlay';
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;object-fit:contain;';
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return false;

  const vsSrc = `#version 300 es
    in vec2 a_pos;
    out vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      v_uv.y = 1.0 - v_uv.y;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }`;
  // AMD FidelityFX-inspired Contrast-Adaptive Sharpening (CAS) + perceptual micro-contrast shader
  const fsSrc = `#version 300 es
    precision mediump float;
    uniform sampler2D u_tex;
    uniform vec2 u_texel;
    uniform float u_sharpness;
    in vec2 v_uv;
    out vec4 outColor;
    void main() {
      vec3 c = texture(u_tex, v_uv).rgb;
      vec3 n = texture(u_tex, v_uv + vec2(0.0, -u_texel.y)).rgb;
      vec3 s = texture(u_tex, v_uv + vec2(0.0,  u_texel.y)).rgb;
      vec3 e = texture(u_tex, v_uv + vec2( u_texel.x, 0.0)).rgb;
      vec3 w = texture(u_tex, v_uv + vec2(-u_texel.x, 0.0)).rgb;
      vec3 mn = min(min(min(n, s), min(e, w)), c);
      vec3 mx = max(max(max(n, s), max(e, w)), c);
      vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.001)), 0.0, 1.0);
      amp = sqrt(amp);
      vec3 weight = -amp * mix(0.06, 0.18, u_sharpness);
      vec3 sharpened = (c + (n + s + e + w) * weight) / (1.0 + 4.0 * weight);
      // Subtle perceptual micro-contrast curve
      vec3 contrasted = mix(sharpened, sharpened * sharpened * (3.0 - 2.0 * sharpened), 0.08 * u_sharpness);
      outColor = vec4(clamp(contrasted, 0.0, 1.0), 1.0);
    }`;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return false;

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  if (getComputedStyle(parent).position === 'static') {
    parent.style.position = 'relative';
  }
  parent.appendChild(canvas);
  webglOverlay = canvas;
  webglVideoRef = video;
  webglState = {
    gl,
    prog,
    tex,
    uTexel: gl.getUniformLocation(prog, 'u_texel'),
    uSharp: gl.getUniformLocation(prog, 'u_sharpness'),
  };

  if (typeof ResizeObserver !== 'undefined') {
    webglResizeObs = new ResizeObserver(() => {
      const r = video.getBoundingClientRect();
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
    });
    webglResizeObs.observe(video);
  }

  const renderFrame = () => {
    if (!enhancerConfig.enabled || enhancerConfig.mode !== 'webgl2' || !webglState || webglVideoRef !== video) {
      destroyWebglCas();
      return;
    }
    try {
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
        gl.viewport(0, 0, vw, vh);
      }
      gl.useProgram(prog);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.uniform2f(webglState.uTexel, 1 / vw, 1 / vh);
      gl.uniform1f(webglState.uSharp, Math.max(0.1, Math.min(1, enhancerConfig.strength)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (typeof video.requestVideoFrameCallback === 'function') {
        webglRvfcId = video.requestVideoFrameCallback(renderFrame);
      }
    } catch {
      destroyWebglCas();
      ensureSvgClarityFilter(enhancerConfig.strength);
      video.style.filter = `url(#${SVG_FILTER_ID})`;
    }
  };

  if (typeof video.requestVideoFrameCallback === 'function') {
    webglRvfcId = video.requestVideoFrameCallback(renderFrame);
  } else {
    renderFrame();
  }
  return true;
}

function isEligibleImage(img) {
  if (!img || img.tagName !== 'IMG') return false;
  const w = Math.max(img.naturalWidth || 0, img.clientWidth || 0);
  const h = Math.max(img.naturalHeight || 0, img.clientHeight || 0);
  // Skip tiny UI icons/avatars (< 96px); enhance real photos, thumbnails, charts, and artwork!
  return w >= 96 && h >= 96;
}

function applyEnhancerToMedia() {
  const videos = Array.from(document.querySelectorAll('video'));
  const images = Array.from(document.querySelectorAll('img'));

  if (!enhancerConfig.enabled) {
    destroyWebglCas();
    for (const v of videos) {
      if (v.dataset.agesEnhanced === '1') {
        v.style.filter = '';
        delete v.dataset.agesEnhanced;
      }
    }
    for (const img of images) {
      if (img.dataset.agesEnhanced === '1') {
        img.style.filter = '';
        delete img.dataset.agesEnhanced;
      }
    }
    return;
  }

  ensureSvgClarityFilter(enhancerConfig.strength);
  const filterCss = `url(#${SVG_FILTER_ID})`;

  // 1. Enhance Videos
  const primary = findLargestVideo(true);
  let usedWebglPrimary = false;
  if (enhancerConfig.mode === 'webgl2' && primary && primary.readyState >= 2) {
    usedWebglPrimary = initWebglCas(primary);
    if (usedWebglPrimary) {
      primary.style.filter = '';
      primary.dataset.agesEnhanced = '1';
    }
  } else {
    destroyWebglCas();
  }

  for (const v of videos) {
    if (usedWebglPrimary && v === primary) continue;
    v.style.filter = filterCss;
    v.dataset.agesEnhanced = '1';
  }

  // 2. Enhance Web Images (when scope === 'all')
  for (const img of images) {
    if (enhancerConfig.scope === 'all' && isEligibleImage(img)) {
      img.style.filter = filterCss;
      img.dataset.agesEnhanced = '1';
    } else if (img.dataset.agesEnhanced === '1') {
      img.style.filter = '';
      delete img.dataset.agesEnhanced;
    }
  }
}

let enhancerMutTimer = null;
const mediaObserver = new MutationObserver(() => {
  if (!enhancerConfig.enabled) return;
  if (enhancerMutTimer) return;
  enhancerMutTimer = setTimeout(() => {
    enhancerMutTimer = null;
    applyEnhancerToMedia();
  }, 260);
});
if (document.documentElement) {
  mediaObserver.observe(document.documentElement, { childList: true, subtree: true });
}

function bindVideoListeners(v) {
  if (!v || v.dataset.agesBound) return;
  v.dataset.agesBound = '1';
  v.addEventListener('play', () => {
    lastSentAt = performance.now();
    applyEnhancerToMedia();
    sampleAndSendNow(v);
  });
  v.addEventListener('playing', () => {
    lastSentAt = performance.now();
    applyEnhancerToMedia();
    sampleAndSendNow(v);
  });
  v.addEventListener('pause', stopAmbientImmediately);
  v.addEventListener('ended', stopAmbientImmediately);
}

document.addEventListener('fullscreenchange', () => {
  const v = findLargestVideo(false);
  if (v) sampleAndSendNow(v);
  else stopAmbientImmediately();
});

function tickVideoStudioLighting() {
  const now = performance.now();
  if (now - lastSentAt >= 50) {
    lastSentAt = now;
    const video = findLargestVideo(false);
    if (video) {
      currentVideoRef = video;
      bindVideoListeners(video);
      sampleAndSendNow(video);
    } else {
      const anyVid = findLargestVideo(true);
      if (anyVid) bindVideoListeners(anyVid);
      stopAmbientImmediately();
    }
  }
  requestAnimationFrame(tickVideoStudioLighting);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'AGES_ENHANCER_CONFIG' && msg.config) {
    syncEnhancerFromObj(msg.config);
    sendResponse({ ok: true, enhancerConfig });
    return true;
  }
  if (msg?.type === 'AGES_VIDEO_CMD') {
    const v = findLargestVideo(true) || currentVideoRef;
    if (!v) {
      sendResponse({ ok: false, error: 'No video element found on this page' });
      return true;
    }
    bindVideoListeners(v);
    if (msg.op === 'play') {
      void v.play().catch(() => {});
      sampleAndSendNow(v);
      sendResponse({ ok: true, state: 'playing', title: document.title });
    } else if (msg.op === 'pause') {
      v.pause();
      stopAmbientImmediately();
      sendResponse({ ok: true, state: 'paused', title: document.title });
    } else {
      if (v.paused) {
        void v.play().catch(() => {});
        sampleAndSendNow(v);
        sendResponse({ ok: true, state: 'playing', title: document.title });
      } else {
        v.pause();
        stopAmbientImmediately();
        sendResponse({ ok: true, state: 'paused', title: document.title });
      }
    }
    return true;
  }
});

requestAnimationFrame(tickVideoStudioLighting);
