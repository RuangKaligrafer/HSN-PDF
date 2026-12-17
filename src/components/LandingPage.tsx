import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  FileDown,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Megaphone,
  Moon,
  PenTool,
  QrCode,
  ScanLine,
  Shield,
  Star,
  Sun,
} from 'lucide-react';
import {
  ALL_WORKSPACE_FEATURES,
  formatIdr,
  getDiscountedPlanPrice,
  getPlanDisplayName,
  PaidPlanId,
  PLAN_RANK,
  PRICING_PLANS,
  PromoConfig,
} from '../config/plans';
import { useAuth } from '../contexts/AuthContext';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { AdSenseBanner } from './AdSenseBanner';
import { HeroVectorStudio } from './HeroVectorStudio';
import { HsnLogo } from './HsnLogo';
import { PromoBanner } from './PromoBanner';
import { PWAInstallButton } from './PWAInstallButton';
import { ScrollReveal } from './ScrollReveal';
import { SocialProofPopup } from './SocialProofPopup';

interface LandingPageProps {
  isDark: boolean;
  onToggleTheme: () => void;
  onEnterWorkspace: (initialMode?: WorkspaceMode, verifiedAccountActive?: boolean) => void;
  onOpenAdminPanel: () => void;
  onOpenCheckout: (planId: PaidPlanId) => void;
  onOpenPdfPicker?: () => void;
  promoConfig?: PromoConfig | null;
  onNotify: (type: ToastMessage['type'], text: string) => void;
}

const TESTIMONIALS = [
  {
    name: 'Rina Kusumawati',
    role: 'Staf Administrasi Keuangan',
    org: 'PT Mandala Karya Nusantara',
    quote:
      'Sebelumnya harus berpindah tiga situs berbeda untuk mengubah berkas Word ke PDF lalu mengekstrak scan kwitansi ke gambar. Sekarang semuanya selesai di satu halaman dalam hitungan detik.',
    planUsed: 'Paket Dasar Lifetime',
  },
  {
    name: 'Dimas Pratama',
    role: 'Operator Pracetak & Desainer',
    org: 'Studio Grafis Bandung',
    quote:
      'Fitur Kolase, Gabung PDF, serta Edit Stempel dan hapus background PNG langsung menghemat waktu revisi dokumen klien tanpa perlu membuka aplikasi desain yang berat.',
    planUsed: 'Paket Studio Lengkap',
  },
  {
    name: 'Nadia Rahmawati',
    role: 'Dosen & Peneliti',
    org: 'Fakultas Teknik Malang',
    quote:
      'Kompres PDF dan Scan PDF dari kamera sangat membantu saat menyiapkan berkas akreditasi dan jurnal ilmiah yang sering dibatasi maksimal 2 MB di portal unggahan.',
    planUsed: 'Paket Profesional',
  },
  {
    name: 'Hendra Wijaya',
    role: 'Konsultan Legal & Notaris',
    org: 'Kantor Notaris Wijaya Jakarta',
    quote:
      'Model sekali bayar seumur hidup dan proses lokal di browser membuat kami tenang karena berkas perjanjian klien tidak dikirim ke server publik mana pun.',
    planUsed: 'Paket Profesional',
  },
];

