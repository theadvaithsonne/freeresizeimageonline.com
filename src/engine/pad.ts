/**
 * Makes a finished picture file exactly `size` bytes without touching a single pixel: the room that is left is filled
 * with data every viewer skips (a comment in a JPG, a private chunk in a PNG or WebP). Used when the visitor asks for
 * "exactly 20 KB": the picture is first encoded at the best quality that fits under the size, then filled up to it.
 */
import type { OutputFormat } from './types';

/** The fewest bytes that can be added, so the picture is encoded to at most `size - PAD_OVERHEAD[format]`. */
export const PAD_OVERHEAD: Record<OutputFormat, number> = { jpeg: 4, png: 12, webp: 26 };

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** JPG: comment segments (FF FE) after the start mark and any application headers. Each adds 4 to 65,537 bytes. */
function padJpeg(bytes: Uint8Array, extra: number): Uint8Array | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || extra < 4) return null;
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1]! >= 0xe0 && bytes[at + 1]! <= 0xef) {
    at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
  }
  if (at > bytes.length) return null;
  const segments: Uint8Array[] = [];
  let left = extra;
  while (left > 0) {
    let take = Math.min(left, 65537);
    if (left - take > 0 && left - take < 4) take -= 4; // never leave a rest too small for a segment of its own
    const segment = new Uint8Array(take);
    const length = take - 2;
    segment.set([0xff, 0xfe, length >> 8, length & 255]);
    segments.push(segment);
    left -= take;
  }
  return join([bytes.subarray(0, at), ...segments, bytes.subarray(at)]);
}

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** PNG: one private, ancillary, safe-to-copy chunk ("paDd") before the end mark. */
function padPng(bytes: Uint8Array, extra: number): Uint8Array | null {
  const end = bytes.length - 12; // IEND is always the last 12 bytes
  if (extra < 12 || end < 8 || ascii(bytes, end + 4, 4) !== 'IEND') return null;
  const chunk = new Uint8Array(extra);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, extra - 12);
  chunk.set([0x70, 0x61, 0x44, 0x64], 4); // "paDd"
  view.setUint32(extra - 4, crc32(chunk.subarray(4, extra - 4)));
  return join([bytes.subarray(0, end), chunk, bytes.subarray(end)]);
}

const riffChunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(8 + data.length + (data.length % 2));
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
};

/**
 * WebP: unknown chunks are allowed only in the extended layout, so a simple file first gets its "VP8X" header
 * (canvas size and the transparency flag). RIFF chunks have even lengths, so the file size must be even.
 */
function padWebp(bytes: Uint8Array, size: number, width: number, height: number): Uint8Array | null {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP' || size % 2 !== 0) return null;
  let body = bytes.subarray(12, 12 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) - 4);
  const first = ascii(bytes, 12, 4);
  if (first !== 'VP8X') {
    const header = new Uint8Array(10);
    // lossless pictures say in bit 28 of their header whether they use transparency
    if (first === 'VP8L' && bytes.length > 25 && bytes[24]! & 0x10) header[0] = 0x10;
    const w = width - 1;
    const h = height - 1;
    header.set([w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255], 4);
    body = join([riffChunk('VP8X', header), body]);
  }
  const room = size - 12 - body.length - 8;
  if (room < 0) return null;
  const all = join([body, riffChunk('PADD', new Uint8Array(room))]);
  const out = new Uint8Array(12 + all.length);
  out.set(bytes.subarray(0, 12), 0);
  new DataView(out.buffer).setUint32(4, 4 + all.length, true);
  out.set(all, 12);
  return out;
}

/**
 * The file filled up to exactly `size` bytes, or null when that is not possible (already larger, fewer spare bytes than
 * the format needs, or data that is not what was expected). `width` and `height` are the picture's size in pixels.
 */
export function padToSize(bytes: Uint8Array, format: OutputFormat, size: number, width: number, height: number): Uint8Array | null {
  if (bytes.length === size) return bytes;
  if (bytes.length > size) return null;
  const out =
    format === 'jpeg' ? padJpeg(bytes, size - bytes.length) : format === 'png' ? padPng(bytes, size - bytes.length) : padWebp(bytes, size, width, height);
  return out && out.length === size ? out : null;
}

/** The same for a Blob. */
export async function padBlobToSize(blob: Blob, format: OutputFormat, size: number, width: number, height: number): Promise<Blob | null> {
  const out = padToSize(new Uint8Array(await blob.arrayBuffer()), format, size, width, height);
  return out ? new Blob([out as BlobPart], { type: blob.type }) : null;
}
