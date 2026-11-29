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

    case 'warm-editorial':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#faf7f2" />
          {/* Editorial masthead rule */}
          <rect x="12" y="10" width="26" height="3" rx="1.5" fill="#d97706" />
          <rect x="116" y="10" width="32" height="2.5" rx="1.25" fill="#a8a29e" />
          <line x1="12" y1="18.5" x2="148" y2="18.5" stroke="#e7dfd2" strokeWidth="1" />

          {/* Bold magazine headline block */}
          <rect x="12" y="25" width="94" height="6.5" rx="2" fill="#292524" />
          <rect x="12" y="35" width="64" height="5" rx="1.5" fill="#44403c" fillOpacity="0.82" />
          <rect x="12" y="44" width="118" height="2.5" rx="1.25" fill="#a8a29e" />
          <line x1="12" y1="53.5" x2="148" y2="53.5" stroke="#e7dfd2" strokeWidth="1" />

          {/* Editorial 2-column article + warm sand callout */}
          <rect x="12" y="60" width="68" height="3" rx="1.5" fill="#57534e" />
          <rect x="12" y="67" width="62" height="2.5" rx="1.25" fill="#a8a29e" />
          <rect x="12" y="73" width="66" height="2.5" rx="1.25" fill="#a8a29e" />
          <rect x="12" y="79" width="48" height="2.5" rx="1.25" fill="#a8a29e" />

          <rect x="90" y="59" width="58" height="31" rx="4" fill="#f2eadc" stroke="#e5d9c5" strokeWidth="1" />
          <rect x="97" y="65" width="22" height="4" rx="1.5" fill="#292524" />
          <rect x="97" y="73" width="44" height="3" rx="1.5" fill="#d97706" />
          <rect x="97" y="79" width="32" height="3" rx="1.5" fill="#d6c8b2" />
        </svg>
      );

    case 'data-command':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#0f172a" />
          {/* Telemetry command bar */}
          <rect x="0" y="0" width="160" height="14" fill="#111c33" />
          <line x1="0" y1="14.5" x2="160" y2="14.5" stroke="#24344d" strokeWidth="1" />
          <circle cx="11" cy="7" r="2.3" fill="#10b981" />
          <rect x="17" y="5.5" width="30" height="3" rx="1.5" fill="#94a3b8" />
          <rect x="124" y="4.5" width="26" height="5" rx="2.5" fill="#0ea5e9" fillOpacity="0.25" stroke="#0ea5e9" strokeWidth="0.7" />

          {/* 3 compact KPI strips */}
          <rect x="9" y="20" width="44" height="24" rx="4" fill="#1e293b" stroke="#334155" strokeWidth="0.9" />
          <rect x="14" y="25" width="16" height="2.2" rx="1.1" fill="#64748b" />
          <rect x="14" y="31" width="24" height="4.5" rx="1.5" fill="#f8fafc" />
          <rect x="14" y="38" width="14" height="2" rx="1" fill="#10b981" />

          <rect x="58" y="20" width="44" height="24" rx="4" fill="#1e293b" stroke="#334155" strokeWidth="0.9" />
          <rect x="63" y="25" width="18" height="2.2" rx="1.1" fill="#64748b" />
          <rect x="63" y="31" width="22" height="4.5" rx="1.5" fill="#f8fafc" />
          <rect x="63" y="38" width="16" height="2" rx="1" fill="#0ea5e9" />

          <rect x="107" y="20" width="44" height="24" rx="4" fill="#1e293b" stroke="#334155" strokeWidth="0.9" />
          <rect x="112" y="25" width="15" height="2.2" rx="1.1" fill="#64748b" />
          <rect x="112" y="31" width="25" height="4.5" rx="1.5" fill="#f8fafc" />
          <rect x="112" y="38" width="12" height="2" rx="1" fill="#f59e0b" />

          {/* Multi-series telemetry chart panel */}
          <rect x="9" y="50" width="142" height="41" rx="4" fill="#1e293b" stroke="#334155" strokeWidth="0.9" />
          <line x1="15" y1="62" x2="145" y2="62" stroke="#29384d" strokeWidth="0.8" />
          <line x1="15" y1="73" x2="145" y2="73" stroke="#29384d" strokeWidth="0.8" />
          <line x1="15" y1="84" x2="145" y2="84" stroke="#29384d" strokeWidth="0.8" />
          <polyline
            points="16,81 36,75 56,77 78,65 100,68 122,57 144,60"
            fill="none"
            stroke="#0ea5e9"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points="16,85 36,83 56,80 78,79 100,73 122,71 144,66"
            fill="none"
            stroke="#10b981"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="144" cy="60" r="2" fill="#0ea5e9" />
        </svg>
      );

    case 'swiss-grid':
      return (
        <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
          <rect width="160" height="100" fill="#f4f4f5" />
          {/* Outer Swiss architectural frame & internal hairline grid */}
          <rect x="10" y="9" width="140" height="82" fill="#ffffff" stroke="#d4d4d8" strokeWidth="1" />
          <line x1="10" y1="42" x2="150" y2="42" stroke="#d4d4d8" strokeWidth="1" />
          <line x1="56" y1="42" x2="56" y2="91" stroke="#d4d4d8" strokeWidth="1" />
          <line x1="103" y1="42" x2="103" y2="91" stroke="#d4d4d8" strokeWidth="1" />
          <line x1="112" y1="9" x2="112" y2="42" stroke="#d4d4d8" strokeWidth="1" />

          {/* Hero typographic row + signature vermilion block */}
          <rect x="17" y="16" width="18" height="2.5" fill="#71717a" />
          <rect x="17" y="23" width="76" height="6.5" fill="#18181b" />
          <rect x="17" y="33" width="44" height="3" fill="#a1a1aa" />
          <rect x="120" y="16" width="22" height="19" fill="#ef4444" />

          {/* 3-cell structured modular grid */}
          <rect x="17" y="49" width="12" height="2.5" fill="#18181b" />
          <rect x="17" y="57" width="28" height="5" fill="#18181b" />
          <rect x="17" y="67" width="30" height="2.5" fill="#a1a1aa" />
          <rect x="17" y="73" width="22" height="2.5" fill="#d4d4d8" />

          <rect x="63" y="49" width="14" height="2.5" fill="#ef4444" />
          <rect x="63" y="57" width="26" height="5" fill="#18181b" />
          <rect x="63" y="67" width="32" height="2.5" fill="#a1a1aa" />
          <rect x="63" y="73" width="24" height="2.5" fill="#d4d4d8" />

          <rect x="110" y="49" width="14" height="2.5" fill="#71717a" />
          <rect x="110" y="68" width="6" height="14" fill="#d4d4d8" />
          <rect x="120" y="61" width="6" height="21" fill="#18181b" />
          <rect x="130" y="56" width="6" height="26" fill="#ef4444" />
          <rect x="140" y="65" width="4" height="17" fill="#d4d4d8" />
        </svg>
      );
  }
}
