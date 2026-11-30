/**
 * Writes the print resolution ("DPI") into a finished JPG or PNG. It changes only the small header that says how big the picture
 * should print: the pixels are not touched. Browsers' own encoders leave it empty (or at 72/96), and many forms and print shops
 * read it. WebP has no such field.
 */

const JFIF = [0x4a, 0x46, 0x49, 0x46, 0x00]; // "JFIF\0"
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const INCH_IN_METRES = 0.0254;

/** The DPI values that make sense (and fit the two bytes a JPG has for them). */
export const clampDpi = (dpi: number): number => Math.min(2400, Math.max(1, Math.round(dpi)));

const startsWith = (bytes: Uint8Array, at: number, expected: number[]) => expected.every((v, i) => bytes[at + i] === v);

function jpegWithDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  // Walk the header segments up to the picture data and look for the JFIF one.
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    if (marker === 0xda) break; // start of the picture data
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (marker === 0xe0 && length >= 14 && startsWith(bytes, at + 4, JFIF)) {
      const out = bytes.slice();
      out[at + 11] = 1; // units: dots per inch
      out[at + 12] = dpi >> 8;
      out[at + 13] = dpi & 255;
      out[at + 14] = dpi >> 8;
      out[at + 15] = dpi & 255;
      return out;
    }
    at += 2 + length;
  }
  // No JFIF header: add one right after the start-of-image mark.
  const segment = [0xff, 0xe0, 0x00, 0x10, ...JFIF, 0x01, 0x01, 0x01, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0x00, 0x00];
  const out = new Uint8Array(bytes.length + segment.length);
  out.set(bytes.subarray(0, 2), 0);
  out.set(segment, 2);
  out.set(bytes.subarray(2), 2 + segment.length);
  return out;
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

/** A whole pHYs chunk: how many dots fit into a metre, in both directions. */
function physChunk(dpi: number): Uint8Array {
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9); // data length
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  const perMetre = Math.round(dpi / INCH_IN_METRES);
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  chunk[16] = 1; // unit: metre
  view.setUint32(17, crc32(chunk.subarray(4, 17)));
  return chunk;
}

function pngWithDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (bytes.length < 33 || !startsWith(bytes, 0, PNG_SIGNATURE)) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = physChunk(dpi);
  let at = 8;
  let afterHeader = 0;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const next = at + 12 + length;
    if (type === 'IHDR') afterHeader = next;
    if (type === 'pHYs' && length === 9) {
      const out = bytes.slice();
      out.set(chunk, at);
      return out;
    }
    if (type === 'IDAT') break;
    at = next;
  }
  if (!afterHeader) return bytes;
  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, afterHeader), 0);
  out.set(chunk, afterHeader);
  out.set(bytes.subarray(afterHeader), afterHeader + chunk.length);
  return out;
}

/** `bytes` with the print resolution set; returned unchanged when the format has no place for it or the data is not what was expected. */
export function setDpi(bytes: Uint8Array, format: 'jpeg' | 'png' | 'webp', dpi: number): Uint8Array {
  if (!(dpi > 0)) return bytes;
  if (format === 'jpeg') return jpegWithDpi(bytes, clampDpi(dpi));
  if (format === 'png') return pngWithDpi(bytes, clampDpi(dpi));
  return bytes;
}

/** The same for a Blob. */
export async function blobWithDpi(blob: Blob, format: 'jpeg' | 'png' | 'webp', dpi: number | undefined): Promise<Blob> {
  if (!dpi || format === 'webp') return blob;
  const out = setDpi(new Uint8Array(await blob.arrayBuffer()), format, dpi);
  return new Blob([out as BlobPart], { type: blob.type });
}
