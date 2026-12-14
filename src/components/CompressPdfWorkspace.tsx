import React, { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  CloudUpload,
  Download,
  FileDown,
  FileText,
  HardDrive,
  Loader2,
  Minimize2,
  SlidersHorizontal,
  Square,
  Upload,
} from 'lucide-react';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { formatFileSize, sanitizeFileName } from '../utils/paperSizes';
import {
  CompressedPdfResult,
  COMPRESSION_PRESETS,
  CompressionPresetId,
  compressPdfDocument,
} from '../utils/pdfCompressor';
import {
  LoadedPdfDocument,
  loadPdfForExtraction,
  triggerBlobDownload,
} from '../utils/pdfExtractor';
import { generateSamplePdfBuffer } from '../utils/sampleAssets';
import { PendingDriveUpload } from './DriveUploadConfirmModal';

interface CompressPdfWorkspaceProps {
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDrivePdf: File | null;
  onConsumeDrivePdf: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function CompressPdfWorkspace({
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingDrivePdf,
  onConsumeDrivePdf,
  onNotify,
}: CompressPdfWorkspaceProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedPdfDocument | null>(null);
  const [preset, setPreset] = useState<CompressionPresetId>('balanced');
  const [dpi, setDpi] = useState<number>(COMPRESSION_PRESETS.balanced.dpi);
  const [jpegQuality, setJpegQuality] = useState<number>(
    COMPRESSION_PRESETS.balanced.jpegQuality
  );
  const [grayscale, setGrayscale] = useState<boolean>(false);
  const [outputName, setOutputName] = useState<string>('dokumen-terkompres');

  const [isDragging, setIsDragging] = useState(false);
  const [loadingState, setLoadingState] = useState<{ percent: number; label: string } | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [compressProgress, setCompressProgress] = useState<{
    percent: number;
    label: string;
  } | null>(null);
  const [lastResult, setLastResult] = useState<CompressedPdfResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const processPdfBuffer = async (buffer: ArrayBuffer, fileName: string, fileSize: number) => {
    setLoadingState({ percent: 12, label: 'Membaca dokumen PDF...' });
    setLastResult(null);
    try {
      const result = await loadPdfForExtraction(buffer, fileName, fileSize, (percent, label) => {
        setLoadingState({ percent, label });
      });
      setLoadedPdf(result);
      const base = fileName.replace(/\.pdf$/i, '');
      setOutputName(`${base}-kompres`);
      onNotify('success', `${fileName} (${result.numPages} halaman) siap dikompres.`);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error
          ? `Gagal membuka PDF: ${err.message}`
          : 'File PDF tidak valid atau terenkripsi.'
      );
    } finally {
      setLoadingState(null);
    }
  };

