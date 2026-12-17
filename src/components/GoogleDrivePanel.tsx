import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  CheckSquare,
  ChevronRight,
  Download,
  FileImage,
  FileText,
  Folder,
  FolderPlus,
  GripVertical,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceMode } from '../types/pdf';
import {
  createAppDriveFolder,
  downloadDriveFileAsBrowserFile,
  DRIVE_DRAG_MIME,
  DriveFileFilter,
  DriveFileItem,
  DriveSection,
  DriveTargetFolder,
  getDriveAccessToken,
  initDriveAuth,
  listDriveFiles,
  listSharedDrives,
  openGoogleDrivePicker,
  resolveEffectiveDriveItem,
  SharedDriveItem,
  signInGoogleDrive,
  signOutGoogleDrive,
} from '../utils/googleDrive';
import { formatFileSize } from '../utils/paperSizes';

interface GoogleDrivePanelProps {
  open: boolean;
  onClose: () => void;
  activeMode: WorkspaceMode;
  refreshKey: number;
  onFolderChange: (folder: DriveTargetFolder) => void;
  onImportFiles: (files: File[]) => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface FolderCrumb {
  id: string | undefined;
  name: string;
  driveId?: string;
}

interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const SECTION_ROOT_LABEL: Record<DriveSection, string> = {
  'my-drive': 'Drive Saya',
  'shared-with-me': 'Dibagikan',
  'shared-drives': 'Drive Bersama',
};

function rectsIntersect(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number }
): boolean {
  return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

export function GoogleDrivePanel({
  open,
  onClose,
  activeMode,
  refreshKey,
  onFolderChange,
  onImportFiles,
  onNotify,
}: GoogleDrivePanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [section, setSection] = useState<DriveSection>('my-drive');
  const [filter, setFilter] = useState<DriveFileFilter>(() =>
    activeMode === 'pdf-editor' ? 'pdf' : 'all'
  );
  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([
    { id: undefined, name: 'Drive Saya' },
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [sharedDrives, setSharedDrives] = useState<SharedDriveItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [openingPicker, setOpeningPicker] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [importingIds, setImportingIds] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Mouse drag-box (marquee) selection state
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const itemRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const justFinishedMarqueeRef = useRef(false);

  const activeCrumb = breadcrumbs[breadcrumbs.length - 1];
  const currentFolderId = activeCrumb?.id;
  const currentDriveId = activeCrumb?.driveId;
  const isSearching = appliedSearch.trim().length > 0;
  const isSharedDrivesListRoot =
    !isSearching && section === 'shared-drives' && !currentFolderId && !currentDriveId;

  const selectableFiles = useMemo(
    () => files.filter((f) => !resolveEffectiveDriveItem(f).isFolder),
    [files]
  );

  // Debounce live search while typing (320ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(searchInput.trim());
    }, 320);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const unsub = initDriveAuth(
      (authedUser, accessToken) => {
        setUser(authedUser);
        setToken(accessToken);
        setNeedsAuth(false);
      },
      () => {
        setToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  const switchSection = (nextSection: DriveSection) => {
    setSection(nextSection);
    setSearchInput('');
    setAppliedSearch('');
    setSelectedIds([]);
    setLastClickedId(null);
    setBreadcrumbs([{ id: undefined, name: SECTION_ROOT_LABEL[nextSection] }]);
  };

  const fetchContent = useCallback(
    async (append = false, pageTok?: string) => {
      const activeToken = token || getDriveAccessToken();
      if (!activeToken) {
        setNeedsAuth(true);
        return;
      }

      setLoading(true);
      setErrorMsg(null);
      try {
        if (isSharedDrivesListRoot) {
          const drives = await listSharedDrives(activeToken);
          setSharedDrives(drives);
          setFiles([]);
          setNextPageToken(undefined);
          return;
        }

        const res = await listDriveFiles({
          token: activeToken,
          section,
          filter,
          folderId: currentFolderId,
          driveId: currentDriveId,
          searchQuery: appliedSearch,
          pageToken: pageTok,
        });
        setFiles((prev) => (append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
          setToken(null);
          setNeedsAuth(true);
          onNotify('info', 'Sesi Google Drive berakhir. Silakan masuk kembali.');
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat file Google Drive.');
        }
      } finally {
        setLoading(false);
      }
    },
    [
      appliedSearch,
      currentDriveId,
      currentFolderId,
      filter,
      isSharedDrivesListRoot,
      onNotify,
      section,
      token,
    ]
  );

  // Report currently open folder path to App so direct uploads land right inside it
  useEffect(() => {
    if (!activeCrumb?.id && section !== 'my-drive') {
      onFolderChange({
        id: undefined,
        name: 'Drive Saya',
        pathLabel: 'Drive Saya (buka folder tujuan untuk mengunggah ke folder berbagi)',
      });
      return;
    }

    onFolderChange({
      id: activeCrumb?.id,
      name: activeCrumb?.name || 'Drive Saya',
      pathLabel: breadcrumbs.map((b) => b.name).join(' / '),
      driveId: activeCrumb?.driveId,
    });
  }, [activeCrumb, breadcrumbs, onFolderChange, section]);

  useEffect(() => {
    if (open && !needsAuth && token) {
      void fetchContent(false);
    }
  }, [
    open,
    needsAuth,
    token,
    section,
    filter,
    currentFolderId,
    currentDriveId,
    appliedSearch,
    refreshKey,
    fetchContent,
  ]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setErrorMsg(null);
    try {
      const res = await signInGoogleDrive();
      setUser(res.user);
      setToken(res.accessToken);
      setNeedsAuth(false);
      onNotify('success', `Terhubung ke Google Drive (${res.user.email || res.user.displayName}).`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal masuk ke Google. Pastikan pop-up diizinkan.';
      setErrorMsg(message);
      onNotify('error', 'Login Google Drive dibatalkan atau gagal.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await signOutGoogleDrive();
    setUser(null);
    setToken(null);
    setFiles([]);
    setSharedDrives([]);
    setSelectedIds([]);
    setLastClickedId(null);
    setNeedsAuth(true);
    onNotify('info', 'Koneksi Google Drive diputus.');
  };

  const handleOpenPicker = async () => {
    const activeToken = token || getDriveAccessToken();
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }
    setOpeningPicker(true);
    setErrorMsg(null);
    try {
      const picked = await openGoogleDrivePicker({ token: activeToken, filter });
      if (picked.length === 0) return;
      setFiles((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const additions = picked.filter((item) => !existing.has(item.id));
        return [...additions, ...prev];
      });
      await handleImportItems(picked);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memilih file lewat Google Drive Picker.';
      setErrorMsg(message);
      onNotify('error', message);
    } finally {
      setOpeningPicker(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeToken = token || getDriveAccessToken();
    if (!activeToken || !newFolderName.trim()) return;
    setCreatingFolder(true);
    setErrorMsg(null);
    try {
      const folder = await createAppDriveFolder({
        token: activeToken,
        folderName: newFolderName.trim(),
        parentId: currentFolderId,
      });
      setNewFolderName('');
      setShowNewFolderInput(false);
      setFiles((prev) => [folder, ...prev]);
      onNotify('success', `Folder "${folder.name}" berhasil dibuat di Google Drive.`);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        setToken(null);
        setNeedsAuth(true);
      } else {
        onNotify('error', err instanceof Error ? err.message : 'Gagal membuat folder.');
      }
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleOpenFolder = (item: DriveFileItem) => {
    const resolved = resolveEffectiveDriveItem(item);
    const nextCrumb: FolderCrumb = {
      id: resolved.id,
      name: item.name,
      driveId: item.driveId || currentDriveId,
    };

    if (isSearching) {
      setSearchInput('');
      setAppliedSearch('');
      setBreadcrumbs([
        { id: undefined, name: SECTION_ROOT_LABEL[section] },
        nextCrumb,
      ]);
    } else {
      setBreadcrumbs((prev) => [...prev, nextCrumb]);
    }
    setSelectedIds([]);
    setLastClickedId(null);
  };

  const handleOpenSharedDrive = (drive: SharedDriveItem) => {
    setSearchInput('');
    setAppliedSearch('');
    setSelectedIds([]);
    setLastClickedId(null);
    setBreadcrumbs([
      { id: undefined, name: 'Drive Bersama' },
      { id: drive.id, name: drive.name, driveId: drive.id },
    ]);
  };

  const handleImportItems = async (itemsToImport: DriveFileItem[]) => {
    const activeToken = token || getDriveAccessToken();
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }

    const validItems = itemsToImport.filter((f) => !resolveEffectiveDriveItem(f).isFolder);
    if (validItems.length === 0) return;

    const busyMap: Record<string, boolean> = {};
    validItems.forEach((f) => {
      busyMap[f.id] = true;
    });
    setImportingIds((prev) => ({ ...prev, ...busyMap }));

    try {
      const downloaded: File[] = [];
      for (const item of validItems) {
        const file = await downloadDriveFileAsBrowserFile(activeToken, item);
        downloaded.push(file);
      }
      await onImportFiles(downloaded);
      setSelectedIds([]);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        setToken(null);
        setNeedsAuth(true);
        onNotify('error', 'Sesi Google Drive berakhir. Silakan masuk kembali.');
      } else {
        onNotify('error', err instanceof Error ? err.message : 'Gagal mengimpor file Google Drive.');
      }
    } finally {
      setImportingIds((prev) => {
        const next = { ...prev };
        validItems.forEach((f) => delete next[f.id]);
        return next;
      });
    }
  };

  const handleItemSelectClick = (
    id: string,
    e?: React.MouseEvent
  ) => {
    if (justFinishedMarqueeRef.current) return;

    if (e?.shiftKey && lastClickedId) {
      const order = selectableFiles.map((f) => f.id);
      const startIdx = order.indexOf(lastClickedId);
      const endIdx = order.indexOf(id);
      if (startIdx !== -1 && endIdx !== -1) {
        const low = Math.min(startIdx, endIdx);
        const high = Math.max(startIdx, endIdx);
        const rangeIds = order.slice(low, high + 1);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        setLastClickedId(id);
        return;
      }
    }

    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setLastClickedId(id);
  };

  // Mouse drag-box (marquee) selection handler on the scrollable Drive file list
  const handleListPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || selectableFiles.length === 0) return;

    const target = e.target as HTMLElement;
    // Let buttons, links, drag-handles, and already-selected draggable rows behave naturally
    if (
      target.closest('button') ||
      target.closest('[data-drag-handle="true"]') ||
      target.closest('[data-draggable-selected="true"]')
    ) {
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const baseSelection = additive ? [...selectedIds] : [];
    let isDraggingBox = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!isDraggingBox) {
        if (Math.hypot(dx, dy) < 5) return;
        isDraggingBox = true;
      }

      const left = Math.min(startX, moveEvent.clientX);
      const top = Math.min(startY, moveEvent.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      setMarqueeRect({ left, top, width, height });

      const selBox = { left, right: left + width, top, bottom: top + height };
      const hitIds: string[] = [];
      itemRowRefs.current.forEach((el, itemId) => {
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rectsIntersect(selBox, rect)) {
          hitIds.push(itemId);
        }
      });

      if (additive) {
        setSelectedIds(Array.from(new Set([...baseSelection, ...hitIds])));
      } else {
        setSelectedIds(hitIds);
      }
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      if (isDraggingBox) {
        setMarqueeRect(null);
        justFinishedMarqueeRef.current = true;
        setTimeout(() => {
          justFinishedMarqueeRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const handleDragStartItem = (e: React.DragEvent, item: DriveFileItem) => {
    const payload =
      selectedIds.length > 1 && selectedIds.includes(item.id)
        ? files.filter(
            (f) => selectedIds.includes(f.id) && !resolveEffectiveDriveItem(f).isFolder
          )
        : [item];

    e.dataTransfer.setData(DRIVE_DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  if (!open) return null;

  return (
    <aside className="w-full lg:w-[325px] xl:w-[345px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f1624] flex flex-col max-h-[58vh] lg:max-h-none min-h-0 lg:h-full lg:overflow-hidden z-20">
      {/* Panel Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <svg
            aria-hidden="true"
            viewBox="0 0 87.3 78"
            className="w-4 h-4 shrink-0"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"
              fill="#0066da"
            />
            <path
              d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z"
              fill="#00ac47"
            />
            <path
              d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
              fill="#ea4335"
            />
            <path
              d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"
              fill="#00832d"
            />
            <path
              d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
              fill="#2684fc"
            />
            <path
              d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
              fill="#ffba00"
            />
          </svg>
          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
            Google Drive
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!needsAuth && (
            <>
              <button
                type="button"
                onClick={() => void fetchContent(false)}
                title="Muat ulang daftar"
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Keluar dari Google Drive"
                className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel Google Drive"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Unauthenticated View */}
      {needsAuth ? (
        <div className="flex-1 p-5 flex flex-col items-center justify-center text-center space-y-4">
          <div className="space-y-1.5 max-w-[260px]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Seret & Unggah Langsung ke Google Drive
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Hubungkan akun Google Anda untuk membuka Drive Saya, file/folder yang dibagikan, serta Drive Bersama.
            </p>
          </div>

          <button
            type="button"
            disabled={isLoggingIn}
            onClick={() => void handleLogin()}
            className="inline-flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#1f1f1f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-xs text-sm font-medium transition-colors whitespace-nowrap"
          >
            {isLoggingIn ? (
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            ) : (
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-4 h-4 shrink-0"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
            )}
            <span>Sign in with Google</span>
          </button>

          {errorMsg && (
            <p className="text-xs text-red-600 dark:text-red-400 max-w-[260px]">{errorMsg}</p>
          )}

          <p className="text-[11px] text-slate-400 dark:text-slate-500 max-w-[250px] leading-relaxed">
            Seret file dari folder Drive ke kanvas, atau unggah hasil PDF/Word/gambar langsung ke folder yang sedang dibuka.
          </p>
        </div>
      ) : (
        <>
          {/* Account, Search, Drive Location Tabs & File Filter */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            {user && (
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {user.email || user.displayName}
                </p>
                {section === 'my-drive' && (
                  <button
                    type="button"
                    onClick={() => setShowNewFolderInput((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                  >
                    <FolderPlus className="w-3 h-3" />
                    <span>Folder Baru</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={openingPicker}
              onClick={() => void handleOpenPicker()}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors shadow-xs"
            >
              {openingPicker ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Folder className="w-3.5 h-3.5" />
              )}
              <span>
                {openingPicker ? 'Membuka Google Picker...' : 'Pilih File dari Google Drive'}
              </span>
            </button>

            {showNewFolderInput && (
              <form onSubmit={(e) => void handleCreateFolder(e)} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nama folder baru..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="submit"
                  disabled={creatingFolder || !newFolderName.trim()}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium shrink-0"
                >
                  {creatingFolder ? '...' : 'Buat'}
                </button>
              </form>
            )}

            {/* Live Search Box */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedSearch(searchInput.trim());
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Cari folder, gambar, PDF, Word..."
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => {
                      setSearchInput('');
                      setAppliedSearch('');
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shrink-0"
              >
                Cari
              </button>
            </form>

            {/* Drive Section Tabs: My Drive | Shared with Me | Shared Drives */}
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(
                [
                  { id: 'my-drive', label: 'Drive Saya' },
                  { id: 'shared-with-me', label: 'Dibagikan' },
                  { id: 'shared-drives', label: 'Bersama' },
                ] as Array<{ id: DriveSection; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchSection(tab.id)}
                  className={`py-1 px-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap truncate ${
                    section === tab.id && !isSearching
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* File Type Filter */}
            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <span className="text-slate-500 dark:text-slate-400 shrink-0">Jenis:</span>
              <div className="flex items-center gap-0.5">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'images', label: 'Gambar' },
                    { id: 'pdf', label: 'PDF' },
                    { id: 'word', label: 'Word' },
                  ] as Array<{ id: DriveFileFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setFilter(tab.id);
                      setSelectedIds([]);
                      setLastClickedId(null);
                    }}
                    className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
                      filter === tab.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Search Context OR Folder Breadcrumbs */}
            {isSearching ? (
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 pt-0.5">
                <span className="truncate">
                  Hasil seluruh Drive untuk &ldquo;{appliedSearch}&rdquo;
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                  }}
                  className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  Kembali
                </button>
              </div>
            ) : (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center gap-1 overflow-x-auto text-[11px] text-slate-500 dark:text-slate-400">
                  {breadcrumbs.map((crumb, idx) => (
                    <React.Fragment key={`${crumb.id || 'root'}-${idx}`}>
                      {idx > 0 && <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />}
                      <button
                        type="button"
                        onClick={() => {
                          setBreadcrumbs((prev) => prev.slice(0, idx + 1));
                          setSelectedIds([]);
                        }}
                        className={`whitespace-nowrap hover:text-blue-600 dark:hover:text-blue-400 ${
                          idx === breadcrumbs.length - 1
                            ? 'font-semibold text-slate-800 dark:text-slate-200'
                            : ''
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                    {!activeCrumb?.id && section !== 'my-drive'
                      ? 'Buka folder tujuan untuk unggah langsung'
                      : `Target unggah: ${activeCrumb?.name || 'Drive Saya'}`}
                  </p>
                  {selectableFiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          selectedIds.length === selectableFiles.length
                            ? []
                            : selectableFiles.map((f) => f.id)
                        )
                      }
                      className="text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                    >
                      {selectedIds.length === selectableFiles.length
                        ? 'Batal semua'
                        : 'Pilih semua'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Marquee instruction hint */}
          {selectableFiles.length > 0 && (
            <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
              <span className="truncate">
                Seret kotak mouse untuk seleksi cepat · Shift+Klik rentang
              </span>
            </div>
          )}

          {/* File / Folder / Shared Drives List — supports Mouse Drag-Box Selection */}
          <div
            ref={listContainerRef}
            onPointerDown={handleListPointerDown}
            className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5 select-none relative"
          >
            {errorMsg && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            {loading && files.length === 0 && sharedDrives.length === 0 ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <span>
                  {isSearching ? 'Mencari di seluruh Google Drive...' : 'Memuat isi Google Drive...'}
                </span>
              </div>
            ) : isSharedDrivesListRoot ? (
              sharedDrives.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <p className="font-medium text-slate-700 dark:text-slate-300">
                    Tidak ada Drive Bersama
                  </p>
                  <p className="leading-relaxed">
                    Akun Anda belum memiliki Shared Drive tim. Untuk folder atau file yang dibagikan perorangan, buka tab{' '}
                    <button
                      type="button"
                      onClick={() => switchSection('shared-with-me')}
                      className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      Dibagikan
                    </button>
                    .
                  </p>
                </div>
              ) : (
                sharedDrives.map((drive) => (
                  <button
                    key={drive.id}
                    type="button"
                    onClick={() => handleOpenSharedDrive(drive)}
                    className="w-full flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition-colors"
                  >
                    <HardDrive className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {drive.name}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Drive Bersama
                      </p>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))
              )
            ) : files.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
                <p>
                  {isSearching
                    ? `Tidak ditemukan folder atau file untuk "${appliedSearch}".`
                    : 'Klik tombol "Pilih File dari Google Drive" di atas untuk mengambil PDF, gambar, atau Word langsung dari seluruh Drive Anda.'}
                </p>
                {filter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    Tampilkan semua jenis file
                  </button>
                )}
              </div>
            ) : (
              files.map((item) => {
                const resolved = resolveEffectiveDriveItem(item);
                const isSelected = selectedIds.includes(item.id);
                const isBusy = Boolean(importingIds[item.id]);

                if (resolved.isFolder) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleOpenFolder(item)}
                      className="w-full flex items-center gap-2.5 p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-left transition-colors"
                    >
                      <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {item.name}
                        </p>
                        {(item.shared || resolved.isShortcut) && (
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                            {item.shared && (
                              <>
                                <Users className="w-2.5 h-2.5 inline" />
                                <span>Folder dibagikan</span>
                              </>
                            )}
                            {item.shared && resolved.isShortcut && <span aria-hidden="true">·</span>}
                            {resolved.isShortcut && <span>Pintasan</span>}
                          </p>
                        )}
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                  );
                }

                const typeLabel = resolved.isPdf
                  ? 'PDF'
                  : resolved.isGoogleDoc
                  ? 'Google Docs'
                  : resolved.isWord
                  ? 'Word'
                  : 'Gambar';

                return (
                  <div
                    key={item.id}
                    ref={(el) => {
                      if (el) itemRowRefs.current.set(item.id, el);
                      else itemRowRefs.current.delete(item.id);
                    }}
                    draggable={isSelected}
                    data-draggable-selected={isSelected ? 'true' : undefined}
                    onDragStart={(e) => handleDragStartItem(e, item)}
                    onClick={(e) => handleItemSelectClick(item.id, e)}
                    className={`group flex items-center gap-2 p-2 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/75 dark:bg-blue-950/40 cursor-grab active:cursor-grabbing'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:border-blue-400/70 cursor-pointer'
                    }`}
                    title={
                      isSelected
                        ? 'Seret ke kanvas untuk mengimpor semua yang dipilih'
                        : 'Klik untuk memilih, atau seret kotak mouse untuk seleksi banyak'
                    }
                  >
                    {/* Always-draggable grip handle so even unselected items can be dragged directly */}
                    <span
                      draggable
                      data-drag-handle="true"
                      onDragStart={(e) => {
                        e.stopPropagation();
                        handleDragStartItem(e, item);
                      }}
                      title="Seret langsung ke kanvas"
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-grab active:cursor-grabbing py-1"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleItemSelectClick(item.id, e);
                      }}
                      aria-label={`Pilih ${item.name}`}
                      className="text-slate-400 hover:text-blue-600 shrink-0"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <div className="w-9 h-9 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center pointer-events-none">
                      {item.thumbnailLink ? (
                        <img
                          src={item.thumbnailLink}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : resolved.isPdf ? (
                        <FileText className="w-4 h-4 text-red-500" />
                      ) : resolved.isWord ? (
                        <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      ) : (
                        <FileImage className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 pointer-events-none">
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {item.name}
                      </p>
                      <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                        {typeLabel}
                        {item.size ? ` · ${formatFileSize(Number(item.size))}` : ''}
                        {item.shared ? ' · Dibagikan' : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleImportItems([item]);
                      }}
                      title="Impor ke kanvas"
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-600 hover:text-white hover:border-blue-600 transition-colors shrink-0"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })
            )}

            {nextPageToken && !isSharedDrivesListRoot && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void fetchContent(true, nextPageToken)}
                className="w-full py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {loading ? 'Memuat...' : 'Muat Lebih Banyak'}
              </button>
            )}
          </div>

          {/* Floating Mouse Marquee Selection Overlay */}
          {marqueeRect && (
            <div
              className="fixed z-50 pointer-events-none border border-blue-500 bg-blue-500/15 dark:bg-blue-400/20 rounded-xs"
              style={{
                left: marqueeRect.left,
                top: marqueeRect.top,
                width: marqueeRect.width,
                height: marqueeRect.height,
              }}
            />
          )}

          {/* Multi-select Import Footer */}
          {selectedIds.length > 0 && (
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 font-semibold">
                  {selectedIds.length} dipilih
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Reset
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleImportItems(files.filter((f) => selectedIds.includes(f.id)))
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Impor ({selectedIds.length})</span>
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}

