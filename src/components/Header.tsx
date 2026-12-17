import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  CloudUpload,
  Download,
  FileUp,
  Home,
  Loader2,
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
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ToastMessage, WorkspaceExportAction, WorkspaceMode } from '../types/pdf';
import { DriveTargetFolder } from '../utils/googleDrive';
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
  isDark: boolean;
  onToggleTheme: () => void;
  onNotify?: (type: ToastMessage['type'], text: string) => void;
  exportAction?: WorkspaceExportAction | null;
  activeDriveFolder?: DriveTargetFolder;
  onOpenPdfFile?: (file: File) => void;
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
  isDark,
  onToggleTheme,
  onNotify,
  exportAction,
  activeDriveFolder,
  onOpenPdfFile,
}: HeaderProps) {
  const { isInstalled } = usePWAInstall();
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const pdfOpenInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    setExportMenuOpen(false);
  }, [mode]);

  const activeMeta = WORKSPACE_MODE_META[mode];
  const ActiveIcon = activeMeta.icon;

  return (
    <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0E1420]/95 backdrop-blur-sm shrink-0">
      <div className="h-14 px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Sidebar Toggle + Brand + Active Module Breadcrumb */}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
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
            className="text-slate-300 dark:text-slate-700 text-sm select-none shrink-0 hidden sm:inline"
          >
            /
          </span>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <ActiveIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 hidden sm:block" />
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 truncate block">
                {activeMeta.label}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Clean Workspace Actions + Unified Top-Right Download */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onOpenPdfFile && (
            <>
              <input
                ref={pdfOpenInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  if (chosen) onOpenPdfFile(chosen);
                }}
              />
              <button
                type="button"
                onClick={() => pdfOpenInputRef.current?.click()}
                title="Buka file PDF dengan HSN PDF"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <FileUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span className="hidden lg:inline">Buka PDF</span>
              </button>
            </>
          )}

          {isAdmin && onOpenAdminPanel && (
            <button
              type="button"
              onClick={onOpenAdminPanel}
              title="Buka Panel Admin & Notifikasi"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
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
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Beranda</span>
            </button>
          )}

          {!isInstalled && <PWAInstallButton />}

          {!isInstalled && canFullscreen && (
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
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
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
            className="inline-flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {/* Single Unified Top-Right Unduh Button with Device / Google Drive Popover */}
          {exportAction && (
            <div ref={exportMenuRef} className="relative shrink-0">
              <button
                type="button"
                disabled={exportAction.disabled || exportAction.busy}
                onClick={() => setExportMenuOpen((v) => !v)}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
              >
                {exportAction.busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Download className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{exportAction.busy ? 'Proses...' : 'Unduh'}</span>
                <ChevronDown className="w-3 h-3 opacity-85 shrink-0" />
              </button>

              {exportMenuOpen && !exportAction.disabled && !exportAction.busy && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      void exportAction.onDownload();
                    }}
                    className="w-full flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Simpan ke HP / Perangkat
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {exportAction.label}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      void exportAction.onUploadToDrive();
                    }}
                    className="w-full flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-left transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <CloudUpload className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Simpan ke Google Drive
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {exportAction.driveTitle ||
                          `Folder: ${activeDriveFolder?.name || 'Drive Saya'}`}
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!isInstalled && pausedByFileDialog && (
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
