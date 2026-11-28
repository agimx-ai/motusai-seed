import type { CSSProperties, ReactNode } from 'react';

export type WorkbenchPreviewOrientation = 'portrait' | 'landscape';

export const DEVICE_BEZEL_METRICS = {
  tablet: {
    bezelInset: 28,
    buttonOutset: 3,
    outerRadius: 44,
    screenRadius: 20,
  },
  mobile: {
    bezelInset: 15,
    buttonOutset: 3,
    outerRadius: 58,
    screenRadius: 46,
  },
} as const;

type HardwareDeviceKind = keyof typeof DEVICE_BEZEL_METRICS;

type WorkbenchDeviceBezelProps = {
  device: HardwareDeviceKind;
  orientation: WorkbenchPreviewOrientation;
  screenWidth: number;
  screenHeight: number;
  children: ReactNode;
};

function FrontCameraLens({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="block shrink-0"
    >
      <circle cx="8" cy="8" r="7.25" fill="#090b10" stroke="rgba(255,255,255,0.14)" strokeWidth="0.9" />
      <circle cx="8" cy="8" r="4.6" fill="#0c1528" />
      <circle cx="8" cy="8" r="2.6" fill="#183260" opacity="0.85" />
      <circle cx="6.7" cy="6.6" r="1.25" fill="#6aa5ff" opacity="0.72" />
      <circle cx="9.6" cy="9.7" r="0.65" fill="#93c5fd" opacity="0.45" />
    </svg>
  );
}

const SPACE_BLACK_FRAME_STYLE: CSSProperties = {
  background:
    'linear-gradient(145deg, #3c3e44 0%, #1d1e22 14%, #0f1013 48%, #282a30 82%, #131417 100%)',
  boxShadow: [
    '0 28px 64px -18px rgba(0, 0, 0, 0.45)',
    '0 10px 24px -10px rgba(0, 0, 0, 0.28)',
    'inset 0 1px 0 0 rgba(255, 255, 255, 0.22)',
    'inset 0 -1px 0 0 rgba(0, 0, 0, 0.72)',
    '0 0 0 1px rgba(10, 10, 12, 0.55)',
  ].join(', '),
};

const SIDE_BUTTON_BASE =
  'pointer-events-none absolute bg-gradient-to-b from-[#3b3d44] via-[#1c1d21] to-[#111215] shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_0_0_0.5px_rgba(255,255,255,0.18)]';

/**
 * Original high-precision vector Space Black hardware bezel for Tablet and Mobile previews.
 * Pure SVG/CSS implementation without redistributed proprietary image assets.
 */
