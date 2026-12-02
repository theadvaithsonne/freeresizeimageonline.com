/**
 * Browser logic for the resizer widget. Two views:
 *   setup   - drop zone, list of added images, options
 *   results - shown after "Resize images": progress, a card per image, download format, ZIP
 * All image work is delegated to the engine (src/engine); nothing is uploaded anywhere.
 */
import {
  DEFAULT_OPTIONS,
  baseName,
  batchProgress,
  buildPdf,
  clampDpi,
  convertResult,
  createEncoder,
  createItems,
  downloadBlob,
  dpiForUnitChange,
  fromPixels,
  fromPixelsExact,
  lockedCounterpart,
  looksLikeImage,
  previewEdge,
  previewSize,
  processImage,
  runBatch,
  showsResultAsIs,
  toPixels,
  zipFiles,
  type BatchItem,
  type ConvertedFile,
  type Encoder,
  type FitMode,
  type FormatChoice,
  type LengthUnit,
  type OutputFormat,
  type ResizeOptions,
  type SizeMode,
} from '../../engine';
import { findPreset } from '../../data/presets';
import { makeThumbnail, thumbnailEdge } from './thumbnail';
import { initCompare } from './compare';
import { initEditor } from './editor';
import { toPdfPicture } from './pdf-picture';
import { formatBytes, formatNumber } from '../../i18n/format';

interface ToolItem extends BatchItem<File> {
  /** Small thumbnail of the original (object URL). */
  thumbUrl?: string;
  /** Preview of the resized result (object URL): the result itself when it is modest, else a sharp scaled-down copy of it. */
  previewUrl?: string;
  /** A scaled-down preview of a big result has been asked for (so it is made once, not on every update of the card). */
  previewQueued?: boolean;
  /** Row in the setup list. */
  el?: HTMLElement;
  /** Card in the results grid. */
  card?: HTMLElement;
  /** Size of the picture in pixels, known once it has been read (0 when the browser cannot read it). */
  width?: number;
  height?: number;
  /** The file as it was added, kept after a crop or rotation so it can be undone. */
  original?: File;
}

const MAX_FILES = 500;
/** "Make a PDF" from the results holds this many pages (the same limit as the PDF maker). */
const MAX_PDF_PAGES = 100;
/**
 * The size dropdown's default, "Original size": no preset, and every picture keeps its own width and height (pictures of
 * different sizes leave the fields empty). It turns into "Custom size" ('') as soon as the visitor chooses a size.
 */
const ORIGINAL = 'original';
type View = 'setup' | 'results' | 'edit' | 'compare';

