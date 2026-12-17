import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { CropRect, PaperSizeKey } from '../types/pdf';
import { PAPER_SIZES, sanitizeFileName } from './paperSizes';
import { drawFreeWatermarkOnCanvas, getWatermarkIconDataUrl, preloadWatermarkIcon } from './watermark';

export type ScanExportFormat = 'pdf' | 'image';
export type ScanFilterPreset = 'magic-bw' | 'color-clean' | 'grayscale' | 'original';

export interface QuadPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface DocumentQuad {
  tl: QuadPoint;
  tr: QuadPoint;
  br: QuadPoint;
  bl: QuadPoint;
}

export interface ScanSignatureItem {
  id: string;
  dataUrl: string; // Transparent PNG
  x: number; // normalized 0..1 of processed page width
  y: number; // normalized 0..1 of processed page height
  width: number; // normalized 0..1 of processed page width
  height: number; // normalized 0..1 of processed page height
}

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
  sourceWidth: number;
  sourceHeight: number;
  processedDataUrl: string;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  quad?: DocumentQuad;
  crop?: CropRect; // legacy fallback compatibility
  adjustments: ScanAdjustments;
  signatures: ScanSignatureItem[];
  autoDetected?: boolean;
}

export const FULL_DOCUMENT_QUAD: DocumentQuad = {
  tl: { x: 0, y: 0 },
  tr: { x: 1, y: 0 },
  br: { x: 1, y: 1 },
  bl: { x: 0, y: 1 },
};

export const DEFAULT_SCAN_ADJUSTMENTS: ScanAdjustments = {
  preset: 'magic-bw',
  brightness: 10,
  contrast: 24,
  threshold: 54,
};

export const SCAN_FILTER_OPTIONS: Array<{
  id: ScanFilterPreset;
  label: string;
  desc: string;
}> = [
  { id: 'magic-bw', label: 'Dokumen Tajam', desc: 'Kertas putih cerah & teks pekat' },
  { id: 'color-clean', label: 'Warna Jelas', desc: 'Pertahankan stempel & tanda tangan' },
  { id: 'grayscale', label: 'Abu-Abu', desc: 'Monokrom halus ala mesin fotokopi' },
  { id: 'original', label: 'Asli', desc: 'Tanpa filter pemindai' },
];

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function isFullQuad(quad?: DocumentQuad): boolean {
  if (!quad) return true;
  const eps = 0.004;
  return (
    Math.abs(quad.tl.x) < eps &&
    Math.abs(quad.tl.y) < eps &&
    Math.abs(quad.tr.x - 1) < eps &&
    Math.abs(quad.tr.y) < eps &&
    Math.abs(quad.br.x - 1) < eps &&
    Math.abs(quad.br.y - 1) < eps &&
    Math.abs(quad.bl.x) < eps &&
    Math.abs(quad.bl.y - 1) < eps
  );
}

export function cropRectToQuad(crop?: CropRect): DocumentQuad {
  if (!crop) return { ...FULL_DOCUMENT_QUAD };
  return {
    tl: { x: crop.x, y: crop.y },
    tr: { x: crop.x + crop.width, y: crop.y },
    br: { x: crop.x + crop.width, y: crop.y + crop.height },
    bl: { x: crop.x, y: crop.y + crop.height },
  };
}

