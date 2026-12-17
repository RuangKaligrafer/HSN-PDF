import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  type ISectionOptions,
  Packer,
  PageBreak,
  PageOrientation as DocxPageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlignTable,
  WidthType,
} from 'docx';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import mammoth from 'mammoth/mammoth.browser';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PageOrientation, PaperSizeKey } from '../types/pdf';
import { DOCX_MIME } from './googleDrive';
import { loadImageElement } from './imageLoader';
import { getPageDimensionsMm, sanitizeFileName } from './paperSizes';
import { getWatermarkIconDataUrl } from './watermark';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type DocTextAlign = 'left' | 'center' | 'right' | 'justify';
export type DocFontFamily = 'sans' | 'serif' | 'mono';

export interface DocInlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSizePt?: number;
  fontFamily?: DocFontFamily;
  colorHex?: string;
}

export interface DocTableCellData {
  text: string;
  runs?: DocInlineRun[];
  linesRuns?: DocInlineRun[][];
  isHeader: boolean;
  align?: DocTextAlign;
  isRtl?: boolean;
  imageDataUrl?: string;
  imageBytes?: Uint8Array;
  imageWidthPt?: number;
  imageHeightPt?: number;
}

export type ParsedDocBlock =
  | {
      type: 'heading';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      runs: DocInlineRun[];
      align?: DocTextAlign;
    }
  | {
      type: 'paragraph';
      runs: DocInlineRun[];
      align?: DocTextAlign;
      borderBottom?: boolean;
      isSignatureLine?: boolean;
      lineWidthPct?: number;
    }
  | {
      type: 'list';
      ordered: boolean;
      markers?: string[];
      items: DocInlineRun[][];
    }
  | {
      type: 'table';
      rows: DocTableCellData[][];
      hasBorders?: boolean;
      colWidthsPct?: number[];
    }
  | { type: 'image'; src: string }
  | { type: 'hr'; align?: DocTextAlign; widthPct?: number };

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
  align?: DocTextAlign;
  kind?: 'paragraph' | 'heading' | 'list' | 'table' | 'hr' | 'image' | 'banner';
  runs?: DocInlineRun[];
  marker?: string;
  borderBottom?: boolean;
  isRtl?: boolean;
  tableRows?: DocTableCellData[][];
  tableHasBorders?: boolean;
  colWidthsPct?: number[];
  hrAlign?: DocTextAlign;
  hrWidthPct?: number;
  imageDataUrl?: string;
  imageBytes?: Uint8Array;
  imageWidthPt?: number;
  imageHeightPt?: number;
  bannerLeftImage?: {
    dataUrl: string;
    bytes: Uint8Array;
    widthPt: number;
    heightPt: number;
  };
  bannerRightImage?: {
    dataUrl: string;
    bytes: Uint8Array;
    widthPt: number;
    heightPt: number;
  };
  bannerLines?: ExtractedPdfParagraph[];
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

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function runsPlainText(runs: DocInlineRun[]): string {
  return runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
}

function mapFontNameToFamily(name: string | undefined): DocFontFamily | undefined {
  if (!name) return undefined;
  const lower = name.toLowerCase();
  if (/courier|consolas|monaco|menlo|mono|typewriter|lucide\s*console/.test(lower)) {
    return 'mono';
  }
  if (
    /(times|georgia|garamond|cambria|palatino|minion|baskerville|book|century|serif)/.test(lower) &&
    !/sans/.test(lower)
  ) {
    return 'serif';
  }
  if (/arial|calibri|helvetica|segoe|inter|jakarta|tahoma|verdana|roboto|sans/.test(lower)) {
    return 'sans';
  }
  return undefined;
}

function normalizeHexColor(val: string | null | undefined): string | undefined {
  if (!val) return undefined;
  const clean = val.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean) || clean.toLowerCase() === 'auto') return undefined;
  return `#${clean.toLowerCase()}`;
}

function mapWordAlign(val: string | null | undefined): DocTextAlign {
  if (!val) return 'left';
  const v = val.toLowerCase();
  if (v === 'center') return 'center';
  if (v === 'right' || v === 'end') return 'right';
  if (v === 'both' || v === 'distribute') return 'justify';
  return 'left';
}

function getFirstDirectChild(parent: Element, localName: string): Element | null {
  for (const child of Array.from(parent.children)) {
    if (child.localName === localName) return child;
  }
  return null;
}

function getDirectChildren(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter((c) => c.localName === localName);
}

function getAttr(el: Element | null, localName: string): string | null {
  if (!el) return null;
  return (
    el.getAttributeNS(W_NS, localName) ||
    el.getAttribute(`w:${localName}`) ||
    el.getAttribute(localName)
  );
}

function formatOrdinalMarker(numFmt: string, count: number): string {
  const n = Math.max(1, count);
  if (numFmt === 'bullet') return '•';
  if (numFmt === 'upperLetter') {
    const code = ((n - 1) % 26) + 65;
    return `${String.fromCharCode(code)}.`;
  }
  if (numFmt === 'lowerLetter') {
    const code = ((n - 1) % 26) + 97;
    return `${String.fromCharCode(code)}.`;
  }
  if (numFmt === 'upperRoman' || numFmt === 'lowerRoman') {
    const romans: Array<[number, string]> = [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ];
    let rem = n;
    let out = '';
    for (const [val, sym] of romans) {
      while (rem >= val) {
        out += sym;
        rem -= val;
      }
    }
    return `${numFmt === 'lowerRoman' ? out.toLowerCase() : out}.`;
  }
  return `${n}.`;
}

function guessMimeFromExt(target: string): string {
  const lower = target.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

interface NumberingSpec {
  numIdToAbstract: Map<string, string>;
  abstractLevels: Map<string, Map<string, string>>; // abstractId -> ilvl -> numFmt
}

async function parseDocxWithOoxml(buffer: ArrayBuffer): Promise<ParsedDocBlock[] | null> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) return null;

  const xmlText = await docFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) return null;

  const body = Array.from(xmlDoc.documentElement.children).find((el) => el.localName === 'body');
  if (!body) return null;

  // Parse relationships for embedded images
  const relMap = new Map<string, string>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml = await relsFile.async('text');
    const relsDoc = parser.parseFromString(relsXml, 'application/xml');
    for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) {
        const normalizedPath = target.startsWith('/')
          ? target.slice(1)
          : target.startsWith('word/')
          ? target
          : `word/${target.replace(/^\.\//, '')}`;
        relMap.set(id, normalizedPath);
      }
    }
  }

  // Load embedded image data URLs on demand
  const imageCache = new Map<string, string>();
  const resolveImageDataUrl = async (rId: string): Promise<string | null> => {
    if (imageCache.has(rId)) return imageCache.get(rId)!;
    const targetPath = relMap.get(rId);
    if (!targetPath) return null;
    const imgEntry = zip.file(targetPath);
    if (!imgEntry) return null;
    const bytes = await imgEntry.async('uint8array');
    const mime = guessMimeFromExt(targetPath);
    const dataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
    imageCache.set(rId, dataUrl);
    return dataUrl;
  };

  // Parse numbering definitions (1., A., B., C., a., •)
  const numbering: NumberingSpec = {
    numIdToAbstract: new Map(),
    abstractLevels: new Map(),
  };
  const numFile = zip.file('word/numbering.xml');
  if (numFile) {
    const numXml = await numFile.async('text');
    const numDoc = parser.parseFromString(numXml, 'application/xml');
    for (const abs of Array.from(numDoc.documentElement.children).filter(
      (c) => c.localName === 'abstractNum'
    )) {
      const absId = getAttr(abs, 'abstractNumId');
      if (!absId) continue;
      const lvlMap = new Map<string, string>();
      for (const lvl of getDirectChildren(abs, 'lvl')) {
        const ilvl = getAttr(lvl, 'ilvl') || '0';
        const fmtEl = getFirstDirectChild(lvl, 'numFmt');
        const fmt = getAttr(fmtEl, 'val') || 'decimal';
        lvlMap.set(ilvl, fmt);
      }
      numbering.abstractLevels.set(absId, lvlMap);
    }
    for (const numEl of Array.from(numDoc.documentElement.children).filter(
      (c) => c.localName === 'num'
    )) {
      const numId = getAttr(numEl, 'numId');
      const absRef = getFirstDirectChild(numEl, 'abstractNumId');
      const absId = getAttr(absRef, 'val');
      if (numId && absId) {
        numbering.numIdToAbstract.set(numId, absId);
      }
    }
  }

  const listCounters = new Map<string, number>();

  const parseParagraph = async (
    pEl: Element
  ): Promise<{
    runs: DocInlineRun[];
    align: DocTextAlign;
    headingLevel: number | null;
    borderBottom: boolean;
    images: string[];
    listMeta: { ordered: boolean; marker: string } | null;
  }> => {
    const pPr = getFirstDirectChild(pEl, 'pPr');
    const jcEl = pPr ? getFirstDirectChild(pPr, 'jc') : null;
    const align = mapWordAlign(getAttr(jcEl, 'val'));

    const pStyleEl = pPr ? getFirstDirectChild(pPr, 'pStyle') : null;
    const styleVal = (getAttr(pStyleEl, 'val') || '').toLowerCase();
    let headingLevel: number | null = null;
    const hMatch = styleVal.match(/^(?:heading|judul)\s*([1-6])$/i);
    if (hMatch) {
      headingLevel = Number(hMatch[1]);
    } else if (styleVal === 'title') {
      headingLevel = 1;
    } else if (styleVal === 'subtitle') {
      headingLevel = 2;
    }

    const pBdr = pPr ? getFirstDirectChild(pPr, 'pBdr') : null;
    const bottomBdr = pBdr ? getFirstDirectChild(pBdr, 'bottom') : null;
    const bottomVal = getAttr(bottomBdr, 'val');
    const borderBottom = Boolean(bottomBdr && bottomVal !== 'none' && bottomVal !== 'nil');

    let listMeta: { ordered: boolean; marker: string } | null = null;
    const numPr = pPr ? getFirstDirectChild(pPr, 'numPr') : null;
    if (numPr) {
      const numIdEl = getFirstDirectChild(numPr, 'numId');
      const ilvlEl = getFirstDirectChild(numPr, 'ilvl');
      const numId = getAttr(numIdEl, 'val');
      const ilvl = getAttr(ilvlEl, 'val') || '0';
      if (numId && numId !== '0') {
        const absId = numbering.numIdToAbstract.get(numId);
        const fmt = absId ? numbering.abstractLevels.get(absId)?.get(ilvl) || 'decimal' : 'decimal';
        const counterKey = `${numId}:${ilvl}`;
        const nextCount = (listCounters.get(counterKey) || 0) + 1;
        listCounters.set(counterKey, nextCount);
        listMeta = {
          ordered: fmt !== 'bullet',
          marker: formatOrdinalMarker(fmt, nextCount),
        };
      }
    }

    // Default paragraph rPr
    const pRPr = pPr ? getFirstDirectChild(pPr, 'rPr') : null;
    const baseBold = pRPr ? Boolean(getFirstDirectChild(pRPr, 'b')) : false;
    const baseItalic = pRPr ? Boolean(getFirstDirectChild(pRPr, 'i')) : false;
    const baseSzEl = pRPr ? getFirstDirectChild(pRPr, 'sz') : null;
    const baseFontSizePt = baseSzEl ? Number(getAttr(baseSzEl, 'val')) / 2 : undefined;

    const runs: DocInlineRun[] = [];
    const images: string[] = [];

    const extractRunElement = async (rEl: Element) => {
      const rPr = getFirstDirectChild(rEl, 'rPr');
      const bEl = rPr ? getFirstDirectChild(rPr, 'b') : null;
      const bVal = getAttr(bEl, 'val');
      const bold = bEl ? bVal !== '0' && bVal !== 'false' : baseBold;

      const iEl = rPr ? getFirstDirectChild(rPr, 'i') : null;
      const iVal = getAttr(iEl, 'val');
      const italic = iEl ? iVal !== '0' && iVal !== 'false' : baseItalic;

      const uEl = rPr ? getFirstDirectChild(rPr, 'u') : null;
      const uVal = getAttr(uEl, 'val');
      const underline = Boolean(uEl && uVal !== 'none');

      const szEl = rPr ? getFirstDirectChild(rPr, 'sz') : null;
      const szRaw = Number(getAttr(szEl, 'val'));
      const fontSizePt = Number.isFinite(szRaw) && szRaw > 0 ? szRaw / 2 : baseFontSizePt;

      const rFonts = rPr ? getFirstDirectChild(rPr, 'rFonts') : null;
      const fontFamily =
        mapFontNameToFamily(getAttr(rFonts, 'ascii') || getAttr(rFonts, 'hAnsi') || undefined);

      const colorEl = rPr ? getFirstDirectChild(rPr, 'color') : null;
      const colorHex = normalizeHexColor(getAttr(colorEl, 'val'));

      for (const node of Array.from(rEl.children)) {
        if (node.localName === 't') {
          const text = node.textContent || '';
          if (text.length > 0) {
            runs.push({
              text,
              bold,
              italic,
              underline,
              fontSizePt,
              fontFamily,
              colorHex,
            });
          }
        } else if (node.localName === 'tab') {
          runs.push({
            text: '    ',
            bold,
            italic,
            underline,
            fontSizePt,
            fontFamily,
            colorHex,
          });
        } else if (node.localName === 'br') {
          runs.push({ text: '\n', bold, italic, underline, fontSizePt, fontFamily, colorHex });
        } else if (node.localName === 'drawing' || node.localName === 'pict') {
          const blips = node.getElementsByTagName('*');
          for (const el of Array.from(blips)) {
            if (el.localName === 'blip' || el.localName === 'imagedata') {
              const rId =
                el.getAttributeNS(R_NS, 'embed') ||
                el.getAttribute('r:embed') ||
                el.getAttribute('r:id');
              if (rId) {
                const url = await resolveImageDataUrl(rId);
                if (url) images.push(url);
              }
            }
          }
        }
      }
    };

    for (const child of Array.from(pEl.children)) {
      if (child.localName === 'r') {
        await extractRunElement(child);
      } else if (child.localName === 'hyperlink') {
        for (const hrChild of Array.from(child.children)) {
          if (hrChild.localName === 'r') {
            await extractRunElement(hrChild);
          }
        }
      }
    }

    return { runs, align, headingLevel, borderBottom, images, listMeta };
  };

  const blocks: ParsedDocBlock[] = [];
  let pendingList: { ordered: boolean; markers: string[]; items: DocInlineRun[][] } | null = null;

  const flushList = () => {
    if (pendingList && pendingList.items.length > 0) {
      blocks.push({
        type: 'list',
        ordered: pendingList.ordered,
        markers: pendingList.markers,
        items: pendingList.items,
      });
    }
    pendingList = null;
  };

  for (const child of Array.from(body.children)) {
    if (child.localName === 'p') {
      const p = await parseParagraph(child);
      for (const imgSrc of p.images) {
        flushList();
        blocks.push({ type: 'image', src: imgSrc });
      }

      const plain = runsPlainText(p.runs);

      // Pure signature / horizontal divider rule made of underscores or borderBottom on empty paragraph
      const isUnderscoreRule = /^[_─━\-]{4,}$/.test(plain);
      if ((p.borderBottom && !plain) || isUnderscoreRule) {
        flushList();
        blocks.push({
          type: 'hr',
          align: p.align,
          widthPct: isUnderscoreRule ? Math.min(60, Math.max(20, plain.length * 1.8)) : 100,
        });
        continue;
      }

      if (!plain) {
        flushList();
        continue;
      }

      if (p.listMeta) {
        if (!pendingList || pendingList.ordered !== p.listMeta.ordered) {
          flushList();
          pendingList = { ordered: p.listMeta.ordered, markers: [], items: [] };
        }
        pendingList.markers.push(p.listMeta.marker);
        pendingList.items.push(p.runs);
        continue;
      }

      flushList();

      if (p.headingLevel) {
        blocks.push({
          type: 'heading',
          level: Math.max(1, Math.min(6, p.headingLevel)) as 1 | 2 | 3 | 4 | 5 | 6,
          runs: p.runs,
          align: p.align,
        });
      } else {
        blocks.push({
          type: 'paragraph',
          runs: p.runs,
          align: p.align,
          borderBottom: p.borderBottom,
        });
      }
      continue;
    }

    if (child.localName === 'tbl') {
      flushList();

      // Determine whether table has visible grid borders (vs borderless signature layout table)
      const tblPr = getFirstDirectChild(child, 'tblPr');
      const tblBorders = tblPr ? getFirstDirectChild(tblPr, 'tblBorders') : null;
      let hasBorders = true;
      if (tblBorders) {
        const sides = ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'];
        const allNone = sides.every((side) => {
          const el = getFirstDirectChild(tblBorders, side);
          const val = getAttr(el, 'val');
          return val === 'none' || val === 'nil';
        });
        if (allNone) hasBorders = false;
      }

      // Column width ratios from tblGrid
      const tblGrid = getFirstDirectChild(child, 'tblGrid');
      const gridCols = tblGrid ? getDirectChildren(tblGrid, 'gridCol') : [];
      const rawWidths = gridCols
        .map((c) => Number(getAttr(c, 'w')) || 0)
        .filter((w) => w > 0);
      const totalGridW = rawWidths.reduce((s, w) => s + w, 0);
      const colWidthsPct =
        totalGridW > 0 ? rawWidths.map((w) => (w / totalGridW) * 100) : undefined;

      const rows: DocTableCellData[][] = [];
      const trs = getDirectChildren(child, 'tr');

      for (let rIdx = 0; rIdx < trs.length; rIdx++) {
        const tr = trs[rIdx];
        const trPr = getFirstDirectChild(tr, 'trPr');
        const isTblHeader = trPr ? Boolean(getFirstDirectChild(trPr, 'tblHeader')) : false;
        const tcs = getDirectChildren(tr, 'tc');
        const rowCells: DocTableCellData[] = [];

        for (const tc of tcs) {
          const cellParagraphs = getDirectChildren(tc, 'p');
          const cellRuns: DocInlineRun[] = [];
          let cellAlign: DocTextAlign = 'left';

          for (let cpIdx = 0; cpIdx < cellParagraphs.length; cpIdx++) {
            const parsedCp = await parseParagraph(cellParagraphs[cpIdx]);
            if (cpIdx === 0) cellAlign = parsedCp.align;
            if (cpIdx > 0 && cellRuns.length > 0) {
              cellRuns.push({ text: '\n' });
            }
            if (parsedCp.listMeta) {
              cellRuns.push({ text: `${parsedCp.listMeta.marker} `, bold: true });
            }
            cellRuns.push(...parsedCp.runs);
          }

          const cellText = cellRuns.map((r) => r.text).join('').trim();
          rowCells.push({
            text: cellText,
            runs: cellRuns,
            isHeader: rIdx === 0 || isTblHeader,
            align: cellAlign,
          });
        }

        if (rowCells.length > 0) {
          rows.push(rowCells);
        }
      }

      if (rows.length > 0) {
        blocks.push({
          type: 'table',
          rows,
          hasBorders,
          colWidthsPct,
        });
      }
    }
  }

  flushList();
  return blocks;
}