export function initTool(root: HTMLElement): void {
  const data = JSON.parse(root.querySelector('[data-tool-data]')!.textContent || '{}') as {
    lang: string;
    initialPreset: string;
    initialFormat: FormatChoice;
    initialMode: SizeMode | '';
    initialUnit: LengthUnit | '';
    initialDpi: number;
    text: Record<string, unknown>;
  };
  const lang = data.lang;

  const q = <T extends HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const qa = <T extends HTMLElement>(selector: string): T[] => Array.from(root.querySelectorAll<T>(selector));

  /** Look up "status.done" in the translated tool strings and fill {placeholders}. */
  function tx(path: string, vars?: Record<string, string | number>): string {
    let node: unknown = data.text;
    for (const part of path.split('.')) {
      if (typeof node !== 'object' || node === null) return path;
      node = (node as Record<string, unknown>)[part];
    }
    if (typeof node !== 'string') return path;
    return vars ? node.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : node;
  }

  // --- elements -----------------------------------------------------------------------------
  const setupView = q('[data-setup]');
  const resultsView = q('[data-results]');
  const drop = q('[data-drop]');
  const fileInput = q<HTMLInputElement>('[data-file-input]');
  const notice = q('[data-notice]');
  const filesBox = q('[data-files]');
  const filesTitle = q('[data-files-title]');
  const list = q('[data-list]');
  const live = q('[data-live]');
  const rowTemplate = q<HTMLTemplateElement>('[data-row-template]');
  const cardTemplate = q<HTMLTemplateElement>('[data-card-template]');
  const form = q<HTMLFormElement>('[data-options]');
  const presetSelect = q<HTMLSelectElement>('[data-preset]');
  const presetHint = q('[data-preset-hint]');
  const modeRadios = qa<HTMLInputElement>('[data-mode]');
  const widthInput = q<HTMLInputElement>('[data-width]');
  const heightInput = q<HTMLInputElement>('[data-height]');
  const unitSelect = q<HTMLSelectElement>('[data-unit]');
  const dpiField = q('[data-dpi-field]');
  const dpiInput = q<HTMLInputElement>('[data-dpi]');
  const lockInput = q<HTMLInputElement>('[data-lock]');
  const fitField = q('[data-fit-field]');
  const fitSelect = q<HTMLSelectElement>('[data-fit]');
  const percentInput = q<HTMLInputElement>('[data-percent]');
  const formatSelect = q<HTMLSelectElement>('[data-format]');
  const pngNote = q('[data-png-note]');
  const qualityField = q('[data-quality-field]');
  const qualityInput = q<HTMLInputElement>('[data-quality]');
  const qualityOut = q('[data-quality-out]');
  const targetToggle = q<HTMLInputElement>('[data-target-toggle]');
  const targetRow = q('[data-target-row]');
  const targetValue = q<HTMLInputElement>('[data-target-value]');
  const targetUnit = q<HTMLSelectElement>('[data-target-unit]');
  const targetNote = q('[data-target-note]');
  const exactRow = q('[data-exact-row]');
  const exactToggle = q<HTMLInputElement>('[data-exact]');
  const exactNote = q('[data-exact-note]');
  const sharpToggle = q<HTMLInputElement>('[data-sharp]');
  const runButton = q<HTMLButtonElement>('[data-run]');
  const runError = q('[data-run-error]');
  const chooseButton = q<HTMLButtonElement>('[data-choose]');

  // results view
  const resultsTitle = q('[data-results-title]');
  const resultsSub = q('[data-results-sub]');
  const resultsTotal = q('[data-results-total]');
  const resultsAlert = q('[data-results-alert]');
  const progress = q('[data-progress]');
  const progressBar = q('[data-progress-bar]');
  const progressMeter = q('[data-progress-meter]');
  const grid = q('[data-grid]');
  const backButton = q<HTMLButtonElement>('[data-back]');
  const startOverButton = q<HTMLButtonElement>('[data-start-over]');
  const cancelButton = q<HTMLButtonElement>('[data-cancel]');
  const downloadGroup = q('[data-download-group]');
  const downloadAllButton = q<HTMLButtonElement>('[data-download-all]');
  const saveAsSelect = q<HTMLSelectElement>('[data-saveas]');
  const nextGroup = q('[data-next-group]');
  const compressMoreButton = q<HTMLButtonElement>('[data-compress-more]');
  const makePdfButton = q<HTMLButtonElement>('[data-make-pdf]');

  // the main button under the drop zone, "More options", crop and rotate, before and after
  const quick = q('[data-quick]');
  const quickRun = q<HTMLButtonElement>('[data-quick-run]');
  const quickSummary = q('[data-quick-summary]');
  const fileDpiInput = q<HTMLInputElement>('[data-file-dpi]');
  const more = q<HTMLDetailsElement>('[data-more]');
  const editorView = q('[data-editor]');
  const editorTitle = q('[data-editor-title]');
  const editorReset = q<HTMLButtonElement>('[data-edit-reset]');
  const compareView = q('[data-compare]');
  const compareTitle = q('[data-compare-title]');

  // --- state --------------------------------------------------------------------------------
  const items: ToolItem[] = [];
  let nextId = 1;
  let running = false;
  let view: View = 'setup';
  let sizeAuto = true; // width and height may be filled in from the pictures (until the visitor types or picks a preset)
  let qualityTouched = false; // the visitor moved the quality slider: then their number is used as it is, even if bigger
  let editing: ToolItem | null = null;
  let comparing: ToolItem | null = null;
  let runDpi: number | undefined; // the print resolution used by the last run
  let abort: AbortController | null = null;
  let aspect: number | null = null; // height / width of the first readable image
  let aspectSource: ToolItem | null = null; // the image that aspect came from
  let currentEncoder: Encoder | null = null; // lets Cancel stop an encode that is already running
  let runTarget: number | undefined; // the file-size limit used by the last run
  let runExact = false; // that run made files of exactly that size
  let runSharp = false; // that run kept sharp pixels (the previews must not smooth them either)
  let lockedSide: 'w' | 'h' = 'w';
  let currentUnit: LengthUnit = 'px';
  let thumbChain: Promise<void> = Promise.resolve();
  let previewChain: Promise<void> = Promise.resolve(); // big results are scaled down one at a time (one decoded image in memory)

  // --- helpers ------------------------------------------------------------------------------
  const say = (message: string) => {
    live.textContent = '';
    // Re-set on the next frame so screen readers announce repeated messages.
    requestAnimationFrame(() => (live.textContent = message));
  };

  function showNotice(message: string | null) {
    notice.hidden = !message;
    notice.textContent = message ?? '';
  }
  function showResultsAlert(message: string | null) {
    resultsAlert.hidden = !message;
    resultsAlert.textContent = message ?? '';
  }

  function mode(): SizeMode {
    return (modeRadios.find((r) => r.checked)?.value ?? 'dimensions') as SizeMode;
  }

  /**
   * The file size in bytes. "Exactly this size" counts the way the visitor's computer and most upload forms do
   * (1 KB = 1,024 bytes), so a 20 KB file reads 20 KB. With the box off the file stays under the size counted the strict
   * way (1 KB = 1,000 bytes), which also passes forms that count that way.
   */
  function targetBytes(): number | undefined {
    if (!targetToggle.checked) return undefined;
    const v = targetValue.valueAsNumber;
    if (!Number.isFinite(v) || v <= 0) return undefined;
    const kilo = exactToggle.checked ? 1024 : 1000;
    const bytes = v * (targetUnit.value === 'MB' ? kilo * kilo : kilo);
    // an even number: a WebP file cannot have an odd length
    return exactToggle.checked ? Math.round(bytes / 2) * 2 : Math.round(bytes);
  }

  // --- messages next to the Resize button ---------------------------------------------------
  const markInvalid = (el: HTMLElement | null) => {
    for (const field of [widthInput, heightInput, percentInput, targetValue]) field.removeAttribute('aria-invalid');
    el?.setAttribute('aria-invalid', 'true');
  };
  function clearRunError() {
    runError.hidden = true;
    runError.textContent = '';
    markInvalid(null);
  }
  /** Show the problem right above the button, mark the field and put the cursor there (works on phones too). */
  function showRunError(message: string, field: HTMLInputElement) {
    runError.textContent = message;
    runError.hidden = false;
    markInvalid(field);
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  [widthInput, heightInput, percentInput, targetValue].forEach((f) => f.addEventListener('input', clearRunError));
  targetToggle.addEventListener('change', clearRunError);
  modeRadios.forEach((r) => r.addEventListener('change', clearRunError));

  /** Wrap text that is mostly numbers and units so it keeps its order inside right-to-left sentences. */
  const ltr = (s: string) => `⁦${s}⁩`;

  /** Switch between the setup, results, crop and compare views, and bring the tool into sight. */
  function setView(next: View, focus?: HTMLElement) {
    view = next;
    root.dataset.view = next;
    setupView.hidden = next !== 'setup';
    resultsView.hidden = next !== 'results';
    editorView.hidden = next !== 'edit';
    compareView.hidden = next !== 'compare';
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    focus?.focus({ preventScroll: true });
    // Lets the page fill an ad box that has just become visible (the one under the results).
    window.dispatchEvent(new CustomEvent('frio:view', { detail: { view: next } }));
  }

  function readOptions(): ResizeOptions {
    const m = mode();
    const opts: ResizeOptions = {
      ...DEFAULT_OPTIONS,
      mode: m,
      unit: unitSelect.value as LengthUnit,
      dpi: Math.min(1200, Math.max(30, dpiInput.valueAsNumber || 96)),
      fit: fitSelect.value as FitMode,
      format: formatSelect.value as FormatChoice,
      quality: qualityInput.valueAsNumber || 85,
      targetBytes: targetBytes(),
      exactSize: targetToggle.checked && exactToggle.checked,
      // a size the visitor chose is kept to the pixel; a filled-in one may shrink to meet a file size
      keepDimensions: m === 'percent' || (m === 'dimensions' && !sizeAuto),
      sharpPixels: sharpToggle.checked,
      // unless the quality was chosen, a JPG or WebP that is not made larger never comes out heavier than it came in
      noGrow: !qualityTouched,
    };
    if (m === 'percent') opts.percent = percentInput.valueAsNumber;
    if (m === 'dimensions') {
      const w = lengthOf(widthInput);
      const h = lengthOf(heightInput);
      if (lockInput.checked) {
        // Locked: only the side the user typed last decides the size; the other follows each image's own ratio.
        if (lockedSide === 'w') opts.width = Number.isFinite(w) ? w : undefined;
        else opts.height = Number.isFinite(h) ? h : undefined;
        if (opts.width === undefined && opts.height === undefined) {
          opts.width = Number.isFinite(w) ? w : undefined;
          opts.height = Number.isFinite(h) ? h : undefined;
        }
      } else {
        opts.width = Number.isFinite(w) ? w : undefined;
        opts.height = Number.isFinite(h) ? h : undefined;
      }
    }
    // "Original size": nothing was typed or picked and the fields are empty, so each picture keeps its own width and height
    if (m === 'dimensions' && sizeAuto && !(opts.width! > 0) && !(opts.height! > 0)) opts.mode = 'keep';
    // Print resolution saved in the file: the one typed under "More options", else the DPI of a size given in cm, mm or inches.
    const typedDpi = fileDpiInput.valueAsNumber;
    if (typedDpi > 0) opts.writeDpi = clampDpi(typedDpi);
    else if (m === 'dimensions' && opts.unit !== 'px') opts.writeDpi = clampDpi(opts.dpi);
    return opts;
  }

  // --- the size of the pictures in Width and Height ------------------------------------------
  /** Shows a picture's own size in Width and Height (in the chosen unit), so the button works without typing anything. */
  function fillSize(width: number, height: number) {
    const unit = unitSelect.value as LengthUnit;
    const dpi = Math.min(1200, Math.max(30, dpiInput.valueAsNumber || (unit === 'px' ? 96 : 300)));
    for (const [input, px] of [[widthInput, width], [heightInput, height]] as const) {
      input.value = String(fromPixels(px, unit, dpi));
      input.dataset.exact = String(fromPixelsExact(px, unit, dpi));
      input.dataset.shown = input.value;
    }
    lockedSide = 'w';
  }

  function emptySize() {
    for (const input of [widthInput, heightInput]) {
      input.value = '';
      delete input.dataset.exact;
    }
  }

  /**
   * Fills Width and Height when every picture has the same size (one picture, usually). With different sizes the fields stay
   * empty: filling in the first picture's width would stretch or shrink all the others to it.
   */
  function autoSize() {
    if (!sizeAuto || mode() !== 'dimensions' || (presetSelect.value && presetSelect.value !== ORIGINAL)) return;
    if (items.some((item) => item.width === undefined)) return; // still reading
    const readable = items.filter((item) => item.width! > 0);
    const first = readable[0];
    if (first && readable.every((item) => item.width === first.width && item.height === first.height)) fillSize(first.width!, first.height!);
    else emptySize();
  }

  // --- the line under the main button --------------------------------------------------------
  /** What pressing the button will do, in a few words: size, file-size limit, format. */
  function summary(): string {
    const m = mode();
    const parts: string[] = [];
    if (m === 'percent') parts.push(ltr(`${percentInput.value || '?'}%`));
    else if (m === 'keep') parts.push(tx('options.modeKeep'));
    else {
      const width = widthInput.value;
      const height = heightInput.value;
      if (width || height) parts.push(ltr(`${width || '–'} × ${height || '–'} ${unitSelect.value}`));
      else if (sizeAuto) parts.push(tx('options.presetOriginal')); // pictures of different sizes: each keeps its own
      else return tx('errors.invalid-size');
    }
    if (targetToggle.checked && targetValue.value) parts.push(ltr(`${exactToggle.checked ? '=' : '≤'} ${targetValue.value} ${targetUnit.value}`));
    const format = formatSelect.value as FormatChoice;
    parts.push(format === 'original' ? tx('options.formatOriginal') : FORMAT_LABEL[format]);
    return parts.join(' · ');
  }

  /** With no preset chosen the dropdown says "Original size" while the pictures keep their own size, else "Custom size". */
  function showSizeChoice() {
    if (presetSelect.value && presetSelect.value !== ORIGINAL) return; // a preset stays shown
    presetSelect.value = mode() === 'keep' || (mode() === 'dimensions' && sizeAuto) ? ORIGINAL : '';
  }

  function refreshQuick() {
    showSizeChoice();
    quick.hidden = items.length === 0;
    quickRun.disabled = items.length === 0 || running;
    if (items.length > 0) quickSummary.textContent = summary();
  }

  // --- options UI ---------------------------------------------------------------------------
  function refreshOptionsUI() {
    const m = mode();
    q('[data-panel="dimensions"]').hidden = m !== 'dimensions';
    q('[data-panel="percent"]').hidden = m !== 'percent';
    const physical = unitSelect.value !== 'px';
    dpiField.hidden = !physical || m !== 'dimensions';
    fitField.hidden = lockInput.checked || m !== 'dimensions';
    const isPng = formatSelect.value === 'png';
    pngNote.hidden = !(isPng && targetToggle.checked);
    const useTarget = targetToggle.checked;
    targetRow.hidden = !useTarget;
    exactRow.hidden = !useTarget;
    exactNote.hidden = !useTarget || !exactToggle.checked;
    targetNote.hidden = !useTarget || isPng || exactToggle.checked;
    qualityField.hidden = isPng || useTarget;
    qualityOut.textContent = String(qualityInput.valueAsNumber || 85);
    runButton.disabled = items.length === 0 || running;
    refreshQuick();
  }

  /**
   * The value of a width/height field. After a unit change the field shows a number rounded to 2 decimals but remembers
   * the exact length; while the shown number is untouched, the exact one is used (so 500 px stays 500 px in inches).
   */
  function lengthOf(input: HTMLInputElement): number {
    const exact = Number(input.dataset.exact);
    if (input.dataset.exact !== undefined && Number.isFinite(exact) && input.value === input.dataset.shown) return exact;
    return input.valueAsNumber;
  }

  /** Keep the other side in sync when the aspect ratio is locked. */
  function syncLocked() {
    if (!lockInput.checked || !aspect) return;
    const unit = unitSelect.value as LengthUnit;
    if (lockedSide === 'w') {
      const w = lengthOf(widthInput);
      heightInput.value = Number.isFinite(w) ? String(lockedCounterpart(w, 1, aspect, unit)) : '';
    } else {
      const h = lengthOf(heightInput);
      widthInput.value = Number.isFinite(h) ? String(lockedCounterpart(h, aspect, 1, unit)) : '';
    }
  }

  widthInput.addEventListener('input', () => {
    lockedSide = 'w';
    sizeAuto = false;
    presetSelect.value = '';
    syncLocked();
    refreshQuick();
  });
  heightInput.addEventListener('input', () => {
    lockedSide = 'h';
    sizeAuto = false;
    presetSelect.value = '';
    syncLocked();
    refreshQuick();
  });
  lockInput.addEventListener('change', () => {
    syncLocked();
    refreshOptionsUI();
  });
  modeRadios.forEach((r) =>
    r.addEventListener('change', () => {
      autoSize();
      refreshOptionsUI();
    }),
  );
  dpiInput.addEventListener('input', () => {
    autoSize(); // a filled-in size in cm or inches follows the DPI
    refreshQuick();
  });
  // anything that changes what the button will do is shown in the line under it
  for (const input of [percentInput, targetValue]) input.addEventListener('input', refreshQuick);
  targetUnit.addEventListener('change', refreshQuick);
  fitSelect.addEventListener('change', () => (presetSelect.value = ''));
  qualityInput.addEventListener('input', () => {
    qualityTouched = true;
    refreshOptionsUI();
  });
  formatSelect.addEventListener('change', refreshOptionsUI);
  targetToggle.addEventListener('change', refreshOptionsUI);
  exactToggle.addEventListener('change', refreshOptionsUI);

  // a popular size: exactly that many pixels (crop to fill, so nothing is stretched)
  qa<HTMLButtonElement>('[data-popular]').forEach((chip) =>
    chip.addEventListener('click', () => {
      const [width, height] = chip.dataset.popular!.split('x');
      modeRadios.forEach((r) => (r.checked = r.value === 'dimensions'));
      unitSelect.value = 'px';
      currentUnit = 'px';
      delete widthInput.dataset.exact;
      delete heightInput.dataset.exact;
      widthInput.value = width!;
      heightInput.value = height!;
      lockInput.checked = false;
      fitSelect.value = 'crop';
      sizeAuto = false;
      presetSelect.value = '';
      presetHint.hidden = true;
      clearRunError();
      refreshOptionsUI();
    }),
  );

  unitSelect.addEventListener('change', () => {
    const next = unitSelect.value as LengthUnit;
    // Leaving pixels for a physical unit: a low screen DPI (96) would make the output ~3x bigger than intended
    // when the size is later printed, so switch to print DPI first and convert with that value.
    const dpi = dpiForUnitChange(currentUnit, next, dpiInput.valueAsNumber || 300);
    // Keep the same pixel size when the unit changes (e.g. 1080 px -> 9.14 cm at 300 DPI).
    for (const input of [widthInput, heightInput]) {
      const v = lengthOf(input);
      if (!Number.isFinite(v)) continue;
      const px = toPixels(v, currentUnit, dpi);
      input.value = String(fromPixels(px, next, dpi));
      // remember the exact length behind the rounded number that is shown
      input.dataset.exact = String(fromPixelsExact(px, next, dpi));
      input.dataset.shown = input.value;
    }
    dpiInput.value = String(dpi);
    currentUnit = next;
    autoSize(); // a filled-in size is worked out again from the picture, in the new unit
    refreshOptionsUI();
  });

  // --- presets ------------------------------------------------------------------------------
  function applyPreset(id: string) {
    const preset = findPreset(id);
    presetSelect.value = preset || id === ORIGINAL ? id : '';
    presetHint.hidden = !preset || !/^(passport|visa|pan)/.test(id);
    clearRunError();
    if (id === ORIGINAL) {
      // back to the pictures' own size; the format and a file-size limit stay as they are set
      sizeAuto = true;
      if (mode() === 'percent') modeRadios.forEach((r) => (r.checked = r.value === 'dimensions'));
      lockInput.checked = true;
      lockedSide = 'w';
      emptySize();
      autoSize();
      refreshOptionsUI();
      return;
    }
    if (!preset) {
      // "Custom size": the visitor types the numbers, so the fields must be there and are no longer filled in
      sizeAuto = false;
      if (mode() === 'keep') modeRadios.forEach((r) => (r.checked = r.value === 'dimensions'));
      refreshOptionsUI();
      return;
    }
    if (preset.kind === 'size') sizeAuto = false; // the preset's size stays, whatever pictures are added

    if (preset.kind === 'target') {
      modeRadios.forEach((r) => (r.checked = r.value === 'keep'));
      targetToggle.checked = true;
      if (preset.kb >= 1024) {
        targetValue.value = String(preset.kb / 1024);
        targetUnit.value = 'MB';
      } else {
        targetValue.value = String(preset.kb);
        targetUnit.value = 'KB';
      }
      if (formatSelect.value === 'original' || formatSelect.value === 'png') formatSelect.value = 'jpeg';
    } else {
      modeRadios.forEach((r) => (r.checked = r.value === 'dimensions'));
      targetToggle.checked = false;
      unitSelect.value = preset.unit;
      currentUnit = preset.unit;
      dpiInput.value = String(preset.unit === 'px' ? 96 : preset.dpi);
      delete widthInput.dataset.exact; // a preset sets fresh values: forget any exact length remembered from a unit change
      delete heightInput.dataset.exact;
      widthInput.value = String(preset.width);
      heightInput.value = preset.height ? String(preset.height) : '';
      const both = preset.height !== undefined;
      lockInput.checked = !both;
      lockedSide = 'w';
      fitSelect.value = preset.fit;
      if (preset.format) formatSelect.value = preset.format;
      syncLocked();
    }
    refreshOptionsUI();
  }
  presetSelect.addEventListener('change', () => applyPreset(presetSelect.value));

  // --- choosing the download format after resizing ------------------------------------------
  const FORMAT_LABEL: Record<OutputFormat, string> = { jpeg: 'JPG', png: 'PNG', webp: 'WebP' };
  /** Converted copies already made, so downloading the same format twice doesn't re-encode. */
  const converted = new Map<string, ConvertedFile>();

  function chosenFormat(item: ToolItem): OutputFormat | null {
    const value = saveAsSelect.value as OutputFormat | '';
    return value || item.result?.format || null;
  }

  function downloadLabel(item: ToolItem): string {
    const format = chosenFormat(item);
    return format ? `${tx('actions.download')} · ${FORMAT_LABEL[format]}` : tx('actions.download');
  }

  /** The file to save for this item: the resized result, or a re-encoded copy in the chosen format. */
  async function fileFor(item: ToolItem): Promise<ConvertedFile> {
    const result = item.result!;
    const format = chosenFormat(item)!;
    if (format === result.format) return { blob: result.blob, name: result.name, format };

    const quality = Math.min(1, Math.max(0.1, (qualityInput.valueAsNumber || 90) / 100));
    const key = `${item.id}:${format}:${runTarget ?? 0}:${runExact}:${quality}:${runDpi ?? 0}`;
    const cached = converted.get(key);
    if (cached) return cached;

    const encoder = createEncoder();
    try {
      // The file-size limit used for this run still applies when another format is chosen (JPG and WebP:
      // the quality is searched again; PNG cannot be reduced, so say so).
      const file = await convertResult(result, format, encoder, { quality, targetBytes: runTarget, exactSize: runExact, dpi: runDpi });
      if (runTarget && format === 'png') {
        showResultsAlert(tx('results.limitNote'));
        conversionNote = true;
      } else if (file.reachedTarget === false) {
        showResultsAlert(tx('result.targetMissed', { target: ltr(formatBytes(lang, runTarget!)), size: ltr(formatBytes(lang, file.blob.size)) }));
        conversionNote = true;
      }
      converted.set(key, file);
      return file;
    } finally {
      encoder.dispose();
    }
  }

  async function downloadOne(item: ToolItem, button: HTMLButtonElement) {
    if (!item.result) return;
    const original = button.textContent;
    button.disabled = true;
    button.textContent = tx('actions.working');
    try {
      const file = await fileFor(item);
      downloadBlob(file.blob, file.name);
    } catch {
      showResultsAlert(tx('errors.encode-failed'));
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  // --- rows (setup) and cards (results) -----------------------------------------------------
  function percentText(saved: number): { text: string; smaller: boolean } {
    const smaller = saved > 0.005;
    const percent = ltr(`${Math.round(Math.abs(saved) * 100)}%`);
    return { text: tx(smaller ? 'result.smaller' : 'result.larger', { percent }), smaller };
  }

  function revokePreview(item: ToolItem) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    item.previewUrl = undefined;
    item.previewQueued = false;
  }

  /**
   * The picture of a big result card: the result scaled down to a sharp preview (the card is at most a few hundred pixels wide,
   * but the 160 px thumbnail of the original is far too small for it and looked very blurry). The download is never touched:
   * it is always the full-size result. Without a preview (the browser cannot decode it) the thumbnail stays.
   */
  async function makePreview(item: ToolItem) {
    const result = item.result;
    if (!result || item.status !== 'done' || item.previewUrl || !items.includes(item)) return;
    try {
      const { width, height } = previewSize(result.width, result.height, previewEdge(items.length));
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(result.blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      } catch {
        bitmap = await createImageBitmap(result.blob); // a browser without the resize options
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      // JPEG stays JPEG; anything else may have transparent parts, which WebP keeps (a browser that cannot write WebP gives a PNG)
      const type = result.blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
      canvas.width = 0;
      // the card may have been removed, or the images resized again, while this was working
      if (blob && items.includes(item) && item.result === result && !item.previewUrl) {
        item.previewUrl = URL.createObjectURL(blob);
        updateCard(item);
      }
    } catch {
      /* no preview: the thumbnail stays */
    }
  }

  function updateRow(item: ToolItem) {
    const el = item.el;
    if (!el) return;
    (el.querySelector('[data-name]') as HTMLElement).textContent = item.file.name;
    const dimensions = item.width ? `${ltr(`${formatNumber(lang, item.width, 0)} × ${formatNumber(lang, item.height!, 0)} px`)} · ` : '';
    (el.querySelector('[data-meta]') as HTMLElement).textContent = dimensions + formatBytes(lang, item.file.size);
    (el.querySelector('[data-remove]') as HTMLElement).setAttribute('aria-label', tx('files.remove', { name: item.file.name }));
    const edit = el.querySelector<HTMLButtonElement>('[data-edit]')!;
    edit.setAttribute('aria-label', tx('actions.edit', { name: item.file.name }));
    edit.title = tx('edit.title');
    edit.disabled = item.width === 0; // a file the browser cannot read cannot be cropped
  }

  function updateCard(item: ToolItem) {
    const card = item.card;
    if (!card) return;
    const $ = (selector: string) => card.querySelector(selector) as HTMLElement;
    card.dataset.state = item.status;
    $('[data-name]').textContent = item.file.name;
    $('[data-name]').title = item.file.name;
    $('[data-status]').textContent = tx(`status.${item.status}`);

    const done = item.status === 'done' && item.result;
    const dims = $('[data-dims]');
    const meta = $('[data-meta]');
    const sizes = $('[data-sizes]');
    const badge = $('[data-badge]');
    const download = $('[data-download]') as HTMLButtonElement;
    const img = card.querySelector('img') as HTMLImageElement;

    if (done) {
      const r = item.result!;
      const saved = 1 - r.outputBytes / Math.max(1, r.originalBytes);
      const change = percentText(saved);
      dims.textContent = `${formatNumber(lang, r.width, 0)} × ${formatNumber(lang, r.height, 0)} px`;
      meta.hidden = true;
      sizes.hidden = false;
      $('[data-size-before]').textContent = formatBytes(lang, r.originalBytes);
      $('[data-size-after]').textContent = formatBytes(lang, r.outputBytes);
      badge.hidden = false;
      badge.textContent = change.text;
      badge.classList.toggle('rcard__badge--larger', !change.smaller);
      download.hidden = false;
      download.textContent = downloadLabel(item);
      if (!item.previewUrl) {
        if (showsResultAsIs(r.width, r.height)) {
          item.previewUrl = URL.createObjectURL(r.blob);
        } else if (!item.previewQueued) {
          item.previewQueued = true; // meanwhile the thumbnail shows
          previewChain = previewChain.then(() => makePreview(item));
        }
      }
      const source = item.previewUrl ?? item.thumbUrl;
      if (source && img.src !== source) img.src = source;
      img.style.imageRendering = runSharp ? 'pixelated' : '';
    } else {
      dims.textContent = '';
      sizes.hidden = true;
      badge.hidden = true;
      download.hidden = true;
      meta.hidden = false;
      meta.textContent = formatBytes(lang, item.file.size);
      if (item.thumbUrl && img.src !== item.thumbUrl) img.src = item.thumbUrl;
    }

    $('[data-compare-open]').hidden = !done;

    const err = $('[data-error]');
    let message = '';
    if (item.status === 'error') message = tx(`errors.${item.error ?? 'encode-failed'}`);
    else if (done && item.result!.reachedTarget === false) {
      const target = runTarget;
      message = tx('result.targetMissed', {
        target: target ? formatBytes(lang, target) : '',
        size: formatBytes(lang, item.result!.outputBytes),
      });
    }
    err.hidden = !message;
    err.textContent = message;

    const remove = $('[data-remove]') as HTMLButtonElement;
    remove.setAttribute('aria-label', tx('files.remove', { name: item.file.name }));
    remove.disabled = item.status === 'processing';
  }

  /** Build one card per image for the results view. */
  function buildCards() {
    grid.replaceChildren();
    for (const item of items) {
      const card = cardTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
      item.card = card;
      card.dataset.id = String(item.id);
      card.querySelector('[data-remove]')!.addEventListener('click', () => removeItem(item));
      card.querySelector('[data-download]')!.addEventListener('click', (event) => {
        void downloadOne(item, event.currentTarget as HTMLButtonElement);
      });
      card.querySelector('[data-compare-open]')!.addEventListener('click', () => void openCompare(item));
      grid.appendChild(card);
      updateCard(item);
    }
  }

  /** True while the results alert shows a note about a converted download (PNG limit, target missed). */
  let conversionNote = false;

  /** Progress header, totals and toolbar state of the results view. */
  function refreshResults() {
    const p = batchProgress(items);
    const doneItems = items.filter((i) => i.status === 'done' && i.result);

    progress.hidden = !running;
    const percent = Math.round(p.fraction * 100);
    progressBar.style.width = `${percent}%`;
    progressMeter.setAttribute('aria-valuenow', String(percent));
    // "x of y done" counts only images that really finished; failures and cancelled images are not "done".
    resultsSub.textContent =
      doneItems.length === p.total && !running
        ? tx('result.finished')
        : doneItems.length > 0 || running
          ? tx('result.summary', { done: ltr(String(doneItems.length)), total: ltr(String(p.total)) })
          : '';

    if (doneItems.length > 0) {
      const before = doneItems.reduce((sum, i) => sum + i.result!.originalBytes, 0);
      const after = doneItems.reduce((sum, i) => sum + i.result!.outputBytes, 0);
      const change = percentText(1 - after / Math.max(1, before));
      resultsTotal.hidden = false;
      resultsTotal.textContent = `${tx('results.total', { before: ltr(formatBytes(lang, before)), after: ltr(formatBytes(lang, after)) })} (${change.text})`;
    } else {
      resultsTotal.hidden = true;
    }

    if (!running && p.finished === p.total && doneItems.length === 0 && p.total > 0 && items.some((i) => i.status === 'error')) {
      showResultsAlert(tx('results.allFailed'));
    } else if (resultsAlert.textContent === tx('results.allFailed')) {
      showResultsAlert(null); // images were removed or a new run started: the "nothing worked" message no longer applies
    }

    cancelButton.hidden = !running;
    backButton.hidden = running;
    startOverButton.hidden = running;
    downloadGroup.hidden = running || doneItems.length === 0;
    downloadAllButton.hidden = doneItems.length < 2;
    nextGroup.hidden = running || doneItems.length === 0;
  }

  // --- the list of added images (setup view) -------------------------------------------------
  function refreshList() {
    const has = items.length > 0;
    root.classList.toggle('has-files', has);
    filesBox.hidden = !has;
    filesTitle.textContent = tx('files.title', { count: items.length });
    refreshOptionsUI();
  }

  async function makeThumb(item: ToolItem) {
    try {
      const file = item.file;
      // light backdrop so transparent images don't turn black in the thumbnail
      const blob = await makeThumbnail(file, thumbnailEdge(items.length), '#f1f4f9', (width, height) => {
        if (item.file !== file || !items.includes(item)) return; // cropped or removed meanwhile
        item.width = width;
        item.height = height;
        updateRow(item);
        // The first readable image defines the locked aspect ratio. If it cannot be read, makeThumbnail throws (caught below)
        // and the next image gets its turn.
        if (item.el && aspect === null) {
          aspect = height / width;
          aspectSource = item;
          syncLocked();
        }
        autoSize();
        refreshQuick();
      });
      if (blob && items.includes(item) && item.file === file) {
        item.thumbUrl = URL.createObjectURL(blob);
        const rowImg = item.el?.querySelector('img');
        if (rowImg) rowImg.src = item.thumbUrl;
        updateCard(item); // a card may already exist (thumbnail finished after the run started)
      }
    } catch {
      /* no thumbnail: the row still works */
      if (item.width === undefined && items.includes(item)) {
        item.width = 0; // unreadable: it does not hold back the size of the others
        updateRow(item);
        autoSize();
        refreshQuick();
      }
    }
  }

  function addFiles(files: ArrayLike<File>) {
    if (running) return; // don't change the batch while it is being processed
    showNotice(null);
    const all = Array.from(files);
    const incoming = all.filter((f) => looksLikeImage(f));
    const skipped = all.length - incoming.length;
    const room = Math.max(0, MAX_FILES - items.length);
    const accepted = incoming.slice(0, room);
    const tooMany = incoming.length - accepted.length;

    // Tell the visitor about everything that was not added instead of dropping it silently.
    const notes: string[] = [];
    if (accepted.length === 0 && tooMany === 0 && all.length > 0) notes.push(tx('drop.none'));
    else if (skipped > 0) notes.push(tx('drop.skipped', { count: skipped }));
    if (tooMany > 0) notes.push(tx('drop.tooMany', { max: MAX_FILES }));
    if (notes.length > 0) showNotice(notes.join(' '));
    if (accepted.length === 0) return;

    // Dropping new images while looking at results (or cropping, or comparing) goes back to the setup view with them added.
    if (view !== 'setup') {
      leaveViews();
      setView('setup');
    }
    const created = createItems(accepted, nextId) as ToolItem[];
    nextId += created.length;
    for (const item of created) {
      const node = rowTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
      item.el = node;
      node.dataset.id = String(item.id);
      node.querySelector('[data-remove]')!.addEventListener('click', () => removeItem(item));
      node.querySelector('[data-edit]')!.addEventListener('click', () => void openEditor(item));
      list.appendChild(node);
      items.push(item);
      updateRow(item);
      thumbChain = thumbChain.then(() => makeThumb(item));
    }
    refreshList();
  }

  function removeItem(item: ToolItem) {
    if (item.status === 'processing') return;
    const index = items.indexOf(item);
    if (index < 0) return;
    items.splice(index, 1);
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    revokePreview(item);
    item.el?.remove();
    item.card?.remove();
    if (items.length === 0) {
      startOver();
      return;
    }
    if (item === aspectSource) {
      // The locked ratio came from the removed image: take it from the next readable one.
      aspect = null;
      aspectSource = null;
      thumbChain = thumbChain.then(() => ensureAspect());
    }
    autoSize();
    refreshList();
    if (view === 'results') refreshResults();
  }

  async function ensureAspect() {
    for (const candidate of items) {
      if (aspect !== null) return;
      try {
        const bitmap = await createImageBitmap(candidate.file, { imageOrientation: 'from-image' });
        aspect = bitmap.height / bitmap.width;
        aspectSource = candidate;
        bitmap.close();
        syncLocked();
        return;
      } catch {
        /* not readable: try the next one */
      }
    }
  }

  function clearAll() {
    abort?.abort();
    for (const item of items) {
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
      revokePreview(item);
    }
    items.length = 0;
    list.replaceChildren();
    grid.replaceChildren();
    converted.clear();
    aspect = null;
    aspectSource = null;
    if (sizeAuto) emptySize(); // the filled-in size belonged to the removed pictures (a typed one stays)
    leaveViews();
    showNotice(null);
    showResultsAlert(null);
    clearRunError();
    refreshList();
  }

  function startOver() {
    clearAll();
    setView('setup');
  }

  /** Frees what the crop and compare views were holding. */
  function leaveViews() {
    editing = null;
    comparing = null;
    editor.close();
    compare.close();
  }

  // --- crop and rotate -------------------------------------------------------------------------
  async function openEditor(item: ToolItem) {
    if (running || !items.includes(item)) return;
    editing = item;
    editorReset.hidden = !item.original;
    showNotice(null);
    setView('edit', editorTitle);
    try {
      await editor.open(item.file, item.file.name);
    } catch {
      if (editing !== item) return;
      leaveViews();
      setView('setup');
      showNotice(tx('errors.decode-failed'));
    }
  }

  function closeEditor() {
    const item = editing;
    leaveViews();
    setView('setup');
    refreshList();
    item?.el?.querySelector<HTMLButtonElement>('[data-edit]')?.focus({ preventScroll: true });
  }

  /** Puts another file in an item's place (after a crop, an undo, or to carry on with a result) and reads it again. */
  function replaceFile(item: ToolItem, file: File) {
    item.file = file;
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    item.thumbUrl = undefined;
    revokePreview(item);
    item.result = undefined;
    item.error = undefined;
    item.message = undefined;
    item.status = 'queued';
    item.width = undefined;
    item.height = undefined;
    item.el?.querySelector('img')?.removeAttribute('src');
    converted.clear();
    if (item === aspectSource || aspect === null) {
      aspect = null;
      aspectSource = null;
    }
    updateRow(item);
    thumbChain = thumbChain.then(() => makeThumb(item));
  }

  // --- before and after ------------------------------------------------------------------------
  async function openCompare(item: ToolItem) {
    if (!item.result) return;
    comparing = item;
    showResultsAlert(null);
    setView('compare', compareTitle);
    try {
      await compare.open(item.file, item.result.blob, item.file.name, runSharp);
    } catch {
      if (comparing !== item) return;
      closeCompare();
      showResultsAlert(tx('errors.decode-failed'));
    }
  }

  function closeCompare() {
    const item = comparing;
    leaveViews();
    setView('results');
    refreshResults();
    item?.card?.querySelector<HTMLButtonElement>('[data-compare-open]')?.focus({ preventScroll: true });
  }

  // --- carrying on with the results ------------------------------------------------------------
  const EXTENSION: Record<OutputFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

  /** The results become the pictures, with a file-size limit of about half the biggest one ready to be changed. */
  function compressMore() {
    const finished = items.filter((i) => i.status === 'done' && i.result);
    if (running || finished.length === 0) return;
    const biggest = Math.max(...finished.map((i) => i.result!.outputBytes));
    const anyPng = finished.some((i) => i.result!.format === 'png');
    for (const item of [...items]) {
      if (finished.includes(item)) continue;
      items.splice(items.indexOf(item), 1);
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
      revokePreview(item);
      item.el?.remove();
    }
    aspect = null;
    aspectSource = null;
    sizeAuto = true;
    emptySize();
    for (const item of finished) {
      const result = item.result!;
      item.original = undefined;
      replaceFile(item, new File([result.blob], `${baseName(item.file.name)}.${EXTENSION[result.format]}`, { type: result.blob.type }));
    }
    grid.replaceChildren();
    for (const item of items) item.card = undefined;
    presetSelect.value = '';
    presetHint.hidden = true;
    modeRadios.forEach((r) => (r.checked = r.value === 'keep'));
    targetToggle.checked = true;
    const half = Math.max(5, Math.round(biggest / 2000));
    targetValue.value = half >= 1000 ? String(Math.round(half / 100) / 10) : String(half);
    targetUnit.value = half >= 1000 ? 'MB' : 'KB';
    // a PNG cannot be made to fit a limit
    if (formatSelect.value === 'png' || (formatSelect.value === 'original' && anyPng)) formatSelect.value = 'jpeg';
    clearRunError();
    showResultsAlert(null);
    setView('setup');
    refreshList();
  }

  /** All results in one PDF (A4, one picture per page), made here on the device. */
  async function makePdf() {
    const finished = items.filter((i) => i.status === 'done' && i.result);
    if (running || finished.length === 0 || makePdfButton.disabled) return;
    const original = makePdfButton.textContent;
    makePdfButton.disabled = true;
    makePdfButton.textContent = tx('actions.working');
    showResultsAlert(null);
    try {
      const pages = finished.slice(0, MAX_PDF_PAGES);
      const pictures = [];
      for (const item of pages) pictures.push(await toPdfPicture(item.result!.blob, 0.92, 3508));
      const bytes = buildPdf(pictures, { pageSize: 'a4', orientation: 'auto', margin: 0 });
      const name = pages.length === 1 ? `${baseName(pages[0]!.file.name)}.pdf` : 'images.pdf';
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), name);
      if (finished.length > MAX_PDF_PAGES) showResultsAlert(tx('results.pdfLimit', { max: MAX_PDF_PAGES }));
    } catch {
      showResultsAlert(tx('errors.encode-failed'));
    } finally {
      makePdfButton.disabled = false;
      makePdfButton.textContent = original;
    }
  }

  // --- running ------------------------------------------------------------------------------
  async function run() {
    if (running || items.length === 0) return;
    showNotice(null);
    showResultsAlert(null);
    clearRunError();
    const options = readOptions();
    // Problems are shown right above the Resize button, with the field marked and focused.
    if (options.mode === 'dimensions' && !(options.width! > 0) && !(options.height! > 0)) {
      showRunError(tx('errors.invalid-size'), widthInput);
      return;
    }
    if (options.mode === 'percent' && !(options.percent! > 0)) {
      showRunError(tx('errors.invalid-size'), percentInput);
      return;
    }
    if (targetToggle.checked && options.targetBytes === undefined) {
      showRunError(tx('errors.invalid-limit'), targetValue);
      return;
    }

    running = true;
    runTarget = options.targetBytes;
    runExact = !!options.exactSize;
    runSharp = !!options.sharpPixels;
    runDpi = options.writeDpi;
    abort = new AbortController();
    const encoder: Encoder = createEncoder();
    currentEncoder = encoder;
    const batch = [...items]; // a snapshot: later changes to the list cannot disturb this run
    converted.clear(); // new results replace any earlier converted copies
    for (const item of items) {
      item.status = 'queued';
      item.result = undefined;
      item.error = undefined;
      item.message = undefined;
      revokePreview(item);
    }
    buildCards();
    setView('results', resultsTitle);
    refreshQuick();
    refreshResults();

    try {
      await runBatch(
        batch,
        options,
        (file, opts, signal) => processImage(file, opts, { encoder, signal }),
        {
          signal: abort.signal,
          onUpdate: (item) => {
            updateCard(item as ToolItem);
            refreshResults();
          },
        },
      );
    } finally {
      encoder.dispose();
      currentEncoder = null;
      running = false;
      abort = null;
    }

    for (const item of items) updateCard(item);
    refreshResults();
    refreshOptionsUI();
    const done = items.filter((i) => i.status === 'done').length;
    // Say what really happened: "all done" only when every image worked.
    say(done === items.length ? tx('result.finished') : tx('result.summary', { done, total: items.length }));
    if (done > 0) {
      // Used by the live "images resized" counter. Carries only a number.
      window.dispatchEvent(new CustomEvent('frio:resized', { detail: { count: done } }));
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void run();
  });
  cancelButton.addEventListener('click', () => {
    abort?.abort();
    // Also stop an encode that is already running (a big picture can take seconds): disposing the encoder ends it now.
    currentEncoder?.dispose();
  });
  backButton.addEventListener('click', () => {
    setView('setup');
    refreshList();
  });
  startOverButton.addEventListener('click', () => {
    startOver();
    resetOptions();
  });
  downloadAllButton.addEventListener('click', async () => {
    const finished = items.filter((i) => i.result);
    if (finished.length === 0) return;
    const original = downloadAllButton.textContent;
    downloadAllButton.disabled = true;
    downloadAllButton.textContent = tx('actions.working');
    try {
      const entries: { name: string; blob: Blob }[] = [];
      for (const item of finished) {
        const file = await fileFor(item);
        entries.push({ name: file.name, blob: file.blob });
      }
      downloadBlob(await zipFiles(entries), 'resized-images.zip');
    } catch {
      showResultsAlert(tx('errors.encode-failed'));
    } finally {
      downloadAllButton.disabled = false;
      downloadAllButton.textContent = original;
    }
  });
  saveAsSelect.addEventListener('change', () => {
    if (conversionNote) {
      showResultsAlert(null); // the note belonged to the previous choice; it comes back if the new one needs it
      conversionNote = false;
    }
    for (const item of items) updateCard(item);
  });
  q('[data-clear]').addEventListener('click', clearAll);

  // the main button under the drop zone and "Change settings" beside it
  quickRun.addEventListener('click', () => void run());
  q('[data-quick-change]').addEventListener('click', () => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    form.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    const first = [widthInput, percentInput, targetValue].find((field) => field.offsetParent !== null);
    (first ?? presetSelect).focus({ preventScroll: true });
  });
  for (const select of [formatSelect, presetSelect, fitSelect]) select.addEventListener('change', refreshQuick);
  fileDpiInput.addEventListener('input', clearRunError);

  // crop and rotate, before and after, and carrying on with the results
  const editor = initEditor(editorView, lang, {
    apply(file) {
      const item = editing;
      if (item && file && items.includes(item)) {
        item.original ??= item.file;
        replaceFile(item, file);
      }
      closeEditor();
    },
    failed() {
      closeEditor();
      showNotice(tx('errors.too-large'));
    },
  });
  const compare = initCompare(compareView, lang);
  q('[data-edit-cancel]').addEventListener('click', closeEditor);
  editorReset.addEventListener('click', () => {
    const item = editing;
    if (item?.original) {
      const original = item.original;
      item.original = undefined;
      replaceFile(item, original);
    }
    closeEditor();
  });
  q('[data-compare-close]').addEventListener('click', closeCompare);
  compressMoreButton.addEventListener('click', compressMore);
  makePdfButton.addEventListener('click', () => void makePdf());

  // --- adding files: picker, drag and drop (anywhere on the page), paste -------------------------
  // Mouse and touch: anywhere in the drop zone opens the picker. Keyboard and screen readers use the real button.
  chooseButton.addEventListener('click', () => fileInput.click());
  drop.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button, input')) return;
    fileInput.click();
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files) addFiles(fileInput.files);
    fileInput.value = '';
  });

  let dragDepth = 0;
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  // While files are dragged over the window, the whole window says where to let go (like TranscribeVid). The message sits
  // directly in <body>: a fixed box inside the page column would only cover that column.
  const overlay = root.querySelector<HTMLElement>('[data-drop-overlay]');
  if (overlay) document.body.append(overlay);
  const setOver = (on: boolean) => {
    drop.classList.toggle('is-over', on);
    if (overlay) overlay.hidden = !on;
  };
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    dragDepth++;
    setOver(true);
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setOver(false);
  });
  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    setOver(false);
    if (event.dataTransfer?.files) addFiles(event.dataTransfer.files);
  });
  document.addEventListener('paste', (event) => {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) addFiles(files);
  });

  // --- initial state ------------------------------------------------------------------------
  /** The settings this page opens with (a landing page may preselect a format, mode, unit or preset). */
  function applyPageSettings() {
    if (data.initialFormat && data.initialFormat !== 'original') formatSelect.value = data.initialFormat;
    if (data.initialMode) modeRadios.forEach((r) => (r.checked = r.value === data.initialMode));
    if (data.initialUnit) {
      unitSelect.value = data.initialUnit;
      currentUnit = data.initialUnit;
      if (data.initialDpi) dpiInput.value = String(data.initialDpi);
    }
    if (data.initialPreset) applyPreset(data.initialPreset);
  }
  /**
   * "Start over" begins afresh with the page's own settings, not those of the last pictures: "Compress more" leaves a
   * file-size limit switched on, which would otherwise apply to the next pictures without a word.
   */
  function resetOptions() {
    form.reset();
    sizeAuto = true;
    qualityTouched = false;
    lockedSide = 'w';
    currentUnit = 'px';
    delete widthInput.dataset.exact;
    delete heightInput.dataset.exact;
    presetHint.hidden = true;
    clearRunError();
    applyPageSettings();
    refreshOptionsUI();
  }
  applyPageSettings();
  if (more.open === false && data.initialMode === 'keep') more.open = true;
  resultsView.hidden = true;
  refreshOptionsUI();
  refreshList();
}
