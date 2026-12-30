import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type AudioHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SyntheticEvent,
  type VideoHTMLAttributes,
} from 'react';
import {
  AlertCircle,
  Check,
  FastForward,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Rewind,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  MediaActionTypes,
  MediaProvider,
  useMediaDispatch,
  useMediaSelector,
  useMediaStore,
} from 'media-chrome/react/media-store';
import './MediaPlayer.css';

export interface MediaPlayerLabels {
  play: string;
  pause: string;
  replay: string;
  mute: string;
  unmute: string;
  volume: string;
  seek: string;
  seekBackward: string;
  seekForward: string;
  playbackSpeed: string;
  pip: string;
  enterFullscreen: string;
  exitFullscreen: string;
  loop: string;
  loadFailed: string;
  retry: string;
}

const DEFAULT_LABELS: MediaPlayerLabels = {
  play: 'Play',
  pause: 'Pause',
  replay: 'Replay',
  mute: 'Mute',
  unmute: 'Unmute',
  volume: 'Volume',
  seek: 'Seek',
  seekBackward: 'Seek backward',
  seekForward: 'Seek forward',
  playbackSpeed: 'Playback speed',
  pip: 'Picture in picture',
  enterFullscreen: 'Fullscreen',
  exitFullscreen: 'Exit fullscreen',
  loop: 'Loop',
  loadFailed: 'Failed to load media',
  retry: 'Retry',
};

const DEFAULT_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function bufferedEndPercent(buffered: ReadonlyArray<readonly [number, number]> | undefined, duration: number): number {
  if (!buffered?.length || !Number.isFinite(duration) || duration <= 0) return 0;
  let maxEnd = 0;
  for (const range of buffered) {
    const end = range?.[1];
    if (Number.isFinite(end) && end > maxEnd) maxEnd = end;
  }
  return clamp((maxEnd / duration) * 100, 0, 100);
}

function useStableMediaDispatch() {
  const store = useMediaStore();
  return useCallback(
    (action: Parameters<ReturnType<typeof useMediaDispatch>>[0]) => {
      store?.dispatch(action);
    },
    [store],
  );
}

function getDeepFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  let current: Element | null = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  while (current?.shadowRoot) {
    const shadow = current.shadowRoot as ShadowRoot & { webkitFullscreenElement?: Element | null };
    const nested = shadow.fullscreenElement ?? shadow.webkitFullscreenElement ?? null;
    if (!nested || nested === current) break;
    current = nested;
  }
  return current;
}

function isNodeFullscreen(root: HTMLElement | null, media: HTMLMediaElement | null): boolean {
  const current = getDeepFullscreenElement();
  if (current && (current === root || current === media)) return true;
  const webkitMedia = media as (HTMLMediaElement & { webkitDisplayingFullscreen?: boolean }) | null;
  return Boolean(webkitMedia?.webkitDisplayingFullscreen);
}

function findScrollRoot(node: Element | null): Element | null {
  if (typeof window === 'undefined' || !node) return null;
  let cur: Element | null = node;
  while (cur) {
    const parent: Element | null =
      cur.parentElement ??
      (cur.getRootNode() instanceof ShadowRoot ? (cur.getRootNode() as ShadowRoot).host : null);
    cur = parent;
    if (!cur || cur === document.documentElement || cur === document.body) break;
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && cur.clientHeight > 0 && cur.scrollHeight > cur.clientHeight + 1) {
      return cur;
    }
  }
  return null;
}

interface MediaPlayerContextValue {
  rootRef: React.RefObject<HTMLDivElement | null>;
  mediaElementRef: React.MutableRefObject<HTMLMediaElement | null>;
  controlsVisible: boolean;
  setMenuOpen: (open: boolean) => void;
  setScrubbing: (scrubbing: boolean) => void;
  isAudio: boolean;
  setIsAudio: (audio: boolean) => void;
  isFullscreen: boolean;
  videoSrc: string | null;
  setVideoSrc: (src: string | null) => void;
  labels: MediaPlayerLabels;
  disabled: boolean;
  error: boolean;
  setError: (error: boolean) => void;
  reloadMedia: () => void;
  volumeIndicator: number | null;
  triggerVolumeIndicator: (volume: number) => void;
  revealControls: () => void;
  toggleFullscreen: () => void;
  syncFullscreen: () => void;
  activateLazyMedia: () => void;
  registerLazyActivator: (activator: (() => void) | null) => void;
  onMediaError?: (event: SyntheticEvent<HTMLMediaElement>) => void;
}

const MediaPlayerContext = createContext<MediaPlayerContextValue | null>(null);

function useMediaPlayerContext(componentName: string): MediaPlayerContextValue {
  const ctx = useContext(MediaPlayerContext);
  if (!ctx) {
    throw new Error(`${componentName} must be used within <MediaPlayer>.`);
  }
  return ctx;
}

export interface MediaPlayerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onError'> {
  children: ReactNode;
  autoHide?: boolean;
  disabled?: boolean;
  labels?: Partial<MediaPlayerLabels>;
  onMediaError?: (event: SyntheticEvent<HTMLMediaElement>) => void;
}

