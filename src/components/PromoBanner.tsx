import { useEffect, useState } from 'react';
import { Clock, Sparkles, Tag } from 'lucide-react';
import { formatIdr, isPromoActive, PromoConfig } from '../config/plans';

interface PromoBannerProps {
  promo: PromoConfig | null | undefined;
  onCtaClick?: () => void;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}h ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

export function PromoBanner({ promo, onCtaClick }: PromoBannerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!promo?.enabled) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [promo]);

  if (!isPromoActive(promo, nowMs) || !promo) {
    return null;
  }

  const discountLabel =
    promo.discountType === 'percent'
      ? `DISKON ${Math.max(1, Math.min(90, Math.round(promo.discountValue)))}%`
      : `POTONGAN ${formatIdr(Math.round(promo.discountValue))}`;

  const remainingMs = promo.expiresAtMs !== null ? Math.max(0, promo.expiresAtMs - nowMs) : null;

  return (
    <div className="sticky top-16 z-20 border-b border-amber-300/60 dark:border-amber-700/50 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white shadow-sm">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-center sm:justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0 justify-center">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-xs font-extrabold tracking-wide text-[10px] sm:text-[11px] shrink-0">
            <Tag className="w-3 h-3" />
            {discountLabel}
          </span>
          <span className="font-semibold truncate flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
            {promo.title || 'Promo Spesial Paket Lifetime'}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {remainingMs !== null && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-950/30 font-mono tabular-nums text-[11px] font-bold">
              <Clock className="w-3 h-3" />
              <span>Berakhir {formatCountdown(remainingMs)}</span>
            </div>
          )}
          <a
            href="#harga"
            onClick={(e) => {
              if (onCtaClick) {
                e.preventDefault();
                onCtaClick();
              }
            }}
            className="px-3 py-1 rounded-lg bg-white text-slate-900 hover:bg-amber-50 font-bold text-[11px] transition-colors shadow-xs whitespace-nowrap"
          >
            Ambil Promo
          </a>
        </div>
      </div>
    </div>
  );
}
