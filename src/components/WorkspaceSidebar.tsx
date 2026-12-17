import {
  ArrowUpRight,
  FileDown,
  FileImage,
  FileSpreadsheet,
  FileText,
  Home,
  Layers,
  Lock,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  ScanLine,
  Shield,
  X,
} from 'lucide-react';
import { getPlanDisplayName, PlanId } from '../config/plans';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { HsnLogo } from './HsnLogo';

interface WorkspaceSidebarProps {
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  allowedFeatures: WorkspaceMode[];
  isAdmin: boolean;
  planId?: PlanId;
  canUpgrade?: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onBackToLanding?: () => void;
  onOpenAdminPanel?: () => void;
  onRequestUpgrade?: () => void;
  onSignOut?: () => void;
  onNotify?: (type: ToastMessage['type'], text: string) => void;
}

interface SidebarNavItem {
  id: WorkspaceMode;
  label: string;
  shortDesc: string;
  icon: typeof FileText;
  group: 'convert' | 'studio';
}

const SIDEBAR_ITEMS: SidebarNavItem[] = [
  {
    id: 'word-pdf',
    label: 'Word ⇄ PDF',
    shortDesc: 'Konversi dokumen',
    icon: FileText,
    group: 'convert',
  },
  {
    id: 'image-pdf',
    label: 'Gambar ⇄ PDF',
    shortDesc: 'JPG, PNG & PDF',
    icon: FileImage,
    group: 'convert',
  },
  {
    id: 'collage-pdf',
    label: 'Kolase PDF',
    shortDesc: 'Grid 1 halaman',
    icon: Layers,
    group: 'convert',
  },
  {
    id: 'merge-split',
    label: 'Gabung & Pecah',
    shortDesc: 'Susun halaman',
    icon: FileSpreadsheet,
    group: 'convert',
  },
  {
    id: 'compress-pdf',
    label: 'Kompres PDF',
    shortDesc: 'Perkecil ukuran',
    icon: FileDown,
    group: 'studio',
  },
  {
    id: 'scan-pdf',
    label: 'Scan PDF',
    shortDesc: 'Kamera & sudut',
    icon: ScanLine,
    group: 'studio',
  },
  {
    id: 'pdf-editor',
    label: 'Edit PDF',
    shortDesc: 'Teks & stiker',
    icon: PenTool,
    group: 'studio',
  },
];

export const WORKSPACE_MODE_META: Record<
  WorkspaceMode,
  { label: string; subtitle: string; icon: typeof FileText }
> = {
  'word-pdf': {
    label: 'Word ⇄ PDF',
    subtitle: 'Konversi Word & PDF dua arah',
    icon: FileText,
  },
  'image-pdf': {
    label: 'Gambar ⇄ PDF',
    subtitle: 'Ubah gambar ke PDF atau ekstrak halaman',
    icon: FileImage,
  },
  'collage-pdf': {
    label: 'Kolase PDF',
    subtitle: 'Tata banyak gambar dalam satu halaman',
    icon: Layers,
  },
  'merge-split': {
    label: 'Gabung & Pecah',
    subtitle: 'Gabungkan, duplikat, atau pecah berkas PDF',
    icon: FileSpreadsheet,
  },
  'compress-pdf': {
    label: 'Kompres PDF',
    subtitle: 'Optimalkan ukuran berkas PDF secara instan',
    icon: FileDown,
  },
  'scan-pdf': {
    label: 'Scan PDF',
    subtitle: 'Pemindai kamera, deteksi sudut & tanda tangan',
    icon: ScanLine,
  },
  'pdf-editor': {
    label: 'Edit PDF',
    subtitle: 'Sunting teks, gambar, stempel & hapus latar',
    icon: PenTool,
  },
};

