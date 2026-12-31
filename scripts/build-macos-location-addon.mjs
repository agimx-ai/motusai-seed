import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, '..');
const sourcePath = join(projectRoot, 'native', 'macos', 'location-addon.mm');
const outputPath = join(projectRoot, 'dist', 'native', 'macos', 'seed-location.node');
const stampPath = join(projectRoot, 'dist', 'native', 'macos', 'seed-location.sha256');

function resolveNodeIncludeDir() {
  const candidates = [
    process.env.SEED_NODE_INCLUDE_DIR?.trim(),
    resolve(dirname(process.execPath), '..', 'include', 'node'),
    '/opt/homebrew/include/node',
    '/usr/local/include/node',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (existsSync(join(dir, 'node_api.h'))) {
      return dir;
    }
  }
  throw new Error(
    `Cannot locate node_api.h for macOS CoreLocation addon. Checked: ${candidates.join(', ')}`,
  );
}

export function buildMacosLocationAddon(options = {}) {
  const force = options.force === true || process.argv.includes('--force');
  if (process.platform !== 'darwin') {
    return { skipped: true, reason: 'non-darwin' };
  }
  if (!existsSync(sourcePath)) {
    throw new Error(`Missing macOS CoreLocation addon source: ${sourcePath}`);
  }

  const nodeIncludeDir = resolveNodeIncludeDir();
  const clangVersion = execFileSync('clang++', ['--version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

  const fingerprint = createHash('sha256')
    .update('seed-macos-location-addon-v1')
    .update(process.arch)
    .update(clangVersion)
    .update(readFileSync(sourcePath))
    .digest('hex');

  if (!force && existsSync(outputPath) && existsSync(stampPath)) {
    const existing = readFileSync(stampPath, 'utf8').trim();
    if (existing === fingerprint) {
      return { skipped: true, reason: 'up-to-date', outputPath };
    }
  }

  mkdirSync(dirname(outputPath), { recursive: true });

  execFileSync(
    'clang++',
    [
      '-std=c++17',
      '-fobjc-arc',
      '-O2',
      '-Wall',
      '-Wextra',
      '-shared',
      '-undefined',
      'dynamic_lookup',
      '-mmacosx-version-min=12.0',
      `-I${nodeIncludeDir}`,
      '-framework',
      'Foundation',
      '-framework',
      'CoreLocation',
      sourcePath,
      '-o',
      outputPath,
    ],
    {
      cwd: projectRoot,
      stdio: 'inherit',
    },
  );

  writeFileSync(stampPath, `${fingerprint}\n`, 'utf8');
  return { skipped: false, outputPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildMacosLocationAddon();
}
