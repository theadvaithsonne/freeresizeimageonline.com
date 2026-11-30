/** One picture as a JPEG ready to be put on a PDF page: upright, on white, no larger than asked. Shared by the PDF maker and the resizer. */
import type { PdfPicture } from '../../engine';
import { decodeImage } from '../../engine/decode';

export async function toPdfPicture(file: Blob & { name?: string }, quality: number, maxSide: number): Promise<PdfPicture> {
  const { bitmap, width, height } = await decodeImage(file);
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff'; // a JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  const pictureWidth = canvas.width;
  const pictureHeight = canvas.height;
  canvas.width = 0;
  if (!blob) throw new Error('encode');
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: pictureWidth, height: pictureHeight };
}
