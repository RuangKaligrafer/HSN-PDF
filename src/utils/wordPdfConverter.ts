import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { GState, jsPDF } from 'jspdf';
import mammoth from 'mammoth/mammoth.browser';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PageOrientation, PaperSizeKey } from '../types/pdf';
import { DOCX_MIME } from './googleDrive';
import { loadImageElement } from './imageLoader';
import { getPageDimensionsMm, sanitizeFileName } from './paperSizes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface DocInlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export type ParsedDocBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; runs: DocInlineRun[] }
  | { type: 'paragraph'; runs: DocInlineRun[] }
  | { type: 'list'; ordered: boolean; items: DocInlineRun[][] }
  | { type: 'table'; rows: Array<Array<{ text: string; isHeader: boolean }>> }
  | { type: 'image'; src: string }
  | { type: 'hr' };

export interface ParsedWordDocument {
  fileName: string;
  fileSize: number;
  blocks: ParsedDocBlock[];
  wordCount: number;
  headingCount: number;
  tableCount: number;
  imageCount: number;
  warnings: string[];
}

export interface WordToPdfSettings {
  pageSize: Exclude<PaperSizeKey, 'fit' | 'custom'>;
  orientation: PageOrientation;
  marginMm: number;
  fontFamily: 'helvetica' | 'times' | 'courier';
  fontScale: number;
  showPageNumbers: boolean;
  fileName: string;
}

export interface ExtractedPdfParagraph {
  text: string;
  isHeading: boolean;
  fontSizePt: number;
}

export interface LoadedPdfPageForWord {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  thumbnailUrl: string;
  paragraphs: ExtractedPdfParagraph[];
  wordCount: number;
}

export interface LoadedPdfForWord {
  doc: pdfjsLib.PDFDocumentProxy;
  fileName: string;
  fileSize: number;
  numPages: number;
  pages: LoadedPdfPageForWord[];
  totalWords: number;
}

function collectInlineRuns(
  node: Node,
  inherited: { bold?: boolean; italic?: boolean; underline?: boolean } = {}
): DocInlineRun[] {
  const runs: DocInlineRun[] = [];

  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.textContent || '';
    if (raw.length > 0) {
      runs.push({
        text: raw,
        bold: inherited.bold,
        italic: inherited.italic,
        underline: inherited.underline,
      });
    }
    return runs;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return runs;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    runs.push({ text: '\n', ...inherited });
    return runs;
  }

  const nextStyle = {
    bold: inherited.bold || tag === 'strong' || tag === 'b',
    italic: inherited.italic || tag === 'em' || tag === 'i',
    underline: inherited.underline || tag === 'u',
  };

  for (const child of Array.from(el.childNodes)) {
    runs.push(...collectInlineRuns(child, nextStyle));
  }
  return runs;
}

function runsPlainText(runs: DocInlineRun[]): string {
  return runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
}

