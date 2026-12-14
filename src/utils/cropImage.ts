import { CropRect } from '../types/pdf';
import { loadImageElement } from './imageLoader';

export interface CroppedResult {
  dataUrl: string;
  width: number;
  height: number;
  crop: CropRect;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

export function isFullCrop(crop?: CropRect): boolean {
  if (!crop) return true;
  return (
    crop.x <= 0.001 &&
    crop.y <= 0.001 &&
    crop.width >= 0.999 &&
    crop.height >= 0.999
  );
}

/**
 * Bakes a 0/90/180/270 degree rotation into a new dataUrl so crop coordinates
 * match the exact visual orientation shown to the user.
 */
export async function bakeRotationToDataUrl(
  srcDataUrl: string,
  rotation: 0 | 90 | 180 | 270,
  mimeType = 'image/png'
): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(srcDataUrl);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  if (rotation === 0) {
    return { dataUrl: srcDataUrl, width: natW, height: natH };
  }

  const swapped = rotation === 90 || rotation === 270;
  const outW = swapped ? natH : natW;
  const outH = swapped ? natW : natH;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal memproses rotasi gambar.');
  }

  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -natW / 2, -natH / 2);

  const safeMime = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl = canvas.toDataURL(safeMime, safeMime === 'image/jpeg' ? 0.95 : undefined);
  return { dataUrl, width: outW, height: outH };
}

export async function renderCroppedDataUrl(
  originalDataUrl: string,
  crop: CropRect,
  mimeType = 'image/png'
): Promise<CroppedResult> {
  const img = await loadImageElement(originalDataUrl);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const clampedX = Math.max(0, Math.min(0.98, crop.x));
  const clampedY = Math.max(0, Math.min(0.98, crop.y));
  const clampedW = Math.max(0.02, Math.min(1 - clampedX, crop.width));
  const clampedH = Math.max(0.02, Math.min(1 - clampedY, crop.height));

  const sx = Math.round(clampedX * natW);
  const sy = Math.round(clampedY * natH);
  const sw = Math.max(1, Math.min(natW - sx, Math.round(clampedW * natW)));
  const sh = Math.max(1, Math.min(natH - sy, Math.round(clampedH * natH)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat kanvas untuk crop gambar.');
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

  const safeMime = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl = canvas.toDataURL(safeMime, safeMime === 'image/jpeg' ? 0.95 : undefined);

  return {
    dataUrl,
    width: sw,
    height: sh,
    crop: {
      x: sx / natW,
      y: sy / natH,
      width: sw / natW,
      height: sh / natH,
    },
  };
}
