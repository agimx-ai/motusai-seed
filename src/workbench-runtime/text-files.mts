import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

export const BINARY_FILE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.tif',
  '.tiff',
  '.pdf',
  '.xlsx',
  '.xls',
  '.xlsm',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.7z',
  '.rar',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.wav',
  '.flac',
  '.ogg',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.parquet',
]);

const BINARY_SNIFF_BYTES = 8192;

/**
 * Checks whether a buffer looks like binary data by scanning its leading bytes for NUL characters.
 */
export function isLikelyBinaryBuffer(buf: Buffer): boolean {
  return buf.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

/**
 * Recursively collects UTF-8 text files in a workbench directory while skipping hidden directories,
 * build/dependency folders, SQLite files, and binary assets/artifacts.
 */
export async function readTextFiles(dir: string, base = dir): Promise<Record<string, string>> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: Record<string, string> = {};
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    if (/\.sqlite(?:-wal|-shm)?$/i.test(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(out, await readTextFiles(full, base));
    } else if (entry.isFile()) {
      if (BINARY_FILE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      const buf = await readFile(full);
      if (isLikelyBinaryBuffer(buf)) continue;
      out[relative(base, full).replace(/\\/g, '/')] = buf.toString('utf8');
    }
  }
  return out;
}
