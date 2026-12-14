export function HeroVectorStudio() {
  return (
    <div
      aria-hidden="true"
      className="relative h-full min-h-[340px] lg:min-h-[430px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden select-none flex items-center justify-center p-4 sm:p-6"
    >
      {/* Subtle architectural coordinate dot-grid */}
      <div className="absolute inset-0 canvas-desk-bg opacity-65" />

      {/* Soft ambient accent glow */}
      <div className="pointer-events-none absolute -top-16 -right-16 w-64 h-64 rounded-full bg-blue-500/12 dark:bg-blue-500/18 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-16 -left-12 w-56 h-56 rounded-full bg-indigo-500/10 dark:bg-cyan-500/15 blur-3xl" />

      {/* Animated SVG connecting vector paths */}
      <svg
        viewBox="0 0 560 400"
        fill="none"
        className="relative z-10 w-full max-w-[520px] h-auto drop-shadow-xs"
      >
        <defs>
          <linearGradient id="hsnVecBlue" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#0EA5E9" />
          </linearGradient>
          <linearGradient id="hsnVecRed" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#EF4444" />
            <stop offset="100%" stopColor="#F97316" />
          </linearGradient>
          <linearGradient id="hsnVecEmerald" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#06B6D4" />
          </linearGradient>
          <clipPath id="hsnSweepClip">
            <rect x="200" y="214" width="220" height="122" rx="12" />
          </clipPath>
        </defs>

        {/* Animated dashed Bezier data links between PDF, Image, and Edit modules */}
        <path
          d="M 178 132 C 240 132, 260 112, 326 112"
          stroke="#3B82F6"
          strokeWidth="2.2"
          strokeDasharray="6 6"
          strokeLinecap="round"
          className="animate-hsn-dash opacity-80"
        />
        <path
          d="M 118 206 C 118 272, 146 290, 200 290"
          stroke="#10B981"
          strokeWidth="2.2"
          strokeDasharray="6 6"
          strokeLinecap="round"
          className="animate-hsn-dash opacity-75"
        />
        <path
          d="M 436 196 C 436 246, 422 268, 404 274"
          stroke="#6366F1"
          strokeWidth="2"
          strokeDasharray="5 6"
          strokeLinecap="round"
          className="animate-hsn-dash opacity-75"
        />

        {/* MODULE 1 (Left Floating): Vector PDF & Word Sheet */}
        <g className="animate-hsn-float">
          <rect
            x="28"
            y="42"
            width="154"
            height="168"
            rx="16"
            className="fill-white dark:fill-slate-800 stroke-slate-200 dark:stroke-slate-700"
            strokeWidth="1.5"
          />
          {/* Document Fold Corner */}
          <path
            d="M 146 42 L 182 78 L 146 78 Z"
            className="fill-slate-100 dark:fill-slate-700"
          />
          {/* PDF Badge */}
          <rect x="44" y="58" width="46" height="22" rx="6" fill="url(#hsnVecRed)" />
          <text
            x="67"
            y="73"
            textAnchor="middle"
            fontSize="11"
            fontWeight="800"
            fill="#FFFFFF"
            fontFamily="ui-monospace, monospace"
          >
            PDF
          </text>
          {/* Word Mini Badge */}
          <rect x="98" y="58" width="38" height="22" rx="6" fill="url(#hsnVecBlue)" />
          <text
            x="117"
            y="73"
            textAnchor="middle"
            fontSize="11"
            fontWeight="800"
            fill="#FFFFFF"
            fontFamily="ui-monospace, monospace"
          >
            DOC
          </text>

          {/* Animated document skeleton lines */}
          <rect x="44" y="96" width="118" height="8" rx="4" className="fill-slate-200 dark:fill-slate-600" />
          <rect x="44" y="112" width="96" height="7" rx="3.5" className="fill-slate-200/80 dark:fill-slate-600/80" />
          <rect x="44" y="126" width="110" height="7" rx="3.5" className="fill-slate-200/80 dark:fill-slate-600/80" />

          {/* Mini bidirectional arrows box */}
          <rect
            x="44"
            y="148"
            width="122"
            height="42"
            rx="10"
            className="fill-blue-50 dark:fill-blue-950/60 stroke-blue-200 dark:stroke-blue-800"
            strokeWidth="1.2"
          />
          <text
            x="105"
            y="167"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            className="fill-blue-700 dark:fill-blue-300"
          >
            PDF ⇄ Word &amp; Pecah
          </text>
          <rect x="60" y="175" width="90" height="4" rx="2" className="fill-blue-200 dark:fill-blue-800" />
          <rect x="60" y="175" width="54" height="4" rx="2" fill="#2563EB" />
        </g>

        {/* MODULE 2 (Top Right Floating): Vector Image & Collage Card */}
        <g className="animate-hsn-float-delayed">
          <rect
            x="324"
            y="34"
            width="206"
            height="164"
            rx="16"
            className="fill-white dark:fill-slate-800 stroke-slate-200 dark:stroke-slate-700"
            strokeWidth="1.5"
          />
          {/* Card Header */}
          <circle cx="344" cy="54" r="5" fill="#10B981" />
          <text
            x="356"
            y="58"
            fontSize="11"
            fontWeight="700"
            className="fill-slate-800 dark:fill-slate-100"
          >
            Gambar &amp; Kolase
          </text>

          {/* Landscape Vector Thumbnail */}
          <rect
            x="340"
            y="72"
            width="92"
            height="72"
            rx="10"
            className="fill-sky-50 dark:fill-slate-900 stroke-sky-200 dark:stroke-slate-700"
            strokeWidth="1.2"
          />
          <circle cx="364" cy="94" r="9" fill="#F59E0B" />
          <path
            d="M 344 140 L 368 110 L 388 128 L 404 114 L 428 140 Z"
            fill="url(#hsnVecBlue)"
            opacity="0.88"
          />

          {/* 2x2 Collage Grid Preview */}
          <rect
            x="442"
            y="72"
            width="34"
            height="33"
            rx="6"
            className="fill-indigo-100 dark:fill-indigo-950 stroke-indigo-300 dark:stroke-indigo-700"
            strokeWidth="1.2"
          />
          <rect
            x="482"
            y="72"
            width="34"
            height="33"
            rx="6"
            className="fill-emerald-100 dark:fill-emerald-950 stroke-emerald-300 dark:stroke-emerald-700"
            strokeWidth="1.2"
          />
          <rect
            x="442"
            y="111"
            width="34"
            height="33"
            rx="6"
            className="fill-amber-100 dark:fill-amber-950 stroke-amber-300 dark:stroke-amber-700"
            strokeWidth="1.2"
          />
          <rect
            x="482"
            y="111"
            width="34"
            height="33"
            rx="6"
            className="fill-blue-100 dark:fill-blue-950 stroke-blue-300 dark:stroke-blue-700"
            strokeWidth="1.2"
          />

          <text
            x="340"
            y="164"
            fontSize="10"
            fontWeight="600"
            className="fill-slate-500 dark:fill-slate-400"
          >
            JPG · PNG · WebP → PDF HD
          </text>
          <rect x="340" y="173" width="176" height="8" rx="4" className="fill-slate-100 dark:fill-slate-700" />
          <rect x="340" y="173" width="128" height="8" rx="4" fill="url(#hsnVecEmerald)" />
        </g>

        {/* MODULE 3 (Bottom Center): Interactive Vector Edit Canvas (Text, Sticker, Bg Remove) */}
        <g>
          <rect
            x="194"
            y="206"
            width="244"
            height="152"
            rx="18"
            className="fill-white dark:fill-slate-800 stroke-blue-500/60 dark:stroke-blue-400/50"
            strokeWidth="1.8"
          />

          {/* Top Toolbar inside Editor */}
          <rect
            x="208"
            y="220"
            width="216"
            height="28"
            rx="8"
            className="fill-slate-50 dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-700"
            strokeWidth="1"
          />
          <text
            x="222"
            y="238"
            fontSize="11"
            fontWeight="800"
            className="fill-blue-600 dark:fill-blue-400"
          >
            Aa
          </text>
          <rect x="244" y="229" width="38" height="10" rx="4" className="fill-slate-200 dark:fill-slate-700" />
          <rect x="290" y="227" width="46" height="14" rx="5" fill="#2563EB" opacity="0.14" />
          <text
            x="313"
            y="237"
            textAnchor="middle"
            fontSize="8.5"
            fontWeight="700"
            className="fill-blue-700 dark:fill-blue-300"
          >
            Blend
          </text>
          <rect x="344" y="227" width="68" height="14" rx="5" fill="#10B981" opacity="0.16" />
          <text
            x="378"
            y="237"
            textAnchor="middle"
            fontSize="8.5"
            fontWeight="700"
            className="fill-emerald-700 dark:fill-emerald-300"
          >
            Hapus BG
          </text>

          {/* Editable Text Bounding Box */}
          <rect
            x="212"
            y="260"
            width="124"
            height="46"
            rx="8"
            className="fill-blue-50/70 dark:fill-blue-950/40 stroke-blue-500"
            strokeWidth="1.4"
            strokeDasharray="4 3"
          />
          {/* Corner resize handles */}
          <rect x="209" y="257" width="6" height="6" rx="1.5" fill="#2563EB" />
          <rect x="333" y="257" width="6" height="6" rx="1.5" fill="#2563EB" />
          <rect x="209" y="303" width="6" height="6" rx="1.5" fill="#2563EB" />
          <rect x="333" y="303" width="6" height="6" rx="1.5" fill="#2563EB" />

          <text
            x="224"
            y="281"
            fontSize="12"
            fontWeight="700"
            className="fill-slate-900 dark:fill-white"
          >
            Edit PDF &amp; Teks
          </text>
          <text
            x="224"
            y="296"
            fontSize="9.5"
            className="fill-slate-500 dark:fill-slate-400"
          >
            Font, Stiker &amp; Layer
          </text>

          {/* Sticker & Stamp Vector */}
          <g transform="translate(352, 260)">
            <rect
              x="0"
              y="0"
              width="66"
              height="66"
              rx="12"
              className="fill-slate-50 dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-700"
              strokeWidth="1.2"
            />
            <path
              d="M33 12 L38.5 23.5 L51 25.3 L42 34 L44.2 46.5 L33 40.5 L21.8 46.5 L24 34 L15 25.3 L27.5 23.5 Z"
              fill="#F59E0B"
            />
            <text
              x="33"
              y="59"
              textAnchor="middle"
              fontSize="8"
              fontWeight="700"
              className="fill-slate-500 dark:fill-slate-400"
            >
              STIKER
            </text>
          </g>

          {/* Light Sweep over Editor area symbolizing background clean / AI polish */}
          <g clipPath="url(#hsnSweepClip)">
            <rect
              x="180"
              y="214"
              width="52"
              height="122"
              fill="url(#hsnVecBlue)"
              opacity="0.12"
              className="animate-hsn-sweep"
            />
          </g>

          {/* Floating Animated Vector Cursor / Pen Tip */}
          <g className="animate-hsn-edit">
            <path
              d="M 294 294 L 302 318 L 307 308 L 317 303 Z"
              fill="#2563EB"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </g>

          {/* Status strip at bottom of editor card */}
          <rect x="212" y="324" width="124" height="16" rx="8" className="fill-emerald-500/12" />
          <text
            x="274"
            y="335"
            textAnchor="middle"
            fontSize="9"
            fontWeight="700"
            className="fill-emerald-700 dark:fill-emerald-300"
          >
            Sekali Bayar · Lifetime
          </text>
        </g>

        {/* Bottom-left Floating Mini Badge: Gabung & Duplikat */}
        <g className="animate-hsn-float-delayed">
          <rect
            x="32"
            y="252"
            width="136"
            height="68"
            rx="14"
            className="fill-white dark:fill-slate-800 stroke-slate-200 dark:stroke-slate-700"
            strokeWidth="1.5"
          />
          <rect x="48" y="268" width="22" height="28" rx="4" fill="#2563EB" opacity="0.2" />
          <rect x="54" y="274" width="22" height="28" rx="4" fill="#2563EB" />
          <text
            x="65"
            y="292"
            textAnchor="middle"
            fontSize="10"
            fontWeight="800"
            fill="#FFFFFF"
          >
            +2
          </text>
          <text
            x="88"
            y="282"
            fontSize="10.5"
            fontWeight="700"
            className="fill-slate-800 dark:fill-slate-100"
          >
            Gabung PDF
          </text>
          <text
            x="88"
            y="297"
            fontSize="9"
            className="fill-slate-500 dark:fill-slate-400"
          >
            &amp; Duplikat
          </text>
        </g>
      </svg>
    </div>
  );
}
