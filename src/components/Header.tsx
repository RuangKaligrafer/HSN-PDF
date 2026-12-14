import { useCallback } from 'react';
import {
  ArrowUpRight,
  Home,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Moon,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { useFullscreenManager } from '../hooks/useFullscreenManager';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { HsnLogo } from './HsnLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  allowedFeatures: WorkspaceMode[];
  isAdmin: boolean;
  canUpgrade?: boolean;
  unreadAdminCount?: number;
  onOpenAdminPanel?: () => void;
  onBackToLanding?: () => void;
  onRequestUpgrade?: () => void;
  onSignOut?: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onNotify?: (type: ToastMessage['type'], text: string) => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceMode; label: string }> = [
  { id: 'word-pdf', label: 'Word ⇄ PDF' },
  { id: 'image-pdf', label: 'Gambar ⇄ PDF' },
  { id: 'collage-pdf', label: 'Kolase' },
  { id: 'merge-split', label: 'Gabung & Pecah' },
  { id: 'compress-pdf', label: 'Kompres' },
  { id: 'scan-pdf', label: 'Scan PDF' },
  { id: 'pdf-editor', label: 'Edit PDF' },
];

export function Header({
  mode,
  onModeChange,
  allowedFeatures,
  isAdmin,
  canUpgrade = false,
  unreadAdminCount = 0,
  onOpenAdminPanel,
  onBackToLanding,
  onRequestUpgrade,
  onSignOut,
  isDark,
  onToggleTheme,
  onNotify,
}: HeaderProps) {
  const handleFullscreenBlocked = useCallback(() => {
    onNotify?.(
      'info',
      'Mode layar penuh dibatasi oleh bingkai browser saat ini. Instal aplikasi atau buka di tab utama untuk layar penuh.'
    );
  }, [onNotify]);

  const {
    canFullscreen,
    isFullscreen,
    pausedByFileDialog,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  } = useFullscreenManager(handleFullscreenBlocked);

  const handleSelectNav = (itemId: WorkspaceMode, unlocked: boolean) => {
    if (unlocked) {
      onModeChange(itemId);
    } else {
      onNotify?.(
        'info',
        'Fitur ini belum aktif di paket Anda. Pilih paket dan bayar via QRIS untuk membuka aksesnya.'
      );
      onRequestUpgrade?.();
    }
  };

  return (
    <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm">
      <div className="h-14 px-4 sm:px-6 flex items-center justify-between gap-4 lg:gap-6 max-w-[1680px] mx-auto">
        {/* Zone 1: Brand Wordmark with Custom HSN Emblem */}
        <button
          type="button"
          onClick={() => (onBackToLanding ? onBackToLanding() : onModeChange(allowedFeatures[0] ?? 'image-pdf'))}
          title="Kembali ke Halaman Utama"
          className="flex items-center gap-2.5 text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
        >
          <HsnLogo className="w-8 h-8 shrink-0" />
          <span className="text-[15px] font-bold tracking-tight">HSN PDF Converter</span>
        </button>

        {/* Zone 2: Clean single-line tab navigation */}
        <nav aria-label="Mode Konversi" className="hidden md:flex items-center gap-3.5 lg:gap-4 h-full overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = mode === item.id;
            const unlocked = isAdmin || allowedFeatures.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id, unlocked)}
                title={unlocked ? item.label : `${item.label} (Perlu upgrade paket)`}
                className={`relative h-full flex items-center gap-1 text-xs lg:text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:text-blue-600 ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : unlocked
                    ? 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    : 'text-slate-400 dark:text-slate-600 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
              >
                {!unlocked && <Lock className="w-3 h-3 shrink-0" />}
                <span>{item.label}</span>
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-blue-600 dark:bg-blue-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Admin/Home, Install PWA, Fullscreen toggle, Theme & Sign out */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isAdmin && onOpenAdminPanel && (
            <button
              type="button"
              onClick={onOpenAdminPanel}
              title="Buka Panel Admin & Notifikasi"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Shield className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Admin</span>
              {unreadAdminCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-bold">
                  ({unreadAdminCount})
                </span>
              )}
            </button>
          )}

          {canUpgrade && onRequestUpgrade && (
            <button
              type="button"
              onClick={onRequestUpgrade}
              title="Upgrade Paket Lifetime"
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Upgrade</span>
            </button>
          )}

          {onBackToLanding && (
            <button
              type="button"
              onClick={onBackToLanding}
              title="Beranda & Paket"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Beranda</span>
            </button>
          )}

          <PWAInstallButton />

          {canFullscreen && (
            <button
              type="button"
              data-fullscreen-exit={isFullscreen ? 'true' : undefined}
              onClick={toggleFullscreen}
              aria-label={
                isFullscreen
                  ? 'Keluar dari Layar Penuh'
                  : pausedByFileDialog
                  ? 'Kembalikan Layar Penuh'
                  : 'Masuk Layar Penuh'
              }
              title={
                isFullscreen
                  ? 'Keluar dari Layar Penuh'
                  : pausedByFileDialog
                  ? 'Kembalikan Layar Penuh'
                  : 'Layar Penuh'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                pausedByFileDialog
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">
                {isFullscreen
                  ? 'Keluar'
                  : pausedByFileDialog
                  ? 'Kembalikan'
                  : 'Layar Penuh'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Ubah ke Mode Terang' : 'Ubah ke Mode Gelap'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              title="Keluar dari akun"
              aria-label="Keluar dari akun"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {pausedByFileDialog && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-3.5 py-2 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-white/95 dark:bg-slate-900/95 shadow-xl backdrop-blur-sm text-xs max-w-[calc(100vw-2rem)]"
        >
          <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
            Klik di mana saja untuk kembali ke Layar Penuh
          </span>
          <button
            type="button"
            onClick={() => void enterFullscreen()}
            className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shrink-0 transition-colors"
          >
            Kembalikan
          </button>
          <button
            type="button"
            data-fullscreen-exit="true"
            aria-label="Keluar dari mode layar penuh"
            onClick={() => void exitFullscreen()}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Mode Konversi Mobile"
        className="flex md:hidden overflow-x-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2"
      >
        {NAV_ITEMS.map((item) => {
          const active = mode === item.id;
          const unlocked = isAdmin || allowedFeatures.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectNav(item.id, unlocked)}
              className={`flex-1 min-w-fit py-2.5 text-xs font-medium text-center border-b-2 transition-colors whitespace-nowrap px-3 inline-flex items-center justify-center gap-1 ${
                active
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-500'
                  : unlocked
                  ? 'border-transparent text-slate-500 dark:text-slate-400'
                  : 'border-transparent text-slate-400 dark:text-slate-600'
              }`}
            >
              {!unlocked && <Lock className="w-3 h-3 shrink-0" />}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
