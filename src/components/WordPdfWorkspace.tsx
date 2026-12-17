import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  FileText,
  HardDrive,
  Info,
  Loader2,
  SlidersHorizontal,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { PageOrientation, PaperSizeKey, WorkspaceExportAction } from '../types/pdf';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { formatFileSize, getPageDimensionsMm, PAPER_SIZES } from '../utils/paperSizes';
import { triggerBlobDownload } from '../utils/pdfExtractor';
import { generateSamplePdfBuffer } from '../utils/sampleAssets';
import {
  buildPdfToWordBlob,
  buildWordToPdfBlob,
  DocFontFamily,
  DocTextAlign,
  generateSampleDocxFile,
  LoadedPdfForWord,
  loadPdfForWordConversion,
  ParsedDocBlock,
  ParsedWordDocument,
  parseDocxFile,
  WordToPdfSettings,
} from '../utils/wordPdfConverter';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { MobileDockTool, MobileToolDock } from './MobileToolDock';

interface WordPdfWorkspaceProps {
  isActive?: boolean;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  incomingDriveFile: File | null;
  onConsumeDriveFile: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  applyWatermark?: boolean;
}

type ConversionDirection = 'word-to-pdf' | 'pdf-to-word';

const DEFAULT_WORD_PDF_SETTINGS: WordToPdfSettings = {
  pageSize: 'a4',
  orientation: 'portrait',
  marginMm: 18,
  fontFamily: 'helvetica',
  fontScale: 1,
  showPageNumbers: true,
  fileName: 'Dokumen-Word-HSN',
};

const FONT_CSS_MAP: Record<WordToPdfSettings['fontFamily'], string> = {
  helvetica: 'font-sans',
  times: 'font-serif',
  courier: 'font-mono',
};

const RUN_FONT_CSS_MAP: Record<DocFontFamily, string> = {
  sans: 'font-sans',
  serif: 'font-serif',
  mono: 'font-mono',
};

function getAlignClass(align?: DocTextAlign): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  if (align === 'justify') return 'text-justify';
  return 'text-left';
}