function parseMammothHtmlToBlocks(html: string): ParsedDocBlock[] {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  const blocks: ParsedDocBlock[] = [];

  const walk = (container: HTMLElement) => {
    for (const child of Array.from(container.children)) {
      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') {
        continue;
      }

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6;
        const runs = collectInlineRuns(el);
        if (runsPlainText(runs)) {
          blocks.push({ type: 'heading', level, runs });
        }
        continue;
      }

      if (tag === 'p' || tag === 'blockquote') {
        // Extract embedded images first if present inside paragraph
        const imgs = Array.from(el.querySelectorAll('img'));
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (src.startsWith('data:image/')) {
            blocks.push({ type: 'image', src });
          }
        }
        const runs = collectInlineRuns(el);
        if (runsPlainText(runs)) {
          blocks.push({ type: 'paragraph', runs });
        }
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        const items: DocInlineRun[][] = [];
        for (const li of Array.from(el.children)) {
          if (li.tagName.toLowerCase() === 'li') {
            const runs = collectInlineRuns(li);
            if (runsPlainText(runs)) {
              items.push(runs);
            }
          }
        }
        if (items.length > 0) {
          blocks.push({ type: 'list', ordered: tag === 'ol', items });
        }
        continue;
      }

      if (tag === 'table') {
        const rows: Array<Array<{ text: string; isHeader: boolean }>> = [];
        const trNodes = Array.from(el.querySelectorAll('tr'));
        for (const tr of trNodes) {
          const cells = Array.from(tr.children)
            .filter((c) => {
              const t = c.tagName.toLowerCase();
              return t === 'td' || t === 'th';
            })
            .map((cell) => ({
              text: (cell.textContent || '').replace(/\s+/g, ' ').trim(),
              isHeader: cell.tagName.toLowerCase() === 'th',
            }));
          if (cells.length > 0) {
            rows.push(cells);
          }
        }
        if (rows.length > 0) {
          blocks.push({ type: 'table', rows });
        }
        continue;
      }

      if (tag === 'img') {
        const src = el.getAttribute('src') || '';
        if (src.startsWith('data:image/')) {
          blocks.push({ type: 'image', src });
        }
        continue;
      }

      if (tag === 'hr') {
        blocks.push({ type: 'hr' });
        continue;
      }

      // Container tags like div/section/article
      if (el.children.length > 0) {
        walk(el);
      } else {
        const runs = collectInlineRuns(el);
        if (runsPlainText(runs)) {
          blocks.push({ type: 'paragraph', runs });
        }
      }
    }
  };

  walk(parsed.body);
  return blocks;
}

export async function parseDocxFile(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number
): Promise<ParsedWordDocument> {
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  const blocks = parseMammothHtmlToBlocks(result.value || '');

  let wordCount = 0;
  let headingCount = 0;
  let tableCount = 0;
  let imageCount = 0;

  for (const block of blocks) {
    if (block.type === 'heading') {
      headingCount += 1;
      const t = runsPlainText(block.runs);
      if (t) wordCount += t.split(/\s+/).length;
    } else if (block.type === 'paragraph') {
      const t = runsPlainText(block.runs);
      if (t) wordCount += t.split(/\s+/).length;
    } else if (block.type === 'list') {
      for (const item of block.items) {
        const t = runsPlainText(item);
        if (t) wordCount += t.split(/\s+/).length;
      }
    } else if (block.type === 'table') {
      tableCount += 1;
      for (const row of block.rows) {
        for (const cell of row) {
          if (cell.text) wordCount += cell.text.split(/\s+/).length;
        }
      }
    } else if (block.type === 'image') {
      imageCount += 1;
    }
  }

  const warnings = (result.messages || [])
    .filter((m) => m.type === 'warning')
    .map((m) => m.message)
    .slice(0, 5);

  return {
    fileName,
    fileSize,
    blocks,
    wordCount,
    headingCount,
    tableCount,
    imageCount,
    warnings,
  };
}

