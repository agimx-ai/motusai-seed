export const OS_FILE_PERMISSION_ERROR_CODE = 'os_file_permission_denied' as const;

export type OsFilePermissionScope = 'files_and_folders' | 'full_disk_access';

export type OsFilePermissionFolderKind =
  | 'desktop'
  | 'documents'
  | 'downloads'
  | 'icloud'
  | 'removable'
  | 'protected';

export type DetectedOsFilePermissionError = {
  scope: OsFilePermissionScope;
  folderKind?: OsFilePermissionFolderKind;
};

const FOLDER_LABEL_ZH: Record<OsFilePermissionFolderKind, string> = {
  desktop: '桌面',
  documents: '文稿',
  downloads: '下载',
  icloud: 'iCloud 云盘',
  removable: '外置存储',
  protected: '受保护系统目录',
};

const STRUCTURED_PREFIX_RE =
  /\[os_file_permission_denied:(files_and_folders|full_disk_access)(?::(desktop|documents|downloads|icloud|removable|protected))?\]/;

const RAW_PERMISSION_RE = /\b(?:EPERM|EACCES)\b|operation not permitted|permission denied/i;

/**
 * Checks whether an unknown thrown error corresponds to an OS-level permission errno (`EPERM` / `EACCES`).
 */
export function isOsPermissionErrno(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'EPERM' || code === 'EACCES';
}

function normalizePosixPath(targetPath: string): string {
  return targetPath.trim().replaceAll('\\', '/');
}

/**
 * Classifies a local filesystem path on macOS into either standard "Files and Folders" TCC access
 * (Desktop, Documents, Downloads, iCloud Drive, Removable Volumes) or "Full Disk Access".
 */
export function classifyMacOsPermissionScope(targetPath?: string): DetectedOsFilePermissionError {
  if (!targetPath) return { scope: 'files_and_folders' };
  const normalized = normalizePosixPath(targetPath);

  if (/^\/Users\/[^/]+\/Desktop(?:\/|$)/i.test(normalized)) {
    return { scope: 'files_and_folders', folderKind: 'desktop' };
  }
  if (/^\/Users\/[^/]+\/Documents(?:\/|$)/i.test(normalized)) {
    return { scope: 'files_and_folders', folderKind: 'documents' };
  }
  if (/^\/Users\/[^/]+\/Downloads(?:\/|$)/i.test(normalized)) {
    return { scope: 'files_and_folders', folderKind: 'downloads' };
  }
  if (/^\/Users\/[^/]+\/Library\/Mobile Documents(?:\/|$)/i.test(normalized)) {
    return { scope: 'files_and_folders', folderKind: 'icloud' };
  }
  if (/^\/Volumes\/[^/]+(?:\/|$)/i.test(normalized)) {
    return { scope: 'files_and_folders', folderKind: 'removable' };
  }
  if (
    /^\/Users\/[^/]+\/Library(?:\/|$)/i.test(normalized) ||
    /^\/(?:Library|System|private|Applications)(?:\/|$)/i.test(normalized)
  ) {
    return { scope: 'full_disk_access', folderKind: 'protected' };
  }
  return { scope: 'files_and_folders' };
}

/**
 * Returns the macOS System Settings deep-link URL for the requested privacy permission pane.
 */
export function macOsPrivacySettingsUrl(scope: OsFilePermissionScope): string {
  return scope === 'full_disk_access'
    ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'
    : 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders';
}

/**
 * Formats an OS file permission denial into a structured error message carrying a machine-parseable
 * marker (`[os_file_permission_denied:<scope>[:<folderKind>]]`) alongside clear instructions for both
 * the AI model (stop retrying the same path) and the end user.
 */
export function formatOsFilePermissionError(
  targetPath?: string,
  options?: { platform?: NodeJS.Platform; appName?: string },
): {
  code: typeof OS_FILE_PERMISSION_ERROR_CODE;
  scope: OsFilePermissionScope;
  folderKind?: OsFilePermissionFolderKind;
  message: string;
} {
  const platform = options?.platform ?? process.platform;
  const appName = options?.appName?.trim() || 'MotusAI Seed';

  if (platform === 'darwin') {
    const classified = classifyMacOsPermissionScope(targetPath);
    const tag = classified.folderKind
      ? `[${OS_FILE_PERMISSION_ERROR_CODE}:${classified.scope}:${classified.folderKind}]`
      : `[${OS_FILE_PERMISSION_ERROR_CODE}:${classified.scope}]`;
    const folderLabel = classified.folderKind ? FOLDER_LABEL_ZH[classified.folderKind] : '本地文件夹';
    const settingsPane =
      classified.scope === 'full_disk_access'
        ? '系统设置 → 隐私与安全性 → 完全磁盘访问权限'
        : '系统设置 → 隐私与安全性 → 文件与文件夹';
    const pathNote = targetPath?.trim() ? `（${targetPath.trim()}）` : '';

    return {
      code: OS_FILE_PERMISSION_ERROR_CODE,
      scope: classified.scope,
      ...(classified.folderKind ? { folderKind: classified.folderKind } : {}),
      message: `${tag} macOS 拒绝访问${folderLabel}${pathNote}。请勿重复重试同一路径，请引导用户在「${settingsPane}」中为「${appName}」开启权限后再重试。`,
    };
  }

  return {
    code: OS_FILE_PERMISSION_ERROR_CODE,
    scope: 'files_and_folders',
    message: `[${OS_FILE_PERMISSION_ERROR_CODE}:files_and_folders] 系统拒绝访问该本地文件${targetPath?.trim() ? `（${targetPath.trim()}）` : ''}。请勿重复重试同一路径，请检查文件权限或关闭正在占用该文件的程序后再试。`,
  };
}

/**
 * Extracts structured or fallback OS permission metadata from a tool error string.
 */
export function detectOsFilePermissionError(errorText?: string | null): DetectedOsFilePermissionError | null {
  if (!errorText || typeof errorText !== 'string') return null;

  const structured = STRUCTURED_PREFIX_RE.exec(errorText);
  if (structured) {
    const scope = structured[1] as OsFilePermissionScope;
    const folderKind = structured[2] as OsFilePermissionFolderKind | undefined;
    return folderKind ? { scope, folderKind } : { scope };
  }

  if (!RAW_PERMISSION_RE.test(errorText)) {
    return null;
  }

  const quotedPath = /['"`](\/[^'"`\n]+)['"`]/.exec(errorText)?.[1];
  const barePath = quotedPath ?? /(\/(?:Users|Volumes|Library|System|private|Applications)\/[^\s,)'"`]+)/.exec(errorText)?.[1];
  return classifyMacOsPermissionScope(barePath);
}
