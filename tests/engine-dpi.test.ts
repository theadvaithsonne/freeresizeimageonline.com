import { describe, expect, it } from 'vitest';
import { setDpi } from '../src/engine/dpi';

// A tiny JPEG skeleton: start, JFIF header with "no unit" density 1x1, then start of scan and end.
const jfif = (units: number, x: number, y: number) => [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, units, x >> 8, x & 255, y >> 8, y & 255, 0, 0];
const jpeg = (...segments: number[][]) => new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]);

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (type: string, data: number[]) => [...be32(data.length), ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
const png = (...chunks: number[][]) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', new Array(13).fill(0)), ...chunks.flat(), ...chunk('IDAT', [1, 2, 3]), ...chunk('IEND', [])]);

const find = (bytes: Uint8Array, type: string) => {
  const code = [...type].map((c) => c.charCodeAt(0));
  return bytes.findIndex((_, i) => code.every((v, k) => bytes[i + k] === v));
};

describe('setDpi on JPEG', () => {
  it('writes the dots per inch into the existing JFIF header without changing the size', () => {
    const input = jpeg(jfif(0, 1, 1));
    const out = setDpi(input, 'jpeg', 300);
    expect(out.length).toBe(input.length);
    expect([out[13], out[14], out[15], out[16], out[17]]).toEqual([1, 1, 44, 1, 44]); // inch, 300, 300
    expect(input[13]).toBe(0); // the original is untouched
  });

  it('finds the JFIF header behind another segment', () => {
    const other = [0xff, 0xe1, 0x00, 0x04, 0x61, 0x62];
    const out = setDpi(jpeg(other, jfif(0, 1, 1)), 'jpeg', 96);
    const at = find(out, 'JFIF');
    expect([out[at + 7], out[at + 8], out[at + 9]]).toEqual([1, 0, 96]);
  });

  it('adds a JFIF header right after the start when there is none', () => {
    const input = jpeg();
    const out = setDpi(input, 'jpeg', 200);
    expect(out.length).toBe(input.length + 18);
    expect([out[0], out[1], out[2], out[3]]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect([out[13], out[14], out[15]]).toEqual([1, 0, 200]);
    expect(Array.from(out.slice(-2))).toEqual([0xff, 0xd9]);
  });

  it('leaves data that is not a JPEG alone', () => {
    const input = new Uint8Array([1, 2, 3, 4, 5]);
    expect(setDpi(input, 'jpeg', 300)).toBe(input);
  });
});

describe('setDpi on PNG', () => {
  it('adds a pHYs chunk after the header, in dots per metre, with a correct checksum', () => {
    const input = png();
    const out = setDpi(input, 'png', 300);
    expect(out.length).toBe(input.length + 21);
    const at = find(out, 'pHYs');
    expect(at).toBe(8 + 25 + 4); // right after IHDR
    const view = new DataView(out.buffer);
    expect(view.getUint32(at + 4)).toBe(11811);
    expect(view.getUint32(at + 8)).toBe(11811);
    expect(out[at + 12]).toBe(1);
    // CRC-32 of "pHYs" + data, as computed independently for 11811 x 11811 per metre
    expect(view.getUint32(at + 13)).toBe(0x78a53f76);
  });

  it('replaces an existing pHYs chunk instead of adding a second one', () => {
    const input = png(chunk('pHYs', [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]));
    const out = setDpi(input, 'png', 96);
    expect(out.length).toBe(input.length);
    const at = find(out, 'pHYs');
    expect(new DataView(out.buffer).getUint32(at + 4)).toBe(3780);
  });

  it('does nothing for WebP or for no DPI', () => {
    const input = png();
    expect(setDpi(input, 'webp', 300)).toBe(input);
    expect(setDpi(input, 'png', 0)).toBe(input);
  });
});