function MediaPlayerInner({
  children,
  className,
  style,
  autoHide = true,
  disabled = false,
  labels: labelsProp,
  onMediaError,
  onPointerMove,
  onPointerLeave,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: MediaPlayerProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mediaElementRef = useRef<HTMLMediaElement | null>(null);
  const dispatch = useStableMediaDispatch();

  const mediaPaused = useMediaSelector((s) => s.mediaPaused ?? true);
  const mediaCurrentTime = useMediaSelector((s) => s.mediaCurrentTime ?? 0);
  const mediaDuration = useMediaSelector((s) => s.mediaDuration ?? 0);
  const mediaVolume = useMediaSelector((s) => s.mediaVolume ?? 1);
  const mediaMuted = useMediaSelector((s) => s.mediaMuted ?? false);
  const mediaIsPip = useMediaSelector((s) => s.mediaIsPip ?? false);
  const mediaError = useMediaSelector((s) => Boolean(s.mediaError));

  const [rootElement, setRootElement] = useState<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isAudio, setIsAudio] = useState(false);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [idleHidden, setIdleHidden] = useState(false);
  const [error, setError] = useState(false);
  const [volumeIndicator, setVolumeIndicator] = useState<number | null>(null);

  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lazyActivatorRef = useRef<(() => void) | null>(null);

  const registerLazyActivator = useCallback((activator: (() => void) | null) => {
    lazyActivatorRef.current = activator;
  }, []);

  const activateLazyMedia = useCallback(() => {
    lazyActivatorRef.current?.();
  }, []);

  const labels = useMemo<MediaPlayerLabels>(
    () => ({ ...DEFAULT_LABELS, ...labelsProp }),
    [labelsProp],
  );

  const hasError = error || mediaError;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const revealControls = useCallback(() => {
    setIdleHidden(false);
    clearIdleTimer();
    if (autoHide && !mediaPaused && !menuOpen && !scrubbing && !isAudio) {
      idleTimerRef.current = setTimeout(() => {
        setIdleHidden(true);
      }, 2500);
    }
  }, [autoHide, clearIdleTimer, isAudio, mediaPaused, menuOpen, scrubbing]);

  useEffect(() => {
    if (!autoHide || isAudio || mediaPaused || menuOpen || scrubbing) {
      clearIdleTimer();
      setIdleHidden(false);
      return;
    }
    revealControls();
    return clearIdleTimer;
  }, [autoHide, clearIdleTimer, isAudio, mediaPaused, menuOpen, revealControls, scrubbing]);

  useEffect(() => {
    return () => {
      clearIdleTimer();
      if (volumeTimerRef.current !== null) clearTimeout(volumeTimerRef.current);
    };
  }, [clearIdleTimer]);

  const triggerVolumeIndicator = useCallback((nextVolume: number) => {
    setVolumeIndicator(Math.round(clamp(nextVolume, 0, 1) * 100));
    if (volumeTimerRef.current !== null) clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = setTimeout(() => {
      setVolumeIndicator(null);
    }, 900);
  }, []);

  const reloadMedia = useCallback(() => {
    setError(false);
    const el = mediaElementRef.current;
    if (el && typeof el.load === 'function') {
      el.load();
    }
  }, []);

  const syncFullscreen = useCallback(() => {
    setIsFullscreen(isNodeFullscreen(rootRef.current, mediaElementRef.current));
  }, []);

  useEffect(() => {
    syncFullscreen();
    if (typeof document === 'undefined') return;
    const targets: EventTarget[] = [document];
    const rootNode = rootElement?.getRootNode?.();
    if (rootNode && rootNode !== document && typeof rootNode.addEventListener === 'function') {
      targets.push(rootNode);
    }
    const handleChange = () => syncFullscreen();
    for (const target of targets) {
      target.addEventListener('fullscreenchange', handleChange);
      target.addEventListener('webkitfullscreenchange', handleChange);
    }
    return () => {
      for (const target of targets) {
        target.removeEventListener('fullscreenchange', handleChange);
        target.removeEventListener('webkitfullscreenchange', handleChange);
      }
    };
  }, [rootElement, syncFullscreen]);

  const toggleFullscreen = useCallback(() => {
    const root = rootRef.current;
    const media = mediaElementRef.current;
    if (!root || typeof document === 'undefined') return;
    if (isNodeFullscreen(root, media)) {
      const doc = document as Document & {
        webkitExitFullscreen?: () => Promise<void> | void;
        webkitCancelFullScreen?: () => Promise<void> | void;
      };
      const webkitMedia = media as (HTMLMediaElement & { webkitExitFullscreen?: () => void }) | null;
      const result =
        typeof doc.exitFullscreen === 'function'
          ? doc.exitFullscreen()
          : typeof doc.webkitExitFullscreen === 'function'
            ? doc.webkitExitFullscreen()
            : typeof doc.webkitCancelFullScreen === 'function'
              ? doc.webkitCancelFullScreen()
              : webkitMedia?.webkitExitFullscreen?.();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {});
      }
      return;
    }
    const target = root as HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      webkitRequestFullScreen?: () => Promise<void> | void;
    };
    const webkitMedia = media as (HTMLMediaElement & {
      webkitEnterFullscreen?: () => void;
    }) | null;
    const result =
      typeof target.requestFullscreen === 'function'
        ? target.requestFullscreen()
        : typeof target.webkitRequestFullscreen === 'function'
          ? target.webkitRequestFullscreen()
          : typeof target.webkitRequestFullScreen === 'function'
            ? target.webkitRequestFullScreen()
            : typeof webkitMedia?.webkitEnterFullscreen === 'function'
              ? webkitMedia.webkitEnterFullscreen()
              : typeof media?.requestFullscreen === 'function'
                ? media.requestFullscreen()
                : undefined;
    if (result && typeof (result as Promise<void>).catch === 'function') {
      void (result as Promise<void>).catch(() => {});
    }
  }, []);

  const controlsVisible =
    isAudio ||
    hasError ||
    mediaPaused ||
    menuOpen ||
    scrubbing ||
    !autoHide ||
    (hovered && !idleHidden) ||
    (focused && !idleHidden);

  const attachRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      setRootElement(node);
      dispatch({ type: MediaActionTypes.FULLSCREEN_ELEMENT_CHANGE_REQUEST, detail: node });
    },
    [dispatch],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || disabled) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const key = event.key;
      if (key === ' ' || key === 'k' || key === 'K') {
        if (target?.tagName === 'BUTTON' && key === ' ') return;
        event.preventDefault();
        dispatch({
          type: mediaPaused ? MediaActionTypes.MEDIA_PLAY_REQUEST : MediaActionTypes.MEDIA_PAUSE_REQUEST,
        });
        revealControls();
      } else if (key === 'ArrowLeft') {
        if (target?.getAttribute('role') === 'slider') return;
        event.preventDefault();
        dispatch({
          type: MediaActionTypes.MEDIA_SEEK_REQUEST,
          detail: Math.max(0, mediaCurrentTime - 5),
        });
        revealControls();
      } else if (key === 'ArrowRight') {
        if (target?.getAttribute('role') === 'slider') return;
        event.preventDefault();
        dispatch({
          type: MediaActionTypes.MEDIA_SEEK_REQUEST,
          detail: Math.min(mediaDuration || Infinity, mediaCurrentTime + 5),
        });
        revealControls();
      } else if (key === 'ArrowUp' && !isAudio) {
        event.preventDefault();
        const next = clamp((mediaMuted ? 0 : mediaVolume) + 0.1, 0, 1);
        dispatch({ type: MediaActionTypes.MEDIA_VOLUME_REQUEST, detail: next });
        if (mediaMuted) dispatch({ type: MediaActionTypes.MEDIA_UNMUTE_REQUEST });
        triggerVolumeIndicator(next);
        revealControls();
      } else if (key === 'ArrowDown' && !isAudio) {
        event.preventDefault();
        const next = clamp((mediaMuted ? 0 : mediaVolume) - 0.1, 0, 1);
        dispatch({ type: MediaActionTypes.MEDIA_VOLUME_REQUEST, detail: next });
        triggerVolumeIndicator(next);
        revealControls();
      } else if (key === 'm' || key === 'M') {
        event.preventDefault();
        dispatch({
          type: mediaMuted ? MediaActionTypes.MEDIA_UNMUTE_REQUEST : MediaActionTypes.MEDIA_MUTE_REQUEST,
        });
        triggerVolumeIndicator(mediaMuted ? mediaVolume : 0);
        revealControls();
      } else if ((key === 'f' || key === 'F') && !isAudio) {
        event.preventDefault();
        toggleFullscreen();
        revealControls();
      } else if ((key === 'p' || key === 'P') && !isAudio && typeof document !== 'undefined' && document.pictureInPictureEnabled) {
        event.preventDefault();
        dispatch({
          type: mediaIsPip ? MediaActionTypes.MEDIA_EXIT_PIP_REQUEST : MediaActionTypes.MEDIA_ENTER_PIP_REQUEST,
        });
        revealControls();
      } else if (/^[0-9]$/.test(key) && mediaDuration > 0) {
        event.preventDefault();
        dispatch({
          type: MediaActionTypes.MEDIA_SEEK_REQUEST,
          detail: (Number(key) / 10) * mediaDuration,
        });
        revealControls();
      }
    },
    [
      disabled,
      dispatch,
      isAudio,
      mediaCurrentTime,
      mediaDuration,
      mediaIsPip,
      mediaMuted,
      mediaPaused,
      mediaVolume,
      onKeyDown,
      revealControls,
      toggleFullscreen,
      triggerVolumeIndicator,
    ],
  );

  const ctx = useMemo<MediaPlayerContextValue>(
    () => ({
      rootRef,
      mediaElementRef,
      controlsVisible,
      setMenuOpen,
      setScrubbing,
      isAudio,
      setIsAudio,
      isFullscreen,
      videoSrc,
      setVideoSrc,
      labels,
      disabled,
      error: hasError,
      setError,
      reloadMedia,
      volumeIndicator,
      triggerVolumeIndicator,
      revealControls,
      toggleFullscreen,
      syncFullscreen,
      activateLazyMedia,
      registerLazyActivator,
      onMediaError,
    }),
    [
      activateLazyMedia,
      controlsVisible,
      disabled,
      hasError,
      isAudio,
      isFullscreen,
      labels,
      onMediaError,
      registerLazyActivator,
      reloadMedia,
      revealControls,
      syncFullscreen,
      toggleFullscreen,
      triggerVolumeIndicator,
      videoSrc,
      volumeIndicator,
    ],
  );

  return (
    <MediaPlayerContext.Provider value={ctx}>
      <div
        ref={attachRootRef}
        data-slot="media-player"
        data-audio={isAudio ? 'true' : undefined}
        data-fullscreen={isFullscreen ? 'true' : undefined}
        tabIndex={0}
        className={cx('seed-media-player', className)}
        style={style as CSSProperties | undefined}
        onPointerMove={(event) => {
          setHovered(true);
          revealControls();
          onPointerMove?.(event);
        }}
        onPointerLeave={(event) => {
          setHovered(false);
          if (!mediaPaused && !menuOpen && !scrubbing && autoHide && !isAudio) {
            clearIdleTimer();
            setIdleHidden(true);
          }
          onPointerLeave?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          revealControls();
          onFocus?.(event);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocused(false);
          }
          onBlur?.(event);
        }}
        onKeyDown={handleKeyDown}
        {...rest}
      >
        {children}
      </div>
    </MediaPlayerContext.Provider>
  );
}

