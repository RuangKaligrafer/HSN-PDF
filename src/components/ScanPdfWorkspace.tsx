import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  FileImage,
  FileText,
  HardDrive,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  PenTool,
  Plus,
  RefreshCw,
  RotateCw,
  ScanLine,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { PaperSizeKey, WorkspaceExportAction } from '../types/pdf';
import {
  buildScannedImageExportBlob,
  buildScannedPdfBlob,
  DEFAULT_SCAN_ADJUSTMENTS,
  detectDocumentQuadFromDataUrl,
  detectDocumentQuadFromImageData,
  DocumentQuad,
  FULL_DOCUMENT_QUAD,
  processScannedImage,
  SCAN_FILTER_OPTIONS,
  ScanAdjustments,
  ScanExportFormat,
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
import { MobileDockTool, MobileToolDock } from './MobileToolDock';
import { ScanCornerCropModal } from './ScanCornerCropModal';
import { SignaturePadModal } from './SignaturePadModal';

interface ScanPdfWorkspaceProps {
  isActive?: boolean;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  incomingDriveFiles: File[];
  onConsumeDriveFiles: () => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  applyWatermark?: boolean;
}

type SigDragMode =
  | {
      kind: 'move';
      sigId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      activated: boolean;
    }
  | {
      kind: 'resize';
      sigId: string;
      startClientX: number;
      startClientY: number;
      origW: number;
      origH: number;
      activated: boolean;
    };

export function ScanPdfWorkspace({
  isActive = true,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  onRegisterExport,
  incomingDriveFiles,
  onConsumeDriveFiles,
  onNotify,
  applyWatermark = false,
}: ScanPdfWorkspaceProps) {
  const [pages, setPages] = useState<ScannedPageItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fileName, setFileName] = useState('hasil-scan-dokumen');
  const [exportFormat, setExportFormat] = useState<ScanExportFormat>('pdf');
  const [paperSize, setPaperSize] = useState<Exclude<PaperSizeKey, 'custom'>>('a4');
  const [marginMm, setMarginMm] = useState(6);

  const [isDragging, setIsDragging] = useState(false);
  const [processingPage, setProcessingPage] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [croppingId, setCroppingId] = useState<string | null>(null);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [selectedSigId, setSelectedSigId] = useState<string | null>(null);
  const [lockedSigIds, setLockedSigIds] = useState<Record<string, boolean>>({});
  const [sigDrag, setSigDrag] = useState<SigDragMode | null>(null);
  const [mobileToolId, setMobileToolId] = useState<string | null>(null);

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
    setLockedSigIds((prev) => ({ ...prev, [newSig.id]: false }));
    setSignatureModalOpen(false);
    onNotify('success', 'Tanda tangan ditambahkan. Tekan tombol ceklis hijau untuk mengunci posisi.');
  };

  const handleLockSignature = (sigId: string) => {
    setLockedSigIds((prev) => ({ ...prev, [sigId]: true }));
    if (selectedSigId === sigId) setSelectedSigId(null);
    setSigDrag(null);
    onNotify('success', 'Posisi dan ukuran tanda tangan dikunci.');
  };

  const handleToggleAllSignaturesLock = () => {
    if (!selectedPage || selectedPage.signatures.length === 0) return;
    const allLocked = selectedPage.signatures.every((s) => lockedSigIds[s.id]);
    setLockedSigIds((prev) => {
      const next = { ...prev };
      for (const s of selectedPage.signatures) {
        next[s.id] = !allLocked;
      }
      return next;
    });
    if (!allLocked) {
      setSelectedSigId(null);
      setSigDrag(null);
      onNotify('success', 'Semua tanda tangan di halaman ini dikunci.');
    } else {
      setSelectedSigId(selectedPage.signatures[0].id);
      onNotify('info', 'Kunci tanda tangan dibuka. Anda dapat menggeser atau mengubah ukuran.');
    }
  };

  const handleDeleteSignature = (pageId: string, sigId: string) => {
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? { ...p, signatures: p.signatures.filter((s) => s.id !== sigId) }
          : p
      )
    );
    setLockedSigIds((prev) => {
      const next = { ...prev };
      delete next[sigId];
      return next;
    });
    if (selectedSigId === sigId) setSelectedSigId(null);
  };

  // Drag / Resize placed signature directly on active scanned page (with 4px jitter threshold)
  useEffect(() => {
    if (!sigDrag || !selectedPage) return;

    const onMove = (e: PointerEvent) => {
      if (lockedSigIds[sigDrag.sigId]) return;
      const box = pagePreviewBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (!sigDrag.activated) {
        const dist = Math.hypot(e.clientX - sigDrag.startClientX, e.clientY - sigDrag.startClientY);
        if (dist < 4) return;
        sigDrag.activated = true;
      }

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
  }, [sigDrag, selectedPage, lockedSigIds]);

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

  const handleExportResult = useCallback(async () => {
    if (pages.length === 0 || exporting) return;
    setExporting(true);
    try {
      const res =
        exportFormat === 'pdf'
          ? await buildScannedPdfBlob(pages, { fileName, paperSize, marginMm, applyWatermark })
          : await buildScannedImageExportBlob(pages, { fileName, applyWatermark });

      triggerBlobDownload(res.blob, res.fileName);
      onNotify(
        'success',
        exportFormat === 'pdf'
          ? `PDF hasil scan (${pages.length} halaman) berhasil diunduh.`
          : pages.length > 1
          ? `ZIP gambar hasil scan (${pages.length} halaman) berhasil diunduh.`
          : 'Gambar JPEG hasil scan berhasil diunduh.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal membuat file hasil scan.');
    } finally {
      setExporting(false);
    }
  }, [applyWatermark, exportFormat, exporting, fileName, marginMm, onNotify, pages, paperSize]);

  const handleRequestDriveUpload = useCallback(() => {
    if (pages.length === 0) return;
    const baseName = (fileName || 'hasil-scan-dokumen').replace(/\.(pdf|zip|jpe?g|png)$/i, '');
    const isPdf = exportFormat === 'pdf';
    const targetName = isPdf
      ? sanitizeFileName(baseName, 'pdf')
      : pages.length > 1
      ? sanitizeFileName(`${baseName}-gambar`, 'zip')
      : sanitizeFileName(baseName, 'jpg');
    const targetMime = isPdf
      ? 'application/pdf'
      : pages.length > 1
      ? 'application/zip'
      : 'image/jpeg';

    onRequestDriveUpload({
      defaultFileName: targetName,
      mimeType: targetMime,
      description: `${isPdf ? 'PDF' : 'Gambar'} hasil scan (${pages.length} halaman) akan dibuat dan diunggah ke folder Google Drive "${activeDriveFolder.name}".`,
      buildBlob: async () =>
        isPdf
          ? buildScannedPdfBlob(pages, { fileName, paperSize, marginMm, applyWatermark })
          : buildScannedImageExportBlob(pages, { fileName, applyWatermark }),
    });
  }, [
    activeDriveFolder.name,
    applyWatermark,
    exportFormat,
    fileName,
    marginMm,
    onRequestDriveUpload,
    pages,
    paperSize,
  ]);

  const exportFnRef = useRef(handleExportResult);
  exportFnRef.current = handleExportResult;
  const driveFnRef = useRef(handleRequestDriveUpload);
  driveFnRef.current = handleRequestDriveUpload;

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    const label =
      exportFormat === 'pdf'
        ? `PDF Scan (${pages.length} Hal)`
        : pages.length > 1
        ? `ZIP Gambar (${pages.length} Hal)`
        : 'Gambar JPEG';
    onRegisterExport({
      label,
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: pages.length === 0,
      busy: exporting,
      onDownload: () => exportFnRef.current(),
      onUploadToDrive: () => driveFnRef.current(),
    });
  }, [isActive, onRegisterExport, exportFormat, pages.length, activeDriveFolder.name, exporting]);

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
  const hasSignaturesOnPage = Boolean(selectedPage && selectedPage.signatures.length > 0);
  const allSigsLockedOnPage = Boolean(
    hasSignaturesOnPage && selectedPage?.signatures.every((s) => lockedSigIds[s.id])
  );

  const formatExtLabel =
    exportFormat === 'pdf' ? '.pdf' : pages.length > 1 ? '.zip' : '.jpg';

  const renderFormatAndPaperControls = () => (
    <div className="space-y-3.5">
      <div>
        <span className="block text-xs font-semibold text-slate-900 dark:text-white mb-1.5">
          Format Unduhan
        </span>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setExportFormat('pdf')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
              exportFormat === 'pdf'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>PDF (.pdf)</span>
          </button>
          <button
            type="button"
            onClick={() => setExportFormat('image')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors ${
              exportFormat === 'image'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileImage className="w-3.5 h-3.5" />
            <span>Gambar (JPG)</span>
          </button>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
          {exportFormat === 'pdf'
            ? 'Semua halaman digabung rapi ke 1 dokumen PDF.'
            : pages.length > 1
            ? 'Lebih dari 1 halaman diunduh sebagai arsip ZIP berisi JPEG.'
            : 'Diekspor langsung menjadi gambar JPEG siap kirim.'}
        </p>
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
          Nama File Hasil
        </label>
        <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
          <input
            type="text"
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            className="flex-1 min-w-0 px-3 py-2 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
          />
          <span className="px-2.5 text-xs font-mono text-slate-400">{formatExtLabel}</span>
        </div>
      </div>

      {exportFormat === 'pdf' && (
        <>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Ukuran Kertas PDF
            </label>
            <select
              value={paperSize}
              onChange={(e) =>
                setPaperSize(e.target.value as Exclude<PaperSizeKey, 'custom'>)
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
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
        </>
      )}
    </div>
  );

  const renderFilterControls = () =>
    selectedPage ? (
      <div className="space-y-4">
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
    ) : (
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Unggah atau pindai halaman dokumen terlebih dahulu untuk mengatur filter.
      </p>
    );

  const mobileTools: MobileDockTool[] = [
    {
      id: 'format',
      label: 'Format & Kertas',
      icon: exportFormat === 'pdf' ? FileText : FileImage,
      badge: exportFormat.toUpperCase(),
      content: renderFormatAndPaperControls(),
    },
    {
      id: 'filter',
      label: 'Filter Scan',
      icon: SlidersHorizontal,
      disabled: !selectedPage,
      content: renderFilterControls(),
    },
    {
      id: 'pages',
      label: 'Halaman',
      icon: Layers,
      badge: pages.length,
      content: (
        <div className="space-y-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {pages.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedId(p.id);
                  setSelectedSigId(null);
                  setMobileToolId(null);
                }}
                className={`w-20 shrink-0 rounded-xl border p-1 bg-slate-950 text-left ${
                  selectedPage?.id === p.id
                    ? 'border-emerald-500 ring-2 ring-emerald-500/30'
                    : 'border-slate-700'
                }`}
              >
                <div className="relative aspect-[3/4] rounded-md overflow-hidden bg-slate-900">
                  <img src={p.processedDataUrl} alt={p.name} className="w-full h-full object-contain" />
                  <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-slate-900/85 text-[9px] font-mono text-emerald-400 font-bold">
                    {idx + 1}
                  </span>
                </div>
              </button>
            ))}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-20 shrink-0 aspect-[3/4] rounded-xl border border-dashed border-slate-400 dark:border-slate-600 flex flex-col items-center justify-center gap-1 text-slate-500 dark:text-slate-300"
            >
              <Plus className="w-4 h-4" />
              <span className="text-[10px] font-semibold">Tambah</span>
            </button>
          </div>
          {selectedPage && (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  void updatePageProcessing(selectedPage.id, {
                    rotation: ((selectedPage.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                  })
                }
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center justify-center gap-1"
              >
                <RotateCw className="w-3.5 h-3.5" /> Putar
              </button>
              <button
                type="button"
                onClick={() => handleDuplicatePage(selectedPage.id)}
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium flex items-center justify-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" /> Duplikat
              </button>
              <button
                type="button"
                onClick={() => handleDeletePage(selectedPage.id)}
                className="py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-medium flex items-center justify-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Hapus
              </button>
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 h-full overflow-hidden"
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

      {/* CENTER CAMSCANNER STUDIO (Pinned on Mobile) */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full relative bg-[#0B101B] text-slate-100 overflow-hidden">
        {/* CamScanner Studio Top Bar */}
        <div className="min-h-11 px-3 sm:px-4 py-1.5 border-b border-slate-800/90 bg-[#0E1525] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <ScanLine className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-white truncate">CamScan Studio</span>
              <span className="font-mono tabular-nums text-[11px] text-emerald-400 shrink-0">
                {pages.length} Hal
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={cameraStarting}
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{cameraStarting ? 'Membuka...' : 'Kamera'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/90 hover:bg-slate-700 text-slate-100 text-xs font-medium transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
              <span>Foto</span>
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

        {/* Viewport (Canvas Locked inside Main Area) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-4 flex flex-col gap-3">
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
                <canvas
                  ref={overlayCanvasRef}
                  className="pointer-events-none absolute inset-0 w-full h-full"
                />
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
            <div className="flex-1 flex items-center justify-center">
              <div className="w-full max-w-lg rounded-2xl border border-dashed border-slate-700/80 bg-[#111827]/90 p-6 sm:p-10 text-center shadow-xl">
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto mb-3 sm:mb-4">
                  <ScanSearch className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
                <h1 className="text-base sm:text-xl font-bold text-white">
                  Scan Dokumen Ala CamScanner
                </h1>
                <p className="text-xs sm:text-sm text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
                  Deteksi tepi kertas otomatis seperti Google Drive Scan, atur 4 titik sudut manual dengan kaca pembesar, tambahkan tanda tangan terkunci, lalu simpan sebagai PDF atau Gambar.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={cameraStarting}
                    onClick={() => void startCamera('environment')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs sm:text-sm font-bold transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Mulai Scan Kamera</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs sm:text-sm font-medium transition-colors"
                  >
                    <Upload className="w-4 h-4 text-emerald-400" />
                    <span>Pilih Foto Dokumen</span>
                  </button>
                </div>
              </div>
            </div>
          ) : pages.length > 0 ? (
            <div className="max-w-4xl w-full mx-auto flex-1 flex flex-col gap-3 min-h-0">
              {selectedPage && (
                <div className="flex-1 min-h-0 rounded-2xl border border-slate-800 bg-[#0F1626] overflow-hidden shadow-2xl flex flex-col">
                  {/* Sheet Status Subheader */}
                  <div className="px-3.5 py-2 border-b border-slate-800/80 bg-[#131C30] flex items-center justify-between gap-2 text-xs shrink-0">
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
                    <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                      {selectedPage.width} × {selectedPage.height}
                    </span>
                  </div>

                  {/* Sticky Document Paper Stage */}
                  <div
                    className="relative flex-1 min-h-0 w-full flex items-center justify-center p-3 sm:p-5 bg-[#070A12] overflow-hidden"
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
                      className="relative inline-block shadow-2xl select-none max-h-full"
                    >
                      <img
                        src={selectedPage.processedDataUrl}
                        alt={selectedPage.name}
                        draggable={false}
                        className="block max-h-[42dvh] lg:max-h-[54vh] max-w-full w-auto h-auto rounded-sm bg-white pointer-events-none"
                      />

                      {/* Draggable / Lockable Placed Signatures */}
                      {selectedPage.signatures.map((sig) => {
                        const isLocked = Boolean(lockedSigIds[sig.id]);
                        const isSigSelected = !isLocked && selectedSigId === sig.id;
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
                              if (isLocked) return;
                              e.stopPropagation();
                              setSelectedSigId(sig.id);
                            }}
                            onPointerDown={(e) => {
                              if (isLocked) return;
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
                                activated: false,
                              });
                            }}
                            className={`absolute transition-shadow ${
                              isLocked
                                ? 'pointer-events-none border border-emerald-500/35'
                                : isSigSelected
                                ? 'touch-none cursor-move border-2 border-dashed border-emerald-500 bg-emerald-500/5 ring-2 ring-emerald-500/20'
                                : 'touch-none cursor-move border border-transparent hover:border-emerald-400/60'
                            }`}
                          >
                            <img
                              src={sig.dataUrl}
                              alt="Tanda tangan"
                              draggable={false}
                              className="w-full h-full object-contain pointer-events-none"
                            />

                            {isLocked && (
                              <span className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs pointer-events-none">
                                <Lock className="w-2.5 h-2.5" />
                              </span>
                            )}

                            {isSigSelected && (
                              <>
                                {/* Green Checkmark Lock Button */}
                                <button
                                  type="button"
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleLockSignature(sig.id);
                                  }}
                                  className="absolute -top-3 -left-3 w-6 h-6 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-md ring-2 ring-white"
                                  title="Kunci posisi & ukuran tanda tangan"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>

                                {/* Delete Button */}
                                <button
                                  type="button"
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSignature(selectedPage.id, sig.id);
                                  }}
                                  className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-md ring-2 ring-white"
                                  title="Hapus tanda tangan"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>

                                {/* Resize Handle */}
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
                                      activated: false,
                                    });
                                  }}
                                  className="absolute -bottom-2.5 -right-2.5 w-6 h-6 rounded-full bg-emerald-500 border-2 border-white shadow-md cursor-nwse-resize touch-none"
                                  title="Tarik untuk ubah ukuran"
                                />
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* CamScanner Quick Action Bar (Horizontally scrollable on narrow mobile screens) */}
                  <div className="px-3 py-2 border-t border-slate-800/80 bg-[#131C30] flex items-center gap-1.5 overflow-x-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => setCroppingId(selectedPage.id)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold transition-colors"
                    >
                      <ScanSearch className="w-3.5 h-3.5" />
                      <span>Atur Sudut</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSignatureModalOpen(true)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors"
                    >
                      <PenTool className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Tanda Tangan</span>
                    </button>

                    {hasSignaturesOnPage && (
                      <button
                        type="button"
                        onClick={handleToggleAllSignaturesLock}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                          allSigsLockedOnPage
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                            : 'bg-emerald-600 hover:bg-emerald-700 border-emerald-500 text-white'
                        }`}
                      >
                        {allSigsLockedOnPage ? (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Buka Kunci TTD</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Kunci TTD</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void updatePageProcessing(selectedPage.id, {
                          rotation: ((selectedPage.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                        })
                      }
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>Putar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDuplicatePage(selectedPage.id)}
                      className="hidden lg:inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Duplikat</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeletePage(selectedPage.id)}
                      className="hidden lg:inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-xs font-medium transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Desktop CamScanner Filmstrip Pages Row */}
              <div className="hidden lg:flex items-center gap-3 overflow-x-auto pb-1 shrink-0">
                {pages.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(p.id);
                      setSelectedSigId(null);
                    }}
                    className={`w-24 shrink-0 rounded-xl border p-1.5 bg-[#111827] text-left transition-all ${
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
                  className="w-24 shrink-0 rounded-xl border border-dashed border-slate-700 hover:border-emerald-500/60 bg-[#0F1626] p-2 flex flex-col items-center justify-center gap-1.5 text-slate-400 hover:text-emerald-400 transition-colors self-stretch min-h-[108px]"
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

      {/* DESKTOP RIGHT SIDEBAR — Filter & Format Settings */}
      <aside className="hidden lg:flex w-80 xl:w-[340px] border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col h-full min-h-0 shrink-0">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <SlidersHorizontal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Filter &amp; Pengaturan Scan
          </h2>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {selectedPage && (
            <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
              {renderFilterControls()}
            </div>
          )}

          {renderFormatAndPaperControls()}

          {applyWatermark && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-snug bg-amber-50/70 dark:bg-amber-950/30 p-2.5 rounded-lg border border-amber-200/80 dark:border-amber-900">
              Versi Gratis menyertakan lencana HSN PDF kecil di sudut kanan bawah hasil ekspor.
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