function collectInlineRunsFromHtml(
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
    runs.push(...collectInlineRunsFromHtml(child, nextStyle));
  }
  return runs;
}

function parseMammothHtmlToBlocks(html: string): ParsedDocBlock[] {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  const blocks: ParsedDocBlock[] = [];

  const extractAlign = (el: HTMLElement): DocTextAlign => {
    const styleAlign = el.style?.textAlign?.toLowerCase();
    if (styleAlign === 'center' || styleAlign === 'right' || styleAlign === 'justify') {
      return styleAlign;
    }
    return 'left';
  };

  const walk = (container: HTMLElement) => {
    for (const child of Array.from(container.children)) {
      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') continue;

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6;
        const runs = collectInlineRunsFromHtml(el);
        if (runsPlainText(runs)) {
          blocks.push({ type: 'heading', level, runs, align: extractAlign(el) });
        }
        continue;
      }

      if (tag === 'p' || tag === 'blockquote') {
        const imgs = Array.from(el.querySelectorAll('img'));
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (src.startsWith('data:image/')) {
            blocks.push({ type: 'image', src });
          }
        }
        const runs = collectInlineRunsFromHtml(el);
        if (runsPlainText(runs)) {
          blocks.push({ type: 'paragraph', runs, align: extractAlign(el) });
        }
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        const items: DocInlineRun[][] = [];
        const markers: string[] = [];
        let idx = 1;
        for (const li of Array.from(el.children)) {
          if (li.tagName.toLowerCase() === 'li') {
            const runs = collectInlineRunsFromHtml(li);
            if (runsPlainText(runs)) {
              items.push(runs);
              markers.push(tag === 'ol' ? `${idx}.` : '•');
              idx++;
            }
          }
        }
        if (items.length > 0) {
          blocks.push({ type: 'list', ordered: tag === 'ol', markers, items });
        }
        continue;
      }

      if (tag === 'table') {
        const rows: DocTableCellData[][] = [];
        for (const tr of Array.from(el.querySelectorAll('tr'))) {
          const cells = Array.from(tr.children)
            .filter((c) => {
              const t = c.tagName.toLowerCase();
              return t === 'td' || t === 'th';
            })
            .map((cell) => {
              const runs = collectInlineRunsFromHtml(cell);
              return {
                text: (cell.textContent || '').replace(/\s+/g, ' ').trim(),
                runs,
                isHeader: cell.tagName.toLowerCase() === 'th',
              };
            });
          if (cells.length > 0) rows.push(cells);
        }
        if (rows.length > 0) {
          blocks.push({ type: 'table', rows, hasBorders: true });
        }
        continue;
      }

      if (tag === 'img') {
        const src = el.getAttribute('src') || '';
        if (src.startsWith('data:image/')) blocks.push({ type: 'image', src });
        continue;
      }

      if (tag === 'hr') {
        blocks.push({ type: 'hr' });
        continue;
      }

      if (el.children.length > 0) {
        walk(el);
      } else {
        const runs = collectInlineRunsFromHtml(el);
        if (runsPlainText(runs)) blocks.push({ type: 'paragraph', runs });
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
  let blocks: ParsedDocBlock[] = [];
  let warnings: string[] = [];

  try {
    const ooxmlBlocks = await parseDocxWithOoxml(buffer.slice(0));
    if (ooxmlBlocks && ooxmlBlocks.length > 0) {
      blocks = ooxmlBlocks;
    }
  } catch {
    // Fallback cleanly to mammoth HTML parser below
  }

  if (blocks.length === 0) {
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    blocks = parseMammothHtmlToBlocks(result.value || '');
    warnings = (result.messages || [])
      .filter((m) => m.type === 'warning')
      .map((m) => m.message)
      .slice(0, 5);
  }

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

function resolveJsPdfFont(
  defaultFamily: WordToPdfSettings['fontFamily'],
  runFamily?: DocFontFamily
): 'helvetica' | 'times' | 'courier' {
  if (!runFamily) return defaultFamily;
  if (runFamily === 'serif') return 'times';
  if (runFamily === 'mono') return 'courier';
  return 'helvetica';
}

interface StyledToken {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontFamily: 'helvetica' | 'times' | 'courier';
  fontSizePt: number;
  colorHex?: string;
}

function tokenizeRunsToLines(
  doc: jsPDF,
  runs: DocInlineRun[],
  defaultFamily: WordToPdfSettings['fontFamily'],
  baseFontPt: number,
  maxWidthMm: number
): StyledToken[][] {
  const lines: StyledToken[][] = [[]];
  let currentWidth = 0;

  const pushNewLine = () => {
    lines.push([]);
    currentWidth = 0;
  };

  for (const run of runs) {
    const family = resolveJsPdfFont(defaultFamily, run.fontFamily);
    const fontSizePt = run.fontSizePt ? Math.max(6, Math.min(34, run.fontSizePt)) : baseFontPt;
    const bold = Boolean(run.bold);
    const italic = Boolean(run.italic);
    const underline = Boolean(run.underline);

    const paragraphs = run.text.split('\n');
    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      if (pIdx > 0) pushNewLine();
      const seg = paragraphs[pIdx];
      if (!seg) continue;

      const words = seg.match(/\S+\s*|\s+/g) || [seg];
      for (const piece of words) {
        doc.setFont(family, getFontStyle(bold, italic));
        doc.setFontSize(fontSizePt);
        const pieceW = doc.getTextWidth(piece);

        if (currentWidth + pieceW > maxWidthMm && lines[lines.length - 1].length > 0 && piece.trim()) {
          pushNewLine();
        }

        const tokenText = lines[lines.length - 1].length === 0 ? piece.replace(/^\s+/, '') : piece;
        if (!tokenText) continue;
        const w = doc.getTextWidth(tokenText);
        lines[lines.length - 1].push({
          text: tokenText,
          bold,
          italic,
          underline,
          fontFamily: family,
          fontSizePt,
          colorHex: run.colorHex,
        });
        currentWidth += w;
      }
    }
  }

  return lines.filter((line, idx) => line.length > 0 || idx === 0);
}

function parseHexRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex) return fallback;
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return fallback;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return fallback;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function measureStyledLineWidth(doc: jsPDF, line: StyledToken[]): number {
  let w = 0;
  for (const tok of line) {
    doc.setFont(tok.fontFamily, getFontStyle(tok.bold, tok.italic));
    doc.setFontSize(tok.fontSizePt);
    w += doc.getTextWidth(tok.text);
  }
  return w;
}

function drawStyledLine(
  doc: jsPDF,
  line: StyledToken[],
  xStart: number,
  baselineY: number,
  maxWidth: number,
  align: DocTextAlign,
  defaultColor: [number, number, number]
) {
  const totalW = measureStyledLineWidth(doc, line);
  let cursorX = xStart;
  if (align === 'center') {
    cursorX = xStart + Math.max(0, (maxWidth - totalW) / 2);
  } else if (align === 'right') {
    cursorX = xStart + Math.max(0, maxWidth - totalW);
  }

  for (const tok of line) {
    doc.setFont(tok.fontFamily, getFontStyle(tok.bold, tok.italic));
    doc.setFontSize(tok.fontSizePt);
    const [r, g, b] = parseHexRgb(tok.colorHex, defaultColor);
    doc.setTextColor(r, g, b);
    doc.text(tok.text, cursorX, baselineY);
    const w = doc.getTextWidth(tok.text);
    if (tok.underline && tok.text.trim()) {
      doc.setDrawColor(r, g, b);
      doc.setLineWidth(0.22);
      doc.line(cursorX, baselineY + 0.7, cursorX + w, baselineY + 0.7);
    }
    cursorX += w;
  }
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
  const bottomLimit = pageH - margin - (settings.showPageNumbers || applyWatermark ? 10 : 0);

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
      const wPct = Math.max(15, Math.min(100, block.widthPct ?? 100));
      const lineLen = (contentW * wPct) / 100;
      const align = block.align || 'left';
      const lx1 =
        align === 'right'
          ? pageW - margin - lineLen
          : align === 'center'
          ? margin + (contentW - lineLen) / 2
          : margin;
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.35);
      doc.line(lx1, cursorY + 2, lx1 + lineLen, cursorY + 2);
      cursorY += 5.5;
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
      const headingRuns = block.runs.map((r) => ({ ...r, bold: r.bold ?? true }));
      const styledLines = tokenizeRunsToLines(doc, headingRuns, settings.fontFamily, fontPt, contentW);

      if (cursorY > margin) cursorY += block.level === 1 ? 3 : 2;
      ensureSpace(styledLines.length * lineMm + 4);

      for (const line of styledLines) {
        ensureSpace(lineMm + 1);
        drawStyledLine(
          doc,
          line,
          margin,
          cursorY + fontPt * 0.35,
          contentW,
          block.align || 'left',
          [15, 23, 42]
        );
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
      const styledLines = tokenizeRunsToLines(doc, block.runs, settings.fontFamily, fontPt, contentW);
      const align = block.align || 'left';

      for (const line of styledLines) {
        ensureSpace(lineMm + 1);
        drawStyledLine(doc, line, margin, cursorY + fontPt * 0.35, contentW, align, [30, 41, 59]);
        cursorY += lineMm;
      }
      if (block.borderBottom) {
        doc.setDrawColor(51, 65, 85);
        doc.setLineWidth(0.35);
        doc.line(margin, cursorY + 0.5, pageW - margin, cursorY + 0.5);
        cursorY += 2;
      }
      cursorY += 2.4;
      continue;
    }

    if (block.type === 'list') {
      const fontPt = Math.round(10.5 * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.48;
      const indent = 6.5;

      block.items.forEach((itemRuns, itemIdx) => {
        const bullet = block.markers?.[itemIdx] || (block.ordered ? `${itemIdx + 1}.` : '•');
        const styledLines = tokenizeRunsToLines(
          doc,
          itemRuns,
          settings.fontFamily,
          fontPt,
          contentW - indent
        );

        styledLines.forEach((line, lineIdx) => {
          ensureSpace(lineMm + 1);
          if (lineIdx === 0) {
            doc.setFont(settings.fontFamily, 'bold');
            doc.setFontSize(fontPt);
            doc.setTextColor(30, 41, 59);
            doc.text(bullet, margin + 1, cursorY + fontPt * 0.35);
          }
          drawStyledLine(
            doc,
            line,
            margin + indent,
            cursorY + fontPt * 0.35,
            contentW - indent,
            'left',
            [30, 41, 59]
          );
          cursorY += lineMm;
        });
        cursorY += 1.1;
      });
      cursorY += 2;
      continue;
    }

    if (block.type === 'table') {
      const maxCols = Math.max(...block.rows.map((r) => r.length), 1);
      const pcts =
        block.colWidthsPct && block.colWidthsPct.length === maxCols
          ? block.colWidthsPct
          : Array.from({ length: maxCols }, () => 100 / maxCols);
      const pctSum = pcts.reduce((s, p) => s + p, 0) || 100;
      const colWidths = pcts.map((p) => (contentW * p) / pctSum);

      const fontPt = Math.round(9.4 * settings.fontScale * 10) / 10;
      const lineMm = fontPt * 0.46;
      const cellPad = 2;
      const drawBorders = block.hasBorders !== false;

      for (let rIdx = 0; rIdx < block.rows.length; rIdx++) {
        const row = block.rows[rIdx];
        const isHeaderRow =
          drawBorders && (rIdx === 0 || row.some((c) => c.isHeader));

        const wrappedCells = row.map((cell, cIdx) => {
          const cw = colWidths[cIdx] ?? contentW / maxCols;
          const cellRuns: DocInlineRun[] =
            cell.runs && cell.runs.length > 0
              ? cell.runs
              : [{ text: cell.text || ' ', bold: isHeaderRow }];
          return tokenizeRunsToLines(
            doc,
            cellRuns,
            settings.fontFamily,
            fontPt,
            Math.max(10, cw - cellPad * 2)
          );
        });

        const maxLines = Math.max(...wrappedCells.map((l) => l.length), 1);
        const rowH = maxLines * lineMm + cellPad * 2;

        ensureSpace(rowH + 1);

        if (isHeaderRow) {
          doc.setFillColor(241, 245, 249);
          doc.rect(margin, cursorY, contentW, rowH, 'F');
        }

        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.25);

        let curX = margin;
        for (let cIdx = 0; cIdx < maxCols; cIdx++) {
          const cw = colWidths[cIdx] ?? contentW / maxCols;
          if (drawBorders) {
            doc.rect(curX, cursorY, cw, rowH, 'S');
          }
          const cell = row[cIdx];
          const cellLines = wrappedCells[cIdx] || [];
          const align = cell?.align || 'left';
          cellLines.forEach((line, lIdx) => {
            drawStyledLine(
              doc,
              line,
              curX + cellPad,
              cursorY + cellPad + lIdx * lineMm + fontPt * 0.32,
              Math.max(8, cw - cellPad * 2),
              align,
              [15, 23, 42]
            );
          });
          curX += cw;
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

  // Free-tier corner-only badge with app icon (no center watermark)
  if (applyWatermark) {
    const iconDataUrl = await getWatermarkIconDataUrl();
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      const label = 'HSN PDF · Versi Gratis';
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      const textW = doc.getTextWidth(label);
      const iconSize = iconDataUrl ? 4 : 0;
      const padX = 2.2;
      const gap = iconDataUrl ? 1.5 : 0;
      const boxW = padX * 2 + iconSize + gap + textW;
      const boxH = 6;
      const boxX = pageW - boxW - 5;
      const boxY = pageH - boxH - 4;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.2);
      doc.roundedRect(boxX, boxY, boxW, boxH, 1.5, 1.5, 'FD');

      if (iconDataUrl) {
        doc.addImage(iconDataUrl, 'PNG', boxX + padX, boxY + (boxH - iconSize) / 2, iconSize, iconSize);
      }
      doc.setTextColor(15, 23, 42);
      doc.text(label, boxX + padX + iconSize + gap, boxY + 4);
    }
  }

  onProgress?.(98, 'Menyelesaikan berkas PDF...');
  const blob = doc.output('blob');
  const fileName = sanitizeFileName(
    settings.fileName || wordDoc.fileName.replace(/\.docx?$/i, ''),
    'pdf'
  );
  return { blob, fileName, mimeType: 'application/pdf' };
}

