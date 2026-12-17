import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Eye,
  LogOut,
  MailWarning,
  Moon,
  Percent,
  Search,
  Shield,
  Sun,
  Tag,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  AccountStatus,
  ALL_FEATURE_KEYS,
  ALL_WORKSPACE_FEATURES,
  DEFAULT_PROMO_CONFIG,
  DiscountType,
  formatIdr,
  FREE_PLAN_FEATURES,
  getDiscountedPlanPrice,
  getFeatureLabel,
  getPlanDisplayName,
  isPromoActive,
  PlanId,
  PRICING_PLANS,
  PromoConfig,
} from '../config/plans';
import { useAuth } from '../contexts/AuthContext';
import { db, logFirestoreListenerError, OperationType } from '../lib/firebase';
import {
  ActivationRequestDoc,
  adminApproveAndActivateUser,
  AdminNotificationDoc,
  adminRejectActivationRequest,
  adminUpdateUserAccess,
  fetchPromoConfig,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  savePromoConfig,
  UserAccountDoc,
} from '../services/accountService';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { HsnLogo } from './HsnLogo';

interface AdminDashboardProps {
  isDark: boolean;
  onToggleTheme: () => void;
  onBackToLanding: () => void;
  onOpenWorkspace: () => void;
  onNotify: (type: ToastMessage['type'], text: string) => void;
}

type AdminTab = 'requests' | 'users' | 'notifications' | 'promo';