function getFontStyle(bold?: boolean, italic?: boolean): 'normal' | 'bold' | 'italic' | 'bolditalic' {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

export async function buildWordToPdfBlob(
  wordDoc: ParsedWordDocument,
  settings: WordToPdfSettings,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  onProgress?.(8, 'Menyiapkan halaman PDF...');
  const dims = getPageDimensionsMm(settings.pageSize, settings.orientation);
  const pageW = dims.width;
  const pageH = dims.height;
  const margin = Math.max(8, Math.min(35, settings.marginMm));
  const contentW = Math.max(40, pageW - margin * 2);
  const bottomLimit = pageH - margin - (settings.showPageNumbers ? 8 : 0);

  const doc = new jsPDF({
    orientation: pageW > pageH ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [pageW, pageH],
    compress: true,
  });

  let cursorY = margin;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > bottomLimit) {
      doc.addPage([pageW, pageH], pageW > pageH ? 'landscape' : 'portrait');
      cursorY = margin;
    }
  };

  const totalBlocks = Math.max(1, wordDoc.blocks.length);

  for (let i = 0; i < wordDoc.blocks.length; i++) {
    const block = wordDoc.blocks[i];
    const pct = 12 + Math.round(((i + 1) / totalBlocks) * 76);
    if (i % 5 === 0 || i === wordDoc.blocks.length - 1) {
      onProgress?.(pct, `Merender blok ${i + 1} dari ${totalBlocks}...`);
    }

    if (block.type === 'hr') {
      ensureSpace(6);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.3);
      doc.line(margin, cursorY + 2, pageW - margin, cursorY + 2);
      cursorY += 6;
      continue;
    }

    if (block.type === 'heading') {
      const basePt =
        block.level === 1
          ? 18
          : block.level === 2
          ? 14.5
          : block.level === 3
          ? 12.5
          : 11;
      const fontPt = Math.round(basePt * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.45;
      const text = runsPlainText(block.runs);

      doc.setFont(settings.fontFamily, 'bold');
      doc.setFontSize(fontPt);
      doc.setTextColor(15, 23, 42);

      const lines = doc.splitTextToSize(text, contentW) as string[];
      if (cursorY > margin) cursorY += block.level === 1 ? 3 : 2;
      ensureSpace(lines.length * lineMm + 4);

      for (const line of lines) {
        ensureSpace(lineMm + 1);
        doc.text(line, margin, cursorY + fontPt * 0.35);
        cursorY += lineMm;
      }

      if (block.level === 1) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.35);
        doc.line(margin, cursorY + 1, pageW - margin, cursorY + 1);
        cursorY += 3;
      } else {
        cursorY += 1.5;
      }
      continue;
    }

    if (block.type === 'paragraph') {
      const fontPt = Math.round(10.5 * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.48;
      const allBold = block.runs.length > 0 && block.runs.every((r) => r.bold || !r.text.trim());
      const allItalic =
        block.runs.length > 0 && block.runs.every((r) => r.italic || !r.text.trim());
      const text = runsPlainText(block.runs);

      doc.setFont(settings.fontFamily, getFontStyle(allBold, allItalic));
      doc.setFontSize(fontPt);
      doc.setTextColor(30, 41, 59);

      const lines = doc.splitTextToSize(text, contentW) as string[];
      for (const line of lines) {
        ensureSpace(lineMm + 1);
        doc.text(line, margin, cursorY + fontPt * 0.35);
        cursorY += lineMm;
      }
      cursorY += 2.6;
      continue;
    }

    if (block.type === 'list') {
      const fontPt = Math.round(10.5 * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.48;
      const indent = 6;
      doc.setFont(settings.fontFamily, 'normal');
      doc.setFontSize(fontPt);
      doc.setTextColor(30, 41, 59);

      block.items.forEach((itemRuns, itemIdx) => {
        const bullet = block.ordered ? `${itemIdx + 1}.` : '•';
        const text = runsPlainText(itemRuns);
        const lines = doc.splitTextToSize(text, contentW - indent) as string[];

        lines.forEach((line, lineIdx) => {
          ensureSpace(lineMm + 1);
          if (lineIdx === 0) {
            doc.text(bullet, margin + 1.5, cursorY + fontPt * 0.35);
          }
          doc.text(line, margin + indent, cursorY + fontPt * 0.35);
          cursorY += lineMm;
        });
        cursorY += 1.2;
      });
      cursorY += 2;
      continue;
    }

    if (block.type === 'table') {
      const maxCols = Math.max(...block.rows.map((r) => r.length), 1);
      const colW = contentW / maxCols;
      const fontPt = Math.round(9.2 * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.46;
      const cellPad = 2;

      for (let rIdx = 0; rIdx < block.rows.length; rIdx++) {
        const row = block.rows[rIdx];
        const isHeaderRow = rIdx === 0 || row.some((c) => c.isHeader);
        doc.setFont(settings.fontFamily, isHeaderRow ? 'bold' : 'normal');
        doc.setFontSize(fontPt);

        const wrappedCells = row.map((cell) =>
          (doc.splitTextToSize(cell.text || ' ', Math.max(10, colW - cellPad * 2)) as string[])
        );
        const maxLines = Math.max(...wrappedCells.map((l) => l.length), 1);
        const rowH = maxLines * lineMm + cellPad * 2;

        ensureSpace(rowH + 1);

        if (isHeaderRow) {
          doc.setFillColor(241, 245, 249);
          doc.rect(margin, cursorY, contentW, rowH, 'F');
        }

        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);

        for (let cIdx = 0; cIdx < maxCols; cIdx++) {
          const x = margin + cIdx * colW;
          doc.rect(x, cursorY, colW, rowH, 'S');
          const cellLines = wrappedCells[cIdx] || [];
          doc.setTextColor(15, 23, 42);
          cellLines.forEach((line, lIdx) => {
            doc.text(
              line,
              x + cellPad,
              cursorY + cellPad + lIdx * lineMm + fontPt * 0.32
            );
          });
        }

        cursorY += rowH;
      }
      cursorY += 4;
      continue;
    }

    if (block.type === 'image') {
      try {
        const img = await loadImageElement(block.src);
        const natW = img.naturalWidth || 400;
        const natH = img.naturalHeight || 300;
        const aspect = natW / natH;
        const maxImgW = contentW;
        const maxImgH = Math.min(130, bottomLimit - margin - 8);

        let drawW = Math.min(maxImgW, natW * 0.264583);
        let drawH = drawW / aspect;
        if (drawH > maxImgH) {
          drawH = maxImgH;
          drawW = drawH * aspect;
        }
        if (drawW > maxImgW) {
          drawW = maxImgW;
          drawH = drawW / aspect;
        }

        ensureSpace(drawH + 4);

        const canvas = document.createElement('canvas');
        canvas.width = natW;
        canvas.height = natH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, natW, natH);
          ctx.drawImage(img, 0, 0);
          const jpgData = canvas.toDataURL('image/jpeg', 0.92);
          const x = margin + (contentW - drawW) / 2;
          doc.addImage(jpgData, 'JPEG', x, cursorY, drawW, drawH, undefined, 'FAST');
          cursorY += drawH + 4;
        }
      } catch {
        // Skip broken image gracefully
      }
    }
  }

  // Optional footer page numbers
  if (settings.showPageNumbers) {
    const totalPages = doc.getNumberOfPages();
    doc.setFont(settings.fontFamily, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.text(`Halaman ${p} / ${totalPages}`, pageW / 2, pageH - Math.max(6, margin * 0.45), {
        align: 'center',
      });
    }
  }

  // Free-tier diagonal & footer watermark on every page
  if (applyWatermark) {
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.saveGraphicsState();
      doc.setGState(new GState({ opacity: 0.14 }));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(26);
      doc.setTextColor(71, 85, 105);
      doc.text('HSN PDF · VERSI GRATIS', pageW / 2, pageH / 2, {
        align: 'center',
        angle: 35,
      });
      doc.restoreGraphicsState();

      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text('HSN PDF Converter · Versi Gratis', pageW - margin, pageH - 4.5, {
        align: 'right',
      });
    }
  }

  onProgress?.(98, 'Menyelesaikan berkas PDF...');
  const blob = doc.output('blob');
  const fileName = sanitizeFileName(settings.fileName || wordDoc.fileName.replace(/\.docx?$/i, ''), 'pdf');
  return { blob, fileName, mimeType: 'application/pdf' };
}

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function extractPageParagraphs(page: pdfjsLib.PDFPageProxy): Promise<ExtractedPdfParagraph[]> {
  const textContent = await page.getTextContent();
  const items: RawTextItem[] = [];

  for (const raw of textContent.items) {
    if (!('str' in raw)) continue;
    const str = raw.str;
    if (!str || !str.trim()) continue;
    const transform = raw.transform as number[];
    const x = transform[4] ?? 0;
    const y = transform[5] ?? 0;
    const fontH = Math.max(6, Math.hypot(transform[2] ?? 0, transform[3] ?? 0) || raw.height || 10);
    items.push({ str, x, y, width: raw.width || 0, height: fontH });
  }

  if (items.length === 0) return [];

  // Sort top-to-bottom (higher PDF Y is higher on page), then left-to-right
  items.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  // Group into visual lines
  const lines: Array<{ y: number; fontSize: number; text: string }> = [];
  for (const item of items) {
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(prev.y - item.y) <= Math.max(4, item.height * 0.45)) {
      const needsSpace =
        prev.text.length > 0 &&
        !prev.text.endsWith(' ') &&
        !item.str.startsWith(' ');
      prev.text += (needsSpace ? ' ' : '') + item.str;
      prev.fontSize = Math.max(prev.fontSize, item.height);
    } else {
      lines.push({ y: item.y, fontSize: item.height, text: item.str.trim() });
    }
  }

  // Compute median font size to spot headings
  const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
  const medianSize = sizes[Math.floor(sizes.length / 2)] || 11;

  // Group adjacent body lines into paragraphs
  const paragraphs: ExtractedPdfParagraph[] = [];
  let currentText = '';
  let currentFontSize = medianSize;
  let prevY = lines[0].y;

  const flush = () => {
    const cleaned = currentText.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      paragraphs.push({
        text: cleaned,
        isHeading: currentFontSize >= medianSize * 1.24 && cleaned.length < 140,
        fontSizePt: Math.round(currentFontSize),
      });
    }
    currentText = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineIsHeading = line.fontSize >= medianSize * 1.24 && line.text.length < 140;
    const yGap = i === 0 ? 0 : prevY - line.y;
    const isNewPara =
      i > 0 &&
      (lineIsHeading ||
        yGap > line.fontSize * 1.65 ||
        /^([•\-–—*]|\d+[.)])\s+/.test(line.text));

    if (isNewPara) {
      flush();
      currentText = line.text;
      currentFontSize = line.fontSize;
    } else {
      currentText = currentText ? `${currentText} ${line.text}` : line.text;
      currentFontSize = Math.max(currentFontSize, line.fontSize);
    }

    if (lineIsHeading) {
      flush();
    }
    prevY = line.y;
  }
  flush();

  return paragraphs;
}

