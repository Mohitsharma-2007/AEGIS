/**
 * Coordinate maths for the drawing overlay.
 *
 * The overlay has three different pixel spaces and they must not be confused:
 *
 *  1. CSS pixels   — what `clientX`/`clientY` and `window.innerWidth` use.
 *                    Every stroke point and region box is stored in this space.
 *  2. Device pixels — what a canvas backing store is measured in. On Windows at
 *                    125%/150% display scaling this is CSS × devicePixelRatio.
 *  3. Image pixels  — what a screen capture is measured in, which is device
 *                    resolution, i.e. larger than the CSS viewport.
 *
 * The bug this module fixes: the overlay sized its canvases with
 * `canvas.width = window.innerWidth`, which is CSS pixels. At 150% scaling the
 * browser therefore stretched a 1× bitmap over 1.5× the device pixels, so the
 * strokes rendered soft and their ink no longer matched the cursor precisely.
 * Sizing the backing store in device pixels and applying a matching transform
 * keeps the drawing crisp and keeps stroke coordinates in one space.
 */

/** Windows ships 100–300% scaling; beyond 3× a 4K overlay costs more than it buys. */
export const MAX_DPR = 3;

/** A DPR of 0/NaN/undefined would collapse the canvas, so fall back to 1. */
export function clampDpr(dpr: number | undefined | null): number {
  if (typeof dpr !== 'number' || !Number.isFinite(dpr) || dpr <= 0) return 1;
  return Math.min(MAX_DPR, Math.max(1, dpr));
}

export interface CanvasSurface {
  /** Backing-store size in device pixels. */
  width: number;
  height: number;
  /** The DPR actually used, after clamping. */
  dpr: number;
  /** The logical size in CSS pixels, which the element keeps in its style. */
  cssWidth: number;
  cssHeight: number;
}

/**
 * Backing-store size for a canvas that fills `cssWidth × cssHeight` CSS pixels.
 * Rounding is done once here so width/height never disagree with the transform.
 */
export function canvasSurface(
  cssWidth: number,
  cssHeight: number,
  dpr: number | undefined | null,
): CanvasSurface {
  const d = clampDpr(dpr);
  const w = Math.max(0, Math.round(cssWidth));
  const h = Math.max(0, Math.round(cssHeight));
  return {
    width: Math.round(w * d),
    height: Math.round(h * d),
    dpr: d,
    cssWidth: w,
    cssHeight: h,
  };
}

/**
 * Point a 2D context at CSS-pixel coordinates. Call this after every resize,
 * because assigning width/height resets the context transform.
 */
export function applyDprTransform(
  ctx: { setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => void },
  dpr: number | undefined | null,
): number {
  const d = clampDpr(dpr);
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return d;
}

/** Viewport-relative CSS point from a raw pointer event and the canvas rect. */
export function toCssPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number },
): { x: number; y: number } {
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/** CSS pixels → device pixels. */
export function cssToDevice(x: number, y: number, dpr: number | undefined | null) {
  const d = clampDpr(dpr);
  return { x: x * d, y: y * d };
}

/** Device pixels → CSS pixels. Round-trips with cssToDevice. */
export function deviceToCss(x: number, y: number, dpr: number | undefined | null) {
  const d = clampDpr(dpr);
  return { x: x / d, y: y / d };
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Map a region chosen in CSS pixels onto a screen capture measured in image
 * pixels. The capture is usually larger than the viewport by the DPR factor, so
 * this is the step that decides whether the model is shown the area the user
 * actually highlighted.
 */
export function cropBoxToImage(
  box: { x: number; y: number; w: number; h: number },
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number,
  imageHeight: number,
  minSize = 32,
): CropRect {
  const vw = Math.max(1, viewportWidth);
  const vh = Math.max(1, viewportHeight);
  const sx = Math.max(0, Math.round((box.x / vw) * imageWidth));
  const sy = Math.max(0, Math.round((box.y / vh) * imageHeight));
  const sw = Math.max(
    minSize,
    Math.min(imageWidth - sx, Math.round((box.w / vw) * imageWidth)),
  );
  const sh = Math.max(
    minSize,
    Math.min(imageHeight - sy, Math.round((box.h / vh) * imageHeight)),
  );
  return { sx, sy, sw, sh };
}
