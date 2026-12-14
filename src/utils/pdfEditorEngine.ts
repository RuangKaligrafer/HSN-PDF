import { degrees, PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { CropRect } from '../types/pdf';
import { loadImageElement } from './imageLoader';
import { sanitizeFileName } from './paperSizes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type ImageCropShape =
  | 'rect'
  | 'rounded'
  | 'circle'
  | 'pill'
  | 'hexagon'
  | 'diamond'
  | 'star';

export type ImageBlendMode = 'normal' | 'multiply' | 'darken' | 'screen';

export interface ExtractedPdfTextBlock {
  id: string;
  pageIndex: number;
  x: number; // PDF points from top-left
  y: number;
  width: number;
  height: number;
  text: string;
  fontSizePt: number;
  fontFamily: 'sans' | 'serif' | 'mono';
  bold: boolean;
  italic: boolean;
  sampleTextColor: string;
  sampleBgColor: string;
  detectedFontName: string;
}

export interface ExtractedPdfImageBlock {
  id: string;
  pageIndex: number;
  name: string;
  x: number; // PDF points from top-left
  y: number;
  width: number;
  height: number;
  dataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  sampleBgColor: string;
  cornerColor: string;
}

export interface PdfEditTextItem {
  id: string;
  pageIndex: number;
  sourceBlockId?: string;
  origCoverRect?: { x: number; y: number; width: number; height: number };
  origCoverBgColor?: string;
  x: number; // PDF points from top-left
  y: number;
  width: number;
  height: number;
  text: string;
  fontSizePt: number;
  fontFamily: 'sans' | 'serif' | 'mono';
  bold: boolean;
  italic: boolean;
  color: string;
  bgColor: string;
  hasBgCover: boolean;
  opacity: number;
}

export interface PdfEditImageItem {
  id: string;
  pageIndex: number;
  sourceImageId?: string;
  origCoverRect?: { x: number; y: number; width: number; height: number };
  origCoverBgColor?: string;
  name: string;
  x: number; // PDF points from top-left
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  dataUrl: string; // after freeform crop
  processedDataUrl?: string; // after shape crop + solid BG blending
  originalDataUrl: string;
  originalWidth: number;
  originalHeight: number;
  crop: CropRect;
  mimeType: string;
  cropShape: ImageCropShape;
  cornerRadiusPct: number; // 0..50 for 'rounded'
  blendMode: ImageBlendMode;
  removeSolidBg: boolean;
  removeBgColor: string;
  removeBgTolerance: number; // 0..100
  removeBgFeather: number; // 0..40
}

export interface PdfEditMaskItem {
  id: string;
  pageIndex: number;
  x: number; // PDF points from top-left
  y: number;
  width: number;
  height: number;
  color: string;
  opacity: number;
}

export interface PdfEditsState {
  textItems: PdfEditTextItem[];
  imageItems: PdfEditImageItem[];
  maskItems: PdfEditMaskItem[];
}

export interface EditablePdfPage {
  pageIndex: number;
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  renderDataUrl: string;
  thumbnailDataUrl: string;
  extractedTexts: ExtractedPdfTextBlock[];
  extractedImages: ExtractedPdfImageBlock[];
}

export interface LoadedEditablePdf {
  fileName: string;
  fileSize: number;
  originalBytes: Uint8Array;
  pages: EditablePdfPage[];
}

function hexToRgb255(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#ffffff').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 255, g: 255, b: 255 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function hexToRgbValues(hex: string): { r: number; g: number; b: number } {
  const { r, g, b } = hexToRgb255(hex);
  return { r: r / 255, g: g / 255, b: b / 255 };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Samples ~20 perimeter pixels tightly outside a bounding box and computes the
 * median RGB so colored/off-white backgrounds match seamlessly with zero visible box.
 */
function samplePerimeterMedianHex(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  xPx: number,
  yPx: number,
  wPx: number,
  hPx: number
): string {
  try {
    const pad = 2;
    const x1 = Math.max(0, Math.min(canvasW - 1, Math.round(xPx - pad)));
    const y1 = Math.max(0, Math.min(canvasH - 1, Math.round(yPx - pad)));
    const x2 = Math.max(0, Math.min(canvasW - 1, Math.round(xPx + wPx + pad)));
    const y2 = Math.max(0, Math.min(canvasH - 1, Math.round(yPx + hPx + pad)));

    const coords: Array<[number, number]> = [];
    const steps = 5;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = Math.round(x1 + (x2 - x1) * t);
      const sy = Math.round(y1 + (y2 - y1) * t);
      coords.push([sx, y1], [sx, y2], [x1, sy], [x2, sy]);
    }

    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (const [cx, cy] of coords) {
      const px = ctx.getImageData(cx, cy, 1, 1).data;
      rs.push(px[0]);
      gs.push(px[1]);
      bs.push(px[2]);
    }

    return rgbToHex(median(rs), median(gs), median(bs));
  } catch {
    return '#ffffff';
  }
}

/**
 * Samples actual glyph ink color inside a text box by finding the highest-contrast
 * pixels relative to the sampled background color (accurately preserving navy, red,
 * dark slate, black, or white-on-dark text).
 */
function sampleTextInkHex(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  xPx: number,
  yPx: number,
  wPx: number,
  hPx: number,
  bgHex: string
): string {
  try {
    const sx = Math.max(0, Math.floor(xPx));
    const sy = Math.max(0, Math.floor(yPx));
    const sw = Math.max(1, Math.min(canvasW - sx, Math.ceil(wPx)));
    const sh = Math.max(1, Math.min(canvasH - sy, Math.ceil(hPx)));
    const imgData = ctx.getImageData(sx, sy, sw, sh).data;
    const bg = hexToRgb255(bgHex);

    const candidates: Array<{ dist: number; r: number; g: number; b: number }> = [];
    const step = Math.max(1, Math.floor((sw * sh) / 900));
    for (let i = 0; i < sw * sh; i += step) {
      const idx = i * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const dist = Math.hypot(r - bg.r, g - bg.g, b - bg.b);
      if (dist > 32) {
        candidates.push({ dist, r, g, b });
      }
    }

    if (candidates.length === 0) return '#0f172a';
    candidates.sort((a, b) => b.dist - a.dist);
    // Take the top 25% strongest ink stroke pixels to ignore anti-aliased fringes
    const topCount = Math.max(1, Math.ceil(candidates.length * 0.25));
    const top = candidates.slice(0, topCount);
    return rgbToHex(
      median(top.map((p) => p.r)),
      median(top.map((p) => p.g)),
      median(top.map((p) => p.b))
    );
  } catch {
    return '#0f172a';
  }
}

/**
 * Infers font family (sans/serif/mono), bold, and italic from PDF.js font styles & commonObjs.
 */
function detectFontMeta(
  page: pdfjsLib.PDFPageProxy,
  fontName: string | undefined,
  styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number }> | undefined
): {
  fontFamily: 'sans' | 'serif' | 'mono';
  bold: boolean;
  italic: boolean;
  detectedFontName: string;
} {
  let rawName = fontName || '';
  const styleFamily = fontName && styles?.[fontName]?.fontFamily ? styles[fontName].fontFamily || '' : '';

  try {
    if (fontName && page.commonObjs && page.commonObjs.has(fontName)) {
      const fontObj = page.commonObjs.get(fontName) as { name?: string; loadedName?: string } | undefined;
      if (fontObj?.name) {
        rawName = `${fontObj.name} ${rawName}`;
      }
    }
  } catch {
    // Ignore if font object is unavailable
  }

  const combined = `${rawName} ${styleFamily}`.toLowerCase();

  let fontFamily: 'sans' | 'serif' | 'mono' = 'sans';
  if (/courier|consolas|monaco|menlo|mono|typewriter|code/.test(combined)) {
    fontFamily = 'mono';
  } else if (
    /(times|georgia|garamond|cambria|palatino|minion|baskerville|book|century|serif)/.test(
      combined
    ) &&
    !/sans/.test(combined)
  ) {
    fontFamily = 'serif';
  }

  const bold =
    /(bold|black|heavy|demi|semi|extrabold|medium|700|800|900|[-_,]bd\b|[-_,]b\b)/.test(
      combined
    );
  const italic = /(italic|oblique|slant|[-_,]it\b|[-_,]i\b|[-_,]ob\b)/.test(combined);

  return {
    fontFamily,
    bold,
    italic,
    detectedFontName: rawName.trim() || styleFamily || 'Sans',
  };
}