export async function loadPdfForWordConversion(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  onProgress?: (percent: number, label: string) => void
): Promise<LoadedPdfForWord> {
  onProgress?.(10, 'Membuka dokumen PDF...');
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const doc = await loadingTask.promise;
  const numPages = doc.numPages;

  const pages: LoadedPdfPageForWord[] = [];
  let totalWords = 0;

  for (let p = 1; p <= numPages; p++) {
    onProgress?.(
      15 + Math.round((p / numPages) * 80),
      `Menganalisis halaman ${p} dari ${numPages}...`
    );
    const page = await doc.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const thumbScale = Math.min(0.65, 360 / baseViewport.width);
    const thumbViewport = page.getViewport({ scale: thumbScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(thumbViewport.width));
    canvas.height = Math.max(1, Math.round(thumbViewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: thumbViewport }).promise;
    }

    const paragraphs = await extractPageParagraphs(page);
    const pageWords = paragraphs.reduce(
      (sum, para) => sum + para.text.split(/\s+/).filter(Boolean).length,
      0
    );
    totalWords += pageWords;

    pages.push({
      pageNumber: p,
      widthPt: baseViewport.width,
      heightPt: baseViewport.height,
      thumbnailUrl: canvas.toDataURL('image/jpeg', 0.82),
      paragraphs,
      wordCount: pageWords,
    });
  }

  return {
    doc,
    fileName,
    fileSize,
    numPages,
    pages,
    totalWords,
  };
}

