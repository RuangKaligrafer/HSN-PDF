/**
 * Draws a compact bottom-right corner attribution watermark featuring the HSN PDF app icon
 * exclusively for free-tier exports (no intrusive diagonal center watermark).
 */

let cachedIconImg: HTMLImageElement | null = null;
let cachedIconDataUrl: string | null = null;
let iconLoadPromise: Promise<HTMLImageElement | null> | null = null;

export function preloadWatermarkIcon(): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedIconImg && cachedIconImg.complete && cachedIconImg.naturalWidth > 0) {
    return Promise.resolve(cachedIconImg);
  }
  if (iconLoadPromise) return iconLoadPromise;

  iconLoadPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      cachedIconImg = img;
      try {
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, 64, 64);
          cachedIconDataUrl = c.toDataURL('image/png');
        }
      } catch {
        // Ignore dataUrl conversion errors
      }
      resolve(img);
    };
    img.onerror = () => {
      resolve(null);
    };
    img.src = '/app-icon.png';
  });

  return iconLoadPromise;
}

export async function getWatermarkIconDataUrl(): Promise<string | null> {
  await preloadWatermarkIcon();
  return cachedIconDataUrl;
}

// Start warming icon cache immediately on module load in browser
if (typeof window !== 'undefined') {
  void preloadWatermarkIcon();
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function drawFreeWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  iconImg?: HTMLImageElement | null
): void {
  if (width <= 0 || height <= 0) return;
  const minDim = Math.min(width, height);
  const resolvedIcon = iconImg ?? (cachedIconImg?.complete && cachedIconImg.naturalWidth > 0 ? cachedIconImg : null);

  ctx.save();
  const badgeFontPx = Math.max(10, Math.round(minDim * 0.02));
  ctx.font = `600 ${badgeFontPx}px "Plus Jakarta Sans", Helvetica, Arial, sans-serif`;

  const stampText = 'HSN PDF · Versi Gratis';
  const metrics = ctx.measureText(stampText);

  const padX = Math.max(7, Math.round(badgeFontPx * 0.65));
  const padY = Math.max(4, Math.round(badgeFontPx * 0.4));
  const iconSize = resolvedIcon ? Math.round(badgeFontPx * 1.45) : 0;
  const iconGap = resolvedIcon ? Math.max(5, Math.round(badgeFontPx * 0.45)) : 0;

  const boxH = Math.max(iconSize + padY * 1.4, badgeFontPx + padY * 2);
  const boxW = padX * 2 + iconSize + iconGap + metrics.width;
  const margin = Math.max(8, Math.round(minDim * 0.02));
  const x = Math.max(4, width - boxW - margin);
  const y = Math.max(4, height - boxH - margin);
  const radius = Math.min(8, boxH * 0.35);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  drawRoundedPill(ctx, x, y, boxW, boxH, radius);
  ctx.fill();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
  ctx.lineWidth = Math.max(1, badgeFontPx * 0.08);
  ctx.stroke();

  if (resolvedIcon) {
    const iconY = y + (boxH - iconSize) / 2;
    ctx.save();
    drawRoundedPill(ctx, x + padX, iconY, iconSize, iconSize, Math.max(2, iconSize * 0.22));
    ctx.clip();
    ctx.drawImage(resolvedIcon, x + padX, iconY, iconSize, iconSize);
    ctx.restore();
  }

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stampText, x + padX + iconSize + iconGap, y + boxH / 2);
  ctx.restore();
}
