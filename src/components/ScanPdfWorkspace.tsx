import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CloudUpload,
  Copy,
  Crop,
  Download,
  HardDrive,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCw,
  ScanLine,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CropRect, PaperSizeKey } from '../types/pdf';
import {
  buildScannedPdfBlob,
  DEFAULT_SCAN_ADJUSTMENTS,
  processScannedImage,
  SCAN_FILTER_OPTIONS,
  ScanAdjustments,
  ScanFilterPreset,
  ScannedPageItem,
} from '../utils/documentScanner';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { createId, isImageFile, readImageFiles } from '../utils/imageLoader';
import { PAPER_SIZES, sanitizeFileName } from '../utils/paperSizes';
import { triggerBlobDownload } from '../utils/pdfExtractor';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { ImageCropModal } from './ImageCropModal';

interface ScanPdfWorkspaceProps {
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDriveFiles: File[];
  onConsumeDriveFiles: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ScanPdfWorkspace({
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingDriveFiles,
  onConsumeDriveFiles,
  onNotify,
}: ScanPdfWorkspaceProps) {
  const [pages, setPages] = useState<ScannedPageItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fileName, setFileName] = useState('hasil-scan-dokumen');
  const [paperSize, setPaperSize] = useState<Exclude<PaperSizeKey, 'custom'>>('a4');
  const [marginMm, setMarginMm] = useState(6);

  const [isDragging, setIsDragging] = useState(false);
  const [processingPage, setProcessingPage] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [croppingId, setCroppingId] = useState<string | null>(null);

