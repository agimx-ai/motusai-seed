import { useEffect, useRef, useState } from 'react';

export type ImageViewerProps = {
  data: ArrayBuffer | Uint8Array;
  mimeType: string;
  filename: string;
  zoom: number;
  rotation: number;
  fitMode: 'fit' | 'actual';
  onZoomChange?: (zoom: number) => void;
};

export function ImageViewer({
  data,
  mimeType,
  filename,
  zoom,
  rotation,
  fitMode,
  onZoomChange,
}: ImageViewerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);

  useEffect(() => {
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : data;
    const blob = new Blob([bytes], { type: mimeType || 'image/png' });
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    setOffset({ x: 0, y: 0 });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [data, mimeType]);

  useEffect(() => {
    if (fitMode === 'fit') {
      setOffset({ x: 0, y: 0 });
    }
  }, [fitMode, rotation]);

  const canDrag = fitMode === 'actual' || zoom > 1.05;

  return (
    <div
      data-slot="image-preview"
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-muted/45 select-none dark:bg-muted/20"
      style={{
        backgroundImage:
          'radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--foreground) 8%, transparent) 1px, transparent 0)',
        backgroundSize: '18px 18px',
        cursor: canDrag ? 'grab' : 'default',
      }}
      onWheel={(e) => {
        if (!onZoomChange) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        onZoomChange(Math.max(0.25, Math.min(4, Number((zoom + delta).toFixed(2)))));
      }}
      onPointerDown={(e) => {
        if (!canDrag) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          originX: offset.x,
          originY: offset.y,
        };
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        setOffset({
          x: dragRef.current.originX + (e.clientX - dragRef.current.startX),
          y: dragRef.current.originY + (e.clientY - dragRef.current.startY),
        });
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    >
      {objectUrl && (
        <img
          src={objectUrl}
          alt={filename}
          draggable={false}
          className={
            fitMode === 'fit'
              ? 'max-h-[calc(100%-32px)] max-w-[calc(100%-32px)] rounded-sm object-contain shadow-sm transition-transform duration-150'
              : 'max-w-none rounded-sm shadow-sm transition-transform duration-75'
          }
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${fitMode === 'fit' ? 1 : zoom}) rotate(${rotation}deg)`,
          }}
        />
      )}
    </div>
  );
}