/**
 * Extracts corner color of a data URL image so solid-background removal starts with
 * the image's real background color automatically.
 */
export async function sampleImageCornerColor(dataUrl: string): Promise<string> {
  try {
    const img = await loadImageElement(dataUrl);
    const canvas = document.createElement('canvas');
    const w = Math.min(120, Math.max(2, img.naturalWidth || img.width || 60));
    const h = Math.min(120, Math.max(2, img.naturalHeight || img.height || 60));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#ffffff';
    ctx.drawImage(img, 0, 0, w, h);

    const pts: Array<[number, number]> = [
      [1, 1],
      [w - 2, 1],
      [1, h - 2],
      [w - 2, h - 2],
    ];
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (const [px, py] of pts) {
      const d = ctx.getImageData(px, py, 1, 1).data;
      if (d[3] > 20) {
        rs.push(d[0]);
        gs.push(d[1]);
        bs.push(d[2]);
      }
    }
    if (rs.length === 0) return '#ffffff';
    return rgbToHex(median(rs), median(gs), median(bs));
  } catch {
    return '#ffffff';
  }
}

function buildShapePath(
  ctx: CanvasRenderingContext2D,
  shape: ImageCropShape,
  w: number,
  h: number,
  cornerRadiusPct: number
) {
  ctx.beginPath();
  if (shape === 'rect') {
    ctx.rect(0, 0, w, h);
    ctx.closePath();
    return;
  }

  if (shape === 'rounded') {
    const r = Math.min(w, h) * (Math.max(0, Math.min(50, cornerRadiusPct)) / 100);
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.quadraticCurveTo(w, 0, w, r);
    ctx.lineTo(w, h - r);
    ctx.quadraticCurveTo(w, h, w - r, h);
    ctx.lineTo(r, h);
    ctx.quadraticCurveTo(0, h, 0, h - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    return;
  }

  if (shape === 'pill') {
    const r = Math.min(w, h) / 2;
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.arcTo(w, 0, w, r, r);
    ctx.lineTo(w, h - r);
    ctx.arcTo(w, h, w - r, h, r);
    ctx.lineTo(r, h);
    ctx.arcTo(0, h, 0, h - r, r);
    ctx.lineTo(0, r);
    ctx.arcTo(0, 0, r, 0, r);
    ctx.closePath();
    return;
  }

  if (shape === 'circle') {
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }

  if (shape === 'diamond') {
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w, h / 2);
    ctx.lineTo(w / 2, h);
    ctx.lineTo(0, h / 2);
    ctx.closePath();
    return;
  }

  if (shape === 'hexagon') {
    const cx = w / 2;
    const cy = h / 2;
    const rx = w / 2;
    const ry = h / 2;
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 3) * i - Math.PI / 2;
      const px = cx + rx * Math.cos(angle);
      const py = cy + ry * Math.sin(angle);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    return;
  }

  if (shape === 'star') {
    const cx = w / 2;
    const cy = h / 2;
    const outerRx = w / 2;
    const outerRy = h / 2;
    const innerRx = outerRx * 0.42;
    const innerRy = outerRy * 0.42;
    for (let i = 0; i < 10; i++) {
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const rx = i % 2 === 0 ? outerRx : innerRx;
      const ry = i % 2 === 0 ? outerRy : innerRy;
      const px = cx + rx * Math.cos(angle);
      const py = cy + ry * Math.sin(angle);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
}

/**
 * Applies solid-color background knockout (with smooth edge feathering) AND
 * anti-aliased shape cropping, returning a crisp transparent PNG data URL.
 */
export async function processImageEffectsToDataUrl(params: {
  sourceDataUrl: string;
  cropShape: ImageCropShape;
  cornerRadiusPct: number;
  removeSolidBg: boolean;
  removeBgColor: string;
  removeBgTolerance: number;
  removeBgFeather: number;
}): Promise<string> {
  const {
    sourceDataUrl,
    cropShape,
    cornerRadiusPct,
    removeSolidBg,
    removeBgColor,
    removeBgTolerance,
    removeBgFeather,
  } = params;

  if (cropShape === 'rect' && !removeSolidBg) {
    return sourceDataUrl;
  }

  const img = await loadImageElement(sourceDataUrl);
  const w = Math.max(1, img.naturalWidth || img.width || 200);
  const h = Math.max(1, img.naturalHeight || img.height || 200);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceDataUrl;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  // 1. Solid Background Color Removal & Smooth Edge Blending
  if (removeSolidBg) {
    const target = hexToRgb255(removeBgColor);
    const hardCut = Math.max(0, removeBgTolerance) * 2.35;
    const featherZone = Math.max(1, removeBgFeather * 2.5);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 0) continue;
      const dr = data[i] - target.r;
      const dg = data[i + 1] - target.g;
      const db = data[i + 2] - target.b;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);

      if (dist <= hardCut) {
        data[i + 3] = 0;
      } else if (dist < hardCut + featherZone) {
        const t = (dist - hardCut) / featherZone;
        const smooth = t * t * (3 - 2 * t);
        data[i + 3] = Math.round(a * smooth);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // 2. Anti-aliased Shape Crop Mask
  if (cropShape !== 'rect') {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d');
    if (outCtx) {
      outCtx.save();
      buildShapePath(outCtx, cropShape, w, h, cornerRadiusPct);
      outCtx.clip();
      outCtx.drawImage(canvas, 0, 0);
      outCtx.restore();
      return outCanvas.toDataURL('image/png');
    }
  }

  return canvas.toDataURL('image/png');
}

/**
 * Extracts embedded images from a PDF page by tracing its operator list CTM stack.
 */
async function extractPageImages(
  page: pdfjsLib.PDFPageProxy,
  vp1: pdfjsLib.PageViewport,
  renderedCanvas: HTMLCanvasElement,
  renderedCtx: CanvasRenderingContext2D,
  renderScale: number,
  pageIndex: number
): Promise<ExtractedPdfImageBlock[]> {
  const results: ExtractedPdfImageBlock[] = [];
  try {
    const opList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];
    const seenBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = pdfjsLib.Util.transform(ctm, args as number[]);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageXObjectRepeat ||
        fn === OPS.paintImageMaskXObject
      ) {
        const m = pdfjsLib.Util.transform(vp1.transform, ctm);
        // Unit square corners [0,0], [1,0], [0,1], [1,1] transformed to viewport pt
        const pts = [
          [m[4], m[5]],
          [m[0] + m[4], m[1] + m[5]],
          [m[2] + m[4], m[3] + m[5]],
          [m[0] + m[2] + m[4], m[1] + m[3] + m[5]],
        ];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const minX = Math.max(0, Math.min(...xs));
        const minY = Math.max(0, Math.min(...ys));
        const maxX = Math.min(vp1.width, Math.max(...xs));
        const maxY = Math.min(vp1.height, Math.max(...ys));
        const w = maxX - minX;
        const h = maxY - minY;

        // Ignore tiny 1px spacer images or full-page scanned backgrounds (>96% area)
        const areaRatio = (w * h) / Math.max(1, vp1.width * vp1.height);
        if (w < 18 || h < 18 || areaRatio > 0.94) continue;

        // Deduplicate near-identical overlapping image draws
        const duplicate = seenBoxes.some(
          (b) =>
            Math.abs(b.x - minX) < 4 &&
            Math.abs(b.y - minY) < 4 &&
            Math.abs(b.w - w) < 6 &&
            Math.abs(b.h - h) < 6
        );
        if (duplicate) continue;
        seenBoxes.push({ x: minX, y: minY, w, h });

        // Crop clean high-res image patch from the rendered page canvas
        const sx = Math.max(0, Math.floor(minX * renderScale));
        const sy = Math.max(0, Math.floor(minY * renderScale));
        const sw = Math.max(1, Math.min(renderedCanvas.width - sx, Math.ceil(w * renderScale)));
        const sh = Math.max(1, Math.min(renderedCanvas.height - sy, Math.ceil(h * renderScale)));

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = sw;
        cropCanvas.height = sh;
        const cropCtx = cropCanvas.getContext('2d');
        if (!cropCtx) continue;
        cropCtx.drawImage(renderedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
        const dataUrl = cropCanvas.toDataURL('image/png');

        const bgHex = samplePerimeterMedianHex(
          renderedCtx,
          renderedCanvas.width,
          renderedCanvas.height,
          sx,
          sy,
          sw,
          sh
        );

        const cornerPx = cropCtx.getImageData(
          Math.min(sw - 1, 2),
          Math.min(sh - 1, 2),
          1,
          1
        ).data;
        const cornerColor = rgbToHex(cornerPx[0], cornerPx[1], cornerPx[2]);

        results.push({
          id: `p${pageIndex}-img-${results.length}`,
          pageIndex,
          name: `Gambar PDF #${results.length + 1}`,
          x: minX,
          y: minY,
          width: w,
          height: h,
          dataUrl,
          naturalWidth: sw,
          naturalHeight: sh,
          sampleBgColor: bgHex,
          cornerColor,
        });
      }
    }
  } catch {
    // Operator list parsing is best-effort
  }
  return results;
}

