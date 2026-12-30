export const mediaPlayerStyles = `
.seed-media-player {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  width: fit-content;
  max-width: 100%;
  overflow: hidden;
  border-radius: 12px;
  background: transparent;
  color: #fafafa;
  border: 0;
  box-shadow: none;
  user-select: none;
  -webkit-user-select: none;
  outline: none;
  font-family: var(--app-font-sans, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Segoe UI', sans-serif);
  font-size: 13px;
  line-height: 1.4;
}

.seed-media-player:focus-visible {
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
}

.seed-media-player[data-audio="true"] {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: 100%;
  background: var(--card, #ffffff);
  color: var(--foreground, #18181b);
  border: 1px solid var(--border, rgba(0, 0, 0, 0.1));
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
  padding: 10px 12px;
  overflow: visible;
}

.seed-media-player[data-audio="true"]:focus-visible {
  box-shadow: 0 0 0 2px var(--ring, rgba(0, 0, 0, 0.16));
}

.seed-media-player:fullscreen,
.seed-media-player[data-fullscreen="true"] {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  border: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  background: #000000;
}

.seed-media-player-video {
  display: block;
  min-width: 0;
  min-height: 0;
  max-width: 100%;
  max-height: 65vh;
  width: auto;
  height: auto;
  background: transparent;
  object-fit: contain;
  cursor: pointer;
  margin: 0;
}

.seed-media-player:has(.seed-media-player-video[data-lazy-pending="true"]) {
  width: 100%;
}

.seed-media-player-video[data-lazy-pending="true"] {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: rgba(128, 128, 128, 0.14);
}

.seed-media-player:fullscreen .seed-media-player-video,
.seed-media-player[data-fullscreen="true"] .seed-media-player-video {
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100vh;
}

.seed-media-player-audio {
  display: none;
}

.seed-media-player-overlay {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: 120px;
  z-index: 10;
  pointer-events: none;
  background: linear-gradient(
    to top,
    rgba(0, 0, 0, 0.82) 0%,
    rgba(0, 0, 0, 0.42) 52%,
    transparent 100%
  );
  transition: opacity 200ms ease;
}

.seed-media-player-overlay[data-visible="false"] {
  opacity: 0;
}

.seed-media-player-controls {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 16px 10px;
  color: rgba(255, 255, 255, 0.94);
  transition: opacity 200ms ease, transform 200ms ease;
}

.seed-media-player-controls[data-visible="false"] {
  opacity: 0;
  transform: translateY(4px);
  pointer-events: none;
}

.seed-media-player[data-audio="true"] .seed-media-player-controls {
  position: relative;
  gap: 6px;
  padding: 0;
  color: var(--foreground, #18181b);
  opacity: 1;
  transform: none;
  pointer-events: auto;
}

.seed-media-player-controls-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
}

.seed-media-player-controls-group {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.seed-media-player-spacer {
  flex: 1 1 auto;
}

.seed-media-player-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 32px;
  min-width: 32px;
  padding: 0 6px;
  margin: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(255, 255, 255, 0.94);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.seed-media-player-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}

.seed-media-player-btn[data-active="true"] {
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
}

.seed-media-player-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.6);
}

.seed-media-player-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.seed-media-player[data-audio="true"] .seed-media-player-btn {
  color: var(--foreground, #18181b);
}

.seed-media-player[data-audio="true"] .seed-media-player-btn:hover,
.seed-media-player[data-audio="true"] .seed-media-player-btn[data-active="true"] {
  background: var(--muted, rgba(0, 0, 0, 0.06));
}

.seed-media-player[data-audio="true"] .seed-media-player-btn:focus-visible {
  box-shadow: 0 0 0 1.5px var(--ring, rgba(0, 0, 0, 0.25));
}

.seed-media-player-speed-trigger {
  font-variant-numeric: tabular-nums;
  padding: 0 8px;
}

.seed-media-player-speed-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.seed-media-player-speed-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 30;
  min-width: 92px;
  padding: 4px;
  border-radius: 10px;
  background: rgba(20, 20, 24, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42);
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.seed-media-player[data-audio="true"] .seed-media-player-speed-menu {
  background: var(--popover, #ffffff);
  color: var(--popover-foreground, #18181b);
  border: 1px solid var(--border, rgba(0, 0, 0, 0.12));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.seed-media-player-speed-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  margin: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.86);
  font: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  text-align: left;
  transition: background-color 120ms ease, color 120ms ease;
}

.seed-media-player-speed-option:hover,
.seed-media-player-speed-option:focus-visible {
  outline: none;
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}

.seed-media-player-speed-option[data-selected="true"] {
  color: #ffffff;
  font-weight: 600;
}

.seed-media-player[data-audio="true"] .seed-media-player-speed-option {
  color: var(--popover-foreground, #18181b);
}

.seed-media-player[data-audio="true"] .seed-media-player-speed-option:hover,
.seed-media-player[data-audio="true"] .seed-media-player-speed-option:focus-visible {
  background: var(--muted, rgba(0, 0, 0, 0.06));
  color: var(--foreground, #18181b);
}

.seed-media-player-time {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: rgba(255, 255, 255, 0.94);
}

.seed-media-player-time-sep,
.seed-media-player-time-muted {
  color: rgba(255, 255, 255, 0.72);
}

.seed-media-player[data-audio="true"] .seed-media-player-time {
  color: var(--foreground, #18181b);
}

.seed-media-player[data-audio="true"] .seed-media-player-time-sep,
.seed-media-player[data-audio="true"] .seed-media-player-time-muted {
  color: var(--muted-foreground, #71717a);
}

.seed-media-player-seek-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.seed-media-player-seek {
  position: relative;
  width: calc(100% - 16px);
  margin-inline: auto;
  flex: none;
  display: flex;
  align-items: center;
  height: 18px;
  cursor: pointer;
  touch-action: none;
  outline: none;
}

.seed-media-player-seek-row .seed-media-player-seek {
  flex: 1 1 auto;
  width: auto;
  margin-inline: 0;
}

.seed-media-player-seek-track {
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.32);
  overflow: hidden;
  transition: height 120ms ease;
}

.seed-media-player-seek:hover .seed-media-player-seek-track,
.seed-media-player-seek:focus-visible .seed-media-player-seek-track,
.seed-media-player-seek[data-dragging="true"] .seed-media-player-seek-track {
  height: 5.5px;
}

.seed-media-player[data-audio="true"] .seed-media-player-seek-track {
  background: var(--muted, rgba(0, 0, 0, 0.12));
}

.seed-media-player-seek-buffer {
  position: absolute;
  inset-block: 0;
  left: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.56);
}

.seed-media-player[data-audio="true"] .seed-media-player-seek-buffer {
  background: rgba(120, 120, 128, 0.28);
}

.seed-media-player-seek-progress {
  position: absolute;
  inset-block: 0;
  left: 0;
  border-radius: 999px;
  background: #ffffff;
}

.seed-media-player[data-audio="true"] .seed-media-player-seek-progress {
  background: var(--foreground, #18181b);
}

.seed-media-player-seek-thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
  transform: translate(-50%, -50%) scale(1);
  transition: transform 120ms ease;
  pointer-events: none;
}

.seed-media-player-seek:hover .seed-media-player-seek-thumb,
.seed-media-player-seek:focus-visible .seed-media-player-seek-thumb,
.seed-media-player-seek[data-dragging="true"] .seed-media-player-seek-thumb {
  transform: translate(-50%, -50%) scale(1.18);
}

.seed-media-player[data-audio="true"] .seed-media-player-seek-thumb {
  background: var(--foreground, #18181b);
  transform: translate(-50%, -50%) scale(0.95);
}

.seed-media-player[data-audio="true"] .seed-media-player-seek:hover .seed-media-player-seek-thumb,
.seed-media-player[data-audio="true"] .seed-media-player-seek[data-dragging="true"] .seed-media-player-seek-thumb {
  transform: translate(-50%, -50%) scale(1.12);
}

.seed-media-player-seek-preview {
  position: absolute;
  bottom: calc(100% + 10px);
  transform: translateX(-50%);
  width: 176px;
  border-radius: 8px;
  overflow: hidden;
  background: #141418;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
  pointer-events: none;
  z-index: 35;
}

.seed-media-player-seek-preview-video {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  background: #000000;
  margin: 0;
}

.seed-media-player-seek-preview-meta {
  padding: 5px 8px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  color: #fafafa;
  background: #18181c;
}

.seed-media-player-seek-tooltip {
  position: absolute;
  bottom: calc(100% + 6px);
  transform: translateX(-50%);
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(15, 15, 18, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #ffffff;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.seed-media-player[data-audio="true"] .seed-media-player-seek-tooltip {
  background: var(--popover, #18181b);
  color: var(--popover-foreground, #ffffff);
  border-color: var(--border, rgba(0, 0, 0, 0.12));
}

.seed-media-player-volume {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.seed-media-player-volume-slider-wrap {
  display: flex;
  align-items: center;
  width: 0;
  overflow: hidden;
  opacity: 0;
  transition: width 160ms ease, opacity 160ms ease, margin 160ms ease;
}

.seed-media-player-volume[data-expandable="false"] .seed-media-player-volume-slider-wrap,
.seed-media-player-volume:hover .seed-media-player-volume-slider-wrap,
.seed-media-player-volume:focus-within .seed-media-player-volume-slider-wrap,
.seed-media-player-volume[data-dragging="true"] .seed-media-player-volume-slider-wrap {
  width: 64px;
  opacity: 1;
  margin-inline: 2px 6px;
}

.seed-media-player-volume-track {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  height: 18px;
  cursor: pointer;
  touch-action: none;
}

.seed-media-player-volume-rail {
  position: relative;
  width: 100%;
  height: 3.5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.28);
}

.seed-media-player[data-audio="true"] .seed-media-player-volume-rail {
  background: var(--muted, rgba(0, 0, 0, 0.14));
}

.seed-media-player-volume-fill {
  position: absolute;
  inset-block: 0;
  left: 0;
  border-radius: 999px;
  background: #ffffff;
}

.seed-media-player[data-audio="true"] .seed-media-player-volume-fill {
  background: var(--foreground, #18181b);
}

.seed-media-player-volume-thumb {
  position: absolute;
  top: 50%;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: #ffffff;
  transform: translate(-50%, -50%);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  pointer-events: none;
}

.seed-media-player[data-audio="true"] .seed-media-player-volume-thumb {
  background: var(--foreground, #18181b);
}

.seed-media-player-loading {
  position: absolute;
  inset: 0;
  z-index: 14;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.seed-media-player-loading-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 999px;
  background: rgba(18, 18, 22, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: #ffffff;
}

.seed-media-player-spin {
  animation: seed-media-player-spin 0.9s linear infinite;
}

@keyframes seed-media-player-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.seed-media-player-volume-indicator {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 16;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(18, 18, 22, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: #ffffff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.seed-media-player-error {
  position: absolute;
  inset: 0;
  z-index: 25;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px;
  background: rgba(10, 10, 12, 0.88);
  color: #fafafa;
  text-align: center;
}

.seed-media-player[data-audio="true"] .seed-media-player-error {
  position: relative;
  border-radius: 8px;
  background: var(--muted, rgba(0, 0, 0, 0.04));
  color: var(--foreground, #18181b);
  padding: 12px;
}

.seed-media-player-error-msg {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.86);
}

.seed-media-player[data-audio="true"] .seed-media-player-error-msg {
  color: var(--muted-foreground, #71717a);
}

.seed-media-player-error-retry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.seed-media-player-error-retry:hover {
  background: rgba(255, 255, 255, 0.2);
}

@media (prefers-reduced-motion: reduce) {
  .seed-media-player-overlay,
  .seed-media-player-controls,
  .seed-media-player-btn,
  .seed-media-player-seek-track,
  .seed-media-player-seek-thumb,
  .seed-media-player-volume-slider-wrap {
    transition: none;
  }
  .seed-media-player-spin {
    animation: none;
  }
}
`;
