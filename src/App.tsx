import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Lock, QrCode, X } from 'lucide-react';
import { AdSenseBanner } from './components/AdSenseBanner';
import { AdminDashboard } from './components/AdminDashboard';
import { CollagePdfWorkspace } from './components/CollagePdfWorkspace';
import { CompressPdfWorkspace } from './components/CompressPdfWorkspace';
import {
  DriveUploadConfirmModal,
  PendingDriveUpload,
} from './components/DriveUploadConfirmModal';
import { GoogleDrivePanel } from './components/GoogleDrivePanel';
import { Header } from './components/Header';
import { ImageToPdfWorkspace } from './components/ImageToPdfWorkspace';
import { LandingPage } from './components/LandingPage';
import {
  MergeSplitPdfWorkspace,
  MergeSplitSubMode,
} from './components/MergeSplitPdfWorkspace';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PdfEditorWorkspace } from './components/PdfEditorWorkspace';
import { PdfToImageWorkspace } from './components/PdfToImageWorkspace';
import { QrisCheckoutModal } from './components/QrisCheckoutModal';
import { ScanPdfWorkspace } from './components/ScanPdfWorkspace';
import { WordPdfWorkspace } from './components/WordPdfWorkspace';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { formatIdr, getFeatureLabel, PaidPlanId } from './config/plans';
import { useAuth } from './contexts/AuthContext';
import { ToastMessage, UploadedImage, WorkspaceMode } from './types/pdf';
import {
  DriveTargetFolder,
  ROOT_DRIVE_FOLDER,
  uploadFileToDriveFolder,
} from './utils/googleDrive';
import { createId, readImageFiles } from './utils/imageLoader';

type AppView = 'landing' | 'workspace' | 'admin';

