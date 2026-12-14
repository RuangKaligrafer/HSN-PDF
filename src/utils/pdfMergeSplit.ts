import JSZip from 'jszip';
import { degrees, PDFDocument, PDFFont, PDFImage, rgb, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { UploadedImage } from '../types/pdf';
import { createId, loadImageElement } from './imageLoader';
import { PAPER_SIZES, sanitizeFileName } from './paperSizes';
import {
  ImageBlendMode,
  processImageEffectsToDataUrl,
} from './pdfEditorEngine';
import { triggerBlobDownload } from './pdfExtractor';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const PT_PER_MM = 72 / 25.4;

export type MergePageSizeMode = 'default' | 'uniform';
export type UniformPagePreset = 'match-first' | 'a4' | 'f4' | 'letter' | 'legal' | 'a5' | 'a3';
export type UniformOrientation = 'portrait' | 'landscape';

export interface MergePageSizeSettings {
  mode: MergePageSizeMode;
  preset: UniformPagePreset;
  orientation: UniformOrientation;
}

export interface PlacedPageImage {
  id: string;
  kind?: 'image' | 'text';
  name: string;
  dataUrl: string;
  processedDataUrl?: string;
  naturalWidth: number;
  naturalHeight: number;
  // Coordinates & dimensions in PDF points (top-left origin, relative to page widthPt/heightPt)
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  rotation: number; // clockwise degrees
  opacity: number; // 0.1 .. 1
  // Image blending & background removal
  blendMode?: ImageBlendMode;
  removeSolidBg?: boolean;
  removeBgColor?: string;
  removeBgTolerance?: number; // 0..100
  removeBgFeather?: number; // 0..40
  // Text & font properties
  text?: string;
  fontFamily?: 'sans' | 'serif' | 'mono';
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right';
  hasBgCover?: boolean;
  bgColor?: string;
}

export interface MergePdfPageItem {
  id: string;
  sourceType: 'pdf-page' | 'image-page';
  sourceDocId: string;
  sourceFileName: string;
  pageNumber: number; // 1-based in source document (1 for image-page)
  thumbnailUrl: string;
  baseThumbnailUrl?: string; // original PDF page thumbnail for pdf-page overlays
  widthPt: number;
  heightPt: number;
  rotationDelta: 0 | 90 | 180 | 270;
  placedImages: PlacedPageImage[];
}

export interface MergePdfSourceDoc {
  id: string;
  kind: 'pdf' | 'image-page';
  fileName: string;
  fileSize: number;
  buffer?: ArrayBuffer;
  numPages: number;
  pageRangeInput: string; // e.g., '' (all) or '1-3, 5'
  rotationDelta: 0 | 90 | 180 | 270;
  thumbnails: string[];
  pageDimensions: Array<{ widthPt: number; heightPt: number }>;
  placedImages?: PlacedPageImage[];
}

export interface SplitPdfPageItem {
  pageNumber: number; // 1-based
  thumbnailUrl: string;
  widthPt: number;
  heightPt: number;
  selected: boolean;
}

export interface SplitPdfDocument {
  fileName: string;
  fileSize: number;
  buffer: ArrayBuffer;
  numPages: number;
  pages: SplitPdfPageItem[];
}

export type SplitStrategy = 'ranges' | 'every-n' | 'cut-points';

export interface SplitGroupSpec {
  id: string;
  label: string;
  fileName: string;
  pageNumbers: number[]; // 1-based ordered list
}

export interface BuiltSplitOutput {
  fileName: string;
  blob: Blob;
  pageCount: number;
  pageLabel: string;
}

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

export function ptToMm(pt: number): number {
  return pt / PT_PER_MM;
}

/**
 * Returns the reference PDF page size (first PDF page's visual dimensions, respecting its rotation).
 * Falls back to A4 Portrait if no PDF document exists.
 */
export function getReferencePdfSizePt(docs: MergePdfSourceDoc[]): {
  widthPt: number;
  heightPt: number;
} {
  for (const doc of docs) {
    if (doc.kind === 'pdf' && doc.pageDimensions[0]) {
      const base = doc.pageDimensions[0];
      const swap = doc.rotationDelta === 90 || doc.rotationDelta === 270;
      return {
        widthPt: swap ? base.heightPt : base.widthPt,
        heightPt: swap ? base.widthPt : base.heightPt,
      };
    }
  }
  return {
    widthPt: Number(mmToPt(PAPER_SIZES.a4.width).toFixed(2)),
    heightPt: Number(mmToPt(PAPER_SIZES.a4.height).toFixed(2)),
  };
}

/**
 * Resolves the target page size in PDF points for a MergePageSizeSettings preset.
 */
export function resolveTargetPageSizePt(
  settings: MergePageSizeSettings,
  docs: MergePdfSourceDoc[]
): { widthPt: number; heightPt: number } {
  if (settings.preset === 'match-first') {
    if (docs.length > 0) {
      const firstPdf = docs.find((d) => d.kind === 'pdf');
      const refDoc = firstPdf || docs[0];
      if (refDoc?.pageDimensions[0]) {
        const base = refDoc.pageDimensions[0];
        const swap = refDoc.rotationDelta === 90 || refDoc.rotationDelta === 270;
        return {
          widthPt: swap ? base.heightPt : base.widthPt,
          heightPt: swap ? base.widthPt : base.heightPt,
        };
      }
    }
    return {
      widthPt: Number(mmToPt(PAPER_SIZES.a4.width).toFixed(2)),
      heightPt: Number(mmToPt(PAPER_SIZES.a4.height).toFixed(2)),
    };
  }

  const spec = PAPER_SIZES[settings.preset];
  const rawW = mmToPt(spec.width);
  const rawH = mmToPt(spec.height);

  if (settings.orientation === 'landscape') {
    return {
      widthPt: Number(Math.max(rawW, rawH).toFixed(2)),
      heightPt: Number(Math.min(rawW, rawH).toFixed(2)),
    };
  }

  return {
    widthPt: Number(Math.min(rawW, rawH).toFixed(2)),
    heightPt: Number(Math.max(rawW, rawH).toFixed(2)),
  };
}

/**
 * Returns the effective visual dimensions (in PDF points) of a page under the active size settings.
 */
export function getEffectivePageDimensionsPt(
  baseWidthPt: number,
  baseHeightPt: number,
  rotationDelta: 0 | 90 | 180 | 270,
  settings: MergePageSizeSettings,
  docs: MergePdfSourceDoc[]
): { widthPt: number; heightPt: number } {
  if (settings.mode === 'uniform') {
    return resolveTargetPageSizePt(settings, docs);
  }
  const swap = rotationDelta === 90 || rotationDelta === 270;
  return {
    widthPt: swap ? baseHeightPt : baseWidthPt,
    heightPt: swap ? baseWidthPt : baseHeightPt,
  };
}

/**
 * Places one or more uploaded images neatly inside a page of (pageWidthPt x pageHeightPt).
 * Uses comfortable margins and a clean grid when multiple images are placed at once.
 */
export function createPlacedImagesForPage(
  images: UploadedImage[],
  pageWidthPt: number,
  pageHeightPt: number
): PlacedPageImage[] {
  if (images.length === 0) return [];

  if (images.length === 1) {
    const img = images[0];
    const marginPt = Math.min(pageWidthPt, pageHeightPt) * 0.06;
    const availW = Math.max(40, pageWidthPt - marginPt * 2);
    const availH = Math.max(40, pageHeightPt - marginPt * 2);
    const aspect = img.width / Math.max(1, img.height);
    let drawW = availW;
    let drawH = drawW / aspect;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * aspect;
    }
    return [
      {
        id: createId('pimg'),
        name: img.name,
        dataUrl: img.dataUrl,
        naturalWidth: img.width,
        naturalHeight: img.height,
        xPt: Number(((pageWidthPt - drawW) / 2).toFixed(2)),
        yPt: Number(((pageHeightPt - drawH) / 2).toFixed(2)),
        widthPt: Number(drawW.toFixed(2)),
        heightPt: Number(drawH.toFixed(2)),
        rotation: 0,
        opacity: 1,
      },
    ];
  }

  const raw: PlacedPageImage[] = images.map((img) => ({
    id: createId('pimg'),
    name: img.name,
    dataUrl: img.dataUrl,
    naturalWidth: img.width,
    naturalHeight: img.height,
    xPt: 0,
    yPt: 0,
    widthPt: img.width,
    heightPt: img.height,
    rotation: 0,
    opacity: 1,
  }));

  return autoArrangePlacedImagesGrid(raw, pageWidthPt, pageHeightPt);
}

