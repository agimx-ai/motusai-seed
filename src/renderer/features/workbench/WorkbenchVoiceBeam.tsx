import { Component, type ReactNode, type RefObject } from 'react';
import { VoiceBeam, type VoiceBeamMotion } from 'voice-glow';

type WorkbenchVoiceBeamProps = {
  active: boolean;
  processing: boolean;
  levelRef: RefObject<number>;
  theme: 'light' | 'dark';
  reducedMotion: boolean;
  type?: 'default' | 'pill';
  roundedClassName?: string;
  className?: string;
  children: ReactNode;
};

type BeamBoundaryState = { failed: boolean };

class VoiceBeamErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  BeamBoundaryState
> {
  state: BeamBoundaryState = { failed: false };

  static getDerivedStateFromError(): BeamBoundaryState {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function canRenderVoiceBeam(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  return typeof window.requestAnimationFrame === 'function';
}

function processingMotion(): VoiceBeamMotion {
  const phase = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    gather: 1,
    offset: Math.sin(phase * 0.0032) * 0.78,
    stretch: 0.34,
    heldLevel: 0.76,
    cornerFollow: 0.55,
  };
}

export function WorkbenchVoiceBeam({
  active,
  processing,
  levelRef,
  theme,
  reducedMotion,
  type = 'default',
  roundedClassName = 'rounded-2xl',
  className,
  children,
}: WorkbenchVoiceBeamProps) {
  const enabled = active || processing;

  if (reducedMotion || !canRenderVoiceBeam()) {
    return (
      <div
        className={`relative ${roundedClassName} transition-shadow ${
          enabled
            ? 'ring-2 ring-[#007aff]/45 shadow-[0_8px_32px_-8px_rgba(0,122,255,0.35)] dark:ring-[#0a84ff]/50'
            : ''
        } ${className || ''}`}
      >
        {children}
      </div>
    );
  }

  return (
    <VoiceBeamErrorBoundary
      fallback={
        <div
          className={`relative ${roundedClassName} ${
            enabled ? 'ring-2 ring-[#007aff]/45' : ''
          } ${className || ''}`}
        >
          {children}
        </div>
      }
    >
      <VoiceBeam
        type={type}
        active={enabled}
        level={() => levelRef.current ?? 0}
        motion={processing ? processingMotion : null}
        theme={theme}
        colorVariant="colorful"
        strength={enabled ? (theme === 'dark' ? 0.95 : 0.85) : 0}
        idle={processing ? 0.45 : 0.28}
        sensitivity={2.6}
        className={className}
      >
        {children}
      </VoiceBeam>
    </VoiceBeamErrorBoundary>
  );
}