export async function loadPdfForEditing(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  onProgress?: (percent: number, label: string) => void
): Promise<LoadedEditablePdf> {
  onProgress?.(8, 'Membaca dokumen PDF...');
  const originalBytes = new Uint8Array(buffer.slice(0));
  const pdfJsCopy = new Uint8Array(buffer.slice(0));

  const loadingTask = pdfjsLib.getDocument({ data: pdfJsCopy });
  const doc = await loadingTask.promise;
  const numPages = doc.numPages;

  const pages: EditablePdfPage[] = [];

  for (let p = 1; p <= numPages; p++) {
    onProgress?.(
      12 + Math.round((p / numPages) * 84),
      `Menganalisis teks & gambar halaman ${p} dari ${numPages}...`
    );

    const page = await doc.getPage(p);
    const vp1 = page.getViewport({ scale: 1 });
    const renderScale = vp1.width > 900 ? 1.5 : 2.0;
    const renderVp = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(renderVp.width));
    canvas.height = Math.max(1, Math.round(renderVp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas tidak tersedia di browser.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: renderVp }).promise;
    const renderDataUrl = canvas.toDataURL('image/png');

    // Compact sidebar thumbnail
    const thumbCanvas = document.createElement('canvas');
    const thumbScale = Math.min(1, 220 / canvas.width);
    thumbCanvas.width = Math.max(1, Math.round(canvas.width * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(canvas.height * thumbScale));
    const thumbCtx = thumbCanvas.getContext('2d');
    if (thumbCtx) {
      thumbCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    }
    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);

    // Extract existing text items with REAL font family, weight, italic, and color
    const textContent = await page.getTextContent();
    const styles = textContent.styles as Record<
      string,
      { fontFamily?: string; ascent?: number; descent?: number }
    >;

    interface RawBox {
      x: number;
      y: number;
      width: number;
      height: number;
      baselineY: number;
      fontSizePt: number;
      text: string;
      fontFamily: 'sans' | 'serif' | 'mono';
      bold: boolean;
      italic: boolean;
      detectedFontName: string;
    }

    const rawBoxes: RawBox[] = [];
    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      if (!item.str || !item.str.trim()) continue;

      const tx = pdfjsLib.Util.transform(vp1.transform, item.transform as number[]);
      const fontSizePt = Math.max(
        5.5,
        Math.max(Math.hypot(tx[0], tx[1]), Math.hypot(tx[2], tx[3])) || item.height || 10
      );
      const x = tx[4];
      const baselineY = tx[5];
      const ascent = styles?.[item.fontName]?.ascent || 0.88;
      const descent = Math.abs(styles?.[item.fontName]?.descent || 0.22);
      const height = Math.max(fontSizePt * (ascent + descent), fontSizePt * 1.12, 8);
      const y = Math.max(0, baselineY - fontSizePt * ascent);
      const width = Math.max(
        item.width ? item.width : item.str.length * fontSizePt * 0.52,
        fontSizePt * 0.5
      );

      const fontMeta = detectFontMeta(page, item.fontName, styles);

      rawBoxes.push({
        x,
        y,
        width,
        height,
        baselineY,
        fontSizePt,
        text: item.str,
        fontFamily: fontMeta.fontFamily,
        bold: fontMeta.bold,
        italic: fontMeta.italic,
        detectedFontName: fontMeta.detectedFontName,
      });
    }

    rawBoxes.sort((a, b) => {
      if (Math.abs(a.baselineY - b.baselineY) > 3.5) return a.baselineY - b.baselineY;
      return a.x - b.x;
    });

    const merged: RawBox[] = [];
    for (const box of rawBoxes) {
      const prev = merged[merged.length - 1];
      const sameLine =
        prev &&
        Math.abs(prev.baselineY - box.baselineY) <= Math.max(3, box.fontSizePt * 0.3) &&
        Math.abs(prev.fontSizePt - box.fontSizePt) <= Math.max(2, prev.fontSizePt * 0.2) &&
        prev.fontFamily === box.fontFamily &&
        prev.bold === box.bold &&
        prev.italic === box.italic;
      const gap = prev ? box.x - (prev.x + prev.width) : 999;

      if (sameLine && gap >= -5 && gap <= Math.max(18, box.fontSizePt * 1.8)) {
        const needsSpace =
          gap > box.fontSizePt * 0.16 &&
          !prev.text.endsWith(' ') &&
          !box.text.startsWith(' ');
        prev.text = `${prev.text}${needsSpace ? ' ' : ''}${box.text}`;
        const newRight = Math.max(prev.x + prev.width, box.x + box.width);
        prev.x = Math.min(prev.x, box.x);
        prev.width = newRight - prev.x;
        prev.y = Math.min(prev.y, box.y);
        prev.height = Math.max(prev.height, box.height);
        prev.fontSizePt = Math.max(prev.fontSizePt, box.fontSizePt);
      } else {
        merged.push({ ...box });
      }
    }

    const extractedTexts: ExtractedPdfTextBlock[] = merged.map((m, idx) => {
      const bgHex = samplePerimeterMedianHex(
        ctx,
        canvas.width,
        canvas.height,
        m.x * renderScale,
        m.y * renderScale,
        m.width * renderScale,
        m.height * renderScale
      );
      const inkHex = sampleTextInkHex(
        ctx,
        canvas.width,
        canvas.height,
        m.x * renderScale,
        m.y * renderScale,
        m.width * renderScale,
        m.height * renderScale,
        bgHex
      );

      return {
        id: `p${p - 1}-txt-${idx}`,
        pageIndex: p - 1,
        x: Math.max(0, m.x),
        y: Math.max(0, m.y),
        width: Math.max(10, m.width + 2),
        height: Math.max(10, m.height),
        text: m.text.trim(),
        fontSizePt: Math.round(m.fontSizePt * 2) / 2, // 0.5pt precision
        fontFamily: m.fontFamily,
        bold: m.bold,
        italic: m.italic,
        sampleTextColor: inkHex,
        sampleBgColor: bgHex,
        detectedFontName: m.detectedFontName,
      };
    });

    // Extract embedded images inside the PDF page
    const extractedImages = await extractPageImages(
      page,
      vp1,
      canvas,
      ctx,
      renderScale,
      p - 1
    );

    pages.push({
      pageIndex: p - 1,
      pageNumber: p,
      widthPt: vp1.width,
      heightPt: vp1.height,
      renderDataUrl,
      thumbnailDataUrl,
      extractedTexts,
      extractedImages,
    });
  }

  return {
    fileName,
    fileSize,
    originalBytes,
    pages,
  };
}

