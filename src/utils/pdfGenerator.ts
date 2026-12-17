import { jsPDF } from 'jspdf';
import {
  CollagePage,
  CollageSettings,
  ImageToPdfSettings,
  PdfQualityPreset,
  UploadedImage,
} from '../types/pdf';
import { loadImageElement } from './imageLoader';
import { getPageDimensionsMm, sanitizeFileName } from './paperSizes';
import { processImageEffectsToDataUrl } from './pdfEditorEngine';
import { drawFreeWatermarkOnCanvas, preloadWatermarkIcon } from './watermark';

function getQualityParams(preset: PdfQualityPreset): { dpi: number; jpegQuality: number } {
  switch (preset) {
    case 'high':
      return { dpi: 240, jpegQuality: 0.95 };
    case 'compact':
      return { dpi: 130, jpegQuality: 0.72 };
    case 'balanced':
    default:
      return { dpi: 185, jpegQuality: 0.86 };
  }
}

function drawRoundedRectPath(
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

function drawImageFitted(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fit: 'contain' | 'cover' | 'stretch'
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;

  if (fit === 'stretch') {
    ctx.drawImage(img, dx, dy, dw, dh);
    return;
  }

  const imgRatio = iw / ih;
  const boxRatio = dw / dh;

  if (fit === 'cover') {
    let sx = 0;
    let sy = 0;
    let sw = iw;
    let sh = ih;

    if (imgRatio > boxRatio) {
      sw = ih * boxRatio;
      sx = (iw - sw) / 2;
    } else {
      sh = iw / boxRatio;
      sy = (ih - sh) / 2;
    }
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  } else {
    // contain
    let rw = dw;
    let rh = dh;
    if (imgRatio > boxRatio) {
      rh = dw / imgRatio;
    } else {
      rw = dh * imgRatio;
    }
    const rx = dx + (dw - rw) / 2;
    const ry = dy + (dh - rh) / 2;
    ctx.drawImage(img, rx, ry, rw, rh);
  }
}

export async function buildImagesPdfBlob(
  images: UploadedImage[],
  settings: ImageToPdfSettings,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<{ blob: Blob; fileName: string }> {
  if (images.length === 0) {
    throw new Error('Belum ada gambar untuk dikonversi.');
  }

  const { dpi, jpegQuality } = getQualityParams(settings.quality);
  const pxPerMm = dpi / 25.4;

  if (applyWatermark) {
    await preloadWatermarkIcon();
  }

  let pdf: jsPDF | null = null;

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    onProgress?.(
      Math.round(((i + 0.2) / images.length) * 100),
      `Memproses halaman ${i + 1} dari ${images.length}...`
    );

    const imgEl = await loadImageElement(item.dataUrl);
    const isSwapped = item.rotation === 90 || item.rotation === 270;
    const effW = isSwapped ? imgEl.naturalHeight : imgEl.naturalWidth;
    const effH = isSwapped ? imgEl.naturalWidth : imgEl.naturalHeight;

    const dims = getPageDimensionsMm(
      settings.paperSize,
      settings.orientation,
      settings.customWidthMm,
      settings.customHeightMm,
      effW,
      effH
    );

    const pageOrientation = dims.width > dims.height ? 'landscape' : 'portrait';

    if (!pdf) {
      pdf = new jsPDF({
        orientation: pageOrientation,
        unit: 'mm',
        format: [dims.width, dims.height],
        compress: true,
      });
    } else {
      pdf.addPage([dims.width, dims.height], pageOrientation);
    }

    // Render onto high-DPI offscreen canvas for exact rotation, margins, and fit fidelity
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(dims.width * pxPerMm));
    canvas.height = Math.max(1, Math.round(dims.height * pxPerMm));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = settings.backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Prepare rotated image source if needed
    let drawSource: HTMLImageElement | HTMLCanvasElement = imgEl;
    if (item.rotation !== 0) {
      const rotCanvas = document.createElement('canvas');
      rotCanvas.width = effW;
      rotCanvas.height = effH;
      const rCtx = rotCanvas.getContext('2d');
      if (rCtx) {
        rCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
        rCtx.rotate((item.rotation * Math.PI) / 180);
        rCtx.drawImage(imgEl, -imgEl.naturalWidth / 2, -imgEl.naturalHeight / 2);
        drawSource = rotCanvas;
      }
    }

    const marginPx = (settings.paperSize === 'fit' ? 0 : settings.marginMm) * pxPerMm;
    const footerReservePx = settings.showPageNumbers ? 8 * pxPerMm : 0;
    const boxX = marginPx;
    const boxY = marginPx;
    const boxW = Math.max(10, canvas.width - marginPx * 2);
    const boxH = Math.max(10, canvas.height - marginPx * 2 - footerReservePx);

    // Draw image with fit mode
    ctx.save();
    ctx.beginPath();
    ctx.rect(boxX, boxY, boxW, boxH);
    ctx.clip();

    const srcW = drawSource instanceof HTMLCanvasElement ? drawSource.width : drawSource.naturalWidth;
    const srcH = drawSource instanceof HTMLCanvasElement ? drawSource.height : drawSource.naturalHeight;

    if (settings.fitMode === 'stretch') {
      ctx.drawImage(drawSource, boxX, boxY, boxW, boxH);
    } else if (settings.fitMode === 'cover') {
      const srcRatio = srcW / srcH;
      const boxRatio = boxW / boxH;
      let sx = 0;
      let sy = 0;
      let sw = srcW;
      let sh = srcH;
      if (srcRatio > boxRatio) {
        sw = srcH * boxRatio;
        sx = (srcW - sw) / 2;
      } else {
        sh = srcW / boxRatio;
        sy = (srcH - sh) / 2;
      }
      ctx.drawImage(drawSource, sx, sy, sw, sh, boxX, boxY, boxW, boxH);
    } else {
      const srcRatio = srcW / srcH;
      const boxRatio = boxW / boxH;
      let rw = boxW;
      let rh = boxH;
      if (srcRatio > boxRatio) {
        rh = boxW / srcRatio;
      } else {
        rw = boxH * srcRatio;
      }
      const rx = boxX + (boxW - rw) / 2;
      const ry = boxY + (boxH - rh) / 2;
      ctx.drawImage(drawSource, rx, ry, rw, rh);
    }
    ctx.restore();

    if (settings.showPageNumbers) {
      ctx.save();
      const fontSizePx = Math.max(12, Math.round(3.4 * pxPerMm));
      ctx.font = `500 ${fontSizePx}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${i + 1} / ${images.length}`, canvas.width / 2, canvas.height - 3.5 * pxPerMm);
      ctx.restore();
    }

    if (applyWatermark) {
      drawFreeWatermarkOnCanvas(ctx, canvas.width, canvas.height);
    }

    const pageDataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    pdf.addImage(pageDataUrl, 'JPEG', 0, 0, dims.width, dims.height, undefined, 'FAST');
  }

  onProgress?.(95, 'Menyusun file PDF...');
  const fileName = sanitizeFileName(settings.fileName, 'pdf');
  const blob = pdf!.output('blob');
  return { blob, fileName };
}

