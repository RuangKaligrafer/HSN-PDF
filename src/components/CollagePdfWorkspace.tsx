import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignHorizontalJustifyCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  ArrowDown,
  ArrowUp,
  Copy,
  Crop,
  Eraser,
  FileText,
  Grid3X3,
  HardDrive,
  ImagePlus,
  Italic,
  Layers,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Pipette,
  Plus,
  Redo2,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CollageItem,
  CollagePage,
  CollageSettings,
  CropRect,
  PaperSizeKey,
  PdfQualityPreset,
  UploadedImage,
  WorkspaceExportAction,
} from '../types/pdf';
import {
  applyPresetToItems,
  COLLAGE_PRESETS,
  CollagePresetId,
  createCollageImageItem,
  createCollageTextItem,
} from '../utils/collageLayouts';
import { isFullCrop } from '../utils/cropImage';
import {
  DRIVE_DRAG_MIME,
  DriveTargetFolder,
  resolveDroppedDriveFiles,
} from '../utils/googleDrive';
import { createId, readImageFiles } from '../utils/imageLoader';
import { getPageDimensionsMm, sanitizeFileName } from '../utils/paperSizes';
import {
  ImageBlendMode,
  processImageEffectsToDataUrl,
  sampleImageCornerColor,
} from '../utils/pdfEditorEngine';
import { buildCollagePdfBlob, exportCollageToPdf } from '../utils/pdfGenerator';
import { generateSampleImages } from '../utils/sampleAssets';
import { PendingDriveUpload } from './DriveUploadConfirmModal';
import { ImageCropModal } from './ImageCropModal';
import { MobileDockTool, MobileToolDock } from './MobileToolDock';