async function renderPageToPngBytes(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale = 2
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak tersedia untuk merender halaman PDF.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal mengonversi halaman ke PNG.'))),
      'image/png'
    );
  });

  const arrayBuffer = await blob.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    width: canvas.width,
    height: canvas.height,
  };
}

export async function buildPdfToWordBlob(
  loadedPdf: LoadedPdfForWord,
  mode: 'editable' | 'visual',
  outputBaseName: string,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const children: Paragraph[] = [];

  for (let i = 0; i < loadedPdf.pages.length; i++) {
    const pageInfo = loadedPdf.pages[i];
    onProgress?.(
      10 + Math.round(((i + 1) / loadedPdf.pages.length) * 78),
      `Mengonversi halaman ${pageInfo.pageNumber} dari ${loadedPdf.numPages}...`
    );

    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    const useVisual = mode === 'visual' || pageInfo.paragraphs.length === 0;

    if (useVisual) {
      const rendered = await renderPageToPngBytes(loadedPdf.doc, pageInfo.pageNumber, 2);
      const maxDocWidthPx = 600;
      const ratio = rendered.height / Math.max(1, rendered.width);
      const targetW = maxDocWidthPx;
      const targetH = Math.round(targetW * ratio);

      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              type: 'png',
              data: rendered.bytes,
              transformation: {
                width: targetW,
                height: targetH,
              },
            }),
          ],
        })
      );
    } else {
      for (const para of pageInfo.paragraphs) {
        if (para.isHeading) {
          children.push(
            new Paragraph({
              heading:
                para.fontSizePt >= 16 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
              spacing: { before: 220, after: 110 },
              children: [
                new TextRun({
                  text: para.text,
                  bold: true,
                  size: Math.min(40, Math.max(24, para.fontSizePt * 2)),
                }),
              ],
            })
          );
        } else {
          children.push(
            new Paragraph({
              spacing: { after: 140 },
              children: [
                new TextRun({
                  text: para.text,
                  size: Math.min(28, Math.max(20, para.fontSizePt * 2)),
                }),
              ],
            })
          );
        }
      }
    }
  }

  onProgress?.(92, 'Mengemas dokumen Word (.docx)...');
  const wordDocument = new Document({
    creator: 'HSN PDF Converter',
    title: outputBaseName,
    sections: [
      {
        headers: applyWatermark
          ? {
              default: new Header({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [
                      new TextRun({
                        text: 'HSN PDF CONVERTER · VERSI GRATIS',
                        size: 14,
                        color: '94A3B8',
                        bold: true,
                      }),
                    ],
                  }),
                ],
              }),
            }
          : undefined,
        footers: applyWatermark
          ? {
              default: new Footer({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        text: 'Dibuat dengan HSN PDF Converter · Versi Gratis (HSN Creative 2026)',
                        size: 16,
                        color: '64748B',
                        italics: true,
                      }),
                    ],
                  }),
                ],
              }),
            }
          : undefined,
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(wordDocument);
  const fileName = sanitizeFileName(
    outputBaseName || loadedPdf.fileName.replace(/\.pdf$/i, ''),
    'docx'
  );
  return { blob, fileName, mimeType: DOCX_MIME };
}