function renderDocBlockPreview(block: ParsedDocBlock, idx: number, fontScale: number) {
  if (block.type === 'hr') {
    const alignMargin =
      block.align === 'right'
        ? 'ml-auto'
        : block.align === 'center'
        ? 'mx-auto'
        : 'mr-auto';
    return (
      <hr
        key={idx}
        style={{ width: `${block.widthPct ?? 100}%` }}
        className={`my-3 border-slate-400 ${alignMargin}`}
      />
    );
  }

  if (block.type === 'heading') {
    const basePx =
      block.level === 1 ? 22 : block.level === 2 ? 17 : block.level === 3 ? 14.5 : 13;
    return (
      <div
        key={idx}
        style={{ fontSize: `${Math.round(basePx * fontScale)}px` }}
        className={`font-bold text-slate-900 leading-snug ${getAlignClass(block.align)} ${
          block.level === 1 ? 'mt-1 mb-3 pb-1.5 border-b border-slate-200' : 'mt-4 mb-2'
        }`}
      >
        {block.runs.map((r, rIdx) => (
          <span
            key={rIdx}
            style={{
              color: r.colorHex ? `#${r.colorHex}` : undefined,
              fontSize: r.fontSizePt ? `${Math.round(r.fontSizePt * fontScale * 1.25)}px` : undefined,
            }}
            className={`${r.fontFamily ? RUN_FONT_CSS_MAP[r.fontFamily] : ''} ${
              r.italic ? 'italic' : ''
            } ${r.underline ? 'underline' : ''}`}
          >
            {r.text}
          </span>
        ))}
      </div>
    );
  }

  if (block.type === 'paragraph') {
    return (
      <p
        key={idx}
        style={{ fontSize: `${Math.round(12.5 * fontScale)}px` }}
        className={`text-slate-800 leading-relaxed mb-2.5 ${getAlignClass(block.align)} ${
          block.borderBottom ? 'pb-1 border-b border-slate-600' : ''
        }`}
      >
        {block.runs.map((r, rIdx) => (
          <span
            key={rIdx}
            style={{
              color: r.colorHex ? `#${r.colorHex}` : undefined,
              fontSize: r.fontSizePt ? `${Math.round(r.fontSizePt * fontScale * 1.2)}px` : undefined,
            }}
            className={`${r.fontFamily ? RUN_FONT_CSS_MAP[r.fontFamily] : ''} ${
              r.bold ? 'font-bold' : ''
            } ${r.italic ? 'italic' : ''} ${r.underline ? 'underline' : ''}`}
          >
            {r.text}
          </span>
        ))}
      </p>
    );
  }

  if (block.type === 'list') {
    return (
      <div
        key={idx}
        style={{ fontSize: `${Math.round(12.5 * fontScale)}px` }}
        className="mb-3 space-y-1 text-slate-800 leading-relaxed"
      >
        {block.items.map((itemRuns, iIdx) => {
          const marker = block.markers?.[iIdx] ?? (block.ordered ? `${iIdx + 1}.` : '•');
          return (
            <div key={iIdx} className="flex items-baseline gap-2 pl-2">
              <span className="font-semibold text-slate-700 shrink-0 min-w-[1.4rem]">
                {marker}
              </span>
              <span className="flex-1 min-w-0">
                {itemRuns.map((r, rIdx) => (
                  <span
                    key={rIdx}
                    style={{ color: r.colorHex ? `#${r.colorHex}` : undefined }}
                    className={`${r.fontFamily ? RUN_FONT_CSS_MAP[r.fontFamily] : ''} ${
                      r.bold ? 'font-bold' : ''
                    } ${r.italic ? 'italic' : ''} ${r.underline ? 'underline' : ''}`}
                  >
                    {r.text}
                  </span>
                ))}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  if (block.type === 'table') {
    const bordered = block.hasBorders !== false;
    return (
      <div key={idx} className="my-3 overflow-x-auto">
        <table
          style={{ fontSize: `${Math.round(11 * fontScale)}px` }}
          className={`w-full border-collapse text-slate-800 ${
            bordered ? 'border border-slate-300' : ''
          }`}
        >
          <tbody>
            {block.rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className={bordered && rIdx === 0 ? 'bg-slate-100 font-semibold' : ''}
              >
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    style={{
                      width: block.colWidthsPct?.[cIdx]
                        ? `${block.colWidthsPct[cIdx]}%`
                        : undefined,
                    }}
                    className={`px-2.5 py-1.5 align-top ${getAlignClass(cell.align)} ${
                      bordered ? 'border border-slate-300' : ''
                    }`}
                  >
                    {cell.runs && cell.runs.length > 0
                      ? cell.runs.map((r, rI) => (
                          <span
                            key={rI}
                            className={`${r.bold ? 'font-bold' : ''} ${
                              r.italic ? 'italic' : ''
                            } ${r.underline ? 'underline' : ''}`}
                          >
                            {r.text}
                          </span>
                        ))
                      : cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (block.type === 'image') {
    return (
      <div key={idx} className="my-4 flex justify-center">
        <img
          src={block.src}
          alt="Gambar dokumen Word"
          className="max-w-full max-h-72 object-contain rounded border border-slate-200"
        />
      </div>
    );
  }

  return null;
}

export function WordPdfWorkspace({
  isActive = true,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  onRegisterExport,
  incomingDriveFile,
  onConsumeDriveFile,
  onNotify,
  applyWatermark = false,
}: WordPdfWorkspaceProps) {
  const [direction, setDirection] = useState<ConversionDirection>('word-to-pdf');
  const [isDragging, setIsDragging] = useState(false);
  const [loadingState, setLoadingState] = useState<{ percent: number; label: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ percent: number; label: string } | null>(
    null
  );

  // Word -> PDF state
  const [wordDoc, setWordDoc] = useState<ParsedWordDocument | null>(null);
  const [wordSettings, setWordSettings] = useState<WordToPdfSettings>(DEFAULT_WORD_PDF_SETTINGS);

  // PDF -> Word state
  const [pdfDoc, setPdfDoc] = useState<LoadedPdfForWord | null>(null);
  const [pdfToWordMode, setPdfToWordMode] = useState<'editable' | 'visual'>('editable');
  const [wordOutName, setWordOutName] = useState('Dokumen-Hasil-Konversi');
  const [mobileToolId, setMobileToolId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleOpenDocxFile = async (file: File) => {
    setLoadingState({ percent: 25, label: 'Membaca struktur dokumen Word (.docx)...' });
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseDocxFile(buf, file.name, file.size);
      setWordDoc(parsed);
      setDirection('word-to-pdf');
      setWordSettings((prev) => ({
        ...prev,
        fileName: file.name.replace(/\.docx?$/i, '') || 'Dokumen-Word-HSN',
      }));
      onNotify(
        'success',
        `${file.name} dimuat (${parsed.wordCount} kata). Siap dikonversi ke PDF.`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error
          ? `Gagal membaca file Word: ${err.message}`
          : 'Pastikan file berformat .docx (Word modern).'
      );
    } finally {
      setLoadingState(null);
    }
  };

  const handleOpenPdfFile = async (file: File) => {
    setLoadingState({ percent: 15, label: 'Membaca tata letak & tabel PDF...' });
    try {
      const buf = await file.arrayBuffer();
      const loaded = await loadPdfForWordConversion(buf, file.name, file.size, (pct, lbl) => {
        setLoadingState({ percent: pct, label: lbl });
      });
      setPdfDoc(loaded);
      setDirection('pdf-to-word');
      setWordOutName(file.name.replace(/\.pdf$/i, '') || 'Dokumen-Hasil-Konversi');
      onNotify(
        'success',
        `${file.name} (${loaded.numPages} halaman) siap dikonversi ke Word (.docx).`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? `Gagal membaca PDF: ${err.message}` : 'File PDF tidak valid.'
      );
    } finally {
      setLoadingState(null);
    }
  };

  const handleIncomingFile = useCallback(async (file: File) => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.docx') || file.type.includes('wordprocessingml')) {
      await handleOpenDocxFile(file);
      return;
    }
    if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
      await handleOpenPdfFile(file);
      return;
    }
    if (lower.endsWith('.doc')) {
      onNotify(
        'info',
        'Format .doc lama belum didukung di browser. Simpan ulang sebagai .docx di Word atau Google Docs.'
      );
      return;
    }
    onNotify('error', 'Harap pilih file Word (.docx) atau PDF (.pdf).');
  }, []);

  useEffect(() => {
    if (incomingDriveFile) {
      const f = incomingDriveFile;
      onConsumeDriveFile();
      void handleIncomingFile(f);
    }
  }, [incomingDriveFile, onConsumeDriveFile, handleIncomingFile]);

  const handleLoadSampleWord = async () => {
    setLoadingState({ percent: 20, label: 'Membuat contoh dokumen Word...' });
    try {
      const sampleFile = await generateSampleDocxFile();
      await handleOpenDocxFile(sampleFile);
    } catch {
      setLoadingState(null);
      onNotify('error', 'Gagal membuat contoh dokumen Word.');
    }
  };

  const handleLoadSamplePdf = async () => {
    setLoadingState({ percent: 15, label: 'Membuat contoh dokumen PDF...' });
    try {
      const sample = generateSamplePdfBuffer();
      const file = new File([sample.buffer], sample.fileName, { type: 'application/pdf' });
      await handleOpenPdfFile(file);
    } catch {
      setLoadingState(null);
      onNotify('error', 'Gagal memuat contoh PDF.');
    }
  };

  const handleDownloadResult = useCallback(async () => {
    if (exporting) return;
    if (direction === 'word-to-pdf' && !wordDoc) return;
    if (direction === 'pdf-to-word' && !pdfDoc) return;

    setExporting(true);
    setExportProgress({ percent: 5, label: 'Memulai konversi...' });
    try {
      if (direction === 'word-to-pdf' && wordDoc) {
        const res = await buildWordToPdfBlob(
          wordDoc,
          wordSettings,
          (pct, lbl) => {
            setExportProgress({ percent: pct, label: lbl });
          },
          applyWatermark
        );
        triggerBlobDownload(res.blob, res.fileName);
        onNotify('success', `PDF "${res.fileName}" berhasil dibuat dan diunduh.`);
      } else if (direction === 'pdf-to-word' && pdfDoc) {
        const res = await buildPdfToWordBlob(
          pdfDoc,
          pdfToWordMode,
          wordOutName,
          (pct, lbl) => {
            setExportProgress({ percent: pct, label: lbl });
          },
          applyWatermark
        );
        triggerBlobDownload(res.blob, res.fileName);
        onNotify('success', `Dokumen Word "${res.fileName}" berhasil dibuat dan diunduh.`);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Konversi gagal.');
    } finally {
      setTimeout(() => {
        setExporting(false);
        setExportProgress(null);
      }, 300);
    }
  }, [applyWatermark, direction, exporting, onNotify, pdfDoc, pdfToWordMode, wordDoc, wordOutName, wordSettings]);

  const handleRequestDriveUpload = useCallback(() => {
    if (direction === 'word-to-pdf' && wordDoc) {
      const cleanName =
        (wordSettings.fileName.trim() || 'Dokumen-Word-HSN').replace(/\.pdf$/i, '') + '.pdf';
      onRequestDriveUpload({
        defaultFileName: cleanName,
        mimeType: 'application/pdf',
        description: `Dokumen Word "${wordDoc.fileName}" akan dikonversi ke PDF dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
        buildBlob: (onProg) => buildWordToPdfBlob(wordDoc, wordSettings, onProg, applyWatermark),
      });
    } else if (direction === 'pdf-to-word' && pdfDoc) {
      const cleanName =
        (wordOutName.trim() || 'Dokumen-Hasil-Konversi').replace(/\.docx$/i, '') + '.docx';
      onRequestDriveUpload({
        defaultFileName: cleanName,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        description: `Dokumen PDF "${pdfDoc.fileName}" (${pdfDoc.numPages} halaman) akan dikonversi ke Word (.docx) dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
        buildBlob: (onProg) =>
          buildPdfToWordBlob(pdfDoc, pdfToWordMode, wordOutName, onProg, applyWatermark),
      });
    }
  }, [applyWatermark, direction, onRequestDriveUpload, pdfDoc, pdfToWordMode, wordDoc, wordOutName, wordSettings]);

  const previewPaperDims = getPageDimensionsMm(wordSettings.pageSize, wordSettings.orientation);
  const canExport = direction === 'word-to-pdf' ? Boolean(wordDoc) : Boolean(pdfDoc);

  const downloadRef = useRef(handleDownloadResult);
  downloadRef.current = handleDownloadResult;
  const driveRef = useRef(handleRequestDriveUpload);
  driveRef.current = handleRequestDriveUpload;

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    onRegisterExport({
      label: direction === 'word-to-pdf' ? 'PDF Dokumen (.pdf)' : 'Microsoft Word (.docx)',
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: !canExport,
      busy: exporting,
      onDownload: () => downloadRef.current(),
      onUploadToDrive: () => driveRef.current(),
    });
  }, [isActive, onRegisterExport, direction, canExport, exporting, activeDriveFolder.name]);

  const renderWordToPdfPaperControls = () => (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Nama File PDF
        </label>
        <div className="flex items-center">
          <input
            type="text"
            value={wordSettings.fileName}
            onChange={(e) => setWordSettings((s) => ({ ...s, fileName: e.target.value }))}
            className="flex-1 min-w-0 px-3 py-1.5 rounded-l-lg border border-r-0 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <span className="px-2.5 py-1.5 rounded-r-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-500 dark:text-slate-400">
            .pdf
          </span>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Ukuran Kertas
        </label>
        <select
          value={wordSettings.pageSize}
          onChange={(e) =>
            setWordSettings((s) => ({
              ...s,
              pageSize: e.target.value as Exclude<PaperSizeKey, 'fit' | 'custom'>,
            }))
          }
          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
        >
          {Object.entries(PAPER_SIZES).map(([id, spec]) => (
            <option key={id} value={id}>
              {spec.label} ({spec.subtitle})
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Orientasi
        </span>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'portrait', label: 'Potret' },
              { id: 'landscape', label: 'Lanskap' },
            ] as Array<{ id: PageOrientation; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setWordSettings((s) => ({ ...s, orientation: opt.id }))}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                wordSettings.orientation === opt.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const renderWordToPdfTypographyControls = () => (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Jenis Huruf Default PDF
        </span>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'helvetica', label: 'Sans' },
              { id: 'times', label: 'Serif' },
              { id: 'courier', label: 'Mono' },
            ] as Array<{ id: WordToPdfSettings['fontFamily']; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setWordSettings((s) => ({ ...s, fontFamily: f.id }))}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                wordSettings.fontFamily === f.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-slate-700 dark:text-slate-300">Margin Halaman</span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {wordSettings.marginMm} mm
          </span>
        </div>
        <input
          type="range"
          min={10}
          max={30}
          step={1}
          value={wordSettings.marginMm}
          onChange={(e) =>
            setWordSettings((s) => ({ ...s, marginMm: Number(e.target.value) }))
          }
          className="w-full accent-blue-600"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-slate-700 dark:text-slate-300">Skala Teks</span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {Math.round(wordSettings.fontScale * 100)}%
          </span>
        </div>
        <input
          type="range"
          min={0.85}
          max={1.25}
          step={0.05}
          value={wordSettings.fontScale}
          onChange={(e) =>
            setWordSettings((s) => ({ ...s, fontScale: Number(e.target.value) }))
          }
          className="w-full accent-blue-600"
        />
      </div>

      <label className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
        <span>Tampilkan nomor halaman</span>
        <input
          type="checkbox"
          checked={wordSettings.showPageNumbers}
          onChange={(e) =>
            setWordSettings((s) => ({ ...s, showPageNumbers: e.target.checked }))
          }
          className="rounded accent-blue-600"
        />
      </label>
    </div>
  );

  const renderPdfToWordControls = () => (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Nama File Word
        </label>
        <div className="flex items-center">
          <input
            type="text"
            value={wordOutName}
            onChange={(e) => setWordOutName(e.target.value)}
            className="flex-1 min-w-0 px-3 py-1.5 rounded-l-lg border border-r-0 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <span className="px-2.5 py-1.5 rounded-r-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-500 dark:text-slate-400">
            .docx
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Mode Konversi
        </span>
        <button
          type="button"
          onClick={() => setPdfToWordMode('editable')}
          className={`w-full p-3 rounded-lg border text-left transition-colors ${
            pdfToWordMode === 'editable'
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-semibold text-slate-900 dark:text-white">
            Teks Editable Presisi (Disarankan)
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            Mempertahankan tabel dalam grid, penomoran 1/A/B/C, garis tanda tangan, rata kanan/tengah, font, bold &amp; miring.
          </p>
        </button>
        <button
          type="button"
          onClick={() => setPdfToWordMode('visual')}
          className={`w-full p-3 rounded-lg border text-left transition-colors ${
            pdfToWordMode === 'visual'
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <p className="text-xs font-semibold text-slate-900 dark:text-white">
            Presisi Visual (Tata Letak Utuh)
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            Menyematkan halaman PDF beresolusi tinggi agar grafik dan stempel tetap 100% persis.
          </p>
        </button>
      </div>
    </div>
  );

  const mobileTools: MobileDockTool[] =
    direction === 'word-to-pdf'
      ? [
          {
            id: 'paper',
            label: 'Nama & Kertas',
            icon: FileText,
            content: renderWordToPdfPaperControls(),
          },
          {
            id: 'typography',
            label: 'Huruf & Margin',
            icon: Type,
            content: renderWordToPdfTypographyControls(),
          },
          {
            id: 'info',
            label: 'Info Dokumen',
            icon: Info,
            disabled: !wordDoc,
            content: wordDoc ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                    {wordDoc.fileName}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {wordDoc.wordCount} kata · {wordDoc.tableCount} tabel · {formatFileSize(wordDoc.fileSize)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setWordDoc(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 text-xs font-semibold"
                >
                  Tutup
                </button>
              </div>
            ) : null,
          },
        ]
      : [
          {
            id: 'mode',
            label: 'Mode & Nama',
            icon: SlidersHorizontal,
            content: renderPdfToWordControls(),
          },
          {
            id: 'info',
            label: 'Info PDF',
            icon: Info,
            disabled: !pdfDoc,
            content: pdfDoc ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                    {pdfDoc.fileName}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    {pdfDoc.numPages} hal · {pdfDoc.totalWords} kata · {formatFileSize(pdfDoc.fileSize)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPdfDoc(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 text-xs font-semibold"
                >
                  Tutup
                </button>
              </div>
            ) : null,
          },
        ];

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 h-full overflow-hidden"
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files') ||
          e.dataTransfer.types.includes(DRIVE_DRAG_MIME)
        ) {
          e.preventDefault();
          setIsDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) {
          await handleIncomingFile(file);
          return;
        }
        try {
          setLoadingState({ percent: 15, label: 'Mengunduh file dari Google Drive...' });
          const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
          if (driveFiles && driveFiles.length > 0) {
            await handleIncomingFile(driveFiles[0]);
          } else {
            setLoadingState(null);
          }
        } catch (err) {
          setLoadingState(null);
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Gagal mengimpor file dari Google Drive.'
          );
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={
          direction === 'word-to-pdf'
            ? '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,.pdf'
            : 'application/pdf,.pdf,.docx'
        }
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleIncomingFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* MAIN VIEWPORT: Live Document Preview (Pinned on Mobile) */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full relative canvas-desk-bg overflow-hidden">
        {/* Toolbar */}
        <div className="min-h-11 px-3 sm:px-4 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setDirection('word-to-pdf');
                  setMobileToolId(null);
                }}
                className={`px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  direction === 'word-to-pdf'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Word ke PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  setDirection('pdf-to-word');
                  setMobileToolId(null);
                }}
                className={`px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  direction === 'pdf-to-word'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                PDF ke Word
              </button>
            </div>

            {direction === 'word-to-pdf' && wordDoc && (
              <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate max-w-[220px]">
                {wordDoc.fileName} · {wordDoc.wordCount} kata
              </span>
            )}
            {direction === 'pdf-to-word' && pdfDoc && (
              <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate max-w-[220px]">
                {pdfDoc.fileName} · {pdfDoc.numPages} hal
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleDrive}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                driveOpen
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Google Drive</span>
              <span className="sm:hidden">Drive</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Buka File</span>
            </button>
          </div>
        </div>

        {/* Export Progress Bar (Inline below toolbar when busy) */}
        {exportProgress && (
          <div className="px-4 py-1.5 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex items-center gap-3 text-xs shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <span className="text-blue-800 dark:text-blue-200 font-medium truncate">
              {exportProgress.label}
            </span>
            <div className="w-24 h-1.5 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden ml-auto shrink-0">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{ width: `${exportProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Drag Overlay */}
        {isDragging && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Lepaskan file Word (.docx) atau PDF (.pdf) di sini
              </p>
            </div>
          </div>
        )}

        {/* Viewport Body */}
        <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-6">
          {loadingState ? (
            <div className="h-full min-h-[260px] flex items-center justify-center">
              <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3 text-center">
                <Loader2 className="w-7 h-7 text-blue-600 dark:text-blue-400 animate-spin mx-auto" />
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  {loadingState.label}
                </p>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${loadingState.percent}%` }}
                  />
                </div>
              </div>
            </div>
          ) : direction === 'word-to-pdf' ? (
            !wordDoc ? (
              <div className="h-full min-h-[260px] flex items-center justify-center">
                <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-6 sm:p-10 text-center">
                  <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                    <ArrowLeftRight className="w-6 h-6" />
                  </div>
                  <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white text-balance">
                    Konversi Word (.docx) ke PDF Siap Cetak
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                    Mempertahankan tabel, penomoran, garis tanda tangan, rata kanan/tengah, dan tipografi Word dengan presisi tinggi.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Pilih File Word (.docx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleDrive}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <HardDrive className="w-4 h-4" />
                      <span>Google Drive</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLoadSampleWord()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      <span>Contoh Word</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center">
                <div className="w-full max-w-3xl flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
                  <span>
                    Pratinjau ({wordSettings.pageSize.toUpperCase()} ·{' '}
                    {wordSettings.orientation === 'portrait' ? 'Potret' : 'Lanskap'})
                  </span>
                  <span className="font-mono tabular-nums">
                    {Math.round(previewPaperDims.width)} × {Math.round(previewPaperDims.height)} mm
                  </span>
                </div>
                <div
                  className={`w-full bg-white paper-shadow border border-slate-200/90 dark:border-slate-700 transition-all ${FONT_CSS_MAP[wordSettings.fontFamily]}`}
                  style={{
                    maxWidth: wordSettings.orientation === 'landscape' ? '860px' : '680px',
                    minHeight: '420px',
                    padding: `${Math.round(wordSettings.marginMm * 1.9)}px`,
                  }}
                >
                  {wordDoc.blocks.length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-16">
                      Dokumen Word tidak memiliki teks atau elemen yang dapat ditampilkan.
                    </p>
                  ) : (
                    wordDoc.blocks.map((block, idx) =>
                      renderDocBlockPreview(block, idx, wordSettings.fontScale)
                    )
                  )}
                </div>
              </div>
            )
          ) : !pdfDoc ? (
            <div className="h-full min-h-[260px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-6 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <FileText className="w-6 h-6" />
                </div>
                <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white text-balance">
                  Ubah Dokumen PDF Menjadi File Word (.docx)
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Tabel, penomoran 1/A/B/C, garis tanda tangan, rata kanan/tengah, font, bold &amp; miring dipertahankan rapi saat dikonversi ke Word.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih File PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleDrive}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <HardDrive className="w-4 h-4" />
                    <span>Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLoadSamplePdf()}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <span>Contoh PDF</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-4">
              {pdfDoc.pages.map((page) => {
                const isLandscapePage = page.widthPt > page.heightPt + 2;
                return (
                  <div
                    key={page.pageNumber}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden grid grid-cols-1 md:grid-cols-[200px_1fr]"
                  >
                    <div className="p-3 sm:p-4 bg-slate-100/80 dark:bg-slate-900/70 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center gap-2">
                      <img
                        src={page.thumbnailUrl}
                        alt={`Halaman ${page.pageNumber}`}
                        className="max-h-40 sm:max-h-48 max-w-full object-contain paper-shadow bg-white"
                      />
                      <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          Hal {page.pageNumber} · {page.wordCount} kata
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-sans font-medium text-slate-700 dark:text-slate-300">
                          {isLandscapePage ? 'Lanskap' : 'Potret'}
                        </span>
                      </div>
                    </div>
                    <div className="p-3 sm:p-4 space-y-2 max-h-64 overflow-y-auto">
                      {pdfToWordMode === 'visual' ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          Mode <strong>Presisi Visual</strong> aktif — halaman {page.pageNumber} ({isLandscapePage ? 'Lanskap' : 'Potret'}) akan dirender pada resolusi tinggi (2×) agar tata letak, teks Arab, tabel, gambar &amp; logo tetap 100% akurat.
                        </p>
                      ) : page.paragraphs.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          Halaman ini tidak memiliki teks digital. Halaman akan disematkan otomatis sebagai gambar tajam di file Word.
                        </p>
                      ) : (
                        page.paragraphs.map((para, pIdx) => {
                          if (para.kind === 'banner' && para.bannerLines) {
                            return (
                              <div
                                key={pIdx}
                                className={`my-2 flex items-center gap-3 ${
                                  para.borderBottom
                                    ? 'pb-2 border-b border-slate-400 dark:border-slate-600'
                                    : ''
                                }`}
                              >
                                {para.bannerLeftImage?.dataUrl ? (
                                  <img
                                    src={para.bannerLeftImage.dataUrl}
                                    alt="Logo Kop"
                                    className="max-h-14 max-w-[72px] shrink-0 object-contain rounded bg-white p-0.5"
                                  />
                                ) : (
                                  para.bannerRightImage && <div className="w-[56px] shrink-0" />
                                )}
                                <div className="flex-1 min-w-0 space-y-0.5">
                                  {para.bannerLines.map((bl, blIdx) => (
                                    <p
                                      key={blIdx}
                                      dir={bl.isRtl ? 'rtl' : undefined}
                                      className={`${getAlignClass(bl.align || 'center')} ${
                                        bl.isHeading
                                          ? 'text-xs font-bold text-slate-900 dark:text-white'
                                          : 'text-[11px] text-slate-700 dark:text-slate-300 leading-snug'
                                      }`}
                                    >
                                      {bl.runs && bl.runs.length > 0
                                        ? bl.runs.map((r, rIdx) => (
                                            <span
                                              key={rIdx}
                                              className={`${
                                                r.fontFamily ? RUN_FONT_CSS_MAP[r.fontFamily] : ''
                                              } ${r.bold ? 'font-bold' : ''} ${
                                                r.italic ? 'italic' : ''
                                              } ${r.underline ? 'underline' : ''}`}
                                            >
                                              {r.text}
                                            </span>
                                          ))
                                        : bl.text}
                                    </p>
                                  ))}
                                </div>
                                {para.bannerRightImage?.dataUrl ? (
                                  <img
                                    src={para.bannerRightImage.dataUrl}
                                    alt="Logo Kop"
                                    className="max-h-14 max-w-[72px] shrink-0 object-contain rounded bg-white p-0.5"
                                  />
                                ) : (
                                  para.bannerLeftImage && <div className="w-[56px] shrink-0" />
                                )}
                              </div>
                            );
                          }
                          if (para.kind === 'image' && para.imageDataUrl) {
                            return (
                              <div
                                key={pIdx}
                                className={`my-2 flex ${
                                  para.align === 'right'
                                    ? 'justify-end'
                                    : para.align === 'center'
                                    ? 'justify-center'
                                    : 'justify-start'
                                }`}
                              >
                                <img
                                  src={para.imageDataUrl}
                                  alt="Gambar / Logo PDF"
                                  className="max-h-24 max-w-[220px] object-contain rounded border border-slate-200/80 dark:border-slate-700 bg-white p-0.5"
                                />
                              </div>
                            );
                          }
                          if (para.kind === 'hr') {
                            return (
                              <hr
                                key={pIdx}
                                style={{ width: `${para.hrWidthPct ?? 35}%` }}
                                className={`my-2 border-slate-400 ${
                                  para.hrAlign === 'right'
                                    ? 'ml-auto'
                                    : para.hrAlign === 'center'
                                    ? 'mx-auto'
                                    : 'mr-auto'
                                }`}
                              />
                            );
                          }
                          if (para.kind === 'table' && para.tableRows) {
                            return (
                              <div key={pIdx} className="overflow-x-auto my-2">
                                <table
                                  className={`w-full text-[11px] border-collapse ${
                                    para.tableHasBorders !== false
                                      ? 'border border-slate-300 dark:border-slate-700'
                                      : ''
                                  }`}
                                >
                                  <tbody>
                                    {para.tableRows.map((row, rI) => (
                                      <tr key={rI}>
                                        {row.map((cell, cI) => (
                                          <td
                                            key={cI}
                                            dir={cell.isRtl ? 'rtl' : undefined}
                                            className={`px-2 py-1 whitespace-pre-line align-middle ${getAlignClass(
                                              cell.align
                                            )} ${
                                              cell.isHeader ? 'font-semibold bg-slate-50/70 dark:bg-slate-800/50' : ''
                                            } ${
                                              para.tableHasBorders !== false
                                                ? 'border border-slate-300 dark:border-slate-700'
                                                : ''
                                            }`}
                                          >
                                            {cell.imageDataUrl ? (
                                              <img
                                                src={cell.imageDataUrl}
                                                alt="Teks Arab"
                                                className="max-h-10 max-w-full object-contain inline-block"
                                              />
                                            ) : (
                                              cell.text
                                            )}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          }
                          return (
                            <p
                              key={pIdx}
                              dir={para.isRtl ? 'rtl' : undefined}
                              className={`${getAlignClass(para.align)} ${
                                para.borderBottom
                                  ? 'pb-1 border-b border-slate-400 dark:border-slate-600'
                                  : ''
                              } ${
                                para.isHeading
                                  ? 'text-sm font-semibold text-slate-900 dark:text-white'
                                  : 'text-xs text-slate-700 dark:text-slate-300 leading-relaxed'
                              }`}
                            >
                              {para.runs && para.runs.length > 0
                                ? para.runs.map((r, rIdx) => (
                                    <span
                                      key={rIdx}
                                      className={`${
                                        r.fontFamily ? RUN_FONT_CSS_MAP[r.fontFamily] : ''
                                      } ${r.bold ? 'font-bold' : ''} ${
                                        r.italic ? 'italic' : ''
                                      } ${r.underline ? 'underline' : ''}`}
                                    >
                                      {r.text}
                                    </span>
                                  ))
                                : para.text}
                            </p>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* DESKTOP RIGHT INSPECTOR */}
      <aside className="hidden lg:flex w-[305px] xl:w-[325px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {direction === 'word-to-pdf' ? 'Pengaturan Word ke PDF' : 'Pengaturan PDF ke Word'}
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {direction === 'word-to-pdf' ? (
            <>
              {wordDoc && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {wordDoc.fileName}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                        {wordDoc.wordCount} kata · {wordDoc.tableCount} tabel ·{' '}
                        {formatFileSize(wordDoc.fileSize)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWordDoc(null)}
                      title="Tutup dokumen"
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {renderWordToPdfPaperControls()}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                {renderWordToPdfTypographyControls()}
              </div>
            </>
          ) : (
            <>
              {pdfDoc && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {pdfDoc.fileName}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                        {pdfDoc.numPages} hal · {pdfDoc.totalWords} kata ·{' '}
                        {formatFileSize(pdfDoc.fileSize)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPdfDoc(null)}
                      title="Tutup dokumen"
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {renderPdfToWordControls()}
            </>
          )}

          {applyWatermark && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug bg-amber-50/70 dark:bg-amber-950/30 p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900">
              Versi Gratis menyertakan watermark HSN di sudut bawah hasil ekspor.
            </p>
          )}
        </div>
      </aside>

      {/* MOBILE BOTTOM SLIDEABLE TOOL DOCK */}
      <MobileToolDock
        tools={mobileTools}
        activeToolId={mobileToolId}
        onSelectTool={setMobileToolId}
      />
    </div>
  );
}
