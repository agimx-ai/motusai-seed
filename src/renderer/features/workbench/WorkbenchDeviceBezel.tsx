import { useEffect, useId, useState, type ReactNode } from 'react';

export type WorkbenchPreviewOrientation = 'portrait' | 'landscape';

export const DEVICE_BEZEL_METRICS = {
  tablet: {
    bezelInset: 33,
    frameThickness: 4.5,
    buttonOutset: 2,
    outerRadius: 55,
    screenRadius: 22,
  },
  mobile: {
    bezelInset: 14,
    frameThickness: 5.5,
    buttonOutset: 2.5,
    outerRadius: 70,
    screenRadius: 56,
  },
} as const;

type HardwareDeviceKind = keyof typeof DEVICE_BEZEL_METRICS;
export type WorkbenchBezelDevice = 'desktop' | HardwareDeviceKind;

type WorkbenchDeviceBezelProps = {
  device: WorkbenchBezelDevice;
  orientation: WorkbenchPreviewOrientation;
  screenWidth: number;
  screenHeight: number;
  children: ReactNode;
};

/**
 * Generates an Apple CALayerCornerCurve.continuous squircle SVG path using cubic Bezier
 * corner transitions calibrated to official iPad Pro and iPhone bezel corner profiles.
 */
export function buildContinuousRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const f = (n: number) => n.toFixed(2);
  const x0 = x;
  const y0 = y;
  const x1 = x + width;
  const y1 = y + height;
  const safeR = Math.max(0, Math.min(radius, width / 2, height / 2));

  if (safeR === 0) {
    return `M ${f(x0)} ${f(y0)} L ${f(x1)} ${f(y0)} L ${f(x1)} ${f(y1)} L ${f(x0)} ${f(y1)} Z`;
  }

  const p = Math.min(width / 2, height / 2, safeR * 1.13);
  const c = p * 0.358;

  return [
    `M ${f(x0 + p)} ${f(y0)}`,
    `L ${f(x1 - p)} ${f(y0)}`,
    `C ${f(x1 - c)} ${f(y0)} ${f(x1)} ${f(y0 + c)} ${f(x1)} ${f(y0 + p)}`,
    `L ${f(x1)} ${f(y1 - p)}`,
    `C ${f(x1)} ${f(y1 - c)} ${f(x1 - c)} ${f(y1)} ${f(x1 - p)} ${f(y1)}`,
    `L ${f(x0 + p)} ${f(y1)}`,
    `C ${f(x0 + c)} ${f(y1)} ${f(x0)} ${f(y1 - c)} ${f(x0)} ${f(y1 - p)}`,
    `L ${f(x0)} ${f(y0 + p)}`,
    `C ${f(x0)} ${f(y0 + c)} ${f(x0 + c)} ${f(y0)} ${f(x0 + p)} ${f(y0)}`,
    'Z',
  ].join(' ');
}

const TABLET_BUTTON_BASE =
  'pointer-events-none absolute bg-gradient-to-b from-[#d8d9dd] via-[#b8b9be] to-[#949599] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.5),0_0_0_0.5px_rgba(30,32,38,0.3)]';

const MOBILE_BUTTON_BASE =
  'pointer-events-none absolute bg-gradient-to-b from-[#d1dbe8] via-[#aebbc9] to-[#8792a3] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.48),0_0_0_0.5px_rgba(30,36,46,0.32)]';

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

function formatDeviceClock(now: Date): { timeLabel: string; dateLabel: string } {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const timeLabel = `${hours}:${minutes}`;

  const isEnglish =
    typeof document !== 'undefined' &&
    typeof document.documentElement?.lang === 'string' &&
    document.documentElement.lang.toLowerCase().startsWith('en');

  const dateLabel = isEnglish
    ? new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        .format(now)
        .replace(',', '')
    : `${now.getMonth() + 1}月${now.getDate()}日 周${WEEKDAYS_ZH[now.getDay()]}`;

  return { timeLabel, dateLabel };
}

