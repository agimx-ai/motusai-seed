import type { WorkbenchStylePresetId } from './workbench-style-presets';

type WorkbenchStyleThumbnailProps = {
  presetId: WorkbenchStylePresetId;
};

/**
 * Renders a crisp vector mini-website snapshot for each Hero visual style preset
 * so users can distinguish layout geometry, surface warmth, and palette at a glance.
 */
export function WorkbenchStyleThumbnail({ presetId }: WorkbenchStyleThumbnailProps) {
  switch (presetId) {
    case 'minimal-studio':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#fafafa" />
          {/* Top clean studio navigation bar */}
          <rect x="0" y="0" width="160" height="15" fill="#ffffff" />
          <line x1="0" y1="15.5" x2="160" y2="15.5" stroke="#e5e7eb" strokeWidth="1" />
          <circle cx="11" cy="7.5" r="2.5" fill="#171717" />
          <rect x="17" y="6" width="22" height="3" rx="1.5" fill="#d4d4d8" />
          <rect x="129" y="5" width="22" height="5" rx="2.5" fill="#007aff" />

          {/* Generous whitespace + 2 clean KPI cards */}
          <rect x="10" y="22" width="67" height="26" rx="5" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="16" y="28" width="20" height="2.5" rx="1.25" fill="#a1a1aa" />
          <rect x="16" y="34" width="32" height="5" rx="2" fill="#171717" />
          <rect x="52" y="28" width="18" height="6" rx="3" fill="#dbeafe" />
          <rect x="56" y="30" width="10" height="2" rx="1" fill="#007aff" />

          <rect x="83" y="22" width="67" height="26" rx="5" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="89" y="28" width="24" height="2.5" rx="1.25" fill="#a1a1aa" />
          <rect x="89" y="34" width="28" height="5" rx="2" fill="#171717" />
          <rect x="128" y="35" width="15" height="3" rx="1.5" fill="#e4e4e7" />

          {/* Bottom main studio card with restrained #007aff focus bar */}
          <rect x="10" y="54" width="140" height="36" rx="5" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="16" y="60" width="28" height="3" rx="1.5" fill="#71717a" />
          <rect x="20" y="75" width="11" height="9" rx="2" fill="#e4e4e7" />
          <rect x="37" y="71" width="11" height="13" rx="2" fill="#e4e4e7" />
          <rect x="54" y="67" width="11" height="17" rx="2" fill="#dbeafe" />
          <rect x="71" y="63" width="11" height="21" rx="2" fill="#007aff" />
          <rect x="88" y="69" width="11" height="15" rx="2" fill="#bfdbfe" />
          <rect x="105" y="73" width="11" height="11" rx="2" fill="#e4e4e7" />
          <rect x="122" y="66" width="11" height="18" rx="2" fill="#e4e4e7" />
        </svg>
      );

    case 'glass-aura':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <defs>
            <linearGradient id="wb-style-thumb-aura-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#eff6ff" />
              <stop offset="52%" stopColor="#ede9fe" />
              <stop offset="100%" stopColor="#e0f2fe" />
            </linearGradient>
            <radialGradient id="wb-style-thumb-aura-orb1" cx="28%" cy="24%" r="48%">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="wb-style-thumb-aura-orb2" cx="80%" cy="68%" r="52%">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.44" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="wb-style-thumb-aura-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#8b5cf6" />
            </linearGradient>
            <linearGradient id="wb-style-thumb-aura-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <rect width="160" height="100" fill="url(#wb-style-thumb-aura-bg)" />
          <rect width="160" height="100" fill="url(#wb-style-thumb-aura-orb1)" />
          <rect width="160" height="100" fill="url(#wb-style-thumb-aura-orb2)" />

          {/* Luminous frosted hero glass card */}
          <rect
            x="10"
            y="10"
            width="140"
            height="34"
            rx="8"
            fill="rgba(255,255,255,0.72)"
            stroke="rgba(255,255,255,0.92)"
            strokeWidth="1"
          />
          <rect x="18" y="18" width="44" height="5" rx="2.5" fill="#1e1b4b" fillOpacity="0.78" />
          <rect x="18" y="27" width="66" height="3" rx="1.5" fill="#4338ca" fillOpacity="0.34" />
          <rect x="116" y="17" width="26" height="9" rx="4.5" fill="url(#wb-style-thumb-aura-line)" />

          {/* Two frosted glass metric & sparkline capsules */}
          <rect
            x="10"
            y="50"
            width="52"
            height="40"
            rx="8"
            fill="rgba(255,255,255,0.68)"
            stroke="rgba(255,255,255,0.88)"
            strokeWidth="1"
          />
          <rect x="17" y="58" width="22" height="3" rx="1.5" fill="#6366f1" fillOpacity="0.5" />
          <rect x="17" y="65" width="34" height="6" rx="2.5" fill="#1e1b4b" fillOpacity="0.82" />
          <rect x="17" y="77" width="28" height="5" rx="2.5" fill="#dbeafe" />

          <rect
            x="68"
            y="50"
            width="82"
            height="40"
            rx="8"
            fill="rgba(255,255,255,0.68)"
            stroke="rgba(255,255,255,0.88)"
            strokeWidth="1"
          />
          <path
            d="M 76 80 C 87 79, 92 67, 103 68 C 114 69, 121 58, 132 59 C 138 60, 141 56, 143 55 L 143 84 L 76 84 Z"
            fill="url(#wb-style-thumb-aura-area)"
          />
          <path
            d="M 76 80 C 87 79, 92 67, 103 68 C 114 69, 121 58, 132 59 C 138 60, 141 56, 143 55"
            fill="none"
            stroke="url(#wb-style-thumb-aura-line)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="143" cy="55" r="2.3" fill="#8b5cf6" />
        </svg>
      );

    case 'seed-mono':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#fafafa" />
          {/* Native monochrome top bar with charcoal primary pill */}
          <rect x="0" y="0" width="160" height="15" fill="#ffffff" />
          <line x1="0" y1="15.5" x2="160" y2="15.5" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="10" y="6" width="28" height="3" rx="1.5" fill="#171717" />
          <rect x="44" y="6" width="18" height="3" rx="1.5" fill="#d4d4d8" />
          <rect x="128" y="4.5" width="22" height="6" rx="3" fill="#171717" />

          {/* Clean monochrome summary strip */}
          <rect x="10" y="21" width="140" height="20" rx="4" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="17" y="27" width="18" height="2.2" rx="1.1" fill="#a1a1aa" />
          <rect x="17" y="32" width="26" height="4.5" rx="1.5" fill="#171717" />
          <line x1="57" y1="25" x2="57" y2="37" stroke="#f0f0f2" strokeWidth="1" />
          <rect x="66" y="27" width="18" height="2.2" rx="1.1" fill="#a1a1aa" />
          <rect x="66" y="32" width="24" height="4.5" rx="1.5" fill="#171717" />
          <line x1="104" y1="25" x2="104" y2="37" stroke="#f0f0f2" strokeWidth="1" />
          <rect x="113" y="27" width="16" height="2.2" rx="1.1" fill="#a1a1aa" />
          <rect x="113" y="32" width="22" height="4.5" rx="1.5" fill="#52525b" />

          {/* Hairline monochrome data table */}
          <rect x="10" y="46" width="140" height="45" rx="4" fill="#ffffff" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="10" y="46" width="140" height="11" rx="4" fill="#f7f7f8" />
          <line x1="10" y1="57.5" x2="150" y2="57.5" stroke="#e5e7eb" strokeWidth="1" />
          <rect x="17" y="50.5" width="20" height="2" rx="1" fill="#71717a" />
          <rect x="64" y="50.5" width="18" height="2" rx="1" fill="#71717a" />
          <rect x="122" y="50.5" width="18" height="2" rx="1" fill="#71717a" />

          <line x1="16" y1="69" x2="144" y2="69" stroke="#f1f1f3" strokeWidth="1" />
          <rect x="17" y="62.5" width="32" height="2.8" rx="1.4" fill="#27272a" />
          <rect x="64" y="62.5" width="26" height="2.5" rx="1.25" fill="#a1a1aa" />
          <rect x="124" y="61" width="18" height="5.5" rx="2.75" fill="#171717" />

          <line x1="16" y1="80" x2="144" y2="80" stroke="#f1f1f3" strokeWidth="1" />
          <rect x="17" y="73.5" width="28" height="2.8" rx="1.4" fill="#27272a" />
          <rect x="64" y="73.5" width="22" height="2.5" rx="1.25" fill="#a1a1aa" />
          <rect x="124" y="72" width="18" height="5.5" rx="2.75" fill="#f4f4f5" stroke="#e4e4e7" strokeWidth="0.8" />

          <rect x="17" y="84.5" width="36" height="2.8" rx="1.4" fill="#27272a" />
          <rect x="64" y="84.5" width="24" height="2.5" rx="1.25" fill="#a1a1aa" />
          <rect x="124" y="83" width="18" height="5.5" rx="2.75" fill="#f4f4f5" stroke="#e4e4e7" strokeWidth="0.8" />
        </svg>
      );

    case 'sage-clarity':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <defs>
            <linearGradient id="wb-style-thumb-sage-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0d7377" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <rect width="160" height="100" fill="#f3f9f7" />
          {/* Top calm mist bar */}
          <rect x="0" y="0" width="160" height="14" fill="#ffffff" />
          <line x1="0" y1="14.5" x2="160" y2="14.5" stroke="#dfeae6" strokeWidth="1" />
          <circle cx="11" cy="7" r="2.5" fill="#0d7377" />
          <rect x="17" y="5.5" width="26" height="3" rx="1.5" fill="#334155" fillOpacity="0.7" />
          <rect x="124" y="4.5" width="26" height="5" rx="2.5" fill="#e6f4f1" />
          <rect x="130" y="6" width="14" height="2" rx="1" fill="#0d7377" />

          {/* Two crisp white health KPI cards with sage progress */}
          <rect x="10" y="20" width="67" height="27" rx="5" fill="#ffffff" stroke="#deebe6" strokeWidth="1" />
          <rect x="16" y="25" width="20" height="2.2" rx="1.1" fill="#64748b" fillOpacity="0.65" />
          <rect x="16" y="30.5" width="26" height="4.8" rx="1.6" fill="#134e4a" />
          <rect x="52" y="25.5" width="19" height="5.5" rx="2.75" fill="#d1fae5" />
          <rect x="56" y="27.2" width="11" height="2" rx="1" fill="#059669" />
          <rect x="16" y="39.5" width="55" height="3" rx="1.5" fill="#e2eeea" />
          <rect x="16" y="39.5" width="40" height="3" rx="1.5" fill="#0d7377" />

          <rect x="83" y="20" width="67" height="27" rx="5" fill="#ffffff" stroke="#deebe6" strokeWidth="1" />
          <rect x="89" y="25" width="22" height="2.2" rx="1.1" fill="#64748b" fillOpacity="0.65" />
          <rect x="89" y="30.5" width="28" height="4.8" rx="1.6" fill="#134e4a" />
          <rect x="89" y="39.5" width="55" height="3" rx="1.5" fill="#e2eeea" />
          <rect x="89" y="39.5" width="32" height="3" rx="1.5" fill="#10b981" />

          {/* Smooth teal-sage trend area chart */}
          <rect x="10" y="53" width="140" height="38" rx="5" fill="#ffffff" stroke="#deebe6" strokeWidth="1" />
          <rect x="16" y="59" width="28" height="2.5" rx="1.25" fill="#64748b" fillOpacity="0.6" />
          <path
            d="M 18 82 C 36 80, 48 70, 66 72 C 84 74, 100 62, 118 64 C 130 65, 137 60, 142 59 L 142 86 L 18 86 Z"
            fill="url(#wb-style-thumb-sage-area)"
          />
          <path
            d="M 18 82 C 36 80, 48 70, 66 72 C 84 74, 100 62, 118 64 C 130 65, 137 60, 142 59"
            fill="none"
            stroke="#0d7377"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <circle cx="142" cy="59" r="2.2" fill="#10b981" />
        </svg>
      );

    case 'slate-precision':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#f1f5f9" />
          {/* Precision analytical header */}
          <rect x="0" y="0" width="160" height="14" fill="#ffffff" />
          <line x1="0" y1="14.5" x2="160" y2="14.5" stroke="#e2e8f0" strokeWidth="1" />
          <rect x="10" y="5.5" width="24" height="3" rx="1.5" fill="#334155" />
          <rect x="106" y="4.5" width="18" height="5" rx="2" fill="#e2e8f0" />
          <rect x="128" y="4.5" width="22" height="5" rx="2" fill="#2563eb" />

          {/* 3 compact slate KPI strips */}
          <rect x="9" y="19" width="44" height="22" rx="4" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
          <rect x="14" y="24" width="16" height="2" rx="1" fill="#94a3b8" />
          <rect x="14" y="29" width="22" height="4.2" rx="1.5" fill="#0f172a" />
          <rect x="14" y="35.5" width="14" height="2" rx="1" fill="#2563eb" />

          <rect x="58" y="19" width="44" height="22" rx="4" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
          <rect x="63" y="24" width="18" height="2" rx="1" fill="#94a3b8" />
          <rect x="63" y="29" width="24" height="4.2" rx="1.5" fill="#0f172a" />
          <rect x="63" y="35.5" width="16" height="2" rx="1" fill="#4f46e5" />

          <rect x="107" y="19" width="44" height="22" rx="4" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
          <rect x="112" y="24" width="15" height="2" rx="1" fill="#94a3b8" />
          <rect x="112" y="29" width="21" height="4.2" rx="1.5" fill="#0f172a" />
          <rect x="112" y="35.5" width="12" height="2" rx="1" fill="#0284c7" />

          {/* Split analytics row: steel-blue multi-series bar chart + structured mini table */}
          <rect x="9" y="46" width="76" height="45" rx="4" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
          <rect x="15" y="52" width="22" height="2.4" rx="1.2" fill="#64748b" />
          <rect x="17" y="72" width="6" height="12" rx="1.2" fill="#cbd5e1" />
          <rect x="25" y="66" width="6" height="18" rx="1.2" fill="#2563eb" />
          <rect x="35" y="70" width="6" height="14" rx="1.2" fill="#cbd5e1" />
          <rect x="43" y="61" width="6" height="23" rx="1.2" fill="#4f46e5" />
          <rect x="53" y="68" width="6" height="16" rx="1.2" fill="#cbd5e1" />
          <rect x="61" y="58" width="6" height="26" rx="1.2" fill="#2563eb" />
          <rect x="71" y="65" width="6" height="19" rx="1.2" fill="#93c5fd" />

          <rect x="90" y="46" width="61" height="45" rx="4" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
          <rect x="96" y="52" width="20" height="2.4" rx="1.2" fill="#64748b" />
          <line x1="95" y1="60" x2="145" y2="60" stroke="#f1f5f9" strokeWidth="1" />
          <rect x="96" y="64" width="22" height="2.4" rx="1.2" fill="#334155" />
          <rect x="132" y="64" width="12" height="2.4" rx="1.2" fill="#2563eb" />
          <line x1="95" y1="71" x2="145" y2="71" stroke="#f1f5f9" strokeWidth="1" />
          <rect x="96" y="75" width="26" height="2.4" rx="1.2" fill="#334155" />
          <rect x="134" y="75" width="10" height="2.4" rx="1.2" fill="#64748b" />
          <line x1="95" y1="82" x2="145" y2="82" stroke="#f1f5f9" strokeWidth="1" />
          <rect x="96" y="85.5" width="18" height="2.4" rx="1.2" fill="#334155" />
          <rect x="130" y="85.5" width="14" height="2.4" rx="1.2" fill="#4f46e5" />
        </svg>
      );
  }
}
