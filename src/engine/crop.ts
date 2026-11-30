/**
 * The arithmetic of the crop and rotate editor. Rectangles are in pixels of the picture AS SHOWN (after rotating and flipping),
 * measured from its top left corner. No DOM here, so it can be tested.
 */

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export type Quarter = 0 | 90 | 180 | 270;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Width and height of a picture turned by `rotation` degrees. */
export function orientedSize(width: number, height: number, rotation: Quarter): { width: number; height: number } {
  return rotation % 180 === 0 ? { width, height } : { width: height, height: width };
}

/** The largest rectangle of the shape `aspect` (width / height) in the middle of the picture; the whole picture without one. */
export function centeredCrop(width: number, height: number, aspect?: number): CropRect {
  if (!aspect) return { x: 0, y: 0, w: width, h: height };
  let w = width;
  let h = w / aspect;
  if (h > height) {
    h = height;
    w = h * aspect;
  }
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** The rectangle dragged by (dx, dy), kept inside the picture. */
export function moveCrop(rect: CropRect, dx: number, dy: number, width: number, height: number): CropRect {
  return { x: clamp(rect.x + dx, 0, width - rect.w), y: clamp(rect.y + dy, 0, height - rect.h), w: rect.w, h: rect.h };
}

/**
 * The rectangle with one edge or corner dragged by (dx, dy). It stays inside the picture, never gets smaller than `min` and,
 * with an `aspect`, keeps that shape (the opposite corner or edge stays where it is).
 */
export function resizeCrop(rect: CropRect, handle: CropHandle, dx: number, dy: number, width: number, height: number, aspect?: number, min = 8): CropRect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;
  const minW = Math.min(min, width);
  const minH = Math.min(min, height);
  if (handle.includes('w')) left = clamp(left + dx, 0, right - minW);
  if (handle.includes('e')) right = clamp(right + dx, left + minW, width);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - minH);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + minH, height);
  if (!aspect) return { x: left, y: top, w: right - left, h: bottom - top };

  let w = right - left;
  let h = bottom - top;
  if (handle === 'e' || handle === 'w') h = w / aspect;
  else if (handle === 'n' || handle === 's') w = h * aspect;
  else if (w / aspect > h) h = w / aspect;
  else w = h * aspect;

  // The point that must not move, and how far the rectangle can grow from it.
  const anchorX = handle.includes('w') ? rect.x + rect.w : handle.includes('e') ? rect.x : rect.x + rect.w / 2;
  const anchorY = handle.includes('n') ? rect.y + rect.h : handle.includes('s') ? rect.y : rect.y + rect.h / 2;
  const maxW = handle.includes('w') ? anchorX : handle.includes('e') ? width - anchorX : 2 * Math.min(anchorX, width - anchorX);
  const maxH = handle.includes('n') ? anchorY : handle.includes('s') ? height - anchorY : 2 * Math.min(anchorY, height - anchorY);
  const shrink = Math.min(1, maxW / w, maxH / h);
  w *= shrink;
  h *= shrink;
  const x = handle.includes('w') ? anchorX - w : handle.includes('e') ? anchorX : anchorX - w / 2;
  const y = handle.includes('n') ? anchorY - h : handle.includes('s') ? anchorY : anchorY - h / 2;
  return { x: clamp(x, 0, width - w), y: clamp(y, 0, height - h), w, h };
}

/** The same part of the picture after the whole picture (size `width` x `height`) is turned a quarter: +1 clockwise, -1 the other way. */
export function turnCrop(rect: CropRect, width: number, height: number, direction: 1 | -1): CropRect {
  return direction === 1
    ? { x: height - (rect.y + rect.h), y: rect.x, w: rect.h, h: rect.w }
    : { x: rect.y, y: width - (rect.x + rect.w), w: rect.h, h: rect.w };
}

/** The same part of the picture after it is mirrored left to right. */
export function mirrorCrop(rect: CropRect, width: number): CropRect {
  return { x: width - (rect.x + rect.w), y: rect.y, w: rect.w, h: rect.h };
}

/** Whole pixels, inside the picture, at least 1 x 1. */
export function wholeCrop(rect: CropRect, width: number, height: number): CropRect {
  const x = clamp(Math.round(rect.x), 0, width - 1);
  const y = clamp(Math.round(rect.y), 0, height - 1);
  return { x, y, w: clamp(Math.round(rect.w), 1, width - x), h: clamp(Math.round(rect.h), 1, height - y) };
}