  // Live Camera state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStarting, setCameraStarting] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPage = pages.find((p) => p.id === selectedId) ?? pages[0] ?? null;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  const startCamera = async (mode: 'environment' | 'user' = facingMode) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onNotify(
        'error',
        'Kamera langsung tidak didukung browser ini. Silakan unggah foto dokumen dari galeri.'
      );
      return;
    }
    setCameraStarting(true);
    try {
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setFacingMode(mode);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      onNotify(
        'error',
        'Izin kamera ditolak atau kamera tidak ditemukan. Anda tetap dapat mengunggah foto dokumen.'
      );
    } finally {
      setCameraStarting(false);
    }
  };

  const addRawDataUrlAsScan = async (sourceDataUrl: string, name: string) => {
    setProcessingPage(true);
    try {
      const processed = await processScannedImage(
        sourceDataUrl,
        0,
        undefined,
        DEFAULT_SCAN_ADJUSTMENTS
      );
      const item: ScannedPageItem = {
        id: createId('scan'),
        name,
        sourceDataUrl,
        processedDataUrl: processed.processedDataUrl,
        width: processed.width,
        height: processed.height,
        rotation: 0,
        adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
      };
      setPages((prev) => [...prev, item]);
      setSelectedId(item.id);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memproses foto pindaian.');
    } finally {
      setProcessingPage(false);
    }
  };

  const handleCaptureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const shotDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    await addRawDataUrlAsScan(shotDataUrl, `Scan-${pages.length + 1}.jpg`);
    onNotify('success', `Halaman Scan-${pages.length + 1} berhasil ditangkap.`);
  };

  const handleImageFiles = useCallback(
    async (files: File[]) => {
      const valid = files.filter((f) => isImageFile(f));
      if (valid.length === 0) {
        onNotify('info', 'Pilih file gambar dokumen (JPG, PNG, WebP).');
        return;
      }
      setProcessingPage(true);
      try {
        const loaded = await readImageFiles(valid);
        const created: ScannedPageItem[] = [];
        for (const img of loaded) {
          const processed = await processScannedImage(
            img.dataUrl,
            0,
            undefined,
            DEFAULT_SCAN_ADJUSTMENTS
          );
          created.push({
            id: createId('scan'),
            name: img.name,
            sourceDataUrl: img.dataUrl,
            processedDataUrl: processed.processedDataUrl,
            width: processed.width,
            height: processed.height,
            rotation: 0,
            adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
          });
        }
        if (created.length > 0) {
          setPages((prev) => [...prev, ...created]);
          setSelectedId(created[created.length - 1].id);
          onNotify('success', `${created.length} halaman dokumen berhasil dipindai.`);
        }
      } catch (err) {
        onNotify('error', err instanceof Error ? err.message : 'Gagal memproses foto dokumen.');
      } finally {
        setProcessingPage(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (incomingDriveFiles.length > 0) {
      const files = [...incomingDriveFiles];
      onConsumeDriveFiles();
      void handleImageFiles(files);
    }
  }, [incomingDriveFiles, onConsumeDriveFiles, handleImageFiles]);

  const updatePageProcessing = async (
    targetId: string,
    patch: {
      rotation?: 0 | 90 | 180 | 270;
      crop?: CropRect;
      adjustments?: ScanAdjustments;
    }
  ) => {
    const target = pages.find((p) => p.id === targetId);
    if (!target) return;

    const nextRotation = patch.rotation ?? target.rotation;
    const nextCrop = 'crop' in patch ? patch.crop : target.crop;
    const nextAdj = patch.adjustments ?? target.adjustments;

    setProcessingPage(true);
    try {
      const res = await processScannedImage(target.sourceDataUrl, nextRotation, nextCrop, nextAdj);
      setPages((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? {
                ...p,
                rotation: nextRotation,
                crop: nextCrop,
                adjustments: nextAdj,
                processedDataUrl: res.processedDataUrl,
                width: res.width,
                height: res.height,
              }
            : p
        )
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memperbarui filter scan.');
    } finally {
      setProcessingPage(false);
    }
  };

  const applyPresetToAllPages = async (preset: ScanFilterPreset) => {
    if (pages.length === 0) return;
    setProcessingPage(true);
    try {
      const updated = await Promise.all(
        pages.map(async (p) => {
          const nextAdj: ScanAdjustments = { ...p.adjustments, preset };
          const res = await processScannedImage(p.sourceDataUrl, p.rotation, p.crop, nextAdj);
          return {
            ...p,
            adjustments: nextAdj,
            processedDataUrl: res.processedDataUrl,
            width: res.width,
            height: res.height,
          };
        })
      );
      setPages(updated);
      onNotify('success', 'Filter scan diterapkan ke semua halaman.');
    } finally {
      setProcessingPage(false);
    }
  };

  const handleDuplicatePage = (id: string) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const copy: ScannedPageItem = {
        ...prev[idx],
        id: createId('scan'),
        name: `${prev[idx].name} (Salinan)`,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const handleDeletePage = (id: string) => {
    setPages((prev) => {
      const filtered = prev.filter((p) => p.id !== id);
      if (selectedId === id) {
        setSelectedId(filtered[0]?.id ?? null);
      }
      return filtered;
    });
  };

  const handleExportPdf = () => {
    if (pages.length === 0 || exporting) return;
    setExporting(true);
    try {
      const res = buildScannedPdfBlob(pages, { fileName, paperSize, marginMm });
      triggerBlobDownload(res.blob, res.fileName);
      onNotify('success', `PDF hasil scan (${pages.length} halaman) berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat PDF hasil scan.');
    } finally {
      setExporting(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.types.includes(DRIVE_DRAG_MIME)) {
      try {
        const files = await resolveDroppedDriveFiles(e.dataTransfer);
        if (files && files.length > 0) {
          await handleImageFiles(files);
        } else {
          onNotify('info', 'Pilih atau seret file gambar dari Google Drive.');
        }
      } catch (err) {
        onNotify(
          'error',
          err instanceof Error ? err.message : 'Gagal mengambil gambar dari Google Drive.'
        );
      }
      return;
    }

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      await handleImageFiles(files);
    }
  };

  const croppingPage = pages.find((p) => p.id === croppingId) ?? null;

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
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length > 0) void handleImageFiles(files);
          e.target.value = '';
        }}
      />

      {/* CENTER CANVAS */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 lg:h-full relative canvas-desk-bg">
        {/* Toolbar */}
        <div className="min-h-12 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
            <ScanLine className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-white">
              Scan Dokumen ke PDF
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              ({pages.length} halaman)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={cameraStarting}
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{cameraStarting ? 'Membuka...' : 'Kamera Scan'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Unggah Foto</span>
            </button>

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
              <p className="text-sm font-semibold">Lepaskan foto dokumen untuk dipindai</p>
            </div>
          </div>
        )}

        {/* Viewport */}
        <div className="flex-1 min-h-0 overflow-auto p-5 sm:p-7 flex flex-col gap-5">
          {cameraOpen && (
            <div className="max-w-2xl w-full mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 overflow-hidden shadow-xl shrink-0">
              <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs text-slate-200">
                <span className="font-semibold flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-blue-400" />
                  Pratinjau Kamera Pemindai
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void startCamera(facingMode === 'environment' ? 'user' : 'environment')
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Putar Kamera
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="relative aspect-[4/3] bg-black flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-contain"
                />
                {/* Guide Frame */}
                <div className="pointer-events-none absolute inset-6 border-2 border-dashed border-blue-400/70 rounded-xl" />
              </div>
              <div className="p-3 bg-slate-900 flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={processingPage}
                  onClick={() => void handleCaptureFromCamera()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <Camera className="w-4 h-4" />
                  <span>Ambil Foto Halaman</span>
                </button>
              </div>
            </div>
          )}

          {pages.length === 0 && !cameraOpen ? (
            <div className="flex-1 min-h-[380px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#111827]/95 p-8 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <ScanLine className="w-6 h-6" />
                </div>
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Scan Dokumen, Struk, atau Catatan ke PDF
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Gunakan kamera perangkat langsung atau unggah foto dokumen. Sistem otomatis membersihkan bayangan kertas agar teks tampak tajam seperti hasil scanner.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={cameraStarting}
                    onClick={() => void startCamera('environment')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Buka Kamera Scan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih Foto Dokumen</span>
                  </button>
                </div>
              </div>
            </div>
          ) : pages.length > 0 ? (
            <div className="max-w-5xl w-full mx-auto space-y-5">
              {/* Active Page Preview */}
              {selectedPage && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col items-center">
                  <div className="w-full flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      Pratinjau: {selectedPage.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCroppingId(selectedPage.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                      >
                        <Crop className="w-3.5 h-3.5" />
                        Potong
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updatePageProcessing(selectedPage.id, {
                            rotation: ((selectedPage.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        Putar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicatePage(selectedPage.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Duplikat
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePage(selectedPage.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus
                      </button>
                    </div>
                  </div>

                  <div className="relative max-h-[52vh] w-full flex items-center justify-center bg-slate-100 dark:bg-slate-950 rounded-xl p-3">
                    {processingPage && (
                      <div className="absolute inset-0 z-10 bg-white/60 dark:bg-slate-900/60 flex items-center justify-center rounded-xl">
                        <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
                      </div>
                    )}
                    <img
                      src={selectedPage.processedDataUrl}
                      alt={selectedPage.name}
                      className="max-h-[48vh] w-auto object-contain rounded-lg paper-shadow bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Pages Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {pages.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`rounded-xl border p-2 bg-white dark:bg-slate-900 text-left transition-all ${
                      selectedPage?.id === p.id
                        ? 'border-blue-600 ring-2 ring-blue-600/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <div className="aspect-[3/4] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-950">
                      <img
                        src={p.processedDataUrl}
                        alt={p.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300 truncate">
                      {idx + 1}. {p.name}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </main>

      {/* RIGHT SIDEBAR */}
      <aside className="w-full lg:w-80 xl:w-[340px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col lg:h-full lg:min-h-0 shrink-0">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Filter &amp; Pengaturan Scan
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {selectedPage && (
            <div className="space-y-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Mode Pemindai
                </span>
                {pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void applyPresetToAllPages(selectedPage.adjustments.preset)}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Terapkan ke Semua
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {SCAN_FILTER_OPTIONS.map((opt) => {
                  const active = selectedPage.adjustments.preset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void updatePageProcessing(selectedPage.id, {
                          adjustments: { ...selectedPage.adjustments, preset: opt.id },
                        })
                      }
                      className={`p-2.5 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/35'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {opt.label}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-600 dark:text-slate-300">Kecerahan</span>
                    <span className="font-mono tabular-nums">
                      {selectedPage.adjustments.brightness}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={40}
                    value={selectedPage.adjustments.brightness}
                    onChange={(e) =>
                      void updatePageProcessing(selectedPage.id, {
                        adjustments: {
                          ...selectedPage.adjustments,
                          brightness: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-600 dark:text-slate-300">Kontras Teks</span>
                    <span className="font-mono tabular-nums">
                      {selectedPage.adjustments.contrast}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={60}
                    value={selectedPage.adjustments.contrast}
                    onChange={(e) =>
                      void updatePageProcessing(selectedPage.id, {
                        adjustments: {
                          ...selectedPage.adjustments,
                          contrast: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-600 dark:text-slate-300">Bersihkan Kertas</span>
                    <span className="font-mono tabular-nums">
                      {selectedPage.adjustments.threshold}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={selectedPage.adjustments.threshold}
                    onChange={(e) =>
                      void updatePageProcessing(selectedPage.id, {
                        adjustments: {
                          ...selectedPage.adjustments,
                          threshold: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama File PDF
              </label>
              <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
                <input
                  type="text"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className="flex-1 px-3 py-2 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
                />
                <span className="px-2.5 text-xs font-mono text-slate-400">.pdf</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Ukuran Kertas
              </label>
              <select
                value={paperSize}
                onChange={(e) =>
                  setPaperSize(e.target.value as Exclude<PaperSizeKey, 'custom'>)
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              >
                <option value="a4">{PAPER_SIZES.a4.label} ({PAPER_SIZES.a4.subtitle})</option>
                <option value="f4">{PAPER_SIZES.f4.label} ({PAPER_SIZES.f4.subtitle})</option>
                <option value="letter">{PAPER_SIZES.letter.label}</option>
                <option value="legal">{PAPER_SIZES.legal.label}</option>
                <option value="fit">Sesuai Dimensi Scan</option>
              </select>
            </div>

            {paperSize !== 'fit' && (
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-300">Margin Halaman</span>
                  <span className="font-mono tabular-nums">{marginMm} mm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={20}
                  value={marginMm}
                  onChange={(e) => setMarginMm(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
            )}
          </div>
        </div>

        {/* Sticky Primary Export Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0 sticky bottom-0 z-10">
          <button
            type="button"
            disabled={pages.length === 0 || exporting}
            onClick={handleExportPdf}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {exporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Menyusun PDF...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>Unduh PDF Scan ({pages.length} Hal)</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={pages.length === 0 || exporting}
            onClick={() =>
              onRequestDriveUpload({
                defaultFileName: sanitizeFileName(fileName || 'hasil-scan-dokumen', 'pdf'),
                mimeType: 'application/pdf',
                description: `PDF hasil scan (${pages.length} halaman) akan dibuat dan diunggah ke folder Google Drive "${activeDriveFolder.name}".`,
                buildBlob: async () => {
                  const res = buildScannedPdfBlob(pages, { fileName, paperSize, marginMm });
                  return {
                    blob: res.blob,
                    fileName: res.fileName,
                    mimeType: 'application/pdf',
                  };
                },
              })
            }
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
          >
            <CloudUpload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">Unggah ke Drive ({activeDriveFolder.name})</span>
          </button>
        </div>
      </aside>

      {croppingPage && (
        <ImageCropModal
          open={Boolean(croppingPage)}
          imageName={croppingPage.name}
          originalDataUrl={croppingPage.sourceDataUrl}
          originalWidth={croppingPage.width}
          originalHeight={croppingPage.height}
          initialCrop={croppingPage.crop}
          mimeType="image/jpeg"
          onClose={() => setCroppingId(null)}
          onApply={(res) => {
            const targetId = croppingPage.id;
            setCroppingId(null);
            void updatePageProcessing(targetId, { crop: res.crop });
          }}
        />
      )}
    </div>
  );
}