export function WorkspaceSidebar({
  mode,
  onModeChange,
  allowedFeatures,
  isAdmin,
  planId = 'none',
  canUpgrade = false,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onBackToLanding,
  onOpenAdminPanel,
  onRequestUpgrade,
  onSignOut,
  onNotify,
}: WorkspaceSidebarProps) {
  const handleSelectItem = (item: SidebarNavItem, unlocked: boolean) => {
    if (unlocked) {
      onModeChange(item.id);
      onCloseMobile();
    } else {
      onCloseMobile();
      onNotify?.(
        'info',
        `Fitur ${item.label} belum aktif di paket Anda. Pilih paket sekali bayar via QRIS untuk membukanya.`
      );
      onRequestUpgrade?.();
    }
  };

  const convertItems = SIDEBAR_ITEMS.filter((i) => i.group === 'convert');
  const studioItems = SIDEBAR_ITEMS.filter((i) => i.group === 'studio');

  const renderGroup = (title: string, items: SidebarNavItem[], isCollapsed: boolean) => (
    <div className="space-y-1">
      {!isCollapsed ? (
        <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {title}
        </div>
      ) : (
        <div className="mx-3 my-1.5 border-t border-slate-200 dark:border-slate-800" />
      )}
      {items.map((item) => {
        const Icon = item.icon;
        const active = mode === item.id;
        const unlocked = isAdmin || allowedFeatures.includes(item.id);

        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelectItem(item, unlocked)}
            title={
              isCollapsed
                ? unlocked
                  ? `${item.label} — ${item.shortDesc}`
                  : `${item.label} (Upgrade paket)`
                : undefined
            }
            className={`group relative w-full flex items-center transition-colors rounded-xl ${
              isCollapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2 text-left'
            } ${
              active
                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold'
                : unlocked
                ? 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
            }`}
          >
            {active && !isCollapsed && (
              <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-blue-600 dark:bg-blue-400" />
            )}

            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                active
                  ? 'bg-blue-600 text-white shadow-xs'
                  : unlocked
                  ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 group-hover:bg-white dark:group-hover:bg-slate-800'
                  : 'bg-slate-100/70 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
            </span>

            {!isCollapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="text-xs leading-tight truncate">{item.label}</div>
                  <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate mt-0.5 font-normal">
                    {item.shortDesc}
                  </div>
                </div>
                {!unlocked && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
              </>
            )}

            {isCollapsed && !unlocked && (
              <Lock className="w-2.5 h-2.5 text-slate-400 absolute bottom-1.5 right-2.5" />
            )}
          </button>
        );
      })}
    </div>
  );

  const planBadgeLabel = isAdmin ? 'Akses Admin Utama' : getPlanDisplayName(planId);

  return (
    <>
      {/* Desktop Persistent Collapsible Left Sidebar */}
      <aside
        aria-label="Navigasi Modul Workspace"
        className={`hidden md:flex flex-col shrink-0 md:sticky md:top-14 md:h-[calc(100vh-3.5rem)] lg:static lg:h-full border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] transition-[width] duration-200 ease-out select-none ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        {/* Navigation Groups */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-3">
          {renderGroup('Konversi & Tata Letak', convertItems, collapsed)}
          {renderGroup('Optimasi, Scan & Edit', studioItems, collapsed)}
        </nav>

        {/* Sidebar Bottom Status & Collapse Toggle */}
        <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0 bg-slate-50/60 dark:bg-slate-900/40">
          {!collapsed && (
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Lisensi Aktif
                </span>
                <span className="text-[10px] font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                  {isAdmin ? '7/7' : `${allowedFeatures.length}/7`}
                </span>
              </div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                {planBadgeLabel}
              </div>
              {canUpgrade && onRequestUpgrade && (
                <button
                  type="button"
                  onClick={onRequestUpgrade}
                  className="w-full inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold transition-colors"
                >
                  <span>Upgrade Lifetime</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {collapsed && canUpgrade && onRequestUpgrade && (
            <button
              type="button"
              onClick={onRequestUpgrade}
              title="Upgrade Paket Lifetime"
              className="w-full h-9 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center transition-colors"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Luaskan Sidebar' : 'Ciutkan Sidebar'}
            aria-label={collapsed ? 'Luaskan Sidebar' : 'Ciutkan Sidebar'}
            className={`w-full flex items-center gap-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium transition-colors ${
              collapsed ? 'justify-center px-0' : 'justify-between px-3'
            }`}
          >
            {!collapsed && <span>Ciutkan Sidebar</span>}
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4 shrink-0" />
            ) : (
              <PanelLeftClose className="w-4 h-4 shrink-0" />
            )}
          </button>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              title="Keluar Akun"
              aria-label="Keluar Akun"
              className={`w-full flex items-center gap-2 py-2 rounded-xl border border-red-200/80 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-600 dark:text-red-400 text-xs font-semibold transition-colors ${
                collapsed ? 'justify-center px-0' : 'justify-between px-3'
              }`}
            >
              {!collapsed && <span>Keluar Akun</span>}
              <LogOut className="w-4 h-4 shrink-0" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Slide-Over Workspace Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Menu Workspace Mobile"
            className="relative z-10 w-72 max-w-[85vw] h-full bg-white dark:bg-[#0D1320] border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <HsnLogo className="w-8 h-8 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    HSN PDF Work
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {planBadgeLabel}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Tutup menu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4">
              {renderGroup('Konversi & Tata Letak', convertItems, false)}
              {renderGroup('Optimasi, Scan & Edit', studioItems, false)}
            </nav>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0 bg-slate-50/70 dark:bg-slate-900/40">
              {canUpgrade && onRequestUpgrade && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    onRequestUpgrade();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Upgrade Paket Lifetime</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                {onBackToLanding && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onBackToLanding();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
                  >
                    <Home className="w-3.5 h-3.5" />
                    <span>Beranda</span>
                  </button>
                )}
                {isAdmin && onOpenAdminPanel && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMobile();
                      onOpenAdminPanel();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs font-semibold"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>Admin</span>
                  </button>
                )}
              </div>

              {onSignOut && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseMobile();
                    onSignOut();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-xl border border-red-200/80 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/60 text-red-600 dark:text-red-400 text-xs font-semibold transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar Akun</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
