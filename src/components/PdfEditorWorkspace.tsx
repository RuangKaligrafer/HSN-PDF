import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Blend,
  Bold,
  Check,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  FileEdit,
  HardDrive,
  ImagePlus,
  Italic,
  Layers,
  Loader2,
  Lock,
  MousePointer2,
  Redo2,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { WorkspaceExportAction } from '../types/pdf';
import { FULL_CROP } from '../utils/cropImage';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { createId, loadImageElement, readImageFiles } from '../utils/imageLoader';
import { formatFileSize } from '../utils/paperSizes';
import {
  exportEditedPdfBlob,
  ExtractedPdfImageBlock,
  ExtractedPdfTextBlock,
  ImageBlendMode,
  ImageCropShape,
  LoadedEditablePdf,
  loadPdfForEditing,
  PdfEditImageItem,
  PdfEditMaskItem,
  PdfEditsState,
  PdfEditTextItem,
  processImageEffectsToDataUrl,
  sampleImageCornerColor,
} from '../utils/pdfEditorEngine';
import { triggerBlobDownload } from '../utils/pdfExtractor';
import { generateSamplePdfBuffer } from '../utils/sampleAssets';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { ImageCropModal } from './ImageCropModal';
import { MobileToolDock } from './MobileToolDock';

interface PdfEditorWorkspaceProps {
  isActive?: boolean;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingDrivePdf: File | null;
  onConsumeDrivePdf: () => void;
  incomingDriveImages: File[];
  onConsumeDriveImages: () => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

type EditorTool = 'select' | 'add-text' | 'add-mask' | 'grab-image';
type ResizeHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
type SelectedRef =
  | { kind: 'text'; id: string }
  | { kind: 'image'; id: string }
  | { kind: 'mask'; id: string }
  | null;

const EMPTY_EDITS: PdfEditsState = {
  textItems: [],
  imageItems: [],
  maskItems: [],
};

// Match StandardFonts (Helvetica, TimesRoman, Courier) 1:1 on canvas preview
const PDF_FONT_STYLE_MAP: Record<PdfEditTextItem['fontFamily'], string> = {
  sans: 'Helvetica, Arial, "Liberation Sans", sans-serif',
  serif: '"Times New Roman", Times, Georgia, serif',
  mono: '"Courier New", Courier, monospace',
};

const CROP_SHAPE_OPTIONS: Array<{ id: ImageCropShape; label: string }> = [
  { id: 'rect', label: 'Persegi' },
  { id: 'rounded', label: 'Membulat' },
  { id: 'circle', label: 'Lingkaran' },
  { id: 'pill', label: 'Kapsul' },
  { id: 'hexagon', label: 'Segi 6' },
  { id: 'diamond', label: 'Ketupat' },
  { id: 'star', label: 'Bintang' },
];

const BLEND_MODE_OPTIONS: Array<{ id: ImageBlendMode; label: string; hint: string }> = [
  { id: 'normal', label: 'Normal', hint: 'Tampilan standar tanpa pencampuran warna' },
  { id: 'multiply', label: 'Multiply', hint: 'Menghilangkan latar putih secara alami (cocok untuk tanda tangan/stempel)' },
  { id: 'darken', label: 'Darken', hint: 'Hanya menampilkan warna yang lebih gelap dari latar PDF' },
  { id: 'screen', label: 'Screen', hint: 'Menghilangkan latar hitam/gelap agar menyatu di latar terang' },
];

export function PdfEditorWorkspace({
  isActive = true,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingDrivePdf,
  onConsumeDrivePdf,
  incomingDriveImages,
  onConsumeDriveImages,
  onRegisterExport,
  onNotify,
}: PdfEditorWorkspaceProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedEditablePdf | null>(null);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [edits, setEdits] = useState<PdfEditsState>(EMPTY_EDITS);
  const [historyPast, setHistoryPast] = useState<PdfEditsState[]>([]);
  const [historyFuture, setHistoryFuture] = useState<PdfEditsState[]>([]);

  const [tool, setTool] = useState<EditorTool>('select');
  const [selected, setSelected] = useState<SelectedRef>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [showElementHints, setShowElementHints] = useState(true);
  const [lockImageAspect, setLockImageAspect] = useState(true);
  const [lockedImageIds, setLockedImageIds] = useState<Record<string, boolean>>({});
  const [mobileDockTool, setMobileDockTool] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  // Marquee rect for grabbing any region of the PDF as an editable image
  const [grabDraftRect, setGrabDraftRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const [outputName, setOutputName] = useState('HSN-PDF-Edited');
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [loadingState, setLoadingState] = useState<{ percent: number; label: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ percent: number; label: string } | null>(
    null
  );
  const [cropImageId, setCropImageId] = useState<string | null>(null);

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const pagePaperRef = useRef<HTMLDivElement>(null);

  const activePage = loadedPdf?.pages[activePageIndex] || null;

  const commitEdits = useCallback((updater: (prev: PdfEditsState) => PdfEditsState) => {
    setEdits((prev) => {
      const next = updater(prev);
      setHistoryPast((h) => [...h.slice(-24), prev]);
      setHistoryFuture([]);
      return next;
    });
  }, []);

  const handleUndo = () => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryPast((h) => h.slice(0, -1));
    setHistoryFuture((f) => [edits, ...f.slice(0, 24)]);
    setEdits(prev);
    setSelected(null);
    setEditingTextId(null);
  };

  const handleRedo = () => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryFuture((f) => f.slice(1));
    setHistoryPast((h) => [...h.slice(-24), edits]);
    setEdits(next);
    setSelected(null);
    setEditingTextId(null);
  };

  const openPdfBuffer = async (buffer: ArrayBuffer, fileName: string, fileSize: number) => {
    setLoadingState({ percent: 10, label: 'Membuka PDF untuk diedit...' });
    try {
      const loaded = await loadPdfForEditing(buffer, fileName, fileSize, (pct, lbl) => {
        setLoadingState({ percent: pct, label: lbl });
      });
      setLoadedPdf(loaded);
      setActivePageIndex(0);
      setEdits(EMPTY_EDITS);
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelected(null);
      setEditingTextId(null);
      setTool('select');
      setOutputName(`${fileName.replace(/\.pdf$/i, '')}-edit`);

      const firstW = loaded.pages[0]?.widthPt || 595;
      setZoom(firstW > 700 ? 0.85 : 1.05);

      const totalTexts = loaded.pages.reduce((sum, p) => sum + p.extractedTexts.length, 0);
      const totalImgs = loaded.pages.reduce((sum, p) => sum + p.extractedImages.length, 0);
      onNotify(
        'success',
        `${fileName} dimuat (${loaded.pages.length} hal · ${totalTexts} teks & ${totalImgs} gambar terdeteksi).`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? `Gagal membuka PDF: ${err.message}` : 'File PDF tidak valid.'
      );
    } finally {
      setLoadingState(null);
    }
  };