/**
 * Creates a default editable text overlay for a page in PDF points.
 */
export function createPlacedTextForPage(
  pageWidthPt: number,
  pageHeightPt: number
): PlacedPageImage {
  const widthPt = Number(Math.min(280, Math.max(120, pageWidthPt * 0.56)).toFixed(2));
  const heightPt = 44;
  return {
    id: createId('ptxt'),
    kind: 'text',
    name: 'Teks Baru',
    dataUrl: '',
    naturalWidth: widthPt,
    naturalHeight: heightPt,
    xPt: Number(((pageWidthPt - widthPt) / 2).toFixed(2)),
    yPt: Number(Math.max(24, pageHeightPt * 0.1).toFixed(2)),
    widthPt,
    heightPt,
    rotation: 0,
    opacity: 1,
    text: 'Teks Baru',
    fontFamily: 'sans',
    fontSizePt: 18,
    bold: true,
    italic: false,
    textColor: '#0f172a',
    textAlign: 'center',
    hasBgCover: false,
    bgColor: '#ffffff',
  };
}

/**
 * Automatically arranges existing image PlacedPageImages into a clean balanced grid on the page,
 * while keeping text elements intact.
 */
export function autoArrangePlacedImagesGrid(
  items: PlacedPageImage[],
  pageWidthPt: number,
  pageHeightPt: number
): PlacedPageImage[] {
  const imageItems = items.filter((i) => i.kind !== 'text');
  const textItems = items.filter((i) => i.kind === 'text');
  if (imageItems.length === 0) return items;

  const marginPt = Math.min(pageWidthPt, pageHeightPt) * 0.06;
  const gapPt = Math.min(pageWidthPt, pageHeightPt) * 0.03;

  if (imageItems.length === 1) {
    const item = imageItems[0];
    const availW = Math.max(40, pageWidthPt - marginPt * 2);
    const availH = Math.max(40, pageHeightPt - marginPt * 2);
    const aspect = item.naturalWidth / Math.max(1, item.naturalHeight);
    let drawW = availW;
    let drawH = drawW / aspect;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH * aspect;
    }
    return [
      {
        ...item,
        xPt: Number(((pageWidthPt - drawW) / 2).toFixed(2)),
        yPt: Number(((pageHeightPt - drawH) / 2).toFixed(2)),
        widthPt: Number(drawW.toFixed(2)),
        heightPt: Number(drawH.toFixed(2)),
        rotation: 0,
      },
      ...textItems,
    ];
  }

  const count = imageItems.length;
  const isLandscape = pageWidthPt > pageHeightPt;
  let cols = Math.ceil(Math.sqrt(count));
  if (!isLandscape && count === 2) cols = 1;
  if (isLandscape && count === 2) cols = 2;
  const rows = Math.ceil(count / cols);

  const usableW = Math.max(60, pageWidthPt - marginPt * 2 - gapPt * (cols - 1));
  const usableH = Math.max(60, pageHeightPt - marginPt * 2 - gapPt * (rows - 1));
  const cellW = usableW / cols;
  const cellH = usableH / rows;

  const arrangedImages = imageItems.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = marginPt + col * (cellW + gapPt);
    const cellY = marginPt + row * (cellH + gapPt);

    const aspect = item.naturalWidth / Math.max(1, item.naturalHeight);
    let drawW = cellW;
    let drawH = drawW / aspect;
    if (drawH > cellH) {
      drawH = cellH;
      drawW = drawH * aspect;
    }

    return {
      ...item,
      xPt: Number((cellX + (cellW - drawW) / 2).toFixed(2)),
      yPt: Number((cellY + (cellH - drawH) / 2).toFixed(2)),
      widthPt: Number(drawW.toFixed(2)),
      heightPt: Number(drawH.toFixed(2)),
      rotation: 0,
    };
  });

  return [...arrangedImages, ...textItems];
}

/**
 * Renders a crisp thumbnail DataURL showing the page (white or PDF base) plus all placed elements (images & text).
 */