export function MediaPlayer(props: MediaPlayerProps) {
  return (
    <MediaProvider>
      <MediaPlayerInner {...props} />
    </MediaProvider>
  );
}

export interface MediaPlayerVideoProps extends VideoHTMLAttributes<HTMLVideoElement> {
  lazy?: boolean;
  lazyRootMargin?: string;
}

export function MediaPlayerVideo({
  className,
  src,
  lazy = false,
  lazyRootMargin = '400px 0px',
  onClick,
  onDoubleClick,
  onError,
  onLoadedData,
  onLoadedMetadata,
  preload = 'metadata',
  playsInline = true,
  ...props
}: MediaPlayerVideoProps) {
  const ctx = useMediaPlayerContext('MediaPlayerVideo');
  const dispatch = useStableMediaDispatch();
  const mediaPaused = useMediaSelector((s) => s.mediaPaused ?? true);
  const srcValue = typeof src === 'string' && src.length > 0 ? src : null;
  const [activated, setActivated] = useState(!lazy);
  const [metadataReady, setMetadataReady] = useState(false);

  useEffect(() => {
    setActivated(!lazy);
    setMetadataReady(false);
  }, [lazy, srcValue]);

  useEffect(() => {
    if (!lazy || activated) {
      ctx.registerLazyActivator(null);
      return;
    }
    ctx.registerLazyActivator(() => setActivated(true));
    return () => ctx.registerLazyActivator(null);
  }, [activated, ctx.registerLazyActivator, lazy]);

  useEffect(() => {
    if (!lazy || activated) return;
    if (typeof IntersectionObserver !== 'function') {
      setActivated(true);
      return;
    }
    const target = ctx.rootRef.current ?? ctx.mediaElementRef.current;
    if (!target) {
      setActivated(true);
      return;
    }
    const scrollRoot = findScrollRoot(target);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setActivated(true);
          observer.disconnect();
        }
      },
      { root: scrollRoot, rootMargin: lazyRootMargin },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [activated, ctx.mediaElementRef, ctx.rootRef, lazy, lazyRootMargin, srcValue]);

  useEffect(() => {
    ctx.setVideoSrc(activated ? srcValue : null);
    return () => ctx.setVideoSrc(null);
  }, [activated, ctx.setVideoSrc, srcValue]);

  useEffect(() => {
    const el = ctx.mediaElementRef.current;
    if (!el) return;
    const handleWebkitFullscreen = () => ctx.syncFullscreen();
    el.addEventListener('webkitbeginfullscreen', handleWebkitFullscreen);
    el.addEventListener('webkitendfullscreen', handleWebkitFullscreen);
    return () => {
      el.removeEventListener('webkitbeginfullscreen', handleWebkitFullscreen);
      el.removeEventListener('webkitendfullscreen', handleWebkitFullscreen);
    };
  }, [ctx.mediaElementRef, ctx.syncFullscreen, srcValue]);

  const attachRef = useCallback(
    (node: HTMLVideoElement | null) => {
      ctx.mediaElementRef.current = node;
      dispatch({ type: MediaActionTypes.MEDIA_ELEMENT_CHANGE_REQUEST, detail: node });
    },
    [ctx.mediaElementRef, dispatch],
  );

  const showLazyPlaceholder = lazy && !metadataReady && !ctx.error;

  return (
    <video
      ref={attachRef}
      src={activated ? src : undefined}
      data-slot="media-player-video"
      data-lazy-pending={showLazyPlaceholder ? 'true' : undefined}
      className={cx('seed-media-player-video', className)}
      preload={activated ? preload : 'none'}
      playsInline={playsInline}
      controls={false}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || ctx.disabled || ctx.error) return;
        if (!activated) {
          setActivated(true);
          return;
        }
        dispatch({
          type: mediaPaused ? MediaActionTypes.MEDIA_PLAY_REQUEST : MediaActionTypes.MEDIA_PAUSE_REQUEST,
        });
        ctx.revealControls();
      }}
      onDoubleClick={(event) => {
        onDoubleClick?.(event);
        if (event.defaultPrevented || ctx.disabled) return;
        ctx.toggleFullscreen();
      }}
      onLoadedMetadata={(event) => {
        setMetadataReady(true);
        onLoadedMetadata?.(event);
      }}
      onLoadedData={(event) => {
        setMetadataReady(true);
        ctx.setError(false);
        onLoadedData?.(event);
      }}
      onError={(event) => {
        setMetadataReady(true);
        ctx.setError(true);
        ctx.onMediaError?.(event);
        onError?.(event);
      }}
      {...props}
    />
  );
}