function useDeviceClock(enabled: boolean): { timeLabel: string; dateLabel: string } {
  const [clock, setClock] = useState(() => formatDeviceClock(new Date()));

  useEffect(() => {
    if (!enabled) return;
    const sync = () => {
      const next = formatDeviceClock(new Date());
      setClock((prev) =>
        prev.timeLabel === next.timeLabel && prev.dateLabel === next.dateLabel ? prev : next,
      );
    };
    sync();
    const timer = window.setInterval(sync, 15_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  return clock;
}

function IosSignalIcon() {
  return (
    <svg width={16} height={10.5} viewBox="0 0 17 11" fill="none" aria-hidden="true" className="shrink-0">
      <rect x="0.5" y="7" width="3" height="3.5" rx="0.9" fill="currentColor" />
      <rect x="4.8" y="5" width="3" height="5.5" rx="0.9" fill="currentColor" />
      <rect x="9.1" y="2.8" width="3" height="7.7" rx="0.9" fill="currentColor" />
      <rect x="13.4" y="0.5" width="3" height="10" rx="0.9" fill="currentColor" />
    </svg>
  );
}

function IosWifiIcon({ size = 'mobile' }: { size?: 'mobile' | 'tablet' }) {
  const width = size === 'tablet' ? 14 : 15;
  const height = size === 'tablet' ? 10 : 10.5;
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 16 12"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M1.5 4.1C5.1 0.8 10.9 0.8 14.5 4.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M3.9 6.5C6.2 4.3 9.8 4.3 12.1 6.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M6.2 8.7C7.2 7.7 8.8 7.7 9.8 8.7"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="8" cy="10.2" r="1.35" fill="currentColor" />
    </svg>
  );
}

function IosBatteryIcon({ width = 24, height = 11.5 }: { width?: number; height?: number }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 25 12"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="0.75"
        y="1"
        width="21"
        height="10"
        rx="2.8"
        stroke="currentColor"
        strokeOpacity="0.38"
        strokeWidth="1"
      />
      <rect x="2.25" y="2.5" width="18" height="7" rx="1.6" fill="currentColor" />
      <path
        d="M22.8 4.2C23.6 4.4 24.2 5.1 24.2 6C24.2 6.9 23.6 7.6 22.8 7.8Z"
        fill="currentColor"
        fillOpacity="0.45"
      />
    </svg>
  );
}

/**
 * Original high-precision vector hardware bezels for Tablet (iPad Pro 13" M5 Silver)
 * and Mobile (iPhone 18 Pro Max Glacier) without external image dependencies.
 */
export function WorkbenchDeviceBezel({
  device,
  orientation,
  screenWidth,
  screenHeight,
  children,
}: WorkbenchDeviceBezelProps) {
  const uid = useId().replace(/:/g, '');
  const isDesktop = device === 'desktop';
  const spec = isDesktop ? null : DEVICE_BEZEL_METRICS[device];
  const { timeLabel, dateLabel } = useDeviceClock(!isDesktop);
  const outerWidth = spec ? screenWidth + spec.bezelInset * 2 : screenWidth;
  const outerHeight = spec ? screenHeight + spec.bezelInset * 2 : screenHeight;
  const isLandscape = orientation === 'landscape';

  const outerPath = spec ? buildContinuousRectPath(0, 0, outerWidth, outerHeight, spec.outerRadius) : '';
  const innerScreenPath = spec
    ? buildContinuousRectPath(
        spec.bezelInset,
        spec.bezelInset,
        screenWidth,
        screenHeight,
        spec.screenRadius,
      )
    : '';
  const screenLocalPath = spec ? buildContinuousRectPath(0, 0, screenWidth, screenHeight, spec.screenRadius) : '';

  const insetPath = (offset: number) =>
    spec
      ? buildContinuousRectPath(
          offset,
          offset,
          outerWidth - offset * 2,
          outerHeight - offset * 2,
          Math.max(0, spec.outerRadius - offset),
        )
      : '';

  const glassGradId = `${uid}-glass-grad`;
  const rimGradId = `${uid}-rim-grad`;
  const highlightGradId = `${uid}-highlight-grad`;

  // Tablet TrueDepth front camera sits on the landscape long edge (right bezel in portrait, top bezel in landscape)
  const tabletGlassCenterOffset = spec ? spec.frameThickness + (spec.bezelInset - spec.frameThickness) / 2 : 0;
  const tabletCamCx = isLandscape ? outerWidth / 2 : outerWidth - tabletGlassCenterOffset;
  const tabletCamCy = isLandscape ? tabletGlassCenterOffset : outerHeight / 2;

  // Compact Glacier Dynamic Island (79x32, 10px inset from screen edge)
  const diWidth = 79;
  const diHeight = 32;
  const diRadius = 16;
  const diOffset = (spec?.bezelInset ?? 0) + 10;
  const diX = isLandscape ? diOffset : (outerWidth - diWidth) / 2;
  const diY = isLandscape ? (outerHeight - diWidth) / 2 : diOffset;
  const diFaceIdCx = isLandscape ? diX + 16 : diX + 20;
  const diFaceIdCy = isLandscape ? diY + 20 : diY + 16;
  const diCameraCx = isLandscape ? diX + 16 : diX + 59;
  const diCameraCy = isLandscape ? diY + 59 : diY + 16;

  // Glacier antenna bands at exact 11.42% and 88.41% along long edges
  const antennaSpan = 4.8;
  const antennaTopPct = 0.1142;
  const antennaBottomPct = 0.8841;
  const antennaLines =
    device === 'mobile'
      ? isLandscape
        ? [
            { x1: outerWidth * antennaTopPct, y1: 0, x2: outerWidth * antennaTopPct, y2: antennaSpan },
            { x1: outerWidth * antennaBottomPct, y1: 0, x2: outerWidth * antennaBottomPct, y2: antennaSpan },
            {
              x1: outerWidth * antennaTopPct,
              y1: outerHeight - antennaSpan,
              x2: outerWidth * antennaTopPct,
              y2: outerHeight,
            },
            {
              x1: outerWidth * antennaBottomPct,
              y1: outerHeight - antennaSpan,
              x2: outerWidth * antennaBottomPct,
              y2: outerHeight,
            },
          ]
        : [
            { x1: 0, y1: outerHeight * antennaTopPct, x2: antennaSpan, y2: outerHeight * antennaTopPct },
            {
              x1: outerWidth - antennaSpan,
              y1: outerHeight * antennaTopPct,
              x2: outerWidth,
              y2: outerHeight * antennaTopPct,
            },
            { x1: 0, y1: outerHeight * antennaBottomPct, x2: antennaSpan, y2: outerHeight * antennaBottomPct },
            {
              x1: outerWidth - antennaSpan,
              y1: outerHeight * antennaBottomPct,
              x2: outerWidth,
              y2: outerHeight * antennaBottomPct,
            },
          ]
      : [];

  return (
    <div
      data-workbench-device-bezel={isDesktop ? undefined : device}
      data-workbench-device-orientation={isDesktop ? undefined : orientation}
      className={isDesktop ? 'relative flex h-full w-full flex-col' : 'relative select-none'}
      style={
        isDesktop
          ? undefined
          : {
              width: `${outerWidth}px`,
              height: `${outerHeight}px`,
            }
      }
    >
      {/* Hardware Side Buttons */}
      {!isDesktop &&
        (device === 'tablet' ? (
          isLandscape ? (
            <>
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -left-[2px] top-[10%] h-[10%] w-[2px] rounded-l-[1.2px]`}
              />
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -top-[2px] left-[5.98%] h-[2px] w-[5.02%] rounded-t-[1.2px]`}
              />
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -top-[2px] left-[11.99%] h-[2px] w-[5.02%] rounded-t-[1.2px]`}
              />
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -top-[2px] left-[80%] h-[2px] w-[10%] rounded-t-[1.2px]`}
              />
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -right-[2px] top-[5.98%] h-[5.02%] w-[2px] rounded-r-[1.2px]`}
              />
              <span
                aria-hidden="true"
                className={`${TABLET_BUTTON_BASE} -right-[2px] top-[11.99%] h-[5.02%] w-[2px] rounded-r-[1.2px]`}
              />
            </>
          )
        ) : isLandscape ? (
          <>
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -top-[2.5px] left-[31.18%] h-[2.5px] w-[11.62%] rounded-t-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-[1.5px] left-[55.98%] h-[1.5px] w-[6.82%] rounded-t-[1px] bg-[#95a1b3] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.32)]"
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -bottom-[2.5px] left-[20.47%] h-[2.5px] w-[4.32%] rounded-b-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -bottom-[2.5px] left-[28.68%] h-[2.5px] w-[6.93%] rounded-b-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -bottom-[2.5px] left-[38.07%] h-[2.5px] w-[6.93%] rounded-b-[1.5px]`}
            />
          </>
        ) : (
          <>
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -left-[2.5px] top-[20.47%] h-[4.32%] w-[2.5px] rounded-l-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -left-[2.5px] top-[28.68%] h-[6.93%] w-[2.5px] rounded-l-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -left-[2.5px] top-[38.07%] h-[6.93%] w-[2.5px] rounded-l-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className={`${MOBILE_BUTTON_BASE} -right-[2.5px] top-[31.18%] h-[11.62%] w-[2.5px] rounded-r-[1.5px]`}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -right-[1.5px] top-[55.98%] h-[6.82%] w-[1.5px] rounded-r-[1px] bg-[#95a1b3] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.32)]"
            />
          </>
        ))}

      {/* Back Squircle Shadow Shell (isolated from iframe children to preserve Retina subpixel sharpness) */}
      {!isDesktop && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${outerWidth} ${outerHeight}`}
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          style={{
            filter: 'drop-shadow(0 24px 48px rgba(0,0,0,0.30)) drop-shadow(0 6px 16px rgba(0,0,0,0.16))',
          }}
        >
          <path d={outerPath} fill="#171719" />
        </svg>
      )}

      {/* Display Screen Container (kept structurally invariant across desktop/tablet/mobile to avoid iframe reloads) */}
      <div
        className={
          isDesktop
            ? 'flex h-full min-h-0 w-full flex-1 flex-row'
            : 'absolute flex flex-row overflow-hidden bg-background'
        }
        style={
          spec
            ? {
                left: `${spec.bezelInset}px`,
                top: `${spec.bezelInset}px`,
                width: `${screenWidth}px`,
                height: `${screenHeight}px`,
                borderRadius: `${spec.screenRadius}px`,
                clipPath: `path('${screenLocalPath}')`,
              }
            : undefined
        }
      >
        {device === 'mobile' && isLandscape && (
          <div
            data-workbench-device-safe-area="mobile-landscape"
            aria-hidden="true"
            className="w-[46px] shrink-0 bg-background"
          />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {device === 'tablet' ? (
            <div
              data-workbench-device-status-bar="tablet"
              className="flex h-[26px] shrink-0 items-center justify-between bg-background px-[20px] text-foreground select-none"
            >
              <div className="flex items-center gap-2 text-[12px] leading-none">
                <span className="font-semibold tracking-[-0.01em] tabular-nums">{timeLabel}</span>
                <span className="font-medium text-foreground/90">{dateLabel}</span>
              </div>
              <div className="flex items-center gap-[6px]">
                <IosWifiIcon size="tablet" />
                <span className="text-[11.5px] font-semibold leading-none tabular-nums">100%</span>
                <IosBatteryIcon width={23} height={11} />
              </div>
            </div>
          ) : device === 'mobile' && !isLandscape ? (
            <div
              data-workbench-device-status-bar="mobile"
              className="flex h-[52px] shrink-0 items-center justify-between bg-background pt-[10px] pb-[10px] text-foreground select-none"
            >
              <div className="flex flex-1 items-center justify-center pl-2">
                <span className="text-[15px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
                  {timeLabel}
                </span>
              </div>
              <div className="w-[79px] shrink-0" aria-hidden="true" />
              <div className="flex flex-1 items-center justify-center gap-[5.5px] pr-2">
                <IosSignalIcon />
                <IosWifiIcon />
                <IosBatteryIcon width={24} height={11.5} />
              </div>
            </div>
          ) : null}

          <div data-workbench-stage-viewport={device} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {children}
          </div>

          {!isDesktop && (
            <div
              aria-hidden="true"
              className={
                device === 'tablet'
                  ? 'flex h-[18px] shrink-0 items-end justify-center bg-background pb-[6px]'
                  : isLandscape
                    ? 'flex h-[16px] shrink-0 items-end justify-center bg-background pb-[5px]'
                    : 'flex h-[20px] shrink-0 items-end justify-center bg-background pb-[7px]'
              }
            >
              <span
                className={
                  device === 'tablet'
                    ? `h-[4px] rounded-full bg-foreground/75 ${isLandscape ? 'w-[200px]' : 'w-[144px]'}`
                    : isLandscape
                      ? 'h-[4px] w-[190px] rounded-full bg-foreground/75'
                      : 'h-[4.5px] w-[134px] rounded-full bg-foreground/80'
                }
              />
            </div>
          )}
        </div>
      </div>

      {/* Front Bezel Frame, Optical Glass Ring, Metallic Rail Cross-Section & Sensors */}
      {!isDesktop && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${outerWidth} ${outerHeight}`}
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        >
        <defs>
          <linearGradient id={glassGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#1b1b1e" />
            <stop offset="20%" stopColor="#171719" />
            <stop offset="100%" stopColor="#171719" />
          </linearGradient>
          {device === 'tablet' ? (
            <>
              <linearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#a6a7ab" />
                <stop offset="28%" stopColor="#c8c9cd" />
                <stop offset="52%" stopColor="#aeb0b4" />
                <stop offset="76%" stopColor="#cfd0d4" />
                <stop offset="100%" stopColor="#9b9da2" />
              </linearGradient>
              <linearGradient id={highlightGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#d6d7db" />
                <stop offset="18%" stopColor="#b2b3b7" />
                <stop offset="82%" stopColor="#b2b3b7" />
                <stop offset="100%" stopColor="#cbccd0" />
              </linearGradient>
            </>
          ) : (
            <>
              <linearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#9ba5b7" />
                <stop offset="25%" stopColor="#b8c4d4" />
                <stop offset="50%" stopColor="#ced8e4" />
                <stop offset="75%" stopColor="#aab6c8" />
                <stop offset="100%" stopColor="#c4cfdd" />
              </linearGradient>
              <linearGradient id={highlightGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#d4deea" />
                <stop offset="45%" stopColor="#c8d3e0" />
                <stop offset="100%" stopColor="#d4deea" />
              </linearGradient>
            </>
          )}
        </defs>

        {/* Hollow Optical Laminated Glass Bezel Ring */}
        <path d={`${outerPath} ${innerScreenPath}`} fill={`url(#${glassGradId})`} fillRule="evenodd" />

        {device === 'tablet' ? (
          <>
            {/* Base Silver anodized aluminum band (3.8px) */}
            <path d={insetPath(1.9)} fill="none" stroke={`url(#${rimGradId})`} strokeWidth={3.8} />
            {/* Outer anodized perimeter chamfer */}
            <path d={insetPath(0.45)} fill="none" stroke="#8f9094" strokeWidth={0.9} />
            {/* Crisp silver specular highlight ridge */}
            <path d={insetPath(2.2)} fill="none" stroke={`url(#${highlightGradId})`} strokeWidth={1.15} />
            {/* Inner bevel drop-off */}
            <path d={insetPath(3.5)} fill="none" stroke="#5d5d60" strokeWidth={0.6} />
            {/* Razor-thin dark gasket seam between aluminum & glass */}
            <path d={insetPath(4.15)} fill="none" stroke="#070709" strokeWidth={0.85} />

            {/* iPad Pro Front TrueDepth Camera inside optical glass bezel */}
            <g>
              <circle
                cx={tabletCamCx}
                cy={tabletCamCy}
                r={4.2}
                fill="#0f1014"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth={0.6}
              />
              <circle cx={tabletCamCx} cy={tabletCamCy} r={2.4} fill="#14213d" />
              <circle cx={tabletCamCx - 0.75} cy={tabletCamCy - 0.75} r={0.9} fill="#5485d6" opacity={0.55} />
            </g>
          </>
        ) : (
          <>
            {/* Base Glacier cool ice-silver titanium rail (4.8px) */}
            <path d={insetPath(2.4)} fill="none" stroke={`url(#${rimGradId})`} strokeWidth={4.8} />
            {/* Outer cool-slate contoured rim edge */}
            <path d={insetPath(0.6)} fill="none" stroke="#8d94a2" strokeWidth={1.2} />
            {/* Bright ice-silver titanium specular crest */}
            <path d={insetPath(3.2)} fill="none" stroke={`url(#${highlightGradId})`} strokeWidth={1.3} />
            {/* Inner chamfer drop-off */}
            <path d={insetPath(4.5)} fill="none" stroke="#868993" strokeWidth={0.7} />
            {/* Razor-thin dark gasket seam between titanium & glass */}
            <path d={insetPath(5.2)} fill="none" stroke="#070709" strokeWidth={0.9} />

            {/* Crisp Glacier slate antenna breaks across titanium rail */}
            {antennaLines.map((line, index) => (
              <line
                key={index}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="#7b8494"
                strokeWidth={2}
              />
            ))}

            {/* Subtle recessed top earpiece micro-slot inside optical glass bezel */}
            <rect
              x={isLandscape ? 8.2 : (outerWidth - 36) / 2}
              y={isLandscape ? (outerHeight - 36) / 2 : 8.2}
              width={isLandscape ? 1.5 : 36}
              height={isLandscape ? 36 : 1.5}
              rx={0.75}
              fill="#0b0b0d"
            />

            {/* Compact Glacier Dynamic Island */}
            <rect
              x={diX}
              y={diY}
              width={isLandscape ? diHeight : diWidth}
              height={isLandscape ? diWidth : diHeight}
              rx={diRadius}
              fill="#121215"
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={0.5}
            />

            {/* Left Face ID sensor */}
            <circle cx={diFaceIdCx} cy={diFaceIdCy} r={6.2} fill="#0a0a0d" />

            {/* Right TrueDepth sapphire camera lens */}
            <g>
              <circle cx={diCameraCx} cy={diCameraCy} r={6.2} fill="#0a0c12" />
              <circle cx={diCameraCx} cy={diCameraCy} r={3.8} fill="#121c34" />
              <circle cx={diCameraCx} cy={diCameraCy} r={1.9} fill="#284478" />
              <circle cx={diCameraCx - 1.1} cy={diCameraCy - 1.1} r={0.85} fill="#7ab0ff" opacity={0.72} />
            </g>
          </>
        )}
        </svg>
      )}
    </div>
  );
}
