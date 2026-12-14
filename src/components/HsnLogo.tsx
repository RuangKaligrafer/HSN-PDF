interface HsnLogoProps {
  className?: string;
}

/**
 * Custom geometric brand emblem for HSN — combines a precision folded document sheet,
 * a swift upward workflow ribbon ("mempermudah pekerjaan"), and bold HSN monogram identity.
 */
export function HsnLogo({ className = 'w-8 h-8' }: HsnLogoProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="hsn-bg-grad" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="55%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id="hsn-accent-grad" x1="12" y1="28" x2="33" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>

      {/* Rounded precision square base */}
      <rect width="40" height="40" rx="10" fill="url(#hsn-bg-grad)" />

      {/* Subtle folded page silhouette corner */}
      <path
        d="M27.5 4.5H31.5C33.7091 4.5 35.5 6.29086 35.5 8.5V12.5L27.5 4.5Z"
        fill="#FFFFFF"
        fillOpacity="0.22"
      />

      {/* Effortless upward flow / checkmark-arrow ribbon symbolizing speed & ease */}
      <path
        d="M8.5 14.5L13.2 19.2L22.5 9.8"
        stroke="url(#hsn-accent-grad)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.2 9.8H22.8V14.4"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp geometric HSN wordmark bar at bottom of emblem */}
      <text
        x="20"
        y="32.2"
        textAnchor="middle"
        fill="#FFFFFF"
        fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
        fontSize="11.5"
        fontWeight="800"
        letterSpacing="0.8"
      >
        HSN
      </text>
    </svg>
  );
}