function formatTimestamp(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '-';
  return ts.toDate().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminDashboard({
  isDark,
  onToggleTheme,
  onBackToLanding,
  onOpenWorkspace,
  onNotify,
}: AdminDashboardProps) {
  const { authReady, firebaseUser, isAdmin, unreadAdminNotifications, signOutAccount } = useAuth();
  const [tab, setTab] = useState<AdminTab>('requests');
  const [users, setUsers] = useState<UserAccountDoc[]>([]);
  const [requests, setRequests] = useState<ActivationRequestDoc[]>([]);
  const [notifications, setNotifications] = useState<AdminNotificationDoc[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [requestFilter, setRequestFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>(
    'pending'
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  // Per-request editable feature selections before approval
  const [requestFeatureDrafts, setRequestFeatureDrafts] = useState<Record<string, WorkspaceMode[]>>(
    {}
  );
  const [requestNoteDrafts, setRequestNoteDrafts] = useState<Record<string, string>>({});
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [emailStatus, setEmailStatus] = useState<{
    configured: boolean;
    provider: string;
    adsenseConfigured?: boolean;
  } | null>(null);

  // User inline editor state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userDraftFeatures, setUserDraftFeatures] = useState<WorkspaceMode[]>([]);
  const [userDraftStatus, setUserDraftStatus] = useState<AccountStatus>('active');
  const [userDraftPlan, setUserDraftPlan] = useState<PlanId>('starter');

  // Promo & discount configuration state
  const [promoDraft, setPromoDraft] = useState<PromoConfig>({ ...DEFAULT_PROMO_CONFIG });
  const [promoSaving, setPromoSaving] = useState(false);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    let cancelled = false;
    void fetchPromoConfig().then((cfg) => {
      if (!cancelled) setPromoDraft(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await firebaseUser.getIdToken();
        const res = await fetch('/api/email-status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as {
            configured: boolean;
            provider: string;
            adsenseConfigured?: boolean;
          };
          setEmailStatus(data);
        }
      } catch {
        // Ignore status check error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, isAdmin]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isAdmin) return;
    setLoading(true);

    const toMs = (val?: { toMillis?: () => number }) =>
      typeof val?.toMillis === 'function' ? val.toMillis() : 0;

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserAccountDoc)
          .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setUsers(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        logFirestoreListenerError(err, OperationType.LIST, 'users');
      }
    );

    const unsubRequests = onSnapshot(
      query(collection(db, 'activationRequests'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ActivationRequestDoc)
          .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setRequests(list);
      },
      (err) => logFirestoreListenerError(err, OperationType.LIST, 'activationRequests')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'adminNotifications'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AdminNotificationDoc)
          .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setNotifications(list);
      },
      (err) => logFirestoreListenerError(err, OperationType.LIST, 'adminNotifications')
    );

    return () => {
      unsubUsers();
      unsubRequests();
      unsubNotifs();
    };
  }, [authReady, firebaseUser, isAdmin]);

  const userMap = useMemo(() => {
    const map = new Map<string, UserAccountDoc>();
    for (const u of users) {
      map.set(u.uid, u);
    }
    return map;
  }, [users]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (requestFilter !== 'all' && r.status !== requestFilter) return false;
      if (!q) return true;
      return (
        r.userName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q) ||
        r.payerName.toLowerCase().includes(q) ||
        r.paymentRef.toLowerCase().includes(q) ||
        r.planName.toLowerCase().includes(q)
      );
    });
  }, [requests, requestFilter, searchQuery]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.displayName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );
  const activeUsersCount = useMemo(
    () => users.filter((u) => u.accountStatus === 'active' && u.role !== 'admin').length,
    [users]
  );

  const getDraftFeatures = (req: ActivationRequestDoc): WorkspaceMode[] => {
    if (requestFeatureDrafts[req.id]) {
      return requestFeatureDrafts[req.id];
    }
    if (req.isUpgrade) {
      const existing = userMap.get(req.userId)?.allowedFeatures ?? [];
      return Array.from(new Set([...existing, ...req.requestedFeatures]));
    }
    return req.requestedFeatures;
  };

  const toggleRequestDraftFeature = (req: ActivationRequestDoc, key: WorkspaceMode) => {
    const current = getDraftFeatures(req);
    const next = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key];
    setRequestFeatureDrafts((prev) => ({ ...prev, [req.id]: next }));
  };

  const handleApproveRequest = async (req: ActivationRequestDoc) => {
    if (!firebaseUser?.email) return;
    const features = getDraftFeatures(req);
    if (features.length === 0) {
      onNotify('error', 'Pilih minimal 1 fitur sebelum mengaktifkan akun user.');
      return;
    }

    const relatedNotifs = notifications
      .filter((n) => n.requestId === req.id && !n.read)
      .map((n) => n.id);

    setBusyId(req.id);
    try {
      await adminApproveAndActivateUser({
        adminEmail: firebaseUser.email,
        targetUid: req.userId,
        planId: req.planId,
        allowedFeatures: features,
        requestId: req.id,
        adminNote: requestNoteDrafts[req.id] || 'Pembayaran QRIS terverifikasi, akun diaktifkan.',
        relatedNotificationIds: relatedNotifs,
      });
      onNotify('success', `Akun ${req.userEmail} aktif dengan ${features.length} modul fitur.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengaktifkan akun.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectRequest = async (req: ActivationRequestDoc) => {
    if (!firebaseUser?.email) return;
    const relatedNotifs = notifications
      .filter((n) => n.requestId === req.id && !n.read)
      .map((n) => n.id);
    const targetUser = userMap.get(req.userId);

    setBusyId(req.id);
    try {
      await adminRejectActivationRequest({
        adminEmail: firebaseUser.email,
        requestId: req.id,
        targetUid: req.userId,
        targetCurrentStatus: targetUser?.accountStatus ?? 'pending',
        adminNote: requestNoteDrafts[req.id] || 'Pembayaran QRIS belum terdeteksi.',
        relatedNotificationIds: relatedNotifs,
      });
      onNotify('info', `Permintaan dari ${req.userEmail} ditandai ditolak.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menolak permintaan.');
    } finally {
      setBusyId(null);
    }
  };

  const startEditingUser = (user: UserAccountDoc) => {
    setEditingUserId(user.uid);
    setUserDraftFeatures(
      user.allowedFeatures.length > 0 ? [...user.allowedFeatures] : [...user.requestedFeatures]
    );
    setUserDraftStatus(user.accountStatus);
    setUserDraftPlan(user.planId);
  };

  const handleSaveUserAccess = async (user: UserAccountDoc) => {
    if (!firebaseUser?.email) return;
    if (userDraftStatus === 'active' && userDraftFeatures.length === 0) {
      onNotify('error', 'User berstatus Aktif minimal harus memiliki 1 fitur.');
      return;
    }

    setBusyId(user.uid);
    try {
      await adminUpdateUserAccess({
        adminEmail: firebaseUser.email,
        targetUid: user.uid,
        accountStatus: userDraftStatus,
        planId: userDraftPlan,
        allowedFeatures: userDraftFeatures,
      });
      setEditingUserId(null);
      onNotify('success', `Hak akses untuk ${user.email} berhasil diperbarui.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memperbarui akses user.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    const unreadIds = unreadAdminNotifications.map((n) => n.id);
    if (unreadIds.length === 0) return;
    try {
      await markAllAdminNotificationsRead(unreadIds);
      onNotify('success', 'Semua notifikasi ditandai sudah dibaca.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menandai notifikasi.');
    }
  };

  const toDatetimeLocalValue = (ms: number | null): string => {
    if (!ms) return '';
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  };

  const handleApplyPromoDuration = (hours: number | null) => {
    setPromoDraft((prev) => ({
      ...prev,
      expiresAtMs: hours === null ? null : Date.now() + hours * 3600 * 1000,
    }));
  };

  const handleSavePromo = async () => {
    if (!firebaseUser?.email) return;
    setPromoSaving(true);
    try {
      await savePromoConfig({
        adminEmail: firebaseUser.email,
        config: promoDraft,
      });
      onNotify(
        'success',
        promoDraft.enabled
          ? 'Promo diskon aktif & langsung tampil di halaman utama dan harga paket!'
          : 'Promo diskon dinonaktifkan. Harga kembali normal.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menyimpan pengaturan promo.');
    } finally {
      setPromoSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex flex-col overflow-x-clip">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm">
        <div className="max-w-[1400px] mx-auto h-14 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Beranda</span>
            </button>
            <span aria-hidden="true" className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
            <div className="flex items-center gap-2 min-w-0">
              <HsnLogo className="w-7 h-7 shrink-0" />
              <span className="text-sm font-bold tracking-tight truncate">
                <span className="sm:hidden">Admin HSN</span>
                <span className="hidden sm:inline">Panel Admin HSN PDF</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Workspace</span>
              <span className="hidden sm:inline">Buka Workspace PDF</span>
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Mode Terang' : 'Mode Gelap'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void signOutAccount()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {emailStatus && (!emailStatus.configured || !emailStatus.adsenseConfigured) && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
            <MailWarning className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              {!emailStatus.configured && (
                <p className="leading-relaxed">
                  <strong>Email Admin:</strong> Tambahkan{' '}
                  <code className="font-mono font-semibold">SMTP_USER</code> &amp;{' '}
                  <code className="font-mono font-semibold">SMTP_PASS</code> (App Password Gmail) atau{' '}
                  <code className="font-mono font-semibold">RESEND_API_KEY</code> di Settings → Secrets agar setiap pembayaran QRIS juga dikirim ke Gmail Anda.
                </p>
              )}
              {!emailStatus.adsenseConfigured && (
                <p className="leading-relaxed">
                  <strong>Google AdSense (Versi Gratis):</strong> Slot iklan versi gratis sudah terpasang dan siap dihubungkan — tambahkan{' '}
                  <code className="font-mono font-semibold">VITE_ADSENSE_CLIENT</code> (format <code className="font-mono">ca-pub-...</code>) dan{' '}
                  <code className="font-mono font-semibold">VITE_ADSENSE_BANNER_SLOT</code> di Settings → Secrets untuk menampilkan unit iklan Google AdSense Anda.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Metrics Summary Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Menunggu Aktivasi QRIS</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {pendingCount}
              </p>
            </div>
            <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Pengguna Aktif</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {activeUsersCount}
              </p>
            </div>
            <UserCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Notifikasi Belum Dibaca</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {unreadAdminNotifications.length}
              </p>
            </div>
            <Bell className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
        </div>

        {/* Navigation Tabs + Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'requests'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Permintaan Aktivasi ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setTab('users')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'users'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Kelola User ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('notifications')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'notifications'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Notifikasi Admin ({unreadAdminNotifications.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('promo')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'promo'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Tag className="w-3.5 h-3.5 text-amber-500" />
              Promo &amp; Diskon
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tab === 'requests' && (
              <div className="inline-flex p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setRequestFilter(status)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                      requestFilter === status
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {status === 'pending'
                      ? 'Menunggu'
                      : status === 'approved'
                      ? 'Disetujui'
                      : status === 'rejected'
                      ? 'Ditolak'
                      : 'Semua'}
                  </button>
                ))}
              </div>
            )}

            {(tab === 'requests' || tab === 'users') && (
              <div className="relative w-full sm:w-auto">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, email, atau referensi..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            {tab === 'notifications' && unreadAdminNotifications.length > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai Semua Dibaca
              </button>
            )}
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
        )}

        {/* TAB 1: Activation Requests */}
        {!loading && tab === 'requests' && (
          <div className="space-y-4">
            {filteredRequests.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
                <Clock className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
                  Tidak ada permintaan aktivasi di kategori ini
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Setiap user yang mendaftar dan membayar melalui QRIS akan langsung muncul di sini.
                </p>
              </div>
            ) : (
              filteredRequests.map((req) => {
                const draftFeatures = getDraftFeatures(req);
                const isBusy = busyId === req.id;

                return (
                  <div
                    key={req.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {req.userName}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                            {req.userEmail}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span
                            className={`text-xs font-semibold ${
                              req.status === 'approved'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : req.status === 'rejected'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {req.status === 'approved'
                              ? 'Disetujui & Aktif'
                              : req.status === 'rejected'
                              ? 'Ditolak'
                              : 'Menunggu Verifikasi QRIS'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            Paket: <strong className="text-slate-800 dark:text-slate-200">{req.planName}</strong>
                          </span>
                          <span>
                            Nominal:{' '}
                            <strong className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                              {formatIdr(req.amountIdr)}
                            </strong>
                          </span>
                          <span>Pengirim QRIS: {req.payerName}</span>
                          {req.isUpgrade && (
                            <span className="font-semibold text-blue-600 dark:text-blue-400">
                              Upgrade Paket
                            </span>
                          )}
                          {req.paymentRef && (
                            <span className="font-mono tabular-nums">Ref: {req.paymentRef}</span>
                          )}
                          <span>Waktu: {formatTimestamp(req.createdAt)}</span>
                        </div>
                        {req.note && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 pt-1">
                            Catatan user: &ldquo;{req.note}&rdquo;
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        {req.proofImageDataUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewProofUrl(req.proofImageDataUrl ?? null)}
                            className="inline-flex items-center gap-2 p-1.5 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-blue-500 transition-colors"
                          >
                            <img
                              src={req.proofImageDataUrl}
                              alt={`Bukti transfer ${req.userName}`}
                              className="w-10 h-10 rounded-lg object-cover bg-white shrink-0"
                            />
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400">
                              <Eye className="w-3.5 h-3.5" />
                              Lihat Bukti
                            </span>
                          </button>
                        )}
                        <div className="text-xs font-mono text-slate-400 tabular-nums">
                          {req.id}
                        </div>
                      </div>
                    </div>

                    {/* Feature selection checkboxes for Admin activation */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                        Akses Fitur yang Akan Diaktifkan ({draftFeatures.length}/{ALL_FEATURE_KEYS.length}):
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {ALL_WORKSPACE_FEATURES.map((feat) => {
                          const selected = draftFeatures.includes(feat.id);
                          return (
                            <button
                              key={feat.id}
                              type="button"
                              disabled={req.status !== 'pending' && req.status !== 'rejected'}
                              onClick={() => toggleRequestDraftFeature(req, feat.id)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                                selected
                                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                  : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                                  selected
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {selected && <Check className="w-2.5 h-2.5" />}
                              </span>
                              {feat.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {req.status === 'pending' && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <input
                          type="text"
                          maxLength={500}
                          value={requestNoteDrafts[req.id] ?? ''}
                          onChange={(e) =>
                            setRequestNoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder="Catatan admin opsional (misal: QRIS diterima via BCA)..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRejectRequest(req)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Tolak
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApproveRequest(req)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {isBusy ? 'Memproses...' : 'Aktivasi User & Fitur'}
                          </button>
                        </div>
                      </div>
                    )}

                    {req.status !== 'pending' && req.adminNote && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                        Catatan admin ({req.reviewedBy ?? 'Admin'}): {req.adminNote}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: Users Access Management */}
        {!loading && tab === 'users' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {filteredUsers.length === 0 ? (
              <div className="p-10 text-center">
                <Users className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="mt-3 text-sm font-semibold">Belum ada pengguna yang cocok</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredUsers.map((user) => {
                  const isEditing = editingUserId === user.uid;
                  const isSelfAdmin = user.role === 'admin' && user.uid === firebaseUser?.uid;

                  return (
                    <div key={user.uid} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                            <span>{user.displayName}</span>
                            <span aria-hidden="true" className="text-slate-400">·</span>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {user.email}
                            </span>
                            {user.role === 'admin' && (
                              <>
                                <span aria-hidden="true" className="text-slate-400">·</span>
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400">
                                  <Shield className="w-3.5 h-3.5" /> Admin
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                            <span
                              className={`font-semibold ${
                                user.accountStatus === 'active'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : user.accountStatus === 'pending'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : user.accountStatus === 'suspended'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              Status:{' '}
                              {user.accountStatus === 'active'
                                ? 'Aktif'
                                : user.accountStatus === 'pending'
                                ? 'Menunggu'
                                : user.accountStatus === 'suspended'
                                ? 'Ditangguhkan'
                                : 'Belum Aktif'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Paket: {getPlanDisplayName(user.planId)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Fitur aktif:{' '}
                              {user.allowedFeatures.length > 0
                                ? user.allowedFeatures.map((f) => getFeatureLabel(f)).join(', ')
                                : 'Tidak ada'}
                            </span>
                          </div>
                        </div>

                        {!isSelfAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              isEditing ? setEditingUserId(null) : startEditingUser(user)
                            }
                            className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold shrink-0 self-start sm:self-center"
                          >
                            {isEditing ? 'Batal' : 'Atur Akses & Fitur'}
                          </button>
                        )}
                      </div>

                      {isEditing && (
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                Status Akun
                              </label>
                              <select
                                value={userDraftStatus}
                                onChange={(e) => setUserDraftStatus(e.target.value as AccountStatus)}
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value="active">Aktif</option>
                                <option value="pending">Menunggu</option>
                                <option value="inactive">Belum Aktif</option>
                                <option value="suspended">Ditangguhkan</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                Paket Layanan
                              </label>
                              <select
                                value={userDraftPlan}
                                onChange={(e) => {
                                  const nextPlan = e.target.value as PlanId;
                                  setUserDraftPlan(nextPlan);
                                  if (nextPlan === 'free') {
                                    setUserDraftFeatures([...FREE_PLAN_FEATURES]);
                                    return;
                                  }
                                  const p = PRICING_PLANS.find((item) => item.id === nextPlan);
                                  if (p) setUserDraftFeatures([...p.features]);
                                }}
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value="none">Belum ada</option>
                                <option value="free">Versi Gratis (Beriklan · Rp 0)</option>
                                {PRICING_PLANS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({p.priceFormatted})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                              Modul Fitur Diaktifkan:
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {ALL_FEATURE_KEYS.map((key) => {
                                const checked = userDraftFeatures.includes(key);
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() =>
                                      setUserDraftFeatures((prev) =>
                                        prev.includes(key)
                                          ? prev.filter((k) => k !== key)
                                          : [...prev, key]
                                      )
                                    }
                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${
                                      checked
                                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                                    }`}
                                  >
                                    {checked && <Check className="w-3 h-3" />}
                                    {getFeatureLabel(key)}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={busyId === user.uid}
                              onClick={() => void handleSaveUserAccess(user)}
                              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
                            >
                              {busyId === user.uid ? 'Menyimpan...' : 'Simpan Perubahan Akses'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Admin Notifications */}
        {!loading && tab === 'notifications' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {notifications.length === 0 ? (
              <div className="p-10 text-center">
                <Bell className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="mt-3 text-sm font-semibold">Belum ada notifikasi pembayaran masuk</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Saat pengguna mengirim konfirmasi pembayaran QRIS, notifikasi langsung muncul di sini.
                </p>
              </div>
            ) : (
              notifications.map((notif) => (
                <div
                  key={notif.id}
                  className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    !notif.read ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          !notif.read
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {!notif.read ? 'Baru' : 'Sudah dibaca'}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {notif.userName} ({notif.userEmail})
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span>{formatTimestamp(notif.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      Mengajukan aktivasi <strong>{notif.planName}</strong> (
                      <span className="font-mono tabular-nums">{formatIdr(notif.amountIdr)}</span>) —
                      Fitur: {notif.requestedFeatures.map((f) => getFeatureLabel(f)).join(', ')}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!notif.read && (
                      <button
                        type="button"
                        onClick={() => void markAdminNotificationRead(notif.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Tandai Dibaca
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRequestFilter('all');
                        setSearchQuery(notif.userEmail);
                        setTab('requests');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                    >
                      Tinjau Permintaan
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 4: Promo & Discount Settings */}
        {!loading && tab === 'promo' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Percent className="w-4 h-4 text-amber-500" />
                    Pengaturan Promo &amp; Diskon Otomatis
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Mengaktifkan banner promo + timer hitung mundur di bawah menu atas, harga coret di daftar harga, &amp; nominal QRIS.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPromoDraft((prev) => ({ ...prev, enabled: !prev.enabled }))
                  }
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors shrink-0 ${
                    promoDraft.enabled
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {promoDraft.enabled ? 'Promo Aktif' : 'Promo Nonaktif'}
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="promo-title"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Judul Banner Promo
                  </label>
                  <input
                    id="promo-title"
                    type="text"
                    maxLength={120}
                    value={promoDraft.title}
                    onChange={(e) =>
                      setPromoDraft((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="Contoh: Promo Spesial Akhir Pekan · Sekali Bayar Selamanya"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Jenis Diskon
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { id: 'percent', label: 'Persentase (%)' },
                        { id: 'fixed', label: 'Potongan Nominal (Rp)' },
                      ] as Array<{ id: DiscountType; label: string }>).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setPromoDraft((prev) => ({
                              ...prev,
                              discountType: opt.id,
                              discountValue:
                                opt.id === 'percent'
                                  ? Math.min(90, Math.max(5, prev.discountValue || 20))
                                  : Math.max(5000, prev.discountValue || 15000),
                            }))
                          }
                          className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                            promoDraft.discountType === opt.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="promo-value"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {promoDraft.discountType === 'percent'
                        ? 'Besar Diskon (1 - 90%)'
                        : 'Nominal Potongan (Rp)'}
                    </label>
                    <input
                      id="promo-value"
                      type="number"
                      min={promoDraft.discountType === 'percent' ? 1 : 1000}
                      max={promoDraft.discountType === 'percent' ? 90 : 90000}
                      step={promoDraft.discountType === 'percent' ? 1 : 1000}
                      value={promoDraft.discountValue}
                      onChange={(e) =>
                        setPromoDraft((prev) => ({
                          ...prev,
                          discountValue: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Masa Aktif &amp; Timer Hitung Mundur
                  </label>
                  <div className="flex flex-wrap gap-2 mb-2.5">
                    {[
                      { label: '6 Jam', hours: 6 },
                      { label: '24 Jam', hours: 24 },
                      { label: '3 Hari', hours: 72 },
                      { label: '7 Hari', hours: 168 },
                      { label: 'Tanpa Batas Waktu', hours: null },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => handleApplyPromoDuration(preset.hours)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-500 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(promoDraft.expiresAtMs)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPromoDraft((prev) => ({
                        ...prev,
                        expiresAtMs: val ? new Date(val).getTime() : null,
                      }));
                    }}
                    className="w-full sm:w-auto px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                    {promoDraft.expiresAtMs
                      ? `Promo berakhir pada ${new Date(promoDraft.expiresAtMs).toLocaleString('id-ID')}.`
                      : 'Promo aktif terus sampai Anda menonaktifkannya secara manual.'}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Status sekarang:{' '}
                  <strong
                    className={
                      isPromoActive(promoDraft)
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500'
                    }
                  >
                    {isPromoActive(promoDraft) ? 'Tayang ke Semua Pengunjung' : 'Tidak Aktif'}
                  </strong>
                </span>
                <button
                  type="button"
                  disabled={promoSaving}
                  onClick={() => void handleSavePromo()}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                >
                  {promoSaving ? 'Menyimpan...' : 'Simpan Pengaturan Promo'}
                </button>
              </div>
            </div>

            {/* Live Pricing Preview */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pratinjau Harga Coret di Halaman Harga
              </h3>
              <div className="space-y-3">
                {PRICING_PLANS.map((plan) => {
                  const pricing = getDiscountedPlanPrice(plan.priceIdr, promoDraft);
                  return (
                    <div
                      key={plan.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {plan.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {pricing.hasDiscount ? pricing.badgeText : 'Harga normal'}
                        </div>
                      </div>
                      <div className="text-right">
                        {pricing.hasDiscount && (
                          <div className="text-[11px] font-mono line-through text-slate-400 tabular-nums">
                            {formatIdr(pricing.originalPriceIdr)}
                          </div>
                        )}
                        <div className="text-sm font-bold font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                          {formatIdr(pricing.finalPriceIdr)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </main>

      {previewProofUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau Bukti Transfer QRIS"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          onClick={() => setPreviewProofUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 px-1">
              <span className="text-xs font-semibold text-slate-200">
                Bukti Transfer QRIS Pengguna
              </span>
              <button
                type="button"
                aria-label="Tutup pratinjau bukti"
                onClick={() => setPreviewProofUrl(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewProofUrl}
              alt="Bukti Transfer QRIS"
              className="w-full max-h-[75vh] object-contain rounded-xl bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
