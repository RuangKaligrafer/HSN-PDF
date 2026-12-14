import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Maximize2,
  RotateCw,
  ScanSearch,
  Sparkles,
  X,
} from 'lucide-react';
import {
  detectDocumentQuadFromDataUrl,
  DocumentQuad,
  FULL_DOCUMENT_QUAD,
  QuadPoint,
} from '../utils/documentScanner';

interface ScanCornerCropModalProps {
  open: boolean;
  pageName: string;
  sourceDataUrl: string;
  initialQuad?: DocumentQuad;
  initialRotation: 0 | 90 | 180 | 270;
  autoDetected?: boolean;
  onClose: () => void;
  onApply: (result: { quad: DocumentQuad; rotation: 0 | 90 | 180 | 270 }) => void;
}

type CornerKey = 'tl' | 'tr' | 'br' | 'bl';
type EdgeKey = 'top' | 'right' | 'bottom' | 'left';
type DragTarget =
  | { kind: 'corner'; key: CornerKey }
  | { kind: 'edge'; key: EdgeKey; startPtr: QuadPoint; startQuad: DocumentQuad };

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function sourceToView(pt: QuadPoint, rotation: 0 | 90 | 180 | 270): QuadPoint {
  switch (rotation) {
    case 90:
      return { x: 1 - pt.y, y: pt.x };
    case 180:
      return { x: 1 - pt.x, y: 1 - pt.y };
    case 270:
      return { x: pt.y, y: 1 - pt.x };
    default:
      return { x: pt.x, y: pt.y };
  }
}

function viewToSource(pt: QuadPoint, rotation: 0 | 90 | 180 | 270): QuadPoint {
  switch (rotation) {
    case 90:
      return { x: pt.y, y: 1 - pt.x };
    case 180:
      return { x: 1 - pt.x, y: 1 - pt.y };
    case 270:
      return { x: 1 - pt.y, y: pt.x };
    default:
      return { x: pt.x, y: pt.y };
  }
}