function isWinAnsiSafe(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9) continue;
    if (code < 32 || code > 255) return false;
  }
  return true;
}

function wrapTextForPdfLib(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeMaxW = Math.max(20, maxWidth);
  const rawParagraphs = text.split('\n');
  const outLines: string[] = [];

  for (const para of rawParagraphs) {
    if (!para.trim()) {
      outLines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxW) {
        current = candidate;
      } else {
        if (current) outLines.push(current);
        current = word;
      }
    }
    if (current) outLines.push(current);
  }

  return outLines;
}

async function renderUnicodeTextAsPngBytes(item: PdfEditTextItem): Promise<Uint8Array> {
  const scale = 3;
  const wPx = Math.max(20, Math.round(item.width * scale));
  const hPx = Math.max(16, Math.round(item.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');

  if (item.hasBgCover) {
    ctx.fillStyle = item.bgColor || '#ffffff';
    ctx.fillRect(0, 0, wPx, hPx);
  }

  const fontStack =
    item.fontFamily === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : item.fontFamily === 'mono'
      ? '"Courier New", Courier, monospace'
      : 'Helvetica, Arial, sans-serif';
  const fontPx = Math.max(10, Math.round(item.fontSizePt * scale));
  ctx.font = `${item.italic ? 'italic ' : ''}${item.bold ? '700 ' : '400 '}${fontPx}px ${fontStack}`;
  ctx.fillStyle = item.color || '#0f172a';
  ctx.textBaseline = 'top';

  const pad = Math.round(1.5 * scale);
  const lineH = Math.round(fontPx * 1.22);
  const maxW = Math.max(20, wPx - pad * 2);

  let cy = pad;
  for (const para of item.text.split('\n')) {
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, pad, cy);
        cy += lineH;
        line = word;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, pad, cy);
    }
    cy += lineH;
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal merender teks.'))),
      'image/png'
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Composites an image with a non-normal CSS blend mode (multiply/darken/screen)
 * directly against the underlying PDF page patch so the exported PDF renders
 * identically in every PDF viewer.
 */
async function compositeBlendedImageAgainstPage(
  imgItem: PdfEditImageItem,
  finalImgDataUrl: string,
  pageRenderDataUrl: string,
  pageWidthPt: number,
  pageHeightPt: number
): Promise<string> {
  const [pageImg, fgImg] = await Promise.all([
    loadImageElement(pageRenderDataUrl),
    loadImageElement(finalImgDataUrl),
  ]);

  const outScale = 2.5;
  const outW = Math.max(8, Math.round(imgItem.width * outScale));
  const outH = Math.max(8, Math.round(imgItem.height * outScale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return finalImgDataUrl;

  // Draw the underlying page region matching this image's bounding box
  const sx = (imgItem.x / Math.max(1, pageWidthPt)) * pageImg.naturalWidth;
  const sy = (imgItem.y / Math.max(1, pageHeightPt)) * pageImg.naturalHeight;
  const sw = (imgItem.width / Math.max(1, pageWidthPt)) * pageImg.naturalWidth;
  const sh = (imgItem.height / Math.max(1, pageHeightPt)) * pageImg.naturalHeight;

  ctx.drawImage(pageImg, sx, sy, sw, sh, 0, 0, outW, outH);

  // Blend the foreground image using exact canvas composite mode
  ctx.save();
  ctx.globalAlpha = imgItem.opacity;
  ctx.globalCompositeOperation = imgItem.blendMode as GlobalCompositeOperation;
  ctx.drawImage(fgImg, 0, 0, outW, outH);
  ctx.restore();

  // Clip final blended result to the foreground's alpha/shape mask so non-shape corners remain transparent
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = outW;
  maskCanvas.height = outH;
  const maskCtx = maskCanvas.getContext('2d');
  if (maskCtx) {
    maskCtx.drawImage(canvas, 0, 0);
    maskCtx.globalCompositeOperation = 'destination-in';
    maskCtx.drawImage(fgImg, 0, 0, outW, outH);
    return maskCanvas.toDataURL('image/png');
  }

  return canvas.toDataURL('image/png');
}

async function dataUrlToEmbeddableImage(pdfDoc: PDFDocument, dataUrl: string) {
  if (dataUrl.startsWith('data:image/png')) {
    const res = await fetch(dataUrl);
    return pdfDoc.embedPng(new Uint8Array(await res.arrayBuffer()));
  }
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
    const res = await fetch(dataUrl);
    return pdfDoc.embedJpg(new Uint8Array(await res.arrayBuffer()));
  }
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 200;
  canvas.height = img.naturalHeight || img.height || 200;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Gagal memproses gambar.');
  ctx.drawImage(img, 0, 0);
  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal membuat PNG.'))),
      'image/png'
    );
  });
  return pdfDoc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
}