export function WorkbenchDeviceBezel({
  device,
  orientation,
  screenWidth,
  screenHeight,
  children,
}: WorkbenchDeviceBezelProps) {
  const spec = DEVICE_BEZEL_METRICS[device];
  const frameThickness = device === 'tablet' ? 4 : 3;
  const glassInset = spec.bezelInset - frameThickness;
  const glassRadius = spec.outerRadius - frameThickness;
  const outerWidth = screenWidth + spec.bezelInset * 2;
  const outerHeight = screenHeight + spec.bezelInset * 2;
  const isLandscape = orientation === 'landscape';

  return (
    <div
      data-workbench-device-bezel={device}
      data-workbench-device-orientation={orientation}
      className="relative select-none"
      style={{
        width: `${outerWidth}px`,
        height: `${outerHeight}px`,
        borderRadius: `${spec.outerRadius}px`,
        padding: `${frameThickness}px`,
        ...SPACE_BLACK_FRAME_STYLE,
      }}
    >
      {/* Hardware Side Buttons */}
      {device === 'tablet' ? (
        isLandscape ? (
          <>
            {/* Top-left side power button & top-edge volume rockers */}
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -left-[3px] top-[52px] h-[44px] w-[3px] rounded-l-[2px]`}
            />
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -top-[3px] left-[66px] h-[3px] w-[36px] rounded-t-[2px]`}
            />
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -top-[3px] left-[112px] h-[3px] w-[36px] rounded-t-[2px]`}
            />
          </>
        ) : (
          <>
            {/* Top-right power button & right-edge volume rockers */}
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -top-[3px] right-[52px] h-[3px] w-[44px] rounded-t-[2px]`}
            />
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -right-[3px] top-[66px] h-[36px] w-[3px] rounded-r-[2px]`}
            />
            <span
              aria-hidden="true"
              className={`${SIDE_BUTTON_BASE} -right-[3px] top-[112px] h-[36px] w-[3px] rounded-r-[2px]`}
            />
          </>
        )
      ) : isLandscape ? (
        <>
          {/* Mobile Landscape (90deg CCW): right-side controls move to top, left-side rockers to bottom */}
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -top-[3px] left-[192px] h-[3px] w-[76px] rounded-t-[2px]`}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-[1.5px] left-[544px] h-[1.5px] w-[54px] rounded-t-[1px] bg-[#2a2c32] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.14)]"
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -bottom-[3px] left-[118px] h-[3px] w-[24px] rounded-b-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -bottom-[3px] left-[162px] h-[3px] w-[48px] rounded-b-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -bottom-[3px] left-[222px] h-[3px] w-[48px] rounded-b-[2px]`}
          />
        </>
      ) : (
        <>
          {/* Mobile Portrait: left Action + Volume rockers, right Side button + Camera Control */}
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -left-[3px] top-[118px] h-[24px] w-[3px] rounded-l-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -left-[3px] top-[162px] h-[48px] w-[3px] rounded-l-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -left-[3px] top-[222px] h-[48px] w-[3px] rounded-l-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`${SIDE_BUTTON_BASE} -right-[3px] top-[192px] h-[76px] w-[3px] rounded-r-[2px]`}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-[1.5px] top-[544px] h-[54px] w-[1.5px] rounded-r-[1px] bg-[#2a2c32] shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.14)]"
          />
        </>
      )}

      {/* Subtle Titanium/Aluminum Antenna Breaks (Mobile) */}
      {device === 'mobile' && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <span className="absolute top-[74px] left-0 h-[2px] w-[3px] bg-white/10" />
          <span className="absolute top-[74px] right-0 h-[2px] w-[3px] bg-white/10" />
          <span className="absolute bottom-[74px] left-0 h-[2px] w-[3px] bg-white/10" />
          <span className="absolute bottom-[74px] right-0 h-[2px] w-[3px] bg-white/10" />
        </div>
      )}

      {/* Inner Obsidian Optical Glass Bezel */}
      <div
        className="relative h-full w-full bg-[#060709] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
        style={{
          borderRadius: `${glassRadius}px`,
          padding: `${glassInset}px`,
        }}
      >
        {/* Subtle Glass Edge Reflection Overlay */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: `${glassRadius}px`,
            background:
              'linear-gradient(135deg, rgba(255,255,255,0.055) 0%, rgba(255,255,255,0.01) 24%, transparent 52%)',
          }}
        />

        {/* Tablet Front Camera inside Obsidian Glass Bezel */}
        {device === 'tablet' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-[6px] left-1/2 -translate-x-1/2"
          >
            <FrontCameraLens size={12} />
          </div>
        )}

        {/* Mobile Earpiece Micro-Slit */}
        {device === 'mobile' && (
          <div
            aria-hidden="true"
            className={
              isLandscape
                ? 'pointer-events-none absolute top-1/2 left-[4px] h-[44px] w-[2px] -translate-y-1/2 rounded-full bg-white/12'
                : 'pointer-events-none absolute top-[4px] left-1/2 h-[2px] w-[44px] -translate-x-1/2 rounded-full bg-white/12'
            }
          />
        )}

        {/* Display Screen Container */}
        <div
          className="relative overflow-hidden bg-background shadow-[0_0_0_0.75px_rgba(255,255,255,0.09)]"
          style={{
            width: `${screenWidth}px`,
            height: `${screenHeight}px`,
            borderRadius: `${spec.screenRadius}px`,
          }}
        >
          {children}

          {/* Mobile Dynamic Island */}
          {device === 'mobile' && (
            <div
              aria-hidden="true"
              className={
                isLandscape
                  ? 'pointer-events-none absolute top-1/2 left-[12px] z-20 flex h-[112px] w-[32px] -translate-y-1/2 flex-col items-center justify-end rounded-full bg-[#050507] pb-[8px] shadow-[0_0_0_0.75px_rgba(255,255,255,0.12),inset_0_1px_1px_rgba(255,255,255,0.08)]'
                  : 'pointer-events-none absolute top-[12px] left-1/2 z-20 flex h-[32px] w-[112px] -translate-x-1/2 items-center justify-end rounded-full bg-[#050507] pr-[8px] shadow-[0_0_0_0.75px_rgba(255,255,255,0.12),inset_0_1px_1px_rgba(255,255,255,0.08)]'
              }
            >
              <FrontCameraLens size={13} />
            </div>
          )}

          {/* Subtle Home Indicator Bar */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 rounded-full bg-foreground/22 ring-1 ring-background/25 ${
              device === 'tablet'
                ? isLandscape
                  ? 'bottom-[6px] h-[4px] w-[200px]'
                  : 'bottom-[6px] h-[4px] w-[144px]'
                : isLandscape
                  ? 'bottom-[6px] h-[4px] w-[190px]'
                  : 'bottom-[7px] h-[4.5px] w-[134px]'
            }`}
          />
        </div>
      </div>
    </div>
  );
}
