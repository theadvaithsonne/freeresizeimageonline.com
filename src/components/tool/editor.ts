/**
 * Crop and rotate, inside the tool (not a pop-up). The picture is shown sharp (drawn at the screen's pixel density), the part to
 * keep is a box that can be dragged or resized with a finger, a mouse or the arrow keys, and "Apply" makes a new file at the
 * picture's full resolution. Nothing is uploaded. The original file stays untouched in the tool so every change can be undone.
 */
import {
  LIMITS,
  baseName,
  centeredCrop,
  maxOutputPixelsForDevice,
  mirrorCrop,
  moveCrop,
  orientedSize,
  resizeCrop,
  turnCrop,
  wholeCrop,
  type CropHandle,
  type CropRect,
  type Quarter,
} from '../../engine';
import { decodeImage } from '../../engine/decode';
import { formatNumber } from '../../i18n/format';

export interface Editor {
  /** Shows `file` for editing; rejects when the browser cannot read it. */
  open(file: File, name: string): Promise<void>;
  /** Frees the decoded picture (call when the editor is closed). */
  close(): void;
}

export interface EditorEvents {
  /** The edited picture, or null when nothing was changed. */
  apply(file: File | null): void;
  failed(): void;
}

export function initEditor(root: HTMLElement, lang: string, events: EditorEvents): Editor {
  const q = <T extends HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const stage = q('[data-stage]');
  const frame = q('[data-frame]');
  const canvas = q<HTMLCanvasElement>('[data-canvas]');
  const box = q('[data-crop]');
  const shape = q<HTMLSelectElement>('[data-shape]');
  const sizeLabel = q('[data-edit-size]');
  const nameLabel = q('[data-edit-name]');
  const applyButton = q<HTMLButtonElement>('[data-apply]');

  let bitmap: ImageBitmap | null = null;
  let source: File | null = null;
  let rotation: Quarter = 0;
  let flipped = false;
  let rect: CropRect = { x: 0, y: 0, w: 1, h: 1 };
  let scale = 1; // screen (CSS) pixels per picture pixel
  let token = 0;

  const size = () => orientedSize(bitmap!.width, bitmap!.height, rotation);

  /** width / height of the chosen shape, or undefined for a free box. */
  function aspect(): number | undefined {
    if (!bitmap) return undefined;
    const value = shape.value;
    if (value === 'free') return undefined;
    if (value === 'original') return size().width / size().height;
    const [w, h] = value.split(':').map(Number);
    return w! / h!;
  }

  /** The whole picture, turned and mirrored, drawn with its centre at the middle of a `width` x `height` area. */
  function drawPicture(ctx: CanvasRenderingContext2D, width: number, height: number) {
    const oriented = size();
    const k = width / oriented.width;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(width / 2, height / 2);
    if (flipped) ctx.scale(-1, 1);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(bitmap!, (-bitmap!.width * k) / 2, (-bitmap!.height * k) / 2, bitmap!.width * k, bitmap!.height * k);
    ctx.restore();
  }

  /** Redraws the preview at the size it is shown, times the screen's pixel density (so it is sharp). */
  function draw() {
    if (!bitmap) return;
    const oriented = size();
    const maxWidth = Math.max(160, stage.clientWidth);
    // The picture gets the height that is left under the controls, so its corners and the buttons are on screen without scrolling.
    const header = document.querySelector('header')?.offsetHeight ?? 0;
    const above = stage.getBoundingClientRect().top - root.getBoundingClientRect().top;
    const maxHeight = Math.max(220, Math.round(window.innerHeight - header - above - 150));
    scale = Math.min(maxWidth / oriented.width, maxHeight / oriented.height);
    const cssWidth = Math.max(1, Math.round(oriented.width * scale));
    const cssHeight = Math.max(1, Math.round(oriented.height * scale));
    scale = cssWidth / oriented.width;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    frame.style.width = `${cssWidth}px`;
    frame.style.height = `${cssHeight}px`;
    // never more pixels than the picture has
    canvas.width = Math.min(oriented.width, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round((canvas.width * oriented.height) / oriented.width));
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawPicture(ctx, canvas.width, canvas.height);
    place();
  }

  function place() {
    const oriented = size();
    box.style.left = `${(rect.x / oriented.width) * 100}%`;
    box.style.top = `${(rect.y / oriented.height) * 100}%`;
    box.style.width = `${(rect.w / oriented.width) * 100}%`;
    box.style.height = `${(rect.h / oriented.height) * 100}%`;
    const whole = wholeCrop(rect, oriented.width, oriented.height);
    sizeLabel.textContent = `${formatNumber(lang, whole.w, 0)} × ${formatNumber(lang, whole.h, 0)} px`;
  }

  /** The smallest box that can still be grabbed, in picture pixels. */
  const minimum = () => Math.max(1, 24 / scale);

  // --- dragging -----------------------------------------------------------------------------
  let drag: { id: number; handle: CropHandle | null; x: number; y: number; start: CropRect } | null = null;
  box.addEventListener('pointerdown', (event) => {
    if (!bitmap || event.button > 0) return;
    event.preventDefault();
    const handle = (event.target as HTMLElement).dataset.h as CropHandle | undefined;
    drag = { id: event.pointerId, handle: handle ?? null, x: event.clientX, y: event.clientY, start: { ...rect } };
    box.setPointerCapture(event.pointerId);
    box.focus({ preventScroll: true });
  });
  box.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id || !bitmap) return;
    const dx = (event.clientX - drag.x) / scale;
    const dy = (event.clientY - drag.y) / scale;
    const { width, height } = size();
    rect = drag.handle ? resizeCrop(drag.start, drag.handle, dx, dy, width, height, aspect(), minimum()) : moveCrop(drag.start, dx, dy, width, height);
    place();
  });
  const endDrag = (event: PointerEvent) => {
    if (drag && event.pointerId === drag.id) drag = null;
  };
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);

  // Keyboard: arrows move the box, Shift + arrows resize it.
  box.addEventListener('keydown', (event) => {
    if (!bitmap) return;
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = step[event.key];
    if (!direction) return;
    event.preventDefault();
    const { width, height } = size();
    const by = Math.max(1, Math.round(Math.max(width, height) / 100));
    const [dx, dy] = [direction[0] * by, direction[1] * by];
    if (event.shiftKey) {
      const handle: CropHandle = dx ? 'e' : 's';
      rect = resizeCrop(rect, handle, dx, dy, width, height, aspect(), minimum());
    } else rect = moveCrop(rect, dx, dy, width, height);
    place();
  });

  // --- buttons ------------------------------------------------------------------------------
  /** A quarter turn of what is on screen (+1 clockwise). Seen in a mirror, the picture itself turns the other way. */
  function turn(direction: 1 | -1) {
    if (!bitmap) return;
    const before = size();
    rect = turnCrop(rect, before.width, before.height, direction);
    rotation = ((rotation + (flipped ? -direction : direction) * 90 + 360) % 360) as Quarter;
    const ratio = aspect();
    if (ratio && Math.abs(rect.w / rect.h - ratio) > 0.01) rect = centeredCrop(size().width, size().height, ratio);
    draw();
  }
  q('[data-rotate-left]').addEventListener('click', () => turn(-1));
  q('[data-rotate-right]').addEventListener('click', () => turn(1));
  q('[data-flip]').addEventListener('click', () => {
    if (!bitmap) return;
    rect = mirrorCrop(rect, size().width);
    flipped = !flipped;
    draw();
  });
  shape.addEventListener('change', () => {
    if (!bitmap) return;
    rect = centeredCrop(size().width, size().height, aspect());
    place();
  });

  // --- making the new picture ---------------------------------------------------------------
  async function render(): Promise<File | null> {
    const file = source!;
    const oriented = size();
    const crop = wholeCrop(rect, oriented.width, oriented.height);
    const untouched = rotation === 0 && !flipped && crop.x === 0 && crop.y === 0 && crop.w === oriented.width && crop.h === oriented.height;
    if (untouched) return null;
    const type = /^image\/(png|webp)$/i.test(file.type) ? file.type.toLowerCase() : /^image\/p?jpe?g$/i.test(file.type) || /\.(jpe?g|jfif)$/i.test(file.name) ? 'image/jpeg' : 'image/png';
    // A device has a largest canvas: a huge selection is scaled down to it instead of failing.
    const fit = Math.min(1, LIMITS.maxSide / Math.max(crop.w, crop.h), Math.sqrt(maxOutputPixelsForDevice() / (crop.w * crop.h)));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.floor(crop.w * fit));
    out.height = Math.max(1, Math.floor(crop.h * fit));
    const ctx = out.getContext('2d')!;
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.scale(out.width / crop.w, out.height / crop.h);
    ctx.translate(-crop.x, -crop.y);
    drawPicture(ctx, oriented.width, oriented.height);
    const blob: Blob | null = await new Promise((resolve) => out.toBlob(resolve, type, 0.95));
    out.width = 0;
    if (!blob) throw new Error('encode');
    const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png';
    const sameExtension = new RegExp(blob.type === 'image/jpeg' ? '\\.(jpe?g)$' : `\\.${extension}$`, 'i').test(file.name);
    return new File([blob], sameExtension ? file.name : `${baseName(file.name)}.${extension}`, { type: blob.type });
  }

  applyButton.addEventListener('click', async () => {
    if (!bitmap || applyButton.disabled) return;
    applyButton.disabled = true;
    try {
      events.apply(await render());
    } catch {
      events.failed();
    } finally {
      applyButton.disabled = false;
    }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (!bitmap || root.hidden) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(draw, 150);
  });

  function close() {
    token++;
    bitmap?.close();
    bitmap = null;
    source = null;
    drag = null;
    canvas.width = 0;
  }

  return {
    async open(file, name) {
      close();
      const mine = token;
      nameLabel.textContent = name;
      sizeLabel.textContent = '';
      const decoded = await decodeImage(file);
      if (mine !== token) {
        decoded.bitmap.close();
        return;
      }
      bitmap = decoded.bitmap;
      source = file;
      rotation = 0;
      flipped = false;
      shape.value = 'free';
      rect = centeredCrop(bitmap.width, bitmap.height);
      draw();
    },
    close,
  };
}
