import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { createPackage } from '@electron/asar';
import { test } from 'vitest';

test('verifies runtime assets referenced by the shared sandbox document', async () => {
  const root = await mkdtemp(join(tmpdir(), 'seed-package-check-'));
  const resources = join(root, 'resources');
  const archive = join(root, 'archive');
  const put = async (path, content = 'fixture') => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  };
  try {
    const document = await readFile(new URL('../src/shared/workbench-sandbox-document.ts', import.meta.url), 'utf8');
    await put(join(archive, 'dist/electron/shared/workbench-sandbox-document.js'), document);
    for (const file of [
      'dist/electron/workbench-runtime/worker.mjs',
      'dist/electron/agent-runtime/worker.mjs',
      'node_modules/@motus-ai/seed-sdk/dist/workbench/tools.mjs',
    ]) await put(join(archive, file));
    await mkdir(resources, { recursive: true });
    await createPackage(archive, join(resources, 'app.asar'));
    const runtime = join(resources, 'dist/workbench-sandbox');
    const references = [...document.matchAll(/seed-workbench:\/\/sandbox\/runtime\/([a-z0-9-]+\.js)/g)].map((match) => match[1]);
    assert.ok(references.length > 0);
    for (const file of references) await put(join(runtime, file));
    await put(join(runtime, 'base.css'));
    await put(join(runtime, 'base-utilities.json'), '[]');
    await put(join(resources, 'app.asar.unpacked/node_modules/@esbuild', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'));
    const verify = () => promisify(execFile)(process.execPath, [new URL('./verify-packaged-workbench.mjs', import.meta.url).pathname, resources]);
    assert.match((await verify()).stdout, /Verified .* workbench browser assets/);
    await rm(join(runtime, references[0]));
    await assert.rejects(verify(), /ENOENT|Missing or empty workbench runtime asset/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
