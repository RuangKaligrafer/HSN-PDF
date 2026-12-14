import { CollageItem, UploadedImage } from '../types/pdf';
import { createId } from './imageLoader';

export type CollagePresetId =
  | 'auto'
  | '2x1'
  | '1x2'
  | '2x2'
  | '2x3'
  | '3x3'
  | 'magazine'
  | 'ktp-2up';

export interface CollagePresetMeta {
  id: CollagePresetId;
  label: string;
  description: string;
}

export const COLLAGE_PRESETS: CollagePresetMeta[] = [
  { id: 'auto', label: 'Auto Rapi', description: 'Susun otomatis semua gambar' },
  { id: '1x2', label: '2 Susun (Atas-Bawah)', description: '1 kolom × 2 baris' },
  { id: '2x1', label: '2 Sebelah (Kiri-Kanan)', description: '2 kolom × 1 baris' },
  { id: '2x2', label: 'Grid 2×2', description: '4 gambar simetris' },
  { id: '2x3', label: 'Grid 2×3', description: '6 gambar per halaman' },
  { id: '3x3', label: 'Grid 3×3', description: '9 gambar kompak' },
  { id: 'magazine', label: 'Majalah (1+2)', description: '1 besar atas + 2 bawah' },
  { id: 'ktp-2up', label: 'Kartu / KTP 2-Up', description: 'Ukuran kartu proporsional' },
];

export function createCollageImageItem(
  img: UploadedImage,
  pageW: number,
  pageH: number,
  zIndex: number,
  offsetIndex = 0,
  dropCoords?: { xMm: number; yMm: number }
): CollageItem {
  const aspect = img.width / Math.max(1, img.height);
  const maxW = pageW * 0.48;
  const maxH = pageH * 0.36;

  let w = maxW;
  let h = w / aspect;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }

  let x: number;
  let y: number;
  if (dropCoords) {
    x = Math.min(pageW - w - 4, Math.max(4, dropCoords.xMm - w / 2 + offsetIndex * 6));
    y = Math.min(pageH - h - 4, Math.max(4, dropCoords.yMm - h / 2 + offsetIndex * 6));
  } else {
    const shift = (offsetIndex % 6) * 8;
    x = Math.min(pageW - w - 10, Math.max(10, (pageW - w) / 2 + shift - 16));
    y = Math.min(pageH - h - 10, Math.max(10, (pageH - h) / 2 + shift - 16));
  }

  return {
    id: createId('col'),
    type: 'image',
    name: img.name,
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    width: Number(w.toFixed(1)),
    height: Number(h.toFixed(1)),
    rotation: 0,
    zIndex,
    opacity: 1,
    lockAspect: true,
    dataUrl: img.dataUrl,
    originalDataUrl: img.originalDataUrl || img.dataUrl,
    originalWidth: img.originalWidth || img.width,
    originalHeight: img.originalHeight || img.height,
    crop: img.crop,
    naturalWidth: img.width,
    naturalHeight: img.height,
    fit: 'cover',
    borderRadiusMm: 2,
    borderWidthMm: 0,
    borderColor: '#0f172a',
    shadow: false,
  };
}

export function createCollageTextItem(pageW: number, pageH: number, zIndex: number): CollageItem {
  const w = Math.min(130, pageW * 0.65);
  const h = 18;
  return {
    id: createId('txt'),
    type: 'text',
    name: 'Teks Judul',
    x: Number(((pageW - w) / 2).toFixed(1)),
    y: Number(Math.max(12, pageH * 0.06).toFixed(1)),
    width: Number(w.toFixed(1)),
    height: h,
    rotation: 0,
    zIndex,
    opacity: 1,
    lockAspect: false,
    text: 'Judul Dokumen Anda',
    fontFamily: 'sans',
    fontSizePt: 20,
    fontWeight: 'bold',
    italic: false,
    textColor: '#0f172a',
    textAlign: 'center',
  };
}