const FAQ_ITEMS = [
  {
    question: 'Apa perbedaan Versi Gratis dan paket berbayar sekali bayar?',
    answer:
      'Versi Gratis memberi akses langsung ke modul Paket Dasar (PDF ⇄ Word dan Gambar ⇄ PDF dua arah) dengan dukungan iklan serta watermark halus HSN pada berkas hasil. Paket Dasar, Profesional, dan Studio Lengkap bebas iklan sepenuhnya, bersih tanpa watermark, dan aktif selamanya hanya dengan 1× bayar.',
  },
  {
    question: 'Bagaimana cara aktivasi paket berbayar atau upgrade ke paket yang lebih tinggi?',
    answer:
      'Masuk dengan akun Google Anda, pilih paket yang sesuai, lalu scan QRIS resmi yang muncul di jendela transaksi. Unggah screenshot bukti transfer dan klik konfirmasi bayar. Anda dapat memulai dari Versi Gratis, Paket Dasar, maupun Profesional dan melakukan upgrade kapan saja.',
  },
  {
    question: 'Apakah file PDF, dokumen Word, dan foto saya aman saat diproses?',
    answer:
      'Ya. Seluruh konversi, kompresi, penggabungan halaman, pemindaian kamera, dan penyuntingan dokumen diproses secara lokal di dalam browser Anda. Berkas tidak pernah diunggah ke server eksternal, dan koneksi Google Drive hanya bekerja atas izin langsung akun Anda.',
  },
  {
    question: 'Fitur apa saja yang membedakan Paket Dasar, Profesional, dan Studio Lengkap?',
    answer:
      'Paket Dasar mencakup PDF ⇄ Word dan Gambar ⇄ PDF dua arah tanpa iklan & tanpa watermark. Paket Profesional menambahkan Kolase Kustom, Gabung & Pecah/Duplikat Halaman, Kompres PDF, serta Scan PDF via kamera. Paket Studio Lengkap membuka seluruh 7 modul termasuk Editor PDF lengkap (teks, stiker, blending, dan hapus background).',
  },
  {
    question: 'Apakah HSN PDF Converter bisa digunakan di ponsel dan diinstal sebagai aplikasi?',
    answer:
      'Bisa. Aplikasi mendukung PWA (Progressive Web App) yang responsif di desktop, tablet, maupun ponsel. Anda dapat menekan tombol Instal Aplikasi di bilah atas atau menu browser untuk menjalankannya secara penuh seperti aplikasi native.',
  },
];

const FEATURE_ICONS: Record<WorkspaceMode, typeof FileImage> = {
  'image-pdf': FileImage,
  'collage-pdf': Layers,
  'word-pdf': FileText,
  'merge-split': FileSpreadsheet,
  'compress-pdf': FileDown,
  'scan-pdf': ScanLine,
  'pdf-editor': PenTool,
};