export async function renderCompositePageThumbnail(params: {
  widthPt: number;
  heightPt: number;
  baseThumbnailUrl?: string;
  placedImages: PlacedPageImage[];
}): Promise<string> {
  const { widthPt, heightPt, baseThumbnailUrl, placedImages } = params;
  const targetMaxPx = 360;
  const scale = targetMaxPx / Math.max(widthPt, heightPt, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(60, Math.round(widthPt * scale));
  canvas.height = Math.max(60, Math.round(heightPt * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return baseThumbnailUrl || '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (baseThumbnailUrl) {
    try {
      const baseImg = await loadImageElement(baseThumbnailUrl);
      ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
    } catch {
      // Ignore missing base image
    }
  }

  for (const item of placedImages) {
    const cx = (item.xPt + item.widthPt / 2) * scale;
    const cy = (item.yPt + item.heightPt / 2) * scale;
    const wPx = item.widthPt * scale;
    const hPx = item.heightPt * scale;

    if (item.kind === 'text') {
      ctx.save();
      ctx.globalAlpha = Math.max(0.05, Math.min(1, item.opacity));
      ctx.translate(cx, cy);
      if (item.rotation) {
        ctx.rotate((item.rotation * Math.PI) / 180);
      }
      if (item.hasBgCover) {
        ctx.fillStyle = item.bgColor || '#ffffff';
        ctx.fillRect(-wPx / 2, -hPx / 2, wPx, hPx);
      }
      const txt = item.text || '';
      if (txt.trim()) {
        const fontStack =
          item.fontFamily === 'serif'
            ? 'Georgia, "Times New Roman", serif'
            : item.fontFamily === 'mono'
            ? '"Courier New", Courier, monospace'
            : 'Helvetica, Arial, sans-serif';
        const fontPx = Math.max(4, (item.fontSizePt || 18) * scale);
        ctx.font = `${item.italic ? 'italic ' : ''}${item.bold ? '700 ' : '400 '}${fontPx}px ${fontStack}`;
        ctx.fillStyle = item.textColor || '#0f172a';
        ctx.textBaseline = 'top';
        const align = item.textAlign || 'center';
        ctx.textAlign = align;
        const pad = Math.max(1, 2 * scale);
        const maxW = Math.max(8, wPx - pad * 2);
        const lineH = fontPx * 1.25;
        const anchorX =
          align === 'center' ? 0 : align === 'right' ? wPx / 2 - pad : -wPx / 2 + pad;
        let curY = -hPx / 2 + pad;

        for (const para of txt.split('\n')) {
          const words = para.split(/\s+/);
          let line = '';
          for (const word of words) {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > maxW && line) {
              ctx.fillText(line, anchorX, curY);
              curY += lineH;
              line = word;
            } else {
              line = test;
            }
          }
          ctx.fillText(line, anchorX, curY);
          curY += lineH;
        }
      }
      ctx.restore();
      continue;
    }

    try {
      const srcUrl =
        item.processedDataUrl ||
        (item.removeSolidBg
          ? await processImageEffectsToDataUrl({
              sourceDataUrl: item.dataUrl,
              cropShape: 'rect',
              cornerRadiusPct: 0,
              removeSolidBg: true,
              removeBgColor: item.removeBgColor || '#ffffff',
              removeBgTolerance: item.removeBgTolerance ?? 22,
              removeBgFeather: item.removeBgFeather ?? 12,
            })
          : item.dataUrl);
      const imgEl = await loadImageElement(srcUrl);
      ctx.save();
      ctx.globalAlpha = Math.max(0.05, Math.min(1, item.opacity));
      ctx.globalCompositeOperation = (item.blendMode || 'normal') as GlobalCompositeOperation;
      ctx.translate(cx, cy);
      if (item.rotation) {
        ctx.rotate((item.rotation * Math.PI) / 180);
      }
      ctx.drawImage(imgEl, -wPx / 2, -hPx / 2, wPx, hPx);
      ctx.restore();
    } catch {
      // Skip unreadable image
    }
  }

  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Creates a MergePdfSourceDoc & MergePdfPageItem for an image page (1 or multiple images on 1 page).
 */
export async function createImagePageMergeEntry(params: {
  images: UploadedImage[];
  pageWidthPt: number;
  pageHeightPt: number;
  customLabel?: string;
}): Promise<{ doc: MergePdfSourceDoc; page: MergePdfPageItem }> {
  const { images, pageWidthPt, pageHeightPt, customLabel } = params;
  const docId = createId('mimgdoc');
  const placedImages = createPlacedImagesForPage(images, pageWidthPt, pageHeightPt);
  const thumb = await renderCompositePageThumbnail({
    widthPt: pageWidthPt,
    heightPt: pageHeightPt,
    placedImages,
  });

  const fileName =
    customLabel ||
    (images.length === 1
      ? images[0].name
      : `Halaman Gambar (${images.length} gambar)`);
  const totalSize = images.reduce((sum, im) => sum + im.size, 0);

  const doc: MergePdfSourceDoc = {
    id: docId,
    kind: 'image-page',
    fileName,
    fileSize: totalSize,
    numPages: 1,
    pageRangeInput: '',
    rotationDelta: 0,
    thumbnails: [thumb],
    pageDimensions: [{ widthPt: pageWidthPt, heightPt: pageHeightPt }],
    placedImages,
  };

  const page: MergePdfPageItem = {
    id: createId('mpage'),
    sourceType: 'image-page',
    sourceDocId: docId,
    sourceFileName: fileName,
    pageNumber: 1,
    thumbnailUrl: thumb,
    widthPt: pageWidthPt,
    heightPt: pageHeightPt,
    rotationDelta: 0,
    placedImages,
  };

  return { doc, page };
}

/**
 * Loads a PDF file for Merge or Split: validates with pdf-lib and renders crisp thumbnails with pdfjs-dist.
 */
export async function loadPdfForMergeOrSplit(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  onProgress?: (percent: number, label: string) => void
): Promise<{
  numPages: number;
  thumbnails: string[];
  pageDimensions: Array<{ widthPt: number; heightPt: number }>;
  cleanBuffer: ArrayBuffer;
}> {
  const cleanBuffer = buffer.slice(0);

  onProgress?.(8, `Memvalidasi ${fileName}...`);
  try {
    await PDFDocument.load(cleanBuffer.slice(0));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('encrypt')) {
      throw new Error(`"${fileName}" dilindungi kata sandi dan tidak dapat diproses.`);
    }
    throw new Error(`"${fileName}" bukan file PDF yang valid atau rusak.`);
  }

  const dataCopy = new Uint8Array(cleanBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy });
  const doc = await loadingTask.promise;

  const thumbnails: string[] = [];
  const pageDimensions: Array<{ widthPt: number; heightPt: number }> = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    onProgress?.(
      12 + Math.round((pageNum / doc.numPages) * 86),
      `Memuat pratinjau ${fileName} (${pageNum}/${doc.numPages})...`
    );

    const page = await doc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const thumbScale = Math.min(1.0, Math.max(0.28, 320 / baseViewport.width));
    const viewport = page.getViewport({ scale: thumbScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    }

    thumbnails.push(canvas.toDataURL('image/jpeg', 0.85));
    pageDimensions.push({
      widthPt: Math.round(baseViewport.width),
      heightPt: Math.round(baseViewport.height),
    });
  }

  return {
    numPages: doc.numPages,
    thumbnails,
    pageDimensions,
    cleanBuffer,
  };
}