export function applyPresetToItems(
  items: CollageItem[],
  preset: CollagePresetId,
  pageW: number,
  pageH: number,
  marginMm: number,
  gapMm: number
): CollageItem[] {
  const imageItems = items.filter((i) => i.type === 'image');
  const nonImageItems = items.filter((i) => i.type !== 'image');

  if (imageItems.length === 0) return items;

  const usableW = Math.max(20, pageW - marginMm * 2);
  const usableH = Math.max(20, pageH - marginMm * 2);

  if (preset === 'ktp-2up') {
    // Standard ID card proportion ~ 85.6 × 54 mm (scaled nicely up to 110mm wide)
    const cardW = Math.min(usableW * 0.72, 105);
    const cardH = cardW * (54 / 85.6);
    const totalH = imageItems.length * cardH + (imageItems.length - 1) * Math.max(gapMm, 8);
    const startY = Math.max(marginMm, (pageH - totalH) / 2);

    const arranged = imageItems.map((item, idx) => ({
      ...item,
      x: Number(((pageW - cardW) / 2).toFixed(1)),
      y: Number((startY + idx * (cardH + Math.max(gapMm, 8))).toFixed(1)),
      width: Number(cardW.toFixed(1)),
      height: Number(cardH.toFixed(1)),
      rotation: 0,
      fit: 'contain' as const,
      borderRadiusMm: 2,
    }));
    return [...arranged, ...nonImageItems];
  }

  if (preset === 'magazine' && imageItems.length >= 2) {
    const heroH = (usableH - gapMm) * 0.56;
    const subH = usableH - gapMm - heroH;
    const subItems = imageItems.slice(1);
    const subCols = Math.max(1, Math.min(subItems.length, 3));
    const subRows = Math.ceil(subItems.length / subCols);
    const cellW = (usableW - gapMm * (subCols - 1)) / subCols;
    const cellH = (subH - gapMm * (subRows - 1)) / subRows;

    const arranged: CollageItem[] = imageItems.map((item, idx) => {
      if (idx === 0) {
        return {
          ...item,
          x: Number(marginMm.toFixed(1)),
          y: Number(marginMm.toFixed(1)),
          width: Number(usableW.toFixed(1)),
          height: Number(heroH.toFixed(1)),
          rotation: 0,
        };
      }
      const subIdx = idx - 1;
      const col = subIdx % subCols;
      const row = Math.floor(subIdx / subCols);
      return {
        ...item,
        x: Number((marginMm + col * (cellW + gapMm)).toFixed(1)),
        y: Number((marginMm + heroH + gapMm + row * (cellH + gapMm)).toFixed(1)),
        width: Number(cellW.toFixed(1)),
        height: Number(cellH.toFixed(1)),
        rotation: 0,
      };
    });
    return [...arranged, ...nonImageItems];
  }

  let cols = 2;
  let rows = 2;

  switch (preset) {
    case '1x2':
      cols = 1;
      rows = Math.max(2, imageItems.length);
      break;
    case '2x1':
      cols = Math.max(2, imageItems.length);
      rows = 1;
      break;
    case '2x2':
      cols = 2;
      rows = Math.max(2, Math.ceil(imageItems.length / 2));
      break;
    case '2x3':
      cols = 2;
      rows = Math.max(3, Math.ceil(imageItems.length / 2));
      break;
    case '3x3':
      cols = 3;
      rows = Math.max(3, Math.ceil(imageItems.length / 3));
      break;
    case 'auto':
    default: {
      const n = imageItems.length;
      if (n === 1) {
        cols = 1;
        rows = 1;
      } else if (n === 2) {
        cols = pageW > pageH ? 2 : 1;
        rows = pageW > pageH ? 1 : 2;
      } else if (n <= 4) {
        cols = 2;
        rows = Math.ceil(n / 2);
      } else if (n <= 6) {
        cols = pageW > pageH ? 3 : 2;
        rows = Math.ceil(n / cols);
      } else {
        cols = 3;
        rows = Math.ceil(n / 3);
      }
      break;
    }
  }

  const cellW = (usableW - gapMm * (cols - 1)) / cols;
  const cellH = (usableH - gapMm * (rows - 1)) / rows;

  const arranged = imageItems.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return {
      ...item,
      x: Number((marginMm + col * (cellW + gapMm)).toFixed(1)),
      y: Number((marginMm + row * (cellH + gapMm)).toFixed(1)),
      width: Number(cellW.toFixed(1)),
      height: Number(cellH.toFixed(1)),
      rotation: 0,
    };
  });

  return [...arranged, ...nonImageItems];
}
