/**
 * Before and after, inside the tool: the original and the result drawn at the same size on screen (at the screen's pixel
 * density), with a slider that uncovers one over the other. When their shapes differ (the picture was cropped or stretched)
 * they are shown side by side instead, because one cannot honestly be laid over the other.
 */
import { formatBytes, formatNumber } from '../../i18n/format';

export interface Compare {
  /** Shows the two pictures; rejects when the browser cannot read one of them. `sharp`: do not smooth (pixel art). */
  open(original: Blob, result: Blob, name: string, sharp?: boolean): Promise<void>;
  close(): void;
}

export function initCompare(root: HTMLElement, lang: string): Compare {
  const q = <T extends HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const stage = q('[data-compare-stage]');
  const frame = q('[data-compare-frame]');
  const before = q<HTMLCanvasElement>('[data-compare-before]');
  const after = q<HTMLCanvasElement>('[data-compare-after]');
  const line = q('[data-compare-line]');
  const range = q<HTMLInputElement>('[data-compare-range]');
  const controls = q('[data-compare-controls]');
  const nameLabel = q('[data-compare-name]');
  const beforeFacts = q('[data-compare-before-facts]');
  const afterFacts = q('[data-compare-after-facts]');

  let pictures: { original: ImageBitmap; result: ImageBitmap } | null = null;
  let token = 0;
  let keepSharp = false;

  const sameShape = () => {
    const { original, result } = pictures!;
    return Math.abs(original.width / original.height / (result.width / result.height) - 1) < 0.02;
  };

  function paint(canvas: HTMLCanvasElement, picture: ImageBitmap, cssWidth: number, cssHeight: number, maxPixelWidth: number) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.min(Math.round(cssWidth * dpr), maxPixelWidth));
    canvas.height = Math.max(1, Math.round((canvas.width * cssHeight) / cssWidth));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = !keepSharp;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
  }

  function slide() {
    const value = Number(range.value);
    before.style.clipPath = frame.classList.contains('is-split') ? 'none' : `inset(0 ${100 - value}% 0 0)`;
    line.style.left = `${value}%`;
  }

  function draw() {
    if (!pictures) return;
    const { original, result } = pictures;
    const split = !sameShape();
    frame.classList.toggle('is-split', split);
    controls.hidden = split;
    line.hidden = split;
    const maxWidth = Math.max(160, stage.clientWidth);
    // The pictures get the height left on screen, so the slider under them is in view.
    const header = document.querySelector('header')?.offsetHeight ?? 0;
    const above = stage.getBoundingClientRect().top - root.getBoundingClientRect().top;
    const maxHeight = Math.max(200, Math.round(window.innerHeight - header - above - 255));
    const fit = (picture: ImageBitmap, width: number) => {
      const k = Math.min(width / picture.width, maxHeight / picture.height);
      return [Math.max(1, Math.round(picture.width * k)), Math.max(1, Math.round(picture.height * k))] as const;
    };
    if (split) {
      const half = Math.floor((maxWidth - 12) / 2);
      const [bw, bh] = fit(original, half);
      const [aw, ah] = fit(result, half);
      frame.style.width = '';
      frame.style.height = '';
      paint(before, original, bw, bh, original.width);
      paint(after, result, aw, ah, result.width);
    } else {
      const [w, h] = fit(result, maxWidth);
      frame.style.width = `${w}px`;
      frame.style.height = `${h}px`;
      range.style.width = `${w}px`; // the handle sits right under the dividing line
      // both canvases get the same pixels, as many as the sharper of the two pictures has
      const most = Math.max(original.width, result.width);
      paint(before, original, w, h, most);
      paint(after, result, w, h, most);
    }
    slide();
  }

  range.addEventListener('input', slide);
  let timer = 0;
  window.addEventListener('resize', () => {
    if (!pictures || root.hidden) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(draw, 150);
  });

  function close() {
    token++;
    pictures?.original.close();
    pictures?.result.close();
    pictures = null;
    before.width = 0;
    after.width = 0;
  }

  return {
    async open(originalBlob, resultBlob, name, sharp = false) {
      close();
      keepSharp = sharp;
      const mine = token;
      nameLabel.textContent = name;
      beforeFacts.textContent = '';
      afterFacts.textContent = '';
      const original = await createImageBitmap(originalBlob, { imageOrientation: 'from-image' });
      let result: ImageBitmap;
      try {
        result = await createImageBitmap(resultBlob);
      } catch (error) {
        original.close();
        throw error;
      }
      if (mine !== token) {
        original.close();
        result.close();
        return;
      }
      pictures = { original, result };
      range.value = '50';
      const facts = (picture: ImageBitmap, blob: Blob) =>
        `${formatNumber(lang, picture.width, 0)} × ${formatNumber(lang, picture.height, 0)} px · ${formatBytes(lang, blob.size)}`;
      beforeFacts.textContent = facts(original, originalBlob);
      afterFacts.textContent = facts(result, resultBlob);
      draw();
    },
    close,
  };
}