/**
 * Creates a MergePdfSourceDoc and its flattened MergePdfPageItem[] list.
 */
export async function createMergeSourceDoc(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  onProgress?: (percent: number, label: string) => void
): Promise<{ doc: MergePdfSourceDoc; pages: MergePdfPageItem[] }> {
  const loaded = await loadPdfForMergeOrSplit(buffer, fileName, fileSize, onProgress);
  const docId = createId('mpdf');

  const doc: MergePdfSourceDoc = {
    id: docId,
    kind: 'pdf',
    fileName,
    fileSize,
    buffer: loaded.cleanBuffer,
    numPages: loaded.numPages,
    pageRangeInput: '',
    rotationDelta: 0,
    thumbnails: loaded.thumbnails,
    pageDimensions: loaded.pageDimensions,
  };

  const pages: MergePdfPageItem[] = loaded.thumbnails.map((thumb, idx) => ({
    id: createId('mpage'),
    sourceType: 'pdf-page',
    sourceDocId: docId,
    sourceFileName: fileName,
    pageNumber: idx + 1,
    thumbnailUrl: thumb,
    baseThumbnailUrl: thumb,
    widthPt: loaded.pageDimensions[idx]?.widthPt ?? 595,
    heightPt: loaded.pageDimensions[idx]?.heightPt ?? 842,
    rotationDelta: 0,
    placedImages: [],
  }));

  return { doc, pages };
}

/**
 * Parses a page range expression like "1-3, 5, 8-6" into 1-based page numbers.
 */
export function parsePageRangeExpression(
  input: string,
  maxPages: number
): { pages: number[]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      pages: Array.from({ length: maxPages }, (_, i) => i + 1),
    };
  }

  const tokens = trimmed
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      pages: Array.from({ length: maxPages }, (_, i) => i + 1),
    };
  }

  const result: number[] = [];

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > maxPages || end > maxPages) {
        return {
          pages: [],
          error: `Rentang "${token}" di luar jumlah halaman (1–${maxPages}).`,
        };
      }
      if (start <= end) {
        for (let p = start; p <= end; p++) result.push(p);
      } else {
        for (let p = start; p >= end; p--) result.push(p);
      }
      continue;
    }

    const singleMatch = token.match(/^(\d+)$/);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > maxPages) {
        return {
          pages: [],
          error: `Halaman "${page}" di luar jumlah halaman (1–${maxPages}).`,
        };
      }
      result.push(page);
      continue;
    }

    return {
      pages: [],
      error: `Format "${token}" tidak valid. Gunakan angka atau rentang seperti 1-3, 5.`,
    };
  }

  return { pages: result };
}

/**
 * Parses multiple comma-separated or semicolon-separated range groups for splitting into multiple PDFs.
 */
export function parseSplitGroupsExpression(
  input: string,
  maxPages: number,
  baseName: string
): { groups: SplitGroupSpec[]; error?: string } {
  const cleanBase = baseName.replace(/\.pdf$/i, '') || 'HSN-Pecah';
  const trimmed = input.trim();
  if (!trimmed) {
    return { groups: [], error: 'Masukkan minimal satu rentang halaman, misal: 1-2, 3-4.' };
  }

  const segments = trimmed
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return { groups: [], error: 'Rentang halaman tidak boleh kosong.' };
  }

  const groups: SplitGroupSpec[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const parsed = parsePageRangeExpression(seg, maxPages);
    if (parsed.error || parsed.pages.length === 0) {
      return {
        groups: [],
        error: parsed.error || `Rentang "${seg}" tidak menghasilkan halaman.`,
      };
    }

    const rangeLabel =
      parsed.pages.length === 1
        ? `Hal ${parsed.pages[0]}`
        : `Hal ${parsed.pages[0]}–${parsed.pages[parsed.pages.length - 1]}`;

    groups.push({
      id: `grp-${i + 1}`,
      label: rangeLabel,
      fileName: sanitizeFileName(
        `${cleanBase}-bagian-${String(i + 1).padStart(2, '0')}`,
        'pdf'
      ),
      pageNumbers: parsed.pages,
    });
  }

  return { groups };
}

export function buildEveryNGroups(
  numPages: number,
  everyN: number,
  baseName: string
): SplitGroupSpec[] {
  const cleanBase = baseName.replace(/\.pdf$/i, '') || 'HSN-Pecah';
  const step = Math.max(1, Math.min(numPages, Math.floor(everyN) || 1));
  const groups: SplitGroupSpec[] = [];

  for (let start = 1, idx = 1; start <= numPages; start += step, idx++) {
    const end = Math.min(numPages, start + step - 1);
    const pageNumbers: number[] = [];
    for (let p = start; p <= end; p++) pageNumbers.push(p);

    const rangeLabel = start === end ? `Hal ${start}` : `Hal ${start}–${end}`;
    groups.push({
      id: `every-${idx}`,
      label: rangeLabel,
      fileName: sanitizeFileName(
        step === 1
          ? `${cleanBase}-hal-${String(start).padStart(2, '0')}`
          : `${cleanBase}-bagian-${String(idx).padStart(2, '0')}`,
        'pdf'
      ),
      pageNumbers,
    });
  }

  return groups;
}