export function LandingPage({
  isDark,
  onToggleTheme,
  onEnterWorkspace,
  onOpenAdminPanel,
  onOpenCheckout,
  onOpenPdfPicker,
  promoConfig,
  onNotify,
}: LandingPageProps) {
  const {
    firebaseUser,
    account,
    accountLoading,
    isAdmin,
    isActiveUser,
    allowedFeatures,
    userRequests,
    unreadAdminNotifications,
    signInWithGoogle,
    activateFreePlan,
    signOutAccount,
  } = useAuth();
  const [signingIn, setSigningIn] = useState(false);
  const [activatingFree, setActivatingFree] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
      onNotify('success', 'Berhasil masuk dengan akun Google.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Login Google dibatalkan atau gagal.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleActivateFreeTier = async () => {
    setActivatingFree(true);
    try {
      if (isActiveUser && account && account.planId !== 'none') {
        onEnterWorkspace(allowedFeatures[0] ?? 'word-pdf', true);
        return;
      }

      const updated = await activateFreePlan();
      if (!updated) return;

      if (updated.role === 'admin') {
        onEnterWorkspace('word-pdf', true);
        return;
      }

      onNotify(
        'success',
        'Versi Gratis (PDF ⇄ Word & Gambar ⇄ PDF beriklan) aktif! Membuka workspace...'
      );
      onEnterWorkspace(updated.allowedFeatures[0] ?? 'word-pdf', true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const friendly =
        msg && !msg.trim().startsWith('{')
          ? msg
          : 'Gagal mengaktifkan versi gratis. Pastikan akun Google Anda terverifikasi lalu coba lagi.';
      onNotify('error', friendly);
    } finally {
      setActivatingFree(false);
    }
  };

  const latestRequest = userRequests[0] ?? null;
  const isFreePlanUser = !isAdmin && isActiveUser && account?.planId === 'free';
  const currentPlanRank =
    !isAdmin && isActiveUser && account ? PLAN_RANK[account.planId] ?? 0 : 0;
  const canUpgradePlan = !isAdmin && isActiveUser && currentPlanRank > 0 && currentPlanRank < 4;
  const nextUpgradePlanId: PaidPlanId =
    currentPlanRank <= 1 ? 'starter' : currentPlanRank === 2 ? 'pro' : 'studio';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex flex-col overflow-x-clip">
      {/* Clean 3-zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm">
        <div className="max-w-[1280px] mx-auto h-16 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 md:gap-8">
          {/* Zone 1: Single-line brand mark */}
          <a
            href="#beranda"
            className="flex items-center gap-2 sm:gap-2.5 text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <HsnLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
            <span className="text-sm sm:text-[15px] font-bold tracking-tight">
              <span className="sm:hidden">HSN PDF</span>
              <span className="hidden sm:inline">HSN PDF Converter</span>
            </span>
          </a>

          {/* Zone 2: Clean single-line text links */}
          <nav
            aria-label="Navigasi Landing Page"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a
              href="#fitur"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Fitur
            </a>
            <a
              href="#harga"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Paket &amp; Harga
            </a>
            <a
              href="#ulasan"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Ulasan
            </a>
            <a
              href="#faq"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
          </nav>

          {/* Zone 3: Single primary action + utility */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Ubah ke Mode Terang' : 'Ubah ke Mode Gelap'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {firebaseUser ? (
              isAdmin ? (
                <button
                  type="button"
                  onClick={onOpenAdminPanel}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span className="sm:hidden">Admin</span>
                  <span className="hidden sm:inline">Panel Admin</span>
                  {unreadAdminNotifications.length > 0 && (
                    <span className="font-mono tabular-nums">({unreadAdminNotifications.length})</span>
                  )}
                </button>
              ) : isActiveUser ? (
                <button
                  type="button"
                  onClick={() => onEnterWorkspace(allowedFeatures[0])}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <span className="sm:hidden">Buka</span>
                  <span className="hidden sm:inline">Buka Aplikasi</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenCheckout('pro')}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Pilih Paket
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={handleGoogleLogin}
                aria-label="Masuk dengan Google"
                title="Masuk dengan akun Google"
                className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{signingIn ? 'Proses...' : 'Masuk'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <PromoBanner promo={promoConfig} />

      {isFreePlanUser && (
        <AdSenseBanner
          variant="landing"
          onRequestUpgrade={() => onOpenCheckout('starter')}
        />
      )}

      <main id="beranda" className="flex-1">
        {/* Logged-in User / Admin Account Status Strip */}
        {firebaseUser && (
          <section className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {firebaseUser.photoURL ? (
                  <img
                    src={firebaseUser.photoURL}
                    alt={firebaseUser.displayName ?? 'Profil'}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center shrink-0">
                    {(firebaseUser.displayName || firebaseUser.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <span className="truncate">{firebaseUser.displayName || 'Pengguna Google'}</span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400 truncate">
                      {isAdmin ? 'Role: Admin Utama' : 'Role: Pengguna'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {firebaseUser.email}
                    {!isAdmin && !accountLoading && (
                      <>
                        {' · '}
                        {account?.accountStatus === 'active' ? (
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {isFreePlanUser
                              ? `Aktif: ${getPlanDisplayName(account.planId)} (${allowedFeatures.length} modul)`
                              : `Aktif Selamanya (${getPlanDisplayName(account.planId)} — ${allowedFeatures.length} modul)`}
                            {latestRequest?.status === 'pending' && latestRequest.isUpgrade
                              ? ` · Pengajuan upgrade ke ${latestRequest.planName} diproses`
                              : ''}
                          </span>
                        ) : account?.accountStatus === 'pending' ? (
                          <span className="font-semibold text-amber-600 dark:text-amber-400">
                            Menunggu verifikasi pembayaran ({latestRequest?.planName ?? 'Paket dipilih'})
                          </span>
                        ) : account?.accountStatus === 'suspended' ? (
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            Akun ditangguhkan oleh admin
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-600 dark:text-slate-300">
                            Pilih Versi Gratis (beriklan) atau paket sekali bayar di bawah
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={onOpenAdminPanel}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Kelola Aktivasi &amp; Notifikasi ({unreadAdminNotifications.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => onEnterWorkspace('word-pdf')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      Masuk Workspace PDF
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {!isAdmin && isActiveUser && (
                  <>
                    <button
                      type="button"
                      onClick={() => onEnterWorkspace(allowedFeatures[0])}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors max-w-full whitespace-nowrap shrink-0"
                    >
                      <span className="truncate">
                        Buka Workspace ({allowedFeatures.length} Modul)
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                    {canUpgradePlan && (
                      <button
                        type="button"
                        onClick={() => onOpenCheckout(nextUpgradePlanId)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-xs font-semibold transition-colors whitespace-nowrap"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        {isFreePlanUser ? 'Upgrade Bebas Iklan' : 'Upgrade Paket'}
                      </button>
                    )}
                  </>
                )}

                {!isAdmin && !isActiveUser && (
                  <>
                    <button
                      type="button"
                      disabled={activatingFree}
                      onClick={() => void handleActivateFreeTier()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Megaphone className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      {activatingFree ? 'Mengaktifkan...' : 'Pakai Versi Gratis (Beriklan)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCheckout(latestRequest?.planId ?? 'pro')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      {account?.accountStatus === 'pending' ? (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          Kirim Ulang Bukti Bayar
                        </>
                      ) : (
                        <>
                          <QrCode className="w-3.5 h-3.5" />
                          Bayar &amp; Upload Bukti
                        </>
                      )}
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void signOutAccount()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Hero Split */}
        <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <ScrollReveal className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                HSN Creative · Sekali Bayar, Aktif Selamanya (Lifetime)
              </p>
              <h1
                className="mt-3 font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.4rem)', textWrap: 'balance' }}
              >
                Kelola, Konversi, Scan, dan Edit PDF dalam Satu Ruang Kerja Cepat.
              </h1>
              <p className="mt-5 text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Konversi PDF ke Word &amp; foto ke PDF, susun kolase satu halaman, gabung &amp; pecah berkas, kompres ukuran PDF, scan dokumen via kamera, hingga edit teks langsung di browser. Tersedia Versi Gratis (beriklan) atau Sekali Bayar tanpa langganan bulanan.
              </p>

              {/* Single Dominant Primary CTA + Free Option */}
              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                {!firebaseUser ? (
                  <>
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={handleGoogleLogin}
                      aria-label="Masuk dengan Google"
                      className="inline-flex items-center gap-2 px-5 sm:px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0"
                    >
                      <LogIn className="w-4 h-4" />
                      <span className="sm:hidden">{signingIn ? 'Proses...' : 'Masuk'}</span>
                      <span className="hidden sm:inline">
                        {signingIn ? 'Menghubungkan Google...' : 'Masuk dengan Google'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={activatingFree}
                      onClick={() => void handleActivateFreeTier()}
                      className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      Coba Gratis (Beriklan)
                    </button>
                  </>
                ) : isAdmin ? (
                  <button
                    type="button"
                    onClick={() => onEnterWorkspace('word-pdf')}
                    className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0"
                  >
                    Buka Workspace PDF
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : isActiveUser ? (
                  <button
                    type="button"
                    onClick={() => onEnterWorkspace(allowedFeatures[0])}
                    className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0"
                  >
                    Masuk ke Workspace Anda
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <>
                    <a
                      href="#harga"
                      className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0"
                    >
                      <QrCode className="w-4 h-4" />
                      Pilih Paket Sekali Bayar
                    </a>
                    <button
                      type="button"
                      disabled={activatingFree}
                      onClick={() => void handleActivateFreeTier()}
                      className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      {activatingFree ? 'Mengaktifkan...' : 'Aktifkan Versi Gratis (Beriklan)'}
                    </button>
                  </>
                )}

                {onOpenPdfPicker && (
                  <button
                    type="button"
                    onClick={onOpenPdfPicker}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <FolderOpen className="w-4 h-4" />
                    Buka PDF dengan HSN PDF
                  </button>
                )}

                <a
                  href="#harga"
                  className="text-sm font-semibold text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap"
                >
                  Lihat Pilihan Harga →
                </a>
              </div>

              <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Sekali Bayar · Aktif Selamanya
                </span>
                <span aria-hidden="true">·</span>
                <span>7 Modul PDF Terpadu</span>
                <span aria-hidden="true">·</span>
                <span>Tersedia Versi Gratis Beriklan</span>
                <span aria-hidden="true">·</span>
                <span>Bisa Upgrade Paket Kapan Saja</span>
              </div>
            </ScrollReveal>

            <ScrollReveal delayMs={120} className="lg:col-span-6">
              <HeroVectorStudio />
            </ScrollReveal>
          </div>
        </section>

        {/* Capabilities Bento Grid */}
        <section
          id="fitur"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] py-16"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
            <ScrollReveal className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                Tujuh Modul Kerja dalam Satu Aplikasi
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                Termasuk Kompres PDF &amp; Scan PDF via kamera di Paket Profesional, terhubung Google Drive, dan dapat diinstal sebagai PWA.
              </p>
            </ScrollReveal>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-6 gap-5">
              {ALL_WORKSPACE_FEATURES.map((feat, idx) => {
                const Icon = FEATURE_ICONS[feat.id];
                const spanClass =
                  idx < 2 ? 'md:col-span-3' : idx < 5 ? 'md:col-span-2' : 'md:col-span-3';
                const unlocked = isActiveUser && allowedFeatures.includes(feat.id);

                return (
                  <ScrollReveal
                    key={feat.id}
                    delayMs={idx * 65}
                    className={`${spanClass} h-full`}
                  >
                    <div className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60 p-6 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-mono font-semibold text-slate-400 tabular-nums">
                            0{idx + 1}.
                          </span>
                          {firebaseUser && (
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
                                unlocked
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {unlocked ? (
                                <>
                                  <Check className="w-3.5 h-3.5" /> Aktif
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3.5 h-3.5" /> Belum Aktif
                                </>
                              )}
                            </span>
                          )}
                        </div>
                        <div className="mt-4 flex items-center gap-2.5">
                          <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            {feat.label}
                          </h3>
                        </div>
                        <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {feat.shortDesc}
                        </p>
                      </div>
                      <p className="mt-5 pt-4 border-t border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        {feat.highlight}
                      </p>
                    </div>
                  </ScrollReveal>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pilihan Harga (3 Paket Sekali Bayar + Versi Gratis Beriklan) */}
        <section
          id="harga"
          className="border-t border-slate-200 dark:border-slate-800 py-16"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
            <ScrollReveal className="max-w-2xl">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                Tanpa Biaya Bulanan · Aktif Selamanya (Lifetime)
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                3 Pilihan Paket Sekali Bayar &amp; Versi Gratis
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                Login dengan Google, pilih paket sekali bayar lalu bayar via QRIS dan unggah bukti transfer — atau langsung mulai gratis dengan akses Paket Dasar beriklan. Semua paket bisa di-upgrade kapan saja.
              </p>
            </ScrollReveal>

            <div className="mt-10 grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
              {PRICING_PLANS.map((plan, idx) => {
                const planRank = PLAN_RANK[plan.id];
                const isCurrentPlan = currentPlanRank > 0 && currentPlanRank === planRank;
                const isLowerOrIncluded = currentPlanRank > planRank;
                const isUpgradeTarget = currentPlanRank > 0 && planRank > currentPlanRank;
                const pricing = getDiscountedPlanPrice(plan.priceIdr, promoConfig);

                return (
                  <ScrollReveal key={plan.id} delayMs={idx * 85} className="h-full">
                    <div
                      className={`h-full rounded-2xl border p-6 sm:p-7 flex flex-col justify-between ${
                        isCurrentPlan
                          ? 'border-emerald-500 bg-emerald-50/35 dark:bg-emerald-950/20'
                          : plan.recommended
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/35 dark:bg-blue-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{plan.audience}</span>
                          {isCurrentPlan ? (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              Paket Aktif Anda
                            </span>
                          ) : pricing.hasDiscount ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 font-bold text-[11px]">
                              {pricing.badgeText}
                            </span>
                          ) : plan.recommended ? (
                            <span className="font-semibold text-blue-600 dark:text-blue-400">
                              Paling Populer
                            </span>
                          ) : null}
                        </div>
                        <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
                          {plan.name}
                        </h3>
                        <div className="mt-4 space-y-1">
                          {pricing.hasDiscount && (
                            <div className="flex items-center gap-2 text-xs">
                              <del className="font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                                {formatIdr(pricing.originalPriceIdr)}
                              </del>
                              <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                Harga Promo
                              </span>
                            </div>
                          )}
                          <div className="flex items-baseline gap-2.5">
                            <span className="text-3xl font-bold font-mono tracking-tight text-slate-900 dark:text-white tabular-nums">
                              {formatIdr(pricing.finalPriceIdr)}
                            </span>
                            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                              Sekali Bayar
                            </span>
                          </div>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {plan.billingNote}
                        </p>
                        <p className="mt-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {plan.summary}
                        </p>

                        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            Modul yang Dibuka ({plan.features.length} Fitur):
                          </p>
                          <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                            {plan.deliverables.map((item) => (
                              <li key={item} className="flex items-start gap-2">
                                <Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {isCurrentPlan ? (
                        <button
                          type="button"
                          onClick={() => onEnterWorkspace(allowedFeatures[0])}
                          className="mt-7 w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                        >
                          Aktif Selamanya · Buka Workspace
                        </button>
                      ) : isLowerOrIncluded ? (
                        <button
                          type="button"
                          disabled
                          className="mt-7 w-full py-2.5 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs font-semibold cursor-not-allowed"
                        >
                          Sudah Termasuk di Paket Anda
                        </button>
                      ) : isUpgradeTarget ? (
                        <button
                          type="button"
                          onClick={() => onOpenCheckout(plan.id)}
                          className="mt-7 w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          Upgrade ke {plan.name}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenCheckout(plan.id)}
                          className={`mt-7 w-full py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors ${
                            plan.recommended
                              ? 'bg-blue-600 hover:bg-blue-700 text-white'
                              : 'bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white'
                          }`}
                        >
                          Pilih {plan.name} &amp; Bayar QRIS
                        </button>
                      )}
                    </div>
                  </ScrollReveal>
                );
              })}
            </div>

            {/* Free Ad-Supported Plan Strip */}
            <ScrollReveal delayMs={120} className="mt-6">
              <div
                className={`rounded-2xl border p-6 flex flex-col md:flex-row md:items-center justify-between gap-5 ${
                  isFreePlanUser
                    ? 'border-emerald-500 bg-emerald-50/35 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70'
                }`}
              >
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                      <Megaphone className="w-3.5 h-3.5" />
                      Versi Gratis · Didukung Iklan &amp; Watermark
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      Rp 0 / Gratis Selamanya
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Akses Paket Dasar Gratis (PDF ⇄ Word &amp; Gambar ⇄ PDF dua arah)
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Masuk dengan akun Google dan langsung pakai modul PDF ⇄ Word &amp; Gambar ⇄ PDF secara gratis dengan iklan serta watermark HSN pada hasil ekspor. Anda dapat upgrade ke paket berbayar kapan saja untuk menghapus iklan &amp; watermark selamanya.
                  </p>
                </div>

                <div className="shrink-0">
                  {isFreePlanUser ? (
                    <button
                      type="button"
                      onClick={() => onEnterWorkspace(allowedFeatures[0] ?? 'word-pdf')}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      Aktif · Buka Workspace Gratis
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : currentPlanRank >= 2 ? (
                    <span className="inline-block px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 text-center">
                      Anda sudah di paket bebas iklan &amp; watermark
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={activatingFree}
                      onClick={() => void handleActivateFreeTier()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      {activatingFree ? 'Mengaktifkan...' : 'Mulai Gratis (Dengan Iklan)'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </ScrollReveal>
          </div>
        </section>

        {/* Ulasan Pengguna */}
        <section
          id="ulasan"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] py-16"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
            <ScrollReveal className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                  Ulasan Pengguna
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Dipercaya untuk Pekerjaan Dokumen Harian
                </h2>
                <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                  Pengalaman nyata pengguna dari kalangan administrasi, pendidik, desainer, hingga praktisi hukum.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 shrink-0">
                <div className="flex items-center gap-0.5 text-amber-500" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((s) => (
                    <Star key={s} className="w-4 h-4 fill-current" />
                  ))}
                </div>
                <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                  4.9 / 5
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span>Evaluasi pengguna aktif</span>
              </div>
            </ScrollReveal>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-5">
              {TESTIMONIALS.map((item, idx) => (
                <ScrollReveal key={item.name} delayMs={idx * 70} className="h-full">
                  <article className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-6 flex flex-col justify-between gap-5">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-0.5 text-amber-500" aria-label="Rating 5 dari 5 bintang">
                          {[0, 1, 2, 3, 4].map((s) => (
                            <Star key={s} className="w-3.5 h-3.5 fill-current" />
                          ))}
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {item.planUsed}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                        &ldquo;{item.quote}&rdquo;
                      </p>
                    </div>

                    <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-blue-600/10 text-blue-700 dark:text-blue-300 font-bold text-xs flex items-center justify-center shrink-0">
                        {item.name
                          .split(' ')
                          .slice(0, 2)
                          .map((n) => n[0])
                          .join('')}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {item.role} · {item.org}
                        </p>
                      </div>
                    </div>
                  </article>
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ (Pertanyaan yang Sering Diajukan) */}
        <section
          id="faq"
          className="border-t border-slate-200 dark:border-slate-800 py-16"
        >
          <div className="max-w-[960px] mx-auto px-4 sm:px-6">
            <ScrollReveal className="text-center max-w-2xl mx-auto">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                FAQ · Pertanyaan Umum
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                Informasi Seputar Fitur, Lisensi, dan Versi Gratis
              </h2>
              <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300">
                Jawaban singkat mengenai perbedaan paket, watermark, aktivasi QRIS, dan keamanan dokumen.
              </p>
            </ScrollReveal>

            <div className="mt-10 space-y-3">
              {FAQ_ITEMS.map((faq, idx) => {
                const isOpen = openFaqIndex === idx;
                const panelId = `faq-panel-${idx}`;
                return (
                  <ScrollReveal key={faq.question} delayMs={idx * 50}>
                    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {faq.question}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div
                          id={panelId}
                          className="px-5 pb-4 pt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800/80"
                        >
                          {faq.answer}
                        </div>
                      )}
                    </div>
                  </ScrollReveal>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] pt-12 pb-8">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            {/* Brand Column */}
            <div className="md:col-span-5 space-y-3">
              <a
                href="#beranda"
                className="inline-flex items-center gap-2.5 text-slate-900 dark:text-white"
              >
                <HsnLogo className="w-8 h-8 shrink-0" />
                <span className="text-[15px] font-bold tracking-tight">HSN PDF Converter</span>
              </a>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-sm">
                Ruang kerja dokumen PDF terpadu langsung di browser oleh HSN Creative. Mendukung konversi dua arah, kolase, kompresi, scan kamera, dan editor PDF lengkap tanpa mengirim file ke server luar.
              </p>
            </div>

            {/* Menu Navigasi */}
            <div className="md:col-span-3 space-y-3">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Menu Navigasi
              </h3>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  <a href="#beranda" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    Beranda
                  </a>
                </li>
                <li>
                  <a href="#fitur" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    7 Modul Fitur
                  </a>
                </li>
                <li>
                  <a href="#harga" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    Paket &amp; Harga Lifetime
                  </a>
                </li>
                <li>
                  <a href="#ulasan" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    Ulasan Pengguna
                  </a>
                </li>
                <li>
                  <a href="#faq" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    Tanya Jawab (FAQ)
                  </a>
                </li>
              </ul>
            </div>

            {/* Akses & Paket */}
            <div className="md:col-span-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Akses &amp; Lisensi
              </h3>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  {isActiveUser ? (
                    <button
                      type="button"
                      onClick={() => onEnterWorkspace(allowedFeatures[0] ?? 'word-pdf')}
                      className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-left"
                    >
                      Buka Ruang Kerja PDF Anda
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={activatingFree}
                      onClick={() => void handleActivateFreeTier()}
                      className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-left disabled:opacity-60"
                    >
                      {activatingFree ? 'Mengaktifkan Versi Gratis...' : 'Mulai Versi Gratis (Beriklan & Watermark)'}
                    </button>
                  )}
                </li>
                {PRICING_PLANS.map((plan) => {
                  const pPricing = getDiscountedPlanPrice(plan.priceIdr, promoConfig);
                  return (
                    <li key={plan.id}>
                      <button
                        type="button"
                        onClick={() => onOpenCheckout(plan.id)}
                        className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-left"
                      >
                        {plan.name} (
                        {pPricing.hasDiscount && (
                          <del className="opacity-60 mr-1">{formatIdr(pPricing.originalPriceIdr)}</del>
                        )}
                        {formatIdr(pPricing.finalPriceIdr)} · Sekali Bayar)
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>&copy; 2026 HSN Creative. Seluruh hak cipta dilindungi.</span>
            <span>HSN PDF Converter · Versi Gratis Beriklan &amp; Lisensi Sekali Bayar</span>
          </div>
        </div>
      </footer>

      <SocialProofPopup />
    </div>
  );
}
