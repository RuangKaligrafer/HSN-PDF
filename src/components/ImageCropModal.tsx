import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Crop, Loader2, RotateCcw, X } from 'lucide-react';
import { CropRect } from '../types/pdf';
import { FULL_CROP, renderCroppedDataUrl } from '../utils/cropImage';

interface ImageCropModalProps {
  open: boolean;
  imageName: string;
  originalDataUrl: string;
  originalWidth: number;
  originalHeight: number;
  initialCrop?: CropRect;
  mimeType?: string;
  onClose: () => void;
  onApply: (result: { dataUrl: string; width: number; height: number; crop: CropRect }) => void;
}

type CropHandle = 'move' | 'draw' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface AspectPreset {
  id: string;
  label: string;
  ratio: number | null; // width / height in pixels, null = freeform
}

const ASPECT_PRESETS: AspectPreset[] = [
  { id: 'free', label: 'Bebas', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: 'a4', label: 'A4', ratio: 210 / 297 },
  { id: 'ktp', label: 'KTP', ratio: 85.6 / 54 },
];

const MIN_NORM = 0.03;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function ImageCropModal({
  open,
  imageName,
  originalDataUrl,
  originalWidth,
  originalHeight,
  initialCrop,
  mimeType = 'image/png',
  onClose,
  onApply,
}: ImageCropModalProps) {
  const [crop, setCrop] = useState<CropRect>(initialCrop || FULL_CROP);
  const [aspectId, setAspectId] = useState<string>('free');
  const [applying, setApplying] = useState(false);

  // Real measured natural dimensions of the loaded image
  const [natSize, setNatSize] = useState<{ w: number; h: number }>({
    w: Math.max(1, originalWidth),
    h: Math.max(1, originalHeight),
  });

  // Measured viewport size so the image stage has 1:1 exact pixel bounds with breathing room for handles
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 680, h: 420 });

  // Draft string values for numeric inputs so typing never fights the user
  const [draftPx, setDraftPx] = useState<{ x: string; y: string; w: string; h: string }>({
    x: '0',
    y: '0',
    w: String(Math.max(1, originalWidth)),
    h: String(Math.max(1, originalHeight)),
  });
  const [editingField, setEditingField] = useState<'x' | 'y' | 'w' | 'h' | null>(null);

  // Keep latest callbacks in refs so pointer listeners never tear down mid-drag
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const activeRatio = useMemo(
    () => ASPECT_PRESETS.find((p) => p.id === aspectId)?.ratio ?? null,
    [aspectId]
  );
  const activeRatioRef = useRef<number | null>(activeRatio);
  activeRatioRef.current = activeRatio;

  const imageAspect = Math.max(0.05, natSize.w / Math.max(1, natSize.h));
  const imageAspectRef = useRef<number>(imageAspect);
  imageAspectRef.current = imageAspect;

  const dragRef = useRef<{
    handle: CropHandle;
    startClientX: number;
    startClientY: number;
    startNormX: number;
    startNormY: number;
    startCrop: CropRect;
    stageLeft: number;
    stageTop: number;
    stageW: number;
    stageH: number;
  } | null>(null);

  // Only reset crop state when the modal actually opens or switches to a different image
  const prevOpenKeyRef = useRef<string>('');
  useEffect(() => {
    if (!open) {
      prevOpenKeyRef.current = '';
      return;
    }
    const key = `${originalDataUrl.slice(0, 80)}::${originalWidth}x${originalHeight}`;
    if (prevOpenKeyRef.current !== key) {
      prevOpenKeyRef.current = key;
      setCrop(initialCrop ? { ...initialCrop } : { ...FULL_CROP });
      setAspectId('free');
      setNatSize({
        w: Math.max(1, originalWidth),
        h: Math.max(1, originalHeight),
      });
    }
  }, [open, originalDataUrl, originalWidth, originalHeight, initialCrop]);

  // Observe available stage viewport container dimensions
  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ w: rect.width, h: rect.height });
      }
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);

  // Compute exact displayed image box (leaving 28px margin on each side so handles are never clipped)
  const displayBox = useMemo(() => {
    const pad = 56;
    const availW = Math.max(160, viewportSize.w - pad);
    const availH = Math.max(160, viewportSize.h - pad);
    const ratio = natSize.w / Math.max(1, natSize.h);

    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }
    return {
      width: Math.max(80, Math.round(w)),
      height: Math.max(80, Math.round(h)),
    };
  }, [viewportSize.w, viewportSize.h, natSize.w, natSize.h]);

  // Sync pixel draft inputs whenever crop changes (unless user is actively typing in that field)
  const pxX = Math.round(crop.x * natSize.w);
  const pxY = Math.round(crop.y * natSize.h);
  const pxW = Math.max(1, Math.round(crop.width * natSize.w));
  const pxH = Math.max(1, Math.round(crop.height * natSize.h));

  useEffect(() => {
    setDraftPx((prev) => ({
      x: editingField === 'x' ? prev.x : String(pxX),
      y: editingField === 'y' ? prev.y : String(pxY),
      w: editingField === 'w' ? prev.w : String(pxW),
      h: editingField === 'h' ? prev.h : String(pxH),
    }));
  }, [pxX, pxY, pxW, pxH, editingField]);

  const applyAspectPreset = (preset: AspectPreset) => {
    setAspectId(preset.id);
    if (!preset.ratio) return;

    const normRatio = preset.ratio / imageAspect;
    // Fit largest centered rect matching target ratio inside [0..1] around current center
    let w = crop.width;
    let h = w / normRatio;

    if (h > 1) {
      h = 1;
      w = h * normRatio;
    }
    if (w > 1) {
      w = 1;
      h = w / normRatio;
    }
    if (w < MIN_NORM) {
      w = MIN_NORM;
      h = Math.min(1, w / normRatio);
    }
    if (h < MIN_NORM) {
      h = MIN_NORM;
      w = Math.min(1, h * normRatio);
    }

    const cx = crop.x + crop.width / 2;
    const cy = crop.y + crop.height / 2;
    const nx = clamp(cx - w / 2, 0, 1 - w);
    const ny = clamp(cy - h / 2, 0, 1 - h);

    setCrop({ x: nx, y: ny, width: w, height: h });
  };

  const startDrag = useCallback(
    (e: React.PointerEvent, handle: CropHandle) => {
      e.preventDefault();
      e.stopPropagation();

      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      // Capture pointer so fast drags outside modal never stall
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }

      const startNormX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const startNormY = clamp((e.clientY - rect.top) / rect.height, 0, 1);

      dragRef.current = {
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startNormX,
        startNormY,
        startCrop: { ...crop },
        stageLeft: rect.left,
        stageTop: rect.top,
        stageW: rect.width,
        stageH: rect.height,
      };
    },
    [crop]
  );

  useEffect(() => {
    if (!open) return;

    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;

      const curNormX = clamp((e.clientX - d.stageLeft) / d.stageW, 0, 1);
      const curNormY = clamp((e.clientY - d.stageTop) / d.stageH, 0, 1);
      const dx = (e.clientX - d.startClientX) / d.stageW;
      const dy = (e.clientY - d.startClientY) / d.stageH;
      const sc = d.startCrop;
      const ratio = activeRatioRef.current;
      const imgAsp = imageAspectRef.current;

      // 1. Move existing crop box
      if (d.handle === 'move') {
        const nx = clamp(sc.x + dx, 0, 1 - sc.width);
        const ny = clamp(sc.y + dy, 0, 1 - sc.height);
        setCrop({ x: nx, y: ny, width: sc.width, height: sc.height });
        return;
      }

      // 2. Click-drag anywhere on image background to draw a fresh crop rectangle
      if (d.handle === 'draw') {
        let x1 = d.startNormX;
        let y1 = d.startNormY;
        let x2 = curNormX;
        let y2 = curNormY;

        if (ratio) {
          const normRatio = ratio / imgAsp;
          const signX = x2 >= x1 ? 1 : -1;
          const signY = y2 >= y1 ? 1 : -1;
          let w = Math.abs(x2 - x1);
          let h = w / normRatio;
          const maxH = signY > 0 ? 1 - y1 : y1;
          if (h > maxH) {
            h = maxH;
            w = h * normRatio;
          }
          x2 = x1 + signX * w;
          y2 = y1 + signY * h;
        }

        const left = clamp(Math.min(x1, x2), 0, 1 - MIN_NORM);
        const top = clamp(Math.min(y1, y2), 0, 1 - MIN_NORM);
        const width = clamp(Math.abs(x2 - x1), MIN_NORM, 1 - left);
        const height = clamp(Math.abs(y2 - y1), MIN_NORM, 1 - top);
        setCrop({ x: left, y: top, width, height });
        return;
      }

      // 3. Freeform resize (Bebas) — completely independent, zero warping
      if (!ratio) {
        let left = sc.x;
        let top = sc.y;
        let right = sc.x + sc.width;
        let bottom = sc.y + sc.height;

        if (d.handle.includes('w')) {
          left = clamp(sc.x + dx, 0, right - MIN_NORM);
        }
        if (d.handle.includes('e')) {
          right = clamp(sc.x + sc.width + dx, left + MIN_NORM, 1);
        }
        if (d.handle.includes('n')) {
          top = clamp(sc.y + dy, 0, bottom - MIN_NORM);
        }
        if (d.handle.includes('s')) {
          bottom = clamp(sc.y + sc.height + dy, top + MIN_NORM, 1);
        }

        setCrop({
          x: left,
          y: top,
          width: Math.max(MIN_NORM, right - left),
          height: Math.max(MIN_NORM, bottom - top),
        });
        return;
      }

      // 4. Aspect-ratio-locked resize — anchored cleanly to opposite corner/center
      const normRatio = ratio / imgAsp;
      const anchorRight = sc.x + sc.width;
      const anchorBottom = sc.y + sc.height;
      const centerX = sc.x + sc.width / 2;
      const centerY = sc.y + sc.height / 2;

      if (d.handle === 'n' || d.handle === 's') {
        const rawH =
          d.handle === 'n'
            ? clamp(anchorBottom - (sc.y + dy), MIN_NORM, anchorBottom)
            : clamp(sc.height + dy, MIN_NORM, 1 - sc.y);
        const maxWFromCenter = Math.min(centerX, 1 - centerX) * 2;
        const maxHByW = maxWFromCenter / normRatio;
        const finalH = Math.max(MIN_NORM, Math.min(rawH, maxHByW));
        const finalW = finalH * normRatio;
        const finalTop = d.handle === 'n' ? anchorBottom - finalH : sc.y;
        const finalLeft = clamp(centerX - finalW / 2, 0, 1 - finalW);
        setCrop({ x: finalLeft, y: finalTop, width: finalW, height: finalH });
        return;
      }

      if (d.handle === 'e' || d.handle === 'w') {
        const rawW =
          d.handle === 'w'
            ? clamp(anchorRight - (sc.x + dx), MIN_NORM, anchorRight)
            : clamp(sc.width + dx, MIN_NORM, 1 - sc.x);
        const maxHFromCenter = Math.min(centerY, 1 - centerY) * 2;
        const maxWByH = maxHFromCenter * normRatio;
        const finalW = Math.max(MIN_NORM, Math.min(rawW, maxWByH));
        const finalH = finalW / normRatio;
        const finalLeft = d.handle === 'w' ? anchorRight - finalW : sc.x;
        const finalTop = clamp(centerY - finalH / 2, 0, 1 - finalH);
        setCrop({ x: finalLeft, y: finalTop, width: finalW, height: finalH });
        return;
      }

      // Corner handles (nw, ne, sw, se) with locked ratio
      const isWest = d.handle.includes('w');
      const isNorth = d.handle.includes('n');
      const maxW = isWest ? anchorRight : 1 - sc.x;
      const maxH = isNorth ? anchorBottom : 1 - sc.y;

      const proposedW = isWest ? anchorRight - (sc.x + dx) : sc.width + dx;
      const proposedH = isNorth ? anchorBottom - (sc.y + dy) : sc.height + dy;

      // Pick whichever axis moved proportionally further for smooth diagonal feeling
      let w = Math.abs(dx) >= Math.abs(dy) ? proposedW : proposedH * normRatio;
      w = clamp(w, MIN_NORM, Math.min(maxW, maxH * normRatio));
      let h = w / normRatio;
      if (h < MIN_NORM) {
        h = MIN_NORM;
        w = Math.min(maxW, h * normRatio);
      }

      const finalLeft = isWest ? anchorRight - w : sc.x;
      const finalTop = isNorth ? anchorBottom - h : sc.y;

      setCrop({
        x: clamp(finalLeft, 0, 1 - MIN_NORM),
        y: clamp(finalTop, 0, 1 - MIN_NORM),
        width: clamp(w, MIN_NORM, 1 - clamp(finalLeft, 0, 1 - MIN_NORM)),
        height: clamp(h, MIN_NORM, 1 - clamp(finalTop, 0, 1 - MIN_NORM)),
      });
    };

    const onPointerUp = () => {
      dragRef.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  const commitPixelField = (field: 'x' | 'y' | 'w' | 'h', rawStr: string) => {
    const parsed = Number(rawStr);
    if (!Number.isFinite(parsed)) {
      setEditingField(null);
      return;
    }
    const val = Math.max(0, Math.round(parsed));

    setCrop((c) => {
      if (field === 'x') {
        const nx = clamp(val / natSize.w, 0, 1 - c.width);
        return { ...c, x: nx };
      }
      if (field === 'y') {
        const ny = clamp(val / natSize.h, 0, 1 - c.height);
        return { ...c, y: ny };
      }
      if (field === 'w') {
        const nw = clamp(val / natSize.w, MIN_NORM, 1 - c.x);
        if (activeRatio) {
          const normRatio = activeRatio / imageAspect;
          const nh = clamp(nw / normRatio, MIN_NORM, 1 - c.y);
          return { ...c, width: clamp(nh * normRatio, MIN_NORM, 1 - c.x), height: nh };
        }
        return { ...c, width: nw };
      }
      const nh = clamp(val / natSize.h, MIN_NORM, 1 - c.y);
      if (activeRatio) {
        const normRatio = activeRatio / imageAspect;
        const nw = clamp(nh * normRatio, MIN_NORM, 1 - c.x);
        return { ...c, width: nw, height: clamp(nw / normRatio, MIN_NORM, 1 - c.y) };
      }
      return { ...c, height: nh };
    });
    setEditingField(null);
  };

  const handleConfirm = async () => {
    setApplying(true);
    try {
      const res = await renderCroppedDataUrl(originalDataUrl, crop, mimeType);
      onApply(res);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      onPointerDown={(e) => {
        // Only dismiss if user genuinely pressed directly on backdrop (never when finishing a handle drag)
        if (e.target === e.currentTarget && !dragRef.current) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-4xl h-[90vh] max-h-[820px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl flex flex-col overflow-hidden"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crop className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Crop Bebas · {imageName}
              </h2>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Hasil: {pxW} × {pxH} px · Asli: {natSize.w} × {natSize.h} px
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup editor crop"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Aspect Ratio & Precision Strip */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1 flex-wrap">
            {ASPECT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyAspectPreset(preset)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  aspectId === preset.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
            {(
              [
                { key: 'x', label: 'X' },
                { key: 'y', label: 'Y' },
                { key: 'w', label: 'L' },
                { key: 'h', label: 'T' },
              ] as const
            ).map(({ key, label }) => (
              <label key={key} className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <span>{label}</span>
                <input
                  type="number"
                  min={key === 'w' || key === 'h' ? 1 : 0}
                  value={draftPx[key]}
                  onFocus={() => setEditingField(key)}
                  onChange={(e) => setDraftPx((d) => ({ ...d, [key]: e.target.value }))}
                  onBlur={(e) => commitPixelField(key, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitPixelField(key, (e.target as HTMLInputElement).value);
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  className="w-16 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </label>
            ))}
          </div>
        </div>

        {/* Interactive Crop Stage — exact fitted pixel box with unclipped handles */}
        <div
          ref={viewportRef}
          className="flex-1 min-h-[260px] overflow-hidden canvas-desk-bg flex items-center justify-center select-none relative"
        >
          <div
            ref={stageRef}
            onPointerDown={(e) => startDrag(e, 'draw')}
            style={{
              width: `${displayBox.width}px`,
              height: `${displayBox.height}px`,
            }}
            className="relative touch-none cursor-crosshair shadow-lg"
          >
            <img
              src={originalDataUrl}
              alt={imageName}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNatSize({ w: img.naturalWidth, h: img.naturalHeight });
                }
              }}
              className="block w-full h-full object-fill pointer-events-none select-none"
            />

            {/* 4-Region Darkened Outside Mask */}
            <div
              className="pointer-events-none absolute top-0 left-0 right-0 bg-slate-950/60"
              style={{ height: `${crop.y * 100}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 right-0 bottom-0 bg-slate-950/60"
              style={{ top: `${(crop.y + crop.height) * 100}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 bg-slate-950/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                width: `${crop.x * 100}%`,
              }}
            />
            <div
              className="pointer-events-none absolute right-0 bg-slate-950/60"
              style={{
                top: `${crop.y * 100}%`,
                height: `${crop.height * 100}%`,
                left: `${(crop.x + crop.width) * 100}%`,
              }}
            />

            {/* Active Crop Box */}
            <div
              onPointerDown={(e) => startDrag(e, 'move')}
              className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(37,99,235,0.95)] cursor-move"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.width * 100}%`,
                height: `${crop.height * 100}%`,
              }}
            >
              {/* Rule of Thirds Guides */}
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/40" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/40" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/40" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/40" />
              </div>

              {/* Full-edge grab strips so users can drag any edge effortlessly */}
              <div
                onPointerDown={(e) => startDrag(e, 'n')}
                className="absolute -top-2 left-3 right-3 h-4 cursor-ns-resize"
              />
              <div
                onPointerDown={(e) => startDrag(e, 's')}
                className="absolute -bottom-2 left-3 right-3 h-4 cursor-ns-resize"
              />
              <div
                onPointerDown={(e) => startDrag(e, 'w')}
                className="absolute -left-2 top-3 bottom-3 w-4 cursor-ew-resize"
              />
              <div
                onPointerDown={(e) => startDrag(e, 'e')}
                className="absolute -right-2 top-3 bottom-3 w-4 cursor-ew-resize"
              />

              {/* 8 Enlarged-Hit-Target Resize Handles */}
              {(
                [
                  { h: 'nw', pos: '-top-3 -left-3 cursor-nwse-resize' },
                  { h: 'n', pos: '-top-3 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                  { h: 'ne', pos: '-top-3 -right-3 cursor-nesw-resize' },
                  { h: 'e', pos: 'top-1/2 -right-3 -translate-y-1/2 cursor-ew-resize' },
                  { h: 'se', pos: '-bottom-3 -right-3 cursor-nwse-resize' },
                  { h: 's', pos: '-bottom-3 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                  { h: 'sw', pos: '-bottom-3 -left-3 cursor-nesw-resize' },
                  { h: 'w', pos: 'top-1/2 -left-3 -translate-y-1/2 cursor-ew-resize' },
                ] as Array<{ h: Exclude<CropHandle, 'move' | 'draw'>; pos: string }>
              ).map(({ h, pos }) => (
                <div
                  key={h}
                  onPointerDown={(e) => startDrag(e, h)}
                  className={`absolute w-6 h-6 flex items-center justify-center z-10 ${pos}`}
                >
                  <span className="w-3.5 h-3.5 rounded-xs bg-white border-2 border-blue-600 shadow-sm pointer-events-none" />
                </div>
              ))}
            </div>
          </div>

          <p className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Tarik sudut/tepi untuk potong bebas, atau seret di luar area untuk membuat kotak baru
          </p>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCrop({ ...FULL_CROP });
              setAspectId('free');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Penuh</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {applying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>Terapkan Crop</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