export function buildCutPointGroups(
  numPages: number,
  cutAfterPages: number[],
  baseName: string
): SplitGroupSpec[] {
  const cleanBase = baseName.replace(/\.pdf$/i, '') || 'HSN-Pecah';
  const sortedCuts = Array.from(
    new Set(cutAfterPages.filter((p) => p >= 1 && p < numPages))
  ).sort((a, b) => a - b);

  const groups: SplitGroupSpec[] = [];
  let start = 1;
  let idx = 1;

  for (const cut of sortedCuts) {
    const pageNumbers: number[] = [];
    for (let p = start; p <= cut; p++) pageNumbers.push(p);
    groups.push({
      id: `cut-${idx}`,
      label: start === cut ? `Hal ${start}` : `Hal ${start}–${cut}`,
      fileName: sanitizeFileName(
        `${cleanBase}-bagian-${String(idx).padStart(2, '0')}`,
        'pdf'
      ),
      pageNumbers,
    });
    start = cut + 1;
    idx++;
  }

  if (start <= numPages) {
    const pageNumbers: number[] = [];
    for (let p = start; p <= numPages; p++) pageNumbers.push(p);
    groups.push({
      id: `cut-${idx}`,
      label: start === numPages ? `Hal ${start}` : `Hal ${start}–${numPages}`,
      fileName: sanitizeFileName(
        `${cleanBase}-bagian-${String(idx).padStart(2, '0')}`,
        'pdf'
      ),
      pageNumbers,
    });
  }

  return groups;
}

export function formatPageNumberList(pages: number[]): string {
  if (pages.length === 0) return '-';
  const sorted = [...pages].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
  return ranges.join(', ');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function embedDataUrlImage(pdfDoc: PDFDocument, dataUrl: string): Promise<PDFImage> {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
    return pdfDoc.embedJpg(dataUrlToUint8Array(dataUrl));
  }
  if (dataUrl.startsWith('data:image/png')) {
    return pdfDoc.embedPng(dataUrlToUint8Array(dataUrl));
  }
  // Convert WebP/BMP/GIF via canvas to PNG for lossless embedding
  const img = await loadImageElement(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Gagal memproses gambar untuk disematkan ke PDF.');
  ctx.drawImage(img, 0, 0);
  const pngUrl = canvas.toDataURL('image/png');
  return pdfDoc.embedPng(dataUrlToUint8Array(pngUrl));
}

function hexToRgbValues01(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#0f172a').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 0.06, g: 0.09, b: 0.16 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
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

function wrapTextLinesPdfLib(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeMaxW = Math.max(16, maxWidth);
  const outLines: string[] = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      outLines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxW && current) {
        current = candidate;
      } else if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxW) {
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

async function renderPlacedTextAsPngDataUrl(
  item: PlacedPageImage,
  wPt: number,
  hPt: number,
  fontSizePt: number
): Promise<string> {
  const scale = 3;
  const wPx = Math.max(24, Math.round(wPt * scale));
  const hPx = Math.max(18, Math.round(hPt * scale));
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia.');

  if (item.hasBgCover) {
    ctx.fillStyle = item.bgColor || '#ffffff';
    ctx.fillRect(0, 0, wPx, hPx);
  }

  const txt = item.text || '';
  if (txt.trim()) {
    const fontStack =
      item.fontFamily === 'serif'
        ? 'Georgia, "Times New Roman", serif'
        : item.fontFamily === 'mono'
        ? '"Courier New", Courier, monospace'
        : 'Helvetica, Arial, sans-serif';
    const fontPx = Math.max(8, fontSizePt * scale);
    ctx.font = `${item.italic ? 'italic ' : ''}${item.bold ? '700 ' : '400 '}${fontPx}px ${fontStack}`;
    ctx.fillStyle = item.textColor || '#0f172a';
    ctx.textBaseline = 'top';
    const align = item.textAlign || 'center';
    ctx.textAlign = align;
    const pad = 2 * scale;
    const maxW = Math.max(16, wPx - pad * 2);
    const lineH = fontPx * 1.25;
    const anchorX = align === 'center' ? wPx / 2 : align === 'right' ? wPx - pad : pad;
    let curY = pad;

    for (const para of txt.split('\n')) {
      const words = para.split(/\s+/);
      let line = '';
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxW && line) {
          ctx.fillText(line, anchorX, curY);
          curY += lineH;
          line = word;
        } else {
          line = test;
        }
      }
      ctx.fillText(line, anchorX, curY);
      curY += lineH;
    }
  }

  return canvas.toDataURL('image/png');
}

