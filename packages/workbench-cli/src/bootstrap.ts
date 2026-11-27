import fs from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import git from 'isomorphic-git';
import {
  WORKBENCH_API_VERSION,
  WorkbenchManifestSchema,
  type DataCatalog,
  type WorkbenchManifest,
} from '@motus-ai/workbench-sdk/contracts';
import {
  WORKBENCH_AGENTS_MD,
  WORKBENCH_GITIGNORE,
  WORKBENCH_REACT_DTS,
  WORKBENCH_SDK_DTS,
  WORKBENCH_UI_CATALOG_MD,
  WORKBENCH_UI_DTS,
  formatDataCatalogMarkdown,
} from '@motus-ai/workbench-sdk/runtime-docs';

export type BootstrapWorkbenchOptions = {
  rootDir: string;
  seedCapabilitiesDts?: string;
  catalog?: DataCatalog | null;
  authorName?: string;
  authorEmail?: string;
};

export type BootstrapWorkbenchResult = {
  rootDir: string;
  initialized: boolean;
  manifest: WorkbenchManifest;
  durationMs: number;
};

const DEFAULT_CAPABILITIES_DTS = `// Dynamically synced from authorized Seed plugins.
export type SeedCapabilityMap = Record<string, Record<string, (args: Record<string, unknown>) => Promise<unknown>>>;
`;

async function writeIfChanged(filePath: string, content: string): Promise<boolean> {
  const existing = await readFile(filePath, 'utf8').catch(() => null);
  if (existing === content) return false;
  await writeFile(filePath, content, 'utf8');
  return true;
}

export async function readWorkbenchManifest(rootDir: string): Promise<WorkbenchManifest> {
  const raw = await readFile(join(rootDir, 'workbench.json'), 'utf8');
  return WorkbenchManifestSchema.parse(JSON.parse(raw));
}

export async function writeWorkbenchManifest(rootDir: string, manifest: WorkbenchManifest): Promise<void> {
  const validated = WorkbenchManifestSchema.parse(manifest);
  await writeFile(join(rootDir, 'workbench.json'), `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
}

/**
 * Layer-1 deterministic scaffolder & self-healing synchronizer (<50ms).
 * Safely initializes the Git repo, _runtime/* read-only contracts, AGENTS.md and workbench.json.
 */
export async function bootstrapWorkbench(options: BootstrapWorkbenchOptions): Promise<BootstrapWorkbenchResult> {
  const startedAt = performance.now();
  const rootDir = options.rootDir;
  const runtimeDir = join(rootDir, '_runtime');
  const appsDir = join(rootDir, 'apps');

  await Promise.all([
    mkdir(runtimeDir, { recursive: true }),
    mkdir(appsDir, { recursive: true }),
    mkdir(join(rootDir, '.staging'), { recursive: true }),
    mkdir(join(rootDir, '.data-backups'), { recursive: true }),
  ]);

  const gitDir = join(rootDir, '.git');
  const initialized = !fs.existsSync(gitDir);
  if (initialized) {
    await git.init({ fs, dir: rootDir, defaultBranch: 'main' });
  }

  await Promise.all([
    writeIfChanged(join(rootDir, '.gitignore'), WORKBENCH_GITIGNORE),
    writeIfChanged(join(rootDir, 'AGENTS.md'), WORKBENCH_AGENTS_MD),
    writeIfChanged(join(runtimeDir, 'workbench-react.d.ts'), WORKBENCH_REACT_DTS),
    writeIfChanged(join(runtimeDir, 'workbench-sdk.d.ts'), WORKBENCH_SDK_DTS),
    writeIfChanged(join(runtimeDir, 'workbench-ui.d.ts'), WORKBENCH_UI_DTS),
    writeIfChanged(join(runtimeDir, 'ui-catalog.md'), WORKBENCH_UI_CATALOG_MD),
    writeIfChanged(join(runtimeDir, 'seed-capabilities.d.ts'), options.seedCapabilitiesDts || DEFAULT_CAPABILITIES_DTS),
    writeIfChanged(join(runtimeDir, 'data-catalog.md'), formatDataCatalogMarkdown(options.catalog ?? null)),
  ]);

  let manifest: WorkbenchManifest;
  try {
    manifest = await readWorkbenchManifest(rootDir);
  } catch {
    manifest = {
      schemaVersion: 1,
      workbenchApiVersion: WORKBENCH_API_VERSION,
      apps: [],
    };
    await writeWorkbenchManifest(rootDir, manifest);
  }

  if (initialized) {
    const tracked = [
      '.gitignore',
      'AGENTS.md',
      'workbench.json',
      '_runtime/workbench-react.d.ts',
      '_runtime/workbench-sdk.d.ts',
      '_runtime/workbench-ui.d.ts',
      '_runtime/ui-catalog.md',
      '_runtime/seed-capabilities.d.ts',
      '_runtime/data-catalog.md',
    ];
    for (const filepath of tracked) {
      await git.add({ fs, dir: rootDir, filepath });
    }
    await git.commit({
      fs,
      dir: rootDir,
      message: 'chore(workbench): initialize personal workbench baseline',
      author: {
        name: options.authorName || 'MotusAI Seed',
        email: options.authorEmail || 'workbench@motusai.local',
      },
    });
  }

  return {
    rootDir,
    initialized,
    manifest,
    durationMs: Math.round(performance.now() - startedAt),
  };
}
