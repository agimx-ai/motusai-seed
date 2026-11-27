import { FileText, X } from 'lucide-react';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Button } from '../primitives/button';
import { Tooltip } from '../primitives/tooltip';

type FileInputControlProps = {
  value: string | string[];
  multiple?: boolean;
  accept?: string[];
  maxFiles?: number;
  disabled?: boolean;
  label: string;
  chooseLabel: string;
  dropLabel: string;
  clearLabel: string;
  singleFileError: string;
  tooManyFilesError?: string;
  localFileError: string;
  fileTypeError: string;
  getPathForFile(file: File): string;
  onChange(value: string | string[]): void;
  chooseRef?: MutableRefObject<(() => void) | null>;
};

export function selectLocalFiles(
  files: FileList | null,
  value: string | string[],
  options: Pick<
    FileInputControlProps,
    | 'multiple'
    | 'accept'
    | 'maxFiles'
    | 'singleFileError'
    | 'tooManyFilesError'
    | 'localFileError'
    | 'fileTypeError'
    | 'getPathForFile'
  >,
): { value?: string | string[]; error?: string } {
  if (!files?.length) return {};
  if (!options.multiple && files.length !== 1) return { error: options.singleFileError };
  try {
    const paths = Array.from(files, options.getPathForFile);
    if (paths.some((path) => !path)) return { error: options.localFileError };
    if (
      options.accept?.length &&
      paths.some((path) => !options.accept!.some((extension) => path.toLowerCase().endsWith(extension.toLowerCase())))
    )
      return { error: options.fileTypeError };
    const next = options.multiple ? [...new Set([...(Array.isArray(value) ? value : []), ...paths])] : paths[0]!;
    if (Array.isArray(next) && next.length > (options.maxFiles ?? 32))
      return { error: options.tooManyFilesError || options.singleFileError };
    return { value: next };
  } catch {
    return { error: options.localFileError };
  }
}

/** The original file field's layout; selection and persistence remain caller-owned. */
export function FileInputControl(props: FileInputControlProps) {
  const {
    value,
    multiple = false,
    accept,
    disabled,
    label,
    chooseLabel,
    dropLabel,
    clearLabel,
    onChange,
    chooseRef,
  } = props;
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!chooseRef) return;
    chooseRef.current = () => input.current?.click();
    return () => {
      chooseRef.current = null;
    };
  }, [chooseRef]);
  const choose = (files: FileList | null) => {
    if (disabled) return;
    const selected = selectLocalFiles(files, value, { ...props, multiple });
    if (selected.error) setError(selected.error);
    else if (selected.value !== undefined) {
      setError('');
      onChange(selected.value);
    }
  };
  const paths = Array.isArray(value) ? value : value ? [value] : [];
  const fileInput = (
    <input
      ref={input}
      className="hidden"
      type="file"
      multiple={multiple}
      accept={accept?.join(',')}
      aria-label={label}
      disabled={disabled}
      tabIndex={-1}
      onChange={(event) => {
        choose(event.target.files);
        event.target.value = '';
      }}
    />
  );
  if (chooseRef && !paths.length)
    return (
      <>
        {fileInput}
        {error && (
          <p role="alert" className="mb-0 mt-1 text-[12px] text-danger">
            {error}
          </p>
        )}
      </>
    );
  return (
    <div
      className={`min-w-0 ${dragging && !chooseRef ? 'rounded-[var(--radius-control)] ring-2 ring-info-border' : ''}`}
      onDragOver={(event) => {
        if (!disabled && event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        choose(event.dataTransfer.files);
      }}
    >
      {fileInput}
      {!paths.length ? (
        <div
          className={`flex min-h-10 items-center gap-2 rounded-[var(--radius-control)] ${dragging ? 'bg-info-soft' : ''}`}
        >
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
            {chooseLabel}
          </Button>
          <span className="min-w-0 truncate text-[12px] text-muted-foreground">{dropLabel}</span>
        </div>
      ) : (
        <div className="space-y-1">
          {paths.map((path) => (
            <div
              className="flex min-h-10 min-w-0 items-center gap-2 rounded-[var(--radius-control)] border border-border bg-card px-2.5 py-1"
              key={path}
            >
              <FileText size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <Tooltip content={<span className="break-all">{path}</span>}>
                  <span className="block truncate text-[13px] text-foreground">
                    {path.split(/[\\/]/).at(-1) || path}
                  </span>
                </Tooltip>
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${clearLabel}: ${path.split(/[\\/]/).at(-1) || path}`}
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={disabled}
                onClick={() => {
                  setError('');
                  onChange(multiple ? paths.filter((item) => item !== path) : '');
                }}
              >
                <X size={14} />
              </Button>
            </div>
          ))}
          {!chooseRef && (
            <Button variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
              {chooseLabel}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mb-0 mt-1 text-[12px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
