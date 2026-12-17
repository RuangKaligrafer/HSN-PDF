import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileDown,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  PenTool,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { WorkspaceMode } from '../types/pdf';
import { formatFileSize } from '../utils/paperSizes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

interface PdfOpenRouterModalProps {
  file: File | null;
  onClose: () => void;
  onRouteToWorkspace: (
    mode: WorkspaceMode,
    subAction?: 'pdf-to-image' | 'pdf-to-word'
  ) => void;
  isFeatureUnlocked: (mode: WorkspaceMode) => boolean;
}

interface ActionOption {
  id: string;
  mode: WorkspaceMode;
  subAction?: 'pdf-to-image' | 'pdf-to-word';
  title: string;
  desc: string;
  icon: typeof PenTool;
  accent: string;
}

const ROUTE_OPTIONS: ActionOption[] = [
  {
    id: 'pdf-editor',
    mode: 'pdf-editor',
    title: 'Edit PDF',
    desc: 'Tambah teks, tanda tangan, & tempel gambar',
    icon: PenTool,
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50',
  },
  {
    id: 'word-pdf',
    mode: 'word-pdf',
    subAction: 'pdf-to-word',
    title: 'PDF ke Word (.docx)',
    desc: 'Pertahankan tabel, penomoran, & font',
    icon: FileText,
    accent: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50',
  },
  {
    id: 'image-pdf',
    mode: 'image-pdf',
    subAction: 'pdf-to-image',
    title: 'PDF ke Gambar',
    desc: 'Ekspor halaman ke PNG, JPG, atau WebP',
    icon: FileImage,
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50',
  },
  {
    id: 'compress-pdf',
    mode: 'compress-pdf',
    title: 'Kompres PDF',
    desc: 'Perkecil ukuran file untuk kirim cepat',
    icon: FileDown,
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50',
  },
  {
    id: 'merge-split',
    mode: 'merge-split',
    title: 'Gabung & Pecah',
    desc: 'Atur urutan, duplikat, atau potong halaman',
    icon: FileSpreadsheet,
    accent: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/50',
  },
];

export function PdfOpenRouterModal({
  file,
  onClose,
  onRouteToWorkspace,
  isFeatureUnlocked,
}: PdfOpenRouterModalProps) {
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [renderingPage, setRenderingPage] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setLoadingDoc(true);
    setErrorText(null);
    setPageNumber(1);
    setZoom(1);

    (async () => {
      try {
        const buffer = await file.arrayBuffer();
        const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const doc = await task.promise;
        if (cancelled) {
          void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          setErrorText(
            err instanceof Error ? err.message : 'Gagal membaca file PDF yang dipilih.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingDoc(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (pdfDocRef.current) {
        void (pdfDocRef.current as unknown as { destroy?: () => Promise<void> }).destroy?.();
        pdfDocRef.current = null;
      }
    };
  }, [file]);

  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || pageNumber < 1 || pageNumber > numPages) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    setRenderingPage(true);

    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.35 * zoom });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvas, canvasContext: ctx, viewport });
        await renderTask.promise;
      } catch {
        // Ignore cancellation errors on rapid page switches
      } finally {
        if (!cancelled) {
          setRenderingPage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [numPages, pageNumber, zoom, loadingDoc]);

  if (!file) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-open-router-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92dvh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1624] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="pdf-open-router-title"
              className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate"
            >
              Buka dengan HSN PDF
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
              {file.name} · {formatFileSize(file.size)}
              {numPages > 0 ? ` · ${numPages} halaman` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pembaca PDF"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body: Preview + Action Selector */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Reader Preview */}
          <div className="flex-1 min-h-[220px] bg-slate-100 dark:bg-[#090D16] flex flex-col overflow-hidden border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800">
            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0D1320]/90 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={pageNumber <= 1}
                  onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                  className="p-1 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {numPages > 0 ? `${pageNumber} / ${numPages}` : '-'}
                </span>
                <button
                  type="button"
                  disabled={pageNumber >= numPages}
                  onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                  className="p-1 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                  className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  title="Perkecil"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                  className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  title="Perbesar"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 flex items-start justify-center relative">
              {loadingDoc ? (
                <div className="my-auto flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Memuat pratinjau PDF...</span>
                </div>
              ) : errorText ? (
                <div className="my-auto max-w-xs text-center text-xs text-red-600 dark:text-red-400 p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30">
                  {errorText}
                </div>
              ) : (
                <div className="relative shadow-lg bg-white rounded-xs overflow-hidden">
                  <canvas ref={canvasRef} className="block max-w-none" />
                  {renderingPage && (
                    <div className="absolute inset-0 bg-white/40 dark:bg-slate-950/30 flex items-center justify-center">
                      <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Actions Panel */}
          <div className="w-full md:w-[300px] lg:w-[320px] shrink-0 p-4 overflow-y-auto space-y-2.5 bg-white dark:bg-[#0F1624]">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Lanjutkan di Workspace
            </p>
            {ROUTE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const unlocked = isFeatureUnlocked(opt.mode);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onRouteToWorkspace(opt.mode, opt.subAction)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 text-left transition-colors"
                >
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${opt.accent}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {opt.title}
                      </span>
                      {!unlocked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {opt.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
