/**
 * Draws an adaptive diagonal & corner watermark onto a 2D canvas
 * exclusively for free-tier exports (images and image-based PDFs).
 */
export function drawFreeWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  if (width <= 0 || height <= 0) return;
  const minDim = Math.min(width, height);

  // Subtle diagonal center watermark
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((-28 * Math.PI) / 180);

  const mainFontPx = Math.max(16, Math.round(minDim * 0.052));
  ctx.font = `700 ${mainFontPx}px "Plus Jakarta Sans", Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const label = 'HSN PDF · VERSI GRATIS';
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = Math.max(2, mainFontPx * 0.12);
  ctx.strokeText(label, 0, 0);

  ctx.fillStyle = '#334155';
  ctx.fillText(label, 0, 0);
  ctx.restore();

  // Clean bottom-right corner attribution stamp
  ctx.save();
  const badgeFontPx = Math.max(10, Math.round(minDim * 0.021));
  ctx.font = `600 ${badgeFontPx}px "Plus Jakarta Sans", Helvetica, Arial, sans-serif`;
  const stampText = 'HSN PDF Converter · Versi Gratis';
  const metrics = ctx.measureText(stampText);
  const padX = Math.max(8, Math.round(badgeFontPx * 0.7));
  const padY = Math.max(4, Math.round(badgeFontPx * 0.42));
  const boxW = metrics.width + padX * 2;
  const boxH = badgeFontPx + padY * 2;
  const margin = Math.max(10, Math.round(minDim * 0.025));
  const x = Math.max(4, width - boxW - margin);
  const y = Math.max(4, height - boxH - margin);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.fillRect(x, y, boxW, boxH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, boxW, boxH);

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stampText, x + padX, y + boxH / 2);
  ctx.restore();
}