export async function exportEditedPdfBlob(
  loadedPdf: LoadedEditablePdf,
  edits: PdfEditsState,
  outputBaseName: string,
  onProgress?: (percent: number, label: string) => void
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  onProgress?.(10, 'Memuat berkas PDF asli...');
  const pdfDoc = await PDFDocument.load(loadedPdf.originalBytes, { ignoreEncryption: true });
  const pdfPages = pdfDoc.getPages();

  const fontCache = new Map<string, PDFFont>();
  const getFont = async (
    family: PdfEditTextItem['fontFamily'],
    bold: boolean,
    italic: boolean
  ): Promise<PDFFont> => {
    const key = `${family}-${bold ? 'b' : 'n'}-${italic ? 'i' : 'n'}`;
    const existing = fontCache.get(key);
    if (existing) return existing;

    let stdFont = StandardFonts.Helvetica;
    if (family === 'sans') {
      if (bold && italic) stdFont = StandardFonts.HelveticaBoldOblique;
      else if (bold) stdFont = StandardFonts.HelveticaBold;
      else if (italic) stdFont = StandardFonts.HelveticaOblique;
      else stdFont = StandardFonts.Helvetica;
    } else if (family === 'serif') {
      if (bold && italic) stdFont = StandardFonts.TimesRomanBoldItalic;
      else if (bold) stdFont = StandardFonts.TimesRomanBold;
      else if (italic) stdFont = StandardFonts.TimesRomanItalic;
      else stdFont = StandardFonts.TimesRoman;
    } else {
      if (bold && italic) stdFont = StandardFonts.CourierBoldOblique;
      else if (bold) stdFont = StandardFonts.CourierBold;
      else if (italic) stdFont = StandardFonts.CourierOblique;
      else stdFont = StandardFonts.Courier;
    }

    const embedded = await pdfDoc.embedFont(stdFont);
    fontCache.set(key, embedded);
    return embedded;
  };

  for (let pIdx = 0; pIdx < pdfPages.length; pIdx++) {
    const page = pdfPages[pIdx];
    const { width: pageW, height: pageH } = page.getSize();
    const pageMeta = loadedPdf.pages[pIdx];

    onProgress?.(
      18 + Math.round(((pIdx + 1) / Math.max(1, pdfPages.length)) * 70),
      `Menerapkan perubahan pada halaman ${pIdx + 1}...`
    );

    // 1. Whiteout / Mask rectangles
    const pageMasks = edits.maskItems.filter((m) => m.pageIndex === pIdx);
    for (const mask of pageMasks) {
      const c = hexToRgbValues(mask.color || '#ffffff');
      page.drawRectangle({
        x: mask.x,
        y: pageH - mask.y - mask.height,
        width: mask.width,
        height: mask.height,
        color: rgb(c.r, c.g, c.b),
        opacity: mask.opacity,
      });
    }

    // 2. Seamless erasure of original footprints for moved/edited existing PDF images
    const pageImages = edits.imageItems.filter((img) => img.pageIndex === pIdx);
    for (const imgItem of pageImages) {
      if (imgItem.origCoverRect) {
        const bleed = 0.8;
        const c = hexToRgbValues(imgItem.origCoverBgColor || '#ffffff');
        page.drawRectangle({
          x: Math.max(0, imgItem.origCoverRect.x - bleed),
          y: pageH - (imgItem.origCoverRect.y + imgItem.origCoverRect.height + bleed),
          width: imgItem.origCoverRect.width + bleed * 2,
          height: imgItem.origCoverRect.height + bleed * 2,
          color: rgb(c.r, c.g, c.b),
          opacity: 1,
        });
      }
    }

    // 3. Edited existing texts & newly added text overlays
    const pageTexts = edits.textItems.filter((t) => t.pageIndex === pIdx);
    for (const item of pageTexts) {
      // Tightly erase ONLY the original underlying PDF glyph rect with its exact sampled perimeter color
      if (item.origCoverRect) {
        const bleed = 0.8;
        const c = hexToRgbValues(item.origCoverBgColor || item.bgColor || '#ffffff');
        page.drawRectangle({
          x: Math.max(0, item.origCoverRect.x - bleed),
          y: pageH - (item.origCoverRect.y + item.origCoverRect.height + bleed),
          width: item.origCoverRect.width + bleed * 2,
          height: item.origCoverRect.height + bleed * 2,
          color: rgb(c.r, c.g, c.b),
          opacity: 1,
        });
      }

      // Only draw an explicit background fill behind the text box if the user enabled hasBgCover
      if (item.hasBgCover) {
        const c = hexToRgbValues(item.bgColor || '#ffffff');
        page.drawRectangle({
          x: item.x,
          y: pageH - item.y - item.height,
          width: item.width,
          height: item.height,
          color: rgb(c.r, c.g, c.b),
          opacity: item.opacity,
        });
      }

      if (!item.text.trim()) continue;

      if (isWinAnsiSafe(item.text)) {
        const font = await getFont(item.fontFamily, item.bold, item.italic);
        const tc = hexToRgbValues(item.color || '#0f172a');
        const lines = wrapTextForPdfLib(item.text, font, item.fontSizePt, item.width - 2);
        const lineHeight = item.fontSizePt * 1.22;

        lines.forEach((line, lIdx) => {
          if (!line) return;
          const baselineFromTop = item.y + item.fontSizePt * 0.88 + lIdx * lineHeight;
          const pdfY = pageH - baselineFromTop;
          page.drawText(line, {
            x: item.x,
            y: pdfY,
            size: item.fontSizePt,
            font,
            color: rgb(tc.r, tc.g, tc.b),
            opacity: item.opacity,
          });
        });
      } else {
        const pngBytes = await renderUnicodeTextAsPngBytes(item);
        const img = await pdfDoc.embedPng(pngBytes);
        page.drawImage(img, {
          x: item.x,
          y: pageH - item.y - item.height,
          width: item.width,
          height: item.height,
          opacity: item.opacity,
        });
      }
    }

    // 4. Placed & edited PDF images (with shape crop + solid BG knockout + blend mode)
    for (const imgItem of pageImages) {
      try {
        let finalUrl = await processImageEffectsToDataUrl({
          sourceDataUrl: imgItem.dataUrl,
          cropShape: imgItem.cropShape,
          cornerRadiusPct: imgItem.cornerRadiusPct,
          removeSolidBg: imgItem.removeSolidBg,
          removeBgColor: imgItem.removeBgColor,
          removeBgTolerance: imgItem.removeBgTolerance,
          removeBgFeather: imgItem.removeBgFeather,
        });

        let drawOpacity = imgItem.opacity;
        if (imgItem.blendMode !== 'normal' && pageMeta?.renderDataUrl && Math.abs(imgItem.rotation) < 0.5) {
          finalUrl = await compositeBlendedImageAgainstPage(
            imgItem,
            finalUrl,
            pageMeta.renderDataUrl,
            pageW,
            pageH
          );
          drawOpacity = 1;
        }

        const embeddedImg = await dataUrlToEmbeddableImage(pdfDoc, finalUrl);
        const rot = imgItem.rotation || 0;
        if (Math.abs(rot) < 0.01) {
          page.drawImage(embeddedImg, {
            x: imgItem.x,
            y: pageH - imgItem.y - imgItem.height,
            width: imgItem.width,
            height: imgItem.height,
            opacity: drawOpacity,
          });
        } else {
          const cx = imgItem.x + imgItem.width / 2;
          const cy = pageH - (imgItem.y + imgItem.height / 2);
          const rad = (-rot * Math.PI) / 180;
          const dx = -imgItem.width / 2;
          const dy = -imgItem.height / 2;
          const rx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
          const ry = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
          page.drawImage(embeddedImg, {
            x: rx,
            y: ry,
            width: imgItem.width,
            height: imgItem.height,
            rotate: degrees(-rot),
            opacity: drawOpacity,
          });
        }
      } catch {
        // Skip broken image cleanly
      }
    }
  }

  onProgress?.(94, 'Menyimpan berkas PDF hasil edit...');
  const savedBytes = await pdfDoc.save();
  const blob = new Blob([new Uint8Array(savedBytes)], { type: 'application/pdf' });
  const fileName = sanitizeFileName(outputBaseName || 'HSN-PDF-Edited', 'pdf');
  return { blob, fileName, mimeType: 'application/pdf' };
}
