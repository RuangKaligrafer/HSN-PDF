import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MonitorDown,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, isInIframe, swActive, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const appUrl = typeof window !== 'undefined' ? window.location.href : '/';

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handlePrimaryClick}
        title="Instal HSN PDF Converter sebagai aplikasi layar penuh (PWA)"
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          isInstallable
            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
            : 'border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50'
        }`}
      >
        {isIOS && !isInstallable ? (
          <Smartphone className="w-3.5 h-3.5" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        <span className="hidden sm:inline">
          {isIOS && !isInstallable ? 'Instal di iOS' : 'Instal Aplikasi'}
        </span>
        <span className="sm:hidden">Instal</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  {isIOS ? <Smartphone className="w-5 h-5" /> : <MonitorDown className="w-5 h-5" />}
                </div>
                <div>
                  <h3
                    id="pwa-install-guide-title"
                    className="text-sm font-bold text-slate-900 dark:text-white"
                  >
                    {isIOS ? 'Instal di iPhone / iPad' : 'Instal HSN PDF Converter (PWA)'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Jalankan sebagai aplikasi layar penuh tanpa bilah browser
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup panduan instalasi"
                onClick={() => setShowGuide(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Aplikasi sedang dibuka di dalam bingkai pratinjau
                </p>
                <p className="mt-1 text-xs text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                  Browser tidak mengizinkan instalasi PWA langsung dari dalam iframe. Buka aplikasi
                  di tab browser utama terlebih dahulu untuk memunculkan tombol instal resmi.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <a
                    href={appUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Buka di Tab Utama
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Link Disalin
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Salin Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    1
                  </span>
                  <span>
                    Ketuk tombol{' '}
                    <strong className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-white">
                      Bagikan <Share className="w-3.5 h-3.5 inline" />
                    </strong>{' '}
                    di bilah Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    2
                  </span>
                  <span>
                    Gulir ke bawah lalu pilih{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      Tambahkan ke Layar Utama
                    </strong>{' '}
                    (Add to Home Screen).
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    3
                  </span>
                  <span>
                    Ketuk <strong className="font-semibold text-slate-900 dark:text-white">Tambah</strong>,
                    lalu buka ikon <strong className="font-semibold text-slate-900 dark:text-white">HSN PDF</strong>{' '}
                    dari layar utama.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      swActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                  <span>
                    {swActive
                      ? 'Service Worker & Manifest PWA aktif dan siap diinstal.'
                      : 'Manifest PWA terdeteksi. Buka di Chrome / Edge pada tab utama untuk menginstal.'}
                  </span>
                </div>

                <ol className="space-y-2.5">
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                      1
                    </span>
                    <span>
                      Di <strong className="font-semibold text-slate-900 dark:text-white">Chrome / Edge Desktop</strong>,
                      klik ikon <strong className="font-semibold text-slate-900 dark:text-white">Instal (⊕)</strong> di
                      kanan bilah alamat atau buka menu <strong className="font-semibold text-slate-900 dark:text-white">⋮ → Cast, simpan, dan bagikan → Instal halaman sebagai aplikasi</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                      2
                    </span>
                    <span>
                      Di <strong className="font-semibold text-slate-900 dark:text-white">Android Chrome</strong>, buka menu{' '}
                      <strong className="font-semibold text-slate-900 dark:text-white">⋮ → Tambahkan ke layar utama → Instal</strong>.
                    </span>
                  </li>
                </ol>
              </div>
            )}

            <div className="mt-5 flex items-center gap-2">
              {isInstallable && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await install();
                    if (ok) setShowGuide(false);
                  }}
                  className="flex-1 rounded-xl bg-blue-600 hover:bg-blue-700 py-2 text-xs font-semibold text-white transition-colors"
                >
                  Instal Sekarang
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className={`${
                  isInstallable ? 'px-4' : 'w-full'
                } rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 py-2 text-xs font-semibold text-white transition-colors`}
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
