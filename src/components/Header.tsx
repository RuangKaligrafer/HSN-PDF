import { useCallback } from 'react';
import {
  ArrowUpRight,
  Home,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { useFullscreenManager } from '../hooks/useFullscreenManager';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { HsnLogo } from './HsnLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { WORKSPACE_MODE_META } from './WorkspaceSidebar';

interface HeaderProps {
  mode: WorkspaceMode;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMobileSidebar: () => void;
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

export function Header({
  mode,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenMobileSidebar,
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

  const activeMeta = WORKSPACE_MODE_META[mode];
  const ActiveIcon = activeMeta.icon;

  return (
    <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0E1420]/95 backdrop-blur-sm shrink-0">
      <div className="h-14 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Sidebar Toggle + Brand + Active Module Breadcrumb */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Buka menu modul"
            className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={sidebarCollapsed ? 'Luaskan sidebar' : 'Ciutkan sidebar'}
            title={sidebarCollapsed ? 'Luaskan sidebar' : 'Ciutkan sidebar'}
            className="hidden md:inline-flex p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onBackToLanding}
            title="Kembali ke Halaman Utama"
            className="flex items-center gap-2 text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
          >
            <HsnLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
            <span className="text-sm font-bold tracking-tight hidden sm:inline">
              HSN PDF
            </span>
          </button>

          <span
            aria-hidden="true"
            className="text-slate-300 dark:text-slate-700 text-sm select-none shrink-0"
          >
            /
          </span>

          <div className="flex items-center gap-2 min-w-0">
            <ActiveIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 hidden sm:block" />
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 truncate block">
                {activeMeta.label}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Clean Workspace Actions */}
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
              className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>Upgrade</span>
            </button>
          )}

          {onBackToLanding && (
            <button
              type="button"
              onClick={onBackToLanding}
              title="Beranda & Paket"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Beranda</span>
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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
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
    </header>
  );
}