export function MediaPlayerAudio({
  className,
  onError,
  onLoadedData,
  preload = 'metadata',
  ...props
}: AudioHTMLAttributes<HTMLAudioElement>) {
  const ctx = useMediaPlayerContext('MediaPlayerAudio');
  const dispatch = useStableMediaDispatch();

  useEffect(() => {
    ctx.setIsAudio(true);
    return () => ctx.setIsAudio(false);
  }, [ctx]);

  const attachRef = useCallback(
    (node: HTMLAudioElement | null) => {
      ctx.mediaElementRef.current = node;
      dispatch({ type: MediaActionTypes.MEDIA_ELEMENT_CHANGE_REQUEST, detail: node });
    },
    [ctx.mediaElementRef, dispatch],
  );

  return (
    <audio
      ref={attachRef}
      data-slot="media-player-audio"
      className={cx('seed-media-player-audio', className)}
      preload={preload}
      controls={false}
      onLoadedData={(event) => {
        ctx.setError(false);
        onLoadedData?.(event);
      }}
      onError={(event) => {
        ctx.setError(true);
        ctx.onMediaError?.(event);
        onError?.(event);
      }}
      {...props}
    />
  );
}

export function MediaPlayerLoading({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerLoading');
  const mediaLoading = useMediaSelector((s) => s.mediaLoading ?? false);
  const mediaPaused = useMediaSelector((s) => s.mediaPaused ?? true);
  if (!mediaLoading || mediaPaused || ctx.error || ctx.isAudio) return null;
  return (
    <div data-slot="media-player-loading" className={cx('seed-media-player-loading', className)}>
      <span className="seed-media-player-loading-pill">
        <Loader2 size={22} className="seed-media-player-spin" aria-hidden="true" />
      </span>
    </div>
  );
}

export function MediaPlayerError({
  className,
  message,
  onRetry,
}: {
  className?: string;
  message?: string;
  onRetry?: () => void;
}) {
  const ctx = useMediaPlayerContext('MediaPlayerError');
  if (!ctx.error) return null;
  return (
    <div data-slot="media-player-error" role="alert" className={cx('seed-media-player-error', className)}>
      <AlertCircle size={22} aria-hidden="true" />
      <div className="seed-media-player-error-msg">{message ?? ctx.labels.loadFailed}</div>
      <button
        type="button"
        className="seed-media-player-error-retry"
        onClick={() => {
          if (onRetry) onRetry();
          else ctx.reloadMedia();
        }}
      >
        <RotateCcw size={13} aria-hidden="true" />
        <span>{ctx.labels.retry}</span>
      </button>
    </div>
  );
}

export function MediaPlayerVolumeIndicator({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerVolumeIndicator');
  if (ctx.volumeIndicator === null || ctx.isAudio) return null;
  const Icon = ctx.volumeIndicator === 0 ? VolumeX : ctx.volumeIndicator < 50 ? Volume1 : Volume2;
  return (
    <div
      data-slot="media-player-volume-indicator"
      className={cx('seed-media-player-volume-indicator', className)}
      aria-live="polite"
    >
      <Icon size={15} aria-hidden="true" />
      <span>{ctx.volumeIndicator}%</span>
    </div>
  );
}

export function MediaPlayerControlsOverlay({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerControlsOverlay');
  if (ctx.isAudio) return null;
  return (
    <div
      data-slot="media-player-controls-overlay"
      aria-hidden="true"
      data-visible={String(ctx.controlsVisible)}
      className={cx('seed-media-player-overlay', className)}
    />
  );
}

export function MediaPlayerControls({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const ctx = useMediaPlayerContext('MediaPlayerControls');
  return (
    <div
      data-slot="media-player-controls"
      data-visible={String(ctx.controlsVisible)}
      className={cx('seed-media-player-controls', className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function MediaPlayerPlay({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerPlay');
  const dispatch = useStableMediaDispatch();
  const mediaPaused = useMediaSelector((s) => s.mediaPaused ?? true);
  const mediaEnded = useMediaSelector((s) => s.mediaEnded ?? false);
  const label = mediaEnded ? ctx.labels.replay : mediaPaused ? ctx.labels.play : ctx.labels.pause;
  return (
    <button
      type="button"
      data-slot="media-player-play"
      className={cx('seed-media-player-btn', className)}
      aria-label={label}
      title={label}
      disabled={ctx.disabled}
      onClick={() => {
        ctx.activateLazyMedia();
        if (mediaEnded) {
          dispatch({ type: MediaActionTypes.MEDIA_SEEK_REQUEST, detail: 0 });
          dispatch({ type: MediaActionTypes.MEDIA_PLAY_REQUEST });
        } else {
          dispatch({
            type: mediaPaused ? MediaActionTypes.MEDIA_PLAY_REQUEST : MediaActionTypes.MEDIA_PAUSE_REQUEST,
          });
        }
        ctx.revealControls();
      }}
    >
      {mediaEnded ? (
        <RotateCcw size={18} aria-hidden="true" />
      ) : mediaPaused ? (
        <Play size={18} fill="currentColor" aria-hidden="true" />
      ) : (
        <Pause size={18} fill="currentColor" aria-hidden="true" />
      )}
    </button>
  );
}

export function MediaPlayerSeekBackward({ seconds = 5, className }: { seconds?: number; className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerSeekBackward');
  const dispatch = useStableMediaDispatch();
  const mediaCurrentTime = useMediaSelector((s) => s.mediaCurrentTime ?? 0);
  return (
    <button
      type="button"
      data-slot="media-player-seek-backward"
      className={cx('seed-media-player-btn', className)}
      aria-label={ctx.labels.seekBackward}
      title={`${ctx.labels.seekBackward} (${seconds}s)`}
      disabled={ctx.disabled}
      onClick={() => {
        dispatch({ type: MediaActionTypes.MEDIA_SEEK_REQUEST, detail: Math.max(0, mediaCurrentTime - seconds) });
        ctx.revealControls();
      }}
    >
      <Rewind size={18} aria-hidden="true" />
    </button>
  );
}

export function MediaPlayerSeekForward({ seconds = 5, className }: { seconds?: number; className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerSeekForward');
  const dispatch = useStableMediaDispatch();
  const mediaCurrentTime = useMediaSelector((s) => s.mediaCurrentTime ?? 0);
  const mediaDuration = useMediaSelector((s) => s.mediaDuration ?? 0);
  return (
    <button
      type="button"
      data-slot="media-player-seek-forward"
      className={cx('seed-media-player-btn', className)}
      aria-label={ctx.labels.seekForward}
      title={`${ctx.labels.seekForward} (${seconds}s)`}
      disabled={ctx.disabled}
      onClick={() => {
        dispatch({
          type: MediaActionTypes.MEDIA_SEEK_REQUEST,
          detail: mediaDuration > 0 ? Math.min(mediaDuration, mediaCurrentTime + seconds) : mediaCurrentTime + seconds,
        });
        ctx.revealControls();
      }}
    >
      <FastForward size={18} aria-hidden="true" />
    </button>
  );
}

const PREVIEW_HALF_WIDTH = 92;

export function MediaPlayerSeek({
  withTime = false,
  withoutTooltip = false,
  className,
}: {
  withTime?: boolean;
  withoutTooltip?: boolean;
  className?: string;
}) {
  const ctx = useMediaPlayerContext('MediaPlayerSeek');
  const dispatch = useStableMediaDispatch();
  const mediaCurrentTime = useMediaSelector((s) => s.mediaCurrentTime ?? 0);
  const mediaDuration = useMediaSelector((s) => s.mediaDuration ?? 0);
  const mediaBuffered = useMediaSelector((s) => s.mediaBuffered);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);

  const duration = Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : 0;
  const displayTime = dragging && dragRatio !== null ? dragRatio * duration : mediaCurrentTime;
  const playedPercent = duration > 0 ? clamp((displayTime / duration) * 100, 0, 100) : 0;
  const bufferedPercent = bufferedEndPercent(mediaBuffered, duration);

  const ratioFromClientX = useCallback((clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    setTrackWidth(rect.width);
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (ctx.disabled || duration <= 0 || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const ratio = ratioFromClientX(event.clientX);
    setDragging(true);
    setDragRatio(ratio);
    ctx.setScrubbing(true);
    ctx.revealControls();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const ratio = ratioFromClientX(event.clientX);
    setHoverRatio(ratio);
    if (dragging) {
      setDragRatio(ratio);
    }
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const ratio = ratioFromClientX(event.clientX);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    setDragRatio(null);
    ctx.setScrubbing(false);
    if (duration > 0) {
      dispatch({ type: MediaActionTypes.MEDIA_SEEK_REQUEST, detail: ratio * duration });
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ctx.disabled || duration <= 0) return;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = Math.max(0, mediaCurrentTime - 5);
    else if (event.key === 'ArrowRight') next = Math.min(duration, mediaCurrentTime + 5);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = duration;
    if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      dispatch({ type: MediaActionTypes.MEDIA_SEEK_REQUEST, detail: next });
      ctx.revealControls();
    }
  };

  const tooltipRatio = dragging ? dragRatio : hoverRatio;
  const tooltipTime = tooltipRatio !== null ? tooltipRatio * duration : 0;
  const tooltipLeft = tooltipRatio !== null ? clamp(tooltipRatio * 100, 5, 95) : 0;
  const previewLeftStyle = useMemo<CSSProperties>(() => {
    if (tooltipRatio === null) return { left: '0%' };
    if (trackWidth > PREVIEW_HALF_WIDTH * 2) {
      return { left: `${clamp(tooltipRatio * trackWidth, PREVIEW_HALF_WIDTH, trackWidth - PREVIEW_HALF_WIDTH)}px` };
    }
    return { left: `${tooltipLeft}%` };
  }, [tooltipLeft, tooltipRatio, trackWidth]);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el || tooltipRatio === null || duration <= 0 || el.readyState < 1) return;
    if (Math.abs(el.currentTime - tooltipTime) > 0.12) {
      try {
        el.currentTime = tooltipTime;
      } catch {
        // Ignore seek errors before metadata is ready
      }
    }
  }, [duration, tooltipRatio, tooltipTime]);

  const showVideoPreview = !withoutTooltip && tooltipRatio !== null && duration > 0 && !ctx.isAudio && Boolean(ctx.videoSrc);
  const showTextTooltip = !withoutTooltip && tooltipRatio !== null && duration > 0 && !showVideoPreview;

  const slider = (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={ctx.labels.seek}
      aria-valuemin={0}
      aria-valuemax={Math.floor(duration)}
      aria-valuenow={Math.floor(displayTime)}
      aria-valuetext={`${formatTime(displayTime)} / ${formatTime(duration)}`}
      data-slot="media-player-seek"
      data-dragging={dragging ? 'true' : undefined}
      className={cx('seed-media-player-seek', !withTime && className)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onPointerLeave={() => {
        if (!dragging) setHoverRatio(null);
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="seed-media-player-seek-track">
        <div className="seed-media-player-seek-buffer" style={{ width: `${bufferedPercent}%` }} />
        <div className="seed-media-player-seek-progress" style={{ width: `${playedPercent}%` }} />
      </div>
      <div className="seed-media-player-seek-thumb" style={{ left: `${playedPercent}%` }} />
      {showVideoPreview && ctx.videoSrc && (
        <div className="seed-media-player-seek-preview" style={previewLeftStyle}>
          <video
            ref={previewVideoRef}
            src={ctx.videoSrc}
            muted
            playsInline
            preload="metadata"
            aria-hidden="true"
            className="seed-media-player-seek-preview-video"
            onLoadedMetadata={(event) => {
              try {
                event.currentTarget.currentTime = tooltipTime;
              } catch {
                // Ignore initial seek errors
              }
            }}
          />
          <div className="seed-media-player-seek-preview-meta">{formatTime(tooltipTime)}</div>
        </div>
      )}
      {showTextTooltip && (
        <div className="seed-media-player-seek-tooltip" style={{ left: `${tooltipLeft}%` }}>
          {formatTime(tooltipTime)}
        </div>
      )}
    </div>
  );

  if (!withTime) return slider;

  return (
    <div className={cx('seed-media-player-seek-row', className)}>
      <span className="seed-media-player-time">{formatTime(displayTime)}</span>
      {slider}
      <span className="seed-media-player-time seed-media-player-time-muted">{formatTime(duration)}</span>
    </div>
  );
}

export function MediaPlayerTime({
  variant = 'progress',
  className,
}: {
  variant?: 'progress' | 'remaining' | 'duration';
  className?: string;
}) {
  useMediaPlayerContext('MediaPlayerTime');
  const mediaCurrentTime = useMediaSelector((s) => s.mediaCurrentTime ?? 0);
  const mediaDuration = useMediaSelector((s) => s.mediaDuration ?? 0);
  const duration = Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : 0;
  const current = Number.isFinite(mediaCurrentTime) && mediaCurrentTime > 0 ? mediaCurrentTime : 0;

  if (variant === 'remaining') {
    return (
      <span data-slot="media-player-time" className={cx('seed-media-player-time', className)}>
        -{formatTime(Math.max(0, duration - current))}
      </span>
    );
  }
  if (variant === 'duration') {
    return (
      <span data-slot="media-player-time" className={cx('seed-media-player-time', className)}>
        {formatTime(duration)}
      </span>
    );
  }
  return (
    <span data-slot="media-player-time" className={cx('seed-media-player-time', className)}>
      <span>{formatTime(current)}</span>
      <span className="seed-media-player-time-sep">/</span>
      <span className="seed-media-player-time-muted">{formatTime(duration)}</span>
    </span>
  );
}

export function MediaPlayerVolume({
  expandable,
  className,
}: {
  expandable?: boolean;
  className?: string;
}) {
  const ctx = useMediaPlayerContext('MediaPlayerVolume');
  const dispatch = useStableMediaDispatch();
  const mediaVolume = useMediaSelector((s) => s.mediaVolume ?? 1);
  const mediaMuted = useMediaSelector((s) => s.mediaMuted ?? false);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const effectiveVolume = mediaMuted ? 0 : clamp(mediaVolume, 0, 1);
  const percent = effectiveVolume * 100;
  const isExpandable = expandable ?? !ctx.isAudio;

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const rect = railRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const next = clamp((clientX - rect.left) / rect.width, 0, 1);
      dispatch({ type: MediaActionTypes.MEDIA_VOLUME_REQUEST, detail: next });
      if (next > 0 && mediaMuted) {
        dispatch({ type: MediaActionTypes.MEDIA_UNMUTE_REQUEST });
      }
      ctx.revealControls();
    },
    [ctx, dispatch, mediaMuted],
  );

  const Icon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  return (
    <div
      data-slot="media-player-volume"
      data-expandable={String(isExpandable)}
      data-dragging={dragging ? 'true' : undefined}
      className={cx('seed-media-player-volume', className)}
    >
      <button
        type="button"
        className="seed-media-player-btn"
        aria-label={mediaMuted || effectiveVolume === 0 ? ctx.labels.unmute : ctx.labels.mute}
        title={mediaMuted || effectiveVolume === 0 ? ctx.labels.unmute : ctx.labels.mute}
        disabled={ctx.disabled}
        onClick={() => {
          dispatch({
            type: mediaMuted ? MediaActionTypes.MEDIA_UNMUTE_REQUEST : MediaActionTypes.MEDIA_MUTE_REQUEST,
          });
          ctx.revealControls();
        }}
      >
        <Icon size={18} aria-hidden="true" />
      </button>
      <div className="seed-media-player-volume-slider-wrap">
        <div
          ref={railRef}
          role="slider"
          tabIndex={0}
          aria-label={ctx.labels.volume}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
          className="seed-media-player-volume-track"
          onPointerDown={(event) => {
            if (ctx.disabled || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            setDragging(true);
            updateFromClientX(event.clientX);
          }}
          onPointerMove={(event) => {
            if (!dragging) return;
            updateFromClientX(event.clientX);
          }}
          onPointerUp={(event) => {
            if (!dragging) return;
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
            setDragging(false);
          }}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={(event) => {
            if (ctx.disabled) return;
            let next: number | null = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = clamp(effectiveVolume + 0.1, 0, 1);
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = clamp(effectiveVolume - 0.1, 0, 1);
            if (next !== null) {
              event.preventDefault();
              event.stopPropagation();
              dispatch({ type: MediaActionTypes.MEDIA_VOLUME_REQUEST, detail: next });
              if (next > 0 && mediaMuted) dispatch({ type: MediaActionTypes.MEDIA_UNMUTE_REQUEST });
              ctx.revealControls();
            }
          }}
        >
          <div className="seed-media-player-volume-rail">
            <div className="seed-media-player-volume-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="seed-media-player-volume-thumb" style={{ left: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
}

export function MediaPlayerPlaybackSpeed({
  speeds = DEFAULT_SPEEDS,
  className,
}: {
  speeds?: readonly number[];
  className?: string;
}) {
  const ctx = useMediaPlayerContext('MediaPlayerPlaybackSpeed');
  const dispatch = useStableMediaDispatch();
  const mediaPlaybackRate = useMediaSelector((s) => s.mediaPlaybackRate ?? 1);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    ctx.setMenuOpen(open);
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (wrapRef.current && (path.includes(wrapRef.current) || wrapRef.current.contains(event.target as Node))) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [ctx, open]);

  return (
    <div ref={wrapRef} data-slot="media-player-playback-speed" className={cx('seed-media-player-speed-wrap', className)}>
      <button
        type="button"
        className="seed-media-player-btn seed-media-player-speed-trigger"
        data-active={open ? 'true' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ctx.labels.playbackSpeed}
        title={ctx.labels.playbackSpeed}
        disabled={ctx.disabled}
        onClick={() => {
          setOpen((prev) => !prev);
          ctx.revealControls();
        }}
      >
        <span>{mediaPlaybackRate}x</span>
      </button>
      {open && (
        <div role="menu" aria-label={ctx.labels.playbackSpeed} className="seed-media-player-speed-menu">
          {speeds.map((speed) => {
            const selected = Math.abs(mediaPlaybackRate - speed) < 0.01;
            return (
              <button
                key={speed}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-selected={selected ? 'true' : undefined}
                className="seed-media-player-speed-option"
                onClick={() => {
                  dispatch({ type: MediaActionTypes.MEDIA_PLAYBACK_RATE_REQUEST, detail: speed });
                  setOpen(false);
                  ctx.revealControls();
                }}
              >
                <span>{speed}x</span>
                {selected && <Check size={13} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MediaPlayerLoop({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerLoop');
  const dispatch = useStableMediaDispatch();
  const mediaLoop = useMediaSelector((s) => s.mediaLoop ?? false);
  return (
    <button
      type="button"
      data-slot="media-player-loop"
      data-active={mediaLoop ? 'true' : undefined}
      aria-pressed={mediaLoop}
      aria-label={ctx.labels.loop}
      title={ctx.labels.loop}
      className={cx('seed-media-player-btn', className)}
      disabled={ctx.disabled}
      onClick={() => {
        dispatch({ type: MediaActionTypes.MEDIA_LOOP_REQUEST, detail: !mediaLoop });
        ctx.revealControls();
      }}
    >
      <Repeat size={15} aria-hidden="true" />
    </button>
  );
}

export function MediaPlayerPiP({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerPiP');
  const dispatch = useStableMediaDispatch();
  const mediaIsPip = useMediaSelector((s) => s.mediaIsPip ?? false);
  if (typeof document === 'undefined' || !document.pictureInPictureEnabled || ctx.isAudio) return null;
  return (
    <button
      type="button"
      data-slot="media-player-pip"
      data-active={mediaIsPip ? 'true' : undefined}
      aria-pressed={mediaIsPip}
      aria-label={ctx.labels.pip}
      title={ctx.labels.pip}
      className={cx('seed-media-player-btn', className)}
      disabled={ctx.disabled}
      onClick={() => {
        dispatch({
          type: mediaIsPip ? MediaActionTypes.MEDIA_EXIT_PIP_REQUEST : MediaActionTypes.MEDIA_ENTER_PIP_REQUEST,
        });
        ctx.revealControls();
      }}
    >
      <PictureInPicture2 size={18} aria-hidden="true" />
    </button>
  );
}

export function MediaPlayerFullscreen({ className }: { className?: string }) {
  const ctx = useMediaPlayerContext('MediaPlayerFullscreen');
  if (ctx.isAudio) return null;
  const label = ctx.isFullscreen ? ctx.labels.exitFullscreen : ctx.labels.enterFullscreen;
  return (
    <button
      type="button"
      data-slot="media-player-fullscreen"
      aria-label={label}
      title={label}
      className={cx('seed-media-player-btn', className)}
      disabled={ctx.disabled}
      onClick={() => {
        ctx.toggleFullscreen();
        ctx.revealControls();
      }}
    >
      {ctx.isFullscreen ? (
        <Minimize2 size={17} aria-hidden="true" />
      ) : (
        <Maximize2 size={17} aria-hidden="true" />
      )}
    </button>
  );
}