  const handleFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      onNotify('error', 'Harap pilih file berformat PDF (.pdf).');
      return;
    }
    const buffer = await file.arrayBuffer();
    await processPdfBuffer(buffer, file.name, file.size);
  };

  useEffect(() => {
    if (incomingDrivePdf) {
      const f = incomingDrivePdf;
      onConsumeDrivePdf();
      void handleFile(f);
    }
  }, [incomingDrivePdf, onConsumeDrivePdf]);

  const handleSelectPreset = (next: Exclude<CompressionPresetId, 'custom'>) => {
    const cfg = COMPRESSION_PRESETS[next];
    setPreset(next);
    setDpi(cfg.dpi);
    setJpegQuality(cfg.jpegQuality);
    setGrayscale(cfg.grayscale);
    setLastResult(null);
  };

  const togglePage = (pageNumber: number) => {
    setLoadedPdf((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        pages: prev.pages.map((p) =>
          p.pageNumber === pageNumber ? { ...p, selected: !p.selected } : p
        ),
      };
    });
    setLastResult(null);
  };

  const selectAllPages = (selected: boolean) => {
    setLoadedPdf((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        pages: prev.pages.map((p) => ({ ...p, selected })),
      };
    });
    setLastResult(null);
  };

  const selectedPageNumbers = loadedPdf
    ? loadedPdf.pages.filter((p) => p.selected).map((p) => p.pageNumber)
    : [];

  const runCompression = async (downloadImmediately: boolean) => {
    if (!loadedPdf || compressing) return;
    if (selectedPageNumbers.length === 0) {
      onNotify('error', 'Pilih minimal 1 halaman untuk dikompres.');
      return;
    }

    setCompressing(true);
    setCompressProgress({ percent: 5, label: 'Memulai kompresi PDF...' });
    try {
      const result = await compressPdfDocument(
        loadedPdf.doc,
        selectedPageNumbers,
        loadedPdf.fileSize,
        {
          dpi,
          jpegQuality,
          grayscale,
          fileName: outputName,
        },
        (percent, label) => setCompressProgress({ percent, label })
      );
      setLastResult(result);

      if (downloadImmediately) {
        triggerBlobDownload(result.blob, result.fileName);
        onNotify(
          'success',
          result.savedPercent > 0
            ? `Berhasil mengompres ${result.pageCount} halaman (hemat ${result.savedPercent}%, menjadi ${formatFileSize(result.compressedSize)}).`
            : `PDF selesai diproses (${formatFileSize(result.compressedSize)}).`
        );
      } else {
        onNotify(
          'success',
          result.savedPercent > 0
            ? `Estimasi hasil: ${formatFileSize(result.compressedSize)} (hemat ${result.savedPercent}%).`
            : `Ukuran hasil: ${formatFileSize(result.compressedSize)}. Coba turunkan DPI atau kualitas untuk ukuran lebih kecil.`
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengompres PDF.');
    } finally {
      setCompressing(false);
      setCompressProgress(null);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.types.includes(DRIVE_DRAG_MIME)) {
      try {
        const files = await resolveDroppedDriveFiles(e.dataTransfer);
        const pdf = files?.find(
          (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
        );
        if (pdf) {
          await handleFile(pdf);
        } else {
          onNotify('info', 'Pilih atau seret file PDF dari Google Drive.');
        }
      } catch (err) {
        onNotify(
          'error',
          err instanceof Error ? err.message : 'Gagal mengambil file dari Google Drive.'
        );
      }
      return;
    }

    const files = Array.from(e.dataTransfer.files);
    if (files[0]) {
      await handleFile(files[0]);
    }
  };

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 lg:h-full lg:overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = '';
        }}
      />

      {/* CENTER CANVAS */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 lg:h-full relative canvas-desk-bg">
        {/* Top Toolbar */}
        <div className="min-h-12 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300 min-w-0">
            <Minimize2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-white truncate">
              {loadedPdf ? loadedPdf.fileName : 'Kompres Ukuran PDF'}
            </span>
            {loadedPdf && (
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                ({formatFileSize(loadedPdf.fileSize)} · {loadedPdf.numPages} hal)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {loadedPdf && (
              <>
                <button
                  type="button"
                  onClick={() => selectAllPages(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Semua
                </button>
                <button
                  type="button"
                  onClick={() => selectAllPages(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Square className="w-3.5 h-3.5" />
                  Kosongkan
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Ganti PDF
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onToggleDrive}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                driveOpen
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Google Drive</span>
            </button>
          </div>
        </div>

        {isDragging && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 backdrop-blur-[2px] border-2 border-dashed border-blue-600 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 mx-auto mb-2" />
              <p className="text-sm font-semibold">Lepaskan file PDF di sini untuk dikompres</p>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 min-h-0 overflow-auto p-5 sm:p-7">
          {loadingState ? (
            <div className="h-full min-h-[360px] flex items-center justify-center">
              <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin mx-auto" />
                <p className="text-sm font-semibold">{loadingState.label}</p>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${loadingState.percent}%` }}
                  />
                </div>
              </div>
            </div>
          ) : !loadedPdf ? (
            <div className="h-full min-h-[420px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#111827]/95 p-8 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <FileDown className="w-6 h-6" />
                </div>
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Kompres Ukuran File PDF
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Perkecil ukuran berkas PDF agar ringan dikirim via WhatsApp, email, atau diunggah ke portal pendaftaran tanpa keluar browser.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih File PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleDrive}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium"
                  >
                    <HardDrive className="w-4 h-4" />
                    <span>Dari Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const sample = generateSamplePdfBuffer();
                      void processPdfBuffer(sample.buffer, sample.fileName, sample.size);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>PDF Contoh</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5 max-w-5xl mx-auto">
              {/* Compression Result Summary Bar */}
              {lastResult && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-5 text-xs">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Ukuran Awal</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums text-sm">
                        {formatFileSize(lastResult.originalSize)}
                      </span>
                    </div>
                    <span className="text-slate-400 font-bold">→</span>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Hasil Kompres</span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300 tabular-nums text-sm">
                        {formatFileSize(lastResult.compressedSize)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Efisiensi</span>
                      <span className="font-mono font-bold text-blue-600 dark:text-blue-400 tabular-nums text-sm">
                        {lastResult.savedPercent > 0
                          ? `Hemat ${lastResult.savedPercent}%`
                          : 'Sudah optimal'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(lastResult.blob, lastResult.fileName)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh Hasil Ini
                  </button>
                </div>
              )}

              {/* Page Thumbnails Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                {loadedPdf.pages.map((page) => (
                  <button
                    key={page.pageNumber}
                    type="button"
                    onClick={() => togglePage(page.pageNumber)}
                    className={`group text-left rounded-xl border p-2.5 bg-white dark:bg-slate-900 transition-all ${
                      page.selected
                        ? 'border-blue-600 ring-2 ring-blue-600/20'
                        : 'border-slate-200 dark:border-slate-800 opacity-60 hover:opacity-100'
                    }`}
                  >
                    <div className="aspect-[3/4] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
                      <img
                        src={page.thumbnailUrl}
                        alt={`Halaman ${page.pageNumber}`}
                        className={`w-full h-full object-contain ${grayscale ? 'grayscale' : ''}`}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                        Hal {page.pageNumber}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          page.selected
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {page.selected ? 'Ikut' : 'Lewati'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* RIGHT SIDEBAR */}
      <aside className="w-full lg:w-80 xl:w-[340px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col lg:h-full lg:min-h-0 shrink-0">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Pengaturan Kompresi PDF
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Nama File Output
            </label>
            <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
              <input
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="flex-1 px-3 py-2 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
              />
              <span className="px-2.5 text-xs font-mono text-slate-400">.pdf</span>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tingkat Kompresi
            </span>
            <div className="space-y-2">
              {(['light', 'balanced', 'extreme'] as const).map((key) => {
                const cfg = COMPRESSION_PRESETS[key];
                const active = preset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectPreset(key)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/35'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {cfg.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {cfg.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  Resolusi Render (DPI)
                </span>
                <span className="font-mono font-semibold tabular-nums">{dpi} DPI</span>
              </div>
              <input
                type="range"
                min={72}
                max={220}
                step={4}
                value={dpi}
                onChange={(e) => {
                  setPreset('custom');
                  setDpi(Number(e.target.value));
                  setLastResult(null);
                }}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  Kualitas Gambar
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {Math.round(jpegQuality * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={35}
                max={95}
                step={5}
                value={Math.round(jpegQuality * 100)}
                onChange={(e) => {
                  setPreset('custom');
                  setJpegQuality(Number(e.target.value) / 100);
                  setLastResult(null);
                }}
                className="w-full accent-blue-600"
              />
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ubah ke Hitam-Putih (Grayscale)
              </span>
              <input
                type="checkbox"
                checked={grayscale}
                onChange={(e) => {
                  setGrayscale(e.target.checked);
                  setLastResult(null);
                }}
                className="w-4 h-4 rounded accent-blue-600"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={!loadedPdf || compressing || selectedPageNumbers.length === 0}
            onClick={() => void runCompression(false)}
            className="w-full py-2 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100/80 dark:hover:bg-blue-900/40 disabled:opacity-45 text-blue-700 dark:text-blue-300 text-xs font-semibold transition-colors"
          >
            Hitung &amp; Uji Ukuran Kompresi
          </button>
        </div>

        {/* Sticky Primary Export Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0 sticky bottom-0 z-10">
          {compressProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span className="truncate">{compressProgress.label}</span>
                <span className="font-mono tabular-nums">{compressProgress.percent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${compressProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!loadedPdf || compressing || selectedPageNumbers.length === 0}
            onClick={() => void runCompression(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {compressing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Mengompres PDF...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Unduh PDF Kompres ({selectedPageNumbers.length} Hal)</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!loadedPdf || compressing || selectedPageNumbers.length === 0}
            onClick={() => {
              if (!loadedPdf) return;
              onRequestDriveUpload({
                defaultFileName: sanitizeFileName(outputName || 'dokumen-kompres', 'pdf'),
                mimeType: 'application/pdf',
                description: `PDF hasil kompres (${selectedPageNumbers.length} halaman) akan dibuat dan diunggah ke folder Google Drive "${activeDriveFolder.name}".`,
                buildBlob: async (onProg) => {
                  const res = await compressPdfDocument(
                    loadedPdf.doc,
                    selectedPageNumbers,
                    loadedPdf.fileSize,
                    { dpi, jpegQuality, grayscale, fileName: outputName },
                    onProg
                  );
                  return {
                    blob: res.blob,
                    fileName: res.fileName,
                    mimeType: 'application/pdf',
                  };
                },
              });
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
          >
            <CloudUpload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">Unggah ke Drive ({activeDriveFolder.name})</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
