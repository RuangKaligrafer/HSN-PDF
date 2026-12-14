import { PageOrientation, PaperSizeKey } from '../types/pdf';

export interface PaperDimensionMm {
  width: number;
  height: number;
  label: string;
  subtitle: string;
}

export const PAPER_SIZES: Record<Exclude<PaperSizeKey, 'fit' | 'custom'>, PaperDimensionMm> = {
  a4: { width: 210, height: 297, label: 'A4', subtitle: '210 × 297 mm' },
  f4: { width: 215, height: 330, label: 'F4 / Folio', subtitle: '215 × 330 mm' },
  letter: { width: 215.9, height: 279.4, label: 'Letter', subtitle: '216 × 279 mm' },
  legal: { width: 215.9, height: 355.6, label: 'Legal', subtitle: '216 × 356 mm' },
  a5: { width: 148, height: 210, label: 'A5', subtitle: '148 × 210 mm' },
  a3: { width: 297, height: 420, label: 'A3', subtitle: '297 × 420 mm' },
};

export function getPageDimensionsMm(
  paperSize: PaperSizeKey,
  orientation: PageOrientation,
  customWidthMm = 210,
  customHeightMm = 297,
  imageWidthPx?: number,
  imageHeightPx?: number
): { width: number; height: number } {
  if (paperSize === 'fit' && imageWidthPx && imageHeightPx) {
    // Convert px at 150 DPI to mm (1 inch = 25.4mm)
    const w = Math.max(40, Math.min(600, (imageWidthPx / 150) * 25.4));
    const h = Math.max(40, Math.min(800, (imageHeightPx / 150) * 25.4));
    return { width: Number(w.toFixed(1)), height: Number(h.toFixed(1)) };
  }

  let baseW = customWidthMm;
  let baseH = customHeightMm;

  if (paperSize !== 'custom' && paperSize !== 'fit') {
    const spec = PAPER_SIZES[paperSize];
    baseW = spec.width;
    baseH = spec.height;
  }

  const clampedW = Math.max(50, Math.min(1000, baseW || 210));
  const clampedH = Math.max(50, Math.min(1000, baseH || 297));

  if (orientation === 'landscape') {
    return clampedW >= clampedH
      ? { width: clampedW, height: clampedH }
      : { width: clampedH, height: clampedW };
  }

  return clampedH >= clampedW
    ? { width: clampedW, height: clampedH }
    : { width: clampedH, height: clampedW };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeFileName(name: string, ext: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ');
  const base = cleaned || 'HSN-Dokumen';
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}
