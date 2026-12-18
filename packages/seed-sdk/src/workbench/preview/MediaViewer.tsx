import { useEffect, useState } from 'react';
import { FileAudio2, FileVideo2 } from 'lucide-react';
import { formatFileSize } from './detect.js';

export type MediaViewerProps = {
  kind: 'audio' | 'video';
  data: ArrayBuffer | Uint8Array;
  mimeType: string;
  filename: string;
  size: number;
  allowDownload?: boolean;
};

export function MediaViewer({ kind, data, mimeType, filename, size, allowDownload = true }: MediaViewerProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : data;
    const blob = new Blob([bytes], { type: mimeType || (kind === 'audio' ? 'audio/mpeg' : 'video/mp4') });
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [data, mimeType, kind]);

  return (
    <div
      data-slot="media-preview"
      className="flex h-full w-full items-center justify-center bg-muted/45 p-6 dark:bg-muted/20"
      onContextMenu={allowDownload ? undefined : (e) => e.preventDefault()}
    >
      {kind === 'video' ? (
        <div className="flex max-h-full max-w-4xl items-center justify-center overflow-hidden rounded-xl border border-border bg-black shadow-lg">
          {objectUrl && (
            <video
              src={objectUrl}
              controls
              controlsList={allowDownload ? undefined : 'nodownload'}
              className="max-h-[calc(90vh-140px)] max-w-full"
            />
          )}
        </div>
      ) : (
        <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <FileAudio2 className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">{filename}</div>
              <div className="text-xs text-muted-foreground">
                {formatFileSize(size)} · {mimeType || 'audio'}
              </div>
            </div>
          </div>
          {objectUrl ? (
            <audio
              src={objectUrl}
              controls
              controlsList={allowDownload ? undefined : 'nodownload'}
              className="w-full"
            />
          ) : (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <FileVideo2 className="h-4 w-4" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
