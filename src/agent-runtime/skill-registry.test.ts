import { PassThrough } from 'node:stream';
import * as archiverModule from 'archiver';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BuiltinSkillRegistry } from './skill-registry.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function buildZip(entries: Array<{ name: string; content: string | Buffer }>): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const ZipArchive = (
      archiverModule as unknown as {
        ZipArchive: new (options: unknown) => import('node:stream').Transform & {
          append(body: Buffer | string, options: { name: string }): void;
          finalize(): Promise<void>;
        };
      }
    ).ZipArchive;
    const archive = new ZipArchive({ zlib: { level: 6 } });
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    archive.on('error', reject);
    archive.pipe(stream);
    for (const item of entries) {
      archive.append(item.content, { name: item.name });
    }
    void archive.finalize();
  });
}

describe('builtin skill registry resource reading and installation', () => {
  it('reads installed and bundled skill resources safely while blocking path escapes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-skill-reg-'));
    tempDirs.push(root);
    const dataPath = join(root, 'runtime');
    const registry = new BuiltinSkillRegistry(dataPath);
    await registry.initialize();

    const installedDir = join(registry.rootPath(), 'notes-helper');
    await mkdir(join(installedDir, 'references'), { recursive: true });
    await writeFile(
      join(installedDir, 'SKILL.md'),
      '---\nname: notes-helper\ndescription: Helps organize notes\n---\n\n# Notes\n',
      'utf8',
    );
    await writeFile(join(installedDir, 'references', 'guide.md'), '# Guide\nLine 2\n', 'utf8');

    const outsideSecret = join(root, 'secret.txt');
    await writeFile(outsideSecret, 'top-secret', 'utf8');
    await symlink(outsideSecret, join(installedDir, 'references', 'escape.txt')).catch(() => undefined);

    const bundledDir = join(root, 'plugin-skill');
    await mkdir(join(bundledDir, 'references'), { recursive: true });
    const bundledManifest = join(bundledDir, 'SKILL.md');
    await writeFile(
      bundledManifest,
      '---\nname: iq-protocol\ndescription: Plugin bundled skill\n---\n\nBody\n',
      'utf8',
    );
    await writeFile(join(bundledDir, 'references', 'spec.yaml'), 'version: 1\n', 'utf8');

    const installedGuide = await registry.readAbsoluteResource(join(installedDir, 'references', 'guide.md'));
    expect(installedGuide).toMatchObject({ kind: 'text', body: '# Guide\nLine 2\n' });

    const bundledSpec = await registry.readAbsoluteResource(
      join(bundledDir, 'references', 'spec.yaml'),
      [bundledManifest],
    );
    expect(bundledSpec).toMatchObject({ kind: 'text', body: 'version: 1\n' });

    await expect(registry.readAbsoluteResource(outsideSecret, [bundledManifest])).resolves.toBeNull();
    await expect(
      registry.readAbsoluteResource(join(installedDir, 'references', 'escape.txt')),
    ).resolves.toBeNull();
    await expect(registry.readResource('notes-helper', 'references/escape.txt')).rejects.toThrow(/outside/);
  });

  it('installs skills from inline markdown, zip archives, and local folders while rejecting symlinks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-skill-install-'));
    tempDirs.push(root);
    const registry = new BuiltinSkillRegistry(join(root, 'runtime'));
    await registry.initialize();

    const inlineSkill = await registry.install(
      'inline-demo',
      '---\nname: inline-demo\ndescription: Inline installed skill\n---\n\nBody\n',
    );
    expect(inlineSkill.id).toBe('inline-demo');
    await expect(readFile(join(registry.rootPath(), 'inline-demo', 'SKILL.md'), 'utf8')).resolves.toContain(
      'Inline installed skill',
    );

    const zipBytes = await buildZip([
      {
        name: 'repo-main/my-packaged-skill/SKILL.md',
        content: '---\nname: my-packaged-skill\ndescription: Packaged zip skill\n---\n\nZip body\n',
      },
      {
        name: 'repo-main/my-packaged-skill/references/guide.md',
        content: '# Zip Guide\n',
      },
    ]);
    const fromZip = await registry.installArchive(zipBytes);
    expect(fromZip.id).toBe('my-packaged-skill');
    await expect(registry.readResource('my-packaged-skill', 'references/guide.md')).resolves.toMatchObject({
      kind: 'text',
      body: '# Zip Guide\n',
    });

    const localFolder = join(root, 'local-skill');
    await mkdir(join(localFolder, 'references'), { recursive: true });
    await writeFile(
      join(localFolder, 'SKILL.md'),
      '---\nname: local-folder-skill\ndescription: Local folder skill\n---\n\nLocal\n',
      'utf8',
    );
    await writeFile(join(localFolder, 'references', 'ref.txt'), 'hello', 'utf8');
    const fromFolder = await registry.installLocalAttachment(localFolder, 'local-skill');
    expect(fromFolder.id).toBe('local-folder-skill');
    await expect(registry.readResource('local-folder-skill', 'references/ref.txt')).resolves.toMatchObject({
      kind: 'text',
      body: 'hello',
    });

    await symlink(join(root, 'inline-demo'), join(localFolder, 'bad-link')).catch(() => undefined);
    await expect(registry.installLocalAttachment(localFolder, 'local-skill')).rejects.toThrow(
      /symbolic links|regular files and directories/,
    );

    await registry.remove('inline-demo');
    expect((await registry.summaries()).map((item) => item.id)).not.toContain('inline-demo');
  });
});