interface RawSpan {
  id: number;
  str: string;
  corrupt: boolean;
  x: number;
  xEnd: number;
  y: number; // Viewport top-origin Y (0 at top, increases downward)
  fontSize: number;
  fontFamily: DocFontFamily;
  bold: boolean;
  italic: boolean;
}

interface VisualLine {
  y: number; // Viewport top-origin Y
  minX: number;
  maxX: number;
  fontSize: number;
  spans: RawSpan[];
  text: string;
  isRtl: boolean;
  hasCorrupt: boolean;
}

interface PdfVectorRule {
  x1: number;
  x2: number;
  y: number; // Viewport top-origin Y
}

interface PdfVerticalRule {
  x: number;
  y1: number;
  y2: number;
}

interface PdfGraphicCandidate {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'raster' | 'vector';
  hasCurves: boolean;
  shapeCount: number;
}

interface ExtractedPdfImageGraphic {
  yTop: number;
  yBot: number;
  x1: number;
  x2: number;
  widthPt: number;
  heightPt: number;
  align: DocTextAlign;
  dataUrl: string;
  bytes: Uint8Array;
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_COMBINING_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/;
const ARABIC_COMBINING_ONLY_RE = /^[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED\u200C\u200D]+$/;
const ARABIC_PRES_FINAL_RE = /[\uFE82\uFE84\uFE86\uFE88\uFE8A\uFE8C\uFE8E\uFE90\uFE92\uFE94\uFE96\uFE9A\uFE9E\uFEA2\uFEA6\uFEAA\uFEAC\uFEAE\uFEB0\uFEB2\uFEB6\uFEBA\uFEBE\uFEC2\uFEC6\uFECA\uFECE\uFED2\uFED6\uFEDA\uFEDE\uFEE2\uFEE6\uFEEA\uFEEE\uFEF0\uFEF2\uFEF6\uFEF8\uFEFA\uFEFC]/;
const ARABIC_PRES_INIT_RE = /[\uFE8B\uFE91\uFE97\uFE9B\uFE9F\uFEA3\uFEA7\uFEB3\uFEB7\uFEBB\uFEBF\uFEC3\uFEC7\uFECB\uFECF\uFED3\uFED7\uFEDB\uFEDF\uFEE3\uFEE7\uFEEB\uFEF3]/;
const ARABIC_PRES_MEDIAL_RE = /[\uFE8C\uFE92\uFE98\uFE9C\uFEA0\uFEA4\uFEA8\uFEB4\uFEB8\uFEBC\uFEC0\uFEC4\uFEC8\uFECC\uFED0\uFED4\uFED8\uFEDC\uFEE0\uFEE4\uFEE8\uFEEC\uFEF4]/;
const ARABIC_PRES_ANY_RE = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_OR_DIGIT_RE = /[A-Za-z0-9]/;
const PUA_OR_CONTROL_RE = /[\uFFFD\uE000-\uF8FF\u25A0-\u25AF\u0000-\u0008\u000B-\u001F\u007F-\u009F\uFFFE\uFFFF]/;

const CP1256_HIGH_MAP: Record<number, string> = {
  0xc1: '\u0621', 0xc2: '\u0622', 0xc3: '\u0623', 0xc4: '\u0624', 0xc5: '\u0625',
  0xc6: '\u0626', 0xc7: '\u0627', 0xc8: '\u0628', 0xc9: '\u0629', 0xca: '\u062a',
  0xcb: '\u062b', 0xcc: '\u062c', 0xcd: '\u062d', 0xce: '\u062e', 0xcf: '\u062f',
  0xd0: '\u0630', 0xd1: '\u0631', 0xd2: '\u0632', 0xd3: '\u0633', 0xd4: '\u0634',
  0xd5: '\u0635', 0xd6: '\u0636', 0xd8: '\u0637', 0xd9: '\u0638', 0xda: '\u0639',
  0xdb: '\u063a', 0xdd: '\u0641', 0xde: '\u0642', 0xdf: '\u0643', 0xe1: '\u0644',
  0xe3: '\u0645', 0xe4: '\u0646', 0xe5: '\u0647', 0xe6: '\u0648', 0xec: '\u0649',
  0xed: '\u064a', 0xf0: '\u064b', 0xf1: '\u064c', 0xf2: '\u064d', 0xf3: '\u064e',
  0xf5: '\u064f', 0xf6: '\u0650', 0xf8: '\u0651', 0xfa: '\u0652',
  0xba: '\u061b', 0xbf: '\u061f', 0xa1: '\u060c',
};

const ARABIC_LIGATURE_EXPANSIONS: Record<string, string> = {
  '\uFDF0': 'صلے',
  '\uFDF1': 'قلے',
  '\uFDF2': 'الله',
  '\uFDF3': 'اكبر',
  '\uFDF4': 'محمد',
  '\uFDF5': 'صلعم',
  '\uFDF6': 'رسول',
  '\uFDF7': 'عليه',
  '\uFDF8': 'وسلم',
  '\uFDF9': 'صلى',
  '\uFDFA': 'صلى الله عليه وسلم',
  '\uFDFB': 'جل جلاله',
  '\uFDFC': 'ريال',
  '\uFDFD': 'بسم الله الرحمن الرحيم',
  '\uFD3E': '(',
  '\uFD3F': ')',
};

function hasArabicText(text: string): boolean {
  return ARABIC_CHAR_RE.test(text);
}

function isPredominantlyRtl(text: string): boolean {
  let arabicCount = 0;
  let latinCount = 0;
  for (const ch of text) {
    if (ARABIC_CHAR_RE.test(ch)) {
      arabicCount++;
    } else if (/[A-Za-z]/.test(ch)) {
      latinCount++;
    }
  }
  return arabicCount > 0 && (arabicCount >= latinCount || (arabicCount >= 4 && arabicCount / Math.max(1, arabicCount + latinCount) >= 0.35));
}

function splitArabicClusters(word: string): string[] {
  const clusters: string[] = [];
  for (const ch of word) {
    if (ARABIC_COMBINING_RE.test(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
    } else {
      clusters.push(ch);
    }
  }
  return clusters;
}

function isArabicWordVisuallyReversed(word: string): boolean {
  const chars = Array.from(word);
  if (chars.length === 0) return false;
  if (ARABIC_COMBINING_RE.test(chars[0])) return true;

  const letters = chars.filter((c) => !ARABIC_COMBINING_RE.test(c) && c !== '\u200C' && c !== '\u200D');
  if (letters.length < 2) return false;

  const first = letters[0];
  const last = letters[letters.length - 1];

  if (ARABIC_PRES_ANY_RE.test(word)) {
    if (
      ARABIC_PRES_FINAL_RE.test(first) ||
      ARABIC_PRES_MEDIAL_RE.test(first) ||
      ARABIC_PRES_INIT_RE.test(last) ||
      ARABIC_PRES_MEDIAL_RE.test(last)
    ) {
      return true;
    }
    for (let i = 0; i < letters.length - 1; i++) {
      if (
        ARABIC_PRES_FINAL_RE.test(letters[i]) &&
        (ARABIC_PRES_MEDIAL_RE.test(letters[i + 1]) || ARABIC_PRES_INIT_RE.test(letters[i + 1]))
      ) {
        return true;
      }
      if (ARABIC_PRES_INIT_RE.test(letters[i]) && letters[i + 1] === '\uFE8D') {
        return true;
      }
    }
  }

  if (
    (first === '\u0629' ||
      first === '\u0649' ||
      first === '\u0624' ||
      first === '\u0626' ||
      first === '\u0640') &&
    last !== '\u0629' &&
    last !== '\u0649'
  ) {
    return true;
  }

  return false;
}

function reverseSingleArabicToken(word: string): string {
  const chars = Array.from(word);
  if (chars.length <= 1) return word;
  if (ARABIC_COMBINING_RE.test(chars[0])) {
    return chars.reverse().join('');
  }
  return splitArabicClusters(word).reverse().join('');
}

function tryRecoverCp1256Mojibake(str: string): string {
  // Windows-1256 Arabic mis-decoded as WinAnsi exhibits characteristic high-ANSI byte clusters such as Çá (ال)
  const hasCp1256Signature = /\u00C7\u00E1|\u00E1\u00E1|\u00C8\u00D3\u00E3/.test(str);
  let highCount = 0;
  let asciiWordCount = 0;
  for (const ch of str) {
    const code = ch.charCodeAt(0);
    if (code >= 0xc1 && code <= 0xfa && CP1256_HIGH_MAP[code]) highCount++;
    else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) asciiWordCount++;
  }
  if (!hasCp1256Signature && !(highCount >= 3 && asciiWordCount <= 1)) {
    return str;
  }
  return Array.from(str)
    .map((ch) => CP1256_HIGH_MAP[ch.charCodeAt(0)] ?? ch)
    .join('');
}

function cleanAndDetectArabicSpan(rawStr: string): { text: string; corrupt: boolean } {
  const withoutInvisible = rawStr.replace(/[\uFEFF\u200B\u00AD\uFFFE\uFFFF]/g, '');

  // Detect unmapped/PUA/replacement/control glyphs that turn into '?' or empty tofu boxes in Word
  if (PUA_OR_CONTROL_RE.test(withoutInvisible)) {
    return { text: withoutInvisible, corrupt: true };
  }

  let working = tryRecoverCp1256Mojibake(withoutInvisible);

  if (!ARABIC_CHAR_RE.test(working)) {
    return { text: working, corrupt: false };
  }

  // Detect baked-in literal '?' replacing unmapped Arabic glyphs (e.g. "?ا?ل" or "??" inside Arabic)
  if (
    /(?:[\u0600-\u06FF\uFB50-\uFEFF]\?|\?[\u0600-\u06FF\uFB50-\uFEFF])/.test(working) ||
    /\?{2,}/.test(working)
  ) {
    return { text: working, corrupt: true };
  }

  // Expand ornate / composite Presentation-A ligatures that Word fonts often render as boxes
  working = working.replace(/[\uFD3E\uFD3F\uFDF0-\uFDFD]/g, (m) => ARABIC_LIGATURE_EXPANSIONS[m] ?? m);

  const words = working.split(/(\s+)/);
  const arabicWords = words.filter((w) => ARABIC_CHAR_RE.test(w));
  const anyReversed = arabicWords.some((w) => isArabicWordVisuallyReversed(w));

  let normalized = working;
  if (anyReversed) {
    const segments = working.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\u200C\u200D]+|\s+|[^\s\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g);
    if (segments) {
      const fixedWords = segments.map((seg) =>
        ARABIC_CHAR_RE.test(seg) ? reverseSingleArabicToken(seg) : seg
      );
      if (arabicWords.length > 1 && isPredominantlyRtl(working)) {
        normalized = fixedWords
          .reverse()
          .map((seg) => {
            if (seg === '(') return ')';
            if (seg === ')') return '(';
            return seg;
          })
          .join('');
      } else {
        normalized = fixedWords.join('');
      }
    }
  }

  return {
    text: normalized.normalize('NFKC').replace(/\u200D/g, ''),
    corrupt: false,
  };
}

function detectPdfFontMeta(
  page: pdfjsLib.PDFPageProxy,
  fontName: string | undefined,
  styles: Record<string, { fontFamily?: string }> | undefined
): { fontFamily: DocFontFamily; bold: boolean; italic: boolean } {
  let raw = fontName || '';
  const styleFam = fontName && styles?.[fontName]?.fontFamily ? styles[fontName].fontFamily || '' : '';
  try {
    if (fontName && page.commonObjs?.has(fontName)) {
      const fObj = page.commonObjs.get(fontName) as { name?: string } | undefined;
      if (fObj?.name) raw = `${fObj.name} ${raw}`;
    }
  } catch {
    // Ignore missing font obj
  }
  const combined = `${raw} ${styleFam}`.toLowerCase();
  const fontFamily: DocFontFamily = mapFontNameToFamily(combined) || 'sans';
  const bold = /(bold|black|heavy|demi|semi|extrabold|700|800|900|[-_,]bd\b|[-_,]b\b)/.test(combined);
  const italic = /(italic|oblique|slant|[-_,]it\b|[-_,]i\b|[-_,]ob\b)/.test(combined);
  return { fontFamily, bold, italic };
}

function mapPdfRectToViewport(
  ctm: number[],
  viewport: pdfjsLib.PageViewport,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): { x1: number; y1: number; x2: number; y2: number } {
  const corners: Array<[number, number]> = [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY],
  ];
  let vx1 = Infinity;
  let vy1 = Infinity;
  let vx2 = -Infinity;
  let vy2 = -Infinity;

  for (const [cx, cy] of corners) {
    const px = ctm[0] * cx + ctm[2] * cy + ctm[4];
    const py = ctm[1] * cx + ctm[3] * cy + ctm[5];
    const [vx, vy] = viewport.convertToViewportPoint(px, py);
    if (vx < vx1) vx1 = vx;
    if (vy < vy1) vy1 = vy;
    if (vx > vx2) vx2 = vx;
    if (vy > vy2) vy2 = vy;
  }

  return { x1: vx1, y1: vy1, x2: vx2, y2: vy2 };
}

