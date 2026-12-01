import { blobWithDpi } from './dpi';
import type { Encoder } from './encoder';
import { baseName, extensionFor } from './naming';
import { PAD_OVERHEAD, padBlobToSize } from './pad';
import { fitToTargetSize } from './target-size';
import { EngineError, type OutputFormat, type ProcessResult } from './types';

export interface ConvertedFile {
  blob: Blob;
  name: string;
  format: OutputFormat;
  /** Set when a size limit was requested: did the converted file fit? */
  reachedTarget?: boolean;
}

/**
 * Save an already-resized result in another format (JPG / PNG / WebP) - the visitor can pick the
 * download format after resizing. Nothing is resized again: the pixels of the result are re-encoded.
 * Transparent areas become `background` when the new format is JPG.
 */
export async function convertResult(
  result: ProcessResult,
  format: OutputFormat,
  encoder: Encoder,
  options: {
    quality?: number;
    background?: string;
    /** Keep the converted file under this many bytes (JPG and WebP: the quality is searched; PNG cannot be reduced). */
    targetBytes?: number;
    /** With targetBytes: the converted file is exactly that size. */
    exactSize?: boolean;
    /** Print resolution to write into a JPG or PNG (the one the resized result was made with). */
    dpi?: number;
  } = {},
): Promise<ConvertedFile> {
  if (result.format === format) return { blob: result.blob, name: result.name, format };

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(result.blob);
  } catch {
    throw new EngineError('decode-failed', 'The resized image could not be read back');
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new EngineError('encode-failed', 'Canvas is not available');
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    canvas.width = 0;

    await encoder.setImage(pixels, format === 'jpeg' ? (options.background ?? '#ffffff') : null);
    const name = `${baseName(result.name)}.${extensionFor(format)}`;

    if (options.targetBytes && format !== 'png') {
      // A size limit is active: find the best quality that still fits (the picture keeps its pixel size).
      const limit = options.exactSize ? Math.max(1, options.targetBytes - PAD_OVERHEAD[format]) : options.targetBytes;
      const fit = await fitToTargetSize({
        targetBytes: limit,
        qualityAdjustable: true,
        startScale: 1,
        minScale: 1,
        minQuality: 0.02,
        ...(options.exactSize ? { maxQuality: 1 } : {}),
        encode: async (quality) => {
          const out = await encoder.encode(format, quality, false);
          const blob = await blobWithDpi(out.blob, format, options.dpi);
          return { size: blob.size, data: blob };
        },
      });
      let blob = fit.data;
      if (options.exactSize && fit.reachedTarget) {
        blob = (await padBlobToSize(blob, format, options.targetBytes, bitmap.width, bitmap.height)) ?? blob;
      }
      return { blob, name, format, reachedTarget: fit.reachedTarget };
    }

    const encoded = await encoder.encode(format, options.quality ?? 0.92, true);
    return { blob: await blobWithDpi(encoded.blob, format, options.dpi), name, format };
  } finally {
    bitmap.close();
  }
}