interface CollagePdfWorkspaceProps {
  isActive: boolean;
  driveOpen: boolean;
  onToggleDrive: () => void;
  activeDriveFolder: DriveTargetFolder;
  onRequestDriveUpload: (upload: PendingDriveUpload) => void;
  incomingImages: UploadedImage[];
  onConsumeIncoming: () => void;
  incomingDriveFiles: File[];
  onConsumeDriveFiles: () => void;
  onRegisterExport?: (action: WorkspaceExportAction | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const DEFAULT_COLLAGE_SETTINGS: CollageSettings = {
  fileName: 'HSN-Kolase-1-Halaman',
  paperSize: 'a4',
  customWidthMm: 210,
  customHeightMm: 297,
  orientation: 'portrait',
  marginMm: 10,
  gapMm: 6,
  snapToGrid: true,
  gridSizeMm: 5,
  quality: 'high',
};

const BG_SWATCHES = ['#ffffff', '#f8fafc', '#fef9c3', '#f1f5f9', '#0f172a', '#000000'];

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface DragSession {
  kind: 'move' | 'resize' | 'rotate';
  itemId: string;
  handle?: ResizeHandle;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  startW: number;
  startH: number;
  startRot: number;
  centerClientX: number;
  centerClientY: number;
  lockAspect: boolean;
}

function createInitialPage(): CollagePage {
  return {
    id: createId('page'),
    name: 'Halaman 1',
    backgroundColor: '#ffffff',
    items: [],
  };
}

export function CollagePdfWorkspace({
  isActive,
  driveOpen,
  onToggleDrive,
  activeDriveFolder,
  onRequestDriveUpload,
  incomingImages,
  onConsumeIncoming,
  incomingDriveFiles,
  onConsumeDriveFiles,
  onRegisterExport,
  onNotify,
}: CollagePdfWorkspaceProps) {
  const [settings, setSettings] = useState<CollageSettings>(DEFAULT_COLLAGE_SETTINGS);
  const [pages, setPages] = useState<CollagePage[]>(() => [createInitialPage()]);
  const [activePageId, setActivePageId] = useState<string>(() => pages[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'page' | 'element'>('page');
  const [mobileDockTool, setMobileDockTool] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [showGuides, setShowGuides] = useState<boolean>(true);
  const [magneticSnap, setMagneticSnap] = useState<boolean>(true);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [importingDrive, setImportingDrive] = useState(false);
  const [croppingItemId, setCroppingItemId] = useState<string | null>(null);
  const [snapLines, setSnapLines] = useState<{ xs: number[]; ys: number[] }>({
    xs: [],
    ys: [],
  });

  // Undo / Redo history
  const [history, setHistory] = useState<CollagePage[][]>([]);
  const [future, setFuture] = useState<CollagePage[][]>([]);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; label: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const pagesBeforeDragRef = useRef<CollagePage[] | null>(null);
  const bgProcessReqRef = useRef<Map<string, number>>(new Map());
  const activeItemsRef = useRef<CollageItem[]>([]);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) || pages[0],
    [pages, activePageId]
  );

  useEffect(() => {
    activeItemsRef.current = activePage.items;
  }, [activePage.items]);

  const selectedItem = useMemo(
    () => activePage.items.find((i) => i.id === selectedId) || null,
    [activePage, selectedId]
  );

  const pageDims = useMemo(
    () =>
      getPageDimensionsMm(
        settings.paperSize,
        settings.orientation,
        settings.customWidthMm,
        settings.customHeightMm
      ),
    [settings.paperSize, settings.orientation, settings.customWidthMm, settings.customHeightMm]
  );

  // Canvas pixel scale
  const basePaperWidthPx = pageDims.width > pageDims.height ? 620 : 480;
  const paperWidthPx = Math.round((basePaperWidthPx * zoom) / 100);
  const paperHeightPx = Math.round(paperWidthPx * (pageDims.height / pageDims.width));
  const pxPerMm = paperWidthPx / pageDims.width;

  const commitPages = useCallback((updater: (prev: CollagePage[]) => CollagePage[]) => {
    setPages((prev) => {
      const next = updater(prev);
      setHistory((h) => [...h.slice(-29), prev]);
      setFuture([]);
      return next;
    });
  }, []);

  const updateActivePageItems = useCallback(
    (updater: (items: CollageItem[]) => CollageItem[], recordHistory = true) => {
      const apply = (prev: CollagePage[]) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, items: updater(p.items) } : p));
      if (recordHistory) {
        commitPages(apply);
      } else {
        setPages(apply);
      }
    },
    [activePage.id, commitPages]
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setPages((curr) => {
        setFuture((f) => [curr, ...f.slice(0, 29)]);
        return previous;
      });
      return h.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPages((curr) => {
        setHistory((h) => [...h.slice(-29), curr]);
        return next;
      });
      return f.slice(1);
    });
  }, []);

  // Import images sent from Image-to-PDF tab
  useEffect(() => {
    if (incomingImages.length > 0) {
      commitPages((prev) =>
        prev.map((p) => {
          if (p.id !== activePage.id) return p;
          const maxZ = p.items.reduce((m, i) => Math.max(m, i.zIndex), 0);
          const created = incomingImages.map((img, idx) =>
            createCollageImageItem(img, pageDims.width, pageDims.height, maxZ + idx + 1, idx)
          );
          const combined = [...p.items, ...created];
          const arranged = applyPresetToItems(
            combined,
            'auto',
            pageDims.width,
            pageDims.height,
            settings.marginMm,
            settings.gapMm
          );
          return { ...p, items: arranged };
        })
      );
      onConsumeIncoming();
      onNotify(
        'success',
        `${incomingImages.length} gambar disusun ke 1 halaman kolase. Seret & ubah ukuran sesuka Anda.`
      );
    }
  }, [
    incomingImages,
    activePage.id,
    commitPages,
    onConsumeIncoming,
    onNotify,
    pageDims.height,
    pageDims.width,
    settings.gapMm,
    settings.marginMm,
  ]);

  // Auto-switch inspector tab when selecting an item
  useEffect(() => {
    if (selectedId) {
      setInspectorTab('element');
    }
  }, [selectedId]);

  const handleAddFiles = async (
    fileList: FileList | File[],
    autoArrange = false,
    dropCoords?: { xMm: number; yMm: number }
  ) => {
    try {
      const loaded = await readImageFiles(fileList);
      if (loaded.length === 0) {
        onNotify('error', 'Format file tidak didukung. Gunakan PNG, JPG, WebP, atau BMP.');
        return;
      }

      let lastCreatedId: string | null = null;
      const hadNoItems = activePage.items.length === 0;

      updateActivePageItems((prev) => {
        const maxZ = prev.reduce((m, i) => Math.max(m, i.zIndex), 0);
        const created = loaded.map((img, idx) =>
          createCollageImageItem(
            img,
            pageDims.width,
            pageDims.height,
            maxZ + idx + 1,
            prev.length + idx,
            dropCoords
          )
        );
        lastCreatedId = created[created.length - 1]?.id || null;
        const next = [...prev, ...created];
        if (!dropCoords && (autoArrange || (hadNoItems && loaded.length > 1))) {
          return applyPresetToItems(
            next,
            'auto',
            pageDims.width,
            pageDims.height,
            settings.marginMm,
            settings.gapMm
          );
        }
        return next;
      });

      if (lastCreatedId) setSelectedId(lastCreatedId);
      onNotify('success', `${loaded.length} gambar ditambahkan ke ${activePage.name}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memuat gambar.');
    }
  };

  // Consume files imported via 1-click Google Drive panel button
  useEffect(() => {
    if (incomingDriveFiles.length > 0) {
      const batch = incomingDriveFiles;
      onConsumeDriveFiles();
      void handleAddFiles(batch, false);
    }
  }, [incomingDriveFiles, onConsumeDriveFiles]);

  const croppingItem = useMemo(
    () =>
      activePage.items.find((i) => i.id === croppingItemId && i.type === 'image') || null,
    [activePage.items, croppingItemId]
  );

  const handleApplyCropToItem = async (result: {
    dataUrl: string;
    width: number;
    height: number;
    crop: CropRect;
  }) => {
    if (!croppingItem) return;
    const newAspect = result.width / Math.max(1, result.height);
    let recomputedProcessed: string | undefined;
    if (croppingItem.removeSolidBg) {
      try {
        recomputedProcessed = await processImageEffectsToDataUrl({
          sourceDataUrl: result.dataUrl,
          cropShape: 'rect',
          cornerRadiusPct: 0,
          removeSolidBg: true,
          removeBgColor: croppingItem.removeBgColor || '#ffffff',
          removeBgTolerance: croppingItem.removeBgTolerance ?? 22,
          removeBgFeather: croppingItem.removeBgFeather ?? 12,
        });
      } catch {
        recomputedProcessed = undefined;
      }
    }
    updateActivePageItems((prev) =>
      prev.map((item) => {
        if (item.id !== croppingItem.id) return item;
        // Adjust height smoothly to match new cropped aspect ratio without stretching
        const targetH = Math.max(
          12,
          Math.min(pageDims.height - 10, Number((item.width / newAspect).toFixed(1)))
        );
        return {
          ...item,
          originalDataUrl: item.originalDataUrl || item.dataUrl,
          originalWidth: item.originalWidth || item.naturalWidth || result.width,
          originalHeight: item.originalHeight || item.naturalHeight || result.height,
          dataUrl: result.dataUrl,
          processedDataUrl: recomputedProcessed,
          naturalWidth: result.width,
          naturalHeight: result.height,
          crop: result.crop,
          height: targetH,
        };
      })
    );
    onNotify('success', `Crop bebas diterapkan pada ${croppingItem.name}.`);
  };

  const handleAddText = () => {
    const maxZ = activePage.items.reduce((m, i) => Math.max(m, i.zIndex), 0);
    const txt = createCollageTextItem(pageDims.width, pageDims.height, maxZ + 1);
    updateActivePageItems((prev) => [...prev, txt]);
    setSelectedId(txt.id);
    setInspectorTab('element');
  };

  const handleLoadSamples = () => {
    const samples = generateSampleImages();
    updateActivePageItems((prev) => {
      const maxZ = prev.reduce((m, i) => Math.max(m, i.zIndex), 0);
      const created = samples.map((img, idx) =>
        createCollageImageItem(img, pageDims.width, pageDims.height, maxZ + idx + 1, idx)
      );
      return applyPresetToItems(
        [...prev, ...created],
        '2x2',
        pageDims.width,
        pageDims.height,
        settings.marginMm,
        settings.gapMm
      );
    });
    onNotify('info', '4 gambar contoh disusun dalam grid 2×2. Seret, putar, atau ubah ukurannya secara bebas!');
  };

  const handleApplyPreset = (preset: CollagePresetId) => {
    if (activePage.items.filter((i) => i.type === 'image').length === 0) {
      onNotify('info', 'Tambahkan minimal 1 gambar terlebih dahulu untuk menerapkan tata letak.');
      return;
    }
    updateActivePageItems((prev) =>
      applyPresetToItems(
        prev,
        preset,
        pageDims.width,
        pageDims.height,
        settings.marginMm,
        settings.gapMm
      )
    );
  };

  const updateSelectedItem = (patch: Partial<CollageItem>, recordHistory = true) => {
    if (!selectedId) return;
    updateActivePageItems(
      (prev) => prev.map((item) => (item.id === selectedId ? { ...item, ...patch } : item)),
      recordHistory
    );
  };

  const applyCollageImageBgEffects = useCallback(
    async (baseItem: CollageItem, patch: Partial<CollageItem>, recordHistory = true) => {
      if (!baseItem.dataUrl) return;
      const merged: CollageItem = { ...baseItem, ...patch };
      updateActivePageItems(
        (prev) => prev.map((it) => (it.id === baseItem.id ? { ...it, ...patch } : it)),
        recordHistory
      );

      const nextSeq = (bgProcessReqRef.current.get(baseItem.id) || 0) + 1;
      bgProcessReqRef.current.set(baseItem.id, nextSeq);

      if (!merged.removeSolidBg) {
        updateActivePageItems(
          (prev) =>
            prev.map((it) =>
              it.id === baseItem.id ? { ...it, processedDataUrl: undefined } : it
            ),
          false
        );
        return;
      }

      try {
        const processed = await processImageEffectsToDataUrl({
          sourceDataUrl: merged.dataUrl!,
          cropShape: 'rect',
          cornerRadiusPct: 0,
          removeSolidBg: true,
          removeBgColor: merged.removeBgColor || '#ffffff',
          removeBgTolerance: merged.removeBgTolerance ?? 22,
          removeBgFeather: merged.removeBgFeather ?? 12,
        });
        if (bgProcessReqRef.current.get(baseItem.id) === nextSeq) {
          updateActivePageItems(
            (prev) =>
              prev.map((it) =>
                it.id === baseItem.id ? { ...it, processedDataUrl: processed } : it
              ),
            false
          );
        }
      } catch {
        // Keep current image
      }
    },
    [updateActivePageItems]
  );

  const handleToggleCollageSolidBg = async (item: CollageItem, enabled: boolean) => {
    if (!item.dataUrl) return;
    if (!enabled) {
      await applyCollageImageBgEffects(item, {
        removeSolidBg: false,
        processedDataUrl: undefined,
      });
      return;
    }
    const bgColor = item.removeBgColor || (await sampleImageCornerColor(item.dataUrl));
    await applyCollageImageBgEffects(item, {
      removeSolidBg: true,
      removeBgColor: bgColor,
      removeBgTolerance: item.removeBgTolerance ?? 22,
      removeBgFeather: item.removeBgFeather ?? 12,
    });
  };

  const handleDetectCollageCornerColor = async (item: CollageItem) => {
    if (!item.dataUrl) return;
    const detected = await sampleImageCornerColor(item.dataUrl);
    await applyCollageImageBgEffects(item, {
      removeSolidBg: true,
      removeBgColor: detected,
    });
    onNotify('info', `Warna latar terdeteksi otomatis: ${detected.toUpperCase()}`);
  };

  const deleteItem = useCallback(
    (id: string) => {
      updateActivePageItems((prev) => prev.filter((item) => item.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setInspectorTab('page');
      }
    },
    [selectedId, updateActivePageItems]
  );

  const duplicateItem = useCallback(
    (id: string) => {
      const source = activePage.items.find((i) => i.id === id);
      if (!source) return;
      const maxZ = activePage.items.reduce((m, i) => Math.max(m, i.zIndex), 0);
      const copy: CollageItem = {
        ...source,
        id: createId(source.type === 'text' ? 'txt' : 'col'),
        name: `${source.name} (Salinan)`,
        x: Math.min(pageDims.width - source.width, Number((source.x + 8).toFixed(1))),
        y: Math.min(pageDims.height - source.height, Number((source.y + 8).toFixed(1))),
        zIndex: maxZ + 1,
      };
      updateActivePageItems((prev) => [...prev, copy]);
      setSelectedId(copy.id);
    },
    [activePage.items, pageDims.height, pageDims.width, updateActivePageItems]
  );

  const shiftZIndex = (id: string, dir: 'up' | 'down') => {
    updateActivePageItems((prev) => {
      const sorted = [...prev].sort((a, b) => a.zIndex - b.zIndex);
      const idx = sorted.findIndex((i) => i.id === id);
      if (idx === -1) return prev;
      const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) return prev;
      const temp = sorted[idx];
      sorted[idx] = sorted[targetIdx];
      sorted[targetIdx] = temp;
      return sorted.map((item, i) => ({ ...item, zIndex: i + 1 }));
    });
  };

  // Keyboard shortcuts: Undo, Redo, Delete, Duplicate, Arrow nudge
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isEditingInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isEditingInput) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isEditingInput || !selectedId) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteItem(selectedId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateItem(selectedId);
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        updateActivePageItems((prev) =>
          prev.map((item) => {
            if (item.id !== selectedId) return item;
            const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
            const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
            return {
              ...item,
              x: Number((item.x + dx).toFixed(1)),
              y: Number((item.y + dy).toFixed(1)),
            };
          })
        );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteItem, duplicateItem, handleRedo, handleUndo, isActive, selectedId, updateActivePageItems]);

  // Pointer drag / resize / rotate handlers
  const startInteraction = (
    e: React.PointerEvent,
    item: CollageItem,
    kind: 'move' | 'resize' | 'rotate',
    handle?: ResizeHandle
  ) => {
    if (kind === 'move' && editingTextId === item.id) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(item.id);
    if (editingTextId && editingTextId !== item.id) setEditingTextId(null);
    setInspectorTab('element');

    const paperRect = paperRef.current?.getBoundingClientRect();
    const centerClientX = paperRect
      ? paperRect.left + (item.x + item.width / 2) * pxPerMm
      : e.clientX;
    const centerClientY = paperRect
      ? paperRect.top + (item.y + item.height / 2) * pxPerMm
      : e.clientY;

    pagesBeforeDragRef.current = pages;
    dragSessionRef.current = {
      kind,
      itemId: item.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: item.x,
      startY: item.y,
      startW: item.width,
      startH: item.height,
      startRot: item.rotation,
      centerClientX,
      centerClientY,
      lockAspect: item.lockAspect,
    };
  };

  useEffect(() => {
    const getSnapTargetsMm = (excludeId: string) => {
      const xTargets: number[] = [
        0,
        settings.marginMm,
        pageDims.width / 2,
        pageDims.width - settings.marginMm,
        pageDims.width,
      ];
      const yTargets: number[] = [
        0,
        settings.marginMm,
        pageDims.height / 2,
        pageDims.height - settings.marginMm,
        pageDims.height,
      ];
      for (const other of activeItemsRef.current) {
        if (other.id === excludeId) continue;
        xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
        yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
      }
      return { xTargets, yTargets };
    };

    const onPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;

      const dxMm = (e.clientX - session.startClientX) / pxPerMm;
      const dyMm = (e.clientY - session.startClientY) / pxPerMm;

      if (session.kind === 'move') {
        let nextX = session.startX + dxMm;
        let nextY = session.startY + dyMm;
        const guidesX: number[] = [];
        const guidesY: number[] = [];

        if (magneticSnap && !e.altKey) {
          const { xTargets, yTargets } = getSnapTargetsMm(session.itemId);
          const snapThreshold = 2.4;

          let bestDx = Infinity;
          let snappedX = nextX;
          let matchedX = false;
          const xAnchors = [0, session.startW / 2, session.startW];
          for (const t of xTargets) {
            for (const off of xAnchors) {
              const diff = t - (nextX + off);
              if (Math.abs(diff) < snapThreshold && Math.abs(diff) < Math.abs(bestDx)) {
                bestDx = diff;
                snappedX = t - off;
                matchedX = true;
              }
            }
          }
          if (matchedX) {
            nextX = snappedX;
            for (const off of xAnchors) {
              for (const t of xTargets) {
                if (Math.abs(nextX + off - t) < 0.15) guidesX.push(t);
              }
            }
          } else if (settings.snapToGrid) {
            nextX = Math.round(nextX / settings.gridSizeMm) * settings.gridSizeMm;
          }

          let bestDy = Infinity;
          let snappedY = nextY;
          let matchedY = false;
          const yAnchors = [0, session.startH / 2, session.startH];
          for (const t of yTargets) {
            for (const off of yAnchors) {
              const diff = t - (nextY + off);
              if (Math.abs(diff) < snapThreshold && Math.abs(diff) < Math.abs(bestDy)) {
                bestDy = diff;
                snappedY = t - off;
                matchedY = true;
              }
            }
          }
          if (matchedY) {
            nextY = snappedY;
            for (const off of yAnchors) {
              for (const t of yTargets) {
                if (Math.abs(nextY + off - t) < 0.15) guidesY.push(t);
              }
            }
          } else if (settings.snapToGrid) {
            nextY = Math.round(nextY / settings.gridSizeMm) * settings.gridSizeMm;
          }
        } else if (settings.snapToGrid && !e.altKey) {
          const g = settings.gridSizeMm;
          nextX = Math.round(nextX / g) * g;
          nextY = Math.round(nextY / g) * g;
        }

        setSnapLines({
          xs: Array.from(new Set(guidesX.map((v) => Number(v.toFixed(1))))),
          ys: Array.from(new Set(guidesY.map((v) => Number(v.toFixed(1))))),
        });

        updateActivePageItems(
          (prev) =>
            prev.map((item) =>
              item.id === session.itemId
                ? { ...item, x: Number(nextX.toFixed(1)), y: Number(nextY.toFixed(1)) }
                : item
            ),
          false
        );
      } else if (session.kind === 'resize' && session.handle) {
        const minSize = 10;
        const h = session.handle;
        let x = session.startX;
        let y = session.startY;
        let w = session.startW;
        let height = session.startH;
        const aspect = session.startW / Math.max(1, session.startH);

        const isCorner = h.length === 2;
        const preserveAspect = isCorner && (session.lockAspect || e.shiftKey);

        if (h.includes('e')) w = Math.max(minSize, session.startW + dxMm);
        if (h.includes('s')) height = Math.max(minSize, session.startH + dyMm);
        if (h.includes('w')) {
          const proposedW = Math.max(minSize, session.startW - dxMm);
          x = session.startX + (session.startW - proposedW);
          w = proposedW;
        }
        if (h.includes('n')) {
          const proposedH = Math.max(minSize, session.startH - dyMm);
          y = session.startY + (session.startH - proposedH);
          height = proposedH;
        }

        const guidesX: number[] = [];
        const guidesY: number[] = [];

        if (magneticSnap && !e.altKey) {
          const { xTargets, yTargets } = getSnapTargetsMm(session.itemId);
          const snapThreshold = 2.4;

          if (h.includes('e')) {
            for (const t of xTargets) {
              if (Math.abs(x + w - t) < snapThreshold && t - x >= minSize) {
                w = t - x;
                guidesX.push(t);
                break;
              }
            }
          } else if (h.includes('w')) {
            for (const t of xTargets) {
              if (Math.abs(x - t) < snapThreshold && session.startX + session.startW - t >= minSize) {
                w = session.startX + session.startW - t;
                x = t;
                guidesX.push(t);
                break;
              }
            }
          }

          if (h.includes('s')) {
            for (const t of yTargets) {
              if (Math.abs(y + height - t) < snapThreshold && t - y >= minSize) {
                height = t - y;
                guidesY.push(t);
                break;
              }
            }
          } else if (h.includes('n')) {
            for (const t of yTargets) {
              if (Math.abs(y - t) < snapThreshold && session.startY + session.startH - t >= minSize) {
                height = session.startY + session.startH - t;
                y = t;
                guidesY.push(t);
                break;
              }
            }
          }
        } else if (settings.snapToGrid && !e.altKey) {
          const g = Math.max(1, settings.gridSizeMm / 2);
          w = Math.max(minSize, Math.round(w / g) * g);
          height = Math.max(minSize, Math.round(height / g) * g);
        }

        if (preserveAspect) {
          const newH = Math.max(minSize, w / aspect);
          if (h.includes('n')) {
            y = session.startY + (session.startH - newH);
          }
          height = newH;
        }

        setSnapLines({
          xs: Array.from(new Set(guidesX.map((v) => Number(v.toFixed(1))))),
          ys: Array.from(new Set(guidesY.map((v) => Number(v.toFixed(1))))),
        });

        updateActivePageItems(
          (prev) =>
            prev.map((item) =>
              item.id === session.itemId
                ? {
                    ...item,
                    x: Number(x.toFixed(1)),
                    y: Number(y.toFixed(1)),
                    width: Number(w.toFixed(1)),
                    height: Number(height.toFixed(1)),
                  }
                : item
            ),
          false
        );
      } else if (session.kind === 'rotate') {
        const angleRad = Math.atan2(
          e.clientY - session.centerClientY,
          e.clientX - session.centerClientX
        );
        let deg = Math.round((angleRad * 180) / Math.PI + 90);
        if (deg < -180) deg += 360;
        if (deg > 180) deg -= 360;
        if (e.shiftKey) {
          deg = Math.round(deg / 15) * 15;
        } else if (Math.abs(deg) < 4) {
          deg = 0;
        }

        updateActivePageItems(
          (prev) =>
            prev.map((item) => (item.id === session.itemId ? { ...item, rotation: deg } : item)),
          false
        );
      }
    };

    const onPointerUp = () => {
      if (dragSessionRef.current && pagesBeforeDragRef.current) {
        const snapshot = pagesBeforeDragRef.current;
        setHistory((h) => [...h.slice(-29), snapshot]);
        setFuture([]);
      }
      dragSessionRef.current = null;
      pagesBeforeDragRef.current = null;
      setSnapLines({ xs: [], ys: [] });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [
    magneticSnap,
    pageDims.height,
    pageDims.width,
    pxPerMm,
    settings.gridSizeMm,
    settings.marginMm,
    settings.snapToGrid,
    updateActivePageItems,
  ]);

  const handleAddPage = () => {
    const newPage: CollagePage = {
      id: createId('page'),
      name: `Halaman ${pages.length + 1}`,
      backgroundColor: activePage.backgroundColor,
      items: [],
    };
    commitPages((prev) => [...prev, newPage]);
    setActivePageId(newPage.id);
    setSelectedId(null);
  };

  const handleDuplicatePage = (pageId: string) => {
    const sourceIndex = pages.findIndex((p) => p.id === pageId);
    if (sourceIndex === -1) return;
    const source = pages[sourceIndex];
    const clonedPage: CollagePage = {
      ...source,
      id: createId('page'),
      name: `${source.name} (Salinan)`,
      items: source.items.map((item) => ({
        ...item,
        id: createId('item'),
      })),
    };
    commitPages((prev) => {
      const next = [...prev];
      next.splice(sourceIndex + 1, 0, clonedPage);
      return next;
    });
    setActivePageId(clonedPage.id);
    setSelectedId(null);
  };

  const handleRemovePage = (pageId: string) => {
    if (pages.length <= 1) return;
    const remaining = pages.filter((p) => p.id !== pageId);
    commitPages(() => remaining);
    if (activePageId === pageId) {
      setActivePageId(remaining[0].id);
      setSelectedId(null);
    }
  };

  const totalItemsAllPages = pages.reduce((acc, p) => acc + p.items.length, 0);

  const handleExport = useCallback(async () => {
    const totalItems = pages.reduce((sum, p) => sum + p.items.length, 0);
    if (totalItems === 0 || exporting) return;
    setExporting(true);
    setProgress({ percent: 8, label: 'Menyiapkan kanvas kolase...' });
    try {
      await exportCollageToPdf(pages, settings, (percent, label) => {
        setProgress({ percent, label });
      });
      onNotify('success', `PDF Kolase (${pages.length} halaman) berhasil diunduh.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengekspor kolase.');
    } finally {
      setTimeout(() => {
        setExporting(false);
        setProgress(null);
      }, 350);
    }
  }, [exporting, onNotify, pages, settings]);

  const handleRequestDriveUpload = useCallback(() => {
    if (totalItemsAllPages === 0) return;
    onRequestDriveUpload({
      defaultFileName: sanitizeFileName(settings.fileName, 'pdf'),
      mimeType: 'application/pdf',
      description: `File PDF kolase kustom (${pages.length} halaman) akan dirender dan diunggah langsung ke folder Google Drive yang sedang dibuka.`,
      buildBlob: async (onProg) => {
        const res = await buildCollagePdfBlob(pages, settings, onProg);
        return { ...res, mimeType: 'application/pdf' };
      },
    });
  }, [onRequestDriveUpload, pages, settings, totalItemsAllPages]);

  const exportFnRef = useRef(handleExport);
  exportFnRef.current = handleExport;
  const driveFnRef = useRef(handleRequestDriveUpload);
  driveFnRef.current = handleRequestDriveUpload;

  useEffect(() => {
    if (!isActive || !onRegisterExport) return;
    onRegisterExport({
      label: `PDF Kolase (${pages.length} Hal)`,
      driveTitle: `Folder: ${activeDriveFolder.name}`,
      disabled: totalItemsAllPages === 0,
      busy: exporting,
      onDownload: () => exportFnRef.current(),
      onUploadToDrive: () => driveFnRef.current(),
    });
  }, [
    isActive,
    onRegisterExport,
    pages.length,
    totalItemsAllPages,
    activeDriveFolder.name,
    exporting,
  ]);

  const sortedLayers = useMemo(
    () => [...activePage.items].sort((a, b) => b.zIndex - a.zIndex),
    [activePage.items]
  );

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
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDraggingFiles(false);

        // Compute exact drop position in mm if cursor is over the PDF paper
        let dropCoords: { xMm: number; yMm: number } | undefined;
        const rect = paperRef.current?.getBoundingClientRect();
        if (
          rect &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          dropCoords = {
            xMm: (e.clientX - rect.left) / pxPerMm,
            yMm: (e.clientY - rect.top) / pxPerMm,
          };
        }

        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          await handleAddFiles(e.dataTransfer.files, false, dropCoords);
          return;
        }

        try {
          setImportingDrive(true);
          const driveFiles = await resolveDroppedDriveFiles(e.dataTransfer);
          if (driveFiles && driveFiles.length > 0) {
            await handleAddFiles(driveFiles, false, dropCoords);
          }
        } catch (err) {
          onNotify(
            'error',
            err instanceof Error ? err.message : 'Gagal mengimpor file dari Google Drive.'
          );
        } finally {
          setImportingDrive(false);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleAddFiles(e.target.files, false);
            e.target.value = '';
          }
        }}
      />

      {/* DESKTOP LEFT SIDEBAR: Add Media, Presets, and Layers */}
      <aside className="hidden lg:flex w-[290px] xl:w-[305px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        {/* Add Actions */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Studio 1 Halaman
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {activePage.items.length} elemen
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Tambah Gambar</span>
            </button>
            <button
              type="button"
              onClick={handleAddText}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Type className="w-3.5 h-3.5" />
              <span>Tambah Teks</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onToggleDrive}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              driveOpen
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {importingDrive ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <HardDrive className="w-3.5 h-3.5" />
            )}
            <span>{driveOpen ? 'Tutup Panel Google Drive' : 'Seret dari Google Drive'}</span>
          </button>
        </div>

        {/* Quick Auto-Arrange Presets */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tata Letak Cepat
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Bisa digeser bebas
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {COLLAGE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyPreset(preset.id)}
                title={preset.description}
                className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-blue-500/60 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 text-left transition-colors"
              >
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                  {preset.label}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Layers List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5 max-h-[240px] lg:max-h-none">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <span>Lapisan Halaman</span>
            </span>
            {activePage.items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  updateActivePageItems(() => []);
                  setSelectedId(null);
                }}
                className="text-[11px] text-red-600 dark:text-red-400 hover:underline"
              >
                Hapus Semua
              </button>
            )}
          </div>

          {sortedLayers.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-slate-400 dark:text-slate-500">
              Belum ada gambar atau teks di halaman ini.
            </p>
          ) : (
            sortedLayers.map((item) => {
              const active = item.id === selectedId;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    setSelectedId(item.id);
                    setInspectorTab('element');
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setSelectedId(item.id);
                      setInspectorTab('element');
                    }
                  }}
                  className={`flex items-center gap-2 p-2 rounded-lg border transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35'
                      : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/60'
                  }`}
                >
                  {item.type === 'image' && item.dataUrl ? (
                    <img
                      src={item.processedDataUrl || item.dataUrl}
                      alt={item.name}
                      className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                      <Type className="w-4 h-4" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                      {item.type === 'text' ? item.text || 'Teks' : item.name}
                    </p>
                    <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {Math.round(item.width)}×{Math.round(item.height)} mm
                    </p>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        shiftZIndex(item.id, 'up');
                      }}
                      title="Bawa ke depan"
                      className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        shiftZIndex(item.id, 'down');
                      }}
                      title="Kirim ke belakang"
                      className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteItem(item.id);
                      }}
                      title="Hapus elemen"
                      className="p-1 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER: Interactive Drag & Resize Canvas */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden relative canvas-desk-bg">
        {/* Canvas Toolbar */}
        <div className="h-12 px-3 sm:px-4 border-b border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111827]/85 backdrop-blur-sm flex items-center justify-between gap-3 overflow-x-auto shrink-0">
          {/* Page Tabs */}
          <div className="flex items-center gap-1.5 shrink-0">
            {pages.map((p, idx) => {
              const isCurrent = p.id === activePage.id;
              return (
                <div
                  key={p.id}
                  className={`inline-flex items-center rounded-lg border text-xs transition-colors ${
                    isCurrent
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActivePageId(p.id);
                      setSelectedId(null);
                    }}
                    className="px-2.5 py-1 whitespace-nowrap"
                  >
                    Hal {idx + 1}
                  </button>
                  {pages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemovePage(p.id)}
                      aria-label={`Hapus Halaman ${idx + 1}`}
                      className="pr-2 pl-0.5 text-slate-400 hover:text-red-600"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={handleAddPage}
              title="Tambah halaman kolase baru"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Halaman</span>
            </button>
            <button
              type="button"
              onClick={() => handleDuplicatePage(activePage.id)}
              title="Duplikat halaman aktif"
              aria-label="Duplikat halaman aktif"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Duplikat</span>
            </button>
          </div>

          {/* Undo/Redo + Guides + Zoom */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0}
              title="Urungkan (Ctrl+Z)"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Ulangi (Ctrl+Y)"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setMagneticSnap((s) => !s)}
              title="Aktifkan/nonaktifkan Stik (tempel otomatis ke tepi, tengah & objek lain; tahan Alt untuk bebas sementara)"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs transition-colors whitespace-nowrap ${
                magneticSnap
                  ? 'border-violet-500/70 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Stik</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGuides((g) => !g)}
              title="Tampilkan / sembunyikan garis bantu margin"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs transition-colors whitespace-nowrap ${
                showGuides
                  ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Bantu</span>
            </button>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(55, z - 15))}
                aria-label="Perkecil kanvas"
                className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono tabular-nums w-10 text-center text-slate-700 dark:text-slate-200">
                {zoom}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(165, z + 15))}
                aria-label="Perbesar kanvas"
                className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {progress && (
          <div className="px-4 py-1.5 bg-blue-50/90 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex items-center gap-3 shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-medium text-blue-700 dark:text-blue-300 mb-1">
                <span className="truncate">{progress.label}</span>
                <span className="font-mono tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-1 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {/* File Drag Overlay */}
        {isDraggingFiles && (
          <div className="absolute inset-0 z-30 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-[2px] border-2 border-dashed border-blue-600 dark:border-blue-400 flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-6 py-4 rounded-xl shadow-lg text-center">
              <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Lepaskan gambar ke kanvas kolase
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Gambar langsung siap digeser dan diatur ukurannya
              </p>
            </div>
          </div>
        )}

        {/* Interactive Paper Surface */}
        <div
          className="flex-1 min-h-0 overflow-auto p-6 sm:p-10 flex flex-col items-center justify-start"
          onPointerDown={() => {
            setSelectedId(null);
            setEditingTextId(null);
          }}
        >
          <div className="flex flex-col items-center gap-3 my-auto">
            {/* The Live Paper */}
            <div
              ref={paperRef}
              className="relative paper-shadow select-none touch-none"
              style={{
                width: `${paperWidthPx}px`,
                height: `${paperHeightPx}px`,
                backgroundColor: activePage.backgroundColor,
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget) {
                  setSelectedId(null);
                  setEditingTextId(null);
                  setInspectorTab('page');
                }
              }}
            >
              {/* Margin & Grid Guides (non-exported) */}
              {showGuides && (
                <>
                  <div
                    className="pointer-events-none absolute border border-dashed border-blue-400/45"
                    style={{
                      left: `${settings.marginMm * pxPerMm}px`,
                      top: `${settings.marginMm * pxPerMm}px`,
                      right: `${settings.marginMm * pxPerMm}px`,
                      bottom: `${settings.marginMm * pxPerMm}px`,
                    }}
                  />
                  {settings.snapToGrid && (
                    <div
                      className="pointer-events-none absolute inset-0 opacity-20"
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, rgba(59,130,246,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(59,130,246,0.28) 1px, transparent 1px)',
                        backgroundSize: `${settings.gridSizeMm * 2 * pxPerMm}px ${settings.gridSizeMm * 2 * pxPerMm}px`,
                      }}
                    />
                  )}
                </>
              )}

              {/* Snap Laser Alignment Lines */}
              {snapLines.xs.map((xMm, i) => (
                <div
                  key={`csx-${i}-${xMm}`}
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-violet-600 z-40"
                  style={{ left: `${xMm * pxPerMm}px` }}
                />
              ))}
              {snapLines.ys.map((yMm, i) => (
                <div
                  key={`csy-${i}-${yMm}`}
                  className="pointer-events-none absolute left-0 right-0 h-px bg-violet-600 z-40"
                  style={{ top: `${yMm * pxPerMm}px` }}
                />
              ))}

              {/* Empty Canvas Helper */}
              {activePage.items.length === 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 flex items-center justify-center mb-3">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-semibold text-slate-800">
                    Kanvas 1 Halaman PDF Siap Digunakan
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                    Seret beberapa gambar ke kertas ini untuk menggabungkannya dalam satu halaman PDF yang bisa diatur bebas.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Pilih Gambar</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDrive();
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        <span>Google Drive</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLoadSamples();
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors"
                      >
                        <span>Muat Contoh</span>
                      </button>
                  </div>
                </div>
              )}

              {/* Render All Collage Items */}
              {[...activePage.items]
                .sort((a, b) => a.zIndex - b.zIndex)
                .map((item) => {
                  const isSelected = item.id === selectedId;
                  const left = item.x * pxPerMm;
                  const top = item.y * pxPerMm;
                  const width = item.width * pxPerMm;
                  const height = item.height * pxPerMm;
                  const radiusPx = (item.borderRadiusMm || 0) * pxPerMm;
                  const borderPx = (item.borderWidthMm || 0) * pxPerMm;

                  const fontStack =
                    item.fontFamily === 'serif'
                      ? 'Georgia, "Times New Roman", serif'
                      : item.fontFamily === 'mono'
                      ? '"JetBrains Mono", "Courier New", monospace'
                      : '"Plus Jakarta Sans", Helvetica, Arial, sans-serif';
                  const isEditingThisText = item.type === 'text' && editingTextId === item.id;

                  return (
                    <div
                      key={item.id}
                      onPointerDown={(e) => startInteraction(e, item, 'move')}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (item.type === 'image') {
                          setCroppingItemId(item.id);
                        } else {
                          setSelectedId(item.id);
                          setEditingTextId(item.id);
                        }
                      }}
                      title={
                        item.type === 'image'
                          ? 'Seret untuk pindah · Klik ganda untuk Crop Bebas'
                          : 'Seret untuk pindah · Klik ganda untuk edit teks langsung'
                      }
                      style={{
                        position: 'absolute',
                        left: `${left}px`,
                        top: `${top}px`,
                        width: `${width}px`,
                        height: `${height}px`,
                        transform: `rotate(${item.rotation}deg)`,
                        zIndex: item.zIndex,
                        opacity: item.opacity,
                        mixBlendMode:
                          item.type === 'image' ? item.blendMode || 'normal' : undefined,
                      }}
                      className={`group ${isEditingThisText ? 'cursor-text' : 'cursor-move'} ${
                        isSelected
                          ? 'ring-2 ring-blue-600 ring-offset-0'
                          : 'hover:ring-1 hover:ring-blue-400/80'
                      }`}
                    >
                      {item.type === 'image' && item.dataUrl ? (
                        <div
                          className="w-full h-full overflow-hidden"
                          style={{
                            borderRadius: `${radiusPx}px`,
                            border:
                              borderPx > 0
                                ? `${borderPx}px solid ${item.borderColor || '#0f172a'}`
                                : undefined,
                            boxShadow:
                              item.shadow && !item.removeSolidBg
                                ? `0 ${1.8 * pxPerMm}px ${4.5 * pxPerMm}px rgba(15, 23, 42, 0.22)`
                                : undefined,
                            filter:
                              item.shadow && item.removeSolidBg
                                ? `drop-shadow(0 ${1.8 * pxPerMm}px ${3.5 * pxPerMm}px rgba(15, 23, 42, 0.24))`
                                : undefined,
                          }}
                        >
                          <img
                            src={item.processedDataUrl || item.dataUrl}
                            alt={item.name}
                            draggable={false}
                            className={`w-full h-full pointer-events-none select-none ${
                              item.fit === 'contain' ? 'object-contain' : 'object-cover'
                            }`}
                          />
                        </div>
                      ) : isEditingThisText ? (
                        <textarea
                          autoFocus
                          value={item.text || ''}
                          onChange={(e) =>
                            updateSelectedItem({ text: e.target.value }, false)
                          }
                          onBlur={() => setEditingTextId(null)}
                          onPointerDown={(e) => e.stopPropagation()}
                          className="w-full h-full resize-none bg-transparent outline-none"
                          style={{
                            padding: `${1.5 * pxPerMm}px`,
                            fontFamily: fontStack,
                            fontSize: `${(((item.fontSizePt || 18) * 25.4) / 72) * pxPerMm}px`,
                            lineHeight: 1.3,
                            fontWeight:
                              item.fontWeight === 'bold'
                                ? 700
                                : item.fontWeight === 'semibold'
                                ? 600
                                : 400,
                            fontStyle: item.italic ? 'italic' : 'normal',
                            color: item.textColor || '#0f172a',
                            textAlign: item.textAlign || 'left',
                          }}
                        />
                      ) : (
                        <div
                          className="w-full h-full overflow-hidden whitespace-pre-wrap break-words"
                          style={{
                            padding: `${1.5 * pxPerMm}px`,
                            fontFamily: fontStack,
                            fontSize: `${(((item.fontSizePt || 18) * 25.4) / 72) * pxPerMm}px`,
                            lineHeight: 1.3,
                            fontWeight:
                              item.fontWeight === 'bold'
                                ? 700
                                : item.fontWeight === 'semibold'
                                ? 600
                                : 400,
                            fontStyle: item.italic ? 'italic' : 'normal',
                            color: item.textColor || '#0f172a',
                            textAlign: item.textAlign || 'left',
                          }}
                        >
                          {item.text || 'Teks'}
                        </div>
                      )}

                      {/* 8 Resize Handles + Rotate Handle on Selected Element */}
                      {isSelected && (
                        <>
                          {/* Rotation Stem & Knob */}
                          <div
                            onPointerDown={(e) => startInteraction(e, item, 'rotate')}
                            title="Seret untuk memutar (tahan Shift untuk 15°)"
                            className="absolute -top-7 left-1/2 -translate-x-1/2 flex flex-col items-center cursor-grab active:cursor-grabbing"
                          >
                            <div className="w-4 h-4 rounded-full bg-white border-2 border-blue-600 shadow-xs flex items-center justify-center text-blue-600">
                              <RotateCw className="w-2.5 h-2.5" />
                            </div>
                            <div className="w-px h-3 bg-blue-600" />
                          </div>

                          {/* Corner & Edge Handles */}
                          {(
                            [
                              { h: 'nw', cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
                              { h: 'n', cls: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                              { h: 'ne', cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
                              { h: 'e', cls: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
                              { h: 'se', cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
                              { h: 's', cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                              { h: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                              { h: 'w', cls: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' },
                            ] as Array<{ h: ResizeHandle; cls: string }>
                          ).map(({ h, cls }) => (
                            <div
                              key={h}
                              onPointerDown={(e) => startInteraction(e, item, 'resize', h)}
                              className={`absolute w-3 h-3 rounded-xs bg-white border-2 border-blue-600 shadow-xs ${cls}`}
                            />
                          ))}
                        </>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Quiet Paper Dimension Caption */}
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>{activePage.name}</span>
              <span aria-hidden="true">·</span>
              <span>
                {Math.round(pageDims.width)} × {Math.round(pageDims.height)} mm
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">
                {settings.orientation === 'portrait' ? 'Potret' : 'Lanskap'}
              </span>
            </div>
          </div>
        </div>
      </main>

      {/* DESKTOP RIGHT INSPECTOR: Page & Selected Element Properties */}
      <aside className="hidden lg:flex w-[305px] xl:w-[325px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex-col min-h-0 h-full overflow-hidden">
        {/* Inspector Segmented Switch */}
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setInspectorTab('page')}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                inspectorTab === 'page'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Halaman PDF
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('element')}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                inspectorTab === 'element'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Elemen {selectedItem ? '(Aktif)' : ''}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {inspectorTab === 'element' ? (
            !selectedItem ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Belum ada elemen terpilih
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Klik gambar atau teks di kanvas untuk mengatur posisi, ukuran, sudut melengkung, bingkai, dan rotasi.
                </p>
              </div>
            ) : (
              <>
                {/* Quick Align & Transform Toolbar */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[175px]">
                      {selectedItem.type === 'text' ? 'Elemen Teks' : selectedItem.name}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => duplicateItem(selectedItem.id)}
                        title="Duplikat (Ctrl+D)"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteItem(selectedItem.id)}
                        title="Hapus (Del)"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedItem({
                          x: Number(((pageDims.width - selectedItem.width) / 2).toFixed(1)),
                        })
                      }
                      title="Tengah Horizontal"
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <AlignHorizontalJustifyCenter className="w-3.5 h-3.5" />
                      <span>Tengah H</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedItem({
                          y: Number(((pageDims.height - selectedItem.height) / 2).toFixed(1)),
                        })
                      }
                      title="Tengah Vertikal"
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <AlignVerticalJustifyCenter className="w-3.5 h-3.5" />
                      <span>Tengah V</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedItem({
                          x: settings.marginMm,
                          y: settings.marginMm,
                          width: Number((pageDims.width - settings.marginMm * 2).toFixed(1)),
                          height: Number((pageDims.height - settings.marginMm * 2).toFixed(1)),
                          rotation: 0,
                        })
                      }
                      title="Pas ke Margin Halaman"
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Penuh</span>
                    </button>
                  </div>
                </div>

                {/* Coordinates & Size (mm) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Posisi & Ukuran (mm)
                    </span>
                    <button
                      type="button"
                      onClick={() => updateSelectedItem({ lockAspect: !selectedItem.lockAspect })}
                      className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border transition-colors ${
                        selectedItem.lockAspect
                          ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {selectedItem.lockAspect ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <Unlock className="w-3 h-3" />
                      )}
                      <span>Rasio</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">X (mm)</span>
                      <input
                        type="number"
                        step={1}
                        value={selectedItem.x}
                        onChange={(e) => updateSelectedItem({ x: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Y (mm)</span>
                      <input
                        type="number"
                        step={1}
                        value={selectedItem.y}
                        onChange={(e) => updateSelectedItem({ y: Number(e.target.value) || 0 })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Lebar (mm)
                      </span>
                      <input
                        type="number"
                        min={10}
                        step={1}
                        value={selectedItem.width}
                        onChange={(e) => {
                          const newW = Math.max(10, Number(e.target.value) || 10);
                          if (selectedItem.lockAspect && selectedItem.height > 0) {
                            const ratio = selectedItem.width / selectedItem.height;
                            updateSelectedItem({
                              width: newW,
                              height: Number((newW / ratio).toFixed(1)),
                            });
                          } else {
                            updateSelectedItem({ width: newW });
                          }
                        }}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Tinggi (mm)
                      </span>
                      <input
                        type="number"
                        min={10}
                        step={1}
                        value={selectedItem.height}
                        onChange={(e) => {
                          const newH = Math.max(10, Number(e.target.value) || 10);
                          if (selectedItem.lockAspect && selectedItem.width > 0) {
                            const ratio = selectedItem.width / selectedItem.height;
                            updateSelectedItem({
                              height: newH,
                              width: Number((newH * ratio).toFixed(1)),
                            });
                          } else {
                            updateSelectedItem({ height: newH });
                          }
                        }}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>
                </div>

                {/* Rotation & Opacity */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Rotasi</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {selectedItem.rotation}°
                        </span>
                        {selectedItem.rotation !== 0 && (
                          <button
                            type="button"
                            onClick={() => updateSelectedItem({ rotation: 0 })}
                            className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      value={selectedItem.rotation}
                      onChange={(e) =>
                        updateSelectedItem({ rotation: Number(e.target.value) }, false)
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Opasitas
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {Math.round(selectedItem.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={selectedItem.opacity}
                      onChange={(e) =>
                        updateSelectedItem({ opacity: Number(e.target.value) }, false)
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>

                {/* Image-Specific Controls */}
                {selectedItem.type === 'image' && (
                  <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setCroppingItemId(selectedItem.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-blue-600/40 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-950/70 text-xs font-semibold transition-colors"
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>
                        {!isFullCrop(selectedItem.crop)
                          ? 'Atur Ulang Crop Bebas'
                          : 'Buka Pengaturan Crop Bebas'}
                      </span>
                    </button>

                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Mode Isi Gambar
                      </span>
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        {(['cover', 'contain'] as const).map((fit) => (
                          <button
                            key={fit}
                            type="button"
                            onClick={() => updateSelectedItem({ fit })}
                            className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                              (selectedItem.fit || 'cover') === fit
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {fit === 'cover' ? 'Penuh (Crop)' : 'Utuh (Contain)'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Sudut Melengkung
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {selectedItem.borderRadiusMm || 0} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={25}
                        step={0.5}
                        value={selectedItem.borderRadiusMm || 0}
                        onChange={(e) =>
                          updateSelectedItem({ borderRadiusMm: Number(e.target.value) }, false)
                        }
                        className="w-full accent-blue-600"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Bingkai (Border)
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {selectedItem.borderWidthMm || 0} mm
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={6}
                          step={0.5}
                          value={selectedItem.borderWidthMm || 0}
                          onChange={(e) =>
                            updateSelectedItem({ borderWidthMm: Number(e.target.value) }, false)
                          }
                          className="flex-1 accent-blue-600"
                        />
                        <input
                          type="color"
                          aria-label="Warna bingkai"
                          value={selectedItem.borderColor || '#0f172a'}
                          onChange={(e) =>
                            updateSelectedItem({ borderColor: e.target.value }, false)
                          }
                          className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                        />
                      </div>
                    </div>

                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Bayangan halus (Drop Shadow)
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedItem.shadow)}
                        onChange={(e) => updateSelectedItem({ shadow: e.target.checked })}
                        className="w-4 h-4 rounded accent-blue-600"
                      />
                    </label>

                    {/* Blending & Solid Background Knockout */}
                    <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                        <Eraser className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Blending & Hapus Background</span>
                      </div>

                      <div className="space-y-1">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          Mode Blending
                        </span>
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          {(
                            [
                              { id: 'normal', label: 'Normal' },
                              { id: 'multiply', label: 'Multiply' },
                              { id: 'darken', label: 'Darken' },
                              { id: 'screen', label: 'Screen' },
                            ] as Array<{ id: ImageBlendMode; label: string }>
                          ).map((bm) => (
                            <button
                              key={bm.id}
                              type="button"
                              onClick={() => updateSelectedItem({ blendMode: bm.id })}
                              className={`py-1 rounded-md text-[11px] font-medium transition-colors ${
                                (selectedItem.blendMode || 'normal') === bm.id
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {bm.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Hapus Latar Solid (Transparan)
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedItem.removeSolidBg)}
                          onChange={(e) =>
                            void handleToggleCollageSolidBg(selectedItem, e.target.checked)
                          }
                          className="w-4 h-4 rounded accent-blue-600"
                        />
                      </label>

                      {selectedItem.removeSolidBg && (
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-600 dark:text-slate-300">
                              Warna Dihapus
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDetectCollageCornerColor(selectedItem)}
                                title="Deteksi warna sudut otomatis"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[10px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                              >
                                <Pipette className="w-3 h-3" />
                                <span>Otomatis</span>
                              </button>
                              {(['#ffffff', '#000000'] as const).map((hex) => (
                                <button
                                  key={hex}
                                  type="button"
                                  onClick={() =>
                                    void applyCollageImageBgEffects(selectedItem, {
                                      removeBgColor: hex,
                                    })
                                  }
                                  className={`w-5 h-5 rounded border ${
                                    (selectedItem.removeBgColor || '#ffffff').toLowerCase() === hex
                                      ? 'ring-2 ring-blue-600'
                                      : 'border-slate-300 dark:border-slate-600'
                                  }`}
                                  style={{ backgroundColor: hex }}
                                  title={hex === '#ffffff' ? 'Putih' : 'Hitam'}
                                />
                              ))}
                              <input
                                type="color"
                                aria-label="Pilih warna background dihapus"
                                value={selectedItem.removeBgColor || '#ffffff'}
                                onChange={(e) =>
                                  void applyCollageImageBgEffects(
                                    selectedItem,
                                    { removeBgColor: e.target.value },
                                    false
                                  )
                                }
                                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-600 dark:text-slate-400">
                                Toleransi Warna
                              </span>
                              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {selectedItem.removeBgTolerance ?? 22}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={2}
                              max={80}
                              step={1}
                              value={selectedItem.removeBgTolerance ?? 22}
                              onChange={(e) =>
                                void applyCollageImageBgEffects(
                                  selectedItem,
                                  { removeBgTolerance: Number(e.target.value) },
                                  false
                                )
                              }
                              className="w-full accent-blue-600"
                            />
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-600 dark:text-slate-400">
                                Haluskan Tepi (Blend)
                              </span>
                              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {selectedItem.removeBgFeather ?? 12}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={35}
                              step={1}
                              value={selectedItem.removeBgFeather ?? 12}
                              onChange={(e) =>
                                void applyCollageImageBgEffects(
                                  selectedItem,
                                  { removeBgFeather: Number(e.target.value) },
                                  false
                                )
                              }
                              className="w-full accent-blue-600"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Text-Specific Controls */}
                {selectedItem.type === 'text' && (
                  <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Isi Teks (atau klik ganda di kanvas)
                      </label>
                      <textarea
                        rows={3}
                        value={selectedItem.text || ''}
                        onChange={(e) => updateSelectedItem({ text: e.target.value }, false)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>

                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Jenis Huruf (Font)
                      </span>
                      <select
                        value={selectedItem.fontFamily || 'sans'}
                        onChange={(e) =>
                          updateSelectedItem({
                            fontFamily: e.target.value as 'sans' | 'serif' | 'mono',
                          })
                        }
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value="sans">Sans (Jakarta / Helvetica)</option>
                        <option value="serif">Serif (Times / Georgia)</option>
                        <option value="mono">Mono (Courier / Kode)</option>
                      </select>
                    </label>

                    <div className="grid grid-cols-3 gap-2 items-end">
                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Ukuran (pt)
                        </span>
                        <input
                          type="number"
                          min={8}
                          max={96}
                          value={selectedItem.fontSizePt || 18}
                          onChange={(e) =>
                            updateSelectedItem({ fontSizePt: Number(e.target.value) || 18 })
                          }
                          className="mt-0.5 w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                        />
                      </label>

                      <label className="block">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Ketebalan
                        </span>
                        <select
                          value={selectedItem.fontWeight || 'bold'}
                          onChange={(e) =>
                            updateSelectedItem({
                              fontWeight: e.target.value as 'normal' | 'semibold' | 'bold',
                            })
                          }
                          className="mt-0.5 w-full px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="normal">Reguler</option>
                          <option value="semibold">SemiBold</option>
                          <option value="bold">Tebal</option>
                        </select>
                      </label>

                      <button
                        type="button"
                        onClick={() => updateSelectedItem({ italic: !selectedItem.italic })}
                        title="Miring (Italic)"
                        className={`h-[30px] px-2 rounded-lg border inline-flex items-center justify-center gap-1 text-xs font-medium transition-colors ${
                          selectedItem.italic
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Italic className="w-3.5 h-3.5" />
                        <span>Miring</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        {(
                          [
                            { id: 'left', icon: AlignLeft },
                            { id: 'center', icon: AlignCenter },
                            { id: 'right', icon: AlignRight },
                          ] as const
                        ).map(({ id, icon: Icon }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => updateSelectedItem({ textAlign: id })}
                            className={`p-1.5 rounded-md ${
                              (selectedItem.textAlign || 'left') === id
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        ))}
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <span>Warna</span>
                        <input
                          type="color"
                          value={selectedItem.textColor || '#0f172a'}
                          onChange={(e) => updateSelectedItem({ textColor: e.target.value }, false)}
                          className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </>
            )
          ) : (
            /* PAGE INSPECTOR */
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="collage-filename"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama File PDF
                </label>
                <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-blue-600">
                  <input
                    id="collage-filename"
                    type="text"
                    value={settings.fileName}
                    onChange={(e) => setSettings((s) => ({ ...s, fileName: e.target.value }))}
                    className="w-full px-3 py-2 text-xs bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  <span className="px-2.5 text-xs font-mono text-slate-400 dark:text-slate-500 border-l border-slate-200 dark:border-slate-700">
                    .pdf
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="collage-paper"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Ukuran Kertas
                </label>
                <select
                  id="collage-paper"
                  value={settings.paperSize}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      paperSize: e.target.value as Exclude<PaperSizeKey, 'fit'>,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="a4">A4 (210 × 297 mm)</option>
                  <option value="f4">F4 / Folio (215 × 330 mm)</option>
                  <option value="letter">Letter (216 × 279 mm)</option>
                  <option value="legal">Legal (216 × 356 mm)</option>
                  <option value="a5">A5 (148 × 210 mm)</option>
                  <option value="a3">A3 (297 × 420 mm)</option>
                  <option value="custom">Ukuran Kustom (mm)</option>
                </select>

                {settings.paperSize === 'custom' && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Lebar (mm)
                      </span>
                      <input
                        type="number"
                        min={50}
                        max={1000}
                        value={settings.customWidthMm}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            customWidthMm: Number(e.target.value) || 210,
                          }))
                        }
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Tinggi (mm)
                      </span>
                      <input
                        type="number"
                        min={50}
                        max={1000}
                        value={settings.customHeightMm}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            customHeightMm: Number(e.target.value) || 297,
                          }))
                        }
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Orientasi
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
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {ori === 'portrait' ? 'Potret' : 'Lanskap'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Margin Tepi
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {settings.marginMm} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={35}
                    value={settings.marginMm}
                    onChange={(e) => setSettings((s) => ({ ...s, marginMm: Number(e.target.value) }))}
                    className="w-full accent-blue-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Jarak Antar Gambar (Preset)
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {settings.gapMm} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={25}
                    value={settings.gapMm}
                    onChange={(e) => setSettings((s) => ({ ...s, gapMm: Number(e.target.value) }))}
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>

              {/* Page Background */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Warna Latar Halaman
                </span>
                <div className="flex items-center gap-1.5">
                  {BG_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Warna latar ${hex}`}
                      onClick={() =>
                        commitPages((prev) =>
                          prev.map((p) =>
                            p.id === activePage.id ? { ...p, backgroundColor: hex } : p
                          )
                        )
                      }
                      className={`w-6 h-6 rounded-md border ${
                        activePage.backgroundColor.toLowerCase() === hex
                          ? 'ring-2 ring-blue-600 ring-offset-2 dark:ring-offset-[#111827] border-slate-300'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Pilih warna latar kustom"
                    value={activePage.backgroundColor}
                    onChange={(e) =>
                      setPages((prev) =>
                        prev.map((p) =>
                          p.id === activePage.id ? { ...p, backgroundColor: e.target.value } : p
                        )
                      )
                    }
                    className="ml-auto w-7 h-7 rounded border-0 bg-transparent cursor-pointer"
                  />
                </div>
              </div>

              {/* Snap Toggle */}
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Kunci ke grid ({settings.gridSizeMm} mm)
                </span>
                <input
                  type="checkbox"
                  checked={settings.snapToGrid}
                  onChange={(e) => setSettings((s) => ({ ...s, snapToGrid: e.target.checked }))}
                  className="w-4 h-4 rounded accent-blue-600"
                />
              </label>

              {/* Quality */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Resolusi Cetak PDF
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
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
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
            id: 'add-layout',
            label: 'Tambah & Tata Letak',
            icon: ImagePlus,
            badge: activePage.items.length,
            content: (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>+ Gambar</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddText}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    <Type className="w-3.5 h-3.5" />
                    <span>+ Teks</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onToggleDrive}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>{driveOpen ? 'Tutup Google Drive' : 'Ambil dari Google Drive'}</span>
                </button>
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                    Tata Letak Cepat
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {COLLAGE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPreset(preset.id)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-left"
                      >
                        <p className="text-xs font-medium truncate">{preset.label}</p>
                        <p className="text-[10px] text-slate-500 truncate">{preset.description}</p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ),
          },
          {
            id: 'layers',
            label: 'Lapisan',
            icon: Layers,
            badge: sortedLayers.length,
            content: (
              <div className="space-y-2">
                {sortedLayers.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-400">
                    Belum ada gambar atau teks di halaman ini.
                  </p>
                ) : (
                  sortedLayers.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => {
                        setSelectedId(item.id);
                        setMobileDockTool('element');
                      }}
                      className={`flex items-center gap-2 p-2 rounded-lg border ${
                        item.id === selectedId
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <span className="text-xs font-medium flex-1 truncate">
                        {item.type === 'text' ? item.text || 'Teks' : item.name}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          shiftZIndex(item.id, 'up');
                        }}
                        className="p-1 text-slate-500"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          shiftZIndex(item.id, 'down');
                        }}
                        className="p-1 text-slate-500"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteItem(item.id);
                        }}
                        className="p-1 text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            ),
          },
          {
            id: 'element',
            label: 'Elemen Terpilih',
            icon: SlidersHorizontal,
            badge: selectedItem ? 'Aktif' : undefined,
            content: !selectedItem ? (
              <p className="py-4 text-center text-xs text-slate-500">
                Ketuk gambar atau teks di kanvas atas untuk mengatur posisi, crop, bingkai, atau rotasi.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">
                    {selectedItem.type === 'text' ? 'Elemen Teks' : selectedItem.name}
                  </span>
                  <div className="flex items-center gap-1">
                    {selectedItem.type === 'image' && (
                      <button
                        type="button"
                        onClick={() => setCroppingItemId(selectedItem.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-[11px] font-semibold text-blue-700 dark:text-blue-300"
                      >
                        <Crop className="w-3 h-3" /> Crop
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => duplicateItem(selectedItem.id)}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(selectedItem.id)}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedItem({
                        x: Number(((pageDims.width - selectedItem.width) / 2).toFixed(1)),
                      })
                    }
                    className="py-1.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                  >
                    Tengah H
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedItem({
                        y: Number(((pageDims.height - selectedItem.height) / 2).toFixed(1)),
                      })
                    }
                    className="py-1.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                  >
                    Tengah V
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedItem({
                        x: settings.marginMm,
                        y: settings.marginMm,
                        width: Number((pageDims.width - settings.marginMm * 2).toFixed(1)),
                        height: Number((pageDims.height - settings.marginMm * 2).toFixed(1)),
                        rotation: 0,
                      })
                    }
                    className="py-1.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                  >
                    Penuh
                  </button>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span>Rotasi ({selectedItem.rotation}°)</span>
                    <button
                      type="button"
                      onClick={() => updateSelectedItem({ rotation: 0 })}
                      className="text-[11px] text-blue-600"
                    >
                      Reset
                    </button>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={selectedItem.rotation}
                    onChange={(e) => updateSelectedItem({ rotation: Number(e.target.value) }, false)}
                    className="w-full accent-blue-600"
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span>Opasitas ({Math.round(selectedItem.opacity * 100)}%)</span>
                  </div>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={selectedItem.opacity}
                    onChange={(e) => updateSelectedItem({ opacity: Number(e.target.value) }, false)}
                    className="w-full accent-blue-600"
                  />
                </div>
                {selectedItem.type === 'text' && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <textarea
                      rows={2}
                      value={selectedItem.text || ''}
                      onChange={(e) => updateSelectedItem({ text: e.target.value }, false)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={8}
                        max={96}
                        value={selectedItem.fontSizePt || 18}
                        onChange={(e) =>
                          updateSelectedItem({ fontSizePt: Number(e.target.value) || 18 })
                        }
                        className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => updateSelectedItem({ italic: !selectedItem.italic })}
                        className={`px-2.5 py-1 rounded border text-xs ${
                          selectedItem.italic
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        Miring
                      </button>
                      <input
                        type="color"
                        value={selectedItem.textColor || '#0f172a'}
                        onChange={(e) => updateSelectedItem({ textColor: e.target.value }, false)}
                        className="w-8 h-7 rounded cursor-pointer"
                      />
                    </div>
                  </div>
                )}
              </div>
            ),
          },
          {
            id: 'page-settings',
            label: 'Halaman & Kertas',
            icon: FileText,
            content: (
              <div className="space-y-3">
                <input
                  type="text"
                  value={settings.fileName}
                  onChange={(e) => setSettings((s) => ({ ...s, fileName: e.target.value }))}
                  placeholder="Nama File PDF"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={settings.paperSize}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        paperSize: e.target.value as Exclude<PaperSizeKey, 'fit'>,
                      }))
                    }
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="a4">A4</option>
                    <option value="f4">F4</option>
                    <option value="letter">Letter</option>
                    <option value="legal">Legal</option>
                    <option value="a5">A5</option>
                    <option value="a3">A3</option>
                  </select>
                  <select
                    value={settings.orientation}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        orientation: e.target.value as 'portrait' | 'landscape',
                      }))
                    }
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="portrait">Potret</option>
                    <option value="landscape">Lanskap</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  {BG_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        commitPages((prev) =>
                          prev.map((p) =>
                            p.id === activePage.id ? { ...p, backgroundColor: hex } : p
                          )
                        )
                      }
                      className={`w-6 h-6 rounded border ${
                        activePage.backgroundColor.toLowerCase() === hex
                          ? 'ring-2 ring-blue-600'
                          : 'border-slate-300'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            ),
          },
        ]}
      />

      {croppingItem && croppingItem.dataUrl && (
        <ImageCropModal
          open={Boolean(croppingItem)}
          imageName={croppingItem.name}
          originalDataUrl={croppingItem.originalDataUrl || croppingItem.dataUrl}
          originalWidth={croppingItem.originalWidth || croppingItem.naturalWidth || 1000}
          originalHeight={croppingItem.originalHeight || croppingItem.naturalHeight || 1000}
          initialCrop={croppingItem.crop}
          onClose={() => setCroppingItemId(null)}
          onApply={handleApplyCropToItem}
        />
      )}
    </div>
  );
}