export default function App() {
  const {
    authReady,
    firebaseUser,
    account,
    accountLoading,
    isAdmin,
    isActiveUser,
    allowedFeatures,
    unreadAdminNotifications,
    signOutAccount,
  } = useAuth();

  const [view, setView] = useState<AppView>('landing');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutPlanId, setCheckoutPlanId] = useState<PaidPlanId>('pro');

  const [mode, setMode] = useState<WorkspaceMode>('image-pdf');
  const [imagePdfDir, setImagePdfDir] = useState<'image-to-pdf' | 'pdf-to-image'>('image-to-pdf');
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hsn-workspace-sidebar-collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [driveOpen, setDriveOpen] = useState(false);
  const [activeDriveFolder, setActiveDriveFolder] =
    useState<DriveTargetFolder>(ROOT_DRIVE_FOLDER);
  const [driveRefreshKey, setDriveRefreshKey] = useState(0);

  const [pendingUpload, setPendingUpload] = useState<PendingDriveUpload | null>(null);
  const [uploadingToDrive, setUploadingToDrive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    percent: number;
    label: string;
  } | null>(null);

  const [images, setImages] = useState<UploadedImage[]>([]);
  const [incomingCollageImages, setIncomingCollageImages] = useState<UploadedImage[]>([]);
  const [incomingCollageDriveFiles, setIncomingCollageDriveFiles] = useState<File[]>([]);
  const [incomingDrivePdf, setIncomingDrivePdf] = useState<File | null>(null);
  const [incomingWordDriveFile, setIncomingWordDriveFile] = useState<File | null>(null);
  const [incomingEditorDrivePdf, setIncomingEditorDrivePdf] = useState<File | null>(null);
  const [incomingEditorDriveImages, setIncomingEditorDriveImages] = useState<File[]>([]);
  const [mergeSplitSubMode, setMergeSplitSubMode] = useState<MergeSplitSubMode>('merge');
  const [incomingMergeSplitDriveFiles, setIncomingMergeSplitDriveFiles] = useState<File[]>([]);
  const [incomingCompressDrivePdf, setIncomingCompressDrivePdf] = useState<File | null>(null);
  const [incomingScanDriveImages, setIncomingScanDriveImages] = useState<File[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifBaselineReadyRef = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#111827' : '#ffffff');
    }
    try {
      localStorage.setItem('hsn-pdf-theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage restrictions
    }
  }, [isDark]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = createId('toast');
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hsn-workspace-sidebar-collapsed', String(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Enforce Auth & Admin/Activation gates cleanly
  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser) {
      setView('landing');
      return;
    }
    if (view === 'admin' && !isAdmin) {
      setView('landing');
      return;
    }
    if (view === 'workspace' && !accountLoading && !isActiveUser) {
      setView('landing');
      return;
    }
  }, [authReady, firebaseUser, accountLoading, isAdmin, isActiveUser, view]);

  // Keep active workspace mode inside user's allowedFeatures
  useEffect(() => {
    if (isAdmin || allowedFeatures.length === 0) return;
    if (!allowedFeatures.includes(mode)) {
      setMode(allowedFeatures[0]);
    }
  }, [isAdmin, allowedFeatures, mode]);

  // Live toast alert for Admin whenever a new QRIS payment notification arrives
  useEffect(() => {
    if (!isAdmin) {
      seenNotifIdsRef.current.clear();
      notifBaselineReadyRef.current = false;
      return;
    }

    if (!notifBaselineReadyRef.current) {
      for (const n of unreadAdminNotifications) {
        seenNotifIdsRef.current.add(n.id);
      }
      notifBaselineReadyRef.current = true;
      if (unreadAdminNotifications.length > 0) {
        notify(
          'info',
          `Anda memiliki ${unreadAdminNotifications.length} notifikasi pembayaran QRIS baru yang menunggu aktivasi.`
        );
      }
      return;
    }

    for (const n of unreadAdminNotifications) {
      if (!seenNotifIdsRef.current.has(n.id)) {
        seenNotifIdsRef.current.add(n.id);
        notify(
          'info',
          `Pembayaran baru dari ${n.userName} (${n.planName} · ${formatIdr(n.amountIdr)}) menunggu aktivasi.`
        );
      }
    }
  }, [isAdmin, unreadAdminNotifications, notify]);

  const isFeatureUnlocked = useCallback(
    (feature: WorkspaceMode) => isAdmin || (isActiveUser && allowedFeatures.includes(feature)),
    [isAdmin, isActiveUser, allowedFeatures]
  );

  const handleOpenCheckout = useCallback((planId: PaidPlanId) => {
    setCheckoutPlanId(planId);
    setCheckoutOpen(true);
  }, []);

  const handleEnterWorkspace = useCallback(
    (initialMode?: WorkspaceMode, verifiedAccountActive = false) => {
      if (!verifiedAccountActive && (!firebaseUser || !isActiveUser)) {
        notify('info', 'Akun Anda belum diaktivasi admin. Pilih paket dan bayar via QRIS.');
        return;
      }
      const target =
        initialMode && (verifiedAccountActive || isFeatureUnlocked(initialMode))
          ? initialMode
          : allowedFeatures[0] ?? 'word-pdf';
      setMode(target);
      setView('workspace');
    },
    [firebaseUser, isActiveUser, isFeatureUnlocked, allowedFeatures, notify]
  );

  const handleSendToCollage = useCallback(
    (imgs: UploadedImage[]) => {
      if (!isFeatureUnlocked('collage-pdf')) {
        notify('info', 'Fitur Kolase tersedia mulai Paket Profesional. Silakan upgrade via QRIS.');
        handleOpenCheckout('pro');
        return;
      }
      setIncomingCollageImages(imgs);
      setMode('collage-pdf');
    },
    [isFeatureUnlocked, notify, handleOpenCheckout]
  );

  const handleConsumeIncoming = useCallback(() => {
    setIncomingCollageImages([]);
  }, []);

  const handleConsumeCollageDriveFiles = useCallback(() => {
    setIncomingCollageDriveFiles([]);
  }, []);

  const handleConsumeDrivePdf = useCallback(() => {
    setIncomingDrivePdf(null);
  }, []);

  const handleConsumeWordDriveFile = useCallback(() => {
    setIncomingWordDriveFile(null);
  }, []);

  const handleConsumeEditorDrivePdf = useCallback(() => {
    setIncomingEditorDrivePdf(null);
  }, []);

  const handleConsumeEditorDriveImages = useCallback(() => {
    setIncomingEditorDriveImages([]);
  }, []);

  const handleConsumeMergeSplitDriveFiles = useCallback(() => {
    setIncomingMergeSplitDriveFiles([]);
  }, []);

  const handleConsumeCompressDrivePdf = useCallback(() => {
    setIncomingCompressDrivePdf(null);
  }, []);

  const handleConsumeScanDriveImages = useCallback(() => {
    setIncomingScanDriveImages([]);
  }, []);

  const handleFolderChange = useCallback((folder: DriveTargetFolder) => {
    setActiveDriveFolder((prev) =>
      prev.id === folder.id && prev.pathLabel === folder.pathLabel ? prev : folder
    );
  }, []);

  const handleImportFromDrive = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      const docxFile = files.find(
        (f) =>
          f.name.toLowerCase().endsWith('.docx') ||
          f.type.includes('wordprocessingml')
      );
      const pdfFile = files.find(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      const imageFiles = files.filter(
        (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)
      );

      if (mode === 'word-pdf') {
        if (!isFeatureUnlocked('word-pdf')) {
          notify('info', 'Fitur Word ⇄ PDF belum aktif di paket Anda.');
          return;
        }
        if (docxFile) {
          setIncomingWordDriveFile(docxFile);
        } else if (pdfFile) {
          setIncomingWordDriveFile(pdfFile);
        } else {
          notify('info', 'Pilih file Word (.docx), Google Docs, atau PDF untuk mode Word ⇄ PDF.');
        }
        return;
      }

      if (mode === 'pdf-editor') {
        if (!isFeatureUnlocked('pdf-editor')) {
          notify('info', 'Fitur Edit PDF belum aktif di paket Anda.');
          return;
        }
        if (pdfFile) {
          setIncomingEditorDrivePdf(pdfFile);
        }
        if (imageFiles.length > 0) {
          setIncomingEditorDriveImages(imageFiles);
        }
        if (!pdfFile && imageFiles.length === 0) {
          notify('info', 'Pilih file PDF atau gambar untuk ditempel ke Editor PDF.');
        }
        return;
      }

      if (mode === 'merge-split') {
        if (!isFeatureUnlocked('merge-split')) {
          notify('info', 'Fitur Gabung & Pecah belum aktif di paket Anda.');
          return;
        }
        if (mergeSplitSubMode === 'merge') {
          const valid = files.filter(
            (f) =>
              f.type === 'application/pdf' ||
              f.name.toLowerCase().endsWith('.pdf') ||
              f.type.startsWith('image/') ||
              /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)
          );
          if (valid.length > 0) {
            setIncomingMergeSplitDriveFiles(valid);
          } else {
            notify('info', 'Pilih file PDF (.pdf) atau gambar untuk digabungkan.');
          }
        } else {
          const pdfFiles = files.filter(
            (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
          );
          if (pdfFiles.length > 0) {
            setIncomingMergeSplitDriveFiles(pdfFiles);
          } else {
            notify('info', 'Pilih file PDF (.pdf) untuk dipecah.');
          }
        }
        return;
      }

      if (mode === 'compress-pdf') {
        if (!isFeatureUnlocked('compress-pdf')) {
          notify('info', 'Fitur Kompres PDF belum aktif di paket Anda.');
          return;
        }
        if (pdfFile) {
          setIncomingCompressDrivePdf(pdfFile);
        } else {
          notify('info', 'Pilih file PDF (.pdf) untuk dikompres.');
        }
        return;
      }

      if (mode === 'scan-pdf') {
        if (!isFeatureUnlocked('scan-pdf')) {
          notify('info', 'Fitur Scan PDF belum aktif di paket Anda.');
          return;
        }
        if (imageFiles.length > 0) {
          setIncomingScanDriveImages(imageFiles);
        } else {
          notify('info', 'Pilih foto dokumen (JPG, PNG, WebP) untuk dipindai.');
        }
        return;
      }

      if (mode === 'image-pdf' && imagePdfDir === 'pdf-to-image') {
        if (pdfFile) {
          setIncomingDrivePdf(pdfFile);
          return;
        }
        if (imageFiles.length > 0) {
          setImagePdfDir('image-to-pdf');
          const loaded = await readImageFiles(imageFiles);
          if (loaded.length > 0) {
            setImages((prev) => [...prev, ...loaded]);
            notify('success', `${loaded.length} gambar diimpor dari Google Drive.`);
          }
          return;
        }
        if (docxFile && isFeatureUnlocked('word-pdf')) {
          setMode('word-pdf');
          setIncomingWordDriveFile(docxFile);
          return;
        }
        notify('info', 'Pilih file PDF atau gambar untuk mode Gambar ⇄ PDF.');
        return;
      }

      if (imageFiles.length === 0 && docxFile && isFeatureUnlocked('word-pdf')) {
        setMode('word-pdf');
        setIncomingWordDriveFile(docxFile);
        return;
      }

      if (imageFiles.length === 0 && pdfFile && isFeatureUnlocked('image-pdf')) {
        setMode('image-pdf');
        setImagePdfDir('pdf-to-image');
        setIncomingDrivePdf(pdfFile);
        return;
      }

      if (mode === 'collage-pdf') {
        setIncomingCollageDriveFiles(imageFiles);
        return;
      }

      const loaded = await readImageFiles(imageFiles);
      if (loaded.length > 0) {
        setMode('image-pdf');
        setImagePdfDir('image-to-pdf');
        setImages((prev) => [...prev, ...loaded]);
        notify('success', `${loaded.length} gambar diimpor dari Google Drive.`);
      } else {
        notify('error', 'Format file tidak didukung untuk mode Gambar ke PDF.');
      }
    },
    [imagePdfDir, isFeatureUnlocked, mergeSplitSubMode, mode, notify]
  );

  const handleConfirmDriveUpload = async (finalFileName: string, token: string) => {
    if (!pendingUpload || uploadingToDrive) return;
    setUploadingToDrive(true);
    setUploadProgress({ percent: 8, label: 'Menyiapkan file untuk diunggah...' });

    try {
      const built = await pendingUpload.buildBlob((pct, label) => {
        setUploadProgress({ percent: Math.round(pct * 0.72), label });
      });

      setUploadProgress({
        percent: 82,
        label: `Mengunggah ke "${activeDriveFolder.name}"...`,
      });

      const uploaded = await uploadFileToDriveFolder({
        token,
        fileName: finalFileName,
        blob: built.blob,
        mimeType: built.mimeType || pendingUpload.mimeType,
        folderId: activeDriveFolder.id,
      });

      setUploadProgress({ percent: 100, label: 'Berhasil diunggah!' });
      setDriveRefreshKey((k) => k + 1);
      notify(
        'success',
        `"${uploaded.name}" berhasil diunggah ke folder Google Drive "${activeDriveFolder.name}".`
      );
      setPendingUpload(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        notify('error', 'Sesi Google Drive berakhir. Silakan masuk kembali lalu coba unggah lagi.');
      } else {
        notify(
          'error',
          err instanceof Error ? err.message : 'Gagal mengunggah file ke Google Drive.'
        );
      }
    } finally {
      setUploadingToDrive(false);
      setUploadProgress(null);
    }
  };

  const imagePdfSwitcher = (
    <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
      <button
        type="button"
        onClick={() => setImagePdfDir('image-to-pdf')}
        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
          imagePdfDir === 'image-to-pdf'
            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        Gambar ke PDF
      </button>
      <button
        type="button"
        onClick={() => setImagePdfDir('pdf-to-image')}
        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
          imagePdfDir === 'pdf-to-image'
            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        PDF ke Gambar
      </button>
    </div>
  );

  const isFreePlanUser = !isAdmin && isActiveUser && account?.planId === 'free';
  const canUpgradePlan = !isAdmin && isActiveUser && account?.planId !== 'studio';
  const nextUpgradePlanId: PaidPlanId =
    account?.planId === 'free'
      ? 'starter'
      : account?.planId === 'starter'
      ? 'pro'
      : 'studio';

  const renderLockedFallback = (feat: WorkspaceMode) => {
    const targetUpgradePlan: PaidPlanId =
      feat === 'pdf-editor'
        ? 'studio'
        : feat === 'collage-pdf' ||
          feat === 'merge-split' ||
          feat === 'compress-pdf' ||
          feat === 'scan-pdf'
        ? 'pro'
        : account?.planId === 'starter'
        ? 'pro'
        : 'starter';

    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Fitur {getFeatureLabel(feat)} Belum Aktif
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Paket Anda saat ini belum mencakup modul {getFeatureLabel(feat)}. Anda dapat upgrade paket sekali bayar lewat QRIS untuk membuka modul ini selamanya dan bebas iklan.
          </p>
          <button
            type="button"
            onClick={() => handleOpenCheckout(targetUpgradePlan)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
          >
            <QrCode className="w-3.5 h-3.5" />
            Upgrade Paket via QRIS
          </button>
        </div>
      </div>
    );
  };

  const showAdmin = view === 'admin' && isAdmin;
  const showWorkspace = view === 'workspace' && isActiveUser;

  return (
    <>
      {showAdmin ? (
        <AdminDashboard
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onBackToLanding={() => setView('landing')}
          onOpenWorkspace={() => handleEnterWorkspace('word-pdf')}
          onNotify={notify}
        />
      ) : showWorkspace ? (
        <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 transition-colors duration-150">
          <Header
            mode={mode}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={handleToggleSidebar}
            onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
            isAdmin={isAdmin}
            canUpgrade={canUpgradePlan}
            unreadAdminCount={unreadAdminNotifications.length}
            onOpenAdminPanel={() => setView('admin')}
            onBackToLanding={() => setView('landing')}
            onRequestUpgrade={() => handleOpenCheckout(nextUpgradePlanId)}
            onSignOut={() => void signOutAccount()}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            onNotify={notify}
          />

          {isFreePlanUser && (
            <AdSenseBanner
              variant="workspace"
              onRequestUpgrade={() => handleOpenCheckout('starter')}
            />
          )}

          <div className="flex-1 flex flex-col md:flex-row min-h-0 lg:overflow-hidden">
            <WorkspaceSidebar
              mode={mode}
              onModeChange={setMode}
              allowedFeatures={allowedFeatures}
              isAdmin={isAdmin}
              planId={account?.planId}
              canUpgrade={canUpgradePlan}
              collapsed={sidebarCollapsed}
              onToggleCollapse={handleToggleSidebar}
              mobileOpen={mobileSidebarOpen}
              onCloseMobile={() => setMobileSidebarOpen(false)}
              onBackToLanding={() => setView('landing')}
              onOpenAdminPanel={() => setView('admin')}
              onRequestUpgrade={() => handleOpenCheckout(nextUpgradePlanId)}
              onNotify={notify}
            />

            {/* Dockable Google Drive Browser Panel — drag directly onto any active workspace */}
            <GoogleDrivePanel
              open={driveOpen}
              onClose={() => setDriveOpen(false)}
              activeMode={mode}
              refreshKey={driveRefreshKey}
              onFolderChange={handleFolderChange}
              onImportFiles={handleImportFromDrive}
              onNotify={notify}
            />

            {/* Image -> PDF */}
            <div
              className={
                mode === 'image-pdf' && imagePdfDir === 'image-to-pdf'
                  ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full'
                  : 'hidden'
              }
            >
              {isFeatureUnlocked('image-pdf') ? (
                <ImageToPdfWorkspace
                  isActive={mode === 'image-pdf' && imagePdfDir === 'image-to-pdf'}
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  images={images}
                  setImages={setImages}
                  onSendToCollage={handleSendToCollage}
                  onNotify={notify}
                  directionSwitcher={imagePdfSwitcher}
                  applyWatermark={isFreePlanUser}
                />
              ) : (
                renderLockedFallback('image-pdf')
              )}
            </div>

            {/* PDF -> Image */}
            <div
              className={
                mode === 'image-pdf' && imagePdfDir === 'pdf-to-image'
                  ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full'
                  : 'hidden'
              }
            >
              {isFeatureUnlocked('image-pdf') ? (
                <PdfToImageWorkspace
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDrivePdf={incomingDrivePdf}
                  onConsumeDrivePdf={handleConsumeDrivePdf}
                  onNotify={notify}
                  directionSwitcher={imagePdfSwitcher}
                  applyWatermark={isFreePlanUser}
                />
              ) : (
                renderLockedFallback('image-pdf')
              )}
            </div>

            {/* Collage */}
            <div className={mode === 'collage-pdf' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('collage-pdf') ? (
                <CollagePdfWorkspace
                  isActive={mode === 'collage-pdf'}
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingImages={incomingCollageImages}
                  onConsumeIncoming={handleConsumeIncoming}
                  incomingDriveFiles={incomingCollageDriveFiles}
                  onConsumeDriveFiles={handleConsumeCollageDriveFiles}
                  onNotify={notify}
                />
              ) : (
                renderLockedFallback('collage-pdf')
              )}
            </div>

            {/* Word <-> PDF */}
            <div className={mode === 'word-pdf' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('word-pdf') ? (
                <WordPdfWorkspace
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDriveFile={incomingWordDriveFile}
                  onConsumeDriveFile={handleConsumeWordDriveFile}
                  onNotify={notify}
                  applyWatermark={isFreePlanUser}
                />
              ) : (
                renderLockedFallback('word-pdf')
              )}
            </div>

            {/* PDF Editor */}
            <div className={mode === 'pdf-editor' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('pdf-editor') ? (
                <PdfEditorWorkspace
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDrivePdf={incomingEditorDrivePdf}
                  onConsumeDrivePdf={handleConsumeEditorDrivePdf}
                  incomingDriveImages={incomingEditorDriveImages}
                  onConsumeDriveImages={handleConsumeEditorDriveImages}
                  onNotify={notify}
                />
              ) : (
                renderLockedFallback('pdf-editor')
              )}
            </div>

            {/* Merge & Split */}
            <div className={mode === 'merge-split' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('merge-split') ? (
                <MergeSplitPdfWorkspace
                  subMode={mergeSplitSubMode}
                  onSubModeChange={setMergeSplitSubMode}
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDriveFiles={incomingMergeSplitDriveFiles}
                  onConsumeDriveFiles={handleConsumeMergeSplitDriveFiles}
                  onNotify={notify}
                />
              ) : (
                renderLockedFallback('merge-split')
              )}
            </div>

            {/* Compress PDF */}
            <div className={mode === 'compress-pdf' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('compress-pdf') ? (
                <CompressPdfWorkspace
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDrivePdf={incomingCompressDrivePdf}
                  onConsumeDrivePdf={handleConsumeCompressDrivePdf}
                  onNotify={notify}
                />
              ) : (
                renderLockedFallback('compress-pdf')
              )}
            </div>

            {/* Scan PDF */}
            <div className={mode === 'scan-pdf' ? 'flex-1 flex flex-col min-w-0 min-h-0 lg:h-full' : 'hidden'}>
              {isFeatureUnlocked('scan-pdf') ? (
                <ScanPdfWorkspace
                  driveOpen={driveOpen}
                  onToggleDrive={() => setDriveOpen((o) => !o)}
                  activeDriveFolder={activeDriveFolder}
                  onRequestDriveUpload={setPendingUpload}
                  incomingDriveFiles={incomingScanDriveImages}
                  onConsumeDriveFiles={handleConsumeScanDriveImages}
                  onNotify={notify}
                />
              ) : (
                renderLockedFallback('scan-pdf')
              )}
            </div>
          </div>

          <DriveUploadConfirmModal
            pending={pendingUpload}
            targetFolder={activeDriveFolder}
            onClose={() => {
              if (!uploadingToDrive) setPendingUpload(null);
            }}
            onOpenFolderPicker={() => setDriveOpen(true)}
            onConfirmUpload={handleConfirmDriveUpload}
            uploading={uploadingToDrive}
            progress={uploadProgress}
          />
        </div>
      ) : (
        <LandingPage
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onEnterWorkspace={handleEnterWorkspace}
          onOpenAdminPanel={() => setView('admin')}
          onOpenCheckout={handleOpenCheckout}
          onNotify={notify}
        />
      )}

      <QrisCheckoutModal
        open={checkoutOpen}
        initialPlanId={checkoutPlanId}
        onClose={() => setCheckoutOpen(false)}
        onNotify={notify}
      />

      {/* Clean Non-Intrusive Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-3 rounded-xl border shadow-lg text-xs font-medium bg-white dark:bg-slate-900 ${
                toast.type === 'success'
                  ? 'border-emerald-200 dark:border-emerald-800/80 text-slate-800 dark:text-slate-100'
                  : toast.type === 'error'
                  ? 'border-red-200 dark:border-red-800/80 text-slate-800 dark:text-slate-100'
                  : 'border-blue-200 dark:border-blue-800/80 text-slate-800 dark:text-slate-100'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-relaxed">{toast.text}</span>
              <button
                type="button"
                aria-label="Tutup notifikasi"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <OfflineIndicator />
    </>
  );
}