export function ScanCornerCropModal({
  open,
  pageName,
  sourceDataUrl,
  initialQuad,
  initialRotation,
  autoDetected,
  onClose,
  onApply,
}: ScanCornerCropModalProps) {
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(initialRotation);
  const [sourceQuad, setSourceQuad] = useState<DocumentQuad>(
    initialQuad ?? { ...FULL_DOCUMENT_QUAD }
  );
  const [detecting, setDetecting] = useState(false);
  const [detectStatus, setDetectStatus] = useState<string | null>(
    autoDetected ? 'Sudut kertas terdeteksi otomatis — geser titik jika perlu' : null
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [imgLoaded, setImgLoaded] = useState(false);
  const [displaySize, setDisplaySize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const [activePoint, setActivePoint] = useState<QuadPoint | null>(null);

  useEffect(() => {
    if (!open) return;
    setRotation(initialRotation);
    setSourceQuad(initialQuad ?? { ...FULL_DOCUMENT_QUAD });
    setDetectStatus(
      autoDetected ? 'Sudut kertas terdeteksi otomatis — geser titik jika perlu' : null
    );
  }, [open, initialRotation, initialQuad, autoDetected]);

  // Load source image
  useEffect(() => {
    if (!open) return;
    setImgLoaded(false);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setImgLoaded(true);
    };
    img.src = sourceDataUrl;
  }, [open, sourceDataUrl]);

  // Render rotated image to preview canvas and compute fitted size inside stage
  const renderPreview = useCallback(() => {
    const stage = stageRef.current;
    const canvas = previewCanvasRef.current;
    const img = imgRef.current;
    if (!stage || !canvas || !img || !imgLoaded) return;

    const maxW = Math.max(180, stage.clientWidth - 24);
    const maxH = Math.max(180, stage.clientHeight - 24);

    const rot90 = rotation === 90 || rotation === 270;
    const natW = rot90 ? img.height : img.width;
    const natH = rot90 ? img.width : img.height;

    const fitScale = Math.min(maxW / natW, maxH / natH);
    const drawW = Math.max(60, Math.round(natW * fitScale));
    const drawH = Math.max(60, Math.round(natH * fitScale));

    // Render crisp 2x retina buffer up to 1400px
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(drawW * dpr);
    canvas.height = Math.round(drawH * dpr);
    canvas.style.width = `${drawW}px`;
    canvas.style.height = `${drawH}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.translate(drawW / 2, drawH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    const imgDrawW = rot90 ? drawH : drawW;
    const imgDrawH = rot90 ? drawW : drawH;
    ctx.drawImage(img, -imgDrawW / 2, -imgDrawH / 2, imgDrawW, imgDrawH);
    ctx.restore();

    setDisplaySize({ w: drawW, h: drawH });
  }, [imgLoaded, rotation]);

  useEffect(() => {
    if (!open) return;
    renderPreview();
    const stage = stageRef.current;
    if (!stage) return;
    const ro = new ResizeObserver(() => renderPreview());
    ro.observe(stage);
    return () => ro.disconnect();
  }, [open, renderPreview]);

  const viewQuad = useMemo<DocumentQuad>(
    () => ({
      tl: sourceToView(sourceQuad.tl, rotation),
      tr: sourceToView(sourceQuad.tr, rotation),
      br: sourceToView(sourceQuad.br, rotation),
      bl: sourceToView(sourceQuad.bl, rotation),
    }),
    [sourceQuad, rotation]
  );

  // Update magnifier loupe canvas when dragging a corner
  useEffect(() => {
    const loupe = loupeCanvasRef.current;
    const preview = previewCanvasRef.current;
    if (!loupe || !preview || !activePoint || displaySize.w === 0) return;

    const lCtx = loupe.getContext('2d');
    if (!lCtx) return;

    const lw = loupe.width;
    const lh = loupe.height;
    lCtx.clearRect(0, 0, lw, lh);
    lCtx.fillStyle = '#090d16';
    lCtx.fillRect(0, 0, lw, lh);

    // Sample area from preview canvas around activePoint
    const cx = activePoint.x * preview.width;
    const cy = activePoint.y * preview.height;
    const sampleRadius = Math.max(36, Math.min(preview.width, preview.height) * 0.12);
    const sx = cx - sampleRadius;
    const sy = cy - sampleRadius;
    const sSize = sampleRadius * 2;

    lCtx.drawImage(preview, sx, sy, sSize, sSize, 0, 0, lw, lh);
  }, [activePoint, displaySize]);

  const pointerToNormalized = (clientX: number, clientY: number): QuadPoint | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  };

  useEffect(() => {
    if (!dragTarget) return;

    const onMove = (e: PointerEvent) => {
      const ptr = pointerToNormalized(e.clientX, e.clientY);
      if (!ptr) return;

      if (dragTarget.kind === 'corner') {
        setActivePoint(ptr);
        const mappedSource = viewToSource(ptr, rotation);
        setSourceQuad((prev) => ({
          ...prev,
          [dragTarget.key]: mappedSource,
        }));
      } else {
        const dx = ptr.x - dragTarget.startPtr.x;
        const dy = ptr.y - dragTarget.startPtr.y;
        const startView = {
          tl: sourceToView(dragTarget.startQuad.tl, rotation),
          tr: sourceToView(dragTarget.startQuad.tr, rotation),
          br: sourceToView(dragTarget.startQuad.br, rotation),
          bl: sourceToView(dragTarget.startQuad.bl, rotation),
        };
        const nextView: DocumentQuad = {
          tl: { ...startView.tl },
          tr: { ...startView.tr },
          br: { ...startView.br },
          bl: { ...startView.bl },
        };
        const edgeMap: Record<EdgeKey, [CornerKey, CornerKey]> = {
          top: ['tl', 'tr'],
          right: ['tr', 'br'],
          bottom: ['br', 'bl'],
          left: ['bl', 'tl'],
        };
        const [k1, k2] = edgeMap[dragTarget.key];
        nextView[k1] = {
          x: clamp01(startView[k1].x + dx),
          y: clamp01(startView[k1].y + dy),
        };
        nextView[k2] = {
          x: clamp01(startView[k2].x + dx),
          y: clamp01(startView[k2].y + dy),
        };
        setActivePoint({
          x: (nextView[k1].x + nextView[k2].x) / 2,
          y: (nextView[k1].y + nextView[k2].y) / 2,
        });
        setSourceQuad({
          tl: viewToSource(nextView.tl, rotation),
          tr: viewToSource(nextView.tr, rotation),
          br: viewToSource(nextView.br, rotation),
          bl: viewToSource(nextView.bl, rotation),
        });
      }
    };

    const onUp = () => {
      setDragTarget(null);
      setActivePoint(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragTarget, rotation]);

  const handleAutoDetect = async () => {
    setDetecting(true);
    try {
      const res = await detectDocumentQuadFromDataUrl(sourceDataUrl);
      setSourceQuad(res.quad);
      setDetectStatus(
        res.detected
          ? 'Tepi kertas berhasil dideteksi ulang.'
          : 'Tepi kertas samar — atur 4 titik sudut secara manual.'
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleSelectFull = () => {
    setSourceQuad({ ...FULL_DOCUMENT_QUAD });
    setDetectStatus('Area penuh dipilih.');
  };

  if (!open) return null;

  const corners: Array<{ key: CornerKey; pt: QuadPoint }> = [
    { key: 'tl', pt: viewQuad.tl },
    { key: 'tr', pt: viewQuad.tr },
    { key: 'br', pt: viewQuad.br },
    { key: 'bl', pt: viewQuad.bl },
  ];

  const edges: Array<{ key: EdgeKey; a: QuadPoint; b: QuadPoint }> = [
    { key: 'top', a: viewQuad.tl, b: viewQuad.tr },
    { key: 'right', a: viewQuad.tr, b: viewQuad.br },
    { key: 'bottom', a: viewQuad.br, b: viewQuad.bl },
    { key: 'left', a: viewQuad.bl, b: viewQuad.tl },
  ];

  const w = displaySize.w;
  const h = displaySize.h;
  const polyPoints = `${viewQuad.tl.x * w},${viewQuad.tl.y * h} ${viewQuad.tr.x * w},${viewQuad.tr.y * h} ${viewQuad.br.x * w},${viewQuad.br.y * h} ${viewQuad.bl.x * w},${viewQuad.bl.y * h}`;
  const maskPath = `M 0 0 H ${w} V ${h} H 0 Z M ${viewQuad.tl.x * w} ${viewQuad.tl.y * h} L ${viewQuad.tr.x * w} ${viewQuad.tr.y * h} L ${viewQuad.br.x * w} ${viewQuad.br.y * h} L ${viewQuad.bl.x * w} ${viewQuad.bl.y * h} Z`;

  // Position magnifier loupe on the opposite side of active point so it's never occluded
  const loupeOnRight = activePoint ? activePoint.x < 0.5 : true;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex flex-col select-none">
      {/* CamScanner Top Studio Header */}
      <header className="px-4 sm:px-6 h-14 border-b border-slate-800/80 bg-[#0B101B] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <ScanSearch className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">
              Atur Sudut Kertas · {pageName}
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {detectStatus ?? 'Seret 4 titik hijau tepat ke sudut kertas untuk meluruskan dokumen'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          aria-label="Tutup editor sudut"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Interactive Photo Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 relative flex items-center justify-center p-3 overflow-hidden bg-[#06090F]"
      >
        {/* Magnifier Loupe while dragging */}
        {activePoint && (
          <div
            className={`absolute top-4 z-30 pointer-events-none transition-all duration-75 ${
              loupeOnRight ? 'right-4' : 'left-4'
            }`}
          >
            <div className="relative w-28 h-28 rounded-full border-2 border-emerald-400 shadow-2xl overflow-hidden bg-slate-950 ring-4 ring-black/60">
              <canvas ref={loupeCanvasRef} width={112} height={112} className="w-full h-full" />
              {/* Crosshair */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-full h-[1px] bg-emerald-400/70" />
              </div>
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="h-full w-[1px] bg-emerald-400/70" />
              </div>
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-2.5 h-2.5 rounded-full border border-emerald-300 bg-emerald-400/30" />
              </div>
            </div>
          </div>
        )}

        <div className="relative flex items-center justify-center">
          <canvas
            ref={previewCanvasRef}
            className="block rounded-md shadow-2xl touch-none"
          />

          {w > 0 && h > 0 && (
            <svg
              width={w}
              height={h}
              viewBox={`0 0 ${w} ${h}`}
              className="absolute inset-0 overflow-visible touch-none"
            >
              {/* Dark overlay outside paper quad */}
              <path d={maskPath} fill="rgba(4, 8, 16, 0.58)" fillRule="evenodd" />

              {/* Crisp emerald paper outline */}
              <polygon
                points={polyPoints}
                fill="rgba(16, 185, 129, 0.06)"
                stroke="#10B981"
                strokeWidth={2.5}
                strokeLinejoin="round"
              />

              {/* Subtle perspective grid inside quad */}
              <line
                x1={((viewQuad.tl.x + viewQuad.tr.x) / 2) * w}
                y1={((viewQuad.tl.y + viewQuad.tr.y) / 2) * h}
                x2={((viewQuad.bl.x + viewQuad.br.x) / 2) * w}
                y2={((viewQuad.bl.y + viewQuad.br.y) / 2) * h}
                stroke="rgba(16, 185, 129, 0.28)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
              <line
                x1={((viewQuad.tl.x + viewQuad.bl.x) / 2) * w}
                y1={((viewQuad.tl.y + viewQuad.bl.y) / 2) * h}
                x2={((viewQuad.tr.x + viewQuad.br.x) / 2) * w}
                y2={((viewQuad.tr.y + viewQuad.br.y) / 2) * h}
                stroke="rgba(16, 185, 129, 0.28)"
                strokeWidth={1}
                strokeDasharray="4 4"
              />

              {/* Edge midpoint handles */}
              {edges.map((edge) => {
                const mx = ((edge.a.x + edge.b.x) / 2) * w;
                const my = ((edge.a.y + edge.b.y) / 2) * h;
                const angle =
                  (Math.atan2((edge.b.y - edge.a.y) * h, (edge.b.x - edge.a.x) * w) * 180) /
                  Math.PI;
                return (
                  <g
                    key={edge.key}
                    transform={`translate(${mx}, ${my}) rotate(${angle})`}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const ptr = pointerToNormalized(e.clientX, e.clientY);
                      if (!ptr) return;
                      setActivePoint({ x: mx / w, y: my / h });
                      setDragTarget({
                        kind: 'edge',
                        key: edge.key,
                        startPtr: ptr,
                        startQuad: sourceQuad,
                      });
                    }}
                  >
                    <rect x={-18} y={-16} width={36} height={32} fill="transparent" />
                    <rect
                      x={-11}
                      y={-4}
                      width={22}
                      height={8}
                      rx={4}
                      fill="#10B981"
                      stroke="#FFFFFF"
                      strokeWidth={1.75}
                    />
                  </g>
                );
              })}

              {/* 4 Corner Drag Handles */}
              {corners.map(({ key, pt }) => {
                const cx = pt.x * w;
                const cy = pt.y * h;
                const isActive =
                  dragTarget?.kind === 'corner' && dragTarget.key === key;
                return (
                  <g
                    key={key}
                    transform={`translate(${cx}, ${cy})`}
                    className="cursor-move"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setActivePoint(pt);
                      setDragTarget({ kind: 'corner', key });
                    }}
                  >
                    <circle r={24} fill="transparent" />
                    <circle
                      r={isActive ? 14 : 11}
                      fill="rgba(16, 185, 129, 0.28)"
                      stroke="#10B981"
                      strokeWidth={2.5}
                    />
                    <circle r={4.5} fill="#FFFFFF" />
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      {/* Bottom CamScanner Action Dock */}
      <footer className="px-4 py-3 border-t border-slate-800/80 bg-[#0B101B] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={detecting}
            onClick={() => void handleAutoDetect()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 text-xs font-semibold transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{detecting ? 'Mendeteksi...' : 'Deteksi Otomatis'}</span>
          </button>

          <button
            type="button"
            onClick={handleSelectFull}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Pilih Penuh</span>
          </button>

          <button
            type="button"
            onClick={() => setRotation((prev) => ((prev + 90) % 360) as 0 | 90 | 180 | 270)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>Putar 90°</span>
          </button>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-medium transition-colors"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => onApply({ quad: sourceQuad, rotation })}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>Potong &amp; Luruskan</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