function extractPathSegmentsFromDrawOps(
  drawData: ArrayLike<number>,
  ctm: number[],
  viewport: pdfjsLib.PageViewport
): { hRules: PdfVectorRule[]; vRules: PdfVerticalRule[]; hasCurves: boolean } {
  const hRules: PdfVectorRule[] = [];
  const vRules: PdfVerticalRule[] = [];
  let hasCurves = false;
  let i = 0;
  let curX = 0;
  let curY = 0;
  let subStartX = 0;
  let subStartY = 0;

  const toVp = (px: number, py: number) => {
    const ux = ctm[0] * px + ctm[2] * py + ctm[4];
    const uy = ctm[1] * px + ctm[3] * py + ctm[5];
    const [vx, vy] = viewport.convertToViewportPoint(ux, uy);
    return { x: vx, y: vy };
  };

  const recordEdge = (ax: number, ay: number, bx: number, by: number) => {
    const p1 = toVp(ax, ay);
    const p2 = toVp(bx, by);
    if (Math.abs(p1.y - p2.y) <= 2.2 && Math.abs(p2.x - p1.x) >= 20) {
      hRules.push({
        x1: Math.min(p1.x, p2.x),
        x2: Math.max(p1.x, p2.x),
        y: (p1.y + p2.y) / 2,
      });
    } else if (Math.abs(p1.x - p2.x) <= 2.2 && Math.abs(p2.y - p1.y) >= 8) {
      vRules.push({
        x: (p1.x + p2.x) / 2,
        y1: Math.min(p1.y, p2.y),
        y2: Math.max(p1.y, p2.y),
      });
    }
  };

  // DrawOPS from pdfjs-dist: moveTo=0, lineTo=1, curveTo=2, quadraticCurveTo=3, closePath=4
  while (i < drawData.length) {
    const op = drawData[i++];
    if (op === 0) {
      curX = drawData[i++] ?? 0;
      curY = drawData[i++] ?? 0;
      subStartX = curX;
      subStartY = curY;
    } else if (op === 1) {
      const nx = drawData[i++] ?? curX;
      const ny = drawData[i++] ?? curY;
      recordEdge(curX, curY, nx, ny);
      curX = nx;
      curY = ny;
    } else if (op === 2) {
      hasCurves = true;
      i += 4;
      curX = drawData[i++] ?? curX;
      curY = drawData[i++] ?? curY;
    } else if (op === 3) {
      hasCurves = true;
      i += 2;
      curX = drawData[i++] ?? curX;
      curY = drawData[i++] ?? curY;
    } else if (op === 4) {
      recordEdge(curX, curY, subStartX, subStartY);
      curX = subStartX;
      curY = subStartY;
    }
  }

  return { hRules, vRules, hasCurves };
}

function isCanvasRegionNonBlank(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  try {
    const imgData = ctx.getImageData(x, y, w, h).data;
    const step = Math.max(4, Math.floor((w * h) / 600) * 4);
    for (let idx = 0; idx < imgData.length; idx += step) {
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const a = imgData[idx + 3];
      if (a > 12 && (r < 246 || g < 246 || b < 246)) {
        return true;
      }
    }
  } catch {
    return true;
  }
  return false;
}

