import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Crop,
  FilePlus2,
  FileText,
  GripVertical,
  HardDrive,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Palette,
  RotateCw,
  Rows3,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CropRect,
  ImageFitMode,
  ImageToPdfSettings,
  PaperSizeKey,
  PdfQualityPreset,
  UploadedImage,
  WorkspaceExportAction,
} from '../types/pdf';
import { bakeRotationToDataUrl, isFullCrop } from '../utils/cropImage';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { createId, readImageFiles } from '../utils/imageLoader';
import {
  formatFileSize,
  getPageDimensionsMm,
  PAPER_SIZES,
  sanitizeFileName,
} from '../utils/paperSizes';
import { buildImagesPdfBlob, exportImagesToPdf } from '../utils/pdfGenerator';
import { generateSampleImages } from '../utils/sampleAssets';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { ImageCropModal } from './ImageCropModal';
import { MobileDockTool, MobileToolDock } from './MobileToolDock';

interface ImageToPdfWorkspaceProps {
  isActive: boolean;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  images: UploadedImage[];
  setImages: React.Dispatch<React.SetStateAction<UploadedImage[]>>;
  onSendToCollage: (imgs: UploadedImage[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  directionSwitcher?: React.ReactNode;
  applyWatermark?: boolean;
}

const DEFAULT_SETTINGS: ImageToPdfSettings = {
  fileName: 'HSN-Gambar-ke-PDF',
  paperSize: 'a4',
  customWidthMm: 210,
  customHeightMm: 297,
  orientation: 'portrait',
  marginMm: 10,
  fitMode: 'contain',
  backgroundColor: '#ffffff',
  quality: 'balanced',
  showPageNumbers: false,
};

const BG_SWATCHES = ['#ffffff', '#f8fafc', '#fefce8', '#0f172a', '#000000'];

export function ImageToPdfWorkspace({
  isActive,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  onRegisterExport,
  images,
  setImages,
  onSendToCollage,
  onNotify,
  directionSwitcher,
  applyWatermark = false,
}: ImageToPdfWorkspaceProps) {
  const [settings, setSettings] = useState<ImageToPdfSettings>(DEFAULT_SETTINGS);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [previewCols, setPreviewCols] = useState<1 | 2>(1);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; label: string } | null>(null);
  const [croppingId, setCroppingId] = useState<string | null>(null);
  const [importingDrive, setImportingDrive] = useState(false);
  const [mobileToolId, setMobileToolId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const croppingImage = images.find((i) => i.id === croppingId) || null;

  const openCropForImage = async (img: UploadedImage) => {
    if (img.rotation !== 0) {
      try {
        const baked = await bakeRotationToDataUrl(
          img.originalDataUrl || img.dataUrl,
          img.rotation,
          img.type
        );
        setImages((prev) =>
          prev.map((item) =>
            item.id === img.id
              ? {
                  ...item,
                  dataUrl: baked.dataUrl,
                  originalDataUrl: baked.dataUrl,
                  width: baked.width,
                  height: baked.height,
                  originalWidth: baked.width,
                  originalHeight: baked.height,
                  rotation: 0,
                  crop: undefined,
                }
              : item
          )
        );
      } catch {
        // Fallback to opening directly if baking fails
      }
    }
    setCroppingId(img.id);
  };

  const handleAddFiles = async (fileList: FileList | File[]) => {
    try {
      const loaded = await readImageFiles(fileList);
      if (loaded.length === 0) {
        onNotify('error', 'Format file tidak didukung. Gunakan PNG, JPG, WebP, atau BMP.');
        return;
      }
      setImages((prev) => [...prev, ...loaded]);
      onNotify('success', `${loaded.length} gambar berhasil ditambahkan.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memuat gambar.');
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files || []);
      if (files.length > 0) {
        void handleAddFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const handleDropZone = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFiles(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleAddFiles(e.dataTransfer.files);
      return;
    }

    try {
      setImportingDrive(true);
      const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
      if (driveFiles && driveFiles.length > 0) {
        await handleAddFiles(driveFiles);
      }
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Gagal mengimpor file dari Google Drive.'
      );
    } finally {
      setImportingDrive(false);
    }
  };

  const handleApplyCrop = (result: {
    dataUrl: string;
    width: number;
    height: number;
    crop: CropRect;
  }) => {
    if (!croppingImage) return;
    setImages((prev) =>
      prev.map((img) => {
        if (img.id !== croppingImage.id) return img;
        return {
          ...img,
          originalDataUrl: img.originalDataUrl || img.dataUrl,
          originalWidth: img.originalWidth || img.width,
          originalHeight: img.originalHeight || img.height,
          dataUrl: result.dataUrl,
          width: result.width,
          height: result.height,
          crop: result.crop,
        };
      })
    );
    onNotify('success', `Crop bebas diterapkan pada ${croppingImage.name}.`);
  };

  const handleReorderDrop = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    setImages((prev) => {
      const fromIdx = prev.findIndex((i) => i.id === draggedId);
      const toIdx = prev.findIndex((i) => i.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    setDraggedId(null);
    setDragOverId(null);
  };

  const moveImage = (index: number, delta: -1 | 1) => {
    setImages((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rotateImage = (id: string) => {
    setImages((prev) =>
      prev.map((img) =>
        img.id === id
          ? { ...img, rotation: (((img.rotation + 90) % 360) as 0 | 90 | 180 | 270) }
          : img
      )
    );
  };

  const duplicateImage = (img: UploadedImage) => {
    const copy: UploadedImage = {
      ...img,
      id: createId('img'),
      name: `${img.name.replace(/(\.[^.]+)$/, '')}-salinan$1`,
    };
    setImages((prev) => {
      const idx = prev.findIndex((i) => i.id === img.id);
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const removeImage = (id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleLoadSamples = () => {
    const samples = generateSampleImages();
    setImages(samples);
    onNotify('info', '4 gambar contoh siap dicoba. Atur halaman lalu unduh PDF.');
  };

  const handleExport = useCallback(async () => {
    if (images.length === 0 || exporting) return;
    setExporting(true);
    setProgress({ percent: 5, label: 'Menyiapkan dokumen...' });
    try {
      await exportImagesToPdf(
        images,
        settings,
        (percent, label) => {
          setProgress({ percent, label });
        },
        applyWatermark
      );
      onNotify('success', `PDF (${images.length} halaman) berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat PDF.');
    } finally {
      setTimeout(() => {
        setExporting(false);
        setProgress(null);
      }, 350);
    }
  }, [applyWatermark, exporting, images, onNotify, settings]);

  const handleRequestDriveUpload = useCallback(() => {
    if (images.length === 0) return;
    onRequestDriveUpload({
      defaultFileName: sanitizeFileName(settings.fileName, 'pdf'),
      mimeType: 'application/pdf',
      description: `File PDF berisi ${images.length} halaman gambar akan dibuat dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
      buildBlob: async (onProg) => {
        const res = await buildImagesPdfBlob(images, settings, onProg, applyWatermark);
        return { ...res, mimeType: 'application/pdf' };
      },
    });
  }, [applyWatermark, images, onRequestDriveUpload, settings]);

  const exportFnRef = useRef(handleExport);
  exportFnRef.current = handleExport;
  const driveFnRef = useRef(handleRequestDriveUpload);
  driveFnRef.current = handleRequestDriveUpload;

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    onRegisterExport({
      label: `PDF (${images.length} Hal)`,
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: images.length === 0,
      busy: exporting,
      onDownload: () => exportFnRef.current(),
      onUploadToDrive: () => driveFnRef.current(),
    });
  }, [isActive, onRegisterExport, images.length, activeDriveFolder.name, exporting]);

  const totalSize = images.reduce((acc, i) => acc + i.size, 0);

  const renderQueueItems = () => (
    <div className="space-y-2">
      {images.length === 0 ? (
        <div className="py-6 px-3 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
          <p>Belum ada gambar.</p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
          >
            <ImagePlus className="w-3.5 h-3.5" /> Tambah Gambar
          </button>
        </div>
      ) : (
        images.map((img, idx) => {
          const isOver = dragOverId === img.id && draggedId !== img.id;
          return (
            <div
              key={img.id}
              draggable
              onDragStart={() => setDraggedId(img.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverId(img.id);
              }}
              onDragLeave={() => setDragOverId(null)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleReorderDrop(img.id);
              }}
              onDragEnd={() => {
                setDraggedId(null);
                setDragOverId(null);
              }}
              className={`group flex items-center gap-2 p-2 rounded-lg border transition-colors ${
                isOver
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <span
                className="text-slate-400 dark:text-slate-500 cursor-grab active:cursor-grabbing shrink-0 hidden lg:inline"
                title="Seret untuk mengubah urutan"
              >
                <GripVertical className="w-4 h-4" />
              </span>

              <div className="w-10 h-10 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  src={img.dataUrl}
                  alt={img.name}
                  className="w-full h-full object-contain transition-transform"
                  style={{ transform: `rotate(${img.rotation}deg)` }}
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                  {img.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Hal {idx + 1} · {img.width}×{img.height}
                </p>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => moveImage(idx, -1)}
                  disabled={idx === 0}
                  title="Naikkan"
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveImage(idx, 1)}
                  disabled={idx === images.length - 1}
                  title="Turunkan"
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void openCropForImage(img)}
                  title="Crop Bebas"
                  className={`p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 ${
                    !isFullCrop(img.crop)
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Crop className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => rotateImage(img.id)}
                  title="Putar 90°"
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => duplicateImage(img)}
                  title="Duplikat"
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeImage(img.id)}
                  title="Hapus"
                  className="p-1 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  const renderPaperControls = () => (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor="img2pdf-filename"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          Nama File PDF
        </label>
        <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-blue-600">
          <input
            id="img2pdf-filename"
            type="text"
            value={settings.fileName}
            onChange={(e) => setSettings((s) => ({ ...s, fileName: e.target.value }))}
            className="w-full px-3 py-2 text-xs bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
            placeholder="HSN-Dokumen"
          />
          <span className="px-2.5 text-xs font-mono text-slate-400 dark:text-slate-500 border-l border-slate-200 dark:border-slate-700">
            .pdf
          </span>
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="img2pdf-paper"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          Ukuran Halaman
        </label>
        <select
          id="img2pdf-paper"
          value={settings.paperSize}
          onChange={(e) =>
            setSettings((s) => ({ ...s, paperSize: e.target.value as PaperSizeKey }))
          }
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
        >
          <option value="a4">A4 (210 × 297 mm)</option>
          <option value="f4">F4 / Folio (215 × 330 mm)</option>
          <option value="letter">Letter (216 × 279 mm)</option>
          <option value="legal">Legal (216 × 356 mm)</option>
          <option value="a5">A5 (148 × 210 mm)</option>
          <option value="a3">A3 (297 × 420 mm)</option>
          <option value="fit">Sesuai Ukuran Gambar</option>
          <option value="custom">Ukuran Kustom (mm)</option>
        </select>

        {settings.paperSize === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Lebar (mm)</span>
              <input
                type="number"
                min={50}
                max={1000}
                value={settings.customWidthMm}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, customWidthMm: Number(e.target.value) || 210 }))
                }
                className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Tinggi (mm)</span>
              <input
                type="number"
                min={50}
                max={1000}
                value={settings.customHeightMm}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, customHeightMm: Number(e.target.value) || 297 }))
                }
                className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}
      </div>

      {settings.paperSize !== 'fit' && (
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Orientasi Kertas
          </span>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(['portrait', 'landscape'] as const).map((ori) => (
              <button
                key={ori}
                type="button"
                onClick={() => setSettings((s) => ({ ...s, orientation: ori }))}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                  settings.orientation === ori
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {ori === 'portrait' ? 'Potret' : 'Lanskap'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Skala Gambar
        </span>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'contain', label: 'Utuh' },
              { id: 'cover', label: 'Penuh' },
              { id: 'stretch', label: 'Regang' },
            ] as Array<{ id: ImageFitMode; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSettings((s) => ({ ...s, fitMode: opt.id }))}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                settings.fitMode === opt.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const renderStyleControls = () => (
    <div className="space-y-4">
      {settings.paperSize !== 'fit' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="img2pdf-margin"
              className="font-medium text-slate-700 dark:text-slate-300"
            >
              Margin Halaman
            </label>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {settings.marginMm} mm
            </span>
          </div>
          <input
            id="img2pdf-margin"
            type="range"
            min={0}
            max={40}
            step={1}
            value={settings.marginMm}
            onChange={(e) => setSettings((s) => ({ ...s, marginMm: Number(e.target.value) }))}
            className="w-full accent-blue-600"
          />
        </div>
      )}

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Warna Latar Kertas
        </span>
        <div className="flex items-center gap-2">
          {BG_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              aria-label={`Warna latar ${hex}`}
              onClick={() => setSettings((s) => ({ ...s, backgroundColor: hex }))}
              className={`w-6 h-6 rounded-md border transition-transform ${
                settings.backgroundColor.toLowerCase() === hex
                  ? 'ring-2 ring-blue-600 ring-offset-2 dark:ring-offset-[#111827] border-slate-300'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
          <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
            <input
              type="color"
              value={settings.backgroundColor}
              onChange={(e) => setSettings((s) => ({ ...s, backgroundColor: e.target.value }))}
              className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer"
            />
            <span className="font-mono text-[11px] uppercase">{settings.backgroundColor}</span>
          </label>
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          Kualitas Ekspor
        </span>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              { id: 'compact', label: 'Ringan' },
              { id: 'balanced', label: 'Seimbang' },
              { id: 'high', label: 'Tinggi' },
            ] as Array<{ id: PdfQualityPreset; label: string }>
          ).map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => setSettings((s) => ({ ...s, quality: q.id }))}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                settings.quality === q.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          Tampilkan nomor halaman
        </span>
        <input
          type="checkbox"
          checked={settings.showPageNumbers}
          onChange={(e) => setSettings((s) => ({ ...s, showPageNumbers: e.target.checked }))}
          className="w-4 h-4 rounded accent-blue-600"
        />
      </label>
    </div>
  );

  const mobileTools: MobileDockTool[] = [
    {
      id: 'queue',
      label: 'Daftar Gambar',
      icon: Layers,
      badge: images.length,
      content: (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
            >
              <ImagePlus className="w-3.5 h-3.5" /> Tambah Gambar
            </button>
            {images.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSendToCollage(images)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  Kolase
                </button>
                <button
                  type="button"
                  onClick={() => setImages([])}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-600"
                >
                  Bersihkan
                </button>
              </div>
            )}
          </div>
          {renderQueueItems()}
        </div>
      ),
    },
    {
      id: 'paper',
      label: 'Kertas & Skala',
      icon: FileText,
      content: renderPaperControls(),
    },
    {
      id: 'style',
      label: 'Margin & Kualitas',
      icon: Palette,
      content: renderStyleControls(),
    },
  ];

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 h-full overflow-hidden"
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files') ||
          e.dataTransfer.types.includes(DRIVE_DRAG_MIME) ||
          e.dataTransfer.types.includes('text/uri-list')
        ) {
          e.preventDefault();
          setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFiles(false);
      }}
      onDrop={(e) => void handleDropZone(e)}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleAddFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* DESKTOP LEFT SIDEBAR: Reorderable Queue */}
      <aside className="hidden lg:flex w-[290px] xl:w-[310px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Daftar Halaman
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
              {images.length} gambar · {formatFileSize(totalSize)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>Tambah</span>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3">{renderQueueItems()}</div>

        {images.length > 0 && (
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSendToCollage(images)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Gabung ke 1 Halaman</span>
            </button>
            <button
              type="button"
              onClick={() => setImages([])}
              className="px-2.5 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
            >
              Bersihkan
            </button>
          </div>
        )}
      </aside>

      {/* CENTER: Live Paper Preview Canvas (Pinned on Mobile) */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full relative canvas-desk-bg overflow-hidden">
        {/* Preview Toolbar */}
        <div className="min-h-11 px-3 sm:px-4 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 min-w-0 flex-wrap">
            {directionSwitcher}
            <span className="hidden sm:inline font-mono tabular-nums truncate">
              {settings.paperSize === 'fit'
                ? 'Sesuai Gambar'
                : `${
                    settings.paperSize === 'custom'
                      ? 'Kustom'
                      : PAPER_SIZES[settings.paperSize].label
                  } (${settings.orientation === 'portrait' ? 'Potret' : 'Lanskap'})`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <ImagePlus className="w-3.5 h-3.5 text-blue-600" />
              <span>Gambar</span>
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
              {importingDrive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <HardDrive className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Google Drive</span>
              <span className="sm:hidden">Drive</span>
            </button>

            <div className="hidden sm:flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setPreviewCols(1)}
                title="Tampilan 1 kolom"
                className={`p-1.5 rounded-md transition-colors ${
                  previewCols === 1
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Rows3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewCols(2)}
                title="Tampilan 2 kolom"
                className={`p-1.5 rounded-md transition-colors ${
                  previewCols === 2
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(50, z - 15))}
                aria-label="Perkecil pratinjau"
                className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono tabular-nums w-9 text-center text-slate-700 dark:text-slate-200">
                {zoom}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(150, z + 15))}
                aria-label="Perbesar pratinjau"
                className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Inline Progress Bar */}
        {progress && (
          <div className="px-4 py-1.5 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex items-center gap-3 text-xs shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <span className="text-blue-800 dark:text-blue-200 font-medium truncate">
              {progress.label}
            </span>
            <div className="w-24 h-1.5 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden ml-auto shrink-0">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Drag Overlay */}
        {isDraggingFiles && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Lepaskan gambar di sini
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                PNG, JPG, WebP, atau BMP akan langsung ditambahkan
              </p>
            </div>
          </div>
        )}

        {/* Canvas Viewport */}
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-8">
          {images.length === 0 ? (
            <div className="h-full min-h-[260px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-6 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <FilePlus2 className="w-6 h-6" />
                </div>
                <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white text-balance">
                  Konversi Gambar ke Dokumen PDF
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Seret dan lepas gambar Anda di sini, tempel dari papan klip (Ctrl+V), atau pilih file dari perangkat.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Pilih Gambar</span>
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
                    onClick={handleLoadSamples}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <span>Muat Contoh</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`mx-auto grid gap-6 items-start justify-items-center ${
                previewCols === 2
                  ? 'grid-cols-1 xl:grid-cols-2 max-w-[1160px]'
                  : 'grid-cols-1 max-w-[780px]'
              }`}
            >
              {images.map((img, idx) => {
                const isSwapped = img.rotation === 90 || img.rotation === 270;
                const effW = isSwapped ? img.height : img.width;
                const effH = isSwapped ? img.width : img.height;
                const dims = getPageDimensionsMm(
                  settings.paperSize,
                  settings.orientation,
                  settings.customWidthMm,
                  settings.customHeightMm,
                  effW,
                  effH
                );

                const baseWidth = previewCols === 2 ? 360 : 420;
                const scaledWidth = Math.round((baseWidth * zoom) / 100);
                const scaledHeight = Math.round(scaledWidth * (dims.height / dims.width));
                const pxPerMm = scaledWidth / dims.width;
                const padPx = (settings.paperSize === 'fit' ? 0 : settings.marginMm) * pxPerMm;
                const footerReservePx = settings.showPageNumbers ? 8 * pxPerMm : 0;

                return (
                  <div key={img.id} className="flex flex-col items-center gap-2 max-w-full">
                    <div
                      className="relative overflow-hidden paper-shadow transition-all duration-150 select-none max-w-full"
                      style={{
                        width: `${scaledWidth}px`,
                        height: `${scaledHeight}px`,
                        backgroundColor: settings.backgroundColor,
                        paddingTop: `${padPx}px`,
                        paddingLeft: `${padPx}px`,
                        paddingRight: `${padPx}px`,
                        paddingBottom: `${padPx + footerReservePx}px`,
                      }}
                    >
                      <div className="w-full h-full relative overflow-hidden flex items-center justify-center">
                        <img
                          src={img.dataUrl}
                          alt={img.name}
                          className={`transition-transform duration-150 ${
                            settings.fitMode === 'cover'
                              ? 'w-full h-full object-cover'
                              : settings.fitMode === 'stretch'
                              ? 'w-full h-full object-fill'
                              : 'max-w-full max-h-full object-contain'
                          }`}
                          style={
                            img.rotation === 90 || img.rotation === 270
                              ? {
                                  transform: `rotate(${img.rotation}deg)`,
                                  maxWidth: 'none',
                                  maxHeight: 'none',
                                  width:
                                    settings.fitMode === 'contain'
                                      ? `${Math.min(
                                          scaledHeight - padPx * 2 - footerReservePx,
                                          ((scaledWidth - padPx * 2) * img.width) / img.height
                                        )}px`
                                      : `${scaledHeight - padPx * 2 - footerReservePx}px`,
                                  height:
                                    settings.fitMode === 'contain'
                                      ? `${Math.min(
                                          scaledWidth - padPx * 2,
                                          ((scaledHeight - padPx * 2 - footerReservePx) * img.height) /
                                            img.width
                                        )}px`
                                      : `${scaledWidth - padPx * 2}px`,
                                }
                              : {
                                  transform: `rotate(${img.rotation}deg)`,
                                }
                          }
                        />
                      </div>

                      {settings.showPageNumbers && (
                        <div
                          className="absolute bottom-0 inset-x-0 flex items-center justify-center font-medium text-slate-500"
                          style={{
                            height: `${Math.max(14, 7 * pxPerMm)}px`,
                            fontSize: `${Math.max(9, 3.2 * pxPerMm)}px`,
                          }}
                        >
                          {idx + 1} / {images.length}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>Hal {idx + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {Math.round(dims.width)}×{Math.round(dims.height)} mm
                      </span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => void openCropForImage(img)}
                        className="inline-flex items-center gap-1 font-sans text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <Crop className="w-3 h-3" />
                        <span>Crop</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* DESKTOP RIGHT INSPECTOR */}
      <aside className="hidden lg:flex w-[300px] xl:w-[320px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pengaturan PDF
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {renderPaperControls()}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            {renderStyleControls()}
          </div>
          {applyWatermark && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug bg-amber-50/70 dark:bg-amber-950/30 p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900">
              Versi Gratis menyertakan lencana HSN di sudut bawah halaman PDF.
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

      {croppingImage && (
        <ImageCropModal
          open={Boolean(croppingImage)}
          imageName={croppingImage.name}
          originalDataUrl={croppingImage.originalDataUrl || croppingImage.dataUrl}
          originalWidth={croppingImage.originalWidth || croppingImage.width}
          originalHeight={croppingImage.originalHeight || croppingImage.height}
          initialCrop={croppingImage.crop}
          mimeType={croppingImage.type}
          onClose={() => setCroppingId(null)}
          onApply={handleApplyCrop}
        />
      )}
    </div>
  );
}
