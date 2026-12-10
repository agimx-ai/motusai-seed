import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sdkRuntimeScript = join(root, 'packages', 'seed-sdk', 'scripts', 'build-workbench-runtime.mjs');
const sourceDir = join(root, 'packages', 'seed-sdk', 'dist', 'workbench-sandbox');
const outDir = join(root, 'dist', 'workbench-sandbox');

async function main() {
  if (!existsSync(join(sourceDir, 'runtime-manifest.json'))) {
    execFileSync(process.execPath, [sdkRuntimeScript], {
      cwd: join(root, 'packages', 'seed-sdk'),
      stdio: 'inherit',
    });
  }
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(sourceDir, outDir, { recursive: true });
  console.log(`Synced workbench sandbox shared runtime from ${sourceDir} to ${outDir}`);
}

void main();
