import { describe, expect, it } from 'vitest';
import {
  applyDprTransform,
  canvasSurface,
  clampDpr,
  cropBoxToImage,
  cssToDevice,
  deviceToCss,
  toCssPoint,
} from '../src/overlay/drawingCoords.js';

/**
 * These assertions are the proof that a stroke drawn at a given CSS position
 * lands on the intended screen pixel at 100%, 125% and 150% Windows scaling.
 * They are pure maths, so they run without a browser.
 */
const SCALES = [
  { label: '100%', dpr: 1 },
  { label: '125%', dpr: 1.25 },
  { label: '150%', dpr: 1.5 },
];

describe('drawing coordinates under Windows display scaling', () => {
  for (const { label, dpr } of SCALES) {
    describe(`at ${label} scaling`, () => {
      it('sizes the backing store in device pixels but keeps CSS size in the style', () => {
        const surface = canvasSurface(1920, 1080, dpr);
        expect(surface.dpr).toBe(dpr);
        expect(surface.cssWidth).toBe(1920);
        expect(surface.cssHeight).toBe(1080);
        expect(surface.width).toBe(Math.round(1920 * dpr));
        expect(surface.height).toBe(Math.round(1080 * dpr));
      });

      it('maps a cursor position to the same screen pixel the user sees', () => {
        // The canvas fills the viewport, so its rect starts at the origin.
        const point = toCssPoint(640, 360, { left: 0, top: 0 });
        expect(point).toEqual({ x: 640, y: 360 });

        // With the DPR transform applied, CSS (640,360) is drawn at the device
        // pixel the compositor actually lights up.
        const device = cssToDevice(point.x, point.y, dpr);
        expect(device.x).toBeCloseTo(640 * dpr, 9);
        expect(device.y).toBeCloseTo(360 * dpr, 9);

        // And it converts back to exactly where the stroke was recorded.
        const back = deviceToCss(device.x, device.y, dpr);
        expect(back.x).toBeCloseTo(640, 9);
        expect(back.y).toBeCloseTo(360, 9);
      });

      it('subtracts a non-zero canvas origin (inset or offset window)', () => {
        const point = toCssPoint(500, 400, { left: 120, top: 80 });
        expect(point).toEqual({ x: 380, y: 320 });
        const device = cssToDevice(point.x, point.y, dpr);
        expect(device.x).toBeCloseTo(380 * dpr, 9);
        expect(device.y).toBeCloseTo(320 * dpr, 9);
      });

      it('applies a transform matching the backing-store scale', () => {
        const calls: number[][] = [];
        const ctx = {
          setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
            calls.push([a, b, c, d, e, f]);
          },
        };
        const used = applyDprTransform(ctx, dpr);
        expect(used).toBe(dpr);
        expect(calls).toEqual([[dpr, 0, 0, dpr, 0, 0]]);
      });

      it('crops the highlighted region out of a capture taken at device resolution', () => {
        const viewport = { width: 1600, height: 900 };
        const image = { width: 1600 * dpr, height: 900 * dpr };
        const box = { x: 100, y: 100, w: 200, h: 100 };

        const crop = cropBoxToImage(box, viewport.width, viewport.height, image.width, image.height);

        // The crop must cover exactly the highlighted CSS area, scaled up.
        expect(crop.sx).toBe(Math.round(100 * dpr));
        expect(crop.sy).toBe(Math.round(100 * dpr));
        expect(crop.sw).toBe(Math.round(200 * dpr));
        expect(crop.sh).toBe(Math.round(100 * dpr));

        // And it must stay inside the image.
        expect(crop.sx + crop.sw).toBeLessThanOrEqual(image.width);
        expect(crop.sy + crop.sh).toBeLessThanOrEqual(image.height);
      });
    });
  }

  it('regression: the old CSS-pixel backing store under-covered the display at 150%', () => {
    const cssWidth = 1920;
    // What the overlay used to do: c.width = window.innerWidth.
    const oldBackingWidth = cssWidth;
    const correct = canvasSurface(cssWidth, 1080, 1.5);
    expect(correct.width).toBe(2880);
    expect(correct.width / oldBackingWidth).toBeCloseTo(1.5, 9);
    // The visible symptom: a 1 device-pixel line was stretched over 1.5 pixels.
    expect(oldBackingWidth).toBeLessThan(correct.width);
  });

  it('clamps nonsense DPR instead of collapsing the canvas', () => {
    expect(clampDpr(0)).toBe(1);
    expect(clampDpr(Number.NaN)).toBe(1);
    expect(clampDpr(undefined)).toBe(1);
    expect(clampDpr(0.5)).toBe(1);
    expect(clampDpr(6)).toBe(3);
    expect(canvasSurface(100, 100, 0).width).toBe(100);
  });
});