async function compositeBlendedOverlayAgainstBase(params: {
  fgDataUrl: string;
  blendMode: ImageBlendMode;
  opacity: number;
  xPt: number;
  yPt: number;
  wPt: number;
  hPt: number;
  pageW: number;
  pageH: number;
  basePageRenderDataUrl?: string;
}): Promise<string> {
  const {
    fgDataUrl,
    blendMode,
    opacity,
    xPt,
    yPt,
    wPt,
    hPt,
    pageW,
    pageH,
    basePageRenderDataUrl,
  } = params;

  const fgImg = await loadImageElement(fgDataUrl);
  const outScale = 2.5;
  const outW = Math.max(8, Math.round(wPt * outScale));
  const outH = Math.max(8, Math.round(hPt * outScale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return fgDataUrl;

  if (basePageRenderDataUrl) {
    try {
      const pageImg = await loadImageElement(basePageRenderDataUrl);
      const sx = (xPt / Math.max(1, pageW)) * pageImg.naturalWidth;
      const sy = (yPt / Math.max(1, pageH)) * pageImg.naturalHeight;
      const sw = (wPt / Math.max(1, pageW)) * pageImg.naturalWidth;
      const sh = (hPt / Math.max(1, pageH)) * pageImg.naturalHeight;
      ctx.drawImage(pageImg, sx, sy, sw, sh, 0, 0, outW, outH);
    } catch {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
    }
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
  }

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.globalCompositeOperation = blendMode as GlobalCompositeOperation;
  ctx.drawImage(fgImg, 0, 0, outW, outH);
  ctx.restore();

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

async function drawPlacedImagesOnPdfPage(params: {
  pdfDoc: PDFDocument;
  page: ReturnType<PDFDocument['addPage']>;
  pageW: number;
  pageH: number;
  placedImages: PlacedPageImage[];
  scaleX?: number;
  scaleY?: number;
  embeddedCache: Map<string, PDFImage>;
  fontCache: Map<string, PDFFont>;
  getBaseRenderDataUrl?: () => Promise<string | undefined>;
}): Promise<void> {
  const {
    pdfDoc,
    page,
    pageW,
    pageH,
    placedImages,
    scaleX = 1,
    scaleY = 1,
    embeddedCache,
    fontCache,
    getBaseRenderDataUrl,
  } = params;

  const getFont = async (
    family: 'sans' | 'serif' | 'mono',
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

  let cachedBaseRender: string | undefined;
  let loadedBaseRender = false;

  for (const item of placedImages) {
    const x = item.xPt * scaleX;
    const y = item.yPt * scaleY;
    const w = item.widthPt * scaleX;
    const h = item.heightPt * scaleY;
    const rot = item.rotation || 0;
    const opacity = Math.max(0.05, Math.min(1, item.opacity));

    if (item.kind === 'text') {
      const fontScale = Math.min(scaleX, scaleY);
      const fontSizePt = Math.max(4, (item.fontSizePt || 18) * fontScale);
      const txt = item.text || '';

      if (Math.abs(rot) < 0.01 && isWinAnsiSafe(txt)) {
        if (item.hasBgCover) {
          const bg = hexToRgbValues01(item.bgColor || '#ffffff');
          page.drawRectangle({
            x,
            y: pageH - y - h,
            width: w,
            height: h,
            color: rgb(bg.r, bg.g, bg.b),
            opacity,
          });
        }
        if (txt.trim()) {
          const font = await getFont(
            item.fontFamily || 'sans',
            Boolean(item.bold),
            Boolean(item.italic)
          );
          const tc = hexToRgbValues01(item.textColor || '#0f172a');
          const pad = 2 * fontScale;
          const lines = wrapTextLinesPdfLib(txt, font, fontSizePt, w - pad * 2);
          const lineHeight = fontSizePt * 1.25;
          const align = item.textAlign || 'center';

          lines.forEach((line, lIdx) => {
            if (!line) return;
            const lineWidth = font.widthOfTextAtSize(line, fontSizePt);
            let drawX = x + pad;
            if (align === 'center') {
              drawX = x + (w - lineWidth) / 2;
            } else if (align === 'right') {
              drawX = x + w - pad - lineWidth;
            }
            const baselineFromTop = y + pad + fontSizePt * 0.88 + lIdx * lineHeight;
            page.drawText(line, {
              x: drawX,
              y: pageH - baselineFromTop,
              size: fontSizePt,
              font,
              color: rgb(tc.r, tc.g, tc.b),
              opacity,
            });
          });
        }
      } else {
        const pngUrl = await renderPlacedTextAsPngDataUrl(item, w, h, fontSizePt);
        const embeddedTextImg = await embedDataUrlImage(pdfDoc, pngUrl);
        if (Math.abs(rot) < 0.01) {
          page.drawImage(embeddedTextImg, {
            x,
            y: pageH - y - h,
            width: w,
            height: h,
            opacity,
          });
        } else {
          const cx = x + w / 2;
          const cy = pageH - (y + h / 2);
          const rad = (-rot * Math.PI) / 180;
          const dx = -w / 2;
          const dy = -h / 2;
          const rx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
          const ry = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
          page.drawImage(embeddedTextImg, {
            x: rx,
            y: ry,
            width: w,
            height: h,
            rotate: degrees(-rot),
            opacity,
          });
        }
      }
      continue;
    }

    let finalImgUrl =
      item.processedDataUrl ||
      (item.removeSolidBg
        ? await processImageEffectsToDataUrl({
            sourceDataUrl: item.dataUrl,
            cropShape: 'rect',
            cornerRadiusPct: 0,
            removeSolidBg: true,
            removeBgColor: item.removeBgColor || '#ffffff',
            removeBgTolerance: item.removeBgTolerance ?? 22,
            removeBgFeather: item.removeBgFeather ?? 12,
          })
        : item.dataUrl);

    let drawOpacity = opacity;
    const blend = item.blendMode || 'normal';
    if (blend !== 'normal' && Math.abs(rot) < 0.5) {
      if (!loadedBaseRender) {
        loadedBaseRender = true;
        cachedBaseRender = getBaseRenderDataUrl ? await getBaseRenderDataUrl() : undefined;
      }
      finalImgUrl = await compositeBlendedOverlayAgainstBase({
        fgDataUrl: finalImgUrl,
        blendMode: blend,
        opacity,
        xPt: x,
        yPt: y,
        wPt: w,
        hPt: h,
        pageW,
        pageH,
        basePageRenderDataUrl: cachedBaseRender,
      });
      drawOpacity = 1;
    }

    let embedded = embeddedCache.get(finalImgUrl);
    if (!embedded) {
      embedded = await embedDataUrlImage(pdfDoc, finalImgUrl);
      embeddedCache.set(finalImgUrl, embedded);
    }

    if (Math.abs(rot) < 0.01) {
      page.drawImage(embedded, {
        x,
        y: pageH - y - h,
        width: w,
        height: h,
        opacity: drawOpacity,
      });
    } else {
      const cx = x + w / 2;
      const cy = pageH - (y + h / 2);
      const rad = (-rot * Math.PI) / 180;
      const dx = -w / 2;
      const dy = -h / 2;
      const rx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      const ry = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
      page.drawImage(embedded, {
        x: rx,
        y: ry,
        width: w,
        height: h,
        rotate: degrees(-rot),
        opacity: drawOpacity,
      });
    }
  }
}

/**
 * Lossless PDF merge using pdf-lib.
 * Supports PDF pages, multi-image/text pages, per-page overlays, and uniform vs default page sizing.
 */
export async function buildMergedPdfBlob(params: {
  mode: 'by-file' | 'by-page';
  docs: MergePdfSourceDoc[];
  pageItems: MergePdfPageItem[];
  fileName: string;
  sizeSettings?: MergePageSizeSettings;
  onProgress?: (percent: number, label: string) => void;
}): Promise<{ blob: Blob; fileName: string; totalPages: number }> {
  const {
    mode,
    docs,
    pageItems,
    fileName,
    sizeSettings = { mode: 'default', preset: 'match-first', orientation: 'portrait' },
    onProgress,
  } = params;

  onProgress?.(5, 'Menyiapkan dokumen PDF tujuan...');
  const mergedPdf = await PDFDocument.create();
  mergedPdf.setCreator('HSN PDF Converter');
  mergedPdf.setProducer('HSN PDF Converter');

  const loadedCache = new Map<string, PDFDocument>();
  const pdfJsCache = new Map<string, pdfjsLib.PDFDocumentProxy>();
  const embeddedImgCache = new Map<string, PDFImage>();
  const fontCache = new Map<string, PDFFont>();

  const getSourcePdf = async (docId: string): Promise<PDFDocument> => {
    const cached = loadedCache.get(docId);
    if (cached) return cached;
    const found = docs.find((d) => d.id === docId);
    if (!found || !found.buffer) {
      throw new Error('Dokumen sumber tidak ditemukan.');
    }
    const parsed = await PDFDocument.load(found.buffer.slice(0));
    loadedCache.set(docId, parsed);
    return parsed;
  };

  const renderSourcePdfPagePatch = async (
    docId: string,
    pageNumber: number,
    targetW: number,
    targetH: number,
    totalCwRot: number
  ): Promise<string | undefined> => {
    try {
      let pdfJsDoc = pdfJsCache.get(docId);
      if (!pdfJsDoc) {
        const found = docs.find((d) => d.id === docId);
        if (!found?.buffer) return undefined;
        pdfJsDoc = await pdfjsLib.getDocument({ data: new Uint8Array(found.buffer.slice(0)) }).promise;
        pdfJsCache.set(docId, pdfJsDoc);
      }
      const p = await pdfJsDoc.getPage(pageNumber);
      const vp1 = p.getViewport({ scale: 1, rotation: totalCwRot });
      const scale = Math.min(targetW / Math.max(1, vp1.width), targetH / Math.max(1, vp1.height));
      const renderScale = 2;
      const vp = p.getViewport({ scale: renderScale, rotation: totalCwRot });

      const tmpCanvas = document.createElement('canvas');
      tmpCanvas.width = Math.max(1, Math.round(vp.width));
      tmpCanvas.height = Math.max(1, Math.round(vp.height));
      const tmpCtx = tmpCanvas.getContext('2d');
      if (!tmpCtx) return undefined;
      tmpCtx.fillStyle = '#ffffff';
      tmpCtx.fillRect(0, 0, tmpCanvas.width, tmpCanvas.height);
      await p.render({ canvas: tmpCanvas, canvasContext: tmpCtx, viewport: vp }).promise;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = Math.max(1, Math.round(targetW * renderScale));
      outCanvas.height = Math.max(1, Math.round(targetH * renderScale));
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) return tmpCanvas.toDataURL('image/png');
      outCtx.fillStyle = '#ffffff';
      outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
      const dw = vp1.width * scale * renderScale;
      const dh = vp1.height * scale * renderScale;
      outCtx.drawImage(
        tmpCanvas,
        (outCanvas.width - dw) / 2,
        (outCanvas.height - dh) / 2,
        dw,
        dh
      );
      return outCanvas.toDataURL('image/png');
    } catch {
      return undefined;
    }
  };

  // Flatten work list so both 'by-file' and 'by-page' go through the exact same page-size & image rendering pipeline
  const workItems: MergePdfPageItem[] = [];

  if (mode === 'by-file') {
    for (const doc of docs) {
      if (doc.kind === 'image-page') {
        const dim = doc.pageDimensions[0] || { widthPt: 595.28, heightPt: 841.89 };
        workItems.push({
          id: doc.id,
          sourceType: 'image-page',
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
          pageNumber: 1,
          thumbnailUrl: doc.thumbnails[0] || '',
          widthPt: dim.widthPt,
          heightPt: dim.heightPt,
          rotationDelta: doc.rotationDelta,
          placedImages: doc.placedImages || [],
        });
      } else {
        const parsedRange = parsePageRangeExpression(doc.pageRangeInput, doc.numPages);
        if (parsedRange.error) {
          throw new Error(`${doc.fileName}: ${parsedRange.error}`);
        }
        for (const pNum of parsedRange.pages) {
          const dim = doc.pageDimensions[pNum - 1] || { widthPt: 595.28, heightPt: 841.89 };
          workItems.push({
            id: `${doc.id}-${pNum}`,
            sourceType: 'pdf-page',
            sourceDocId: doc.id,
            sourceFileName: doc.fileName,
            pageNumber: pNum,
            thumbnailUrl: doc.thumbnails[pNum - 1] || '',
            widthPt: dim.widthPt,
            heightPt: dim.heightPt,
            rotationDelta: doc.rotationDelta,
            placedImages: [],
          });
        }
      }
    }
  } else {
    workItems.push(...pageItems);
  }

  if (workItems.length === 0) {
    throw new Error('Tidak ada halaman yang siap untuk digabungkan.');
  }

  const uniformTarget =
    sizeSettings.mode === 'uniform' ? resolveTargetPageSizePt(sizeSettings, docs) : null;

  let totalAdded = 0;

  for (let i = 0; i < workItems.length; i++) {
    const item = workItems[i];
    if (i % 3 === 0 || i === workItems.length - 1) {
      onProgress?.(
        10 + Math.round(((i + 1) / workItems.length) * 78),
        `Memproses halaman ${i + 1} dari ${workItems.length}...`
      );
    }

    if (item.sourceType === 'image-page') {
      const swap = item.rotationDelta === 90 || item.rotationDelta === 270;
      const baseW = swap ? item.heightPt : item.widthPt;
      const baseH = swap ? item.widthPt : item.heightPt;
      const pageW = uniformTarget ? uniformTarget.widthPt : baseW;
      const pageH = uniformTarget ? uniformTarget.heightPt : baseH;

      const outPage = mergedPdf.addPage([pageW, pageH]);
      const uniformScale = uniformTarget ? Math.min(pageW / baseW, pageH / baseH) : 1;

      await drawPlacedImagesOnPdfPage({
        pdfDoc: mergedPdf,
        page: outPage,
        pageW,
        pageH,
        placedImages: item.placedImages,
        scaleX: pageW / item.widthPt,
        scaleY: pageH / item.heightPt,
        embeddedCache: embeddedImgCache,
        fontCache,
      });
      void uniformScale;
      totalAdded++;
      continue;
    }

    // PDF page
    const srcPdf = await getSourcePdf(item.sourceDocId);
    const srcPage = srcPdf.getPage(item.pageNumber - 1);
    const srcRot = ((srcPage.getRotation().angle % 360) + 360) % 360;
    const totalCwRot = (srcRot + item.rotationDelta) % 360;
    const unrotW = srcPage.getWidth();
    const unrotH = srcPage.getHeight();
    const visW = totalCwRot === 90 || totalCwRot === 270 ? unrotH : unrotW;
    const visH = totalCwRot === 90 || totalCwRot === 270 ? unrotW : unrotH;

    const needsUniformResize =
      uniformTarget !== null &&
      (Math.abs(visW - uniformTarget.widthPt) > 1.5 ||
        Math.abs(visH - uniformTarget.heightPt) > 1.5);

    const hasPlacedImages = item.placedImages.length > 0;

    if (!needsUniformResize && !hasPlacedImages) {
      // Fast lossless copyPages path
      const [copied] = await mergedPdf.copyPages(srcPdf, [item.pageNumber - 1]);
      if (item.rotationDelta !== 0) {
        copied.setRotation(degrees((srcRot + item.rotationDelta) % 360));
      }
      mergedPdf.addPage(copied);
      totalAdded++;
      continue;
    }

    // Embed page into target dimensions (supports lossless uniform scaling & overlay images)
    const targetW = uniformTarget ? uniformTarget.widthPt : visW;
    const targetH = uniformTarget ? uniformTarget.heightPt : visH;
    const outPage = mergedPdf.addPage([targetW, targetH]);
    const embeddedPage = await mergedPdf.embedPage(srcPage);

    const scale = Math.min(targetW / visW, targetH / visH);
    const drawW = unrotW * scale;
    const drawH = unrotH * scale;
    const cx = targetW / 2;
    const cy = targetH / 2;

    if (totalCwRot === 0) {
      outPage.drawPage(embeddedPage, {
        x: cx - drawW / 2,
        y: cy - drawH / 2,
        width: drawW,
        height: drawH,
      });
    } else {
      const rad = (-totalCwRot * Math.PI) / 180;
      const dx = -drawW / 2;
      const dy = -drawH / 2;
      const rx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      const ry = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
      outPage.drawPage(embeddedPage, {
        x: rx,
        y: ry,
        width: drawW,
        height: drawH,
        rotate: degrees(-totalCwRot),
      });
    }

    if (hasPlacedImages) {
      await drawPlacedImagesOnPdfPage({
        pdfDoc: mergedPdf,
        page: outPage,
        pageW: targetW,
        pageH: targetH,
        placedImages: item.placedImages,
        scaleX: targetW / Math.max(1, visW),
        scaleY: targetH / Math.max(1, visH),
        embeddedCache: embeddedImgCache,
        fontCache,
        getBaseRenderDataUrl: () =>
          renderSourcePdfPagePatch(
            item.sourceDocId,
            item.pageNumber,
            targetW,
            targetH,
            item.rotationDelta
          ),
      });
    }

    totalAdded++;
  }

  onProgress?.(92, 'Menyimpan berkas PDF gabungan...');
  const bytes = await mergedPdf.save();
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const finalName = sanitizeFileName(fileName, 'pdf');

  onProgress?.(100, 'Selesai!');
  return { blob, fileName: finalName, totalPages: totalAdded };
}

/**
 * Lossless PDF split using pdf-lib. Builds one PDF Blob per SplitGroupSpec.
 */
export async function buildSplitPdfOutputs(params: {
  sourceBuffer: ArrayBuffer;
  groups: SplitGroupSpec[];
  onProgress?: (percent: number, label: string) => void;
}): Promise<BuiltSplitOutput[]> {
  const { sourceBuffer, groups, onProgress } = params;
  if (groups.length === 0) {
    throw new Error('Tidak ada bagian halaman yang akan dipisahkan.');
  }

  onProgress?.(8, 'Membaca dokumen sumber...');
  const srcDoc = await PDFDocument.load(sourceBuffer.slice(0));
  const outputs: BuiltSplitOutput[] = [];

  for (let i = 0; i < groups.length; i++) {
    const grp = groups[i];
    onProgress?.(
      12 + Math.round(((i + 0.5) / groups.length) * 80),
      `Membuat ${grp.fileName} (${i + 1}/${groups.length})...`
    );

    const outDoc = await PDFDocument.create();
    outDoc.setCreator('HSN PDF Converter');
    outDoc.setProducer('HSN PDF Converter');

    const indices = grp.pageNumbers.map((p) => p - 1);
    const copied = await outDoc.copyPages(srcDoc, indices);
    for (const page of copied) {
      outDoc.addPage(page);
    }

    const bytes = await outDoc.save();
    outputs.push({
      fileName: grp.fileName,
      blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
      pageCount: grp.pageNumbers.length,
      pageLabel: grp.label,
    });
  }

  onProgress?.(96, 'Menyiapkan hasil...');
  return outputs;
}

export async function buildSplitExportPayload(params: {
  sourceBuffer: ArrayBuffer;
  sourceFileName: string;
  groups: SplitGroupSpec[];
  onProgress?: (percent: number, label: string) => void;
}): Promise<{ blob: Blob; fileName: string; mimeType: string; fileCount: number }> {
  const { sourceBuffer, sourceFileName, groups, onProgress } = params;
  const outputs = await buildSplitPdfOutputs({ sourceBuffer, groups, onProgress });

  if (outputs.length === 1) {
    onProgress?.(100, 'Selesai!');
    return {
      blob: outputs[0].blob,
      fileName: outputs[0].fileName,
      mimeType: 'application/pdf',
      fileCount: 1,
    };
  }

  onProgress?.(94, 'Mengemas semua file PDF ke arsip ZIP...');
  const zip = new JSZip();
  const usedNames = new Set<string>();
  for (const out of outputs) {
    let uniqueName = out.fileName;
    let counter = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = out.fileName.replace(/\.pdf$/i, `-${counter}.pdf`);
      counter++;
    }
    usedNames.add(uniqueName);
    zip.file(uniqueName, out.blob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const cleanBase = sourceFileName.replace(/\.pdf$/i, '') || 'HSN-Pecah';
  onProgress?.(100, 'Selesai!');
  return {
    blob: zipBlob,
    fileName: sanitizeFileName(`${cleanBase}-pecah`, 'zip'),
    mimeType: 'application/zip',
    fileCount: outputs.length,
  };
}

export async function downloadSingleSplitGroup(params: {
  sourceBuffer: ArrayBuffer;
  group: SplitGroupSpec;
}): Promise<void> {
  const outputs = await buildSplitPdfOutputs({
    sourceBuffer: params.sourceBuffer,
    groups: [params.group],
  });
  if (outputs[0]) {
    triggerBlobDownload(outputs[0].blob, outputs[0].fileName);
  }
}