export async function generateSampleDocxFile(): Promise<File> {
  const doc = new Document({
    creator: 'HSN PDF Converter',
    title: 'Contoh Proposal Proyek HSN',
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: 'Laporan Ringkas Proyek Digitalisasi Dokumen',
                bold: true,
                size: 34,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: 'Dokumen contoh ini dibuat langsung di browser untuk menguji konversi Word (.docx) ke PDF secara presisi menggunakan HSN PDF Converter.',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 160, after: 120 },
            children: [
              new TextRun({
                text: '1. Tujuan Utama',
                bold: true,
                size: 26,
              }),
            ],
          }),
          new Paragraph({
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: 'Menyatukan dokumen operasional dalam format PDF siap cetak (A4 / F4 / Letter).',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: 'Mempercepat kolaborasi dengan unggah langsung ke folder Google Drive tim.',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: 'Menjaga privasi karena seluruh proses konversi dilakukan secara lokal.',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 160, after: 120 },
            children: [
              new TextRun({
                text: '2. Ringkasan Jadwal Pelaksanaan',
                bold: true,
                size: 26,
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: ['Tahap', 'Aktivitas', 'Target'].map(
                  (label) =>
                    new TableCell({
                      borders: {
                        top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                        bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                        left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                        right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                      },
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: label, bold: true, size: 20 })],
                        }),
                      ],
                    })
                ),
              }),
              new TableRow({
                children: ['Minggu 1', 'Pengumpulan arsip gambar & dokumen Word', 'Selesai'].map(
                  (label) =>
                    new TableCell({
                      children: [new Paragraph({ children: [new TextRun({ text: label, size: 20 })] })],
                    })
                ),
              }),
              new TableRow({
                children: ['Minggu 2', 'Konversi otomatis ke PDF & verifikasi hasil', 'Berjalan'].map(
                  (label) =>
                    new TableCell({
                      children: [new Paragraph({ children: [new TextRun({ text: label, size: 20 })] })],
                    })
                ),
              }),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new File([blob], 'Contoh-Laporan-HSN.docx', { type: DOCX_MIME });
}
