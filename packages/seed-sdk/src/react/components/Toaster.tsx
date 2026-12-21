import { useEffect, useRef, type CSSProperties } from 'react';
import { CircleCheck, CircleHelp, CircleX, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps as SonnerToasterProps } from 'sonner';
import './Toaster.css';
import { observeToastLayout } from './toast-layout';

type SonnerVariables = CSSProperties & Record<`--${string}`, string>;
export type ToasterProps = SonnerToasterProps & { contentInsetLeft?: number };

const sonnerStyle: SonnerVariables = {
  '--normal-bg': 'var(--card)',
  '--normal-text': 'var(--foreground)',
  '--normal-border': 'var(--border)',
  '--success-bg': 'var(--card)',
  '--success-text': 'var(--seed-success)',
  '--success-border': 'color-mix(in srgb, var(--seed-success) 46%, transparent)',
  '--info-bg': 'var(--seed-control-soft)',
  '--info-text': 'var(--seed-control)',
  '--info-border': 'color-mix(in srgb, var(--seed-control) 46%, transparent)',
  '--warning-bg': 'var(--seed-warning-soft)',
  '--warning-text': 'var(--seed-warning)',
  '--warning-border': 'color-mix(in srgb, var(--seed-warning) 46%, transparent)',
  '--error-bg': 'var(--seed-toast-error-bg)',
  '--error-text': 'var(--seed-toast-error-text)',
  '--error-border': 'var(--seed-toast-error-border)',
};

const iconProps = { size: 14, strokeWidth: 2.1, 'aria-hidden': true as const };

export function Toaster({
  theme = 'system',
  contentInsetLeft = 0,
  style,
  toastOptions,
  ...props
}: ToasterProps) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (root.current && typeof ResizeObserver !== 'undefined') return observeToastLayout(root.current);
  }, []);
  const mergedStyle: SonnerVariables = {
    ...sonnerStyle,
    '--seed-toast-inset-left': `${contentInsetLeft}px`,
    ...(style as SonnerVariables | undefined),
  };
  return (
    <Sonner
      ref={root}
      theme={theme}
      position="top-center"
      richColors
      gap={8}
      offset={{ top: 18 }}
      visibleToasts={4}
      closeButton
      icons={{
        success: <CircleCheck {...iconProps} />,
        info: <CircleHelp {...iconProps} />,
        warning: <TriangleAlert {...iconProps} />,
        error: <CircleX {...iconProps} />,
        loading: <LoaderCircle {...iconProps} className="animate-spin" />,
      }}
      toastOptions={{
        duration: 4_000,
        ...toastOptions,
        style: {
          left: 'calc(50% + var(--seed-toast-inset-left, 0px) / 2)',
          width: 'max-content',
          maxWidth: 'min(520px, calc(100vw - var(--seed-toast-inset-left, 0px) - 36px))',
          minHeight: '40px',
          padding: '6px 13px 6px 16px',
          borderRadius: '12px',
          boxShadow: 'none',
          translate: '-50% 0',
          ...toastOptions?.style,
        },
        classNames: {
          toast: 'seed-toast font-sans',
          icon: 'seed-toast-icon',
          content: 'seed-toast-content max-h-[160px] overflow-y-auto overscroll-contain text-left',
          title: 'text-[14px]',
          description: 'text-[12px] opacity-80',
          actionButton: 'seed-toast-action',
          cancelButton: 'seed-toast-cancel',
          closeButton: 'seed-toast-close',
          ...toastOptions?.classNames,
        },
      }}
      style={mergedStyle}
      {...props}
    />
  );
}
