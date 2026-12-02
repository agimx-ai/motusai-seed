import { describe, expect, it } from 'vitest';
import {
  OS_FILE_PERMISSION_ERROR_CODE,
  classifyMacOsPermissionScope,
  detectOsFilePermissionError,
  formatOsFilePermissionError,
  isOsPermissionErrno,
  macOsPrivacySettingsUrl,
} from './os-file-permission';

describe('os-file-permission helpers', () => {
  it('identifies EPERM and EACCES errnos and ignores unrelated errors', () => {
    expect(isOsPermissionErrno(Object.assign(new Error('operation not permitted'), { code: 'EPERM' }))).toBe(true);
    expect(isOsPermissionErrno(Object.assign(new Error('permission denied'), { code: 'EACCES' }))).toBe(true);
    expect(isOsPermissionErrno(Object.assign(new Error('missing'), { code: 'ENOENT' }))).toBe(false);
    expect(isOsPermissionErrno(null)).toBe(false);
  });

  it('classifies macOS TCC protected folders and Full Disk Access paths', () => {
    expect(classifyMacOsPermissionScope('/Users/alice/Desktop/report.xlsx')).toEqual({
      scope: 'files_and_folders',
      folderKind: 'desktop',
    });
    expect(classifyMacOsPermissionScope('/Users/alice/Documents/plan.docx')).toEqual({
      scope: 'files_and_folders',
      folderKind: 'documents',
    });
    expect(classifyMacOsPermissionScope('/Users/alice/Downloads/export.csv')).toEqual({
      scope: 'files_and_folders',
      folderKind: 'downloads',
    });
    expect(classifyMacOsPermissionScope('/Users/alice/Library/Mobile Documents/com~apple~CloudDocs/a.txt')).toEqual({
      scope: 'files_and_folders',
      folderKind: 'icloud',
    });
    expect(classifyMacOsPermissionScope('/Volumes/USB_DISK/orders.xlsx')).toEqual({
      scope: 'files_and_folders',
      folderKind: 'removable',
    });
    expect(classifyMacOsPermissionScope('/Users/alice/Library/Mail/V10')).toEqual({
      scope: 'full_disk_access',
      folderKind: 'protected',
    });
    expect(classifyMacOsPermissionScope('/Library/Application Support/secret')).toEqual({
      scope: 'full_disk_access',
      folderKind: 'protected',
    });
  });

  it('maps permission scopes to macOS Privacy Settings URLs', () => {
    expect(macOsPrivacySettingsUrl('files_and_folders')).toBe(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    );
    expect(macOsPrivacySettingsUrl('full_disk_access')).toBe(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
    );
  });

  it('formats structured messages and detects both tagged and raw EPERM errors', () => {
    const formatted = formatOsFilePermissionError('/Users/alice/Desktop/sales.xlsx', { platform: 'darwin' });
    expect(formatted.code).toBe(OS_FILE_PERMISSION_ERROR_CODE);
    expect(formatted.scope).toBe('files_and_folders');
    expect(formatted.folderKind).toBe('desktop');
    expect(formatted.message).toContain('[os_file_permission_denied:files_and_folders:desktop]');
    expect(formatted.message).toContain('请勿重复重试同一路径');

    expect(detectOsFilePermissionError(formatted.message)).toEqual({
      scope: 'files_and_folders',
      folderKind: 'desktop',
    });
    expect(
      detectOsFilePermissionError("EPERM: operation not permitted, scandir '/Users/alice/Documents/Q4'"),
    ).toEqual({
      scope: 'files_and_folders',
      folderKind: 'documents',
    });
    expect(detectOsFilePermissionError('ENOENT: no such file or directory')).toBeNull();
  });
});