interface Pt {
  x: number;
  y: number;
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function polygonArea(pts: Pt[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function convexHull(points: Pt[]): Pt[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower: Pt[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/**
 * Reduce a convex polygon with N >= 4 vertices down to the 4 strongest corners
 * by iteratively collapsing the vertex with the smallest triangle area.
 */
function simplifyHullToQuad(hull: Pt[]): Pt[] | null {
  if (hull.length < 4) return null;
  const pts = [...hull];
  while (pts.length > 4) {
    let minArea = Infinity;
    let minIdx = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const triArea = Math.abs(cross(prev, curr, next)) * 0.5;
      if (triArea < minArea) {
        minArea = triArea;
        minIdx = i;
      }
    }
    pts.splice(minIdx, 1);
  }
  return pts;
}

/**
 * Consistently order 4 points as [tl, tr, br, bl].
 */
export function orderQuadPoints(pts: Pt[]): DocumentQuad {
  // Sort by y ascending to find top two & bottom two, or use centroid angle + sum/diff
  const sortedBySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const tl = sortedBySum[0];
  const br = sortedBySum[3];

  const remaining = [sortedBySum[1], sortedBySum[2]];
  remaining.sort((a, b) => b.x - b.y - (a.x - a.y));
  const tr = remaining[0];
  const bl = remaining[1];

  return {
    tl: { x: clamp01(tl.x), y: clamp01(tl.y) },
    tr: { x: clamp01(tr.x), y: clamp01(tr.y) },
    br: { x: clamp01(br.x), y: clamp01(br.y) },
    bl: { x: clamp01(bl.x), y: clamp01(bl.y) },
  };
}

function isValidDocumentQuad(quad: DocumentQuad): boolean {
  const pts = [quad.tl, quad.tr, quad.br, quad.bl];
  const area = polygonArea(pts);
  if (area < 0.12 || area > 0.96) return false;

  // Check convexity (all cross products same sign)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % 4];
    const p2 = pts[(i + 2) % 4];
    const c = cross(p0, p1, p2);
    if (Math.abs(c) < 0.002) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }

  // Check minimum edge lengths
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.16) return false;
  }

  return true;
}

function otsuThreshold(values: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) {
    hist[values[i]]++;
  }
  const total = values.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Fast client-side automatic paper corner detector (Google Drive Scan / CamScanner style).
 * Works on a downscaled RGBA ImageData (~160-320px).
 */
export function detectDocumentQuadFromImageData(imageData: ImageData): {
  quad: DocumentQuad;
  detected: boolean;
} {
  const { width: w, height: h, data } = imageData;
  if (w < 32 || h < 32) {
    return { quad: { ...FULL_DOCUMENT_QUAD }, detected: false };
  }

  const total = w * h;
  const lum = new Uint8Array(total);
  const rArr = new Uint8Array(total);
  const gArr = new Uint8Array(total);
  const bArr = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    rArr[i] = r;
    gArr[i] = g;
    bArr[i] = b;
    lum[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }

  // 1. Estimate border background color vs central paper color
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const borderLum: number[] = [];
  const centerLum: number[] = [];

  const padX = Math.max(2, Math.floor(w * 0.04));
  const padY = Math.max(2, Math.floor(h * 0.04));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (x < padX || x >= w - padX || y < padY || y >= h - padY) {
        borderR.push(rArr[idx]);
        borderG.push(gArr[idx]);
        borderB.push(bArr[idx]);
        borderLum.push(lum[idx]);
      } else if (x > w * 0.3 && x < w * 0.7 && y > h * 0.3 && y < h * 0.7) {
        centerLum.push(lum[idx]);
      }
    }
  }

  const median = (arr: number[]): number => {
    if (arr.length === 0) return 128;
    const copy = [...arr].sort((a, b) => a - b);
    return copy[Math.floor(copy.length / 2)];
  };

  const bgR = median(borderR);
  const bgG = median(borderG);
  const bgB = median(borderB);
  const bgLum = median(borderLum);
  const fgLum = median(centerLum);

  // 2. Compute color distance map relative to border background
  const colorDiff = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const dr = rArr[i] - bgR;
    const dg = gArr[i] - bgG;
    const db = bArr[i] - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    colorDiff[i] = Math.min(255, Math.round(dist * 0.9));
  }

  // 3. Try luminance foreground separation (paper brighter than desk) or color difference
  const tryFindQuadFromMask = (mask: Uint8Array): DocumentQuad | null => {
    // Simple 3x3 morphological closing (dilate then erode) to fill text gaps inside paper
    const dilated = new Uint8Array(total);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (
          mask[idx] ||
          mask[idx - 1] ||
          mask[idx + 1] ||
          mask[idx - w] ||
          mask[idx + w]
        ) {
          dilated[idx] = 1;
        }
      }
    }
    const closed = new Uint8Array(total);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (
          dilated[idx] &&
          dilated[idx - 1] &&
          dilated[idx + 1] &&
          dilated[idx - w] &&
          dilated[idx + w]
        ) {
          closed[idx] = 1;
        }
      }
    }

    // Connected components BFS to isolate largest paper region overlapping center
    const visited = new Uint8Array(total);
    let bestBoundary: Pt[] = [];
    let bestArea = 0;
    const queue = new Int32Array(total);

    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const startIdx = y * w + x;
        if (!closed[startIdx] || visited[startIdx]) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = startIdx;
        visited[startIdx] = 1;

        const boundary: Pt[] = [];
        let area = 0;
        let touchesCenter = false;
        let borderTouches = 0;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % w;
          const cy = Math.floor(cur / w);
          area++;

          if (cx > w * 0.25 && cx < w * 0.75 && cy > h * 0.25 && cy < h * 0.75) {
            touchesCenter = true;
          }
          if (cx <= 2 || cx >= w - 3 || cy <= 2 || cy >= h - 3) {
            borderTouches++;
          }

          let isBoundary = false;
          const neighbors = [cur - 1, cur + 1, cur - w, cur + w];
          for (const nb of neighbors) {
            const nx = nb % w;
            const ny = Math.floor(nb / w);
            if (nx <= 0 || nx >= w - 1 || ny <= 0 || ny >= h - 1) {
              isBoundary = true;
              continue;
            }
            if (!closed[nb]) {
              isBoundary = true;
            } else if (!visited[nb]) {
              visited[nb] = 1;
              queue[tail++] = nb;
            }
          }

          if (isBoundary) {
            boundary.push({ x: cx / (w - 1), y: cy / (h - 1) });
          }
        }

        const areaFrac = area / total;
        if (
          touchesCenter &&
          areaFrac >= 0.1 &&
          areaFrac <= 0.94 &&
          borderTouches < area * 0.18 &&
          area > bestArea
        ) {
          bestArea = area;
          bestBoundary = boundary;
        }
      }
    }

    if (bestBoundary.length < 16) return null;
    const hull = convexHull(bestBoundary);
    const simplified = simplifyHullToQuad(hull);
    if (!simplified) return null;
    const ordered = orderQuadPoints(simplified);
    return isValidDocumentQuad(ordered) ? ordered : null;
  };

  // Candidate A: Color distance from border background (handles colored/white paper on wood/dark/colored desk)
  const diffThresh = Math.max(24, otsuThreshold(colorDiff));
  const diffMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    diffMask[i] = colorDiff[i] >= diffThresh ? 1 : 0;
  }
  const quadFromColor = tryFindQuadFromMask(diffMask);
  if (quadFromColor) {
    return { quad: quadFromColor, detected: true };
  }

  // Candidate B: Luminance Otsu when foreground is noticeably brighter than background
  if (fgLum > bgLum + 14) {
    const lumThresh = otsuThreshold(lum);
    const lumMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      lumMask[i] = lum[i] >= lumThresh ? 1 : 0;
    }
    const quadFromLum = tryFindQuadFromMask(lumMask);
    if (quadFromLum) {
      return { quad: quadFromLum, detected: true };
    }
  }

  // Candidate C: Sobel strong edge envelope fallback
  const edgePoints: Pt[] = [];
  const edgeMags = new Float32Array(total);
  let maxMag = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const idx = y * w + x;
      const gx =
        -lum[idx - w - 1] +
        lum[idx - w + 1] -
        2 * lum[idx - 1] +
        2 * lum[idx + 1] -
        lum[idx + w - 1] +
        lum[idx + w + 1];
      const gy =
        -lum[idx - w - 1] -
        2 * lum[idx - w] -
        lum[idx - w + 1] +
        lum[idx + w - 1] +
        2 * lum[idx + w] +
        lum[idx + w + 1];
      const mag = Math.hypot(gx, gy);
      edgeMags[idx] = mag;
      if (mag > maxMag) maxMag = mag;
    }
  }

  if (maxMag > 55) {
    const edgeCutoff = Math.max(55, maxMag * 0.28);
    for (let y = 3; y < h - 3; y++) {
      for (let x = 3; x < w - 3; x++) {
        const idx = y * w + x;
        if (edgeMags[idx] >= edgeCutoff) {
          edgePoints.push({ x: x / (w - 1), y: y / (h - 1) });
        }
      }
    }
    if (edgePoints.length >= 24) {
      const hull = convexHull(edgePoints);
      const simplified = simplifyHullToQuad(hull);
      if (simplified) {
        const ordered = orderQuadPoints(simplified);
        if (isValidDocumentQuad(ordered)) {
          return { quad: ordered, detected: true };
        }
      }
    }
  }

  return { quad: { ...FULL_DOCUMENT_QUAD }, detected: false };
}

