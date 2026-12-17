import { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';

interface ProofEntry {
  name: string;
  city: string;
  plan: string;
  timeAgo: string;
}

const PROOF_POOL: ProofEntry[] = [
  { name: 'Budi Santoso', city: 'Jakarta', plan: 'Paket Studio Lengkap', timeAgo: '2 menit lalu' },
  { name: 'Rina Kusuma', city: 'Surabaya', plan: 'Paket Profesional', timeAgo: '4 menit lalu' },
  { name: 'Ahmad Fauzi', city: 'Yogyakarta', plan: 'Paket Profesional', timeAgo: '7 menit lalu' },
  { name: 'Dewi Anggraini', city: 'Bandung', plan: 'Paket Dasar', timeAgo: '9 menit lalu' },
  { name: 'Hendra Wijaya', city: 'Semarang', plan: 'Paket Studio Lengkap', timeAgo: '12 menit lalu' },
  { name: 'Putri Maharani', city: 'Medan', plan: 'Paket Profesional', timeAgo: '15 menit lalu' },
  { name: 'Fajar Pratama', city: 'Bekasi', plan: 'Paket Dasar', timeAgo: '18 menit lalu' },
  { name: 'Siti Rahmawati', city: 'Makassar', plan: 'Paket Studio Lengkap', timeAgo: '21 menit lalu' },
];

export function SocialProofPopup() {
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [index, setIndex] = useState(() => Math.floor(Math.random() * PROOF_POOL.length));

  useEffect(() => {
    if (dismissed) return;

    let showTimeout: number | undefined;
    let hideTimeout: number | undefined;

    const scheduleNext = (delayMs: number) => {
      showTimeout = window.setTimeout(() => {
        setIndex((prev) => (prev + 1) % PROOF_POOL.length);
        setVisible(true);

        const displayMs = 5500 + Math.floor(Math.random() * 1500);
        hideTimeout = window.setTimeout(() => {
          setVisible(false);
          const nextGapMs = 13000 + Math.floor(Math.random() * 11000);
          scheduleNext(nextGapMs);
        }, displayMs);
      }, delayMs);
    };

    // Initial delay feels realistic (~6s after opening landing page)
    scheduleNext(6000);

    return () => {
      if (showTimeout !== undefined) window.clearTimeout(showTimeout);
      if (hideTimeout !== undefined) window.clearTimeout(hideTimeout);
    };
  }, [dismissed]);

  if (dismissed || !visible) {
    return null;
  }

  const item = PROOF_POOL[index];

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-40 max-w-[calc(100vw-2rem)] sm:max-w-xs rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-xl p-3 flex items-start gap-2.5 animate-in fade-in slide-in-from-bottom-3 duration-300"
    >
      <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
        <CheckCircle2 className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1 pr-1">
        <p className="text-xs text-slate-800 dark:text-slate-100 leading-snug">
          <span className="font-bold">{item.name}</span> ({item.city}) baru saja mengaktifkan{' '}
          <span className="font-semibold text-blue-600 dark:text-blue-400">{item.plan}</span>
        </p>
        <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
          Terverifikasi QRIS · {item.timeAgo}
        </p>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Tutup notifikasi pembeli"
        className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