function mergeCollinearHorizontalRules(rules: PdfVectorRule[]): PdfVectorRule[] {
  const sorted = [...rules].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const out: PdfVectorRule[] = [];
  for (const r of sorted) {
    const hit = out.find(
      (o) => Math.abs(o.y - r.y) <= 2.4 && r.x1 <= o.x2 + 6 && r.x2 >= o.x1 - 6
    );
    if (hit) {
      hit.x1 = Math.min(hit.x1, r.x1);
      hit.x2 = Math.max(hit.x2, r.x2);
      hit.y = (hit.y + r.y) / 2;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

function mergeCollinearVerticalRules(rules: PdfVerticalRule[]): PdfVerticalRule[] {
  const sorted = [...rules].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const out: PdfVerticalRule[] = [];
  for (const r of sorted) {
    const hit = out.find(
      (o) => Math.abs(o.x - r.x) <= 2.4 && r.y1 <= o.y2 + 6 && r.y2 >= o.y1 - 6
    );
    if (hit) {
      hit.y1 = Math.min(hit.y1, r.y1);
      hit.y2 = Math.max(hit.y2, r.y2);
      hit.x = (hit.x + r.x) / 2;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

async function extractPageGraphics(
  page: pdfjsLib.PDFPageProxy,
  baseViewport: pdfjsLib.PageViewport,
  textBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }>
): Promise<{
  vectorRules: PdfVectorRule[];
  verticalRules: PdfVerticalRule[];
  images: ExtractedPdfImageGraphic[];
}> {
  const rawHRules: PdfVectorRule[] = [];
  const rawVRules: PdfVerticalRule[] = [];
  const rawRasters: PdfGraphicCandidate[] = [];
  const rawVectors: PdfGraphicCandidate[] = [];
  const pageW = baseViewport.width;
  const pageH = baseViewport.height;

  try {
    const opList = await page.getOperatorList();
    const OPS = pdfjsLib.OPS as Record<string, number>;
    let ctm: number[] = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];

    const paintOps = new Set([
      OPS.fill,
      OPS.eoFill,
      OPS.stroke,
      OPS.closeStroke,
      OPS.fillStroke,
      OPS.eoFillStroke,
      OPS.closeFillStroke,
      OPS.closeEOFillStroke,
    ]);

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = pdfjsLib.Util.transform(ctm, args as number[]);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([...ctm]);
        if (Array.isArray(args?.[0]) && args[0].length >= 6) {
          ctm = pdfjsLib.Util.transform(ctm, args[0] as number[]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.beginGroup) {
        stack.push([...ctm]);
        const grp = args?.[0] as { matrix?: number[] } | undefined;
        if (grp?.matrix && grp.matrix.length >= 6) {
          ctm = pdfjsLib.Util.transform(ctm, grp.matrix);
        }
      } else if (fn === OPS.endGroup) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintInlineImageXObject
      ) {
        const box = mapPdfRectToViewport(ctm, baseViewport, 0, 0, 1, 1);
        const w = box.x2 - box.x1;
        const h = box.y2 - box.y1;
        if (w >= 12 && h >= 12 && !(w > pageW * 0.91 && h > pageH * 0.91)) {
          rawRasters.push({ ...box, kind: 'raster', hasCurves: true, shapeCount: 1 });
        }
      } else if (
        (fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat) &&
        Array.isArray(args) &&
        args.length >= 5
      ) {
        const sx = Number(args[1]) || 1;
        const sy = Number(args[2]) || 1;
        const positions = (Array.isArray(args[3]) ? args[3] : args[4]) as number[] | undefined;
        if (Array.isArray(positions)) {
          for (let p = 0; p + 1 < positions.length; p += 2) {
            const subCtm = pdfjsLib.Util.transform(ctm, [sx, 0, 0, sy, positions[p], positions[p + 1]]);
            const box = mapPdfRectToViewport(subCtm, baseViewport, 0, 0, 1, 1);
            const w = box.x2 - box.x1;
            const h = box.y2 - box.y1;
            if (w >= 12 && h >= 12 && !(w > pageW * 0.91 && h > pageH * 0.91)) {
              rawRasters.push({ ...box, kind: 'raster', hasCurves: true, shapeCount: 1 });
            }
          }
        }
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        if (typeof args[0] === 'number') {
          const pathOp = args[0];
          const dataArr = args[1] as Array<ArrayLike<number>> | undefined;
          const minMax = args[2] as number[] | undefined;
          const drawData = dataArr?.[0];
          let pathHasCurves = false;

          if (drawData && drawData.length > 0) {
            const extracted = extractPathSegmentsFromDrawOps(drawData, ctm, baseViewport);
            rawHRules.push(...extracted.hRules);
            rawVRules.push(...extracted.vRules);
            pathHasCurves = extracted.hasCurves;
          }

          if (paintOps.has(pathOp) && Array.isArray(minMax) && minMax.length >= 4) {
            const box = mapPdfRectToViewport(ctm, baseViewport, minMax[0], minMax[1], minMax[2], minMax[3]);
            const w = box.x2 - box.x1;
            const h = box.y2 - box.y1;

            if (w >= 25 && h <= 3.5) {
              rawHRules.push({ x1: box.x1, x2: box.x2, y: (box.y1 + box.y2) / 2 });
            } else if (h >= 10 && w <= 3.5) {
              rawVRules.push({ x: (box.x1 + box.x2) / 2, y1: box.y1, y2: box.y2 });
            } else if (w >= 30 && h >= 8 && !pathHasCurves) {
              rawHRules.push(
                { x1: box.x1, x2: box.x2, y: box.y1 },
                { x1: box.x1, x2: box.x2, y: box.y2 }
              );
              rawVRules.push(
                { x: box.x1, y1: box.y1, y2: box.y2 },
                { x: box.x2, y1: box.y1, y2: box.y2 }
              );
            }

            const isBackground = w > pageW * 0.85 && h > pageH * 0.85;
            const isThinRule = w <= 3.5 || h <= 3.5;
            if (!isBackground && !isThinRule && w >= 4 && h >= 4 && w <= pageW * 0.72 && h <= pageH * 0.65) {
              rawVectors.push({
                ...box,
                kind: 'vector',
                hasCurves: pathHasCurves,
                shapeCount: 1,
              });
            }
          }
        } else if (Array.isArray(args[0])) {
          const ops = args[0] as number[];
          const coords = args[1] as number[];
          let ci = 0;
          let curX = 0;
          let curY = 0;
          let subStartX = 0;
          let subStartY = 0;

          const toVp = (px: number, py: number) => {
            const ux = ctm[0] * px + ctm[2] * py + ctm[4];
            const uy = ctm[1] * px + ctm[3] * py + ctm[5];
            const [vx, vy] = baseViewport.convertToViewportPoint(ux, uy);
            return { x: vx, y: vy };
          };

          const addLegacyEdge = (ax: number, ay: number, bx: number, by: number) => {
            const p1 = toVp(ax, ay);
            const p2 = toVp(bx, by);
            if (Math.abs(p1.y - p2.y) <= 2.2 && Math.abs(p2.x - p1.x) >= 20) {
              rawHRules.push({
                x1: Math.min(p1.x, p2.x),
                x2: Math.max(p1.x, p2.x),
                y: (p1.y + p2.y) / 2,
              });
            } else if (Math.abs(p1.x - p2.x) <= 2.2 && Math.abs(p2.y - p1.y) >= 8) {
              rawVRules.push({
                x: (p1.x + p2.x) / 2,
                y1: Math.min(p1.y, p2.y),
                y2: Math.max(p1.y, p2.y),
              });
            }
          };

          for (const op of ops) {
            if (op === OPS.moveTo) {
              curX = coords[ci++] ?? 0;
              curY = coords[ci++] ?? 0;
              subStartX = curX;
              subStartY = curY;
            } else if (op === OPS.lineTo) {
              const nx = coords[ci++] ?? curX;
              const ny = coords[ci++] ?? curY;
              addLegacyEdge(curX, curY, nx, ny);
              curX = nx;
              curY = ny;
            } else if (op === OPS.closePath) {
              addLegacyEdge(curX, curY, subStartX, subStartY);
              curX = subStartX;
              curY = subStartY;
            } else if (op === OPS.curveTo) {
              const pStart = toVp(curX, curY);
              const pC1 = toVp(coords[ci] ?? curX, coords[ci + 1] ?? curY);
              const pC2 = toVp(coords[ci + 2] ?? curX, coords[ci + 3] ?? curY);
              curX = coords[ci + 4] ?? curX;
              curY = coords[ci + 5] ?? curY;
              ci += 6;
              const pEnd = toVp(curX, curY);
              rawVectors.push({
                x1: Math.min(pStart.x, pC1.x, pC2.x, pEnd.x),
                y1: Math.min(pStart.y, pC1.y, pC2.y, pEnd.y),
                x2: Math.max(pStart.x, pC1.x, pC2.x, pEnd.x),
                y2: Math.max(pStart.y, pC1.y, pC2.y, pEnd.y),
                kind: 'vector',
                hasCurves: true,
                shapeCount: 1,
              });
            } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
              ci += 2;
              curX = coords[ci++] ?? curX;
              curY = coords[ci++] ?? curY;
            } else if (op === OPS.rectangle) {
              const rx = coords[ci++] ?? 0;
              const ry = coords[ci++] ?? 0;
              const rw = coords[ci++] ?? 0;
              const rh = coords[ci++] ?? 0;
              const p1 = toVp(rx, ry);
              const p2 = toVp(rx + rw, ry + rh);
              const x1 = Math.min(p1.x, p2.x);
              const y1 = Math.min(p1.y, p2.y);
              const x2 = Math.max(p1.x, p2.x);
              const y2 = Math.max(p1.y, p2.y);
              const w = x2 - x1;
              const h = y2 - y1;
              if (w >= 25 && h <= 3.5) {
                rawHRules.push({ x1, x2, y: (y1 + y2) / 2 });
              } else if (h >= 10 && w <= 3.5) {
                rawVRules.push({ x: (x1 + x2) / 2, y1, y2 });
              } else if (w >= 30 && h >= 8) {
                rawHRules.push({ x1, x2, y: y1 }, { x1, x2, y: y2 });
                rawVRules.push({ x: x1, y1, y2 }, { x: x2, y1, y2 });
              }
            }
          }
        }
      }
    }
  } catch {
    // Best effort graphic/rule extraction
  }

  const vectorRules = mergeCollinearHorizontalRules(rawHRules);
  const verticalRules = mergeCollinearVerticalRules(rawVRules);

  const countTextOverlaps = (box: { x1: number; y1: number; x2: number; y2: number }) => {
    let hits = 0;
    for (const tb of textBoxes) {
      const ox = Math.max(0, Math.min(box.x2, tb.x2) - Math.max(box.x1, tb.x1));
      const oy = Math.max(0, Math.min(box.y2, tb.y2) - Math.max(box.y1, tb.y1));
      if (ox > 3 && oy > 3) hits++;
    }
    return hits;
  };

  const mergeGroup = (items: PdfGraphicCandidate[], gapPt: number): PdfGraphicCandidate[] => {
    const merged: PdfGraphicCandidate[] = items.map((it) => ({ ...it }));
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < merged.length; i++) {
        for (let j = i + 1; j < merged.length; j++) {
          const a = merged[i];
          const b = merged[j];
          const closeX = a.x1 <= b.x2 + gapPt && a.x2 + gapPt >= b.x1;
          const closeY = a.y1 <= b.y2 + gapPt && a.y2 + gapPt >= b.y1;
          if (closeX && closeY) {
            a.x1 = Math.min(a.x1, b.x1);
            a.y1 = Math.min(a.y1, b.y1);
            a.x2 = Math.max(a.x2, b.x2);
            a.y2 = Math.max(a.y2, b.y2);
            a.hasCurves = a.hasCurves || b.hasCurves;
            a.shapeCount += b.shapeCount;
            if (b.kind === 'raster') a.kind = 'raster';
            merged.splice(j, 1);
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
    }
    return merged;
  };

  const mergedRasters = mergeGroup(rawRasters, 4).filter((b) => {
    const w = b.x2 - b.x1;
    const h = b.y2 - b.y1;
    if (w < 14 || h < 14) return false;
    const overlaps = countTextOverlaps(b);
    if (overlaps >= 4 && w > pageW * 0.45 && h > pageH * 0.25) return false;
    return true;
  });

  const mergedVectors = mergeGroup(rawVectors, 10).filter((b) => {
    const w = b.x2 - b.x1;
    const h = b.y2 - b.y1;
    if (w < 16 || h < 16 || w > pageW * 0.72 || h > pageH * 0.60) return false;
    if (!b.hasCurves && b.shapeCount < 3) return false;
    if (countTextOverlaps(b) >= 3) return false;
    return true;
  });

  const combinedBoxes = mergeGroup([...mergedRasters, ...mergedVectors], 6)
    .map((b) => ({
      x1: Math.max(0, b.x1 - 2),
      y1: Math.max(0, b.y1 - 2),
      x2: Math.min(pageW, b.x2 + 2),
      y2: Math.min(pageH, b.y2 + 2),
    }))
    .filter((b) => b.x2 - b.x1 >= 14 && b.y2 - b.y1 >= 14)
    .slice(0, 14);

  const images: ExtractedPdfImageGraphic[] = [];
  if (combinedBoxes.length > 0) {
    try {
      const renderScale = 2;
      const hiViewport = page.getViewport({ scale: renderScale });
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = Math.max(1, Math.round(hiViewport.width));
      fullCanvas.height = Math.max(1, Math.round(hiViewport.height));
      const fullCtx = fullCanvas.getContext('2d');
      if (fullCtx) {
        fullCtx.fillStyle = '#ffffff';
        fullCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
        await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport: hiViewport }).promise;

        for (const box of combinedBoxes) {
          const sx = Math.max(0, Math.floor(box.x1 * renderScale));
          const sy = Math.max(0, Math.floor(box.y1 * renderScale));
          const sw = Math.min(fullCanvas.width - sx, Math.max(1, Math.round((box.x2 - box.x1) * renderScale)));
          const sh = Math.min(fullCanvas.height - sy, Math.max(1, Math.round((box.y2 - box.y1) * renderScale)));
          if (sw < 16 || sh < 16) continue;
          if (!isCanvasRegionNonBlank(fullCtx, sx, sy, sw, sh)) continue;

          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = sw;
          cropCanvas.height = sh;
          const cropCtx = cropCanvas.getContext('2d');
          if (!cropCtx) continue;
          cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

          const blob = await new Promise<Blob | null>((resolve) =>
            cropCanvas.toBlob((b) => resolve(b), 'image/png')
          );
          if (!blob) continue;

          const bytes = new Uint8Array(await blob.arrayBuffer());
          const dataUrl = cropCanvas.toDataURL('image/png');
          const widthPt = box.x2 - box.x1;
          const heightPt = box.y2 - box.y1;
          const centerX = (box.x1 + box.x2) / 2;

          let align: DocTextAlign = 'left';
          if (Math.abs(centerX - pageW / 2) <= Math.max(26, pageW * 0.08) && widthPt < pageW * 0.85) {
            align = 'center';
          } else if (box.x1 > pageW * 0.48 && Math.abs(centerX - pageW / 2) > 22) {
            align = 'right';
          }

          images.push({
            yTop: box.y1,
            yBot: box.y2,
            x1: box.x1,
            x2: box.x2,
            widthPt,
            heightPt,
            align,
            dataUrl,
            bytes,
          });
        }
      }
    } catch {
      // Best-effort canvas image cropping
    }
  }

  return { vectorRules, verticalRules, images };
}

async function cropRegionsAtHighDpi(
  page: pdfjsLib.PDFPageProxy,
  regions: Array<{ x1: number; y1: number; x2: number; y2: number; align: DocTextAlign }>
): Promise<Array<{ yTop: number; widthPt: number; heightPt: number; align: DocTextAlign; dataUrl: string; bytes: Uint8Array }>> {
  const out: Array<{ yTop: number; widthPt: number; heightPt: number; align: DocTextAlign; dataUrl: string; bytes: Uint8Array }> = [];
  if (regions.length === 0) return out;
  try {
    const scale = 3;
    const viewport = page.getViewport({ scale });
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.round(viewport.width));
    fullCanvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = fullCanvas.getContext('2d');
    if (!ctx) return out;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
    await page.render({ canvas: fullCanvas, canvasContext: ctx, viewport }).promise;

    for (const reg of regions) {
      const sx = Math.max(0, Math.floor(reg.x1 * scale));
      const sy = Math.max(0, Math.floor(reg.y1 * scale));
      const sw = Math.min(fullCanvas.width - sx, Math.max(4, Math.round((reg.x2 - reg.x1) * scale)));
      const sh = Math.min(fullCanvas.height - sy, Math.max(4, Math.round((reg.y2 - reg.y1) * scale)));
      if (!isCanvasRegionNonBlank(ctx, sx, sy, sw, sh)) continue;

      const crop = document.createElement('canvas');
      crop.width = sw;
      crop.height = sh;
      const cctx = crop.getContext('2d');
      if (!cctx) continue;
      cctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

      const blob = await new Promise<Blob | null>((resolve) => crop.toBlob((b) => resolve(b), 'image/png'));
      if (!blob) continue;
      out.push({
        yTop: reg.y1,
        widthPt: reg.x2 - reg.x1,
        heightPt: reg.y2 - reg.y1,
        align: reg.align,
        dataUrl: crop.toDataURL('image/png'),
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    }
  } catch {
    // Best-effort high-DPI crop
  }
  return out;
}

function attachAndOrderSpans(spans: RawSpan[]): Array<{ span: RawSpan; isRtlSubRun: boolean; gap: number }> {
  if (spans.length === 0) return [];

  const baseSpans: RawSpan[] = [];
  const markSpans: RawSpan[] = [];
  for (const s of spans) {
    if (ARABIC_COMBINING_ONLY_RE.test(s.str.trim())) {
      markSpans.push(s);
    } else {
      baseSpans.push({ ...s });
    }
  }

  if (baseSpans.length === 0) {
    return markSpans.map((m) => ({ span: m, isRtlSubRun: true, gap: 0 }));
  }

  for (const m of markSpans) {
    const mMid = (m.x + m.xEnd) / 2;
    let bestTarget = baseSpans[0];
    let bestDist = Infinity;
    for (const b of baseSpans) {
      const dist = mMid >= b.x - 2 && mMid <= b.xEnd + 2 ? 0 : Math.min(Math.abs(mMid - b.x), Math.abs(mMid - b.xEnd));
      if (dist < bestDist) {
        bestDist = dist;
        bestTarget = b;
      }
    }
    if (bestDist <= 12) {
      bestTarget.str += m.str;
    } else {
      baseSpans.push(m);
    }
  }

  const combinedText = baseSpans.map((s) => s.str).join(' ');
  const lineIsRtl = isPredominantlyRtl(combinedText);

  if (lineIsRtl) {
    const ltrFirst = [...baseSpans].sort((a, b) => a.x - b.x);
    const visualUnits: Array<{ spans: RawSpan[]; x1: number; x2: number; isLtr: boolean }> = [];

    for (const sp of ltrFirst) {
      const isPureLtr = LATIN_OR_DIGIT_RE.test(sp.str) && !hasArabicText(sp.str);
      const last = visualUnits[visualUnits.length - 1];
      if (
        isPureLtr &&
        last &&
        last.isLtr &&
        sp.x - last.x2 <= Math.max(8, sp.fontSize * 0.75)
      ) {
        last.spans.push(sp);
        last.x2 = Math.max(last.x2, sp.xEnd);
      } else {
        visualUnits.push({
          spans: [sp],
          x1: sp.x,
          x2: sp.xEnd,
          isLtr: isPureLtr,
        });
      }
    }

    visualUnits.sort((a, b) => b.x2 - a.x2);

    const ordered: Array<{ span: RawSpan; isRtlSubRun: boolean; gap: number }> = [];
    for (let uIdx = 0; uIdx < visualUnits.length; uIdx++) {
      const unit = visualUnits[uIdx];
      const prevUnit = uIdx > 0 ? visualUnits[uIdx - 1] : null;
      const unitGap = prevUnit ? prevUnit.x1 - unit.x2 : 0;

      for (let sIdx = 0; sIdx < unit.spans.length; sIdx++) {
        const sp = unit.spans[sIdx];
        const gap =
          sIdx === 0
            ? unitGap
            : sp.x - unit.spans[sIdx - 1].xEnd;
        ordered.push({ span: sp, isRtlSubRun: !unit.isLtr, gap });
      }
    }
    return ordered;
  }

  const ltr = [...baseSpans].sort((a, b) => a.x - b.x);
  const grouped: Array<{ spans: RawSpan[]; isArabic: boolean }> = [];
  for (const sp of ltr) {
    const isAr = hasArabicText(sp.str);
    const last = grouped[grouped.length - 1];
    if (last && last.isArabic === isAr) {
      last.spans.push(sp);
    } else {
      grouped.push({ spans: [sp], isArabic: isAr });
    }
  }

  const ordered: Array<{ span: RawSpan; isRtlSubRun: boolean; gap: number }> = [];
  for (let gIdx = 0; gIdx < grouped.length; gIdx++) {
    const grp = grouped[gIdx];
    const items = grp.isArabic ? [...grp.spans].sort((a, b) => b.xEnd - a.xEnd) : grp.spans;
    const prevGrp = gIdx > 0 ? grouped[gIdx - 1] : null;

    for (let sIdx = 0; sIdx < items.length; sIdx++) {
      const sp = items[sIdx];
      let gap = 0;
      if (sIdx > 0) {
        const prevSp = items[sIdx - 1];
        gap = grp.isArabic ? prevSp.x - sp.xEnd : sp.x - prevSp.xEnd;
      } else if (prevGrp) {
        const prevGroupMaxX = Math.max(...prevGrp.spans.map((s) => s.xEnd));
        gap = sp.x - prevGroupMaxX;
      }
      ordered.push({ span: sp, isRtlSubRun: grp.isArabic, gap });
    }
  }
  return ordered;
}

function spansToInlineRuns(spans: RawSpan[]): DocInlineRun[] {
  const ordered = attachAndOrderSpans(spans);
  const runs: DocInlineRun[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const { span: s, gap } = ordered[i];
    const prev = i > 0 ? ordered[i - 1].span : null;
    let prefix = '';
    if (prev) {
      const threshold = hasArabicText(s.str) || hasArabicText(prev.str)
        ? Math.max(2.0, s.fontSize * 0.18)
        : Math.max(1.8, s.fontSize * 0.16);
      if (gap > threshold && !prev.str.endsWith(' ') && !s.str.startsWith(' ')) {
        prefix = ' ';
      }
    }
    const text = prefix + s.str;
    const prevRun = runs[runs.length - 1];
    if (
      prevRun &&
      prevRun.bold === s.bold &&
      prevRun.italic === s.italic &&
      prevRun.fontFamily === s.fontFamily &&
      Math.abs((prevRun.fontSizePt || s.fontSize) - s.fontSize) <= 0.6
    ) {
      prevRun.text += text;
    } else {
      runs.push({
        text,
        bold: s.bold,
        italic: s.italic,
        fontFamily: s.fontFamily,
        fontSizePt: Math.round(s.fontSize * 2) / 2,
      });
    }
  }

  return runs;
}

function splitLineIntoSegments(line: VisualLine): Array<{
  minX: number;
  maxX: number;
  spans: RawSpan[];
  text: string;
}> {
  const sorted = [...line.spans].sort((a, b) => a.x - b.x);
  const rawSegments: Array<{ minX: number; maxX: number; spans: RawSpan[] }> = [];

  for (const s of sorted) {
    const last = rawSegments[rawSegments.length - 1];
    const gap = last ? s.x - last.maxX : 0;
    const colGapThreshold = Math.max(18, line.fontSize * 1.9);
    if (!last || gap > colGapThreshold) {
      rawSegments.push({
        minX: s.x,
        maxX: s.xEnd,
        spans: [s],
      });
    } else {
      last.spans.push(s);
      last.maxX = Math.max(last.maxX, s.xEnd);
    }
  }

  return rawSegments
    .map((seg) => ({
      ...seg,
      text: spansToInlineRuns(seg.spans).map((r) => r.text).join('').trim(),
    }))
    .filter((seg) => seg.text.length > 0);
}

function inferLineAlignment(
  minX: number,
  maxX: number,
  pageWidthPt: number,
  leftMarginEst: number,
  rightMarginEst: number,
  isRtlLine = false
): DocTextAlign {
  const lineCenter = (minX + maxX) / 2;
  const pageCenter = pageWidthPt / 2;
  const spanWidth = maxX - minX;
  const centerTol = Math.max(24, pageWidthPt * 0.042);

  if (
    spanWidth < pageWidthPt * 0.8 &&
    Math.abs(lineCenter - pageCenter) <= centerTol &&
    minX > leftMarginEst + 12
  ) {
    return 'center';
  }

  if (isRtlLine) {
    if (spanWidth < pageWidthPt * 0.45 && minX <= leftMarginEst + 20 && maxX < pageCenter) {
      return 'left';
    }
    return 'right';
  }

  if (minX > pageWidthPt * 0.44 && Math.abs(lineCenter - pageCenter) > centerTol) {
    return 'right';
  }
  if (
    spanWidth < pageWidthPt * 0.72 &&
    Math.abs(rightMarginEst - maxX) < 18 &&
    minX > leftMarginEst + Math.max(45, pageWidthPt * 0.08)
  ) {
    return 'right';
  }
  return 'left';
}

function extractGridTables(
  spans: RawSpan[],
  hRules: PdfVectorRule[],
  vRules: PdfVerticalRule[]
): {
  gridTables: Array<{ yTop: number; yBot: number; block: ExtractedPdfParagraph }>;
  consumedSpanIds: Set<number>;
  corruptCellCrops: Array<{
    tableIdx: number;
    rowIdx: number;
    colIdx: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }>;
} {
  const consumedSpanIds = new Set<number>();
  const gridTables: Array<{ yTop: number; yBot: number; block: ExtractedPdfParagraph }> = [];
  const corruptCellCrops: Array<{
    tableIdx: number;
    rowIdx: number;
    colIdx: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }> = [];
  if (vRules.length < 3 || hRules.length < 2 || spans.length === 0) {
    return { gridTables, consumedSpanIds, corruptCellCrops };
  }

  // Cluster vertical rules that share overlapping Y ranges (different tables on the same page stay separate)
  const vClusters: Array<{ vList: PdfVerticalRule[]; y1: number; y2: number }> = [];
  for (const vr of [...vRules].sort((a, b) => a.y1 - b.y1)) {
    const hit = vClusters.find((c) => vr.y1 <= c.y2 + 6 && vr.y2 >= c.y1 - 6);
    if (hit) {
      hit.vList.push(vr);
      hit.y1 = Math.min(hit.y1, vr.y1);
      hit.y2 = Math.max(hit.y2, vr.y2);
    } else {
      vClusters.push({ vList: [vr], y1: vr.y1, y2: vr.y2 });
    }
  }

  for (const cluster of vClusters) {
    // Deduplicate column X coordinates
    const sortedXs = cluster.vList.map((v) => v.x).sort((a, b) => a - b);
    const colXs: number[] = [];
    for (const x of sortedXs) {
      if (colXs.length === 0 || x - colXs[colXs.length - 1] > 4.5) {
        colXs.push(x);
      }
    }
    if (colXs.length < 3) continue; // Need at least 2 columns (3 vertical lines)

    const xMin = colXs[0];
    const xMax = colXs[colXs.length - 1];
    const tableW = xMax - xMin;
    if (tableW < 80 || cluster.y2 - cluster.y1 < 16) continue;

    // Find horizontal lines inside this table region spanning at least 20% of table width
    const matchingHs = hRules.filter(
      (h) =>
        h.y >= cluster.y1 - 5 &&
        h.y <= cluster.y2 + 5 &&
        Math.min(h.x2, xMax) - Math.max(h.x1, xMin) >= tableW * 0.2
    );
    const rawYs = [cluster.y1, cluster.y2, ...matchingHs.map((h) => h.y)].sort((a, b) => a - b);
    const rowYs: number[] = [];
    for (const y of rawYs) {
      if (rowYs.length === 0 || y - rowYs[rowYs.length - 1] > 5) {
        rowYs.push(y);
      }
    }
    if (rowYs.length < 2) continue;

    const tableTop = rowYs[0];
    const tableBot = rowYs[rowYs.length - 1];

    // Collect spans inside this grid table
    const tableSpans = spans.filter((sp) => {
      const midX = (sp.x + sp.xEnd) / 2;
      const midY = sp.y - sp.fontSize * 0.3;
      return midX >= xMin - 3 && midX <= xMax + 3 && midY >= tableTop - 3 && midY <= tableBot + 3;
    });
    if (tableSpans.length === 0) continue;

    const numCols = colXs.length - 1;
    const numRows = rowYs.length - 1;
    const colWidthsPct = Array.from({ length: numCols }, (_, c) =>
      Math.max(3, ((colXs[c + 1] - colXs[c]) / tableW) * 100)
    );

    // Check whether row 0 looks like a table header vs continuation data row
    const row0Spans = tableSpans.filter((sp) => sp.y - sp.fontSize * 0.3 <= rowYs[1] + 2);
    const col0Row0Text = row0Spans
      .filter((sp) => (sp.x + sp.xEnd) / 2 <= colXs[1] + 2)
      .map((s) => s.str)
      .join('')
      .trim();
    const row0HasHeaderStyle =
      row0Spans.some((s) => s.bold) || !/^\d+[.)]?$/.test(col0Row0Text);

    const tableRows: DocTableCellData[][] = [];
    let maxFontSize = 10;

    for (let r = 0; r < numRows; r++) {
      const rTop = rowYs[r];
      const rBot = rowYs[r + 1];
      const isHeaderRow = r === 0 && row0HasHeaderStyle;
      const rowCells: DocTableCellData[] = [];

      for (let c = 0; c < numCols; c++) {
        const cLeft = colXs[c];
        const cRight = colXs[c + 1];
        const cellSpans = tableSpans.filter((sp) => {
          const midX = (sp.x + sp.xEnd) / 2;
          const midY = sp.y - sp.fontSize * 0.3;
          return midX >= cLeft - 1.5 && midX <= cRight + 1.5 && midY >= rTop - 1.5 && midY <= rBot + 1.5;
        });

        if (cellSpans.length === 0) {
          rowCells.push({ text: '', runs: [], linesRuns: [], isHeader: isHeaderRow, align: 'left' });
          continue;
        }

        for (const sp of cellSpans) {
          consumedSpanIds.add(sp.id);
          maxFontSize = Math.max(maxFontSize, sp.fontSize);
        }

        // Group cell spans into visual sub-lines inside this cell
        const sortedCell = [...cellSpans].sort((a, b) => a.y - b.y || a.x - b.x);
        const subLines: RawSpan[][] = [];
        for (const sp of sortedCell) {
          const prevLine = subLines[subLines.length - 1];
          if (prevLine && Math.abs(prevLine[0].y - sp.y) <= Math.max(3.6, sp.fontSize * 0.42)) {
            prevLine.push(sp);
          } else {
            subLines.push([sp]);
          }
        }

        const linesRuns = subLines.map((sl) => spansToInlineRuns(sl));
        const cellText = linesRuns
          .map((lr) => lr.map((run) => run.text).join('').trim())
          .filter(Boolean)
          .join('\n');
        const flatRuns: DocInlineRun[] = [];
        linesRuns.forEach((lr, lIdx) => {
          if (lIdx > 0) flatRuns.push({ text: '\n' });
          flatRuns.push(...lr);
        });

        const cellMinX = Math.min(...cellSpans.map((s) => s.x));
        const cellMaxX = Math.max(...cellSpans.map((s) => s.xEnd));
        const colWidth = cRight - cLeft;
        const leftGap = cellMinX - cLeft;
        const rightGap = cRight - cellMaxX;
        const cellIsRtl = isPredominantlyRtl(cellText);

        let cellAlign: DocTextAlign = 'left';
        if (cellIsRtl) {
          cellAlign = 'right';
        } else if (isHeaderRow) {
          cellAlign = 'center';
        } else if (
          leftGap > 4 &&
          rightGap > 4 &&
          Math.abs(leftGap - rightGap) <= Math.max(8, colWidth * 0.16)
        ) {
          cellAlign = 'center';
        } else if (rightGap <= 10 && leftGap > rightGap + 14) {
          cellAlign = 'right';
        }

        const cellHasCorrupt = cellSpans.some((s) => s.corrupt);
        if (cellHasCorrupt) {
          const minY = Math.min(...cellSpans.map((s) => s.y - s.fontSize * 1.0));
          const maxY = Math.max(...cellSpans.map((s) => s.y + s.fontSize * 0.35));
          corruptCellCrops.push({
            tableIdx: gridTables.length,
            rowIdx: tableRows.length,
            colIdx: c,
            x1: Math.max(cLeft + 2, cellMinX - 2),
            y1: Math.max(rTop + 1.5, minY - 1.5),
            x2: Math.min(cRight - 2, cellMaxX + 2),
            y2: Math.min(rBot - 1.5, maxY + 1.5),
          });
        }

        rowCells.push({
          text: cellHasCorrupt ? '[Teks Arab]' : cellText,
          runs: flatRuns,
          linesRuns,
          isHeader: isHeaderRow,
          align: cellAlign,
          isRtl: cellIsRtl,
        });
      }

      // Skip totally empty structural phantom rows if any
      if (rowCells.some((cell) => cell.text.length > 0)) {
        tableRows.push(rowCells);
      }
    }

    if (tableRows.length > 0) {
      gridTables.push({
        yTop: tableTop,
        yBot: tableBot,
        block: {
          text: tableRows.map((row) => row.map((c) => c.text.replace(/\n/g, ' ')).join(' | ')).join('\n'),
          isHeading: false,
          fontSizePt: Math.round(maxFontSize),
          kind: 'table',
          tableRows,
          tableHasBorders: true,
          colWidthsPct,
        },
      });
    }
  }

  return { gridTables, consumedSpanIds, corruptCellCrops };
}

function buildBorderlessColumnAnchors(
  rowGroup: Array<{ segments: Array<{ minX: number; maxX: number; spans: RawSpan[]; text: string }> }>
): Array<{ minX: number; maxX: number }> {
  // Seed columns from the row with the largest number of segments to avoid centered headers splitting data columns
  const sortedRows = [...rowGroup].sort((a, b) => b.segments.length - a.segments.length);
  const cols: Array<{ minX: number; maxX: number }> = [];

  for (const row of sortedRows) {
    for (const seg of row.segments) {
      // Find column whose interval overlaps [seg.minX - 6, seg.maxX + 6]
      let bestIdx = -1;
      let bestScore = Infinity;

      for (let i = 0; i < cols.length; i++) {
        const col = cols[i];
        const overlaps = seg.minX <= col.maxX + 8 && seg.maxX >= col.minX - 8;
        if (overlaps) {
          const dist = Math.abs(seg.minX - col.minX);
          if (dist < bestScore) {
            bestScore = dist;
            bestIdx = i;
          }
        }
      }

      if (bestIdx >= 0) {
        cols[bestIdx].minX = Math.min(cols[bestIdx].minX, seg.minX);
        cols[bestIdx].maxX = Math.max(cols[bestIdx].maxX, seg.maxX);
      } else {
        cols.push({ minX: seg.minX, maxX: seg.maxX });
        cols.sort((a, b) => a.minX - b.minX);
      }
    }
  }

  return cols;
}

async function extractPageBlocks(
  page: pdfjsLib.PDFPageProxy,
  baseViewport: pdfjsLib.PageViewport
): Promise<ExtractedPdfParagraph[]> {
  const pageWidthPt = baseViewport.width;
  const textContent = await page.getTextContent();
  const styles = textContent.styles as Record<string, { fontFamily?: string }> | undefined;
  const spans: RawSpan[] = [];
  const textBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  let nextSpanId = 1;

  for (const raw of textContent.items) {
    if (!('str' in raw)) continue;
    const { text: cleaned, corrupt } = cleanAndDetectArabicSpan(raw.str);
    if (!cleaned || !cleaned.trim()) continue;
    const transform = raw.transform as number[];
    const tx = transform[4] ?? 0;
    const ty = transform[5] ?? 0;
    const fontSize = Math.max(6, Math.hypot(transform[2] ?? 0, transform[3] ?? 0) || raw.height || 10);
    const w = raw.width && raw.width > 0 ? raw.width : cleaned.length * fontSize * 0.5;
    const textAngle = Math.atan2(transform[1] ?? 0, transform[0] ?? 1);
    const endX = tx + w * Math.cos(textAngle);
    const endY = ty + w * Math.sin(textAngle);

    const [vx1, vy1] = baseViewport.convertToViewportPoint(tx, ty);
    const [vx2, vy2] = baseViewport.convertToViewportPoint(endX, endY);
    const x = Math.min(vx1, vx2);
    const xEnd = Math.max(vx1, vx2, x + Math.max(1, fontSize * 0.15));
    const y = (vy1 + vy2) / 2;
    const meta = detectPdfFontMeta(page, raw.fontName, styles);

    spans.push({
      id: nextSpanId++,
      str: cleaned,
      corrupt,
      x,
      xEnd,
      y,
      fontSize,
      fontFamily: meta.fontFamily,
      bold: meta.bold,
      italic: meta.italic,
    });
    textBoxes.push({ x1: x, y1: y - fontSize * 0.85, x2: xEnd, y2: y + fontSize * 0.25 });
  }

  const { vectorRules, verticalRules, images } = await extractPageGraphics(page, baseViewport, textBoxes);

  // 1. Extract exact vector-bordered grid tables BEFORE paragraph/segment heuristics
  const { gridTables, consumedSpanIds, corruptCellCrops } = extractGridTables(
    spans,
    vectorRules,
    verticalRules
  );
  const remainingSpans = spans.filter((sp) => !consumedSpanIds.has(sp.id));

  // Filter out vector rules already inside grid tables
  const nonTableRules = vectorRules.filter(
    (r) => !gridTables.some((gt) => r.y >= gt.yTop - 5 && r.y <= gt.yBot + 5)
  );

  // 2. Group remaining non-grid spans into visual baseline lines
  remainingSpans.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.8) return a.y - b.y;
    return a.x - b.x;
  });

  const lines: VisualLine[] = [];
  for (const sp of remainingSpans) {
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(prev.y - sp.y) <= Math.max(3.8, sp.fontSize * 0.42)) {
      prev.spans.push(sp);
      prev.minX = Math.min(prev.minX, sp.x);
      prev.maxX = Math.max(prev.maxX, sp.xEnd);
      prev.fontSize = Math.max(prev.fontSize, sp.fontSize);
      prev.hasCorrupt = prev.hasCorrupt || sp.corrupt;
    } else {
      lines.push({
        y: sp.y,
        minX: sp.x,
        maxX: sp.xEnd,
        fontSize: sp.fontSize,
        spans: [sp],
        text: '',
        isRtl: false,
        hasCorrupt: sp.corrupt,
      });
    }
  }

  for (const line of lines) {
    line.text = spansToInlineRuns(line.spans).map((r) => r.text).join('').trim();
    line.isRtl = isPredominantlyRtl(line.text);
  }

  // 3. Separate corrupted-encoding Arabic lines (missing ToUnicode/PUA/?) to crop crisply at 3x DPI instead of outputting '?' or '□'
  const corruptRegions: Array<{ x1: number; y1: number; x2: number; y2: number; align: DocTextAlign }> = [];
  const cleanLines: VisualLine[] = [];
  let pendingCorrupt: VisualLine[] = [];

  const flushCorrupt = () => {
    if (pendingCorrupt.length === 0) return;
    const x1 = Math.max(0, Math.min(...pendingCorrupt.map((l) => l.minX)) - 4);
    const x2 = Math.min(pageWidthPt, Math.max(...pendingCorrupt.map((l) => l.maxX)) + 4);
    const y1 = Math.max(0, Math.min(...pendingCorrupt.map((l) => l.y - l.fontSize * 1.05)) - 3);
    const y2 = Math.min(baseViewport.height, Math.max(...pendingCorrupt.map((l) => l.y + l.fontSize * 0.35)) + 3);
    const center = (x1 + x2) / 2;
    let align: DocTextAlign = 'right';
    if (Math.abs(center - pageWidthPt / 2) <= Math.max(26, pageWidthPt * 0.08)) {
      align = 'center';
    } else if (x2 < pageWidthPt * 0.52) {
      align = 'left';
    }
    corruptRegions.push({ x1, y1, x2, y2, align });
    pendingCorrupt = [];
  };

  for (const line of lines) {
    if (line.hasCorrupt) {
      const prevC = pendingCorrupt[pendingCorrupt.length - 1];
      if (
        prevC &&
        (line.y - prevC.y > Math.max(24, line.fontSize * 2.4) || pendingCorrupt.length >= 8)
      ) {
        flushCorrupt();
      }
      pendingCorrupt.push(line);
    } else {
      flushCorrupt();
      cleanLines.push(line);
    }
  }
  flushCorrupt();

  const combinedRegions = [
    ...corruptRegions,
    ...corruptCellCrops.map((cc) => ({
      x1: cc.x1,
      y1: cc.y1,
      x2: cc.x2,
      y2: cc.y2,
      align: 'right' as DocTextAlign,
    })),
  ];
  const allCorruptCrops = await cropRegionsAtHighDpi(page, combinedRegions);
  const corruptCroppedImages = allCorruptCrops.slice(0, corruptRegions.length);
  const cellCrops = allCorruptCrops.slice(corruptRegions.length);
  corruptCellCrops.forEach((cc, cIdx) => {
    const cropped = cellCrops[cIdx];
    const targetCell = gridTables[cc.tableIdx]?.block.tableRows?.[cc.rowIdx]?.[cc.colIdx];
    if (cropped && targetCell) {
      targetCell.imageDataUrl = cropped.dataUrl;
      targetCell.imageBytes = cropped.bytes;
      targetCell.imageWidthPt = cropped.widthPt;
      targetCell.imageHeightPt = cropped.heightPt;
    }
  });

  const leftMarginEst = cleanLines.length > 0 ? Math.min(...cleanLines.map((l) => l.minX)) : 48;
  const rightMarginEst = cleanLines.length > 0 ? Math.max(...cleanLines.map((l) => l.maxX)) : pageWidthPt - 48;
  const sizes = cleanLines.map((l) => l.fontSize).sort((a, b) => a - b);
  const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] || 11 : 11;

  const lineSegments = cleanLines.map((line) => ({
    line,
    segments: splitLineIntoSegments(line),
  }));

  const isHorizontalRuleOverlap = (yTop: number, yBottom: number): PdfVectorRule | undefined => {
    return nonTableRules.find((r) => r.y >= yTop - 4 && r.y <= yBottom + 10);
  };

  interface PositionedItem {
    yTop: number;
    yBot: number;
    minX: number;
    maxX: number;
    block: ExtractedPdfParagraph;
  }

  const positionedBlocks: PositionedItem[] = [];
  let idx = 0;

  while (idx < lineSegments.length) {
    const current = lineSegments[idx];
    const segs = current.segments;

    // Borderless multi-column block or dual signature layout
    if (segs.length >= 2) {
      let endIdx = idx;
      while (endIdx + 1 < lineSegments.length) {
        const nextRow = lineSegments[endIdx + 1];
        const yGap = nextRow.line.y - lineSegments[endIdx].line.y;
        const maxAllowedGap = Math.max(24, lineSegments[endIdx].line.fontSize * 3.8);
        if (nextRow.segments.length >= 2 && yGap <= maxAllowedGap) {
          endIdx++;
        } else {
          break;
        }
      }

      const rowGroup = lineSegments.slice(idx, endIdx + 1);
      const colIntervals = buildBorderlessColumnAnchors(rowGroup);
      const colCount = Math.max(2, colIntervals.length);
      const groupTopY = rowGroup[0].line.y;
      const groupBotY = rowGroup[rowGroup.length - 1].line.y;
      const hasTableRuleLines = nonTableRules.some(
        (r) => r.y >= groupTopY - 14 && r.y <= groupBotY + 14 && r.x2 - r.x1 > 80
      );

      const joinedGroupText = rowGroup.map((r) => r.line.text).join(' ').toLowerCase();
      const looksLikeDualSignature =
        !hasTableRuleLines &&
        colCount === 2 &&
        (rowGroup.length <= 5 ||
          /(mengetahui|hormat\s+kami|ttd|tanda\s+tangan|ketua|sekretaris|direktur|nip\.?|pimpinan)/.test(
            joinedGroupText
          ));

      const tableRows: DocTableCellData[][] = rowGroup.map((r, rIdx) => {
        const rowCells: DocTableCellData[] = Array.from({ length: colCount }, () => ({
          text: '',
          runs: [],
          isHeader: !looksLikeDualSignature && rIdx === 0,
          align: 'left' as DocTextAlign,
        }));

        for (const seg of r.segments) {
          let bestCol = 0;
          let bestScore = Infinity;
          for (let c = 0; c < colIntervals.length; c++) {
            const iv = colIntervals[c];
            const overlaps = seg.minX <= iv.maxX + 8 && seg.maxX >= iv.minX - 8;
            const segMid = (seg.minX + seg.maxX) / 2;
            const ivMid = (iv.minX + iv.maxX) / 2;
            const score = overlaps ? Math.abs(segMid - ivMid) * 0.25 : Math.abs(segMid - ivMid) + 1000;
            if (score < bestScore) {
              bestScore = score;
              bestCol = c;
            }
          }
          const cellRuns = spansToInlineRuns(seg.spans);
          const cellText = cellRuns.map((cr) => cr.text).join('').trim();
          const cellIsRtl = isPredominantlyRtl(cellText);
          const cellAlign: DocTextAlign = cellIsRtl
            ? 'right'
            : looksLikeDualSignature
            ? bestCol === 1
              ? 'center'
              : 'left'
            : /^\s*[\d.,Rp%\-+]+\s*$/.test(cellText)
            ? 'right'
            : 'left';

          if (rowCells[bestCol].text) {
            rowCells[bestCol].text += ` ${cellText}`;
            rowCells[bestCol].runs = [...(rowCells[bestCol].runs || []), { text: ' ' }, ...cellRuns];
            rowCells[bestCol].isRtl = rowCells[bestCol].isRtl || cellIsRtl;
          } else {
            rowCells[bestCol] = {
              text: cellText,
              runs: cellRuns,
              isHeader: !looksLikeDualSignature && rIdx === 0,
              align: cellAlign,
              isRtl: cellIsRtl,
            };
          }
        }
        return rowCells;
      });

      const totalIntervalSpan = Math.max(
        120,
        colIntervals[colIntervals.length - 1].maxX - colIntervals[0].minX
      );
      const colWidthsPct = colIntervals.map((iv, cIdx) => {
        const nextStart =
          cIdx + 1 < colIntervals.length ? colIntervals[cIdx + 1].minX : iv.maxX + 12;
        return Math.max(8, ((nextStart - iv.minX) / totalIntervalSpan) * 100);
      });

      positionedBlocks.push({
        yTop: groupTopY - rowGroup[0].line.fontSize,
        yBot: groupBotY,
        minX: Math.min(...rowGroup.map((r) => r.line.minX)),
        maxX: Math.max(...rowGroup.map((r) => r.line.maxX)),
        block: {
          text: rowGroup.map((r) => r.line.text).join(' | '),
          isHeading: false,
          fontSizePt: Math.round(rowGroup[0].line.fontSize),
          kind: 'table',
          tableRows,
          tableHasBorders: !looksLikeDualSignature,
          colWidthsPct,
        },
      });

      idx = endIdx + 1;
      continue;
    }

    // Single-column line
    const line = current.line;
    const text = line.text.trim();
    const isLineRtl = line.isRtl;
    const align = inferLineAlignment(
      line.minX,
      line.maxX,
      pageWidthPt,
      leftMarginEst,
      rightMarginEst,
      isLineRtl
    );
    const runs = spansToInlineRuns(line.spans);
    const lineTopY = line.y - line.fontSize;

    if (/^[_─━\-]{4,}$/.test(text)) {
      positionedBlocks.push({
        yTop: lineTopY,
        yBot: line.y,
        minX: line.minX,
        maxX: line.maxX,
        block: {
          text,
          isHeading: false,
          fontSizePt: Math.round(line.fontSize),
          align,
          kind: 'hr',
          hrAlign: align,
          hrWidthPct: Math.min(48, Math.max(22, text.length * 2.2)),
        },
      });
      idx++;
      continue;
    }

    const listMatch = text.match(/^(\d+[.)]|[a-zA-Z][.)]|[(]?\d+[)]|[(]?[a-zA-Z][)]|[•\-–—*])\s+(.*)$/);
    if (listMatch) {
      const marker = listMatch[1];
      positionedBlocks.push({
        yTop: lineTopY,
        yBot: line.y,
        minX: line.minX,
        maxX: line.maxX,
        block: {
          text,
          isHeading: false,
          fontSizePt: Math.round(line.fontSize),
          align: isLineRtl ? 'right' : 'left',
          kind: 'list',
          marker,
          runs,
          isRtl: isLineRtl,
        },
      });
      idx++;
      continue;
    }

    const isHeading = line.fontSize >= medianSize * 1.24 && text.length < 140;
    const isSigAnchor =
      (!isLineRtl && align !== 'left') ||
      (isLineRtl && align === 'center') ||
      /^(mengetahui|hormat\s+kami|tertanggal|jakarta|bandung|surabaya|semarang|yogyakarta|medan|makassar|nip\.|nik\.|\(.*\))/i.test(
        text
      );

    if (isHeading || isSigAnchor) {
      const ruleHit = isHorizontalRuleOverlap(line.y, line.y);
      positionedBlocks.push({
        yTop: lineTopY,
        yBot: line.y,
        minX: line.minX,
        maxX: line.maxX,
        block: {
          text,
          isHeading,
          fontSizePt: Math.round(line.fontSize),
          align,
          kind: isHeading ? 'heading' : 'paragraph',
          runs,
          isRtl: isLineRtl,
          borderBottom: Boolean(ruleHit && ruleHit.x2 - ruleHit.x1 > 50),
        },
      });
      idx++;
      continue;
    }

    const mergedRuns: DocInlineRun[] = [...runs];
    let paraText = text;
    let maxFontSize = line.fontSize;
    let endIdx = idx;

    while (endIdx + 1 < lineSegments.length) {
      const nextWrap = lineSegments[endIdx + 1];
      if (nextWrap.segments.length >= 2) break;
      const nextLine = nextWrap.line;
      const nextText = nextLine.text.trim();
      const nextIsRtl = nextLine.isRtl;
      const nextAlign = inferLineAlignment(
        nextLine.minX,
        nextLine.maxX,
        pageWidthPt,
        leftMarginEst,
        rightMarginEst,
        nextIsRtl
      );
      const nextIsHeading = nextLine.fontSize >= medianSize * 1.24 && nextText.length < 140;
      const nextIsList = /^(\d+[.)]|[a-zA-Z][.)]|[(]?\d+[)]|[(]?[a-zA-Z][)]|[•\-–—*])\s+/.test(
        nextText
      );
      const yGap = nextLine.y - lineSegments[endIdx].line.y;
      const sameFlowAlign = isLineRtl ? nextIsRtl && nextAlign === 'right' : !nextIsRtl && nextAlign === 'left';

      if (
        nextIsHeading ||
        nextIsList ||
        !sameFlowAlign ||
        /^[_─━\-]{4,}$/.test(nextText) ||
        yGap > nextLine.fontSize * 1.65
      ) {
        break;
      }

      const nextRuns = spansToInlineRuns(nextLine.spans);
      mergedRuns.push({ text: ' ' }, ...nextRuns);
      paraText += ` ${nextText}`;
      maxFontSize = Math.max(maxFontSize, nextLine.fontSize);
      endIdx++;
    }

    positionedBlocks.push({
      yTop: lineTopY,
      yBot: lineSegments[endIdx].line.y,
      minX: Math.min(...lineSegments.slice(idx, endIdx + 1).map((l) => l.line.minX)),
      maxX: Math.max(...lineSegments.slice(idx, endIdx + 1).map((l) => l.line.maxX)),
      block: {
        text: paraText.replace(/\s+/g, ' ').trim(),
        isHeading: false,
        fontSizePt: Math.round(maxFontSize),
        align: isLineRtl ? 'right' : 'left',
        kind: 'paragraph',
        runs: mergedRuns,
        isRtl: isLineRtl,
      },
    });
    idx = endIdx + 1;
  }

  // Merge exact Grid Tables into positionedBlocks
  for (const gt of gridTables) {
    positionedBlocks.push({
      yTop: gt.yTop,
      yBot: gt.yBot,
      minX: 0,
      maxX: pageWidthPt,
      block: gt.block,
    });
  }

  // Merge corrupt Arabic 3x crops
  for (const cropImg of corruptCroppedImages) {
    positionedBlocks.push({
      yTop: cropImg.yTop,
      yBot: cropImg.yTop + cropImg.heightPt,
      minX: 0,
      maxX: pageWidthPt,
      block: {
        text: '[Teks Arab]',
        isHeading: false,
        fontSizePt: 10,
        align: cropImg.align,
        kind: 'image',
        imageDataUrl: cropImg.dataUrl,
        imageBytes: cropImg.bytes,
        imageWidthPt: cropImg.widthPt,
        imageHeightPt: cropImg.heightPt,
      },
    });
  }

  // Detect side-by-side Kop Surat / Header Banner (logo on left/right beside text lines with zero X overlap)
  const consumedImageIdx = new Set<number>();
  const bannerReplacements = new Map<number, { removeIndices: Set<number>; block: PositionedItem }>();

  images.forEach((img, imgIdx) => {
    if (img.widthPt > pageWidthPt * 0.36) return;
    // Find contiguous non-table, non-hr text blocks vertically overlapping this image with no X collision
    const overlappingIndices: number[] = [];
    for (let bIdx = 0; bIdx < positionedBlocks.length; bIdx++) {
      const pb = positionedBlocks[bIdx];
      if (pb.block.kind === 'table' || pb.block.kind === 'hr' || pb.block.kind === 'image') continue;
      const vOverlap = pb.yTop <= img.yBot + 16 && pb.yBot >= img.yTop - 10;
      const xDisjoint = pb.minX > img.x2 + 6 || pb.maxX < img.x1 - 6;
      if (vOverlap && xDisjoint) {
        overlappingIndices.push(bIdx);
      }
    }

    if (overlappingIndices.length >= 1 && overlappingIndices.length <= 7) {
      overlappingIndices.sort((a, b) => positionedBlocks[a].yTop - positionedBlocks[b].yTop);
      const firstIdx = overlappingIndices[0];
      const bannerLines = overlappingIndices.map((bi) => positionedBlocks[bi].block);
      const isLeftLogo = (img.x1 + img.x2) / 2 < pageWidthPt / 2;
      const hasBottomDivider = bannerLines.some((bl) => bl.borderBottom);
      const cleanedLines = bannerLines.map((bl) => ({ ...bl, borderBottom: false }));

      consumedImageIdx.add(imgIdx);
      bannerReplacements.set(firstIdx, {
        removeIndices: new Set(overlappingIndices),
        block: {
          yTop: Math.min(img.yTop, positionedBlocks[firstIdx].yTop),
          yBot: Math.max(img.yBot, positionedBlocks[overlappingIndices[overlappingIndices.length - 1]].yBot),
          minX: 0,
          maxX: pageWidthPt,
          block: {
            text: cleanedLines.map((l) => l.text).join('\n'),
            isHeading: false,
            fontSizePt: cleanedLines[0]?.fontSizePt || 11,
            kind: 'banner',
            borderBottom: hasBottomDivider,
            bannerLeftImage: isLeftLogo
              ? { dataUrl: img.dataUrl, bytes: img.bytes, widthPt: img.widthPt, heightPt: img.heightPt }
              : undefined,
            bannerRightImage: !isLeftLogo
              ? { dataUrl: img.dataUrl, bytes: img.bytes, widthPt: img.widthPt, heightPt: img.heightPt }
              : undefined,
            bannerLines: cleanedLines,
          },
        },
      });
    }
  });

  const allRemoveIndices = new Set<number>();
  for (const rep of bannerReplacements.values()) {
    for (const ri of rep.removeIndices) allRemoveIndices.add(ri);
  }

  const finalPositioned: PositionedItem[] = [];
  for (let bIdx = 0; bIdx < positionedBlocks.length; bIdx++) {
    const rep = bannerReplacements.get(bIdx);
    if (rep) {
      finalPositioned.push(rep.block);
    } else if (!allRemoveIndices.has(bIdx)) {
      finalPositioned.push(positionedBlocks[bIdx]);
    }
  }

  // Remaining standalone images/logos not merged into a side-by-side header banner
  images.forEach((img, imgIdx) => {
    if (consumedImageIdx.has(imgIdx)) return;
    finalPositioned.push({
      yTop: img.yTop,
      yBot: img.yBot,
      minX: img.x1,
      maxX: img.x2,
      block: {
        text: '[Gambar / Logo]',
        isHeading: false,
        fontSizePt: 10,
        align: img.align,
        kind: 'image',
        imageDataUrl: img.dataUrl,
        imageBytes: img.bytes,
        imageWidthPt: img.widthPt,
        imageHeightPt: img.heightPt,
      },
    });
  });

  finalPositioned.sort((a, b) => a.yTop - b.yTop);
  return finalPositioned.map((item) => item.block);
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
      `Menganalisis struktur, gambar, bahasa & halaman ${p} dari ${numPages}...`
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

    const paragraphs = await extractPageBlocks(page, baseViewport);
    const pageWords = paragraphs.reduce(
      (sum, para) =>
        para.kind === 'image'
          ? sum
          : sum + para.text.split(/\s+/).filter(Boolean).length,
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

function toDocxAlign(align?: DocTextAlign) {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
      return AlignmentType.RIGHT;
    case 'justify':
      return AlignmentType.BOTH;
    case 'left':
    default:
      return AlignmentType.LEFT;
  }
}