export async function detectDocumentQuadFromDataUrl(dataUrl: string): Promise<{
  quad: DocumentQuad;
  detected: boolean;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal membaca dimensi gambar dokumen.'));
    el.src = dataUrl;
  });

  const maxDim = 260;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const dw = Math.max(32, Math.round(img.width * scale));
  const dh = Math.max(32, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      quad: { ...FULL_DOCUMENT_QUAD },
      detected: false,
      sourceWidth: img.width,
      sourceHeight: img.height,
    };
  }

  ctx.drawImage(img, 0, 0, dw, dh);
  const imgData = ctx.getImageData(0, 0, dw, dh);
  const res = detectDocumentQuadFromImageData(imgData);
  return {
    ...res,
    sourceWidth: img.width,
    sourceHeight: img.height,
  };
}

/**
 * Solve 8x8 linear system Ah = b to compute projective homography matrix
 * mapping dst (u,v) -> src (x,y).
 */
function solveHomography(dstPts: Pt[], srcPts: Pt[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;

    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);

    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    // Partial pivot
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-10) return null;

    if (pivotRow !== col) {
      const tmpRow = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const pivot = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= pivot;
    b[col] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return b; // [h0, h1, h2, h3, h4, h5, h6, h7], h8 = 1
}

function warpPerspectiveToCanvas(
  img: HTMLImageElement,
  quad: DocumentQuad
): HTMLCanvasElement {
  const srcCanvas = document.createElement('canvas');
  // Limit source working buffer slightly if huge (> 2400px) so mobile stays snappy
  const srcScale = Math.min(1, 2400 / Math.max(img.width, img.height));
  const sw = Math.max(1, Math.round(img.width * srcScale));
  const sh = Math.max(1, Math.round(img.height * srcScale));
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const sCtx = srcCanvas.getContext('2d');
  if (!sCtx) throw new Error('Kanvas sumber tidak tersedia.');
  sCtx.drawImage(img, 0, 0, sw, sh);
  const srcData = sCtx.getImageData(0, 0, sw, sh).data;

  const p0 = { x: quad.tl.x * (sw - 1), y: quad.tl.y * (sh - 1) };
  const p1 = { x: quad.tr.x * (sw - 1), y: quad.tr.y * (sh - 1) };
  const p2 = { x: quad.br.x * (sw - 1), y: quad.br.y * (sh - 1) };
  const p3 = { x: quad.bl.x * (sw - 1), y: quad.bl.y * (sh - 1) };

  const topW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const botW = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftH = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightH = Math.hypot(p2.x - p1.x, p2.y - p1.y);

  const naturalW = Math.max(32, Math.max(topW, botW));
  const naturalH = Math.max(32, Math.max(leftH, rightH));
  const maxEdge = 1800;
  const outScale = Math.min(1, maxEdge / Math.max(naturalW, naturalH));

  const outW = Math.max(32, Math.round(naturalW * outScale));
  const outH = Math.max(32, Math.round(naturalH * outScale));

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = outW;
  dstCanvas.height = outH;
  const dCtx = dstCanvas.getContext('2d');
  if (!dCtx) throw new Error('Kanvas hasil tidak tersedia.');

  const dstPts: Pt[] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];
  const srcPts: Pt[] = [p0, p1, p2, p3];
  const H = solveHomography(dstPts, srcPts);

  if (!H) {
    dCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    return dstCanvas;
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  const outImage = dCtx.createImageData(outW, outH);
  const dstData = outImage.data;

  for (let v = 0; v < outH; v++) {
    const rowOffset = v * outW;
    const h1v_h2 = h1 * v + h2;
    const h4v_h5 = h4 * v + h5;
    const h7v_1 = h7 * v + 1;

    for (let u = 0; u < outW; u++) {
      const denom = h6 * u + h7v_1;
      const sx = (h0 * u + h1v_h2) / denom;
      const sy = (h3 * u + h4v_h5) / denom;

      const x0 = sx < 0 ? 0 : sx >= sw - 1 ? sw - 2 : Math.floor(sx);
      const y0 = sy < 0 ? 0 : sy >= sh - 1 ? sh - 2 : Math.floor(sy);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outIdx = (rowOffset + u) * 4;
      dstData[outIdx] =
        srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dstData[outIdx + 1] =
        srcData[i00 + 1] * w00 +
        srcData[i10 + 1] * w10 +
        srcData[i01 + 1] * w01 +
        srcData[i11 + 1] * w11;
      dstData[outIdx + 2] =
        srcData[i00 + 2] * w00 +
        srcData[i10 + 2] * w10 +
        srcData[i01 + 2] * w01 +
        srcData[i11 + 2] * w11;
      dstData[outIdx + 3] = 255;
    }
  }

  dCtx.putImageData(outImage, 0, 0);
  return dstCanvas;
}

