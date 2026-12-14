import { jsPDF } from 'jspdf';
import { CropRect, PaperSizeKey } from '../types/pdf';
import { PAPER_SIZES, sanitizeFileName } from './paperSizes';

export type ScanFilterPreset = 'magic-bw' | 'color-clean' | 'grayscale' | 'original';

export interface ScanAdjustments {
  preset: ScanFilterPreset;
  brightness: number; // -40 to +40
  contrast: number; // -40 to +60
  threshold: number; // 0 to 100 (white paper boost / shadow removal)
}

export interface ScannedPageItem {
  id: string;
  name: string;
  sourceDataUrl: string;
  processedDataUrl: string;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  crop?: CropRect;
  adjustments: ScanAdjustments;
}

export const DEFAULT_SCAN_ADJUSTMENTS: ScanAdjustments = {
  preset: 'magic-bw',
  brightness: 10,
  contrast: 24,
  threshold: 52,
};

export const SCAN_FILTER_OPTIONS: Array<{
  id: ScanFilterPreset;
  label: string;
  desc: string;
}> = [
  { id: 'magic-bw', label: 'Dokumen Bersih', desc: 'Kertas putih cerah & teks tajam' },
  { id: 'color-clean', label: 'Warna Jelas', desc: 'Pertahankan stempel & warna asli' },
  { id: 'grayscale', label: 'Abu-Abu', desc: 'Monokrom halus untuk fotokopi' },
  { id: 'original', label: 'Asli', desc: 'Tanpa filter pemindai' },
];

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export async function processScannedImage(
  sourceDataUrl: string,
  rotation: 0 | 90 | 180 | 270,
  crop: CropRect | undefined,
  adjustments: ScanAdjustments
): Promise<{ processedDataUrl: string; width: number; height: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal memproses gambar pindaian.'));
    el.src = sourceDataUrl;
  });

  const sx = crop ? Math.max(0, Math.round(crop.x * img.width)) : 0;
  const sy = crop ? Math.max(0, Math.round(crop.y * img.height)) : 0;
  const sw = crop ? Math.max(1, Math.round(crop.width * img.width)) : img.width;
  const sh = crop ? Math.max(1, Math.round(crop.height * img.height)) : img.height;

  // Cap longest edge at 1800px for crisp scan quality & fast mobile processing
  const maxEdge = 1800;
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const rw = Math.max(1, Math.round(sw * scale));
  const rh = Math.max(1, Math.round(sh * scale));

  const rotated90or270 = rotation === 90 || rotation === 270;
  const outW = rotated90or270 ? rh : rw;
  const outH = rotated90or270 ? rw : rh;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Kanvas tidak tersedia untuk memproses hasil scan.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, sx, sy, sw, sh, -rw / 2, -rh / 2, rw, rh);
  ctx.restore();

  if (
    adjustments.preset !== 'original' ||
    adjustments.brightness !== 0 ||
    adjustments.contrast !== 0
  ) {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const data = imgData.data;

    const brightnessOffset = adjustments.brightness * 1.4;
    const contrastVal = adjustments.contrast * 1.8;
    const contrastFactor = (259 * (contrastVal + 255)) / (255 * (259 - contrastVal));
    // White threshold pivot (145..235)
    const whitePivot = 232 - adjustments.threshold * 0.85;

    for (let i = 0; i < data.length; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      r = contrastFactor * (r - 128) + 128 + brightnessOffset;
      g = contrastFactor * (g - 128) + 128 + brightnessOffset;
      b = contrastFactor * (b - 128) + 128 + brightnessOffset;

      if (adjustments.preset === 'grayscale') {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = lum;
      } else if (adjustments.preset === 'magic-bw') {
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum >= whitePivot) {
          // Whiten paper background smoothly
          const lift = Math.min(1, (lum - whitePivot) / Math.max(18, 255 - whitePivot));
          lum = lum + (255 - lum) * (0.68 + lift * 0.32);
        } else {
          // Deepen ink strokes cleanly
          const ratio = lum / Math.max(1, whitePivot);
          lum = Math.pow(ratio, 1.38) * whitePivot * 0.72;
        }
        r = g = b = lum;
      } else if (adjustments.preset === 'color-clean') {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        const saturation = maxCh - minCh;
        // Neutral bright paper pixels get pulled cleanly toward white while colorful ink stays vivid
        if (lum >= whitePivot && saturation < 38) {
          const pull = 0.72;
          r = r + (255 - r) * pull;
          g = g + (255 - g) * pull;
          b = b + (255 - b) * pull;
        }
      }

      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
    }

    ctx.putImageData(imgData, 0, 0);
  }

  return {
    processedDataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: outW,
    height: outH,
  };
}

export function buildScannedPdfBlob(
  pages: ScannedPageItem[],
  options: {
    fileName: string;
    paperSize: Exclude<PaperSizeKey, 'custom'>;
    marginMm: number;
  }
): { blob: Blob; fileName: string } {
  if (pages.length === 0) {
    throw new Error('Tambahkan minimal 1 halaman hasil scan terlebih dahulu.');
  }

  let pdf: jsPDF | null = null;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const isLand = p.width > p.height;

    let pageW: number;
    let pageH: number;
    let orientation: 'portrait' | 'landscape';

    if (options.paperSize === 'fit') {
      const pxToMm = 25.4 / 150;
      pageW = Math.max(60, p.width * pxToMm);
      pageH = Math.max(60, p.height * pxToMm);
      orientation = pageW > pageH ? 'landscape' : 'portrait';
    } else {
      const preset = PAPER_SIZES[options.paperSize as keyof typeof PAPER_SIZES] ?? PAPER_SIZES.a4;
      orientation = isLand ? 'landscape' : 'portrait';
      pageW = orientation === 'landscape' ? preset.height : preset.width;
      pageH = orientation === 'landscape' ? preset.width : preset.height;
    }

    if (!pdf) {
      pdf = new jsPDF({
        orientation,
        unit: 'mm',
        format: [pageW, pageH],
        compress: true,
      });
    } else {
      pdf.addPage([pageW, pageH], orientation);
    }

    const margin = options.paperSize === 'fit' ? 0 : Math.max(0, Math.min(25, options.marginMm));
    const availW = Math.max(10, pageW - margin * 2);
    const availH = Math.max(10, pageH - margin * 2);
    const ratio = Math.min(availW / p.width, availH / p.height);
    const drawW = p.width * ratio;
    const drawH = p.height * ratio;
    const drawX = margin + (availW - drawW) / 2;
    const drawY = margin + (availH - drawH) / 2;

    pdf.addImage(p.processedDataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'MEDIUM');
  }

  if (!pdf) {
    throw new Error('Gagal membuat PDF hasil scan.');
  }

  return {
    blob: pdf.output('blob'),
    fileName: sanitizeFileName(options.fileName || 'hasil-scan-dokumen', 'pdf'),
  };
}