function toDocxFontName(family?: DocFontFamily): string {
  if (family === 'serif') return 'Times New Roman';
  if (family === 'mono') return 'Courier New';
  return 'Calibri';
}

function buildDocxRuns(
  runs: DocInlineRun[] | undefined,
  fallbackText: string,
  defaultSizePt: number,
  forceBold = false
): TextRun[] {
  const makeRun = (
    text: string,
    bold: boolean,
    italic: boolean,
    fontFamily: DocFontFamily | undefined,
    sizePt: number
  ) => {
    const isArabic = hasArabicText(text);
    const halfPt = Math.min(44, Math.max(15, Math.round(sizePt * 2)));
    const latinFont = toDocxFontName(fontFamily);
    const csFont = fontFamily === 'mono' ? 'Courier New' : 'Times New Roman';

    return new TextRun({
      text,
      bold,
      italics: italic,
      rightToLeft: isArabic ? true : undefined,
      language: isArabic ? { bidirectional: 'ar-SA' } : undefined,
      font: isArabic
        ? { ascii: latinFont, hAnsi: latinFont, cs: csFont, hint: 'cs' }
        : latinFont,
      size: halfPt,
      sizeComplexScript: isArabic ? halfPt : undefined,
    });
  };

  if (!runs || runs.length === 0) {
    return [makeRun(fallbackText, forceBold, false, undefined, defaultSizePt)];
  }
  return runs.map((r) =>
    makeRun(
      r.text,
      forceBold || Boolean(r.bold),
      Boolean(r.italic),
      r.fontFamily,
      r.fontSizePt || defaultSizePt
    )
  );
}