  const handleOpenPdfFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      onNotify('error', 'Harap pilih file PDF (.pdf) untuk diedit.');
      return;
    }
    const buf = await file.arrayBuffer();
    await openPdfBuffer(buf, file.name, file.size);
  };

  const addImagesToActivePage = useCallback(
    async (files: File[], dropPt?: { x: number; y: number }) => {
      if (!activePage) {
        onNotify('info', 'Buka file PDF terlebih dahulu sebelum menambahkan gambar.');
        return;
      }
      const loadedImgs = await readImageFiles(files);
      if (loadedImgs.length === 0) return;

      const created: PdfEditImageItem[] = [];
      for (let idx = 0; idx < loadedImgs.length; idx++) {
        const img = loadedImgs[idx];
        const maxW = Math.min(220, activePage.widthPt * 0.45);
        const ratio = img.height / Math.max(1, img.width);
        const w = Math.max(48, Math.min(maxW, img.width * 0.5));
        const h = Math.max(36, w * ratio);
        const baseX = dropPt ? dropPt.x - w / 2 : (activePage.widthPt - w) / 2 + idx * 18;
        const baseY = dropPt ? dropPt.y - h / 2 : (activePage.heightPt - h) / 2 + idx * 18;
        const cornerColor = await sampleImageCornerColor(img.dataUrl);

        created.push({
          id: createId('pdfimg'),
          pageIndex: activePage.pageIndex,
          name: img.name,
          x: Math.max(8, Math.min(activePage.widthPt - w - 8, baseX)),
          y: Math.max(8, Math.min(activePage.heightPt - h - 8, baseY)),
          width: w,
          height: h,
          rotation: 0,
          opacity: 1,
          dataUrl: img.dataUrl,
          processedDataUrl: img.dataUrl,
          originalDataUrl: img.originalDataUrl || img.dataUrl,
          originalWidth: img.originalWidth || img.width,
          originalHeight: img.originalHeight || img.height,
          crop: FULL_CROP,
          mimeType: img.type || 'image/png',
          cropShape: 'rect',
          cornerRadiusPct: 16,
          blendMode: 'normal',
          removeSolidBg: false,
          removeBgColor: cornerColor,
          removeBgTolerance: 22,
          removeBgFeather: 12,
        });
      }

      commitEdits((prev) => ({
        ...prev,
        imageItems: [...prev.imageItems, ...created],
      }));
      setSelected({ kind: 'image', id: created[created.length - 1].id });
      setTool('select');
      onNotify('success', `${created.length} gambar ditambahkan ke halaman ${activePage.pageNumber}.`);
    },
    [activePage, commitEdits, onNotify]
  );

  // Consume Drive PDF & images routed from App
  useEffect(() => {
    if (incomingDrivePdf) {
      const f = incomingDrivePdf;
      onConsumeDrivePdf();
      void handleOpenPdfFile(f);
    }
  }, [incomingDrivePdf, onConsumeDrivePdf]);

  useEffect(() => {
    if (incomingDriveImages.length > 0) {
      const imgs = incomingDriveImages;
      onConsumeDriveImages();
      void addImagesToActivePage(imgs);
    }
  }, [incomingDriveImages, onConsumeDriveImages, addImagesToActivePage]);

  const handleLoadSamplePdf = async () => {
    const sample = generateSamplePdfBuffer();
    await openPdfBuffer(sample.buffer, sample.fileName, sample.size);
  };

  // Convert an extracted existing PDF text block into a seamless, font-matched editable text item
  const startEditingExistingTextBlock = (block: ExtractedPdfTextBlock) => {
    const already = edits.textItems.find(
      (t) => t.pageIndex === block.pageIndex && t.sourceBlockId === block.id
    );
    if (already) {
      setSelected({ kind: 'text', id: already.id });
      setEditingTextId(already.id);
      return;
    }

    const newItem: PdfEditTextItem = {
      id: createId('pdftxt'),
      pageIndex: block.pageIndex,
      sourceBlockId: block.id,
      origCoverRect: {
        x: block.x,
        y: block.y,
        width: block.width,
        height: block.height,
      },
      origCoverBgColor: block.sampleBgColor || '#ffffff',
      x: block.x,
      y: block.y,
      width: Math.max(block.width + 12, 60),
      height: Math.max(block.height, block.fontSizePt * 1.25),
      text: block.text,
      fontSizePt: Math.max(6, Math.min(72, block.fontSizePt)),
      fontFamily: block.fontFamily,
      bold: block.bold,
      italic: block.italic,
      color: block.sampleTextColor || '#0f172a',
      bgColor: block.sampleBgColor || '#ffffff',
      // Transparent text box by default — ONLY origCoverRect erases old glyphs seamlessly!
      hasBgCover: false,
      opacity: 1,
    };

    commitEdits((prev) => ({
      ...prev,
      textItems: [...prev.textItems, newItem],
    }));
    setSelected({ kind: 'text', id: newItem.id });
    setEditingTextId(newItem.id);
    setTool('select');
  };

  // Convert an existing embedded image in the PDF into a movable, scalable, shape-croppable layer
  const startEditingExistingImageBlock = (imgBlock: ExtractedPdfImageBlock) => {
    const already = edits.imageItems.find(
      (img) => img.pageIndex === imgBlock.pageIndex && img.sourceImageId === imgBlock.id
    );
    if (already) {
      setSelected({ kind: 'image', id: already.id });
      return;
    }

    const newImg: PdfEditImageItem = {
      id: createId('pdfimg'),
      pageIndex: imgBlock.pageIndex,
      sourceImageId: imgBlock.id,
      origCoverRect: {
        x: imgBlock.x,
        y: imgBlock.y,
        width: imgBlock.width,
        height: imgBlock.height,
      },
      origCoverBgColor: imgBlock.sampleBgColor || '#ffffff',
      name: imgBlock.name,
      x: imgBlock.x,
      y: imgBlock.y,
      width: imgBlock.width,
      height: imgBlock.height,
      rotation: 0,
      opacity: 1,
      dataUrl: imgBlock.dataUrl,
      processedDataUrl: imgBlock.dataUrl,
      originalDataUrl: imgBlock.dataUrl,
      originalWidth: imgBlock.naturalWidth,
      originalHeight: imgBlock.naturalHeight,
      crop: FULL_CROP,
      mimeType: 'image/png',
      cropShape: 'rect',
      cornerRadiusPct: 16,
      blendMode: 'normal',
      removeSolidBg: false,
      removeBgColor: imgBlock.cornerColor || '#ffffff',
      removeBgTolerance: 22,
      removeBgFeather: 12,
    };

    commitEdits((prev) => ({
      ...prev,
      imageItems: [...prev.imageItems, newImg],
    }));
    setSelected({ kind: 'image', id: newImg.id });
    setTool('select');
    onNotify(
      'info',
      `${imgBlock.name} dipilih — seret untuk geser, ubah skala, crop bershape, atau blending warna latar.`
    );
  };

  // Grab ANY region of the PDF page (great for vector logos/charts/scans) as an editable image
  const grabRegionAsEditableImage = async (regionPt: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => {
    if (!activePage) return;
    try {
      const pageImg = await loadImageElement(activePage.renderDataUrl);
      const scaleX = pageImg.naturalWidth / Math.max(1, activePage.widthPt);
      const scaleY = pageImg.naturalHeight / Math.max(1, activePage.heightPt);

      const sx = Math.max(0, Math.floor(regionPt.x * scaleX));
      const sy = Math.max(0, Math.floor(regionPt.y * scaleY));
      const sw = Math.max(4, Math.min(pageImg.naturalWidth - sx, Math.ceil(regionPt.width * scaleX)));
      const sh = Math.max(4, Math.min(pageImg.naturalHeight - sy, Math.ceil(regionPt.height * scaleY)));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(pageImg, sx, sy, sw, sh, 0, 0, sw, sh);
      const dataUrl = canvas.toDataURL('image/png');
      const cornerColor = await sampleImageCornerColor(dataUrl);

      // Sample page perimeter background color right outside the grabbed box
      const bgCanvas = document.createElement('canvas');
      bgCanvas.width = 4;
      bgCanvas.height = 1;
      const bgCtx = bgCanvas.getContext('2d');
      let origBg = '#ffffff';
      if (bgCtx) {
        const pxX = Math.max(0, Math.min(pageImg.naturalWidth - 1, sx - 2));
        const pxY = Math.max(0, Math.min(pageImg.naturalHeight - 1, sy - 2));
        bgCtx.drawImage(pageImg, pxX, pxY, 1, 1, 0, 0, 1, 1);
        const d = bgCtx.getImageData(0, 0, 1, 1).data;
        const hex = (n: number) => n.toString(16).padStart(2, '0');
        origBg = `#${hex(d[0])}${hex(d[1])}${hex(d[2])}`;
      }

      const item: PdfEditImageItem = {
        id: createId('pdfimg'),
        pageIndex: activePage.pageIndex,
        origCoverRect: { ...regionPt },
        origCoverBgColor: origBg,
        name: `Potongan Area PDF`,
        x: regionPt.x,
        y: regionPt.y,
        width: regionPt.width,
        height: regionPt.height,
        rotation: 0,
        opacity: 1,
        dataUrl,
        processedDataUrl: dataUrl,
        originalDataUrl: dataUrl,
        originalWidth: sw,
        originalHeight: sh,
        crop: FULL_CROP,
        mimeType: 'image/png',
        cropShape: 'rect',
        cornerRadiusPct: 16,
        blendMode: 'normal',
        removeSolidBg: false,
        removeBgColor: cornerColor,
        removeBgTolerance: 22,
        removeBgFeather: 12,
      };

      commitEdits((prev) => ({
        ...prev,
        imageItems: [...prev.imageItems, item],
      }));
      setSelected({ kind: 'image', id: item.id });
      setTool('select');
      onNotify('success', 'Area gambar diambil dari PDF — siap digeser, diubah skala, atau di-crop.');
    } catch {
      onNotify('error', 'Gagal mengambil area gambar dari halaman PDF.');
    }
  };

  const addNewTextAt = (xPt: number, yPt: number) => {
    if (!activePage) return;
    const width = Math.min(200, activePage.widthPt - 24);
    const height = 30;
    const item: PdfEditTextItem = {
      id: createId('pdftxt'),
      pageIndex: activePage.pageIndex,
      x: Math.max(8, Math.min(activePage.widthPt - width - 8, xPt)),
      y: Math.max(8, Math.min(activePage.heightPt - height - 8, yPt)),
      width,
      height,
      text: 'Teks baru di sini',
      fontSizePt: 12,
      fontFamily: 'sans',
      bold: false,
      italic: false,
      color: '#0f172a',
      bgColor: '#ffffff',
      hasBgCover: false,
      opacity: 1,
    };
    commitEdits((prev) => ({ ...prev, textItems: [...prev.textItems, item] }));
    setSelected({ kind: 'text', id: item.id });
    setEditingTextId(item.id);
    setTool('select');
  };

  const addNewMaskAt = (xPt: number, yPt: number) => {
    if (!activePage) return;
    const width = 140;
    const height = 44;
    const item: PdfEditMaskItem = {
      id: createId('pdfmask'),
      pageIndex: activePage.pageIndex,
      x: Math.max(4, Math.min(activePage.widthPt - width - 4, xPt - width / 2)),
      y: Math.max(4, Math.min(activePage.heightPt - height - 4, yPt - height / 2)),
      width,
      height,
      color: '#ffffff',
      opacity: 1,
    };
    commitEdits((prev) => ({ ...prev, maskItems: [...prev.maskItems, item] }));
    setSelected({ kind: 'mask', id: item.id });
    setTool('select');
  };

  const handlePaperPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePage) return;
    const target = e.target as HTMLElement;

    const rect = pagePaperRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startXPt = Math.max(0, Math.min(activePage.widthPt, (e.clientX - rect.left) / zoom));
    const startYPt = Math.max(0, Math.min(activePage.heightPt, (e.clientY - rect.top) / zoom));

    // Grab-image marquee mode works anywhere on the paper!
    if (tool === 'grab-image') {
      e.preventDefault();
      let finalRect = { x: startXPt, y: startYPt, width: 0, height: 0 };
      setGrabDraftRect(finalRect);

      const onMove = (ev: PointerEvent) => {
        const curX = Math.max(0, Math.min(activePage.widthPt, (ev.clientX - rect.left) / zoom));
        const curY = Math.max(0, Math.min(activePage.heightPt, (ev.clientY - rect.top) / zoom));
        finalRect = {
          x: Math.min(startXPt, curX),
          y: Math.min(startYPt, curY),
          width: Math.abs(curX - startXPt),
          height: Math.abs(curY - startYPt),
        };
        setGrabDraftRect(finalRect);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setGrabDraftRect(null);
        if (finalRect.width >= 14 && finalRect.height >= 14) {
          void grabRegionAsEditableImage(finalRect);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (target.closest('[data-editor-item="true"]')) return;

    if (tool === 'add-text') {
      addNewTextAt(startXPt, startYPt);
      return;
    }
    if (tool === 'add-mask') {
      addNewMaskAt(startXPt, startYPt);
      return;
    }
    setSelected(null);
    setEditingTextId(null);
  };

  // Drag & 4-corner resize pointer handler for text, image (with aspect-ratio lock), and mask items
  const startItemDragOrResize = (
    e: React.PointerEvent,
    kind: 'text' | 'image' | 'mask',
    id: string,
    handle: ResizeHandle
  ) => {
    if (e.button !== 0 || !activePage) return;
    if (kind === 'image' && lockedImageIds[id]) {
      setSelected({ kind, id });
      return;
    }
    e.stopPropagation();
    setSelected({ kind, id });
    if (kind !== 'text' || editingTextId !== id) {
      setEditingTextId(null);
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const snapshotBefore = edits;

    const orig =
      kind === 'text'
        ? edits.textItems.find((t) => t.id === id)
        : kind === 'image'
        ? edits.imageItems.find((i) => i.id === id)
        : edits.maskItems.find((m) => m.id === id);
    if (!orig) return;

    const origX = orig.x;
    const origY = orig.y;
    const origW = orig.width;
    const origH = orig.height;
    const aspect = origW / Math.max(1, origH);
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dxPt = (ev.clientX - startX) / zoom;
      const dyPt = (ev.clientY - startY) / zoom;
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      moved = true;

      let nextX = origX;
      let nextY = origY;
      let nextW = origW;
      let nextH = origH;

      if (handle === 'move') {
        nextX = Math.max(0, Math.min(activePage.widthPt - origW, origX + dxPt));
        nextY = Math.max(0, Math.min(activePage.heightPt - origH, origY + dyPt));
      } else {
        const keepRatio = kind === 'image' && lockImageAspect && !ev.shiftKey;

        if (handle === 'se') {
          nextW = Math.max(20, origW + dxPt);
          nextH = keepRatio ? nextW / aspect : Math.max(14, origH + dyPt);
        } else if (handle === 'sw') {
          nextW = Math.max(20, origW - dxPt);
          nextH = keepRatio ? nextW / aspect : Math.max(14, origH + dyPt);
          nextX = origX + (origW - nextW);
        } else if (handle === 'ne') {
          nextW = Math.max(20, origW + dxPt);
          nextH = keepRatio ? nextW / aspect : Math.max(14, origH - dyPt);
          nextY = origY + (origH - nextH);
        } else if (handle === 'nw') {
          nextW = Math.max(20, origW - dxPt);
          nextH = keepRatio ? nextW / aspect : Math.max(14, origH - dyPt);
          nextX = origX + (origW - nextW);
          nextY = origY + (origH - nextH);
        }

        nextX = Math.max(0, Math.min(activePage.widthPt - 20, nextX));
        nextY = Math.max(0, Math.min(activePage.heightPt - 14, nextY));
        nextW = Math.min(activePage.widthPt - nextX, Math.max(20, nextW));
        nextH = Math.min(activePage.heightPt - nextY, Math.max(14, nextH));
      }

      setEdits((prev) => {
        if (kind === 'text') {
          return {
            ...prev,
            textItems: prev.textItems.map((t) =>
              t.id === id ? { ...t, x: nextX, y: nextY, width: nextW, height: nextH } : t
            ),
          };
        }
        if (kind === 'image') {
          return {
            ...prev,
            imageItems: prev.imageItems.map((img) =>
              img.id === id ? { ...img, x: nextX, y: nextY, width: nextW, height: nextH } : img
            ),
          };
        }
        return {
          ...prev,
          maskItems: prev.maskItems.map((m) =>
            m.id === id ? { ...m, x: nextX, y: nextY, width: nextW, height: nextH } : m
          ),
        };
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        setHistoryPast((h) => [...h.slice(-24), snapshotBefore]);
        setHistoryFuture([]);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const updateSelectedText = (patch: Partial<PdfEditTextItem>) => {
    if (selected?.kind !== 'text') return;
    const targetId = selected.id;
    setEdits((prev) => ({
      ...prev,
      textItems: prev.textItems.map((t) => (t.id === targetId ? { ...t, ...patch } : t)),
    }));
  };

  const updateSelectedImage = (patch: Partial<PdfEditImageItem>) => {
    if (selected?.kind !== 'image') return;
    const targetId = selected.id;
    setEdits((prev) => ({
      ...prev,
      imageItems: prev.imageItems.map((img) => (img.id === targetId ? { ...img, ...patch } : img)),
    }));
  };

  const updateSelectedMask = (patch: Partial<PdfEditMaskItem>) => {
    if (selected?.kind !== 'mask') return;
    const targetId = selected.id;
    setEdits((prev) => ({
      ...prev,
      maskItems: prev.maskItems.map((m) => (m.id === targetId ? { ...m, ...patch } : m)),
    }));
  };

  const selectedText =
    selected?.kind === 'text'
      ? edits.textItems.find((t) => t.id === selected.id) || null
      : null;
  const selectedImage =
    selected?.kind === 'image'
      ? edits.imageItems.find((i) => i.id === selected.id) || null
      : null;
  const selectedMask =
    selected?.kind === 'mask'
      ? edits.maskItems.find((m) => m.id === selected.id) || null
      : null;

  // Recompute live shape-cropped & solid-BG-blended preview PNG whenever selected image's effect props change
  useEffect(() => {
    if (!selectedImage) return;
    let cancelled = false;
    const targetId = selectedImage.id;

    const timer = setTimeout(() => {
      void processImageEffectsToDataUrl({
        sourceDataUrl: selectedImage.dataUrl,
        cropShape: selectedImage.cropShape,
        cornerRadiusPct: selectedImage.cornerRadiusPct,
        removeSolidBg: selectedImage.removeSolidBg,
        removeBgColor: selectedImage.removeBgColor,
        removeBgTolerance: selectedImage.removeBgTolerance,
        removeBgFeather: selectedImage.removeBgFeather,
      }).then((processed) => {
        if (cancelled) return;
        setEdits((prev) => ({
          ...prev,
          imageItems: prev.imageItems.map((img) =>
            img.id === targetId && img.processedDataUrl !== processed
              ? { ...img, processedDataUrl: processed }
              : img
          ),
        }));
      });
    }, 50);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    selectedImage?.id,
    selectedImage?.dataUrl,
    selectedImage?.cropShape,
    selectedImage?.cornerRadiusPct,
    selectedImage?.removeSolidBg,
    selectedImage?.removeBgColor,
    selectedImage?.removeBgTolerance,
    selectedImage?.removeBgFeather,
  ]);

  const deleteSelectedItem = useCallback(() => {
    if (!selected) return;
    commitEdits((prev) => {
      if (selected.kind === 'text') {
        return { ...prev, textItems: prev.textItems.filter((t) => t.id !== selected.id) };
      }
      if (selected.kind === 'image') {
        return { ...prev, imageItems: prev.imageItems.filter((i) => i.id !== selected.id) };
      }
      return { ...prev, maskItems: prev.maskItems.filter((m) => m.id !== selected.id) };
    });
    setSelected(null);
    setEditingTextId(null);
  }, [commitEdits, selected]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selected) return;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || editingTextId) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedItem();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteSelectedItem, editingTextId, selected]);

  const handleDownloadEditedPdf = useCallback(async () => {
    if (!loadedPdf || exporting) return;
    setExporting(true);
    setExportProgress({ percent: 5, label: 'Memulai penyimpanan PDF...' });
    try {
      const res = await exportEditedPdfBlob(loadedPdf, edits, outputName, (pct, lbl) =>
        setExportProgress({ percent: pct, label: lbl })
      );
      triggerBlobDownload(res.blob, res.fileName);
      onNotify('success', `PDF "${res.fileName}" berhasil disimpan dan diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan PDF hasil edit.');
    } finally {
      setTimeout(() => {
        setExporting(false);
        setExportProgress(null);
      }, 300);
    }
  }, [edits, exporting, loadedPdf, onNotify, outputName]);

  const handleDriveUpload = useCallback(() => {
    if (!loadedPdf) return;
    const totalEdits =
      edits.textItems.length + edits.imageItems.length + edits.maskItems.length;
    const cleanName = (outputName.trim() || 'HSN-PDF-Edited').replace(/\.pdf$/i, '') + '.pdf';
    onRequestDriveUpload({
      defaultFileName: cleanName,
      mimeType: 'application/pdf',
      description: `Dokumen PDF "${loadedPdf.fileName}" dengan ${totalEdits} perubahan teks/gambar akan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
      buildBlob: (onProg) => exportEditedPdfBlob(loadedPdf, edits, outputName, onProg),
    });
  }, [edits, loadedPdf, onRequestDriveUpload, outputName]);

  const downloadFnRef = useRef(handleDownloadEditedPdf);
  downloadFnRef.current = handleDownloadEditedPdf;
  const driveFnRef = useRef(handleDriveUpload);
  driveFnRef.current = handleDriveUpload;

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    onRegisterExport({
      label: loadedPdf ? `PDF Edit (${loadedPdf.pages.length} Hal)` : 'PDF Hasil Edit',
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: !loadedPdf,
      busy: exporting,
      onDownload: () => downloadFnRef.current(),
      onUploadToDrive: () => driveFnRef.current(),
    });
  }, [isActive, onRegisterExport, loadedPdf, activeDriveFolder.name, exporting]);

  const pageMasks = useMemo(
    () => edits.maskItems.filter((m) => m.pageIndex === activePageIndex),
    [edits.maskItems, activePageIndex]
  );
  const pageTexts = useMemo(
    () => edits.textItems.filter((t) => t.pageIndex === activePageIndex),
    [edits.textItems, activePageIndex]
  );
  const pageImages = useMemo(
    () => edits.imageItems.filter((i) => i.pageIndex === activePageIndex),
    [edits.imageItems, activePageIndex]
  );
  const editedSourceBlockIds = useMemo(
    () => new Set(pageTexts.map((t) => t.sourceBlockId).filter(Boolean) as string[]),
    [pageTexts]
  );
  const editedSourceImageIds = useMemo(
    () => new Set(pageImages.map((i) => i.sourceImageId).filter(Boolean) as string[]),
    [pageImages]
  );

  const cropTargetImage = cropImageId
    ? edits.imageItems.find((i) => i.id === cropImageId) || null
    : null;

  const totalEditCount =
    edits.textItems.length + edits.imageItems.length + edits.maskItems.length;

  return (
    <div
      className="flex-1 flex flex-col lg:flex-row min-h-0 h-full overflow-hidden"
      onDragOver={(e) => {
        if (
          e.dataTransfer.types.includes('Files') ||
          e.dataTransfer.types.includes(DRIVE_DRAG_MIME)
        ) {
          e.preventDefault();
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDraggingOver(false);

        const rect = pagePaperRef.current?.getBoundingClientRect();
        const dropPt =
          rect && activePage
            ? {
                x: (e.clientX - rect.left) / zoom,
                y: (e.clientY - rect.top) / zoom,
              }
            : undefined;

        const localFiles = Array.from(e.dataTransfer.files || []);
        if (localFiles.length > 0) {
          const pdf = localFiles.find(
            (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
          );
          const imgs = localFiles.filter((f) => f.type.startsWith('image/'));
          if (pdf) {
            await handleOpenPdfFile(pdf);
          } else if (imgs.length > 0) {
            await addImagesToActivePage(imgs, dropPt);
          }
          return;
        }

        try {
          const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
          if (!driveFiles || driveFiles.length === 0) return;
          const pdf = driveFiles.find(
            (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
          );
          const imgs = driveFiles.filter((f) => f.type.startsWith('image/'));
          if (pdf) {
            await handleOpenPdfFile(pdf);
          } else if (imgs.length > 0) {
            await addImagesToActivePage(imgs, dropPt);
          }
        } catch (err) {
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Gagal mengimpor file dari Google Drive.'
          );
        }
      }}
    >
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleOpenPdfFile(f);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            void addImagesToActivePage(files);
            e.target.value = '';
          }
        }}
      />

      {/* DESKTOP LEFT SIDEBAR: Pages Navigator */}
      {loadedPdf && (
        <aside className="hidden lg:flex w-[205px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
          <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              Halaman ({loadedPdf.pages.length})
            </span>
            <button
              type="button"
              onClick={() => pdfInputRef.current?.click()}
              className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Ganti PDF
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-x-auto lg:overflow-y-auto p-2.5 flex lg:flex-col gap-2">
            {loadedPdf.pages.map((p) => {
              const isCurrent = p.pageIndex === activePageIndex;
              const pageEdits =
                edits.textItems.filter((t) => t.pageIndex === p.pageIndex).length +
                edits.imageItems.filter((i) => i.pageIndex === p.pageIndex).length +
                edits.maskItems.filter((m) => m.pageIndex === p.pageIndex).length;

              return (
                <button
                  key={p.pageNumber}
                  type="button"
                  onClick={() => {
                    setActivePageIndex(p.pageIndex);
                    setSelected(null);
                    setEditingTextId(null);
                  }}
                  className={`shrink-0 w-[105px] lg:w-full p-2 rounded-lg border text-left transition-colors ${
                    isCurrent
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="aspect-[3/4] bg-slate-100 dark:bg-slate-900 rounded overflow-hidden flex items-center justify-center mb-1.5">
                    <img
                      src={p.thumbnailDataUrl}
                      alt={`Halaman ${p.pageNumber}`}
                      className="max-w-full max-h-full object-contain bg-white"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    <span>Hal {p.pageNumber}</span>
                    {pageEdits > 0 && (
                      <span className="text-blue-600 dark:text-blue-400 font-semibold">
                        +{pageEdits}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* CENTER INTERACTIVE PDF EDITOR CANVAS */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden relative canvas-desk-bg">
        {/* Editor Toolbar */}
        <div className="min-h-12 px-3 sm:px-4 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-sm flex items-center justify-between gap-2 overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setTool('select')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                tool === 'select'
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title="Pilih atau klik teks/gambar asli pada PDF untuk langsung mengeditnya"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
              <span>Pilih & Edit</span>
            </button>

            <button
              type="button"
              disabled={!loadedPdf}
              onClick={() => {
                if (activePage) {
                  addNewTextAt(activePage.widthPt * 0.25, activePage.heightPt * 0.25);
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <Type className="w-3.5 h-3.5" />
              <span>+ Teks</span>
            </button>

            <button
              type="button"
              disabled={!loadedPdf}
              onClick={() => imageInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>+ Gambar</span>
            </button>

            <button
              type="button"
              disabled={!loadedPdf}
              onClick={() => setTool((t) => (t === 'grab-image' ? 'select' : 'grab-image'))}
              title="Seret kotak di atas grafik/logo/area gambar mana saja di PDF untuk menggeser, menskalakan, atau crop bershape"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                tool === 'grab-image'
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Ambil Area</span>
            </button>

            <button
              type="button"
              disabled={!loadedPdf}
              onClick={() => {
                if (activePage) {
                  addNewMaskAt(activePage.widthPt * 0.5, activePage.heightPt * 0.5);
                }
              }}
              title="Tambahkan kotak penutup (whiteout)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-45 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Whiteout</span>
            </button>

            {loadedPdf && (
              <button
                type="button"
                onClick={() => setShowElementHints((v) => !v)}
                title="Tampilkan/sembunyikan garis sorotan teks & gambar asli PDF"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                  showElementHints
                    ? 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {showElementHints ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">Sorot Elemen</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {loadedPdf && (
              <>
                <button
                  type="button"
                  disabled={historyPast.length === 0}
                  onClick={handleUndo}
                  title="Undo"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={historyFuture.length === 0}
                  onClick={handleRedo}
                  title="Redo"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100))
                    }
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    aria-label="Perkecil"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))
                    }
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    aria-label="Perbesar"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={onToggleDrive}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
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

        {exportProgress && (
          <div className="px-4 py-1.5 bg-blue-50/90 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex items-center gap-3 shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-medium text-blue-700 dark:text-blue-300 mb-1">
                <span className="truncate">{exportProgress.label}</span>
                <span className="font-mono tabular-nums">{exportProgress.percent}%</span>
              </div>
              <div className="h-1 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${exportProgress.percent}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Drag Overlay */}
        {isDraggingOver && (
          <div className="absolute inset-0 z-20 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {loadedPdf
                  ? 'Lepaskan gambar untuk ditempel ke halaman, atau PDF untuk membuka dokumen baru'
                  : 'Lepaskan file PDF di sini untuk mulai mengedit'}
              </p>
            </div>
          </div>
        )}

        {/* Canvas Viewport */}
        <div className="flex-1 min-h-0 overflow-auto p-6 sm:p-8">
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
              </div>
            </div>
          ) : !loadedPdf || !activePage ? (
            <div className="h-full min-h-[420px] flex items-center justify-center">
              <div className="w-full max-w-lg rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#111827]/90 p-8 sm:p-10 text-center">
                <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-100 dark:border-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
                  <FileEdit className="w-6 h-6" />
                </div>
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white text-balance">
                  Edit Teks & Gambar Langsung di Dalam PDF
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 max-w-sm mx-auto leading-relaxed">
                  Ubah teks asli dengan font & warna otomatis menyatu tanpa latar kotak, geser atau crop bershape gambar di dalam PDF, dan aktifkan blending warna latar solid.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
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
                    onClick={() => void handleLoadSamplePdf()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    <span>Muat Contoh PDF</span>
                  </button>
                </div>
                <p className="mt-5 text-xs text-slate-400 dark:text-slate-500">
                  Deteksi font & warna otomatis · Crop bershape & blending solid · Kualitas vektor asli PDF
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 text-center">
                {tool === 'grab-image'
                  ? 'Mode Ambil Area aktif: seret kotak di atas gambar atau logo mana saja pada PDF untuk langsung mengeditnya'
                  : 'Klik teks (garis biru) atau gambar asli (garis hijau) di PDF untuk mengedit · Klik 2× gambar untuk Crop Bebas'}
              </p>

              {/* Interactive Page Surface */}
              <div
                ref={pagePaperRef}
                onPointerDown={handlePaperPointerDown}
                style={{
                  width: Math.round(activePage.widthPt * zoom),
                  height: Math.round(activePage.heightPt * zoom),
                }}
                className={`relative bg-white paper-shadow border border-slate-300 dark:border-slate-700 select-none overflow-hidden shrink-0 ${
                  tool === 'grab-image' ? 'cursor-crosshair' : ''
                }`}
              >
                {/* Rendered original PDF page background */}
                <img
                  src={activePage.renderDataUrl}
                  alt={`Halaman ${activePage.pageNumber}`}
                  draggable={false}
                  className="w-full h-full object-fill pointer-events-none block"
                />

                {/* Layer 0A: Clickable existing embedded PDF images */}
                {tool !== 'grab-image' &&
                  activePage.extractedImages.map((imgBlock) => {
                    if (editedSourceImageIds.has(imgBlock.id)) return null;
                    return (
                      <button
                        key={imgBlock.id}
                        type="button"
                        data-editor-item="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          startEditingExistingImageBlock(imgBlock);
                        }}
                        title={`Klik untuk mengedit posisi, skala, crop bershape, atau blending ${imgBlock.name}`}
                        style={{
                          left: imgBlock.x * zoom,
                          top: imgBlock.y * zoom,
                          width: imgBlock.width * zoom,
                          height: imgBlock.height * zoom,
                        }}
                        className={`absolute transition-colors cursor-pointer ${
                          showElementHints
                            ? 'border border-dashed border-emerald-500/65 bg-emerald-500/5 hover:bg-emerald-500/15 hover:border-emerald-600'
                            : 'border border-transparent hover:border-dashed hover:border-emerald-500 hover:bg-emerald-500/10'
                        }`}
                      />
                    );
                  })}

                {/* Layer 0B: Clickable existing PDF text blocks */}
                {tool !== 'grab-image' &&
                  activePage.extractedTexts.map((block) => {
                    if (editedSourceBlockIds.has(block.id)) return null;
                    return (
                      <button
                        key={block.id}
                        type="button"
                        data-editor-item="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          startEditingExistingTextBlock(block);
                        }}
                        title={`Klik untuk mengedit teks (${block.fontFamily}${block.bold ? ' bold' : ''}${block.italic ? ' italic' : ''}, ${block.fontSizePt}pt)`}
                        style={{
                          left: block.x * zoom,
                          top: block.y * zoom,
                          width: block.width * zoom,
                          height: block.height * zoom,
                        }}
                        className={`absolute transition-colors text-left cursor-text ${
                          showElementHints
                            ? 'border border-dashed border-blue-400/50 bg-blue-500/[0.03] hover:bg-blue-500/12 hover:border-blue-600'
                            : 'border border-transparent hover:border-dashed hover:border-blue-500 hover:bg-blue-500/10'
                        }`}
                      />
                    );
                  })}

                {/* Layer 1: Whiteout / Cover masks */}
                {pageMasks.map((mask) => {
                  const isSel = selected?.kind === 'mask' && selected.id === mask.id;
                  return (
                    <div
                      key={mask.id}
                      data-editor-item="true"
                      onPointerDown={(e) => startItemDragOrResize(e, 'mask', mask.id, 'move')}
                      style={{
                        left: mask.x * zoom,
                        top: mask.y * zoom,
                        width: mask.width * zoom,
                        height: mask.height * zoom,
                        backgroundColor: mask.color,
                        opacity: mask.opacity,
                      }}
                      className={`absolute cursor-move ${
                        isSel
                          ? 'ring-2 ring-blue-600 shadow-sm z-20'
                          : 'hover:ring-1 hover:ring-slate-400 z-10'
                      }`}
                    >
                      {isSel && (
                        <>
                          {(['nw', 'ne', 'sw', 'se'] as ResizeHandle[]).map((corner) => (
                            <div
                              key={corner}
                              onPointerDown={(e) =>
                                startItemDragOrResize(e, 'mask', mask.id, corner)
                              }
                              className={`absolute w-3 h-3 rounded-xs bg-blue-600 border-2 border-white ${
                                corner === 'nw'
                                  ? '-left-1.5 -top-1.5 cursor-nwse-resize'
                                  : corner === 'ne'
                                  ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                                  : corner === 'sw'
                                  ? '-left-1.5 -bottom-1.5 cursor-nesw-resize'
                                  : '-right-1.5 -bottom-1.5 cursor-nwse-resize'
                              }`}
                            />
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}

                {/* Layer 2: Seamless erasure of original footprints for moved/edited existing PDF images */}
                {pageImages.map((imgItem) =>
                  imgItem.origCoverRect ? (
                    <div
                      key={`cover-${imgItem.id}`}
                      style={{
                        left: (imgItem.origCoverRect.x - 0.8) * zoom,
                        top: (imgItem.origCoverRect.y - 0.8) * zoom,
                        width: (imgItem.origCoverRect.width + 1.6) * zoom,
                        height: (imgItem.origCoverRect.height + 1.6) * zoom,
                        backgroundColor: imgItem.origCoverBgColor || '#ffffff',
                      }}
                      className="absolute pointer-events-none"
                    />
                  ) : null
                )}

                {/* Layer 3: Edited existing texts & newly added text items (transparent by default!) */}
                {pageTexts.map((item) => {
                  const isSel = selected?.kind === 'text' && selected.id === item.id;
                  const isInlineEditing = editingTextId === item.id;

                  return (
                    <React.Fragment key={item.id}>
                      {/* Tightly erase ONLY the original underlying PDF glyph rect seamlessly */}
                      {item.origCoverRect && (
                        <div
                          style={{
                            left: (item.origCoverRect.x - 0.8) * zoom,
                            top: (item.origCoverRect.y - 0.8) * zoom,
                            width: (item.origCoverRect.width + 1.6) * zoom,
                            height: (item.origCoverRect.height + 1.6) * zoom,
                            backgroundColor: item.origCoverBgColor || '#ffffff',
                          }}
                          className="absolute pointer-events-none"
                        />
                      )}

                      <div
                        data-editor-item="true"
                        onPointerDown={(e) => {
                          if (isInlineEditing) {
                            e.stopPropagation();
                            return;
                          }
                          startItemDragOrResize(e, 'text', item.id, 'move');
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelected({ kind: 'text', id: item.id });
                          setEditingTextId(item.id);
                        }}
                        style={{
                          left: item.x * zoom,
                          top: item.y * zoom,
                          width: item.width * zoom,
                          minHeight: item.height * zoom,
                          backgroundColor: item.hasBgCover ? item.bgColor : 'transparent',
                          opacity: item.opacity,
                        }}
                        className={`absolute ${isInlineEditing ? 'cursor-text' : 'cursor-move'} ${
                          isSel
                            ? 'ring-1 ring-blue-600 z-20'
                            : 'hover:ring-1 hover:ring-blue-400/70 z-10'
                        }`}
                      >
                        {isInlineEditing ? (
                          <textarea
                            autoFocus
                            value={item.text}
                            onChange={(e) => {
                              const val = e.target.value;
                              setEdits((prev) => ({
                                ...prev,
                                textItems: prev.textItems.map((t) =>
                                  t.id === item.id ? { ...t, text: val } : t
                                ),
                              }));
                            }}
                            onBlur={() => setEditingTextId(null)}
                            style={{
                              fontFamily: PDF_FONT_STYLE_MAP[item.fontFamily],
                              fontSize: `${item.fontSizePt * zoom}px`,
                              lineHeight: 1.22,
                              color: item.color,
                              fontWeight: item.bold ? 700 : 400,
                              fontStyle: item.italic ? 'italic' : 'normal',
                            }}
                            className="w-full h-full min-h-[inherit] bg-transparent resize-none outline-none p-0 m-0 overflow-hidden"
                          />
                        ) : (
                          <div
                            style={{
                              fontFamily: PDF_FONT_STYLE_MAP[item.fontFamily],
                              fontSize: `${item.fontSizePt * zoom}px`,
                              lineHeight: 1.22,
                              color: item.color,
                              fontWeight: item.bold ? 700 : 400,
                              fontStyle: item.italic ? 'italic' : 'normal',
                            }}
                            className="w-full h-full p-0 m-0 whitespace-pre-wrap break-words"
                          >
                            {item.text || (
                              <span className="text-[10px] text-slate-400 italic">(dihapus)</span>
                            )}
                          </div>
                        )}

                        {isSel && !isInlineEditing && (
                          <div
                            onPointerDown={(e) => startItemDragOrResize(e, 'text', item.id, 'se')}
                            className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-blue-600 border-2 border-white cursor-nwse-resize"
                          />
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}

                {/* Layer 4: Editable PDF Images & Newly Added Images (with Shape Crop & Solid BG Blend) */}
                {pageImages.map((imgItem) => {
                  const isSel = selected?.kind === 'image' && selected.id === imgItem.id;
                  const isImgLocked = Boolean(lockedImageIds[imgItem.id]);
                  return (
                    <div
                      key={imgItem.id}
                      data-editor-item="true"
                      onPointerDown={(e) => {
                        if (isImgLocked) return;
                        startItemDragOrResize(e, 'image', imgItem.id, 'move');
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelected({ kind: 'image', id: imgItem.id });
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (!isImgLocked) setCropImageId(imgItem.id);
                      }}
                      style={{
                        left: imgItem.x * zoom,
                        top: imgItem.y * zoom,
                        width: imgItem.width * zoom,
                        height: imgItem.height * zoom,
                        transform: `rotate(${imgItem.rotation}deg)`,
                        opacity: imgItem.opacity,
                        mixBlendMode: imgItem.blendMode,
                      }}
                      className={`absolute ${
                        isImgLocked ? 'cursor-default' : 'cursor-move touch-none'
                      } ${
                        isSel
                          ? isImgLocked
                            ? 'ring-2 ring-emerald-500 z-20'
                            : 'ring-2 ring-blue-600 z-20'
                          : 'hover:ring-1 hover:ring-blue-400 z-10'
                      }`}
                      title={
                        isImgLocked
                          ? 'Posisi terkunci (klik ✓ untuk buka kunci)'
                          : 'Seret untuk pindah · Tarik sudut untuk skala · Klik 2× untuk Crop Bebas'
                      }
                    >
                      <img
                        src={imgItem.processedDataUrl || imgItem.dataUrl}
                        alt={imgItem.name}
                        draggable={false}
                        className="w-full h-full object-fill pointer-events-none block"
                      />
                      {isSel && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setLockedImageIds((prev) => ({
                              ...prev,
                              [imgItem.id]: !prev[imgItem.id],
                            }));
                          }}
                          title={isImgLocked ? 'Buka kunci posisi & ukuran' : 'Kunci posisi & ukuran'}
                          className={`absolute -top-3.5 -right-2 w-7 h-7 rounded-full border-2 border-white shadow-md flex items-center justify-center transition-colors z-30 ${
                            isImgLocked
                              ? 'bg-emerald-600 text-white'
                              : 'bg-blue-600 hover:bg-emerald-600 text-white'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isSel &&
                        !isImgLocked &&
                        (['nw', 'ne', 'sw', 'se'] as ResizeHandle[]).map((corner) => (
                          <div
                            key={corner}
                            onPointerDown={(e) =>
                              startItemDragOrResize(e, 'image', imgItem.id, corner)
                            }
                            className={`absolute w-3.5 h-3.5 rounded-xs bg-blue-600 border-2 border-white ${
                              corner === 'nw'
                                ? '-left-1.5 -top-1.5 cursor-nwse-resize'
                                : corner === 'ne'
                                ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                                : corner === 'sw'
                                ? '-left-1.5 -bottom-1.5 cursor-nesw-resize'
                                : '-right-1.5 -bottom-1.5 cursor-nwse-resize'
                            }`}
                          />
                        ))}
                    </div>
                  );
                })}

                {/* Active Grab-Image Marquee Overlay */}
                {grabDraftRect && (
                  <div
                    style={{
                      left: grabDraftRect.x * zoom,
                      top: grabDraftRect.y * zoom,
                      width: grabDraftRect.width * zoom,
                      height: grabDraftRect.height * zoom,
                    }}
                    className="absolute z-30 pointer-events-none border-2 border-dashed border-emerald-600 bg-emerald-500/15"
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* DESKTOP RIGHT INSPECTOR */}
      <aside className="hidden lg:flex w-[315px] xl:w-[335px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {selectedText
              ? 'Properti Teks'
              : selectedImage
              ? 'Properti Gambar & Blending'
              : selectedMask
              ? 'Properti Penutup Area'
              : 'Editor PDF'}
          </h2>
          {selected && (
            <button
              type="button"
              onClick={deleteSelectedItem}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {selectedText ? (
            <>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Isi Teks
                </label>
                <textarea
                  rows={4}
                  value={selectedText.text}
                  onChange={(e) => updateSelectedText({ text: e.target.value })}
                  placeholder="Kosongkan untuk menghapus teks asli PDF"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Font & Gaya (Cocok PDF Asli)
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      { id: 'sans', label: 'Sans' },
                      { id: 'serif', label: 'Serif' },
                      { id: 'mono', label: 'Mono' },
                    ] as Array<{ id: PdfEditTextItem['fontFamily']; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateSelectedText({ fontFamily: f.id })}
                      className={`py-1 rounded-md text-xs font-medium transition-colors ${
                        selectedText.fontFamily === f.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => updateSelectedText({ bold: !selectedText.bold })}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border text-xs font-medium ${
                      selectedText.bold
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Bold className="w-3.5 h-3.5" />
                    <span>Tebal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSelectedText({ italic: !selectedText.italic })}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border text-xs font-medium ${
                      selectedText.italic
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Italic className="w-3.5 h-3.5" />
                    <span>Miring</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Ukuran Font</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {selectedText.fontSizePt} pt
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={48}
                  step={0.5}
                  value={selectedText.fontSizePt}
                  onChange={(e) => updateSelectedText({ fontSizePt: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-slate-700 dark:text-slate-300">
                    Warna Teks
                  </span>
                  <input
                    type="color"
                    value={selectedText.color}
                    onChange={(e) => updateSelectedText({ color: e.target.value })}
                    className="w-full h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent"
                  />
                </label>

                {selectedText.origCoverRect && (
                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-slate-700 dark:text-slate-300">
                      Penyamaran Kertas
                    </span>
                    <input
                      type="color"
                      value={selectedText.origCoverBgColor || '#ffffff'}
                      onChange={(e) => updateSelectedText({ origCoverBgColor: e.target.value })}
                      className="w-full h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent"
                    />
                  </label>
                )}
              </div>

              {/* Optional solid box behind text — OFF by default so edited text stays transparent */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Beri warna latar kotak teks</span>
                  <input
                    type="checkbox"
                    checked={selectedText.hasBgCover}
                    onChange={(e) => updateSelectedText({ hasBgCover: e.target.checked })}
                    className="rounded accent-blue-600"
                  />
                </label>
                {selectedText.hasBgCover && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Warna Latar Kotak</span>
                    <input
                      type="color"
                      value={selectedText.bgColor}
                      onChange={(e) => updateSelectedText({ bgColor: e.target.value })}
                      className="w-16 h-7 rounded border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent"
                    />
                  </div>
                )}
              </div>
            </>
          ) : selectedImage ? (
            <>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {selectedImage.name}
                </p>
                <button
                  type="button"
                  onClick={() => setCropImageId(selectedImage.id)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
                >
                  <Crop className="w-3.5 h-3.5" />
                  <span>Crop Bebas Gambar</span>
                </button>
              </div>

              {/* Position & Scale Controls */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Posisi & Skala (pt)
                  </span>
                  <button
                    type="button"
                    onClick={() => setLockImageAspect((v) => !v)}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border ${
                      lockImageAspect
                        ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/60 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {lockImageAspect ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                    <span>Rasio</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <span>X</span>
                    <input
                      type="number"
                      value={Math.round(selectedImage.x)}
                      onChange={(e) =>
                        updateSelectedImage({ x: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <span>Y</span>
                    <input
                      type="number"
                      value={Math.round(selectedImage.y)}
                      onChange={(e) =>
                        updateSelectedImage({ y: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <span>Lebar</span>
                    <input
                      type="number"
                      min={16}
                      value={Math.round(selectedImage.width)}
                      onChange={(e) => {
                        const w = Math.max(16, Number(e.target.value) || 16);
                        const ratio = selectedImage.height / Math.max(1, selectedImage.width);
                        updateSelectedImage(
                          lockImageAspect ? { width: w, height: Math.max(14, w * ratio) } : { width: w }
                        );
                      }}
                      className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <span>Tinggi</span>
                    <input
                      type="number"
                      min={14}
                      value={Math.round(selectedImage.height)}
                      onChange={(e) => {
                        const h = Math.max(14, Number(e.target.value) || 14);
                        const ratio = selectedImage.width / Math.max(1, selectedImage.height);
                        updateSelectedImage(
                          lockImageAspect ? { height: h, width: Math.max(16, h * ratio) } : { height: h }
                        );
                      }}
                      className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>

                {/* Quick Scale Slider */}
                {activePage && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Skala Lebar Halaman</span>
                      <span className="font-mono tabular-nums">
                        {Math.round((selectedImage.width / Math.max(1, activePage.widthPt)) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      step={1}
                      value={Math.max(
                        5,
                        Math.min(
                          100,
                          Math.round((selectedImage.width / Math.max(1, activePage.widthPt)) * 100)
                        )
                      )}
                      onChange={(e) => {
                        const pct = Number(e.target.value) / 100;
                        const nextW = Math.max(20, activePage.widthPt * pct);
                        const ratio = selectedImage.height / Math.max(1, selectedImage.width);
                        updateSelectedImage({
                          width: nextW,
                          height: Math.max(14, nextW * ratio),
                        });
                      }}
                      className="w-full accent-blue-600"
                    />
                  </div>
                )}
              </div>

              {/* Crop Bershape (Shape Mask) */}
              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Crop Bershape (Bentuk Gambar)
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {CROP_SHAPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateSelectedImage({ cropShape: opt.id })}
                      className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                        selectedImage.cropShape === opt.id
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {selectedImage.cropShape === 'rounded' && (
                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Kelengkungan Sudut</span>
                      <span className="font-mono tabular-nums">
                        {selectedImage.cornerRadiusPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={48}
                      step={1}
                      value={selectedImage.cornerRadiusPct}
                      onChange={(e) =>
                        updateSelectedImage({ cornerRadiusPct: Number(e.target.value) })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                )}
              </div>

              {/* Solid Background Color Blending & Knockout */}
              <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Blend className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Blending & Latar Warna Solid</span>
                </div>

                {/* Blend Mode Buttons */}
                <div className="grid grid-cols-2 gap-1.5">
                  {BLEND_MODE_OPTIONS.map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => updateSelectedImage({ blendMode: bm.id })}
                      title={bm.hint}
                      className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                        selectedImage.blendMode === bm.id
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {bm.label}
                    </button>
                  ))}
                </div>

                {/* Solid Color Knockout Toggle */}
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                  <span>Hapus warna latar solid (Transparan)</span>
                  <input
                    type="checkbox"
                    checked={selectedImage.removeSolidBg}
                    onChange={(e) => updateSelectedImage({ removeSolidBg: e.target.checked })}
                    className="rounded accent-blue-600"
                  />
                </label>

                {selectedImage.removeSolidBg && (
                  <div className="space-y-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-600 dark:text-slate-300">Warna yang Dihapus</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateSelectedImage({ removeBgColor: '#ffffff' })}
                          title="Putih"
                          className="w-5 h-5 rounded border border-slate-300 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => updateSelectedImage({ removeBgColor: '#000000' })}
                          title="Hitam"
                          className="w-5 h-5 rounded border border-slate-500 bg-black"
                        />
                        <input
                          type="color"
                          value={selectedImage.removeBgColor}
                          onChange={(e) =>
                            updateSelectedImage({ removeBgColor: e.target.value })
                          }
                          className="w-8 h-6 rounded border border-slate-300 dark:border-slate-600 cursor-pointer bg-transparent"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Toleransi Warna</span>
                        <span className="font-mono tabular-nums">
                          {selectedImage.removeBgTolerance}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={80}
                        step={1}
                        value={selectedImage.removeBgTolerance}
                        onChange={(e) =>
                          updateSelectedImage({ removeBgTolerance: Number(e.target.value) })
                        }
                        className="w-full accent-blue-600"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Haluskan Tepi (Blending)</span>
                        <span className="font-mono tabular-nums">
                          {selectedImage.removeBgFeather}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={35}
                        step={1}
                        value={selectedImage.removeBgFeather}
                        onChange={(e) =>
                          updateSelectedImage({ removeBgFeather: Number(e.target.value) })
                        }
                        className="w-full accent-blue-600"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Rotation & Opacity */}
              <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Rotasi</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {selectedImage.rotation}°
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={selectedImage.rotation}
                      onChange={(e) => updateSelectedImage({ rotation: Number(e.target.value) })}
                      className="flex-1 accent-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedImage({ rotation: (selectedImage.rotation + 90) % 360 })
                      }
                      title="Putar 90°"
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Opasitas</span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {Math.round(selectedImage.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={selectedImage.opacity}
                    onChange={(e) => updateSelectedImage({ opacity: Number(e.target.value) })}
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>
            </>
          ) : selectedMask ? (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Warna Penutup (Whiteout)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={selectedMask.color}
                    onChange={(e) => updateSelectedMask({ color: e.target.value })}
                    className="w-12 h-8 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                  />
                  {['#ffffff', '#f8fafc', '#fef9c3', '#000000'].map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => updateSelectedMask({ color: swatch })}
                      style={{ backgroundColor: swatch }}
                      className="w-7 h-7 rounded-md border border-slate-300 dark:border-slate-600"
                      title={swatch}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Opasitas</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {Math.round(selectedMask.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={selectedMask.opacity}
                  onChange={(e) => updateSelectedMask({ opacity: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
            </>
          ) : (
            <>
              {loadedPdf && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-1.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {loadedPdf.fileName}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {loadedPdf.pages.length} hal · {formatFileSize(loadedPdf.fileSize)} · {totalEditCount} perubahan
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nama File Hasil Edit
                </label>
                <div className="flex items-center">
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-l-lg border border-r-0 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <span className="px-2.5 py-1.5 rounded-r-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-500 dark:text-slate-400">
                    .pdf
                  </span>
                </div>
              </div>

              {loadedPdf &&
                (pageTexts.length > 0 || pageImages.length > 0 || pageMasks.length > 0) && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Elemen Diedit (Halaman {activePageIndex + 1})
                    </span>
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {pageTexts.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelected({ kind: 'text', id: t.id })}
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left text-xs text-slate-700 dark:text-slate-200 truncate"
                        >
                          Teks: {t.text || '(dihapus)'}
                        </button>
                      ))}
                      {pageImages.map((img) => (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setSelected({ kind: 'image', id: img.id })}
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left text-xs text-slate-700 dark:text-slate-200 truncate"
                        >
                          Gambar: {img.name}
                        </button>
                      ))}
                      {pageMasks.map((m, idx) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelected({ kind: 'mask', id: m.id })}
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left text-xs text-slate-700 dark:text-slate-200 truncate"
                        >
                          Penutup Area #{idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Klik teks (garis biru) atau gambar asli (garis hijau) pada PDF untuk langsung mengeditnya, atau gunakan <strong>Ambil Area</strong> untuk mengangkat grafik/logo mana saja dari halaman PDF.
              </p>
            </>
          )}
        </div>
      </aside>

      {/* MOBILE STICKY BOTTOM EDIT DOCK */}
      <MobileToolDock
        activeToolId={mobileDockTool}
        onSelectTool={setMobileDockTool}
        tools={[
          {
            id: 'tools-add',
            label: 'Tambah & Alat',
            icon: FileEdit,
            content: (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!loadedPdf}
                    onClick={() => {
                      if (activePage) {
                        addNewTextAt(activePage.widthPt * 0.25, activePage.heightPt * 0.25);
                        setMobileDockTool('properties');
                      }
                    }}
                    className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-45"
                  >
                    + Tambah Teks
                  </button>
                  <button
                    type="button"
                    disabled={!loadedPdf}
                    onClick={() => imageInputRef.current?.click()}
                    className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-45"
                  >
                    + Tambah Gambar
                  </button>
                  <button
                    type="button"
                    disabled={!loadedPdf}
                    onClick={() => {
                      setTool((t) => (t === 'grab-image' ? 'select' : 'grab-image'));
                      setMobileDockTool(null);
                    }}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold disabled:opacity-45 ${
                      tool === 'grab-image'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Ambil Area PDF
                  </button>
                  <button
                    type="button"
                    disabled={!loadedPdf}
                    onClick={() => {
                      if (activePage) {
                        addNewMaskAt(activePage.widthPt * 0.5, activePage.heightPt * 0.5);
                        setMobileDockTool('properties');
                      }
                    }}
                    className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-45"
                  >
                    + Whiteout
                  </button>
                </div>
                <input
                  type="text"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  placeholder="Nama File Output"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
              </div>
            ),
          },
          {
            id: 'properties',
            label: 'Properti Elemen',
            icon: SlidersHorizontal,
            badge: selected ? 'Aktif' : undefined,
            content: selectedText ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Edit Teks</span>
                  <button
                    type="button"
                    onClick={deleteSelectedItem}
                    className="text-xs text-red-600 font-medium"
                  >
                    Hapus
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={selectedText.text}
                  onChange={(e) => updateSelectedText({ text: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateSelectedText({ bold: !selectedText.bold })}
                    className={`px-2.5 py-1.5 rounded border text-xs ${
                      selectedText.bold
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Tebal
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSelectedText({ italic: !selectedText.italic })}
                    className={`px-2.5 py-1.5 rounded border text-xs ${
                      selectedText.italic
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Miring
                  </button>
                  <input
                    type="color"
                    value={selectedText.color}
                    onChange={(e) => updateSelectedText({ color: e.target.value })}
                    className="w-8 h-7 rounded cursor-pointer ml-auto"
                  />
                </div>
                <input
                  type="range"
                  min={6}
                  max={48}
                  step={0.5}
                  value={selectedText.fontSizePt}
                  onChange={(e) => updateSelectedText({ fontSizePt: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
            ) : selectedImage ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setLockedImageIds((prev) => ({
                        ...prev,
                        [selectedImage.id]: !prev[selectedImage.id],
                      }))
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                      lockedImageIds[selectedImage.id]
                        ? 'bg-emerald-600 text-white'
                        : 'border border-emerald-600 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {lockedImageIds[selectedImage.id] ? 'Terkunci (Klik Buka)' : 'Kunci Posisi'}
                    </span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setCropImageId(selectedImage.id)}
                      className="px-2.5 py-1.5 rounded border border-blue-200 text-xs font-medium text-blue-700"
                    >
                      Crop
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelectedItem}
                      className="px-2.5 py-1.5 rounded border border-slate-200 text-xs text-red-600"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
                {activePage && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Skala Lebar</span>
                      <span className="font-mono">
                        {Math.round((selectedImage.width / Math.max(1, activePage.widthPt)) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={Math.max(
                        5,
                        Math.min(
                          100,
                          Math.round((selectedImage.width / Math.max(1, activePage.widthPt)) * 100)
                        )
                      )}
                      onChange={(e) => {
                        const pct = Number(e.target.value) / 100;
                        const nextW = Math.max(20, activePage.widthPt * pct);
                        const ratio = selectedImage.height / Math.max(1, selectedImage.width);
                        updateSelectedImage({
                          width: nextW,
                          height: Math.max(14, nextW * ratio),
                        });
                      }}
                      className="w-full accent-blue-600"
                    />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  {BLEND_MODE_OPTIONS.map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => updateSelectedImage({ blendMode: bm.id })}
                      className={`py-1.5 rounded border text-xs ${
                        selectedImage.blendMode === bm.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {bm.label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Hapus Latar Solid</span>
                  <input
                    type="checkbox"
                    checked={selectedImage.removeSolidBg}
                    onChange={(e) => updateSelectedImage({ removeSolidBg: e.target.checked })}
                    className="rounded accent-blue-600"
                  />
                </label>
              </div>
            ) : selectedMask ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Penutup Area (Whiteout)</span>
                  <button
                    type="button"
                    onClick={deleteSelectedItem}
                    className="text-xs text-red-600 font-medium"
                  >
                    Hapus
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {['#ffffff', '#f8fafc', '#fef9c3', '#000000'].map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => updateSelectedMask({ color: swatch })}
                      style={{ backgroundColor: swatch }}
                      className="w-7 h-7 rounded border border-slate-300"
                    />
                  ))}
                  <input
                    type="color"
                    value={selectedMask.color}
                    onChange={(e) => updateSelectedMask({ color: e.target.value })}
                    className="w-10 h-7 rounded ml-auto"
                  />
                </div>
              </div>
            ) : (
              <p className="py-4 text-center text-xs text-slate-500">
                Ketuk teks atau gambar pada halaman PDF di atas untuk mengedit propertinya.
              </p>
            ),
          },
          {
            id: 'layers',
            label: 'Halaman & Editan',
            icon: Layers,
            badge: loadedPdf ? loadedPdf.pages.length : 0,
            content: !loadedPdf ? (
              <button
                type="button"
                onClick={() => pdfInputRef.current?.click()}
                className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                Pilih File PDF
              </button>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Pilih Halaman PDF</span>
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    className="text-blue-600 font-medium"
                  >
                    Ganti PDF
                  </button>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {loadedPdf.pages.map((p) => (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => {
                        setActivePageIndex(p.pageIndex);
                        setSelected(null);
                      }}
                      className={`shrink-0 px-3 py-1.5 rounded-lg border text-xs font-mono ${
                        p.pageIndex === activePageIndex
                          ? 'border-blue-600 bg-blue-50 text-blue-700 font-bold'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Hal {p.pageNumber}
                    </button>
                  ))}
                </div>
              </div>
            ),
          },
        ]}
      />

      {/* Freeform Crop Modal for placed/extracted images inside PDF Editor */}
      {cropTargetImage && (
        <ImageCropModal
          open={true}
          imageName={cropTargetImage.name}
          originalDataUrl={cropTargetImage.originalDataUrl}
          originalWidth={cropTargetImage.originalWidth}
          originalHeight={cropTargetImage.originalHeight}
          initialCrop={cropTargetImage.crop}
          mimeType={cropTargetImage.mimeType}
          onClose={() => setCropImageId(null)}
          onApply={(res) => {
            const newRatio = res.height / Math.max(1, res.width);
            commitEdits((prev) => ({
              ...prev,
              imageItems: prev.imageItems.map((img) =>
                img.id === cropTargetImage.id
                  ? {
                      ...img,
                      dataUrl: res.dataUrl,
                      processedDataUrl: res.dataUrl,
                      crop: res.crop,
                      height: Math.max(20, img.width * newRatio),
                    }
                  : img
              ),
            }));
            setCropImageId(null);
            onNotify('success', `Crop gambar "${cropTargetImage.name}" diterapkan.`);
          }}
        />
      )}
    </div>
  );
}
