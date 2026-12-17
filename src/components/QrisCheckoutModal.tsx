import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  ImagePlus,
  LogIn,
  QrCode,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_WORKSPACE_FEATURES,
  formatIdr,
  getDiscountedPlanPrice,
  PaidPlanId,
  PLAN_RANK,
  PRICING_PLANS,
  PromoConfig,
  QRIS_IMAGE_PATH,
  QRIS_MERCHANT,
} from '../config/plans';
import { useAuth } from '../contexts/AuthContext';
import { submitActivationPaymentRequest } from '../services/accountService';
import { ToastMessage, WorkspaceMode } from '../types/pdf';
import { compressReceiptImage } from '../utils/compressReceipt';

interface QrisCheckoutModalProps {
  open: boolean;
  initialPlanId: PaidPlanId;
  promoConfig?: PromoConfig | null;
  onClose: () => void;
  onNotify: (type: ToastMessage['type'], text: string) => void;
}

export function QrisCheckoutModal({
  open,
  initialPlanId,
  promoConfig,
  onClose,
  onNotify,
}: QrisCheckoutModalProps) {
  const { firebaseUser, account, isAdmin, signInWithGoogle } = useAuth();
  const [selectedPlanId, setSelectedPlanId] = useState<PaidPlanId>(initialPlanId);
  const [selectedFeatures, setSelectedFeatures] = useState<WorkspaceMode[]>([]);
  const [payerName, setPayerName] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [note, setNote] = useState('');
  const [proofImageDataUrl, setProofImageDataUrl] = useState<string>('');
  const [proofFileName, setProofFileName] = useState<string>('');
  const [compressingProof, setCompressingProof] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [submittedRequestId, setSubmittedRequestId] = useState<string | null>(null);
  const proofInputRef = useRef<HTMLInputElement | null>(null);

  const currentPlanRank =
    !isAdmin && account?.accountStatus === 'active' ? PLAN_RANK[account.planId] ?? 0 : 0;
  const isUpgradeMode = currentPlanRank > 0 && currentPlanRank < 4;

  useEffect(() => {
    if (!open) return;
    let resolvedPlanId: PaidPlanId = initialPlanId;
    if (isUpgradeMode && PLAN_RANK[initialPlanId] <= currentPlanRank) {
      resolvedPlanId =
        currentPlanRank <= 1 ? 'starter' : currentPlanRank === 2 ? 'pro' : 'studio';
    }
    setSelectedPlanId(resolvedPlanId);
    const plan = PRICING_PLANS.find((p) => p.id === resolvedPlanId) ?? PRICING_PLANS[1];
    setSelectedFeatures([...plan.features]);
    setSubmittedRequestId(null);
    setPaymentRef('');
    setNote('');
    setProofImageDataUrl('');
    setProofFileName('');
  }, [open, initialPlanId, isUpgradeMode, currentPlanRank]);

  useEffect(() => {
    if (firebaseUser) {
      setPayerName((prev) => prev || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || '');
    }
  }, [firebaseUser]);

  if (!open) return null;

  const selectedPlan = PRICING_PLANS.find((p) => p.id === selectedPlanId) ?? PRICING_PLANS[1];
  const selectedPricing = getDiscountedPlanPrice(selectedPlan.priceIdr, promoConfig);

  const handleSelectPlan = (planId: PaidPlanId) => {
    if (isUpgradeMode && PLAN_RANK[planId] <= currentPlanRank) {
      return;
    }
    setSelectedPlanId(planId);
    const plan = PRICING_PLANS.find((p) => p.id === planId);
    if (plan) {
      setSelectedFeatures([...plan.features]);
    }
  };

  const handleToggleFeature = (featureId: WorkspaceMode) => {
    setSelectedFeatures((prev) => {
      if (prev.includes(featureId)) {
        if (prev.length === 1) return prev;
        return prev.filter((f) => f !== featureId);
      }
      if (prev.length >= selectedPlan.features.length) {
        onNotify(
          'info',
          `${selectedPlan.name} mencakup maksimal ${selectedPlan.features.length} modul fitur. Pilih paket lebih tinggi untuk membuka semua modul.`
        );
        return prev;
      }
      return [...prev, featureId];
    });
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
      onNotify('success', 'Berhasil masuk dengan akun Google.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Gagal masuk dengan Google. Silakan coba lagi.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleProofFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressingProof(true);
    try {
      const compressed = await compressReceiptImage(file);
      setProofImageDataUrl(compressed);
      setProofFileName(file.name);
      onNotify('success', 'Bukti transfer berhasil dilampirkan.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Gagal memproses gambar bukti transfer.'
      );
    } finally {
      setCompressingProof(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      onNotify('info', 'Silakan masuk dengan akun Google terlebih dahulu.');
      return;
    }
    if (!payerName.trim()) {
      onNotify('error', 'Masukkan nama pengirim pada pembayaran QRIS.');
      return;
    }
    if (!proofImageDataUrl) {
      onNotify('error', 'Wajib unggah screenshot/foto bukti transfer QRIS terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitActivationPaymentRequest({
        user: firebaseUser,
        currentStatus: account?.accountStatus ?? 'inactive',
        planId: selectedPlan.id,
        requestedFeatures: selectedFeatures,
        payerName: payerName.trim(),
        paymentRef: paymentRef.trim(),
        note: note.trim(),
        proofImageDataUrl,
        isUpgrade: isUpgradeMode,
      });
      setSubmittedRequestId(result.requestId);
      onNotify(
        'success',
        'Bukti transfer & konfirmasi pembayaran berhasil dikirim. Menunggu aktivasi admin.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      onNotify(
        'error',
        msg && !msg.trim().startsWith('{')
          ? msg
          : 'Gagal mengirim konfirmasi pembayaran. Pastikan akun Google terverifikasi dan gambar bukti valid.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qris-checkout-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 id="qris-checkout-title" className="text-base font-bold text-slate-900 dark:text-white">
                {isUpgradeMode ? 'Upgrade Paket via QRIS (Sekali Bayar)' : 'Pembayaran QRIS Resmi · Aktif Selamanya'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Scan QRIS, unggah bukti transfer, lalu klik konfirmasi bayar
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup modal pembayaran"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submittedRequestId ? (
          <div className="p-6 sm:p-8 text-center max-w-lg mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
              Konfirmasi &amp; Bukti Transfer Terkirim
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Permintaan {isUpgradeMode ? 'upgrade ke' : 'aktivasi'}{' '}
              <span className="font-semibold text-slate-900 dark:text-white">{selectedPlan.name}</span>{' '}
              telah masuk ke sistem verifikasi. Begitu disetujui admin, seluruh fitur yang dipilih akan aktif selamanya di akun Google Anda.
            </p>

            <div className="mt-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 text-left text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">ID Transaksi</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {submittedRequestId}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Paket</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {selectedPlan.name} (Sekali Bayar · Selamanya)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Nominal Pembayaran</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {selectedPricing.hasDiscount && (
                    <del className="text-slate-400 mr-2 font-normal">
                      {formatIdr(selectedPricing.originalPriceIdr)}
                    </del>
                  )}
                  {formatIdr(selectedPricing.finalPriceIdr)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Status</span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                  <Clock className="w-3.5 h-3.5" />
                  Menunggu Verifikasi Admin
                </span>
              </div>
            </div>

            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
              >
                Selesai
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            {/* Left column: QRIS Scan Card (Only shown inside transaction modal) */}
            <div className="lg:col-span-5 p-5 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col items-center">
              <div className="w-full max-w-[300px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-3 shadow-xs">
                <img
                  src={QRIS_IMAGE_PATH}
                  alt="QRIS Resmi HSN Creative Elektronik"
                  referrerPolicy="no-referrer"
                  className="w-full h-auto rounded-lg object-contain"
                />
              </div>
              <div className="mt-3 w-full max-w-[300px] text-center space-y-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {QRIS_MERCHANT}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nominal tepat:{' '}
                  {selectedPricing.hasDiscount && (
                    <del className="font-mono text-slate-400 mr-1.5 tabular-nums">
                      {formatIdr(selectedPricing.originalPriceIdr)}
                    </del>
                  )}
                  <span className="font-mono font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                    {formatIdr(selectedPricing.finalPriceIdr)}
                  </span>
                </p>
                {selectedPricing.hasDiscount && (
                  <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    Promo Aktif · {selectedPricing.badgeText}
                  </p>
                )}
                <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Sekali Bayar · Aktif Selamanya (Lifetime)
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                  Mendukung GoPay, OVO, DANA, ShopeePay, LinkAja, BCA, Mandiri, BRI, BNI, &amp; seluruh aplikasi QRIS.
                </p>
              </div>
            </div>

            {/* Right column: Plan + Features + Mandatory Transfer Proof + Confirmation Form */}
            <form onSubmit={handleSubmit} className="lg:col-span-7 p-5 sm:p-6 space-y-4">
              {isUpgradeMode && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 px-3.5 py-2.5 text-xs text-blue-800 dark:text-blue-200">
                  Mode Upgrade Paket — akses modul Anda saat ini tetap aktif selama verifikasi upgrade berlangsung.
                </div>
              )}

              {/* Plan switcher */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  1. Pilih Paket (Sekali Bayar · Lifetime)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PRICING_PLANS.map((plan) => {
                    const active = plan.id === selectedPlanId;
                    const disabledByRank = isUpgradeMode && PLAN_RANK[plan.id] <= currentPlanRank;
                    const planPricing = getDiscountedPlanPrice(plan.priceIdr, promoConfig);
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        disabled={disabledByRank}
                        onClick={() => handleSelectPlan(plan.id)}
                        className={`p-2.5 rounded-xl border text-left transition-colors ${
                          disabledByRank
                            ? 'border-slate-200 dark:border-slate-800 opacity-45 cursor-not-allowed bg-slate-50 dark:bg-slate-900'
                            : active
                            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 dark:border-blue-500'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {plan.name.replace('Paket ', '')}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-baseline gap-1">
                          {planPricing.hasDiscount && (
                            <del className="text-[10px] font-mono text-slate-400 tabular-nums">
                              {formatIdr(planPricing.originalPriceIdr)}
                            </del>
                          )}
                          <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                            {formatIdr(planPricing.finalPriceIdr)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {disabledByRank ? 'Sudah aktif' : `${plan.features.length} fitur`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Requested Features checklist */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    2. Fitur yang Dibuka ({selectedFeatures.length}/{selectedPlan.features.length} modul)
                  </label>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Aktif selamanya
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ALL_WORKSPACE_FEATURES.map((feat) => {
                    const checked = selectedFeatures.includes(feat.id);
                    const inPlan = selectedPlan.features.includes(feat.id);
                    return (
                      <button
                        key={feat.id}
                        type="button"
                        onClick={() => handleToggleFeature(feat.id)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left text-xs transition-colors ${
                          checked
                            ? 'border-blue-600/80 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{feat.label}</div>
                          {!inPlan && !checked && (
                            <div className="text-[10px] text-slate-400">Tersedia di paket lebih tinggi</div>
                          )}
                        </div>
                        <span
                          className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Google Account Gate or Payment Form */}
              {!firebaseUser ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    3. Masuk dengan Akun Google Anda
                  </p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Masuk dengan akun Google agar bukti transfer &amp; aktivasi paket langsung tersimpan ke akun Anda.
                  </p>
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={handleGoogleSignIn}
                    className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    {signingIn ? 'Menghubungkan Google...' : 'Masuk dengan Google'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 dark:text-slate-400">Akun Google terdaftar</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[240px]">
                      {firebaseUser.email}
                    </span>
                  </div>

                  {/* Mandatory Transfer Proof Upload */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      3. Unggah Bukti Transfer QRIS (Wajib) *
                    </label>
                    <input
                      ref={proofInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleProofFileChange}
                      className="hidden"
                    />
                    {proofImageDataUrl ? (
                      <div className="flex items-center gap-3 p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20">
                        <img
                          src={proofImageDataUrl}
                          alt="Preview bukti transfer QRIS"
                          className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 truncate">
                            Bukti transfer siap dikirim
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {proofFileName || 'bukti-transfer.jpg'}
                          </p>
                          <div className="mt-1.5 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => proofInputRef.current?.click()}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              <Upload className="w-3 h-3" />
                              Ganti Gambar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setProofImageDataUrl('');
                                setProofFileName('');
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={compressingProof}
                        onClick={() => proofInputRef.current?.click()}
                        className="w-full flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40 hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/20 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <ImagePlus className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>
                          {compressingProof
                            ? 'Memproses gambar bukti transfer...'
                            : 'Pilih Screenshot / Foto Bukti Transfer QRIS (JPG, PNG, WebP)'}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="qris-payer-name"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Nama Pengirim QRIS *
                      </label>
                      <input
                        id="qris-payer-name"
                        type="text"
                        required
                        maxLength={120}
                        value={payerName}
                        onChange={(e) => setPayerName(e.target.value)}
                        placeholder="Nama pemilik e-wallet / rekening"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="qris-ref"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        No. Referensi / RRN (opsional)
                      </label>
                      <input
                        id="qris-ref"
                        type="text"
                        maxLength={120}
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                        placeholder="Contoh: 412984012839"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="qris-note"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Catatan / Kontak WhatsApp (opsional)
                    </label>
                    <input
                      id="qris-note"
                      type="text"
                      maxLength={500}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Contoh: Sudah bayar via BCA Mobile pukul 14:15"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="pt-1 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        {proofImageDataUrl
                          ? 'Bukti siap diverifikasi admin'
                          : 'Unggah bukti transfer untuk konfirmasi'}
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || compressingProof || !proofImageDataUrl}
                      className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
                    >
                      {submitting
                        ? 'Mengirim Konfirmasi...'
                        : `Konfirmasi Bayar ${formatIdr(selectedPricing.finalPriceIdr)}`}
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