export async function processScannedImage(
  sourceDataUrl: string,
  rotation: 0 | 90 | 180 | 270,
  quadOrCrop: DocumentQuad | CropRect | undefined,
  adjustments: ScanAdjustments
): Promise<{
  processedDataUrl: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal memproses gambar pindaian.'));
    el.src = sourceDataUrl;
  });

  const quad: DocumentQuad | undefined = quadOrCrop
    ? 'tl' in quadOrCrop
      ? quadOrCrop
      : cropRectToQuad(quadOrCrop)
    : undefined;

  let baseCanvas: HTMLCanvasElement;

  if (quad && !isFullQuad(quad)) {
    baseCanvas = warpPerspectiveToCanvas(img, quad);
  } else {
    const maxEdge = 1800;
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    const rw = Math.max(1, Math.round(img.width * scale));
    const rh = Math.max(1, Math.round(img.height * scale));
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = rw;
    baseCanvas.height = rh;
    const bCtx = baseCanvas.getContext('2d');
    if (!bCtx) throw new Error('Kanvas tidak tersedia.');
    bCtx.drawImage(img, 0, 0, rw, rh);
  }

  const rw = baseCanvas.width;
  const rh = baseCanvas.height;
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
  ctx.drawImage(baseCanvas, -rw / 2, -rh / 2, rw, rh);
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
          const lift = Math.min(1, (lum - whitePivot) / Math.max(18, 255 - whitePivot));
          lum = lum + (255 - lum) * (0.72 + lift * 0.28);
        } else {
          const ratio = lum / Math.max(1, whitePivot);
          lum = Math.pow(ratio, 1.42) * whitePivot * 0.7;
        }
        r = g = b = lum;
      } else if (adjustments.preset === 'color-clean') {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        const saturation = maxCh - minCh;
        if (lum >= whitePivot && saturation < 38) {
          const pull = 0.75;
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
    processedDataUrl: canvas.toDataURL('image/jpeg', 0.91),
    width: outW,
    height: outH,
    sourceWidth: img.width,
    sourceHeight: img.height,
  };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar halaman scan.'));
    img.src = src;
  });
}

