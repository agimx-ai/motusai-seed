import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const registryPath = resolve(rootDir, 'src/shared/feature-flags-registry.json');
const outputPath = resolve(rootDir, process.argv[2] ?? 'release/feature-flags.json');

const keyPattern = /^[a-z][a-z0-9_.-]{1,63}$/;
const raw = JSON.parse(readFileSync(registryPath, 'utf8'));

if (!raw || raw.schema_version !== 1 || !Array.isArray(raw.flags)) {
  throw new Error('Invalid feature-flags-registry.json: expected { schema_version: 1, flags: [...] }');
}

const seen = new Set();
const flags = raw.flags.map((entry, index) => {
  if (!entry || typeof entry !== 'object') {
    throw new Error(`Invalid feature flag entry at index ${index}`);
  }
  const key = typeof entry.key === 'string' ? entry.key.trim() : '';
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  if (!keyPattern.test(key)) {
    throw new Error(`Invalid feature flag key "${key}" at index ${index}`);
  }
  if (seen.has(key)) {
    throw new Error(`Duplicate feature flag key "${key}"`);
  }
  seen.add(key);
  if (!name || name.length > 120) {
    throw new Error(`Invalid feature flag name for "${key}"`);
  }
  return { key, name };
});

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify({ schema_version: 1, flags }, null, 2)}\n`, 'utf8');
console.log(`Generated feature flags manifest (${flags.length} flag(s)): ${outputPath}`);
