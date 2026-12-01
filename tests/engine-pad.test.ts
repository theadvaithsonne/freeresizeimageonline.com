import { describe, expect, it } from 'vitest';
import { PAD_OVERHEAD, padToSize } from '../src/engine/pad';

const bytes = (...v: number[]) => new Uint8Array(v);
const concat = (...p: Uint8Array[]) => new Uint8Array(p.flatMap((x) => [...x]));
const text = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

// start mark, a JFIF header, "picture data", end mark
const jpeg = concat(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10), new Uint8Array(14), bytes(0xff, 0xda, 0x00, 0x02, 1, 2, 3, 0xff, 0xd9));
const chunk = (type: string, length: number) => concat(bytes(0, 0, 0, length), text(type), new Uint8Array(length + 4));
const png = concat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', 13), chunk('IDAT', 6), chunk('IEND', 0));
const webp = (() => {
  const data = new Uint8Array(10);
  const out = concat(text('RIFF'), new Uint8Array(4), text('WEBP'), text('VP8 '), bytes(10, 0, 0, 0), data);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
})();

/** Segments of a JPG up to the picture data: [marker, total bytes]. */
function segments(b: Uint8Array) {
  const list: [number, number][] = [];
  let at = 2;
  while (b[at] === 0xff && b[at + 1] !== 0xda) {
    const n = 2 + ((b[at + 2]! << 8) | b[at + 3]!);
    list.push([b[at + 1]!, n]);
    at += n;
  }
  expect(b[at + 1]).toBe(0xda); // the picture data starts right where the segments end
  return list;
}

describe('padToSize', () => {
  for (const extra of [4, 5, 100, 65537, 65538, 65540, 65541, 200_000]) {
    it(`fills a JPG with exactly ${extra} more bytes in valid comment segments`, () => {
      const out = padToSize(jpeg, 'jpeg', jpeg.length + extra, 10, 10)!;
      expect(out.length).toBe(jpeg.length + extra);
      const list = segments(out);
      expect(list[0]![0]).toBe(0xe0); // the JFIF header stays first
      expect(list.slice(1).every(([m]) => m === 0xfe)).toBe(true);
      expect(list.reduce((s, [, n]) => s + n, 0)).toBe(18 + extra);
      expect([...out.subarray(-9)]).toEqual([...jpeg.subarray(-9)]); // the picture itself is untouched
    });
  }

  it('fills a PNG with one private chunk before the end mark', () => {
    for (const extra of [12, 13, 5000]) {
      const out = padToSize(png, 'png', png.length + extra, 10, 10)!;
      expect(out.length).toBe(png.length + extra);
      const at = png.length - 12;
      expect(String.fromCharCode(...out.subarray(at + 4, at + 8))).toBe('paDd');
      expect(new DataView(out.buffer).getUint32(at)).toBe(extra - 12);
      expect(String.fromCharCode(...out.subarray(out.length - 8, out.length - 4))).toBe('IEND');
    }
  });

  it('turns a simple WebP into the extended layout and fills it', () => {
    const size = 20_480;
    const out = padToSize(webp, 'webp', size, 640, 480)!;
    expect(out.length).toBe(size);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(size - 8);
    expect(String.fromCharCode(...out.subarray(12, 16))).toBe('VP8X');
    expect(out[24]! + (out[25]! << 8) + 1).toBe(640);
    expect(out[27]! + (out[28]! << 8) + 1).toBe(480);
    expect(String.fromCharCode(...out.subarray(30, 34))).toBe('VP8 ');
    // a second fill finds the extended header and adds no other
    const again = padToSize(out, 'webp', size + 100, 640, 480)!;
    expect(again.length).toBe(size + 100);
    expect(String.fromCharCode(...again.subarray(30, 34))).toBe('VP8 ');
  });

  it('gives up when it cannot be exact, and keeps a file that already is', () => {
    expect(padToSize(jpeg, 'jpeg', jpeg.length, 1, 1)).toBe(jpeg);
    expect(padToSize(jpeg, 'jpeg', jpeg.length - 1, 1, 1)).toBeNull();
    for (const [format, file] of [['jpeg', jpeg], ['png', png], ['webp', webp]] as const) {
      expect(padToSize(file, format, file.length + PAD_OVERHEAD[format] - 2, 4, 4)).toBeNull();
    }
    expect(padToSize(webp, 'webp', 20_481, 4, 4)).toBeNull(); // RIFF files have even lengths
  });
});
