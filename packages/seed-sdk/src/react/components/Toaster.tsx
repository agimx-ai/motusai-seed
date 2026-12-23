import { useEffect, useRef, type CSSProperties } from 'react';
import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps as SonnerToasterProps } from 'sonner';
import './Toaster.css';
import { observeToastLayout } from './toast-layout';

type SonnerVariables = CSSProperties & Record<`--${string}`, string>;
export type ToasterProps = SonnerToasterProps & { contentInsetLeft?: number };

const sonnerStyle: SonnerVariables = {
  '--normal-bg': 'transparent',
  '--normal-text': 'var(--popover-foreground, var(--foreground))',
  '--normal-border': 'transparent',
};

const iconProps = { size: 15, strokeWidth: 2, 'aria-hidden': true as const };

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
      gap={8}
      offset={{ top: 6 }}
      visibleToasts={4}
      closeButton
      icons={{
        success: <CircleCheck {...iconProps} />,
        info: <Info {...iconProps} />,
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
          minHeight: '32px',
          padding: '5px 10px 5px 13px',
          borderRadius: '9999px',
          translate: '-50% 0',
          ...toastOptions?.style,
        },
        classNames: {
          toast: 'seed-toast font-sans',
          icon: 'seed-toast-icon',
          content: 'seed-toast-content max-h-[160px] overflow-y-auto overscroll-contain text-left',
          title: 'text-[13px] font-medium leading-[1.35]',
          description: 'text-[12px] leading-[1.45] text-muted-foreground',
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
