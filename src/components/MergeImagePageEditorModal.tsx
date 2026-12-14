import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Check,
  Copy,
  Eraser,
  Grid2X2,
  ImagePlus,
  Italic,
  Layers,
  Magnet,
  Maximize2,
  Pipette,
  RotateCw,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { createId, isImageFile, readImageFiles } from '../utils/imageLoader';
import {
  ImageBlendMode,
  processImageEffectsToDataUrl,
  sampleImageCornerColor,
} from '../utils/pdfEditorEngine';
import {
  autoArrangePlacedImagesGrid,
  createPlacedImagesForPage,
  createPlacedTextForPage,
  mmToPt,
  PlacedPageImage,
  ptToMm,
} from '../utils/pdfMergeSplit';

interface MergeImagePageEditorModalProps {
  open: boolean;
  title: string;
  sourceType: 'pdf-page' | 'image-page';
  baseThumbnailUrl?: string;
  pageWidthPt: number;
  pageHeightPt: number;
  initialImages: PlacedPageImage[];
  onClose: () => void;
  onSave: (images: PlacedPageImage[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const FONT_OPTIONS: Array<{
  id: 'sans' | 'serif' | 'mono';
  label: string;
  stack: string;
}> = [
  { id: 'sans', label: 'Sans (Helvetica)', stack: 'Helvetica, Arial, sans-serif' },
  { id: 'serif', label: 'Serif (Times)', stack: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Mono (Courier)', stack: '"Courier New", Courier, monospace' },
];

const BLEND_MODES: Array<{ id: ImageBlendMode; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'darken', label: 'Darken' },
  { id: 'screen', label: 'Screen' },
];

const TEXT_COLOR_SWATCHES = ['#0f172a', '#1e40af', '#dc2626', '#15803d', '#ffffff'];

function getFontStack(family?: 'sans' | 'serif' | 'mono'): string {
  if (family === 'serif') return 'Georgia, "Times New Roman", serif';
  if (family === 'mono') return '"Courier New", Courier, monospace';
  return 'Helvetica, Arial, sans-serif';
}

export function MergeImagePageEditorModal({
  open,
  title,
  sourceType,
  baseThumbnailUrl,
  pageWidthPt,
  pageHeightPt,
  initialImages,
  onClose,
  onSave,
  onNotify,
}: MergeImagePageEditorModalProps) {
  const [items, setItems] = useState<PlacedPageImage[]>(initialImages);
  const [selectedId, setSelectedId] = useState<string | null>(initialImages[0]?.id ?? null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [showMarginGuide, setShowMarginGuide] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [snapGuides, setSnapGuides] = useState<{ xs: number[]; ys: number[] }>({
    xs: [],
    ys: [],
  });
  const [canvasScale, setCanvasScale] = useState(1);

  const stageWrapRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bgProcessReqRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (open) {
      setItems(initialImages);
      setSelectedId(initialImages[0]?.id ?? null);
      setEditingTextId(null);
      setSnapGuides({ xs: [], ys: [] });
    }
  }, [open, initialImages]);

  // Fit page canvas cleanly inside stage container
  useEffect(() => {
    if (!open) return;
    const updateScale = () => {
      const el = stageWrapRef.current;
      if (!el) return;
      const availW = Math.max(240, el.clientWidth - 48);
      const availH = Math.max(240, el.clientHeight - 48);
      const scale = Math.min(
        availW / Math.max(1, pageWidthPt),
        availH / Math.max(1, pageHeightPt),
        1.6
      );
      setCanvasScale(scale);
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    if (stageWrapRef.current) ro.observe(stageWrapRef.current);
    return () => ro.disconnect();
  }, [open, pageWidthPt, pageHeightPt]);

  const selectedItem = items.find((i) => i.id === selectedId) || null;

  const updateItem = useCallback((id: string, patch: Partial<PlacedPageImage>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  const applyImageBgEffects = useCallback(
    async (baseItem: PlacedPageImage, patch: Partial<PlacedPageImage>) => {
      const merged: PlacedPageImage = { ...baseItem, ...patch };
      updateItem(baseItem.id, patch);

      const nextSeq = (bgProcessReqRef.current.get(baseItem.id) || 0) + 1;
      bgProcessReqRef.current.set(baseItem.id, nextSeq);

      if (!merged.removeSolidBg) {
        updateItem(baseItem.id, { processedDataUrl: undefined });
        return;
      }

      try {
        const processed = await processImageEffectsToDataUrl({
          sourceDataUrl: merged.dataUrl,
          cropShape: 'rect',
          cornerRadiusPct: 0,
          removeSolidBg: true,
          removeBgColor: merged.removeBgColor || '#ffffff',
          removeBgTolerance: merged.removeBgTolerance ?? 22,
          removeBgFeather: merged.removeBgFeather ?? 12,
        });
        if (bgProcessReqRef.current.get(baseItem.id) === nextSeq) {
          updateItem(baseItem.id, { processedDataUrl: processed });
        }
      } catch {
        // Keep original image on failure
      }
    },
    [updateItem]
  );

  const handleToggleRemoveSolidBg = async (item: PlacedPageImage, enabled: boolean) => {
    if (!enabled) {
      await applyImageBgEffects(item, { removeSolidBg: false, processedDataUrl: undefined });
      return;
    }
    let bgColor = item.removeBgColor;
    if (!bgColor) {
      bgColor = await sampleImageCornerColor(item.dataUrl);
    }
    await applyImageBgEffects(item, {
      removeSolidBg: true,
      removeBgColor: bgColor,
      removeBgTolerance: item.removeBgTolerance ?? 22,
      removeBgFeather: item.removeBgFeather ?? 12,
    });
  };

  const handleAutoDetectCornerColor = async (item: PlacedPageImage) => {
    const detected = await sampleImageCornerColor(item.dataUrl);
    await applyImageBgEffects(item, {
      removeSolidBg: true,
      removeBgColor: detected,
    });
    onNotify('info', `Warna latar terdeteksi otomatis: ${detected.toUpperCase()}`);
  };

  const handleAddImages = async (files: File[]) => {
    const valid = files.filter(isImageFile);
    if (valid.length === 0) {
      onNotify('error', 'Harap pilih file gambar (PNG, JPG, WebP, BMP, GIF).');
      return;
    }
    const loaded = await readImageFiles(valid);
    if (loaded.length === 0) return;

    const created = createPlacedImagesForPage(loaded, pageWidthPt, pageHeightPt);
    setItems((prev) => {
      if (prev.length === 0) return created;
      const offsetCreated = created.map((img, idx) => {
        if (created.length === 1) {
          const w = Math.min(img.widthPt, pageWidthPt * 0.48);
          const h = w / (img.naturalWidth / Math.max(1, img.naturalHeight));
          return {
            ...img,
            widthPt: Number(w.toFixed(2)),
            heightPt: Number(h.toFixed(2)),
            xPt: Number(Math.min(pageWidthPt - w - 16, 24 + prev.length * 18).toFixed(2)),
            yPt: Number(Math.min(pageHeightPt - h - 16, 24 + prev.length * 18).toFixed(2)),
          };
        }
        return {
          ...img,
          xPt: Number(Math.min(pageWidthPt - img.widthPt, img.xPt + idx * 12).toFixed(2)),
          yPt: Number(Math.min(pageHeightPt - img.heightPt, img.yPt + idx * 12).toFixed(2)),
        };
      });
      return [...prev, ...offsetCreated];
    });
    setSelectedId(created[0]?.id ?? null);
    setEditingTextId(null);
  };

  const handleAddText = () => {
    const textEl = createPlacedTextForPage(pageWidthPt, pageHeightPt);
    setItems((prev) => {
      const existingTextCount = prev.filter((i) => i.kind === 'text').length;
      const positioned: PlacedPageImage = {
        ...textEl,
        name: `Teks #${existingTextCount + 1}`,
        yPt: Number(
          Math.min(pageHeightPt - textEl.heightPt - 16, textEl.yPt + existingTextCount * 22).toFixed(
            2
          )
        ),
      };
      return [...prev, positioned];
    });
    setSelectedId(textEl.id);
    setEditingTextId(textEl.id);
  };

  const duplicateSelected = (id: string) => {
    const idx = items.findIndex((i) => i.id === id);
    if (idx === -1) return;
    const src = items[idx];
    const clone: PlacedPageImage = {
      ...src,
      id: createId(src.kind === 'text' ? 'ptxt' : 'pimg'),
      name: `${src.name} (Salinan)`,
      xPt: Number(Math.min(pageWidthPt - src.widthPt, src.xPt + 18).toFixed(2)),
      yPt: Number(Math.min(pageHeightPt - src.heightPt, src.yPt + 18).toFixed(2)),
    };
    setItems((prev) => [...prev, clone]);
    setSelectedId(clone.id);
    setEditingTextId(null);
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    const idx = items.findIndex((i) => i.id === id);
    const target = idx + dir;
    if (idx === -1 || target < 0 || target >= items.length) return;
    setItems((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const remaining = prev.filter((i) => i.id !== id);
      if (selectedId === id) {
        setSelectedId(remaining[remaining.length - 1]?.id ?? null);
      }
      if (editingTextId === id) {
        setEditingTextId(null);
      }
      return remaining;
    });
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        if (e.key === 'Escape' && editingTextId) {
          setEditingTextId(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (editingTextId) setEditingTextId(null);
        else onClose();
        return;
      }
      if (!selectedId) return;
      const cur = items.find((i) => i.id === selectedId);
      if (!cur) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeItem(selectedId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelected(selectedId);
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 12 : 2;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        updateItem(selectedId, {
          xPt: Number((cur.xPt + dx).toFixed(2)),
          yPt: Number((cur.yPt + dy).toFixed(2)),
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const buildSnapTargets = (excludeId: string) => {
    const marginPt = Math.min(pageWidthPt, pageHeightPt) * 0.06;
    const xTargets: number[] = [0, marginPt, pageWidthPt / 2, pageWidthPt - marginPt, pageWidthPt];
    const yTargets: number[] = [0, marginPt, pageHeightPt / 2, pageHeightPt - marginPt, pageHeightPt];

    for (const other of items) {
      if (other.id === excludeId) continue;
      xTargets.push(other.xPt, other.xPt + other.widthPt / 2, other.xPt + other.widthPt);
      yTargets.push(other.yPt, other.yPt + other.heightPt / 2, other.yPt + other.heightPt);
    }

    return { xTargets, yTargets };
  };

  const startDragMove = (e: React.PointerEvent, item: PlacedPageImage) => {
    if (editingTextId === item.id) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(item.id);
    if (editingTextId && editingTextId !== item.id) setEditingTextId(null);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = item.xPt;
    const startY = item.yPt;
    const { xTargets, yTargets } = buildSnapTargets(item.id);
    const snapTolPt = 5 / Math.max(0.25, canvasScale);

    const onMove = (me: PointerEvent) => {
      const dxPt = (me.clientX - startClientX) / Math.max(0.1, canvasScale);
      const dyPt = (me.clientY - startClientY) / Math.max(0.1, canvasScale);
      let nextX = startX + dxPt;
      let nextY = startY + dyPt;
      const guidesX: number[] = [];
      const guidesY: number[] = [];

      if (snapEnabled && !me.altKey) {
        // Check left, center, right edges against xTargets
        let bestDx = Infinity;
        let bestSnapX = nextX;
        let matchedTargetX: number | null = null;
        const xAnchors = [
          { offset: 0 },
          { offset: item.widthPt / 2 },
          { offset: item.widthPt },
        ];
        for (const t of xTargets) {
          for (const a of xAnchors) {
            const diff = t - (nextX + a.offset);
            if (Math.abs(diff) < snapTolPt && Math.abs(diff) < Math.abs(bestDx)) {
              bestDx = diff;
              bestSnapX = t - a.offset;
              matchedTargetX = t;
            }
          }
        }
        if (matchedTargetX !== null) {
          nextX = bestSnapX;
          for (const a of xAnchors) {
            for (const t of xTargets) {
              if (Math.abs(nextX + a.offset - t) < 0.35) guidesX.push(t);
            }
          }
        }

        // Check top, center, bottom edges against yTargets
        let bestDy = Infinity;
        let bestSnapY = nextY;
        let matchedTargetY: number | null = null;
        const yAnchors = [
          { offset: 0 },
          { offset: item.heightPt / 2 },
          { offset: item.heightPt },
        ];
        for (const t of yTargets) {
          for (const a of yAnchors) {
            const diff = t - (nextY + a.offset);
            if (Math.abs(diff) < snapTolPt && Math.abs(diff) < Math.abs(bestDy)) {
              bestDy = diff;
              bestSnapY = t - a.offset;
              matchedTargetY = t;
            }
          }
        }
        if (matchedTargetY !== null) {
          nextY = bestSnapY;
          for (const a of yAnchors) {
            for (const t of yTargets) {
              if (Math.abs(nextY + a.offset - t) < 0.35) guidesY.push(t);
            }
          }
        }
      }

      setSnapGuides({
        xs: Array.from(new Set(guidesX.map((v) => Number(v.toFixed(1))))),
        ys: Array.from(new Set(guidesY.map((v) => Number(v.toFixed(1))))),
      });

      updateItem(item.id, {
        xPt: Number(nextX.toFixed(2)),
        yPt: Number(nextY.toFixed(2)),
      });
    };

    const onUp = () => {
      setSnapGuides({ xs: [], ys: [] });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResize = (
    e: React.PointerEvent,
    item: PlacedPageImage,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(item.id);
    setEditingTextId(null);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = item.xPt;
    const startY = item.yPt;
    const startW = item.widthPt;
    const startH = item.heightPt;
    const aspect = startW / Math.max(1, startH);
    const { xTargets, yTargets } = buildSnapTargets(item.id);
    const snapTolPt = 5 / Math.max(0.25, canvasScale);
    const isText = item.kind === 'text';

    const onMove = (me: PointerEvent) => {
      const dx = (me.clientX - startClientX) / Math.max(0.1, canvasScale);
      const dy = (me.clientY - startClientY) / Math.max(0.1, canvasScale);
      const minSize = 16;

      let nextX = startX;
      let nextY = startY;
      let nextW = startW;
      let nextH = startH;

      if (handle.includes('e')) {
        nextW = Math.max(minSize, startW + dx);
      } else if (handle.includes('w')) {
        const candidateW = Math.max(minSize, startW - dx);
        nextX = startX + (startW - candidateW);
        nextW = candidateW;
      }

      if (handle.includes('s')) {
        nextH = Math.max(minSize, startH + dy);
      } else if (handle.includes('n')) {
        const candidateH = Math.max(minSize, startH - dy);
        nextY = startY + (startH - candidateH);
        nextH = candidateH;
      }

      const guidesX: number[] = [];
      const guidesY: number[] = [];

      if (snapEnabled && !me.altKey) {
        if (handle.includes('e')) {
          const right = nextX + nextW;
          for (const t of xTargets) {
            if (Math.abs(right - t) < snapTolPt && t - nextX >= minSize) {
              nextW = t - nextX;
              guidesX.push(t);
              break;
            }
          }
        } else if (handle.includes('w')) {
          for (const t of xTargets) {
            if (Math.abs(nextX - t) < snapTolPt && startX + startW - t >= minSize) {
              nextW = startX + startW - t;
              nextX = t;
              guidesX.push(t);
              break;
            }
          }
        }

        if (handle.includes('s')) {
          const bottom = nextY + nextH;
          for (const t of yTargets) {
            if (Math.abs(bottom - t) < snapTolPt && t - nextY >= minSize) {
              nextH = t - nextY;
              guidesY.push(t);
              break;
            }
          }
        } else if (handle.includes('n')) {
          for (const t of yTargets) {
            if (Math.abs(nextY - t) < snapTolPt && startY + startH - t >= minSize) {
              nextH = startY + startH - t;
              nextY = t;
              guidesY.push(t);
              break;
            }
          }
        }
      }

      // Preserve aspect ratio on corner drag for images (unless holding Shift)
      const isCorner = handle.length === 2;
      if (!isText && isCorner && !me.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          const lockedH = Math.max(minSize, nextW / aspect);
          if (handle.includes('n')) {
            nextY = startY + (startH - lockedH);
          }
          nextH = lockedH;
        } else {
          const lockedW = Math.max(minSize, nextH * aspect);
          if (handle.includes('w')) {
            nextX = startX + (startW - lockedW);
          }
          nextW = lockedW;
        }
      }

      setSnapGuides({
        xs: Array.from(new Set(guidesX.map((v) => Number(v.toFixed(1))))),
        ys: Array.from(new Set(guidesY.map((v) => Number(v.toFixed(1))))),
      });

      updateItem(item.id, {
        xPt: Number(nextX.toFixed(2)),
        yPt: Number(nextY.toFixed(2)),
        widthPt: Number(nextW.toFixed(2)),
        heightPt: Number(nextH.toFixed(2)),
      });
    };

    const onUp = () => {
      setSnapGuides({ xs: [], ys: [] });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!open) return null;

  const canvasW = Math.round(pageWidthPt * canvasScale);
  const canvasH = Math.round(pageHeightPt * canvasScale);
  const marginPx = Math.round(Math.min(pageWidthPt, pageHeightPt) * 0.06 * canvasScale);
  const imageCount = items.filter((i) => i.kind !== 'text').length;
  const textCount = items.filter((i) => i.kind === 'text').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1320px] h-[92vh] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) {
              void handleAddImages(files);
              e.target.value = '';
            }
          }}
        />

        {/* Modal Top Bar */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              Editor Halaman & Tata Letak — {title}
            </h2>
            <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Ukuran: {ptToMm(pageWidthPt).toFixed(1)} × {ptToMm(pageHeightPt).toFixed(1)} mm ·{' '}
              {imageCount} gambar{textCount > 0 ? ` · ${textCount} teks` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSnapEnabled((v) => !v)}
              title="Aktifkan/nonaktifkan Stik (tempel otomatis ke tepi, tengah & elemen lain; tahan Alt saat menyeret untuk menonaktifkan sementara)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                snapEnabled
                  ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>Stik {snapEnabled ? 'Aktif' : 'Mati'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMarginGuide((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                showMarginGuide
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              Margin
            </button>
            <button
              type="button"
              onClick={handleAddText}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap"
            >
              <Type className="w-3.5 h-3.5" />
              <span>+ Tambah Teks</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>+ Tambah Gambar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup editor"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: Canvas + Inspector */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          {/* Interactive Page Canvas */}
          <div
            ref={stageWrapRef}
            onClick={() => {
              setSelectedId(null);
              setEditingTextId(null);
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setIsDraggingFile(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setIsDraggingFile(false);
            }}
            onDrop={async (e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDraggingFile(false);
              const files = Array.from(e.dataTransfer.files || []);
              if (files.length > 0) await handleAddImages(files);
            }}
            className="flex-1 relative canvas-desk-bg overflow-auto flex items-center justify-center p-6 select-none min-h-0"
          >
            {isDraggingFile && (
              <div className="absolute inset-4 z-30 border-2 border-dashed border-blue-600 bg-blue-600/10 rounded-xl flex items-center justify-center pointer-events-none">
                <div className="bg-white dark:bg-slate-900 px-5 py-3 rounded-lg border border-slate-200 dark:border-slate-700 shadow-lg text-center">
                  <Upload className="w-5 h-5 text-blue-600 mx-auto mb-1" />
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Lepaskan gambar untuk ditambahkan ke halaman ini
                  </p>
                </div>
              </div>
            )}

            <div
              onClick={(e) => e.stopPropagation()}
              className="relative bg-white paper-shadow overflow-hidden shrink-0"
              style={{ width: canvasW, height: canvasH }}
            >
              {/* Base PDF thumbnail if editing a PDF page */}
              {sourceType === 'pdf-page' && baseThumbnailUrl && (
                <img
                  src={baseThumbnailUrl}
                  alt="Latar halaman PDF"
                  draggable={false}
                  className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                />
              )}

              {/* Margin Guide */}
              {showMarginGuide && (
                <div
                  className="absolute border border-dashed border-blue-400/45 pointer-events-none"
                  style={{
                    left: marginPx,
                    right: marginPx,
                    top: marginPx,
                    bottom: marginPx,
                  }}
                />
              )}

              {/* Magnetic Snap Laser Guides */}
              {snapGuides.xs.map((xPt, i) => (
                <div
                  key={`sx-${i}-${xPt}`}
                  className="absolute top-0 bottom-0 w-px bg-violet-500/90 pointer-events-none z-30"
                  style={{ left: `${xPt * canvasScale}px` }}
                />
              ))}
              {snapGuides.ys.map((yPt, i) => (
                <div
                  key={`sy-${i}-${yPt}`}
                  className="absolute left-0 right-0 h-px bg-violet-500/90 pointer-events-none z-30"
                  style={{ top: `${yPt * canvasScale}px` }}
                />
              ))}

              {items.length === 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-slate-400">
                  <Layers className="w-8 h-8 mb-2 opacity-60" />
                  <p className="text-xs font-medium text-slate-500">
                    Belum ada gambar atau teks di halaman ini
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium"
                    >
                      Tambah Gambar
                    </button>
                    <button
                      type="button"
                      onClick={handleAddText}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium"
                    >
                      Tambah Teks
                    </button>
                  </div>
                </div>
              )}

              {/* Placed Interactive Items (Images & Text) */}
              {items.map((item) => {
                const isSelected = item.id === selectedId;
                const isEditing = item.id === editingTextId;
                const isText = item.kind === 'text';
                const left = item.xPt * canvasScale;
                const top = item.yPt * canvasScale;
                const width = item.widthPt * canvasScale;
                const height = item.heightPt * canvasScale;

                return (
                  <div
                    key={item.id}
                    onPointerDown={(e) => startDragMove(e, item)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(item.id);
                    }}
                    onDoubleClick={(e) => {
                      if (isText) {
                        e.stopPropagation();
                        setSelectedId(item.id);
                        setEditingTextId(item.id);
                      }
                    }}
                    title={isText ? 'Seret untuk pindah · Klik ganda untuk edit teks langsung' : undefined}
                    className={`absolute ${isEditing ? 'cursor-text' : 'cursor-move'} group ${
                      isSelected ? 'z-20' : 'hover:outline hover:outline-1 hover:outline-blue-400'
                    }`}
                    style={{
                      left,
                      top,
                      width,
                      height,
                      transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
                      transformOrigin: 'center center',
                    }}
                  >
                    {isText ? (
                      <div
                        className="w-full h-full overflow-hidden"
                        style={{
                          opacity: item.opacity,
                          backgroundColor: item.hasBgCover
                            ? item.bgColor || '#ffffff'
                            : 'transparent',
                          padding: `${2 * canvasScale}px`,
                        }}
                      >
                        {isEditing ? (
                          <textarea
                            autoFocus
                            value={item.text || ''}
                            onChange={(e) =>
                              updateItem(item.id, {
                                text: e.target.value,
                                name: e.target.value.trim().slice(0, 24) || 'Teks',
                              })
                            }
                            onBlur={() => setEditingTextId(null)}
                            onPointerDown={(e) => e.stopPropagation()}
                            className="w-full h-full resize-none bg-transparent outline-none"
                            style={{
                              fontFamily: getFontStack(item.fontFamily),
                              fontSize: `${Math.max(8, (item.fontSizePt || 18) * canvasScale)}px`,
                              fontWeight: item.bold ? 700 : 400,
                              fontStyle: item.italic ? 'italic' : 'normal',
                              color: item.textColor || '#0f172a',
                              textAlign: item.textAlign || 'center',
                              lineHeight: 1.25,
                            }}
                          />
                        ) : (
                          <div
                            className="w-full h-full whitespace-pre-wrap break-words pointer-events-none select-none"
                            style={{
                              fontFamily: getFontStack(item.fontFamily),
                              fontSize: `${Math.max(8, (item.fontSizePt || 18) * canvasScale)}px`,
                              fontWeight: item.bold ? 700 : 400,
                              fontStyle: item.italic ? 'italic' : 'normal',
                              color: item.textColor || '#0f172a',
                              textAlign: item.textAlign || 'center',
                              lineHeight: 1.25,
                            }}
                          >
                            {item.text || 'Teks'}
                          </div>
                        )}
                      </div>
                    ) : (
                      <img
                        src={item.processedDataUrl || item.dataUrl}
                        alt={item.name}
                        draggable={false}
                        className="w-full h-full object-fill pointer-events-none select-none"
                        style={{
                          opacity: item.opacity,
                          mixBlendMode: item.blendMode || 'normal',
                        }}
                      />
                    )}

                    {isSelected && (
                      <>
                        <div className="absolute inset-0 border-2 border-blue-600 pointer-events-none" />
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
                            onPointerDown={(e) => startResize(e, item, h)}
                            className={`absolute w-2.5 h-2.5 rounded-xs bg-white border-2 border-blue-600 shadow-xs ${cls}`}
                          />
                        ))}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Inspector */}
          <aside className="w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col max-h-[45vh] lg:max-h-none min-h-0">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
              {/* Quick Page Layout Actions */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tata Letak Cepat
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={imageCount === 0}
                    onClick={() =>
                      setItems((prev) =>
                        autoArrangePlacedImagesGrid(prev, pageWidthPt, pageHeightPt)
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <Grid2X2 className="w-3.5 h-3.5" />
                    <span>Susun Grid</span>
                  </button>
                  <button
                    type="button"
                    disabled={!selectedItem}
                    onClick={() => {
                      if (!selectedItem) return;
                      updateItem(selectedItem.id, {
                        xPt: Number(((pageWidthPt - selectedItem.widthPt) / 2).toFixed(2)),
                        yPt: Number(((pageHeightPt - selectedItem.heightPt) / 2).toFixed(2)),
                      });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <AlignCenter className="w-3.5 h-3.5" />
                    <span>Pusatkan</span>
                  </button>
                  {selectedItem && selectedItem.kind !== 'text' && (
                    <button
                      type="button"
                      onClick={() => {
                        const margin = Math.min(pageWidthPt, pageHeightPt) * 0.06;
                        const availW = Math.max(40, pageWidthPt - margin * 2);
                        const availH = Math.max(40, pageHeightPt - margin * 2);
                        const aspect =
                          selectedItem.naturalWidth / Math.max(1, selectedItem.naturalHeight);
                        let w = availW;
                        let h = w / aspect;
                        if (h > availH) {
                          h = availH;
                          w = h * aspect;
                        }
                        updateItem(selectedItem.id, {
                          xPt: Number(((pageWidthPt - w) / 2).toFixed(2)),
                          yPt: Number(((pageHeightPt - h) / 2).toFixed(2)),
                          widthPt: Number(w.toFixed(2)),
                          heightPt: Number(h.toFixed(2)),
                        });
                      }}
                      className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Sesuaikan Gambar ke Margin</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Layers List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Elemen Halaman ({items.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddText}
                      className="text-violet-600 dark:text-violet-400 hover:underline font-medium"
                    >
                      + Teks
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      + Gambar
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {items.map((it, idx) => {
                    const active = it.id === selectedId;
                    const isText = it.kind === 'text';
                    return (
                      <div
                        key={it.id}
                        onClick={() => setSelectedId(it.id)}
                        className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        {isText ? (
                          <div className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                            <Type className="w-4 h-4" />
                          </div>
                        ) : (
                          <img
                            src={it.processedDataUrl || it.dataUrl}
                            alt={it.name}
                            className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 bg-white shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">
                            {isText ? it.text || 'Teks Kosong' : it.name}
                          </p>
                          <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {ptToMm(it.widthPt).toFixed(0)} × {ptToMm(it.heightPt).toFixed(0)} mm
                            {!isText && it.blendMode && it.blendMode !== 'normal'
                              ? ` · ${it.blendMode}`
                              : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveLayer(it.id, 1);
                            }}
                            disabled={idx === items.length - 1}
                            title="Maju ke depan"
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveLayer(it.id, -1);
                            }}
                            disabled={idx === 0}
                            title="Mundur ke belakang"
                            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateSelected(it.id);
                            }}
                            title="Duplikat"
                            className="p-1 text-slate-400 hover:text-blue-600"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeItem(it.id);
                            }}
                            title="Hapus"
                            className="p-1 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* SELECTED TEXT CONTROLS */}
              {selectedItem && selectedItem.kind === 'text' && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Pengaturan Teks & Font
                  </span>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Isi Teks (atau klik ganda teks di kanvas)
                    </label>
                    <textarea
                      rows={3}
                      value={selectedItem.text || ''}
                      onChange={(e) =>
                        updateItem(selectedItem.id, {
                          text: e.target.value,
                          name: e.target.value.trim().slice(0, 24) || 'Teks',
                        })
                      }
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block col-span-2">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Jenis Huruf (Font)
                      </span>
                      <select
                        value={selectedItem.fontFamily || 'sans'}
                        onChange={(e) =>
                          updateItem(selectedItem.id, {
                            fontFamily: e.target.value as 'sans' | 'serif' | 'mono',
                          })
                        }
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                      >
                        {FONT_OPTIONS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Ukuran (pt)
                      </span>
                      <input
                        type="number"
                        min={6}
                        max={120}
                        value={selectedItem.fontSizePt || 18}
                        onChange={(e) =>
                          updateItem(selectedItem.id, {
                            fontSizePt: Math.max(6, Math.min(120, Number(e.target.value) || 18)),
                          })
                        }
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </label>

                    <div>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                        Gaya Teks
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateItem(selectedItem.id, { bold: !selectedItem.bold })
                          }
                          title="Tebal (Bold)"
                          className={`py-1.5 rounded-lg border flex items-center justify-center transition-colors ${
                            selectedItem.bold
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Bold className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateItem(selectedItem.id, { italic: !selectedItem.italic })
                          }
                          title="Miring (Italic)"
                          className={`py-1.5 rounded-lg border flex items-center justify-center transition-colors ${
                            selectedItem.italic
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <Italic className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Alignment + Text Color */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-0.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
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
                          onClick={() => updateItem(selectedItem.id, { textAlign: id })}
                          className={`p-1.5 rounded-md ${
                            (selectedItem.textAlign || 'center') === id
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1">
                      {TEXT_COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => updateItem(selectedItem.id, { textColor: hex })}
                          className={`w-5 h-5 rounded-full border ${
                            (selectedItem.textColor || '#0f172a').toLowerCase() === hex
                              ? 'ring-2 ring-blue-600 ring-offset-1 dark:ring-offset-[#111827]'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                          style={{ backgroundColor: hex }}
                          title={`Warna ${hex}`}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label="Warna teks"
                        value={selectedItem.textColor || '#0f172a'}
                        onChange={(e) => updateItem(selectedItem.id, { textColor: e.target.value })}
                        className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Optional Box Background */}
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedItem.hasBgCover)}
                        onChange={(e) =>
                          updateItem(selectedItem.id, { hasBgCover: e.target.checked })
                        }
                        className="w-4 h-4 rounded accent-blue-600"
                      />
                      <span>Latar Kotak Teks</span>
                    </label>
                    {selectedItem.hasBgCover && (
                      <input
                        type="color"
                        aria-label="Warna latar kotak teks"
                        value={selectedItem.bgColor || '#ffffff'}
                        onChange={(e) => updateItem(selectedItem.id, { bgColor: e.target.value })}
                        className="w-7 h-7 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* SELECTED IMAGE BLENDING & BACKGROUND REMOVAL */}
              {selectedItem && selectedItem.kind !== 'text' && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Eraser className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Blending & Hapus Background</span>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Mode Blending
                    </span>
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      {BLEND_MODES.map((bm) => (
                        <button
                          key={bm.id}
                          type="button"
                          onClick={() => updateItem(selectedItem.id, { blendMode: bm.id })}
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
                        void handleToggleRemoveSolidBg(selectedItem, e.target.checked)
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
                            onClick={() => void handleAutoDetectCornerColor(selectedItem)}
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
                                void applyImageBgEffects(selectedItem, { removeBgColor: hex })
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
                              void applyImageBgEffects(selectedItem, {
                                removeBgColor: e.target.value,
                              })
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
                            void applyImageBgEffects(selectedItem, {
                              removeBgTolerance: Number(e.target.value),
                            })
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
                            void applyImageBgEffects(selectedItem, {
                              removeBgFeather: Number(e.target.value),
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Selected Item Geometry Controls */}
              {selectedItem && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Posisi & Ukuran (mm)
                  </span>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                        Posisi X (mm)
                      </label>
                      <input
                        type="number"
                        step={1}
                        value={Number(ptToMm(selectedItem.xPt).toFixed(1))}
                        onChange={(e) =>
                          updateItem(selectedItem.id, {
                            xPt: Number(mmToPt(Number(e.target.value) || 0).toFixed(2)),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                        Posisi Y (mm)
                      </label>
                      <input
                        type="number"
                        step={1}
                        value={Number(ptToMm(selectedItem.yPt).toFixed(1))}
                        onChange={(e) =>
                          updateItem(selectedItem.id, {
                            yPt: Number(mmToPt(Number(e.target.value) || 0).toFixed(2)),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                        Lebar (mm)
                      </label>
                      <input
                        type="number"
                        min={5}
                        step={1}
                        value={Number(ptToMm(selectedItem.widthPt).toFixed(1))}
                        onChange={(e) => {
                          const newW = Math.max(10, mmToPt(Number(e.target.value) || 5));
                          if (selectedItem.kind === 'text') {
                            updateItem(selectedItem.id, { widthPt: Number(newW.toFixed(2)) });
                          } else {
                            const aspect =
                              selectedItem.naturalWidth / Math.max(1, selectedItem.naturalHeight);
                            updateItem(selectedItem.id, {
                              widthPt: Number(newW.toFixed(2)),
                              heightPt: Number((newW / aspect).toFixed(2)),
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                        Tinggi (mm)
                      </label>
                      <input
                        type="number"
                        min={5}
                        step={1}
                        value={Number(ptToMm(selectedItem.heightPt).toFixed(1))}
                        onChange={(e) => {
                          const newH = Math.max(10, mmToPt(Number(e.target.value) || 5));
                          if (selectedItem.kind === 'text') {
                            updateItem(selectedItem.id, { heightPt: Number(newH.toFixed(2)) });
                          } else {
                            const aspect =
                              selectedItem.naturalWidth / Math.max(1, selectedItem.naturalHeight);
                            updateItem(selectedItem.id, {
                              heightPt: Number(newH.toFixed(2)),
                              widthPt: Number((newH * aspect).toFixed(2)),
                            });
                          }
                        }}
                        className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {/* Rotation */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Putar</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {selectedItem.rotation}°
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateItem(selectedItem.id, {
                              rotation: (selectedItem.rotation + 90) % 360,
                            })
                          }
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Putar +90°"
                        >
                          <RotateCw className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={359}
                      step={1}
                      value={selectedItem.rotation}
                      onChange={(e) =>
                        updateItem(selectedItem.id, { rotation: Number(e.target.value) })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  {/* Opacity */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Opasitas</span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {Math.round(selectedItem.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={selectedItem.opacity}
                      onChange={(e) =>
                        updateItem(selectedItem.id, { opacity: Number(e.target.value) })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
                Tips: Aktifkan <strong>Stik</strong> agar objek menempel rapi ke garis tengah & objek lain (tahan <strong>Alt</strong> untuk bebas sementara). Klik ganda teks di kanvas untuk edit langsung.
              </p>
            </div>

            {/* Modal Footer */}
            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-slate-50/70 dark:bg-slate-900/40 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => onSave(items)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Simpan Tata Letak</span>
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
