import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, resolve } from 'node:path';
import { extractFile } from '@electron/asar';

const resources = resolve(process.argv[2] || '');
assert.ok(process.argv[2], 'Pass the packaged application resources directory.');
const archive = join(resources, 'app.asar');
const readArchiveFile = (file) => extractFile(archive, normalize(file));
const sandboxDocument = readArchiveFile('dist/electron/shared/workbench-sandbox-document.js').toString('utf8');
const runtimeFiles = new Set([
  'base.css',
  'base-utilities.json',
  ...Array.from(sandboxDocument.matchAll(/seed-workbench:\/\/sandbox\/runtime\/([a-z0-9-]+\.js)/g), (match) => match[1]),
]);
assert.ok(runtimeFiles.size > 2, 'No workbench browser dependencies found in the packaged import map.');
for (const file of runtimeFiles) {
  const path = join(resources, 'dist', 'workbench-sandbox', file);
  assert.ok((await stat(path)).size > 0, `Missing or empty workbench runtime asset: ${path}`);
}
assert.ok(Array.isArray(JSON.parse(await readFile(join(resources, 'dist/workbench-sandbox/base-utilities.json'), 'utf8'))));
const compiler = join(
  resources,
  'app.asar.unpacked/node_modules/@esbuild',
  `${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild',
);
assert.ok((await stat(compiler)).size > 0, `Missing or empty packaged compiler: ${compiler}`);
for (const file of [
  'dist/electron/workbench-runtime/worker.mjs',
  'dist/electron/agent-runtime/worker.mjs',
  'node_modules/@motus-ai/seed-sdk/dist/workbench/tools.mjs',
]) {
  assert.ok(readArchiveFile(file).length > 0, `Missing or empty packaged worker dependency: ${file}`);
}
console.log(`Verified ${runtimeFiles.size} workbench browser assets and packaged runtime workers.`);
