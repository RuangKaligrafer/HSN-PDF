import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CloudUpload,
  Copy,
  Download,
  HardDrive,
  ImagePlus,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  RotateCw,
  ScanLine,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { PaperSizeKey } from '../types/pdf';
import {
  buildScannedPdfBlob,
  DEFAULT_SCAN_ADJUSTMENTS,
  detectDocumentQuadFromDataUrl,
  detectDocumentQuadFromImageData,
  DocumentQuad,
  FULL_DOCUMENT_QUAD,
  processScannedImage,
  SCAN_FILTER_OPTIONS,
  ScanAdjustments,
  ScanFilterPreset,
  ScannedPageItem,
  ScanSignatureItem,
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
import { ScanCornerCropModal } from './ScanCornerCropModal';
import { SignaturePadModal } from './SignaturePadModal';

interface ScanPdfWorkspaceProps {
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDriveFiles: File[];
  onConsumeDriveFiles: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

type SigDragMode =
  | {
      kind: 'move';
      sigId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
    }
  | {
      kind: 'resize';
      sigId: string;
      startClientX: number;
      startClientY: number;
      origW: number;
      origH: number;
    };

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
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [selectedSigId, setSelectedSigId] = useState<string | null>(null);
  const [sigDrag, setSigDrag] = useState<SigDragMode | null>(null);

  // Live Camera & Auto Edge Overlay state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStarting, setCameraStarting] = useState(false);
  const [liveEdgeDetected, setLiveEdgeDetected] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pagePreviewBoxRef = useRef<HTMLDivElement | null>(null);

  const selectedPage = pages.find((p) => p.id === selectedId) ?? pages[0] ?? null;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
    setLiveEdgeDetected(false);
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

  // Live camera automatic paper edge contour tracking
  useEffect(() => {
    if (!cameraOpen) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;
      if (!video || !overlay || !video.videoWidth || !video.videoHeight) return;

      if (!detectCanvasRef.current) {
        detectCanvasRef.current = document.createElement('canvas');
      }
      const dCanvas = detectCanvasRef.current;
      const maxDim = 200;
      const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
      const dw = Math.max(32, Math.round(video.videoWidth * scale));
      const dh = Math.max(32, Math.round(video.videoHeight * scale));
      if (dCanvas.width !== dw || dCanvas.height !== dh) {
        dCanvas.width = dw;
        dCanvas.height = dh;
      }
      const dCtx = dCanvas.getContext('2d', { willReadFrequently: true });
      if (!dCtx) return;

      dCtx.drawImage(video, 0, 0, dw, dh);
      const frame = dCtx.getImageData(0, 0, dw, dh);
      const res = detectDocumentQuadFromImageData(frame);

      const ow = overlay.clientWidth;
      const oh = overlay.clientHeight;
      if (ow > 0 && oh > 0) {
        if (overlay.width !== ow || overlay.height !== oh) {
          overlay.width = ow;
          overlay.height = oh;
        }
        const oCtx = overlay.getContext('2d');
        if (oCtx) {
          oCtx.clearRect(0, 0, ow, oh);
          setLiveEdgeDetected(res.detected);

          if (res.detected) {
            // Map video coordinates inside object-contain box
            const vRatio = video.videoWidth / video.videoHeight;
            const cRatio = ow / oh;
            let drawW = ow;
            let drawH = oh;
            let offX = 0;
            let offY = 0;
            if (vRatio > cRatio) {
              drawH = ow / vRatio;
              offY = (oh - drawH) / 2;
            } else {
              drawW = oh * vRatio;
              offX = (ow - drawW) / 2;
            }

            const pts = [res.quad.tl, res.quad.tr, res.quad.br, res.quad.bl].map((pt) => ({
              x: offX + pt.x * drawW,
              y: offY + pt.y * drawH,
            }));

            oCtx.beginPath();
            oCtx.moveTo(pts[0].x, pts[0].y);
            oCtx.lineTo(pts[1].x, pts[1].y);
            oCtx.lineTo(pts[2].x, pts[2].y);
            oCtx.lineTo(pts[3].x, pts[3].y);
            oCtx.closePath();
            oCtx.fillStyle = 'rgba(16, 185, 129, 0.14)';
            oCtx.fill();
            oCtx.lineWidth = 2.5;
            oCtx.strokeStyle = '#10B981';
            oCtx.stroke();

            for (const p of pts) {
              oCtx.beginPath();
              oCtx.arc(p.x, p.y, 5, 0, Math.PI * 2);
              oCtx.fillStyle = '#FFFFFF';
              oCtx.fill();
              oCtx.lineWidth = 2;
              oCtx.strokeStyle = '#10B981';
              oCtx.stroke();
            }
          }
        }
      }
    }, 240);

    return () => window.clearInterval(timer);
  }, [cameraOpen]);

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

  const handleCaptureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    setProcessingPage(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const shotDataUrl = canvas.toDataURL('image/jpeg', 0.92);

      const detection = await detectDocumentQuadFromDataUrl(shotDataUrl);
      const initialQuad = detection.detected ? detection.quad : { ...FULL_DOCUMENT_QUAD };
      const processed = await processScannedImage(
        shotDataUrl,
        0,
        initialQuad,
        DEFAULT_SCAN_ADJUSTMENTS
      );

      const pageNumber = pages.length + 1;
      const item: ScannedPageItem = {
        id: createId('scan'),
        name: `Scan-${pageNumber}.jpg`,
        sourceDataUrl: shotDataUrl,
        sourceWidth: processed.sourceWidth,
        sourceHeight: processed.sourceHeight,
        processedDataUrl: processed.processedDataUrl,
        width: processed.width,
        height: processed.height,
        rotation: 0,
        quad: initialQuad,
        adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
        signatures: [],
        autoDetected: detection.detected,
      };

      setPages((prev) => [...prev, item]);
      setSelectedId(item.id);
      setSelectedSigId(null);
      stopCamera();
      // Immediately open CamScanner 4-point corner verification modal
      setCroppingId(item.id);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menangkap foto scan.');
    } finally {
      setProcessingPage(false);
    }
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
        let autoCount = 0;

        for (const img of loaded) {
          const detection = await detectDocumentQuadFromDataUrl(img.dataUrl);
          if (detection.detected) autoCount++;
          const initialQuad = detection.detected ? detection.quad : { ...FULL_DOCUMENT_QUAD };

          const processed = await processScannedImage(
            img.dataUrl,
            0,
            initialQuad,
            DEFAULT_SCAN_ADJUSTMENTS
          );
          created.push({
            id: createId('scan'),
            name: img.name,
            sourceDataUrl: img.dataUrl,
            sourceWidth: processed.sourceWidth,
            sourceHeight: processed.sourceHeight,
            processedDataUrl: processed.processedDataUrl,
            width: processed.width,
            height: processed.height,
            rotation: 0,
            quad: initialQuad,
            adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
            signatures: [],
            autoDetected: detection.detected,
          });
        }

        if (created.length > 0) {
          setPages((prev) => [...prev, ...created]);
          setSelectedId(created[created.length - 1].id);
          setSelectedSigId(null);
          if (created.length === 1 && !created[0].autoDetected) {
            onNotify(
              'info',
              'Foto dimuat. Gunakan tombol "Atur Sudut" untuk memilih tepi kertas.'
            );
          } else {
            onNotify(
              'success',
              `${created.length} halaman dipindai (${autoCount} sudut kertas terdeteksi otomatis).`
            );
          }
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
      quad?: DocumentQuad;
      adjustments?: ScanAdjustments;
    }
  ) => {
    const target = pages.find((p) => p.id === targetId);
    if (!target) return;

    const nextRotation = patch.rotation ?? target.rotation;
    const nextQuad = 'quad' in patch ? patch.quad : target.quad;
    const nextAdj = patch.adjustments ?? target.adjustments;

    setProcessingPage(true);
    try {
      const res = await processScannedImage(
        target.sourceDataUrl,
        nextRotation,
        nextQuad,
        nextAdj
      );
      setPages((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? {
                ...p,
                rotation: nextRotation,
                quad: nextQuad,
                adjustments: nextAdj,
                processedDataUrl: res.processedDataUrl,
                width: res.width,
                height: res.height,
              }
            : p
        )
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memperbarui halaman scan.');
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
          const res = await processScannedImage(p.sourceDataUrl, p.rotation, p.quad, nextAdj);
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
      onNotify('success', 'Filter pemindai diterapkan ke semua halaman.');
    } finally {
      setProcessingPage(false);
    }
  };

  const handleAddSignatureToActivePage = (sig: { dataUrl: string; aspectRatio: number }) => {
    if (!selectedPage) return;
    const pageAspect = selectedPage.width / Math.max(1, selectedPage.height);
    const normW = 0.28;
    const normH = Math.min(0.35, Math.max(0.06, (normW * pageAspect) / sig.aspectRatio));

    const newSig: ScanSignatureItem = {
      id: createId('sig'),
      dataUrl: sig.dataUrl,
      x: 0.62,
      y: Math.max(0.08, 0.88 - normH),
      width: normW,
      height: normH,
    };

    setPages((prev) =>
      prev.map((p) =>
        p.id === selectedPage.id
          ? { ...p, signatures: [...p.signatures, newSig] }
          : p
      )
    );
    setSelectedSigId(newSig.id);
    setSignatureModalOpen(false);
    onNotify('success', 'Tanda tangan ditambahkan. Geser atau ubah ukuran langsung di dokumen.');
  };

  const handleDeleteSignature = (pageId: string, sigId: string) => {
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? { ...p, signatures: p.signatures.filter((s) => s.id !== sigId) }
          : p
      )
    );
    if (selectedSigId === sigId) setSelectedSigId(null);
  };

  // Drag / Resize placed signature directly on active scanned page
  useEffect(() => {
    if (!sigDrag || !selectedPage) return;

    const onMove = (e: PointerEvent) => {
      const box = pagePreviewBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = (e.clientX - sigDrag.startClientX) / rect.width;
      const dy = (e.clientY - sigDrag.startClientY) / rect.height;

      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== selectedPage.id) return p;
          return {
            ...p,
            signatures: p.signatures.map((s) => {
              if (s.id !== sigDrag.sigId) return s;
              if (sigDrag.kind === 'move') {
                return {
                  ...s,
                  x: Math.max(0, Math.min(1 - s.width, sigDrag.origX + dx)),
                  y: Math.max(0, Math.min(1 - s.height, sigDrag.origY + dy)),
                };
              } else {
                const scaleFactor = Math.max(
                  0.35,
                  (sigDrag.origW + dx) / Math.max(0.05, sigDrag.origW)
                );
                const maxW = 1 - s.x;
                const maxH = 1 - s.y;
                const clampedFactor = Math.min(
                  scaleFactor,
                  maxW / Math.max(0.02, sigDrag.origW),
                  maxH / Math.max(0.02, sigDrag.origH)
                );
                return {
                  ...s,
                  width: Math.max(0.08, sigDrag.origW * clampedFactor),
                  height: Math.max(0.04, sigDrag.origH * clampedFactor),
                };
              }
            }),
          };
        })
      );
    };

    const onUp = () => setSigDrag(null);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [sigDrag, selectedPage]);

  const handleDuplicatePage = (id: string) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx === -1) return prev;
      const copy: ScannedPageItem = {
        ...prev[idx],
        id: createId('scan'),
        name: `${prev[idx].name} (Salinan)`,
        signatures: prev[idx].signatures.map((s) => ({ ...s, id: createId('sig') })),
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
        setSelectedSigId(null);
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
  const activePageIdx = selectedPage ? pages.findIndex((p) => p.id === selectedPage.id) : -1;

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 lg:h-full lg:overflow-hidden overflow-x-hidden"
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

      {/* CENTER CAMSCANNER STUDIO */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 lg:h-full relative bg-[#0B101B] text-slate-100">
        {/* CamScanner Studio Top Bar */}
        <div className="min-h-12 px-3 sm:px-4 py-2 border-b border-slate-800/90 bg-[#0E1525] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 text-xs min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <ScanLine className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-white truncate">CamScan Studio</span>
                <span className="font-mono tabular-nums text-[11px] text-emerald-400">
                  {pages.length} Hal
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              disabled={cameraStarting}
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{cameraStarting ? 'Membuka...' : 'Kamera Scan'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/90 hover:bg-slate-700 text-slate-100 text-xs font-medium transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
              <span>Unggah Foto</span>
            </button>

            <button
              type="button"
              onClick={onToggleDrive}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                driveOpen
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Google Drive</span>
              <span className="sm:hidden">Drive</span>
            </button>
          </div>
        </div>

        {isDragging && (
          <div className="absolute inset-0 z-20 bg-emerald-500/10 backdrop-blur-[2px] border-2 border-dashed border-emerald-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-slate-900 border border-emerald-500/40 px-6 py-4 rounded-xl shadow-2xl text-center">
              <Upload className="w-7 h-7 text-emerald-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-white">
                Lepaskan foto dokumen untuk deteksi sudut otomatis
              </p>
            </div>
          </div>
        )}

        {/* Viewport */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 flex flex-col gap-4">
          {cameraOpen && (
            <div className="max-w-2xl w-full mx-auto rounded-2xl border border-slate-800 bg-black overflow-hidden shadow-2xl shrink-0">
              <div className="px-4 py-2.5 bg-[#0E1525] border-b border-slate-800 flex items-center justify-between text-xs text-slate-200">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      liveEdgeDetected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                    }`}
                  />
                  <span className="font-semibold">
                    {liveEdgeDetected
                      ? 'Ujung Kertas Terdeteksi'
                      : 'Arahkan Kamera ke Dokumen'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void startCamera(facingMode === 'environment' ? 'user' : 'environment')
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span className="hidden sm:inline">Putar Kamera</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                    aria-label="Tutup kamera"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="relative aspect-[4/3] bg-black flex items-center justify-center overflow-hidden">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-contain"
                />
                {/* Live Automatic Edge Detection Overlay */}
                <canvas
                  ref={overlayCanvasRef}
                  className="pointer-events-none absolute inset-0 w-full h-full"
                />
                {/* CamScanner Viewfinder Corner Reticles */}
                <div className="pointer-events-none absolute inset-5">
                  <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-emerald-400/75 rounded-tl-md" />
                  <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-emerald-400/75 rounded-tr-md" />
                  <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-emerald-400/75 rounded-bl-md" />
                  <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-emerald-400/75 rounded-br-md" />
                </div>
              </div>

              <div className="py-3.5 px-4 bg-[#0E1525] flex items-center justify-center gap-4">
                <button
                  type="button"
                  disabled={processingPage}
                  onClick={() => void handleCaptureFromCamera()}
                  className="group relative w-14 h-14 rounded-full bg-white p-1 shadow-lg hover:scale-105 active:scale-95 transition-transform disabled:opacity-50"
                  aria-label="Jepret foto dokumen"
                >
                  <span className="w-full h-full rounded-full border-2 border-slate-900 bg-emerald-500 group-hover:bg-emerald-400 flex items-center justify-center text-slate-950">
                    {processingPage ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Camera className="w-5 h-5" />
                    )}
                  </span>
                </button>
              </div>
            </div>
          )}

          {pages.length === 0 && !cameraOpen ? (
            <div className="flex-1 min-h-[380px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-2xl border border-dashed border-slate-700/80 bg-[#111827]/90 p-7 sm:p-10 text-center shadow-xl">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto mb-4">
                  <ScanSearch className="w-7 h-7" />
                </div>
                <h1 className="text-lg sm:text-xl font-bold text-white">
                  Scan Dokumen Ala CamScanner
                </h1>
                <p className="text-xs sm:text-sm text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
                  Deteksi tepi kertas otomatis seperti Google Drive Scan, atur 4 titik sudut manual dengan kaca pembesar, tambahkan tanda tangan, lalu simpan sebagai PDF bersih.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={cameraStarting}
                    onClick={() => void startCamera('environment')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-sm font-bold transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Mulai Scan Kamera</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors"
                  >
                    <Upload className="w-4 h-4 text-emerald-400" />
                    <span>Pilih Foto Dokumen</span>
                  </button>
                </div>
              </div>
            </div>
          ) : pages.length > 0 ? (
            <div className="max-w-4xl w-full mx-auto flex-1 flex flex-col gap-4 min-h-0">
              {/* Active Scanned Sheet Stage */}
              {selectedPage && (
                <div className="rounded-2xl border border-slate-800 bg-[#0F1626] overflow-hidden shadow-2xl flex flex-col">
                  {/* Sheet Status Subheader */}
                  <div className="px-4 py-2.5 border-b border-slate-800/80 bg-[#131C30] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-mono tabular-nums font-bold shrink-0">
                        Hal {activePageIdx + 1}/{pages.length}
                      </span>
                      <span className="font-medium text-slate-200 truncate">
                        {selectedPage.name}
                      </span>
                      {selectedPage.autoDetected && (
                        <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-emerald-300 text-[10px] font-medium shrink-0">
                          <Sparkles className="w-3 h-3" />
                          Sudut Otomatis
                        </span>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      {selectedPage.width} × {selectedPage.height} px
                    </span>
                  </div>

                  {/* Document Paper Stage */}
                  <div
                    className="relative min-h-[300px] sm:min-h-[380px] max-h-[54vh] w-full flex items-center justify-center p-4 sm:p-6 bg-[#070A12]"
                    onClick={() => setSelectedSigId(null)}
                  >
                    {processingPage && (
                      <div className="absolute inset-0 z-20 bg-slate-950/65 flex flex-col items-center justify-center gap-2">
                        <Loader2 className="w-7 h-7 text-emerald-400 animate-spin" />
                        <span className="text-xs font-medium text-slate-200">
                          Meluruskan &amp; menjernihkan dokumen...
                        </span>
                      </div>
                    )}

                    {/* Exact Image Wrapper so signature % coordinates stay exact */}
                    <div
                      ref={pagePreviewBoxRef}
                      className="relative inline-block shadow-2xl select-none"
                    >
                      <img
                        src={selectedPage.processedDataUrl}
                        alt={selectedPage.name}
                        draggable={false}
                        className="block max-h-[47vh] max-w-full w-auto h-auto rounded-sm bg-white pointer-events-none"
                      />

                      {/* Draggable & Resizable Placed Signatures */}
                      {selectedPage.signatures.map((sig) => {
                        const isSigSelected = selectedSigId === sig.id;
                        return (
                          <div
                            key={sig.id}
                            style={{
                              left: `${sig.x * 100}%`,
                              top: `${sig.y * 100}%`,
                              width: `${sig.width * 100}%`,
                              height: `${sig.height * 100}%`,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSigId(sig.id);
                            }}
                            onPointerDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelectedSigId(sig.id);
                              setSigDrag({
                                kind: 'move',
                                sigId: sig.id,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: sig.x,
                                origY: sig.y,
                              });
                            }}
                            className={`absolute touch-none cursor-move transition-shadow ${
                              isSigSelected
                                ? 'border-2 border-dashed border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500/20'
                                : 'border border-transparent hover:border-emerald-400/60'
                            }`}
                          >
                            <img
                              src={sig.dataUrl}
                              alt="Tanda tangan"
                              draggable={false}
                              className="w-full h-full object-contain pointer-events-none"
                            />

                            {isSigSelected && (
                              <>
                                <button
                                  type="button"
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSignature(selectedPage.id, sig.id);
                                  }}
                                  className="absolute -top-2.5 -right-2.5 w-6 h-6 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-md"
                                  title="Hapus tanda tangan"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>

                                <div
                                  onPointerDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setSigDrag({
                                      kind: 'resize',
                                      sigId: sig.id,
                                      startClientX: e.clientX,
                                      startClientY: e.clientY,
                                      origW: sig.width,
                                      origH: sig.height,
                                    });
                                  }}
                                  className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full bg-emerald-500 border-2 border-white shadow-md cursor-nwse-resize touch-none"
                                  title="Tarik untuk ubah ukuran"
                                />
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* CamScanner Bottom Action Dock */}
                  <div className="px-3 py-2.5 border-t border-slate-800/80 bg-[#131C30] flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCroppingId(selectedPage.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold transition-colors"
                    >
                      <ScanSearch className="w-3.5 h-3.5" />
                      <span>Atur Sudut</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSignatureModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors"
                    >
                      <PenTool className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Tanda Tangan</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void updatePageProcessing(selectedPage.id, {
                          rotation: ((selectedPage.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>Putar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDuplicatePage(selectedPage.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Duplikat</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeletePage(selectedPage.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              )}

              {/* CamScanner Filmstrip Pages Row */}
              <div className="flex items-center gap-3 overflow-x-auto pb-1">
                {pages.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(p.id);
                      setSelectedSigId(null);
                    }}
                    className={`w-24 sm:w-28 shrink-0 rounded-xl border p-1.5 bg-[#111827] text-left transition-all ${
                      selectedPage?.id === p.id
                        ? 'border-emerald-500 ring-2 ring-emerald-500/25'
                        : 'border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="relative aspect-[3/4] rounded-lg overflow-hidden bg-slate-950">
                      <img
                        src={p.processedDataUrl}
                        alt={p.name}
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-slate-900/85 text-[10px] font-mono tabular-nums font-bold text-emerald-400">
                        {idx + 1}
                      </span>
                      {p.signatures.length > 0 && (
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-emerald-500 text-[9px] font-bold text-slate-950">
                          TTD
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[10px] font-medium text-slate-300 truncate px-0.5">
                      {p.name}
                    </div>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-24 sm:w-28 shrink-0 rounded-xl border border-dashed border-slate-700 hover:border-emerald-500/60 bg-[#0F1626] p-2 flex flex-col items-center justify-center gap-1.5 text-slate-400 hover:text-emerald-400 transition-colors self-stretch min-h-[120px]"
                >
                  <Plus className="w-5 h-5" />
                  <span className="text-[11px] font-semibold text-center leading-tight">
                    Tambah Halaman
                  </span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      {/* RIGHT SIDEBAR — Filter & Export */}
      <aside className="w-full lg:w-80 xl:w-[340px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col lg:h-full lg:min-h-0 shrink-0">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <SlidersHorizontal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Filter &amp; Pengaturan Scan
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {selectedPage && (
            <div className="space-y-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Filter Warna Scan
                </span>
                {pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void applyPresetToAllPages(selectedPage.adjustments.preset)}
                    className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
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
                          ? 'border-emerald-600 bg-emerald-50/75 dark:bg-emerald-950/35'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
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
                    className="w-full accent-emerald-600"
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
                    className="w-full accent-emerald-600"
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
                    className="w-full accent-emerald-600"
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
                  className="flex-1 min-w-0 px-3 py-2 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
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
                  className="w-full accent-emerald-600"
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
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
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
            <CloudUpload className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="truncate">Unggah ke Drive ({activeDriveFolder.name})</span>
          </button>
        </div>
      </aside>

      {/* 4-Point CamScanner Corner Adjuster Modal */}
      {croppingPage && (
        <ScanCornerCropModal
          open={Boolean(croppingPage)}
          pageName={croppingPage.name}
          sourceDataUrl={croppingPage.sourceDataUrl}
          initialQuad={croppingPage.quad}
          initialRotation={croppingPage.rotation}
          autoDetected={croppingPage.autoDetected}
          onClose={() => setCroppingId(null)}
          onApply={(res) => {
            const targetId = croppingPage.id;
            setCroppingId(null);
            void updatePageProcessing(targetId, {
              quad: res.quad,
              rotation: res.rotation,
            });
          }}
        />
      )}

      {/* Signature Pad Modal */}
      <SignaturePadModal
        open={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        onSelectSignature={handleAddSignatureToActivePage}
      />
    </div>
  );
}
