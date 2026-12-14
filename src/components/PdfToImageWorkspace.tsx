import React, { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  CloudUpload,
  Download,
  Eye,
  FileArchive,
  FileText,
  HardDrive,
  Loader2,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { ExportImageFormat, PdfToImageSettings } from '../types/pdf';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { formatFileSize, sanitizeFileName } from '../utils/paperSizes';
import {
  buildSelectedPagesExportBlob,
  downloadSelectedPagesAsZip,
  downloadSinglePdfPage,
  getMimeFromFormat,
  LoadedPdfDocument,
  loadPdfForExtraction,
  renderPdfPageToBlob,
} from '../utils/pdfExtractor';
import { generateSamplePdfBuffer } from '../utils/sampleAssets';
import { PendingDriveUpload } from './DriveUploadConfirmModal';

interface PdfToImageWorkspaceProps {
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDrivePdf: File | null;
  onConsumeDrivePdf: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  directionSwitcher?: React.ReactNode;
  applyWatermark?: boolean;
}

const DEFAULT_PDF_SETTINGS: PdfToImageSettings = {
  format: 'png',
  scale: 2,
  quality: 0.92,
};

const SCALE_OPTIONS = [
  { value: 1, label: '1×', dpi: '72 DPI' },
  { value: 2, label: '2×', dpi: '144 DPI' },
  { value: 3, label: '3×', dpi: '216 DPI' },
  { value: 4, label: '4×', dpi: '300 DPI' },
];

export function PdfToImageWorkspace({
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingDrivePdf,
  onConsumeDrivePdf,
  onNotify,
  directionSwitcher,
  applyWatermark = false,
}: PdfToImageWorkspaceProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedPdfDocument | null>(null);
  const [settings, setSettings] = useState<PdfToImageSettings>(DEFAULT_PDF_SETTINGS);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingState, setLoadingState] = useState<{ percent: number; label: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ percent: number; label: string } | null>(
    null
  );
  const [downloadingPage, setDownloadingPage] = useState<number | null>(null);

  // Lightbox preview state
  const [previewModal, setPreviewModal] = useState<{
    pageNumber: number;
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [loadingPreviewPage, setLoadingPreviewPage] = useState<number | null>(null);
  const [lastClickedPage, setLastClickedPage] = useState<number | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pageCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const justFinishedMarqueeRef = useRef(false);

  const processPdfBuffer = async (buffer: ArrayBuffer, fileName: string, fileSize: number) => {
    setLoadingState({ percent: 10, label: 'Membaca struktur PDF...' });
    try {
      const result = await loadPdfForExtraction(buffer, fileName, fileSize, (percent, label) => {
        setLoadingState({ percent, label });
      });
      setLoadedPdf(result);
      onNotify('success', `${fileName} (${result.numPages} halaman) siap diekstrak ke gambar.`);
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

  const handleLoadSamplePdf = async () => {
    const sample = generateSamplePdfBuffer();
    await processPdfBuffer(sample.buffer, sample.fileName, sample.size);
  };

  const togglePageSelection = (pageNumber: number, e?: React.MouseEvent) => {
    if (justFinishedMarqueeRef.current) return;

    if (e?.shiftKey && lastClickedPage !== null) {
      const low = Math.min(lastClickedPage, pageNumber);
      const high = Math.max(lastClickedPage, pageNumber);
      setLoadedPdf((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) =>
            p.pageNumber >= low && p.pageNumber <= high ? { ...p, selected: true } : p
          ),
        };
      });
      setLastClickedPage(pageNumber);
      return;
    }

    setLoadedPdf((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        pages: prev.pages.map((p) =>
          p.pageNumber === pageNumber ? { ...p, selected: !p.selected } : p
        ),
      };
    });
    setLastClickedPage(pageNumber);
  };

  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !loadedPdf || loadedPdf.pages.length === 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const initialSelected = new Set(
      loadedPdf.pages.filter((p) => p.selected).map((p) => p.pageNumber)
    );
    let draggingBox = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!draggingBox) {
        if (Math.hypot(dx, dy) < 6) return;
        draggingBox = true;
      }

      const left = Math.min(startX, moveEvent.clientX);
      const top = Math.min(startY, moveEvent.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      setMarqueeRect({ left, top, width, height });

      const selBox = { left, right: left + width, top, bottom: top + height };
      const hitPages = new Set<number>();
      pageCardRefs.current.forEach((el, pageNum) => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const intersects = !(
          selBox.right < r.left ||
          selBox.left > r.right ||
          selBox.bottom < r.top ||
          selBox.top > r.bottom
        );
        if (intersects) hitPages.add(pageNum);
      });

      setLoadedPdf((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            selected: additive
              ? initialSelected.has(p.pageNumber) || hitPages.has(p.pageNumber)
              : hitPages.has(p.pageNumber),
          })),
        };
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      if (draggingBox) {
        setMarqueeRect(null);
        justFinishedMarqueeRef.current = true;
        setTimeout(() => {
          justFinishedMarqueeRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const setBatchSelection = (mode: 'all' | 'none' | 'odd' | 'even') => {
    setLoadedPdf((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        pages: prev.pages.map((p) => ({
          ...p,
          selected:
            mode === 'all'
              ? true
              : mode === 'none'
              ? false
              : mode === 'odd'
              ? p.pageNumber % 2 === 1
              : p.pageNumber % 2 === 0,
        })),
      };
    });
  };

  const handleOpenLightbox = async (pageNumber: number) => {
    if (!loadedPdf) return;
    setLoadingPreviewPage(pageNumber);
    try {
      const rendered = await renderPdfPageToBlob(loadedPdf.doc, pageNumber, {
        format: 'png',
        scale: Math.min(2.5, Math.max(1.8, settings.scale)),
        quality: 0.95,
      });
      setPreviewModal({
        pageNumber,
        dataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
      });
    } catch {
      onNotify('error', 'Gagal memuat pratinjau resolusi tinggi.');
    } finally {
      setLoadingPreviewPage(null);
    }
  };

  const handleSingleDownload = async (pageNumber: number) => {
    if (!loadedPdf || downloadingPage !== null) return;
    setDownloadingPage(pageNumber);
    try {
      await downloadSinglePdfPage(
        loadedPdf.doc,
        pageNumber,
        loadedPdf.fileName,
        settings,
        applyWatermark
      );
      onNotify('success', `Halaman ${pageNumber} berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengunduh halaman.');
    } finally {
      setDownloadingPage(null);
    }
  };

  const handleExportSelected = async () => {
    if (!loadedPdf || exporting) return;
    const selectedNums = loadedPdf.pages.filter((p) => p.selected).map((p) => p.pageNumber);
    if (selectedNums.length === 0) {
      onNotify('info', 'Pilih minimal satu halaman untuk diekspor.');
      return;
    }

    if (selectedNums.length === 1) {
      await handleSingleDownload(selectedNums[0]);
      return;
    }

    setExporting(true);
    setExportProgress({ percent: 5, label: 'Memulai ekstraksi halaman...' });
    try {
      await downloadSelectedPagesAsZip(
        loadedPdf.doc,
        selectedNums,
        loadedPdf.fileName,
        settings,
        (percent, label) => {
          setExportProgress({ percent, label });
        },
        applyWatermark
      );
      onNotify('success', `${selectedNums.length} gambar berhasil dikemas dalam arsip ZIP.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengekspor arsip ZIP.');
    } finally {
      setTimeout(() => {
        setExporting(false);
        setExportProgress(null);
      }, 350);
    }
  };

  const selectedCount = loadedPdf ? loadedPdf.pages.filter((p) => p.selected).length : 0;
  const firstPage = loadedPdf?.pages[0];

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-[calc(100vh-3.5rem)] lg:h-full lg:min-h-0 lg:overflow-hidden"
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files') ||
          e.dataTransfer.types.includes(DRIVE_DRAG_MIME) ||
          e.dataTransfer.types.includes('text/uri-list')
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
          void handleFile(file);
          return;
        }
        try {
          setLoadingState({ percent: 12, label: 'Mengunduh PDF dari Google Drive...' });
          const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
          if (driveFiles && driveFiles.length > 0) {
            await handleFile(driveFiles[0]);
          } else {
            setLoadingState(null);
          }
        } catch (err) {
          setLoadingState(null);
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Gagal mengimpor PDF dari Google Drive.'
          );
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* MAIN VIEWPORT: Page Grid */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 lg:h-full relative canvas-desk-bg">
        {/* Toolbar */}
        <div className="min-h-12 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-400 min-w-0 flex-wrap">
            {directionSwitcher || (
              <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                Ekstrak PDF ke Gambar
              </span>
            )}
            {loadedPdf && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[240px]">{loadedPdf.fileName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {selectedCount}/{loadedPdf.numPages} dipilih
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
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
              <span>Google Drive</span>
            </button>

            {loadedPdf && (
              <>
                <button
                  type="button"
                  onClick={() => setBatchSelection('all')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Pilih Semua
                </button>
                <button
                  type="button"
                  onClick={() => setBatchSelection('none')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Batal Pilih
                </button>
                <button
                  type="button"
                  onClick={() => setBatchSelection('odd')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Ganjil
                </button>
                <button
                  type="button"
                  onClick={() => setBatchSelection('even')}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Genap
                </button>
              </>
            )}
          </div>
        </div>

        {/* Drag Overlay */}
        {isDragging && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Lepaskan file PDF di sini
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Semua halaman akan langsung dirender sebagai pratinjau
              </p>
            </div>
          </div>
        )}

        {/* Viewport Body — supports Mouse Drag-Box (Marquee) Selection */}
        <div
          onPointerDown={handleGridPointerDown}
          className="flex-1 min-h-0 overflow-auto p-6 sm:p-8 select-none"
        >
          {loadingState ? (
            <div className="h-full min-h-[400px] flex items-center justify-center">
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
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {loadingState.percent}%
                </p>
              </div>
            </div>
          ) : !loadedPdf ? (
            <div className="h-full min-h-[420px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-8 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <FileText className="w-6 h-6" />
                </div>
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
                  Ubah Halaman PDF Menjadi Gambar Tajam
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Seret dokumen PDF Anda ke sini untuk melihat setiap halaman dan mengekspornya ke PNG, JPEG, atau WebP hingga 300 DPI.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih File PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={onToggleDrive}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <HardDrive className="w-4 h-4" />
                    <span>Dari Google Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSamplePdf}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <span>Muat Contoh</span>
                  </button>
                </div>
                <p className="mt-5 text-xs text-slate-400 dark:text-slate-500">
                  Ekspor satuan atau massal (.ZIP) · Aman & diproses lokal di browser
                </p>
              </div>
            </div>
          ) : (
            <div className="max-w-[1200px] mx-auto space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tips: Seret kotak mouse di area halaman untuk memilih banyak halaman sekaligus, atau tahan Shift lalu klik untuk seleksi rentang.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                {loadedPdf.pages.map((page) => {
                  const isBusy = downloadingPage === page.pageNumber;
                  const isPreviewBusy = loadingPreviewPage === page.pageNumber;
                  const outW = Math.round(page.widthPt * settings.scale);
                  const outH = Math.round(page.heightPt * settings.scale);

                  return (
                    <div
                      key={page.pageNumber}
                      ref={(el) => {
                        if (el) pageCardRefs.current.set(page.pageNumber, el);
                        else pageCardRefs.current.delete(page.pageNumber);
                      }}
                      className={`group rounded-xl border transition-colors bg-white dark:bg-[#111827] overflow-hidden flex flex-col ${
                        page.selected
                          ? 'border-blue-600 dark:border-blue-500 ring-1 ring-blue-600/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {/* Thumbnail Area */}
                      <div
                        onClick={(e) => togglePageSelection(page.pageNumber, e)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            togglePageSelection(page.pageNumber);
                          }
                        }}
                        className="relative p-4 bg-slate-100/80 dark:bg-slate-900/70 flex items-center justify-center aspect-[4/4.6] overflow-hidden cursor-pointer"
                      >
                        <img
                          src={page.thumbnailUrl}
                          alt={`Halaman ${page.pageNumber}`}
                          draggable={false}
                          className="max-w-full max-h-full object-contain paper-shadow bg-white pointer-events-none"
                        />

                        <div className="absolute top-3 left-3 p-1 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400">
                          {page.selected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </div>

                    {/* Footer Metadata & Actions */}
                    <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Halaman {page.pageNumber}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                          {outW} × {outH} px
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleOpenLightbox(page.pageNumber)}
                          disabled={isPreviewBusy}
                          title="Pratinjau ukuran penuh"
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          {isPreviewBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSingleDownload(page.pageNumber)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-xs font-medium transition-colors whitespace-nowrap"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>Unduh</span>
                        </button>
                      </div>
                    </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Floating Marquee Selection Box */}
        {marqueeRect && (
          <div
            className="fixed z-50 pointer-events-none border border-blue-500 bg-blue-500/15 dark:bg-blue-400/20 rounded-xs"
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.width,
              height: marqueeRect.height,
            }}
          />
        )}
      </main>

      {/* RIGHT INSPECTOR: Format, DPI, Quality & ZIP Export */}
      <aside className="w-full lg:w-[305px] xl:w-[325px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col min-h-0 lg:h-full lg:overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pengaturan Gambar
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {/* Active File Summary */}
          {loadedPdf && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {loadedPdf.fileName}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                    {loadedPdf.numPages} halaman · {formatFileSize(loadedPdf.fileSize)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLoadedPdf(null)}
                  title="Tutup dokumen"
                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                Ganti File PDF
              </button>
            </div>
          )}

          {/* Output Format */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Format Output
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(['png', 'jpeg', 'webp'] as ExportImageFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setSettings((s) => ({ ...s, format: fmt }))}
                  className={`py-1.5 rounded-md text-xs font-medium uppercase transition-colors ${
                    settings.format === fmt
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fmt === 'jpeg' ? 'JPG' : fmt}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {settings.format === 'png'
                ? 'PNG tanpa kompresi — paling tajam untuk teks & grafik.'
                : settings.format === 'jpeg'
                ? 'JPG ukuran ringan — cocok untuk berbagi cepat.'
                : 'WebP modern — tajam dengan ukuran file sangat kecil.'}
            </p>
          </div>

          {/* Resolution / Scale */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Resolusi Render
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {SCALE_OPTIONS.map((opt) => {
                const active = settings.scale === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, scale: opt.value }))}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold font-mono tabular-nums">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {opt.dpi}
                    </div>
                  </button>
                );
              })}
            </div>

            {firstPage && (
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-1">
                Estimasi ukuran Hal 1: {Math.round(firstPage.widthPt * settings.scale)} ×{' '}
                {Math.round(firstPage.heightPt * settings.scale)} px
              </p>
            )}
          </div>

          {/* Quality Slider (for JPG / WebP) */}
          {settings.format !== 'png' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Kualitas Kompresi
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {Math.round(settings.quality * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1}
                step={0.02}
                value={settings.quality}
                onChange={(e) => setSettings((s) => ({ ...s, quality: Number(e.target.value) }))}
                className="w-full accent-blue-600"
              />
            </div>
          )}
        </div>

        {/* Sticky Primary Export Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0 sticky bottom-0 z-10">
          {exportProgress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span className="truncate">{exportProgress.label}</span>
                <span className="font-mono tabular-nums">{exportProgress.percent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${exportProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {applyWatermark && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
              Versi Gratis menyertakan watermark HSN pada gambar hasil ekspor.
            </p>
          )}

          <button
            type="button"
            disabled={!loadedPdf || selectedCount === 0 || exporting}
            onClick={handleExportSelected}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {exporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Mengekspor...</span>
              </>
            ) : selectedCount > 1 ? (
              <>
                <FileArchive className="w-4 h-4" />
                <span>Unduh {selectedCount} Halaman (.ZIP)</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Unduh Gambar ({selectedCount} Hal)</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!loadedPdf || selectedCount === 0 || exporting}
            onClick={() => {
              if (!loadedPdf) return;
              const selectedNums = loadedPdf.pages
                .filter((p) => p.selected)
                .map((p) => p.pageNumber);
              if (selectedNums.length === 0) return;

              const cleanBase = loadedPdf.fileName.replace(/\.pdf$/i, '') || 'HSN-PDF';
              const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;
              const isSingle = selectedNums.length === 1;
              const defaultName = isSingle
                ? sanitizeFileName(
                    `${cleanBase}-hal-${String(selectedNums[0]).padStart(2, '0')}`,
                    ext
                  )
                : sanitizeFileName(`${cleanBase}-gambar`, 'zip');
              const mime = isSingle ? getMimeFromFormat(settings.format) : 'application/zip';

              onRequestDriveUpload({
                defaultFileName: defaultName,
                mimeType: mime,
                description: isSingle
                  ? `Halaman ${selectedNums[0]} akan diekspor sebagai gambar ${ext.toUpperCase()} dan diunggah langsung ke folder Google Drive yang sedang dibuka.`
                  : `${selectedNums.length} halaman terpilih akan dikemas sebagai arsip ZIP (${ext.toUpperCase()}) dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
                buildBlob: (onProg) =>
                  buildSelectedPagesExportBlob(
                    loadedPdf.doc,
                    selectedNums,
                    loadedPdf.fileName,
                    settings,
                    onProg,
                    applyWatermark
                  ),
              });
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
            title={`Unggah langsung ke ${activeDriveFolder.pathLabel}`}
          >
            <CloudUpload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">Unggah ke Drive ({activeDriveFolder.name})</span>
          </button>
        </div>
      </aside>

      {/* High-Resolution Lightbox Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-8"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] w-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span className="font-sans font-semibold text-slate-900 dark:text-white">
                  Pratinjau Halaman {previewModal.pageNumber}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {previewModal.width} × {previewModal.height} px
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSingleDownload(previewModal.pageNumber)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Unduh {settings.format.toUpperCase()}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModal(null)}
                  aria-label="Tutup pratinjau"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-6 canvas-desk-bg flex items-center justify-center">
              <img
                src={previewModal.dataUrl}
                alt={`Pratinjau Halaman ${previewModal.pageNumber}`}
                className="max-w-full max-h-[74vh] object-contain paper-shadow bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
