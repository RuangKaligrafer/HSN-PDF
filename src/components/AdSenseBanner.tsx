import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Megaphone } from 'lucide-react';

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

interface AdSenseBannerProps {
  onRequestUpgrade: () => void;
  variant?: 'workspace' | 'landing';
}

interface AdConfig {
  configured: boolean;
  client: string;
  bannerSlot: string;
}

const ENV_ADSENSE_CLIENT = (import.meta.env.VITE_ADSENSE_CLIENT || '').trim();
const ENV_ADSENSE_SLOT = (import.meta.env.VITE_ADSENSE_BANNER_SLOT || '').trim();

export function AdSenseBanner({ onRequestUpgrade, variant = 'workspace' }: AdSenseBannerProps) {
  const [adConfig, setAdConfig] = useState<AdConfig>(() => ({
    configured: /^ca-pub-\d{10,20}$/.test(ENV_ADSENSE_CLIENT),
    client: ENV_ADSENSE_CLIENT,
    bannerSlot: ENV_ADSENSE_SLOT,
  }));
  const insRef = useRef<HTMLModElement | null>(null);
  const pushedRef = useRef(false);

  useEffect(() => {
    if (adConfig.configured) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/public-ads-config');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as AdConfig;
        if (data.configured && data.client && !cancelled) {
          setAdConfig(data);
        }
      } catch {
        // Fallback preview card stays clean if offline
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adConfig.configured]);

  useEffect(() => {
    if (!adConfig.configured || !adConfig.client) return;

    const scriptId = 'hsn-google-adsense-script';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
        adConfig.client
      )}`;
      document.head.appendChild(script);
    }

    if (adConfig.bannerSlot && insRef.current && !pushedRef.current) {
      pushedRef.current = true;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // Ignore adblocker or duplicate push
      }
    }
  }, [adConfig]);

  return (
    <aside
      aria-label="Iklan Versi Gratis"
      className={`border-b border-amber-200/80 dark:border-amber-900/50 bg-amber-50/75 dark:bg-amber-950/25 ${
        variant === 'workspace' ? 'px-4 sm:px-6 py-2 shrink-0' : 'px-4 sm:px-6 py-3'
      }`}
    >
      <div className="max-w-[1680px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 w-full">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 text-[10px] font-bold uppercase tracking-wider shrink-0">
            <Megaphone className="w-3 h-3" />
            Iklan
          </span>

          {adConfig.configured && adConfig.bannerSlot ? (
            <div className="flex-1 min-w-0 overflow-hidden min-h-[50px] flex items-center justify-center">
              <ins
                ref={insRef}
                className="adsbygoogle block w-full"
                style={{ display: 'block', minHeight: 50 }}
                data-ad-client={adConfig.client}
                data-ad-slot={adConfig.bannerSlot}
                data-ad-format="horizontal"
                data-full-width-responsive="true"
              />
            </div>
          ) : (
            <p className="text-xs text-slate-700 dark:text-slate-200 truncate">
              Anda menggunakan <strong>Versi Gratis (Beriklan &amp; Watermark)</strong> — Upgrade ke Paket Dasar Rp 29.000 sekali bayar untuk bebas iklan &amp; tanpa watermark selamanya.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onRequestUpgrade}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <span>Hapus Iklan · Upgrade</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
      </div>
    </aside>
  );
}
