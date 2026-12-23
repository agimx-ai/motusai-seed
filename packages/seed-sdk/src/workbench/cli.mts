#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  assertWorkbenchOrgAppQuota,
  DataCatalogSchema,
  type WorkbenchTemplateId,
} from './contracts.js';
import { formatDataCatalogMarkdown } from './runtime-docs.js';
import { bootstrapWorkbench, readWorkbenchManifest, writeWorkbenchManifest } from './bootstrap.mjs';
import { packWorkbenchApp } from './seedapp.mjs';
import { generateWorkbenchAppFiles } from './templates.mjs';
import { verifyWorkbenchApp } from './verify.mjs';

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const rootDir = resolve(process.cwd());

  if (command === 'init') {
    const result = await bootstrapWorkbench({ rootDir });
    console.log(`Initialized workbench at ${result.rootDir} (${result.durationMs}ms).`);
    return;
  }

  if (command === 'create') {
    const id = args[0];
    const name = args[1] || id;
    const template = (args[2] as WorkbenchTemplateId | undefined) || 'data-dashboard';
    if (!id) throw new Error('Usage: seed-workbench create <app-id> [name] [template]');
    await bootstrapWorkbench({ rootDir });
    const generated = generateWorkbenchAppFiles({ id, name, template });
    const manifest = await readWorkbenchManifest(rootDir);
    assertWorkbenchOrgAppQuota(manifest.apps, null, { replacingAppId: generated.meta.id });
    const appDir = join(rootDir, 'apps', generated.meta.id);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }
    manifest.apps = [
      ...manifest.apps.filter((item) => item.id !== generated.meta.id),
      {
        id: generated.meta.id,
        name: generated.meta.name,
        description: generated.meta.description,
        icon: generated.meta.icon,
        pinned: false,
        order: manifest.apps.length,
        updatedAt: new Date().toISOString(),
      },
    ];
    manifest.activeAppId = generated.meta.id;
    await writeWorkbenchManifest(rootDir, manifest);
    console.log(`Created workbench app "${generated.meta.id}" (${template}).`);
    return;
  }

  if (command === 'pull-catalog') {
    const sourceFile = args[0];
    if (!sourceFile) throw new Error('Usage: seed-workbench pull-catalog <data-catalog.json>');
    const catalog = DataCatalogSchema.parse(JSON.parse(await readFile(resolve(sourceFile), 'utf8')));
    await bootstrapWorkbench({ rootDir, catalog });
    await writeFile(join(rootDir, '_runtime', 'data-catalog.md'), formatDataCatalogMarkdown(catalog), 'utf8');
    console.log(`Synced ${catalog.datasets.length} datasets into _runtime/data-catalog.md.`);
    return;
  }

  if (command === 'verify') {
    const appId = args[0];
    if (!appId) throw new Error('Usage: seed-workbench verify <app-id>');
    const { result } = await verifyWorkbenchApp({
      workbenchRoot: rootDir,
      appId,
      sourceDir: join(rootDir, 'apps', appId),
      runTypecheck: true,
    });
    if (!result.ok) {
      for (const issue of result.issues) {
        console.error(`[${issue.stage}] ${issue.file ?? ''}${issue.line ? `:${issue.line}` : ''} ${issue.message}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(`Verified "${appId}" in ${result.durationMs}ms (bundle ${result.bundleSize}B, css ${result.cssSize}B).`);
    return;
  }

  if (command === 'pack') {
    const appId = args[0];
    if (!appId) throw new Error('Usage: seed-workbench pack <app-id> [output.seedapp]');
    const outputFile = resolve(args[1] || `${appId}.seedapp`);
    const packed = await packWorkbenchApp({ sourceDir: join(rootDir, 'apps', appId), outputFile });
    console.log(`Packed ${packed.files.length} files to ${packed.outputFile}.`);
    return;
  }

  console.log('Usage: seed-workbench <init|create|pull-catalog|verify|pack> [args]');
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