export async function exportImagesToPdf(
  images: UploadedImage[],
  settings: ImageToPdfSettings,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<void> {
  const { blob, fileName } = await buildImagesPdfBlob(images, settings, onProgress, applyWatermark);
  onProgress?.(98, 'Menyimpan file PDF...');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  onProgress?.(100, 'Selesai!');
}

export async function buildCollagePdfBlob(
  pages: CollagePage[],
  settings: CollageSettings,
  onProgress?: (percent: number, label: string) => void
): Promise<{ blob: Blob; fileName: string }> {
  if (pages.length === 0) {
    throw new Error('Tidak ada halaman untuk diekspor.');
  }

  const dims = getPageDimensionsMm(
    settings.paperSize,
    settings.orientation,
    settings.customWidthMm,
    settings.customHeightMm
  );

  const { dpi, jpegQuality } = getQualityParams(settings.quality);
  const pxPerMm = dpi / 25.4;
  const pageOrientation = dims.width > dims.height ? 'landscape' : 'portrait';

  const pdf = new jsPDF({
    orientation: pageOrientation,
    unit: 'mm',
    format: [dims.width, dims.height],
    compress: true,
  });

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    onProgress?.(
      Math.round(((pIdx + 0.15) / pages.length) * 100),
      `Merender halaman kolase ${pIdx + 1} dari ${pages.length}...`
    );

    if (pIdx > 0) {
      pdf.addPage([dims.width, dims.height], pageOrientation);
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(dims.width * pxPerMm));
    canvas.height = Math.max(1, Math.round(dims.height * pxPerMm));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    // Background
    ctx.fillStyle = page.backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Sort items by zIndex
    const sorted = [...page.items].sort((a, b) => a.zIndex - b.zIndex);

    for (const item of sorted) {
      const xPx = item.x * pxPerMm;
      const yPx = item.y * pxPerMm;
      const wPx = item.width * pxPerMm;
      const hPx = item.height * pxPerMm;
      const cx = xPx + wPx / 2;
      const cy = yPx + hPx / 2;

      ctx.save();
      ctx.globalAlpha = item.opacity ?? 1;
      ctx.translate(cx, cy);
      ctx.rotate(((item.rotation || 0) * Math.PI) / 180);

      if (item.type === 'image' && item.dataUrl) {
        const finalUrl =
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
        const imgEl = await loadImageElement(finalUrl);
        const radiusPx = (item.borderRadiusMm || 0) * pxPerMm;
        const borderPx = (item.borderWidthMm || 0) * pxPerMm;

        // Shadow pass (use box shadow only when background is opaque; otherwise shadow directly on transparent image)
        if (item.shadow && !item.removeSolidBg) {
          ctx.save();
          ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
          ctx.shadowBlur = 4.5 * pxPerMm;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 1.8 * pxPerMm;
          ctx.fillStyle = '#ffffff';
          drawRoundedRectPath(ctx, -wPx / 2, -hPx / 2, wPx, hPx, radiusPx);
          ctx.fill();
          ctx.restore();
        }

        // Clipped image pass with optional blend mode & transparent shadow
        ctx.save();
        if (item.shadow && item.removeSolidBg) {
          ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
          ctx.shadowBlur = 4.5 * pxPerMm;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 1.8 * pxPerMm;
        }
        ctx.globalCompositeOperation = (item.blendMode || 'normal') as GlobalCompositeOperation;
        drawRoundedRectPath(ctx, -wPx / 2, -hPx / 2, wPx, hPx, radiusPx);
        ctx.clip();
        drawImageFitted(
          ctx,
          imgEl,
          -wPx / 2,
          -hPx / 2,
          wPx,
          hPx,
          item.fit || 'cover'
        );
        ctx.restore();

        // Border stroke pass
        if (borderPx > 0) {
          ctx.save();
          drawRoundedRectPath(
            ctx,
            -wPx / 2 + borderPx / 2,
            -hPx / 2 + borderPx / 2,
            Math.max(1, wPx - borderPx),
            Math.max(1, hPx - borderPx),
            Math.max(0, radiusPx - borderPx / 2)
          );
          ctx.strokeStyle = item.borderColor || '#0f172a';
          ctx.lineWidth = borderPx;
          ctx.stroke();
          ctx.restore();
        }
      } else if (item.type === 'text') {
        const fontSizeMm = ((item.fontSizePt || 18) * 25.4) / 72;
        const fontSizePx = fontSizeMm * pxPerMm;
        const weight =
          item.fontWeight === 'bold' ? '700' : item.fontWeight === 'semibold' ? '600' : '400';
        const fontStack =
          item.fontFamily === 'serif'
            ? 'Georgia, "Times New Roman", serif'
            : item.fontFamily === 'mono'
            ? '"JetBrains Mono", "Courier New", monospace'
            : '"Plus Jakarta Sans", Helvetica, Arial, sans-serif';
        ctx.font = `${item.italic ? 'italic ' : ''}${weight} ${fontSizePx}px ${fontStack}`;
        ctx.fillStyle = item.textColor || '#0f172a';
        ctx.textBaseline = 'top';
        const align = item.textAlign || 'left';
        ctx.textAlign = align;

        const lines = (item.text || '').split('\n');
        const lineHeight = fontSizePx * 1.3;
        const pad = 1.5 * pxPerMm;
        const maxWidth = Math.max(10, wPx - pad * 2);

        const wrappedLines: string[] = [];
        for (const rawLine of lines) {
          const words = rawLine.split(' ');
          let current = '';
          for (const word of words) {
            const test = current ? `${current} ${word}` : word;
            if (ctx.measureText(test).width > maxWidth && current) {
              wrappedLines.push(current);
              current = word;
            } else {
              current = test;
            }
          }
          wrappedLines.push(current);
        }

        const anchorX =
          align === 'center' ? 0 : align === 'right' ? wPx / 2 - pad : -wPx / 2 + pad;
        let curY = -hPx / 2 + pad;

        for (const line of wrappedLines) {
          ctx.fillText(line, anchorX, curY);
          curY += lineHeight;
        }
      }

      ctx.restore();
    }

    const pageDataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    pdf.addImage(pageDataUrl, 'JPEG', 0, 0, dims.width, dims.height, undefined, 'FAST');
  }

  onProgress?.(95, 'Menyusun file PDF...');
  const fileName = sanitizeFileName(settings.fileName, 'pdf');
  const blob = pdf.output('blob');
  return { blob, fileName };
}

export async function exportCollageToPdf(
  pages: CollagePage[],
  settings: CollageSettings,
  onProgress?: (percent: number, label: string) => void
): Promise<void> {
  const { blob, fileName } = await buildCollagePdfBlob(pages, settings, onProgress);
  onProgress?.(98, 'Menyimpan file PDF...');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  onProgress?.(100, 'Selesai!');
}
