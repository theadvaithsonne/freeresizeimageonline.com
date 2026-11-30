import { describe, expect, it } from 'vitest';
import { centeredCrop, mirrorCrop, moveCrop, orientedSize, resizeCrop, turnCrop, wholeCrop, type CropHandle, type CropRect } from '../src/engine/crop';

const inside = (r: CropRect, w: number, h: number) => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= w + 1e-6 && r.y + r.h <= h + 1e-6 && r.w > 0 && r.h > 0;

describe('crop arithmetic', () => {
  it('swaps width and height for quarter turns', () => {
    expect(orientedSize(400, 300, 0)).toEqual({ width: 400, height: 300 });
    expect(orientedSize(400, 300, 90)).toEqual({ width: 300, height: 400 });
    expect(orientedSize(400, 300, 180)).toEqual({ width: 400, height: 300 });
  });

  it('centres the largest rectangle of a shape', () => {
    expect(centeredCrop(400, 300)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(centeredCrop(400, 300, 1)).toEqual({ x: 50, y: 0, w: 300, h: 300 });
    expect(centeredCrop(300, 400, 16 / 9)).toEqual({ x: 0, y: (400 - 300 / (16 / 9)) / 2, w: 300, h: 300 / (16 / 9) });
  });

  it('moves without leaving the picture', () => {
    const r = { x: 10, y: 10, w: 100, h: 100 };
    expect(moveCrop(r, -50, 500, 400, 300)).toEqual({ x: 0, y: 200, w: 100, h: 100 });
  });

  it('resizes freely, never inside out and never outside', () => {
    const r = { x: 100, y: 100, w: 100, h: 100 };
    expect(resizeCrop(r, 'se', 50, 20, 400, 300)).toEqual({ x: 100, y: 100, w: 150, h: 120 });
    expect(resizeCrop(r, 'nw', 1000, 1000, 400, 300)).toEqual({ x: 192, y: 192, w: 8, h: 8 });
    expect(resizeCrop(r, 'e', 1000, 0, 400, 300)).toEqual({ x: 100, y: 100, w: 300, h: 100 });
  });

  it('keeps a locked shape for every handle, inside the picture', () => {
    const handles: CropHandle[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    const start = centeredCrop(400, 300, 4 / 5);
    for (const handle of handles) {
      for (const [dx, dy] of [[30, 30], [-30, -30], [900, 900], [-900, -900], [0, 40], [40, 0]] as const) {
        const out = resizeCrop(start, handle, dx, dy, 400, 300, 4 / 5);
        expect(out.w / out.h, `${handle} ${dx},${dy}`).toBeCloseTo(4 / 5, 5);
        expect(inside(out, 400, 300), `${handle} ${dx},${dy} ${JSON.stringify(out)}`).toBe(true);
      }
    }
  });

  it('keeps the opposite corner in place with a locked shape', () => {
    const r = { x: 100, y: 50, w: 100, h: 100 };
    const out = resizeCrop(r, 'se', 40, 10, 400, 300, 1);
    expect([out.x, out.y]).toEqual([100, 50]);
    expect(out.w).toBe(140);
  });

  it('follows the picture through four quarter turns and two mirrors', () => {
    let r: CropRect = { x: 10, y: 20, w: 50, h: 30 };
    let w = 400;
    let h = 300;
    for (let i = 0; i < 4; i++) {
      r = turnCrop(r, w, h, 1);
      [w, h] = [h, w];
      expect(inside(r, w, h)).toBe(true);
    }
    expect(r).toEqual({ x: 10, y: 20, w: 50, h: 30 });
    expect(mirrorCrop(mirrorCrop(r, 400), 400)).toEqual(r);
    expect(turnCrop(turnCrop(r, 400, 300, 1), 300, 400, -1)).toEqual(r);
  });

  it('puts the top left corner of the original at the top right after a clockwise turn', () => {
    expect(turnCrop({ x: 0, y: 0, w: 10, h: 20 }, 400, 300, 1)).toEqual({ x: 280, y: 0, w: 20, h: 10 });
  });

  it('rounds to whole pixels inside the picture', () => {
    expect(wholeCrop({ x: 10.4, y: -3, w: 999.9, h: 0.1 }, 400, 300)).toEqual({ x: 10, y: 0, w: 390, h: 1 });
  });
});
