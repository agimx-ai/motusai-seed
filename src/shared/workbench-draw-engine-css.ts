export const WORKBENCH_DRAW_ENGINE_CSS = `
  body {
    position: relative;
    min-height: 100%;
  }
  #wb-draw-stage {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2147483639;
    overflow: visible;
  }
  #wb-draw-svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  #wb-draw-pens {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  [data-wb-draw-shell='pending'] {
    opacity: 0 !important;
    transition: none !important;
  }
  [data-wb-draw-shell='revealing'] {
    opacity: 1;
    transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-wb-draw-stub='pending'] {
    opacity: 0 !important;
    transition: none !important;
  }
  [data-wb-draw-stub='revealing'] {
    opacity: 1;
    transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-wb-draw-atom='pending'],
  [data-wb-draw-atom='pending'] > td,
  [data-wb-draw-atom='pending'] > th {
    opacity: 0 !important;
    border-color: transparent !important;
    transition: none !important;
  }
  [data-wb-draw-atom='drawing'] {
    opacity: 1 !important;
    transition: none !important;
  }
  [data-wb-draw-atom='revealing'] {
    opacity: 1;
    transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .wb-draw-stroke-glow {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.24;
    transition: opacity 220ms ease;
  }
  .wb-draw-stroke-core {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.94;
    transition: opacity 220ms ease;
  }
  .wb-draw-stroke-fading {
    opacity: 0 !important;
  }
  .wb-draw-pen {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    opacity: 0;
    pointer-events: none;
    will-change: transform, opacity;
    transition: opacity 160ms ease;
  }
  .wb-draw-pen-nib {
    position: absolute;
    top: 0;
    left: 0;
    width: 18px;
    height: 18px;
    transform-origin: 1.5px 16.5px;
    transform: translate(-1.5px, -16.5px);
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.22));
  }
  .wb-draw-pen-spark {
    position: absolute;
    top: -3px;
    left: -3px;
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow:
      0 0 0 1.5px var(--wb-pen-color, #007aff),
      0 0 10px 2px var(--wb-pen-color, #007aff);
    opacity: 0;
    transform: scale(0.7);
    transition: opacity 110ms ease, transform 110ms ease;
  }
  .wb-draw-pen[data-writing='true'] .wb-draw-pen-spark {
    opacity: 1;
    transform: scale(1);
  }
  .wb-draw-pen-badge {
    position: absolute;
    top: 12px;
    left: 12px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 164px;
    padding: 2.5px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--card, #ffffff) 82%, transparent);
    color: var(--foreground, #171717);
    backdrop-filter: blur(10px) saturate(1.25);
    -webkit-backdrop-filter: blur(10px) saturate(1.25);
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1.2;
    letter-spacing: 0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 6px 18px -6px rgba(0, 0, 0, 0.16);
    border: 1px solid color-mix(in srgb, var(--wb-pen-color, #007aff) 30%, var(--border, rgba(0, 0, 0, 0.1)));
    transition: transform 160ms ease;
  }
  .wb-draw-pen.flip-left .wb-draw-pen-badge {
    left: auto;
    right: 12px;
  }
  .wb-draw-pen-dot {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: var(--wb-pen-color, #007aff);
    box-shadow: 0 0 6px color-mix(in srgb, var(--wb-pen-color, #007aff) 65%, transparent);
    flex-shrink: 0;
    animation: wb-pulse 1.1s ease-in-out infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    #wb-draw-stage {
      display: none !important;
    }
    [data-wb-draw-shell],
    [data-wb-draw-stub],
    [data-wb-draw-atom] {
      opacity: 1 !important;
      clip-path: none !important;
      transition: none !important;
    }
  }
`;
