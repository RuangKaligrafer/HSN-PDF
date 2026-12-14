import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, Trash2, Upload, X } from 'lucide-react';

interface SignaturePadModalProps {
  open: boolean;
  onClose: () => void;
  onSelectSignature: (result: { dataUrl: string; aspectRatio: number }) => void;
}

interface SavedSignature {
  id: string;
  dataUrl: string;
  aspectRatio: number;
}

const STORAGE_KEY = 'hsn-scan-saved-signatures';

const INK_COLORS = [
  { id: 'black', label: 'Hitam', hex: '#0F172A' },
  { id: 'blue', label: 'Biru Pulpen', hex: '#1D4ED8' },
  { id: 'red', label: 'Merah', hex: '#DC2626' },
];

const STROKE_WIDTHS = [
  { id: 'thin', label: 'Tipis', size: 2.5 },
  { id: 'medium', label: 'Sedang', size: 4.2 },
  { id: 'bold', label: 'Tebal', size: 6.5 },
];

function trimCanvasToPng(canvas: HTMLCanvasElement): { dataUrl: string; aspectRatio: number } | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = 12;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const out = document.createElement('canvas');
  out.width = Math.max(1, sw);
  out.height = Math.max(1, sh);
  const oCtx = out.getContext('2d');
  if (!oCtx) return null;
  oCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

  return {
    dataUrl: out.toDataURL('image/png'),
    aspectRatio: sw / Math.max(1, sh),
  };
}

export function SignaturePadModal({
  open,
  onClose,
  onSelectSignature,
}: SignaturePadModalProps) {
  const [inkColor, setInkColor] = useState(INK_COLORS[0].hex);
  const [strokeWidth, setStrokeWidth] = useState(STROKE_WIDTHS[1].size);
  const [hasInk, setHasInk] = useState(false);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>([]);
  const [processingUpload, setProcessingUpload] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const midPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedSignature[];
        if (Array.isArray(parsed)) setSavedSignatures(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [open]);

  const persistSaved = (list: SavedSignature[]) => {
    setSavedSignatures(list);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore storage quota errors
    }
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  useEffect(() => {
    if (!open) return;
    setHasInk(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, [open]);

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    if (!canvas || !pt) return;

    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    lastPtRef.current = pt;
    midPtRef.current = pt;
    setHasInk(true);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = inkColor;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, strokeWidth * 0.5, 0, Math.PI * 2);
    ctx.fill();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    const last = lastPtRef.current;
    const prevMid = midPtRef.current;
    if (!canvas || !pt || !last || !prevMid) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const newMid = {
      x: (last.x + pt.x) / 2,
      y: (last.y + pt.y) / 2,
    };

    ctx.strokeStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prevMid.x, prevMid.y);
    ctx.quadraticCurveTo(last.x, last.y, newMid.x, newMid.y);
    ctx.stroke();

    lastPtRef.current = pt;
    midPtRef.current = newMid;
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPtRef.current = null;
    midPtRef.current = null;
  };

  const handleUseDrawn = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const trimmed = trimCanvasToPng(canvas);
    if (!trimmed) return;

    const entry: SavedSignature = {
      id: `sig-${Date.now()}`,
      dataUrl: trimmed.dataUrl,
      aspectRatio: trimmed.aspectRatio,
    };
    persistSaved([entry, ...savedSignatures].slice(0, 5));
    onSelectSignature(trimmed);
  };

  const handleUploadImage = async (file: File) => {
    setProcessingUpload(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca gambar tanda tangan.'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal memuat gambar tanda tangan.'));
        el.src = dataUrl;
      });

      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);

      // Remove white/light paper background cleanly so ink looks transparent
      const imgData = ctx.getImageData(0, 0, w, h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum > 195 && sat < 35) {
          d[i + 3] = 0;
        } else if (lum > 155 && sat < 35) {
          d[i + 3] = Math.round(((195 - lum) / 40) * 255);
        } else {
          // Darken stroke slightly for clean contrast
          d[i] = Math.max(0, r - 20);
          d[i + 1] = Math.max(0, g - 20);
          d[i + 2] = Math.max(0, b - 20);
        }
      }
      ctx.putImageData(imgData, 0, 0);

      const trimmed = trimCanvasToPng(off);
      if (trimmed) {
        const entry: SavedSignature = {
          id: `sig-${Date.now()}`,
          dataUrl: trimmed.dataUrl,
          aspectRatio: trimmed.aspectRatio,
        };
        persistSaved([entry, ...savedSignatures].slice(0, 5));
        onSelectSignature(trimmed);
      }
    } finally {
      setProcessingUpload(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleUploadImage(file);
            e.target.value = '';
          }}
        />

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <PenTool className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Buat atau Pilih Tanda Tangan
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Gambar langsung atau unggah foto tanda tangan (latar putih otomatis bersih)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Pen Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Tinta:
              </span>
              {INK_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setInkColor(c.hex)}
                  title={c.label}
                  className={`w-6 h-6 rounded-full border-2 transition-transform ${
                    inkColor === c.hex
                      ? 'border-emerald-500 scale-110 ring-2 ring-emerald-500/25'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {STROKE_WIDTHS.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => setStrokeWidth(sw.size)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                    strokeWidth === sw.size
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {sw.label}
                </button>
              ))}
            </div>
          </div>

          {/* Signature Pad Canvas */}
          <div className="relative rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white overflow-hidden">
            {!hasInk && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                <span className="text-xs font-medium">
                  Goreskan tanda tangan Anda di area ini
                </span>
                <div className="mt-6 w-2/3 border-b border-slate-200" />
              </div>
            )}
            <canvas
              ref={canvasRef}
              width={720}
              height={320}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-48 sm:h-56 touch-none cursor-crosshair block"
            />
          </div>

          {/* Saved Signatures */}
          {savedSignatures.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Tanda Tangan Tersimpan
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {savedSignatures.map((sig) => (
                  <div
                    key={sig.id}
                    className="group relative rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1.5 h-14 flex items-center justify-center hover:border-emerald-500 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onSelectSignature({
                          dataUrl: sig.dataUrl,
                          aspectRatio: sig.aspectRatio,
                        })
                      }
                      className="w-full h-full flex items-center justify-center"
                      title="Gunakan tanda tangan ini"
                    >
                      <img
                        src={sig.dataUrl}
                        alt="Tanda tangan tersimpan"
                        className="max-h-full max-w-full object-contain"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistSaved(savedSignatures.filter((s) => s.id !== sig.id))
                      }
                      className="opacity-0 group-hover:opacity-100 absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center shadow transition-opacity"
                      title="Hapus"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={clearCanvas}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Bersihkan</span>
            </button>

            <button
              type="button"
              disabled={processingUpload}
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{processingUpload ? 'Memproses...' : 'Unggah Foto TTD'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!hasInk}
            onClick={handleUseDrawn}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Pasang Tanda Tangan</span>
          </button>
        </div>
      </div>
    </div>
  );
}
