interface HsnLogoProps {
  className?: string;
}

/**
 * Brand app emblem for HSN PDF Work Konverter.
 * Uses the high-resolution squircle app icon for crisp visual consistency across web & PWA.
 */
export function HsnLogo({ className = 'w-8 h-8' }: HsnLogoProps) {
  return (
    <img
      src="/app-icon.png"
      alt="HSN PDF Work Konverter"
      draggable={false}
      className={`${className} rounded-xl bg-white object-contain shadow-xs ring-1 ring-slate-200/90 dark:ring-slate-700/70 select-none`}
    />
  );
}