async function renderScannedPageCompositeBlob(
  page: ScannedPageItem,
  applyWatermark: boolean,
  mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg'
): Promise<Blob> {
  const baseImg = await loadHtmlImage(page.processedDataUrl);
  const w = Math.max(1, page.width || baseImg.naturalWidth || 1200);
  const h = Math.max(1, page.height || baseImg.naturalHeight || 1600);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kanvas tidak tersedia untuk merender gambar scan.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(baseImg, 0, 0, w, h);

  if (page.signatures && page.signatures.length > 0) {
    for (const sig of page.signatures) {
      try {
        const sigImg = await loadHtmlImage(sig.dataUrl);
        ctx.drawImage(sigImg, sig.x * w, sig.y * h, sig.width * w, sig.height * h);
      } catch {
        // Ignore broken signature overlay
      }
    }
  }

  if (applyWatermark) {
    const iconImg = await preloadWatermarkIcon();
    drawFreeWatermarkOnCanvas(ctx, w, h, iconImg);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal membuat file gambar hasil scan.'))),
      mimeType,
      mimeType === 'image/jpeg' ? 0.92 : undefined
    );
  });
}

export async function buildScannedImageExportBlob(
  pages: ScannedPageItem[],
  options: {
    fileName: string;
    applyWatermark?: boolean;
  }
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  if (pages.length === 0) {
    throw new Error('Tambahkan minimal 1 halaman hasil scan terlebih dahulu.');
  }

  const baseName = (options.fileName || 'hasil-scan-dokumen').replace(/\.(pdf|zip|jpe?g|png)$/i, '');
  const applyWm = Boolean(options.applyWatermark);

  if (pages.length === 1) {
    const blob = await renderScannedPageCompositeBlob(pages[0], applyWm, 'image/jpeg');
    return {
      blob,
      fileName: sanitizeFileName(baseName, 'jpg'),
      mimeType: 'image/jpeg',
    };
  }

  const zip = new JSZip();
  for (let i = 0; i < pages.length; i++) {
    const blob = await renderScannedPageCompositeBlob(pages[i], applyWm, 'image/jpeg');
    const itemName = `${baseName}-hal-${String(i + 1).padStart(2, '0')}.jpg`;
    zip.file(itemName, blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    blob: zipBlob,
    fileName: sanitizeFileName(`${baseName}-gambar`, 'zip'),
    mimeType: 'application/zip',
  };
}

export async function buildScannedPdfBlob(
  pages: ScannedPageItem[],
  options: {
    fileName: string;
    paperSize: Exclude<PaperSizeKey, 'custom'>;
    marginMm: number;
    applyWatermark?: boolean;
  }
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  if (pages.length === 0) {
    throw new Error('Tambahkan minimal 1 halaman hasil scan terlebih dahulu.');
  }

  const iconDataUrl = options.applyWatermark ? await getWatermarkIconDataUrl() : null;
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

    if (p.signatures && p.signatures.length > 0) {
      for (const sig of p.signatures) {
        pdf.addImage(
          sig.dataUrl,
          'PNG',
          drawX + sig.x * drawW,
          drawY + sig.y * drawH,
          sig.width * drawW,
          sig.height * drawH,
          undefined,
          'FAST'
        );
      }
    }

    if (options.applyWatermark) {
      const label = 'HSN PDF · Versi Gratis';
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.5);
      const textW = pdf.getTextWidth(label);
      const iconSize = iconDataUrl ? 4 : 0;
      const padX = 2.2;
      const gap = iconDataUrl ? 1.5 : 0;
      const boxW = padX * 2 + iconSize + gap + textW;
      const boxH = 6.2;
      const boxX = pageW - boxW - 5;
      const boxY = pageH - boxH - 4.5;

      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.2);
      pdf.roundedRect(boxX, boxY, boxW, boxH, 1.5, 1.5, 'FD');

      if (iconDataUrl) {
        pdf.addImage(iconDataUrl, 'PNG', boxX + padX, boxY + (boxH - iconSize) / 2, iconSize, iconSize);
      }
      pdf.setTextColor(15, 23, 42);
      pdf.text(label, boxX + padX + iconSize + gap, boxY + 4.1);
    }
  }

  if (!pdf) {
    throw new Error('Gagal membuat PDF hasil scan.');
  }

  return {
    blob: pdf.output('blob'),
    fileName: sanitizeFileName(options.fileName || 'hasil-scan-dokumen', 'pdf'),
    mimeType: 'application/pdf',
  };
}

