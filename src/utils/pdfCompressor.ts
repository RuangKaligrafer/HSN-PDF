import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { sanitizeFileName } from './paperSizes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type CompressionPresetId = 'light' | 'balanced' | 'extreme' | 'custom';

export interface CompressPdfOptions {
  dpi: number;
  jpegQuality: number;
  grayscale: boolean;
  fileName: string;
}

export const COMPRESSION_PRESETS: Record<
  Exclude<CompressionPresetId, 'custom'>,
  { label: string; desc: string; dpi: number; jpegQuality: number; grayscale: boolean }
> = {
  light: {
    label: 'Kompresi Ringan',
    desc: '180 DPI · Kualitas tinggi untuk presentasi & cetak tajam',
    dpi: 180,
    jpegQuality: 0.85,
    grayscale: false,
  },
  balanced: {
    label: 'Seimbang (Rekomendasi)',
    desc: '130 DPI · Ukuran jauh lebih hemat, teks & foto tetap jernih',
    dpi: 130,
    jpegQuality: 0.72,
    grayscale: false,
  },
  extreme: {
    label: 'Kompresi Maksimal',
    desc: '96 DPI · Ukuran minimum untuk syarat unggah portal / email',
    dpi: 96,
    jpegQuality: 0.54,
    grayscale: false,
  },
};

export interface CompressedPdfResult {
  blob: Blob;
  fileName: string;
  originalSize: number;
  compressedSize: number;
  savedPercent: number;
  pageCount: number;
  firstPagePreviewUrl: string;
}

export async function compressPdfDocument(
  doc: pdfjsLib.PDFDocumentProxy,
  selectedPageNumbers: number[],
  originalSize: number,
  options: CompressPdfOptions,
  onProgress?: (percent: number, label: string) => void
): Promise<CompressedPdfResult> {
  const pagesToProcess =
    selectedPageNumbers.length > 0
      ? [...selectedPageNumbers].sort((a, b) => a - b)
      : Array.from({ length: doc.numPages }, (_, i) => i + 1);

  if (pagesToProcess.length === 0) {
    throw new Error('Tidak ada halaman PDF yang dipilih untuk dikompres.');
  }

  const targetScale = Math.max(0.75, Math.min(3.5, options.dpi / 72));
  const quality = Math.max(0.3, Math.min(0.96, options.jpegQuality));

  let pdf: jsPDF | null = null;
  let firstPagePreviewUrl = '';

  for (let i = 0; i < pagesToProcess.length; i++) {
    const pageNum = pagesToProcess[i];
    onProgress?.(
      Math.round(((i + 0.3) / pagesToProcess.length) * 92),
      `Mengompres halaman ${i + 1} dari ${pagesToProcess.length}...`
    );

    const page = await doc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const widthMm = (baseViewport.width * 25.4) / 72;
    const heightMm = (baseViewport.height * 25.4) / 72;
    const orientation: 'portrait' | 'landscape' = widthMm > heightMm ? 'landscape' : 'portrait';

    const renderViewport = page.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menginisialisasi kanvas kompresi PDF.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: renderViewport, canvas }).promise;

    if (options.grayscale) {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let p = 0; p < d.length; p += 4) {
        const lum = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
        d[p] = lum;
        d[p + 1] = lum;
        d[p + 2] = lum;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
    if (i === 0) {
      firstPagePreviewUrl = jpegDataUrl;
    }

    if (!pdf) {
      pdf = new jsPDF({
        orientation,
        unit: 'mm',
        format: [widthMm, heightMm],
        compress: true,
      });
    } else {
      pdf.addPage([widthMm, heightMm], orientation);
    }

    pdf.addImage(jpegDataUrl, 'JPEG', 0, 0, widthMm, heightMm, undefined, 'FAST');
  }

  if (!pdf) {
    throw new Error('Gagal menghasilkan PDF terkompresi.');
  }

  onProgress?.(98, 'Menyusun berkas PDF akhir...');
  const blob = pdf.output('blob');
  const compressedSize = blob.size;
  const savedPercent =
    originalSize > 0 ? Math.round(((originalSize - compressedSize) / originalSize) * 100) : 0;

  return {
    blob,
    fileName: sanitizeFileName(options.fileName || 'dokumen-kompres', 'pdf'),
    originalSize,
    compressedSize,
    savedPercent,
    pageCount: pagesToProcess.length,
    firstPagePreviewUrl,
  };
}