export async function buildPdfToWordBlob(
  loadedPdf: LoadedPdfForWord,
  mode: 'editable' | 'visual',
  outputBaseName: string,
  onProgress?: (percent: number, label: string) => void,
  applyWatermark = false
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const PAGE_MARGIN_PT = 43.2; // 0.6 inch
  const PAGE_MARGIN_TWIPS = Math.round(PAGE_MARGIN_PT * 20); // 864 dxa

  interface SectionAccumulator {
    widthPt: number;
    heightPt: number;
    isLandscape: boolean;
    children: Array<Paragraph | Table>;
  }

  const sectionGroups: SectionAccumulator[] = [];

  for (let i = 0; i < loadedPdf.pages.length; i++) {
    const pageInfo = loadedPdf.pages[i];
    onProgress?.(
      10 + Math.round(((i + 1) / loadedPdf.pages.length) * 78),
      `Mengonversi halaman ${pageInfo.pageNumber} dari ${loadedPdf.numPages}...`
    );

    const isLandscape = pageInfo.widthPt > pageInfo.heightPt + 2;
    const prevGroup = sectionGroups[sectionGroups.length - 1];
    const sameDimensions =
      prevGroup &&
      prevGroup.isLandscape === isLandscape &&
      Math.abs(prevGroup.widthPt - pageInfo.widthPt) <= 6 &&
      Math.abs(prevGroup.heightPt - pageInfo.heightPt) <= 6;

    let currentGroup: SectionAccumulator;
    if (sameDimensions && prevGroup) {
      currentGroup = prevGroup;
      currentGroup.children.push(new Paragraph({ children: [new PageBreak()] }));
    } else {
      currentGroup = {
        widthPt: pageInfo.widthPt,
        heightPt: pageInfo.heightPt,
        isLandscape,
        children: [],
      };
      sectionGroups.push(currentGroup);
    }

    const children = currentGroup.children;
    const printableWidthPt = Math.max(240, pageInfo.widthPt - PAGE_MARGIN_PT * 2);
    const printableHeightPt = Math.max(240, pageInfo.heightPt - PAGE_MARGIN_PT * 2);
    const maxDocWidthPx = Math.round(printableWidthPt * (96 / 72));
    const maxDocHeightPx = Math.round(printableHeightPt * (96 / 72));
    const totalDxa = Math.round(printableWidthPt * 20);

    const hasReadableText = pageInfo.paragraphs.some((p) => p.kind !== 'image');
    const hasAnyBlocks = pageInfo.paragraphs.length > 0;
    const useVisual = mode === 'visual' || !hasAnyBlocks;

    if (useVisual) {
      const rendered = await renderPageToPngBytes(loadedPdf.doc, pageInfo.pageNumber, 2);
      const scaleW = maxDocWidthPx / Math.max(1, rendered.width);
      const scaleH = maxDocHeightPx / Math.max(1, rendered.height);
      const fitScale = Math.min(scaleW, scaleH);
      const targetW = Math.max(80, Math.round(rendered.width * fitScale));
      const targetH = Math.max(80, Math.round(rendered.height * fitScale));

      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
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
        if (para.kind === 'banner' && para.bannerLines && para.bannerLines.length > 0) {
          const leftImg = para.bannerLeftImage;
          const rightImg = para.bannerRightImage;
          const hasCenteredText = para.bannerLines.some((bl) => bl.align === 'center');
          const sideWidthDxa = Math.round(totalDxa * 0.17);
          const midWidthDxa = hasCenteredText
            ? totalDxa - sideWidthDxa * 2
            : totalDxa - sideWidthDxa;

          const noBorders = {
            top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            bottom: para.borderBottom
              ? { style: BorderStyle.SINGLE, size: 8, color: '334155' }
              : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          };

          const makeLogoCell = (
            imgData: { bytes: Uint8Array; widthPt: number; heightPt: number } | undefined,
            widthDxa: number,
            align: (typeof AlignmentType)[keyof typeof AlignmentType]
          ) => {
            if (!imgData) {
              return new TableCell({
                width: { size: widthDxa, type: WidthType.DXA },
                borders: noBorders,
                children: [new Paragraph({ children: [] })],
              });
            }
            const rawPxW = imgData.widthPt * (96 / 72);
            const rawPxH = imgData.heightPt * (96 / 72);
            const maxLogoW = Math.round((widthDxa / 20) * (96 / 72) * 0.9);
            const scaleDown = Math.min(1, maxLogoW / Math.max(1, rawPxW), 110 / Math.max(1, rawPxH));
            return new TableCell({
              width: { size: widthDxa, type: WidthType.DXA },
              verticalAlign: VerticalAlignTable.CENTER,
              borders: noBorders,
              children: [
                new Paragraph({
                  alignment: align,
                  children: [
                    new ImageRun({
                      type: 'png',
                      data: imgData.bytes,
                      transformation: {
                        width: Math.max(24, Math.round(rawPxW * scaleDown)),
                        height: Math.max(24, Math.round(rawPxH * scaleDown)),
                      },
                    }),
                  ],
                }),
              ],
            });
          };

          const textCell = new TableCell({
            width: { size: midWidthDxa, type: WidthType.DXA },
            verticalAlign: VerticalAlignTable.CENTER,
            borders: noBorders,
            children: para.bannerLines.map((bl) => {
              const blRtl = Boolean(bl.isRtl || isPredominantlyRtl(bl.text));
              return new Paragraph({
                bidirectional: blRtl || undefined,
                alignment: toDocxAlign(bl.align || (blRtl ? 'right' : 'center')),
                spacing: { before: 10, after: 20 },
                children: buildDocxRuns(bl.runs, bl.text, bl.fontSizePt, bl.isHeading),
              });
            }),
          });

          const rowCells: TableCell[] = [];
          const colWidths: number[] = [];
          if (hasCenteredText) {
            rowCells.push(
              makeLogoCell(leftImg, sideWidthDxa, AlignmentType.LEFT),
              textCell,
              makeLogoCell(rightImg, sideWidthDxa, AlignmentType.RIGHT)
            );
            colWidths.push(sideWidthDxa, midWidthDxa, sideWidthDxa);
          } else if (leftImg) {
            rowCells.push(makeLogoCell(leftImg, sideWidthDxa, AlignmentType.LEFT), textCell);
            colWidths.push(sideWidthDxa, midWidthDxa);
          } else {
            rowCells.push(textCell, makeLogoCell(rightImg, sideWidthDxa, AlignmentType.RIGHT));
            colWidths.push(midWidthDxa, sideWidthDxa);
          }

          children.push(
            new Table({
              width: { size: totalDxa, type: WidthType.DXA },
              layout: TableLayoutType.FIXED,
              columnWidths: colWidths,
              rows: [new TableRow({ children: rowCells })],
            })
          );
          children.push(new Paragraph({ spacing: { after: 80 }, children: [] }));
          continue;
        }

        if (para.kind === 'image' && para.imageBytes && para.imageWidthPt && para.imageHeightPt) {
          const rawPxW = para.imageWidthPt * (96 / 72);
          const rawPxH = para.imageHeightPt * (96 / 72);
          const capW = maxDocWidthPx;
          const capH = Math.round(maxDocHeightPx * 0.8);
          const scaleDown = Math.min(1, capW / Math.max(1, rawPxW), capH / Math.max(1, rawPxH));
          const targetW = Math.max(24, Math.round(rawPxW * scaleDown));
          const targetH = Math.max(24, Math.round(rawPxH * scaleDown));

          children.push(
            new Paragraph({
              alignment: toDocxAlign(para.align),
              spacing: { before: 60, after: 100 },
              children: [
                new ImageRun({
                  type: 'png',
                  data: para.imageBytes,
                  transformation: {
                    width: targetW,
                    height: targetH,
                  },
                }),
              ],
            })
          );
          continue;
        }

        if (para.kind === 'table' && para.tableRows && para.tableRows.length > 0) {
          const hasBorders = para.tableHasBorders !== false;
          const totalCols = Math.max(...para.tableRows.map((r) => r.length), 1);
          const pcts =
            para.colWidthsPct && para.colWidthsPct.length === totalCols
              ? para.colWidthsPct
              : Array.from({ length: totalCols }, () => 100 / totalCols);
          const pctSum = pcts.reduce((s, v) => s + v, 0) || 100;
          const colDxaWidths = Array.from({ length: totalCols }, (_, cIdx) =>
            Math.max(360, Math.round((totalDxa * (pcts[cIdx] ?? 100 / totalCols)) / pctSum))
          );
          // Adjust last column slightly so exact sum equals totalDxa
          const dxaSum = colDxaWidths.reduce((s, w) => s + w, 0);
          if (colDxaWidths.length > 0 && dxaSum !== totalDxa) {
            colDxaWidths[colDxaWidths.length - 1] = Math.max(
              360,
              colDxaWidths[colDxaWidths.length - 1] + (totalDxa - dxaSum)
            );
          }

          const tableRows = para.tableRows.map((row) => {
            const cells = Array.from({ length: totalCols }, (_, cIdx) => {
              const cell = row[cIdx];
              const colW = colDxaWidths[cIdx];
              const cellRtl = Boolean(cell?.isRtl || (cell?.text && isPredominantlyRtl(cell.text)));
              const isHdr = Boolean(cell?.isHeader);
              let cellParagraphs: Paragraph[];
              if (cell?.imageBytes && cell.imageWidthPt && cell.imageHeightPt) {
                const maxCellPxW = Math.max(28, Math.round(((colW - 160) / 20) * (96 / 72)));
                const rawPxW = cell.imageWidthPt * (96 / 72);
                const rawPxH = cell.imageHeightPt * (96 / 72);
                const scaleDown = Math.min(1, maxCellPxW / Math.max(1, rawPxW));
                cellParagraphs = [
                  new Paragraph({
                    alignment: toDocxAlign(cell.align || 'right'),
                    spacing: { before: 15, after: 15 },
                    children: [
                      new ImageRun({
                        type: 'png',
                        data: cell.imageBytes,
                        transformation: {
                          width: Math.max(16, Math.round(rawPxW * scaleDown)),
                          height: Math.max(12, Math.round(rawPxH * scaleDown)),
                        },
                      }),
                    ],
                  }),
                ];
              } else if (cell?.linesRuns && cell.linesRuns.length > 0) {
                cellParagraphs = cell.linesRuns.map((lineRuns, lIdx) => {
                  const lineStr = lineRuns.map((r) => r.text).join('').trim();
                  const lineRtl = isPredominantlyRtl(lineStr) || cellRtl;
                  return new Paragraph({
                    bidirectional: lineRtl || undefined,
                    alignment: toDocxAlign(cell.align || (lineRtl ? 'right' : 'left')),
                    spacing: {
                      before: lIdx === 0 ? 20 : 0,
                      after: lIdx === cell.linesRuns!.length - 1 ? 20 : 10,
                    },
                    children: buildDocxRuns(lineRuns, lineStr, para.fontSizePt || 9.5, isHdr),
                  });
                });
              } else {
                cellParagraphs = [
                  new Paragraph({
                    bidirectional: cellRtl || undefined,
                    alignment: toDocxAlign(cell?.align || (cellRtl ? 'right' : 'left')),
                    spacing: { before: 20, after: 20 },
                    children: buildDocxRuns(
                      cell?.runs,
                      cell?.text || '',
                      para.fontSizePt || 9.5,
                      isHdr
                    ),
                  }),
                ];
              }

              return new TableCell({
                width: { size: colW, type: WidthType.DXA },
                verticalAlign: VerticalAlignTable.CENTER,
                margins: { top: 45, bottom: 45, left: 75, right: 75 },
                shading: hasBorders && isHdr ? { fill: 'F8FAFC' } : undefined,
                borders: hasBorders
                  ? {
                      top: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
                      bottom: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
                      left: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
                      right: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
                    }
                  : {
                      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
                    },
                children: cellParagraphs,
              });
            });
            return new TableRow({ children: cells });
          });

          children.push(
            new Table({
              width: { size: totalDxa, type: WidthType.DXA },
              layout: TableLayoutType.FIXED,
              columnWidths: colDxaWidths,
              rows: tableRows,
            })
          );
          children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
          continue;
        }

        if (para.kind === 'hr') {
          children.push(
            new Paragraph({
              alignment: toDocxAlign(para.hrAlign || para.align),
              spacing: { before: 80, after: 80 },
              children: [
                new TextRun({
                  text: '________________________',
                  size: Math.min(28, Math.max(18, para.fontSizePt * 2)),
                }),
              ],
            })
          );
          continue;
        }

        const paraRtl = Boolean(para.isRtl || isPredominantlyRtl(para.text));

        if (para.kind === 'list') {
          children.push(
            new Paragraph({
              bidirectional: paraRtl || undefined,
              alignment: paraRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
              indent: paraRtl ? undefined : { left: 420, hanging: 300 },
              spacing: { after: 80 },
              children: buildDocxRuns(para.runs, para.text, para.fontSizePt),
            })
          );
          continue;
        }

        if (para.isHeading) {
          children.push(
            new Paragraph({
              bidirectional: paraRtl || undefined,
              alignment: toDocxAlign(para.align || (paraRtl ? 'right' : 'left')),
              border: para.borderBottom
                ? {
                    bottom: { style: BorderStyle.SINGLE, size: 6, color: '334155', space: 2 },
                  }
                : undefined,
              spacing: { before: 120, after: 70 },
              children: buildDocxRuns(para.runs, para.text, para.fontSizePt, true),
            })
          );
          continue;
        }

        children.push(
          new Paragraph({
            bidirectional: paraRtl || undefined,
            alignment: toDocxAlign(para.align || (paraRtl ? 'right' : 'left')),
            border: para.borderBottom
              ? {
                  bottom: { style: BorderStyle.SINGLE, size: 6, color: '334155', space: 2 },
                }
              : undefined,
            spacing: { after: para.align && para.align !== 'left' ? 45 : 100 },
            children: buildDocxRuns(para.runs, para.text, para.fontSizePt),
          })
        );
      }

      if (!hasReadableText && pageInfo.paragraphs.length === 0) {
        children.push(new Paragraph({ children: [] }));
      }
    }
  }

  onProgress?.(92, 'Mengemas dokumen Word (.docx)...');
  const sections: ISectionOptions[] = sectionGroups.map((grp) => {
    // Note: docx createPageSize swaps width & height internally when orientation === LANDSCAPE
    const portraitWidthTwips = Math.max(2000, Math.round(Math.min(grp.widthPt, grp.heightPt) * 20));
    const portraitHeightTwips = Math.max(2000, Math.round(Math.max(grp.widthPt, grp.heightPt) * 20));

    return {
      properties: {
        page: {
          size: {
            width: portraitWidthTwips,
            height: portraitHeightTwips,
            orientation: grp.isLandscape ? DocxPageOrientation.LANDSCAPE : DocxPageOrientation.PORTRAIT,
          },
          margin: {
            top: PAGE_MARGIN_TWIPS,
            right: PAGE_MARGIN_TWIPS,
            bottom: PAGE_MARGIN_TWIPS,
            left: PAGE_MARGIN_TWIPS,
          },
        },
      },
      footers: applyWatermark
        ? {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  children: [
                    new TextRun({
                      text: 'HSN PDF Converter · Versi Gratis (HSN Creative 2026)',
                      size: 15,
                      color: '64748B',
                      italics: true,
                    }),
                  ],
                }),
              ],
            }),
          }
        : undefined,
      children: grp.children,
    };
  });

  const wordDocument = new Document({
    creator: 'HSN PDF Converter',
    title: outputBaseName,
    sections,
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
            alignment: AlignmentType.CENTER,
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
                text: 'Dokumen contoh ini dibuat langsung di browser untuk menguji konversi ',
                size: 22,
              }),
              new TextRun({
                text: 'Word (.docx) ke PDF secara presisi',
                bold: true,
                italics: true,
                size: 22,
              }),
              new TextRun({
                text: ' menggunakan HSN PDF Converter.',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 160, after: 120 },
            children: [
              new TextRun({
                text: 'A. Tujuan Utama',
                bold: true,
                size: 26,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: '1. Menyatukan dokumen operasional dalam format PDF siap cetak (A4 / F4 / Letter).',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: '2. Menjaga tabel, huruf tebal/miring, serta garis tanda tangan tetap rapi.',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 160, after: 120 },
            children: [
              new TextRun({
                text: 'B. Ringkasan Jadwal Pelaksanaan',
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
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 280, after: 400 },
            children: [
              new TextRun({
                text: 'Jakarta, 15 Desember 2026\nHormat kami,',
                size: 22,
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [
              new TextRun({
                text: '________________________\nTim Operasional HSN Creative',
                bold: true,
                size: 22,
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
