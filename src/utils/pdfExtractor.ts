import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import { ExportImageFormat, ExtractedPdfPage, PdfToImageSettings } from '../types/pdf';
import { sanitizeFileName } from './paperSizes';
import { drawFreeWatermarkOnCanvas, preloadWatermarkIcon } from './watermark';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LoadedPdfDocument {
  doc: pdfjsLib.PDFDocumentProxy;
  fileName: string;
  fileSize: number;
  numPages: number;
  pages: ExtractedPdfPage[];
}

export async function loadPdfForExtraction(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  onProgress?: (percent: number, label: string) => void
): Promise<LoadedPdfDocument> {
  // Clone buffer so pdf.js worker transfer does not detach original reference if reused
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data: dataCopy });
  const doc = await loadingTask.promise;
  const pages: ExtractedPdfPage[] = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    onProgress?.(
      Math.round((pageNum / doc.numPages) * 100),
      `Memuat pratinjau halaman ${pageNum} dari ${doc.numPages}...`
    );

    const page = await doc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    // Target crisp ~420px wide thumbnail
    const thumbScale = Math.min(1.2, Math.max(0.35, 420 / baseViewport.width));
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

    pages.push({
      pageNumber: pageNum,
      thumbnailUrl: canvas.toDataURL('image/jpeg', 0.88),
      widthPt: Math.round(baseViewport.width),
      heightPt: Math.round(baseViewport.height),
      selected: true,
    });
  }

  return {
    doc,
    fileName,
    fileSize,
    numPages: doc.numPages,
    pages,
  };
}

export async function renderPdfPageToBlob(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  settings: PdfToImageSettings,
  applyWatermark = false
): Promise<{ blob: Blob; dataUrl: string; width: number; height: number }> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: settings.scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tidak dapat membuat konteks kanvas untuk merender halaman.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  if (applyWatermark) {
    const iconImg = await preloadWatermarkIcon();
    drawFreeWatermarkOnCanvas(ctx, canvas.width, canvas.height, iconImg);
  }

  const mime = getMimeFromFormat(settings.format);
  const quality = settings.format === 'png' ? undefined : settings.quality;
  const dataUrl = canvas.toDataURL(mime, quality);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal membuat file gambar.'))),
      mime,
      quality
    );
  });

  return {
    blob,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}

export function getMimeFromFormat(format: ExportImageFormat): string {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'png':
    default:
      return 'image/png';
  }
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSinglePdfPage(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  baseFileName: string,
  settings: PdfToImageSettings,
  applyWatermark = false
): Promise<void> {
  const { blob } = await renderPdfPageToBlob(doc, pageNumber, settings, applyWatermark);
  const cleanBase = baseFileName.replace(/\.pdf$/i, '');
  const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;
  const fileName = sanitizeFileName(`${cleanBase}-hal-${String(pageNumber).padStart(2, '0')}`, ext);
  triggerBlobDownload(blob, fileName);
}

export async function buildSelectedPagesExportBlob(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumbers: number[],
  baseFileName: string,
  settings: PdfToImageSettings,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  if (pageNumbers.length === 0) {
    throw new Error('Pilih minimal satu halaman untuk diekspor.');
  }

  const cleanBase = baseFileName.replace(/\.pdf$/i, '') || 'HSN-PDF';
  const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;

  if (pageNumbers.length === 1) {
    const pageNum = pageNumbers[0];
    onProgress?.(45, `Merender halaman ${pageNum}...`);
    const { blob } = await renderPdfPageToBlob(doc, pageNum, settings, applyWatermark);
    return {
      blob,
      fileName: sanitizeFileName(`${cleanBase}-hal-${String(pageNum).padStart(2, '0')}`, ext),
      mimeType: getMimeFromFormat(settings.format),
    };
  }

  const zip = new JSZip();
  for (let i = 0; i < pageNumbers.length; i++) {
    const pageNum = pageNumbers[i];
    onProgress?.(
      Math.round(((i + 0.3) / pageNumbers.length) * 85),
      `Mengekspor halaman ${pageNum} (${i + 1}/${pageNumbers.length})...`
    );

    const { blob } = await renderPdfPageToBlob(doc, pageNum, settings, applyWatermark);
    const fileName = `${cleanBase}-hal-${String(pageNum).padStart(2, '0')}.${ext}`;
    zip.file(fileName, blob);
  }

  onProgress?.(92, 'Mengemas arsip ZIP...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    blob: zipBlob,
    fileName: sanitizeFileName(`${cleanBase}-gambar`, 'zip'),
    mimeType: 'application/zip',
  };
}

export async function downloadSelectedPagesAsZip(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumbers: number[],
  baseFileName: string,
  settings: PdfToImageSettings,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<void> {
  const { blob, fileName } = await buildSelectedPagesExportBlob(
    doc,
    pageNumbers,
    baseFileName,
    settings,
    onProgress,
    applyWatermark
  );
  triggerBlobDownload(blob, fileName);
  onProgress?.(100, 'Selesai!');
}
